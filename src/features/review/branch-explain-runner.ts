import { create } from "zustand";
import type { AppService } from "../../services/app-service";
import type { GitRefDiffFile, RookModel } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  buildStorySynthesisPrompt,
  joinBranchExplain,
  mergeBranchExplain,
  parseBranchExplainResponse,
  parseStoryResponse,
  planBranchExplain,
  type BranchExplainPromptPlan,
  type BranchExplainResult,
  type BranchExplainSource,
  type BranchExplainStory,
} from "./branch-explain";
import { validateDiffLensModel } from "./diff-lens";
import { askRookSingleShot, type SingleShotProgress } from "./rook-single-shot";

const EXPLAIN_TIMEOUT_MS = 3 * 60_000;
const LOAD_CONCURRENCY = 8;
/** Parallel single-shot requests. Each one is its own rook-agent process, like X-Ray. */
const BATCH_CONCURRENCY = 3;
const LABEL_FILE_LIMIT = 3;

export type BranchExplainStatus =
  | "idle"
  | "collecting"
  | "running"
  | "ready"
  | "error";

export type BranchExplainPartStatus =
  | "queued"
  | "starting"
  | "waiting"
  | "streaming"
  | "done"
  | "error";

export interface BranchExplainPart {
  index: number;
  label: string;
  status: BranchExplainPartStatus;
  /** Reply characters received so far. */
  chars: number;
  stops: number;
  error: string | null;
}

export interface BranchExplainEntry {
  status: BranchExplainStatus;
  result: BranchExplainResult | null;
  error: string | null;
  /** Requests finished out of the total planned for this run. */
  progress: { done: number; total: number } | null;
  /** Changed files read so far, while collecting. */
  loaded: { done: number; total: number } | null;
  parts: BranchExplainPart[];
  startedAt: number | null;
  /** True while the story wrap-up request is in flight. */
  weaving: boolean;
}

const EMPTY_ENTRY: BranchExplainEntry = {
  status: "idle",
  result: null,
  error: null,
  progress: null,
  loaded: null,
  parts: [],
  startedAt: null,
  weaving: false,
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
    loaded: null,
    weaving: false,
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

function fileBaseName(path: string): string {
  return path.split("/").at(-1) || path;
}

/** Short, readable label for a part: its first few file names, then a count. */
export function partLabel(paths: readonly string[], overview: boolean): string {
  const names = paths.slice(0, LABEL_FILE_LIMIT).map(fileBaseName).join(", ");
  const rest = paths.length - LABEL_FILE_LIMIT;
  const files = rest > 0 ? `${names} +${rest} more` : names;
  return overview ? `Overview · ${files}` : files;
}

async function askBatch(options: {
  service: AppService;
  projectId: string;
  prompt: string;
  modelOverride?: { provider: string; id: string } | null;
  run: ActiveRun;
  isCurrent: () => boolean;
  onProgress: (progress: SingleShotProgress) => void;
}): Promise<{ rawText: string; modelName: string | null }> {
  const {
    service,
    projectId,
    prompt,
    modelOverride,
    run,
    isCurrent,
    onProgress,
  } = options;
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
      onProgress,
    });
    return { rawText, modelName: model?.name ?? null };
  } finally {
    run.sessionIds.delete(sessionId);
    void service.stopRookAsk(sessionId).catch(() => undefined);
  }
}

/** Batches from the last run per walkthrough, so failed parts can be retried without re-sending the rest. */
interface PlannedRun {
  batches: BranchExplainPromptPlan[];
  omittedPaths: string[];
  full: boolean;
}

const plannedRuns = new Map<string, PlannedRun>();

interface PassContext {
  service: AppService;
  projectId: string;
  baseRef: string;
  headRef: string;
  run: ActiveRun;
  files: readonly GitRefDiffFile[];
  modelOverride?: { provider: string; id: string } | null;
  full: boolean;
  total: number;
  doneBase: number;
  omittedPaths: string[];
  /** Result before this pass. Retries start from the result already on screen. */
  start: BranchExplainResult | null;
  /** Result a file-scoped pass merges into. */
  previous: BranchExplainResult | null;
  isCurrent: () => boolean;
  update: (patch: Partial<BranchExplainEntry>) => void;
  patchPart: (index: number, patch: Partial<BranchExplainPart>) => void;
}

/**
 * Asks for the branch's start, chapters, and end once every part is known. A
 * part alone cannot see the whole branch, so its ending would be a guess.
 */
async function weaveStory(
  ctx: PassContext,
  combined: BranchExplainResult,
): Promise<BranchExplainStory> {
  const { rawText } = await askBatch({
    service: ctx.service,
    projectId: ctx.projectId,
    prompt: buildStorySynthesisPrompt({
      baseRef: ctx.baseRef,
      headRef: ctx.headRef,
      files: ctx.files,
      blocksByPath: combined.blocksByPath,
    }),
    modelOverride: ctx.modelOverride,
    run: ctx.run,
    isCurrent: ctx.isCurrent,
    onProgress: () => undefined,
  });
  return parseStoryResponse({ rawText, files: ctx.files });
}

/** Runs the given parts in parallel and publishes each one as it finishes. */
async function explainParts(
  ctx: PassContext,
  items: { batch: BranchExplainPromptPlan; index: number }[],
): Promise<void> {
  const state: {
    combined: BranchExplainResult | null;
    done: number;
    woven: boolean;
  } = {
    combined: ctx.start,
    done: ctx.doneBase,
    woven: false,
  };
  const failures: string[] = [];
  const publish = () => {
    const { combined, done } = state;
    const progress = { done, total: ctx.total };
    if (!combined) {
      ctx.update({ progress });
      return;
    }
    const multiPart = ctx.full && ctx.total > 1;
    const snapshot: BranchExplainResult = {
      ...combined,
      ending: multiPart && !state.woven ? "" : combined.ending,
      omittedPaths: ctx.omittedPaths,
    };
    ctx.update({
      result: ctx.full ? snapshot : mergeBranchExplain(ctx.previous, snapshot),
      progress,
    });
  };

  await runWithConcurrency(
    items,
    BATCH_CONCURRENCY,
    async ({ batch, index }) => {
      if (!ctx.isCurrent()) return;
      ctx.patchPart(index, { status: "starting" });
      try {
        const { rawText, modelName } = await askBatch({
          service: ctx.service,
          projectId: ctx.projectId,
          prompt: batch.prompt,
          modelOverride: ctx.modelOverride,
          run: ctx.run,
          isCurrent: ctx.isCurrent,
          onProgress: ({ phase, chars }) => {
            ctx.patchPart(index, { status: phase, chars });
          },
        });
        if (!ctx.isCurrent()) return;
        const next = parseBranchExplainResponse({
          rawText,
          files: ctx.files,
          plan: batch,
          modelName,
          createdAt: Date.now(),
        });
        state.combined = joinBranchExplain(state.combined, next);
        const stops = batch.explainedPaths.reduce(
          (sum, path) => sum + (next.blocksByPath[path]?.length ?? 0),
          0,
        );
        ctx.patchPart(index, { status: "done", stops });
      } catch (failure) {
        if (!ctx.isCurrent()) return;
        const message =
          failure instanceof Error
            ? failure.message
            : "Branch explanation part failed.";
        failures.push(message);
        ctx.patchPart(index, { status: "error", error: message });
      }
      state.done += 1;
      publish();
    },
  );

  if (!ctx.isCurrent()) return;
  if (!state.combined) {
    throw new Error(failures[0] ?? "Branch explanation failed.");
  }
  if (ctx.full && ctx.total > 1) {
    publish();
    ctx.update({ weaving: true });
    const story = await weaveStory(ctx, state.combined).catch(() => null);
    if (!ctx.isCurrent()) return;
    const base = state.combined;
    state.combined = story
      ? {
          ...base,
          overview: story.overview || base.overview,
          chapters: story.chapters.length > 0 ? story.chapters : base.chapters,
          ending: story.ending,
        }
      : { ...base, ending: "" };
    state.woven = true;
    publish();
  }
  ctx.update({
    status: "ready",
    error:
      failures.length > 0
        ? `${failures.length} part(s) failed. ${failures[0]}`
        : null,
    progress: null,
    weaving: false,
  });
}

function passControls(key: string, run: ActiveRun) {
  const isCurrent = () => activeRuns.get(key) === run;
  const update = (patch: Partial<BranchExplainEntry>) => {
    if (isCurrent()) patchEntry(key, patch);
  };
  const patchPart = (index: number, patch: Partial<BranchExplainPart>) => {
    const parts = useBranchExplainStore.getState().entries[key]?.parts ?? [];
    update({
      parts: parts.map((part) =>
        part.index === index ? { ...part, ...patch } : part,
      ),
    });
  };
  return { isCurrent, update, patchPart };
}

/**
 * Explains the whole branch when `paths` is omitted. With `paths`, explains only
 * those files' blocks and merges them into the existing result. Requests run in
 * parallel, and each part reports its own progress.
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
  const { isCurrent, update, patchPart } = passControls(key, run);
  const previous =
    useBranchExplainStore.getState().entries[key]?.result ?? null;

  update({
    status: "collecting",
    error: null,
    progress: null,
    loaded: { done: 0, total: targets.length },
    parts: [],
    startedAt: Date.now(),
    weaving: false,
  });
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
      update({
        loaded: {
          done: Math.min(i + LOAD_CONCURRENCY, targets.length),
          total: targets.length,
        },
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
    plannedRuns.set(key, {
      batches: plan.batches,
      omittedPaths: plan.omittedPaths,
      full,
    });

    const total = plan.batches.length;
    update({
      status: "running",
      loaded: null,
      progress: { done: 0, total },
      parts: plan.batches.map((batch, index) => ({
        index,
        label: partLabel(batch.explainedPaths, batch.full),
        status: "queued",
        chars: 0,
        stops: 0,
        error: null,
      })),
    });
    await explainParts(
      {
        service,
        projectId,
        baseRef,
        headRef,
        run,
        files,
        modelOverride,
        full,
        total,
        doneBase: 0,
        omittedPaths: plan.omittedPaths,
        start: null,
        previous,
        isCurrent,
        update,
        patchPart,
      },
      plan.batches.map((batch, index) => ({ batch, index })),
    );
  } catch (failure) {
    if (!isCurrent()) return;
    const message =
      failure instanceof Error ? failure.message : "Branch explanation failed.";
    update({ status: "error", error: message, progress: null, loaded: null });
  } finally {
    if (activeRuns.get(key) === run) activeRuns.delete(key);
  }
}

/** Re-sends only the parts that failed, keeping every part that already succeeded. */
export async function retryBranchExplainParts(options: {
  service: AppService;
  projectId: string;
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  modelOverride?: { provider: string; id: string } | null;
}): Promise<void> {
  const { service, projectId, baseRef, headRef, files, modelOverride } =
    options;
  const key = branchExplainKey(projectId, baseRef, headRef);
  if (activeRuns.has(key)) return;

  const planned = plannedRuns.get(key);
  const entry = useBranchExplainStore.getState().entries[key];
  const failed = (entry?.parts ?? []).filter((part) => part.status === "error");
  if (!planned || failed.length === 0) return;

  const run: ActiveRun = { sessionIds: new Set() };
  activeRuns.set(key, run);
  const { isCurrent, update, patchPart } = passControls(key, run);
  const current = entry?.result ?? null;
  const total = planned.batches.length;
  const doneBase = total - failed.length;

  for (const part of failed) {
    patchPart(part.index, {
      status: "queued",
      chars: 0,
      stops: 0,
      error: null,
    });
  }
  update({
    status: "running",
    error: null,
    progress: { done: doneBase, total },
    weaving: false,
  });
  try {
    await explainParts(
      {
        service,
        projectId,
        baseRef,
        headRef,
        run,
        files,
        modelOverride,
        full: planned.full,
        total,
        doneBase,
        omittedPaths: planned.omittedPaths,
        start: current,
        previous: current,
        isCurrent,
        update,
        patchPart,
      },
      failed.map((part) => ({
        batch: planned.batches[part.index],
        index: part.index,
      })),
    );
  } catch (failure) {
    if (!isCurrent()) return;
    const message =
      failure instanceof Error ? failure.message : "Retry failed.";
    update({ status: "error", error: message, progress: null });
  } finally {
    if (activeRuns.get(key) === run) activeRuns.delete(key);
  }
}
