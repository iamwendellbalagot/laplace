import { useEffect, useMemo, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  ExecutionRecord,
  PullRequestContext,
  UiPreferences,
} from "../../services/contracts";
import { RookMarkdown } from "../rook/RookMarkdown";
import { CodeReviewScreen } from "./CodeReviewScreen";
import { codeReviewKey, useCodeReviewStore } from "./code-review-runner";
import {
  getCodeReviewButtonPresentation,
  useReviewClockTick,
} from "./CodeReviewProgressPanel";
import { changesetFromGitDiff } from "./code-review";
import { draftPullRequestWithRook } from "./pull-request-drafter";

interface StoredPullRequestDraft {
  title: string;
  description: string;
  baseBranch: string;
  instructions: string;
  sourceSignature: string;
}

function draftKey(projectId: string, head: string, base: string): string {
  return `laplace:pr-draft:${projectId}:${head}:${base}`;
}

function signature(
  context: PullRequestContext,
  selectedBase = context.baseBranch,
): string {
  let hash = 2166136261;
  const source = `${context.headBranch}\n${selectedBase}\n${context.commits.join("\n")}\n${context.diff}`;
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  }
  return `${source.length}:${hash >>> 0}`;
}

export function PullRequestComposer({
  service,
  projectId,
  uncommittedCount,
  executions,
  preferences,
  onSavePreferences,
  onSendToRook,
  onBusyChange,
}: {
  service: AppService;
  projectId: string;
  uncommittedCount: number;
  executions?: readonly ExecutionRecord[];
  preferences?: UiPreferences;
  onSavePreferences?: (next: UiPreferences) => Promise<void> | void;
  onSendToRook?: (prompt: string) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [context, setContext] = useState<PullRequestContext>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [instructions, setInstructions] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  useEffect(() => {
    onBusyChange?.(drafting || publishing);
    return () => onBusyChange?.(false);
  }, [drafting, publishing, onBusyChange]);
  const [allowPush, setAllowPush] = useState(false);
  const [preview, setPreview] = useState(false);
  const [publishUrl, setPublishUrl] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [draftSourceSignature, setDraftSourceSignature] = useState("");
  const [draftError, setDraftError] = useState<string>();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const prReviewKey = context
    ? codeReviewKey(
        projectId,
        `pr:${context.headBranch}..${baseBranch || context.baseBranch}`,
      )
    : "";
  const prReviewEntry = useCodeReviewStore((s) =>
    prReviewKey ? s.entries[prReviewKey] : undefined,
  );
  const prReviewBusy =
    prReviewEntry?.status === "collecting" ||
    prReviewEntry?.status === "running";
  const prReviewNow = useReviewClockTick(prReviewBusy);
  const prReviewButton = getCodeReviewButtonPresentation(
    prReviewEntry,
    prReviewNow,
    context
      ? context.commits.length === 0
        ? `No commits on ${context.headBranch} ahead of ${context.baseBranch}`
        : `Review ${context.headBranch} against ${context.baseBranch}`
      : "Review PR changes",
  );
  const abortRef = useRef<AbortController | undefined>(undefined);
  const loadedHeadRef = useRef<string | undefined>(undefined);
  const savedBaseRef = useRef<string | undefined>(undefined);
  const storageKey = useMemo(
    () =>
      draftKey(
        projectId,
        context?.headBranch ?? "pending",
        baseBranch || context?.baseBranch || "main",
      ),
    [baseBranch, context?.baseBranch, context?.headBranch, projectId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    void service
      .getPullRequestContext(projectId)
      .then((next) => {
        if (cancelled) return;
        setContext(next);
        setAllowPush(false);
        setPublishUrl(undefined);
        const branchChanged =
          loadedHeadRef.current !== undefined &&
          loadedHeadRef.current !== next.headBranch;
        loadedHeadRef.current = next.headBranch;
        const preferredBase =
          localStorage.getItem(
            `laplace:pr-base:${projectId}:${next.headBranch}`,
          ) || next.baseBranch;
        savedBaseRef.current = preferredBase;
        setBaseBranch(preferredBase);
        setDraftSourceSignature(signature(next, preferredBase));
        let restoredDraft = false;
        try {
          const stored = localStorage.getItem(
            draftKey(projectId, next.headBranch, preferredBase),
          );
          if (stored) {
            const draft = JSON.parse(stored) as StoredPullRequestDraft;
            setTitle(draft.title ?? "");
            setDescription(draft.description ?? "");
            setBaseBranch(draft.baseBranch || preferredBase);
            setInstructions(draft.instructions ?? "");
            setDraftSourceSignature(
              draft.sourceSignature || signature(next, preferredBase),
            );
            setSaved(true);
            restoredDraft = true;
          }
        } catch {
          localStorage.removeItem(
            draftKey(projectId, next.headBranch, preferredBase),
          );
        }
        if (branchChanged && !restoredDraft) {
          setTitle("");
          setDescription("");
          setInstructions("");
          setDraftSourceSignature(signature(next, preferredBase));
          setSaved(false);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not inspect Git branch.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [projectId, refreshVersion, service]);

  useEffect(() => {
    if (!context) return;
    try {
      localStorage.setItem(
        `laplace:pr-base:${projectId}:${context.headBranch}`,
        baseBranch,
      );
    } catch {
      // Draft saving below reports storage failures in the status badge.
    }
    if (savedBaseRef.current !== baseBranch) {
      savedBaseRef.current = baseBranch;
      try {
        const stored = localStorage.getItem(
          draftKey(projectId, context.headBranch, baseBranch),
        );
        if (stored) {
          const draft = JSON.parse(stored) as StoredPullRequestDraft;
          setTitle(draft.title ?? "");
          setDescription(draft.description ?? "");
          setInstructions(draft.instructions ?? "");
          setDraftSourceSignature(
            draft.sourceSignature || signature(context, baseBranch),
          );
          setSaved(true);
          return;
        }
      } catch {
        // Preserve current text if saved draft is unreadable.
      }
    }
    const draft: StoredPullRequestDraft = {
      title,
      description,
      baseBranch,
      instructions,
      sourceSignature: draftSourceSignature || signature(context),
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      setSaved(false);
      return;
    }
    setSaved(true);
  }, [
    baseBranch,
    context,
    description,
    draftSourceSignature,
    instructions,
    projectId,
    storageKey,
    title,
  ]);

  const sourceChanged = Boolean(
    context &&
      draftSourceSignature &&
      draftSourceSignature !== signature(context, baseBranch),
  );
  const fileCount = context?.diff.match(/^diff --git /gm)?.length ?? 0;
  const added = context?.diff.match(/^\+(?!\+).*/gm)?.length ?? 0;
  const removed = context?.diff.match(/^-(?!-).*/gm)?.length ?? 0;

  async function handleDraft() {
    if (!context || drafting) return;
    setDrafting(true);
    setDraftError(undefined);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await draftPullRequestWithRook({
        service,
        projectId,
        context: { ...context, baseBranch },
        instructions,
        signal: controller.signal,
        onDelta: (partial) => {
          if (partial.title) setTitle(partial.title);
          if (partial.description) setDescription(partial.description);
        },
      });
      if (result.title) setTitle(result.title);
      if (result.description) setDescription(result.description);
      setDraftSourceSignature(signature(context, baseBranch));
    } catch (cause) {
      if (!controller.signal.aborted) {
        setDraftError(
          cause instanceof Error
            ? cause.message
            : "Rook could not draft this PR.",
        );
      }
    } finally {
      setDrafting(false);
      abortRef.current = undefined;
    }
  }

  async function handlePublish() {
    if (!context || publishing || !title.trim() || !baseBranch.trim()) return;
    setPublishing(true);
    setError(undefined);
    try {
      const url = await service.createDraftPullRequest(
        projectId,
        baseBranch,
        title,
        description,
        allowPush,
      );
      setPublishUrl(url);
      setAllowPush(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create PR.");
    } finally {
      setPublishing(false);
    }
  }

  async function copyMarkdown() {
    await navigator.clipboard.writeText(`# ${title.trim()}\n\n${description}`);
    setSaved(true);
  }

  if (reviewOpen && context) {
    return (
      <CodeReviewScreen
        service={service}
        projectId={projectId}
        onDismiss={() => setReviewOpen(false)}
        currentScopeKey={`pr:${context.headBranch}..${baseBranch || context.baseBranch}`}
        currentScopeLabel={`PR ${context.headBranch} → ${baseBranch || context.baseBranch}`}
        currentFileCount={fileCount}
        collectCurrent={async () => changesetFromGitDiff(context.diff)}
        defaultScopeKind={context.commits.length > 0 ? "current" : "branch"}
        defaultBaseBranch={baseBranch || context.baseBranch}
        defaultHeadBranch={context.headBranch}
        executions={executions}
        preferences={preferences}
        onSavePreferences={onSavePreferences}
        onSendToRook={onSendToRook}
      />
    );
  }

  return (
    <main className="rev-pr-composer" aria-label="Pull request composer">
      <header className="rev-pr-head">
        <div>
          <span className="rev-kicker">DELTA // PR COMPOSER</span>
          <h2>Draft pull request</h2>
        </div>
        <div className="rev-pr-head-actions">
          {context && (
            <button
              type="button"
              className={`button button-primary anime-cta-chamfer${prReviewButton.toneClass ? ` ${prReviewButton.toneClass}` : ""}`}
              disabled={
                loading ||
                drafting ||
                publishing ||
                context.commits.length === 0
              }
              title={prReviewButton.title}
              onClick={() => setReviewOpen(true)}
            >
              {prReviewButton.busy && (
                <span className="rev-review-pulse" aria-hidden="true" />
              )}
              {prReviewButton.label}
            </button>
          )}
          <button
            type="button"
            className="button button-quiet"
            disabled={loading || drafting || publishing}
            onClick={() => setRefreshVersion((version) => version + 1)}
          >
            Refresh branch
          </button>
          <span className="rev-status-badge is-active">
            <span className="rev-led" aria-hidden="true" />
            LOCAL DRAFT
          </span>
        </div>
      </header>
      {loading ? (
        <p className="rev-pr-note" role="status">
          Inspecting branch and GitHub…
        </p>
      ) : error && !context ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : context ? (
        <>
          <section className="rev-pr-meta" aria-label="Pull request changes">
            <div>
              <span>Repository</span>
              <strong>{context.repository || "Git remote unavailable"}</strong>
            </div>
            <div>
              <span>Head</span>
              <strong>{context.headBranch}</strong>
            </div>
            <label>
              <span>Base branch</span>
              <input
                value={baseBranch}
                disabled={drafting || publishing}
                onChange={(event) => setBaseBranch(event.target.value)}
              />
            </label>
            <div>
              <span>Committed scope</span>
              <strong>
                {context.commits.length} commits · {fileCount} files ·{" "}
                <i className="is-add">+{added}</i> /{" "}
                <i className="is-del">-{removed}</i>
              </strong>
            </div>
          </section>
          {uncommittedCount > 0 && (
            <p className="rev-pr-warning" role="status">
              {uncommittedCount} uncommitted change(s) are not included. PR
              draft uses committed branch changes only.
            </p>
          )}
          {sourceChanged && (
            <p className="rev-pr-warning" role="status">
              Branch changed since this draft was saved. Review generated text
              before publishing.
            </p>
          )}
          {context.commits.length === 0 && (
            <p className="rev-pr-warning" role="status">
              No committed changes found against {context.baseBranch}. Commit
              branch changes before drafting or publishing.
            </p>
          )}
          {context.existingPrUrl && (
            <p className="rev-pr-note">
              Pull request already exists:{" "}
              <a href={context.existingPrUrl} target="_blank" rel="noreferrer">
                Open existing PR ↗
              </a>
            </p>
          )}
          {publishUrl && (
            <p className="rev-pr-note" role="status">
              Draft PR created:{" "}
              <a href={publishUrl} target="_blank" rel="noreferrer">
                Open pull request ↗
              </a>
            </p>
          )}

          <section
            className="rev-pr-draft-dock"
            aria-label="Rook drafting controls"
          >
            <input
              value={instructions}
              disabled={drafting}
              onChange={(event) => setInstructions(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !drafting) {
                  event.preventDefault();
                  void handleDraft();
                }
              }}
              placeholder="Optional instructions for Rook…"
              aria-label="Instructions for Rook"
            />
            {drafting ? (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => abortRef.current?.abort()}
              >
                Stop drafting
              </button>
            ) : (
              <button
                type="button"
                className="button button-primary anime-cta-chamfer"
                disabled={loading || context.commits.length === 0}
                onClick={() => void handleDraft()}
              >
                Draft with Rook ↗
              </button>
            )}
            {drafting && (
              <p className="rev-pr-stream" role="status" aria-live="polite">
                <span className="tools-draft-pulse" aria-hidden="true" /> ROOK
                INFERENCE // STREAMING INTO PR FIELDS
              </p>
            )}
            {draftError && (
              <p className="inline-error" role="alert">
                {draftError}
              </p>
            )}
          </section>

          <label className="rev-pr-title">
            Title
            <input
              maxLength={256}
              value={title}
              disabled={drafting || publishing}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Concise summary of this change"
            />
          </label>
          <section className="rev-pr-description">
            <div className="rev-pr-description-head">
              <label htmlFor="rev-pr-description">Description</label>
              <div role="group" aria-label="Description view">
                <button
                  type="button"
                  aria-pressed={!preview}
                  className={!preview ? "is-active" : ""}
                  onClick={() => setPreview(false)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  aria-pressed={preview}
                  className={preview ? "is-active" : ""}
                  onClick={() => setPreview(true)}
                >
                  Preview
                </button>
              </div>
            </div>
            {preview ? (
              <div className="rev-pr-preview">
                {description ? (
                  <RookMarkdown text={description} />
                ) : (
                  "Nothing to preview yet."
                )}
              </div>
            ) : (
              <textarea
                id="rev-pr-description"
                value={description}
                disabled={drafting || publishing}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Summary, changes, testing, risks…"
              />
            )}
          </section>

          {!context.headPublished && (
            <label className="rev-pr-push-confirm">
              <input
                type="checkbox"
                checked={allowPush}
                disabled={publishing}
                onChange={(event) => setAllowPush(event.target.checked)}
              />{" "}
              I approve pushing <code>{context.headBranch}</code> to{" "}
              <code>{context.pushRemote}</code>.
            </label>
          )}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <footer className="rev-pr-actions">
            <span className="rev-pr-saved">
              {saved ? "SAVED LOCALLY" : "LOCAL DRAFT"}
            </span>
            <button
              type="button"
              className="button button-quiet"
              disabled={!title.trim() || drafting || publishing}
              onClick={() => void copyMarkdown()}
            >
              Copy Markdown
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              disabled={
                !title.trim() ||
                context.commits.length === 0 ||
                !baseBranch.trim() ||
                !context.ghAuthenticated ||
                Boolean(context.existingPrUrl) ||
                publishing ||
                drafting ||
                (!context.headPublished && !allowPush)
              }
              onClick={() => void handlePublish()}
            >
              {publishing ? "Creating…" : "Create Draft PR ↗"}
            </button>
          </footer>
          {!context.ghAvailable && (
            <p className="rev-pr-note">
              Install GitHub CLI (`gh`) to publish. Copy Markdown remains
              available.
            </p>
          )}
          {context.ghAvailable && !context.ghAuthenticated && (
            <p className="rev-pr-note">
              Sign in with `gh auth login` to publish. Copy Markdown remains
              available.
            </p>
          )}
        </>
      ) : null}
    </main>
  );
}
