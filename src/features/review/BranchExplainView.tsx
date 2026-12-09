import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  GitDiffPair,
  GitRefDiffFile,
  UiPreferences,
} from "../../services/contracts";
import { resolveTheme } from "../themes/registry";
import {
  branchExplainKey,
  runBranchExplain,
  useBranchExplainStore,
} from "./branch-explain-runner";
import type { BranchExplainBlock, LogicKind } from "./branch-explain";
import { deriveLogicBlocks } from "./logic-blocks";

const ReviewDiffEditor = lazy(() =>
  import("./ReviewDiffEditor").then((module) => ({
    default: module.ReviewDiffEditor,
  })),
);

const LAST_BLOCK = Number.MAX_SAFE_INTEGER;

const KIND_LABEL: Record<LogicKind, string> = {
  setup: "SETUP",
  function: "FUNCTION",
  component: "COMPONENT",
  hook: "HOOK",
  state: "STATE",
  types: "TYPES",
  logic: "LOGIC",
  io: "I/O",
  ui: "UI",
  tests: "TESTS",
  config: "CONFIG",
  other: "OTHER",
};

function fileName(path: string): string {
  const clean = path.replace(/\/+$/, "");
  return clean.split("/").at(-1) || clean;
}

function fileDir(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

function statusTag(status: string): string {
  if (status === "added") return "ADD";
  if (status === "deleted") return "DEL";
  if (status === "renamed") return "REN";
  return "MOD";
}

export function BranchExplainView({
  service,
  projectId,
  baseRef,
  headRef,
  files,
  filesLoading,
  canRun,
  modelOverride,
  preferences,
}: {
  service: AppService;
  projectId: string;
  baseRef: string;
  headRef: string;
  files: readonly GitRefDiffFile[];
  filesLoading: boolean;
  canRun: boolean;
  modelOverride: { provider: string; id: string } | null;
  preferences?: UiPreferences;
}) {
  const key = branchExplainKey(projectId, baseRef, headRef);
  const entry = useBranchExplainStore((state) => state.entries[key]);
  const status = entry?.status ?? "idle";
  const busy = status === "collecting" || status === "running";
  const result = entry?.result ?? null;

  const fileByPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  );
  const railGroups = useMemo(() => {
    const seen = new Set<string>();
    const groups: { title: string | null; files: string[] }[] = [];
    for (const chapter of result?.chapters ?? []) {
      const paths = chapter.files.filter(
        (path) => fileByPath.has(path) && !seen.has(path),
      );
      paths.forEach((path) => seen.add(path));
      if (paths.length > 0) groups.push({ title: chapter.title, files: paths });
    }
    const rest = files
      .map((file) => file.path)
      .filter((path) => !seen.has(path));
    if (rest.length > 0) groups.push({ title: null, files: rest });
    return groups;
  }, [fileByPath, files, result?.chapters]);
  const orderedPaths = useMemo(
    () => railGroups.flatMap((group) => group.files),
    [railGroups],
  );

  const [cursor, setCursor] = useState<{ path?: string; block: number }>({
    block: 0,
  });
  const [sideBySide, setSideBySide] = useState(false);
  const [hideUnchanged, setHideUnchanged] = useState(true);
  const activePath =
    cursor.path !== undefined && orderedPaths.includes(cursor.path)
      ? cursor.path
      : orderedPaths[0];
  const activeFileIndex = activePath ? orderedPaths.indexOf(activePath) : -1;

  const [loaded, setLoaded] = useState<{
    pair?: GitDiffPair;
    error?: string;
    path?: string;
  }>({});
  const [loadingPath, setLoadingPath] = useState<string>();

  useEffect(() => {
    if (!activePath) return;
    let cancelled = false;
    setLoadingPath(activePath);
    void service
      .readGitFileDiffPair(projectId, activePath, {
        baseRef,
        headRef,
        useMergeBase: true,
      })
      .then((pair) => {
        if (!cancelled) setLoaded({ pair, path: activePath });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLoaded({
            path: activePath,
            error:
              cause instanceof Error
                ? cause.message
                : "File diff could not be loaded.",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPath(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [activePath, baseRef, headRef, projectId, service]);

  const pair = loaded.path === activePath ? loaded.pair : undefined;
  const pairError = loaded.path === activePath ? loaded.error : undefined;
  const diffLoading = loadingPath === activePath && !pair && !pairError;
  const blocks = useMemo(
    () =>
      pair?.kind === "text"
        ? deriveLogicBlocks(pair.original ?? "", pair.modified ?? "")
        : [],
    [pair],
  );
  const activeBlock = Math.min(cursor.block, Math.max(0, blocks.length - 1));
  const block = blocks[activeBlock];
  const explanation: BranchExplainBlock | undefined =
    activePath && block
      ? result?.blocksByPath[activePath]?.find(
          (item) => item.index === block.index,
        )
      : undefined;
  const fileExplained = Boolean(
    activePath && result?.explainedPaths.includes(activePath),
  );

  function goTo(path: string, index: number) {
    setCursor({ path, block: index });
  }

  function step(delta: 1 | -1) {
    const nextBlock = activeBlock + delta;
    if (nextBlock >= 0 && nextBlock < blocks.length) {
      goTo(activePath!, nextBlock);
      return;
    }
    const nextPath = orderedPaths[activeFileIndex + delta];
    if (!nextPath) return;
    goTo(nextPath, delta === 1 ? 0 : LAST_BLOCK);
  }

  const atStart = activeFileIndex <= 0 && activeBlock <= 0;
  const atEnd =
    activeFileIndex >= orderedPaths.length - 1 &&
    activeBlock >= blocks.length - 1;

  const explainFile = () => {
    if (!activePath) return;
    void runBranchExplain({
      service,
      projectId,
      baseRef,
      headRef,
      files,
      paths: [activePath],
      modelOverride,
    });
  };

  const progress = entry?.progress;
  const statusText =
    status === "collecting"
      ? "Collecting changed code…"
      : status === "running"
        ? progress
          ? `Explaining part ${progress.done + 1} of ${progress.total}…`
          : "Rook is explaining the logic blocks…"
        : result
          ? `Explained with ${result.modelName ?? "Rook"}${result.omittedPaths.length > 0 ? ` · ${result.omittedPaths.length} file(s) beyond the 6-part limit; explain them individually` : ""}`
          : "Read-only diff. Run Explain branch to walk through each logic block.";

  const theme = resolveTheme(preferences ?? { theme: "dark" });
  const fontSize = preferences?.editorFontSize ?? 13;

  return (
    <section className="rev-explain" aria-label="Branch explanation">
      <div className="rev-explain-status-line">
        <span>{statusText}</span>
        {entry?.error && (
          <span className="rev-explain-error" role="alert">
            {entry.error}
          </span>
        )}
      </div>

      {result?.overview && (
        <details className="rev-explain-overview" open>
          <summary>What this branch does</summary>
          <p>{result.overview}</p>
        </details>
      )}

      <div className="rev-explain-workbench">
        <aside className="rev-explain-rail" aria-label="Changed files">
          {files.length === 0 ? (
            <p className="rev-muted-copy">
              {filesLoading
                ? "Comparing branches…"
                : "No changed files between these branches."}
            </p>
          ) : (
            railGroups.map((group, groupIndex) => (
              <div className="rev-explain-chapter" key={groupIndex}>
                {group.title && (
                  <span className="rev-explain-chapter-title">
                    {groupIndex + 1}. {group.title} ({group.files.length})
                  </span>
                )}
                {group.files.map((path) => {
                  const file = fileByPath.get(path);
                  if (!file) return null;
                  const active = path === activePath;
                  const explained = result?.explainedPaths.includes(path);
                  return (
                    <div key={path} className="rev-explain-file-group">
                      <button
                        type="button"
                        className={`rev-explain-file${active ? " is-active" : ""}`}
                        aria-current={active ? "true" : undefined}
                        onClick={() => goTo(path, 0)}
                      >
                        <span className="rev-explain-tag">
                          {statusTag(file.status)}
                        </span>
                        <span className="rev-explain-file-name">
                          <strong>{fileName(path)}</strong>
                          {fileDir(path) && <small>{fileDir(path)}</small>}
                        </span>
                        <span className="rev-explain-file-meta">
                          {explained && (
                            <span
                              className="rev-explain-explained"
                              title="Blocks explained"
                            >
                              ✓
                            </span>
                          )}
                          <span className="rev-file-delta">
                            +{file.addedLines}/-{file.removedLines}
                          </span>
                        </span>
                      </button>
                      {active && blocks.length > 0 && (
                        <ol
                          className="rev-explain-blocks"
                          aria-label="Logic blocks in this file"
                        >
                          {blocks.map((item, index) => {
                            const described = result?.blocksByPath[path]?.find(
                              (entry) => entry.index === item.index,
                            );
                            return (
                              <li key={item.index}>
                                <button
                                  type="button"
                                  className={`rev-explain-block-link${index === activeBlock ? " is-active" : ""}`}
                                  aria-current={
                                    index === activeBlock ? "true" : undefined
                                  }
                                  onClick={() => goTo(path, index)}
                                >
                                  <span className="rev-explain-kind">
                                    {described
                                      ? KIND_LABEL[described.kind]
                                      : "BLOCK"}
                                  </span>
                                  <span className="rev-explain-block-name">
                                    {described?.name || item.name}
                                  </span>
                                  <small>
                                    L{item.startLine}–{item.endLine}
                                  </small>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </aside>

        <section
          className="rev-explain-stage"
          aria-label="Read-only branch diff"
        >
          {activePath && (
            <div className="rev-explain-stage-head">
              <div className="rev-explain-crumb">
                <code>{activePath}</code>
                <span className="rev-explain-readonly">READ-ONLY</span>
                <span className="rev-explain-position">
                  File {activeFileIndex + 1} / {orderedPaths.length}
                </span>
              </div>
              <div className="rev-explain-controls">
                <button
                  type="button"
                  className="rev-mini-btn"
                  aria-pressed={hideUnchanged}
                  onClick={() => setHideUnchanged((value) => !value)}
                >
                  {hideUnchanged ? "Show all lines" : "Hide unchanged"}
                </button>
                <button
                  type="button"
                  className="rev-mini-btn"
                  aria-pressed={sideBySide}
                  onClick={() => setSideBySide((value) => !value)}
                >
                  {sideBySide ? "Inline" : "Side-by-side"}
                </button>
              </div>
            </div>
          )}

          {blocks.length > 0 && (
            <div className="rev-explain-nav">
              <button
                type="button"
                className="button button-quiet rev-compact-btn"
                disabled={atStart}
                onClick={() => step(-1)}
              >
                ← Prev block
              </button>
              <span className="rev-explain-block-count">
                Block {activeBlock + 1} / {blocks.length}
              </span>
              <button
                type="button"
                className="button button-quiet rev-compact-btn"
                disabled={atEnd}
                onClick={() => step(1)}
              >
                Next block →
              </button>
              <div
                className="rev-explain-pills"
                role="group"
                aria-label="Jump to block"
              >
                {blocks.map((_, index) => (
                  <button
                    type="button"
                    key={index}
                    className={`rev-explain-pill${index === activeBlock ? " is-active" : ""}`}
                    aria-pressed={index === activeBlock}
                    onClick={() => goTo(activePath!, index)}
                  >
                    {index + 1}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activePath && (
            <div className="rev-explain-card" aria-live="polite">
              {pairError ? (
                <p className="inline-error" role="alert">
                  {pairError}
                </p>
              ) : diffLoading ? (
                <p className="rev-muted-copy">Loading diff…</p>
              ) : blocks.length === 0 ? (
                <p className="rev-muted-copy">
                  {pair?.kind === "binary"
                    ? "Binary file. No text blocks to explain."
                    : pair?.kind === "text"
                      ? "No text changes in this file."
                      : "This file is too large to explain inline."}
                </p>
              ) : explanation ? (
                <>
                  <div className="rev-explain-card-head">
                    <span className="rev-explain-kind">
                      {KIND_LABEL[explanation.kind]}
                    </span>
                    <strong>{explanation.name || block?.name}</strong>
                    <code>
                      L{block?.startLine}–{block?.endLine}
                    </code>
                  </div>
                  <dl className="rev-explain-sections">
                    <div>
                      <dt>Why</dt>
                      <dd>{explanation.why}</dd>
                    </div>
                    <div>
                      <dt>How it works</dt>
                      <dd>{explanation.how}</dd>
                    </div>
                    {explanation.beforeAfter && (
                      <div>
                        <dt>Before → after</dt>
                        <dd>{explanation.beforeAfter}</dd>
                      </div>
                    )}
                  </dl>
                </>
              ) : busy ? (
                <p className="rev-muted-copy">
                  Rook is explaining this file’s blocks…
                </p>
              ) : (
                <div className="rev-explain-card-empty">
                  <p className="rev-muted-copy">
                    {fileExplained
                      ? "Rook did not explain this block. Explain the file again to retry."
                      : "This file has not been explained yet."}
                  </p>
                  <button
                    type="button"
                    className="button button-quiet rev-compact-btn"
                    disabled={busy || !canRun}
                    onClick={explainFile}
                  >
                    {fileExplained
                      ? "Explain file again ↗"
                      : "Explain this file ↗"}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="rev-explain-editor">
            {pair?.kind === "text" ? (
              <Suspense
                fallback={<p className="rev-muted-copy">Loading editor…</p>}
              >
                <ReviewDiffEditor
                  path={pair.path}
                  original={pair.original ?? ""}
                  modified={pair.modified ?? ""}
                  themeId={theme.id}
                  fontSize={fontSize}
                  sideBySide={sideBySide}
                  readOnly
                  revealLine={block?.startLine}
                  hideUnchanged={hideUnchanged}
                  showBlame={false}
                  onChange={() => undefined}
                />
              </Suspense>
            ) : pair ? (
              <p className="review-binary-note">
                {pair.kind === "binary"
                  ? "Binary file diff cannot be shown."
                  : "File exceeds the inline diff limit."}
              </p>
            ) : pairError ? null : (
              <p className="rev-muted-copy">Loading diff…</p>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
