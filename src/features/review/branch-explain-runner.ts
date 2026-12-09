import { create } from "zustand";
import type { AppService } from "../../services/app-service";
import type { GitRefDiffFile, RookModel } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  joinBranchExplain,
  mergeBranchExplain,
  parseBranchExplainResponse,
  planBranchExplain,
  type BranchExplainResult,
  type BranchExplainSource,
} from "./branch-explain";
import { validateDiffLensModel } from "./diff-lens";
import { askRookSingleShot } from "./rook-single-shot";

const EXPLAIN_TIMEOUT_MS = 3 * 60_000;
const LOAD_CONCURRENCY = 8;
/** Parallel single-shot requests. Each one is its own rook-agent process, like X-Ray. */
const BATCH_CONCURRENCY = 3;

export type BranchExplainStatus =
  | "idle"
  | "collecting"
  | "running"
  | "ready"
  | "error";

export interface BranchExplainEntry {
  status: BranchExplainStatus;
  result: BranchExplainResult | null;
  error: string | null;
  /** Requests finished out of the total planned for this run. */
  progress: { done: number; total: number } | null;
}

const EMPTY_ENTRY: BranchExplainEntry = {
  status: "idle",
  result: null,
  error: null,
  progress: null,
};

export const useBranchExplainStore = create<{
  entries: Record<string, BranchExplainEntry>;
  setEntry: (key: string, entry: BranchExplainEntry) => void;
}>((set) => ({
  entries: {},
  setEntry: (key, entry) =>
    set((state) => ({ entries: { ...state.entries, [key]: entry } })),
}));

export function branchExplainKey(
  projectId: string,
  baseRef: string,
  headRef: string,
): string {
  return `${projectId}\0explain:${baseRef}...${headRef}`;
}

interface ActiveRun {
  sessionIds: Set<string>;
}

const activeRuns = new Map<string, ActiveRun>();

function patchEntry(key: string, patch: Partial<BranchExplainEntry>): void {
  const store = useBranchExplainStore.getState();
  store.setEntry(key, {
    ...(store.entries[key] ?? EMPTY_ENTRY),
    ...patch,
  });
}

export function cancelBranchExplain(service: AppService, key: string): void {
  const run = activeRuns.get(key);
  if (!run) return;
  activeRuns.delete(key);
  for (const sessionId of run.sessionIds) {
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
  const current = useBranchExplainStore.getState().entries[key];
  patchEntry(key, {
    status: current?.result ? "ready" : "idle",
    error: null,
    progress: null,
  });
}

/** Runs `worker` over `items` with at most `limit` in flight. Workers must not throw. */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await worker(item);
      }
    },
  );
  await Promise.all(lanes);
}

async function askBatch(options: {
  service: AppService;
  projectId: string;
  prompt: string;
  modelOverride?: { provider: string; id: string } | null;
  run: ActiveRun;
  isCurrent: () => boolean;
}): Promise<{ rawText: string; modelName: string | null }> {
  const { service, projectId, prompt, modelOverride, run, isCurrent } = options;
  const sessionId = crypto.randomUUID().replaceAll("-", "");
  run.sessionIds.add(sessionId);
  try {
    const init = await service.startRookAsk(sessionId, projectId, {
      ephemeral: true,
      singleShot: true,
    });
    if (!isCurrent()) throw new Error("Branch explain was cancelled.");

    const rookState = useRookStore.getState();
    const providers =
      rookState.providers.length > 0 ? rookState.providers : init.providers;
    const override = modelOverride
      ? (rookState.models.find(
          (candidate) =>
            candidate.provider === modelOverride.provider &&
            candidate.id === modelOverride.id,
        ) ?? {
          provider: modelOverride.provider,
          id: modelOverride.id,
          name: `${modelOverride.provider}/${modelOverride.id}`,
        })
      : null;
    let model: RookModel | null =
      override ?? rookState.currentModel ?? init.currentModel ?? null;
    if (!model && init.capabilities.modelCatalog === true) {
      const catalog = await service.listRookModels(sessionId).catch(() => null);
      if (!isCurrent()) throw new Error("Branch explain was cancelled.");
      model = catalog?.currentModel ?? null;
    }
    const modelError = validateDiffLensModel(model, providers);
    if (modelError) throw new Error(modelError.message);
    if (
      model &&
      (init.currentModel?.provider !== model.provider ||
        init.currentModel?.id !== model.id)
    ) {
      await service.selectRookModel(sessionId, model);
      if (!isCurrent()) throw new Error("Branch explain was cancelled.");
    }

    const rawText = await askRookSingleShot({
      service,
      sessionId,
      prompt,
      label: "Branch explain",
      timeoutMs: EXPLAIN_TIMEOUT_MS,
      isCurrent,
    });
    return { rawText, modelName: model?.name ?? null };
  } finally {
    run.sessionIds.delete(sessionId);
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}

/**
 * Explains the whole branch when `paths` is omitted. With `paths`, explains only
 * those files' blocks and merges them into the existing result. Requests run in
 * parallel, and each batch's blocks appear as soon as it returns.
 */
export async function runBranchExplain(options: {
  service: AppService;
  projectId: string;
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  paths?: readonly string[];
  modelOverride?: { provider: string; id: string } | null;
}): Promise<void> {
  const { service, projectId, baseRef, headRef, files, paths, modelOverride } =
    options;
  const key = branchExplainKey(projectId, baseRef, headRef);
  if (activeRuns.has(key)) return;

  const full = paths === undefined;
  const targets = paths ?? files.map((file) => file.path);
  const run: ActiveRun = { sessionIds: new Set() };
  activeRuns.set(key, run);
  const isCurrent = () => activeRuns.get(key) === run;
  const update = (patch: Partial<BranchExplainEntry>) => {
    if (isCurrent()) patchEntry(key, patch);
  };
  const previous =
    useBranchExplainStore.getState().entries[key]?.result ?? null;

  update({ status: "collecting", error: null, progress: null });
  try {
    const sources: BranchExplainSource[] = [];
    for (let i = 0; i < targets.length; i += LOAD_CONCURRENCY) {
      const batch = targets.slice(i, i + LOAD_CONCURRENCY);
      const pairs = await Promise.all(
        batch.map((path) =>
          service
            .readGitFileDiffPair(projectId, path, {
              baseRef,
              headRef,
              useMergeBase: true,
            })
            .catch(() => null),
        ),
      );
      if (!isCurrent()) return;
      pairs.forEach((pair, offset) => {
        if (pair?.kind === "text") {
          sources.push({
            path: batch[offset],
            original: pair.original ?? "",
            modified: pair.modified ?? "",
          });
        }
      });
    }

    const plan = planBranchExplain({ baseRef, headRef, files, sources, full });
    if (
      !full &&
      plan.batches.every((batch) => batch.explainedPaths.length === 0)
    ) {
      throw new Error(
        "Nothing to walk through in this file. Only imports, comments, or unchanged code differ.",
      );
    }

    const total = plan.batches.length;
    const state: { combined: BranchExplainResult | null; done: number } = {
      combined: null,
      done: 0,
    };
    const failures: string[] = [];
    const publish = () => {
      const { combined, done } = state;
      if (!combined) {
        update({ progress: { done, total } });
        return;
      }
      const snapshot: BranchExplainResult = {
        ...combined,
        omittedPaths: plan.omittedPaths,
      };
      update({
        result: full ? snapshot : mergeBranchExplain(previous, snapshot),
        progress: { done, total },
      });
    };

    update({ status: "running", progress: { done: 0, total } });
    await runWithConcurrency(plan.batches, BATCH_CONCURRENCY, async (batch) => {
      if (!isCurrent()) return;
      try {
        const { rawText, modelName } = await askBatch({
          service,
          projectId,
          prompt: batch.prompt,
          modelOverride,
          run,
          isCurrent,
        });
        if (!isCurrent()) return;
        const next = parseBranchExplainResponse({
          rawText,
          files,
          plan: batch,
          modelName,
          createdAt: Date.now(),
        });
        state.combined = joinBranchExplain(state.combined, next);
      } catch (failure) {
        if (!isCurrent()) return;
        failures.push(
          failure instanceof Error
            ? failure.message
            : "Branch explanation part failed.",
        );
      }
      state.done += 1;
      publish();
    });
    if (!isCurrent()) return;

    if (!state.combined) {
      throw new Error(failures[0] ?? "Branch explanation failed.");
    }
    update({
      status: "ready",
      error:
        failures.length > 0
          ? `${failures.length} part(s) failed. ${failures[0]}`
          : null,
      progress: null,
    });
  } catch (failure) {
    if (!isCurrent()) return;
    const message =
      failure instanceof Error ? failure.message : "Branch explanation failed.";
    update({ status: "error", error: message, progress: null });
  } finally {
    if (activeRuns.get(key) === run) activeRuns.delete(key);
  }
}
