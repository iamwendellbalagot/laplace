import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  GitDiffPair,
  GitRefDiffFile,
  UiPreferences,
} from "../../services/contracts";
import { resolveTheme } from "../themes/registry";
import { resolveFont } from "../fonts/registry";
import {
  formatReviewClock,
  useReviewClockTick,
} from "./CodeReviewProgressPanel";
import {
  branchExplainKey,
  runBranchExplain,
  retryBranchExplainParts,
  useBranchExplainStore,
  type BranchExplainPart,
} from "./branch-explain-runner";
import {
  buildAskAboutStopPrompt,
  type BranchExplainBlock,
} from "./branch-explain";
import { buildTargetedDiff } from "./targeted-diff";

const BranchExplainDiffEditor = lazy(() =>
  import("./BranchExplainDiffEditor").then((module) => ({
    default: module.BranchExplainDiffEditor,
  })),
);

const LONG_LIST_STOPS = 12;

interface Stop extends BranchExplainBlock {
  path: string;
}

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
  onAskRook,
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
  onAskRook?: (prompt: string) => void;
}) {
  const key = branchExplainKey(projectId, baseRef, headRef);
  const entry = useBranchExplainStore((state) => state.entries[key]);
  const status = entry?.status ?? "idle";
  const busy = status === "collecting" || status === "running";
  const progress = entry?.progress ?? null;
  const result = entry?.result ?? null;
  const now = useReviewClockTick(busy);
  const elapsed =
    busy && entry?.startedAt != null
      ? formatReviewClock(now - entry.startedAt)
      : null;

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
  const stops = useMemo<Stop[]>(
    () =>
      orderedPaths.flatMap((path) =>
        [...(result?.blocksByPath[path] ?? [])]
          .sort((a, b) => a.index - b.index)
          .map((block) => ({ ...block, path })),
      ),
    [orderedPaths, result],
  );
  const stopCountByPath = useMemo(() => {
    const counts = new Map<string, number>();
    for (const stop of stops) {
      counts.set(stop.path, (counts.get(stop.path) ?? 0) + 1);
    }
    return counts;
  }, [stops]);

  const [cursor, setCursor] = useState<{
    path?: string;
    index?: number;
    ending?: boolean;
  }>({});
  const [tab, setTab] = useState<"story" | "files">("story");
  const [sideBySide, setSideBySide] = useState(false);
  const [hideUnchanged, setHideUnchanged] = useState(false);
  const [focusStop, setFocusStop] = useState(true);

  const selection: { path?: string; index?: number } =
    cursor.path !== undefined && fileByPath.has(cursor.path)
      ? cursor
      : stops[0]
        ? { path: stops[0].path, index: stops[0].index }
        : { path: orderedPaths[0] };
  const activePath = selection.path;
  const activeStop =
    selection.index === undefined
      ? undefined
      : stops.find(
          (stop) => stop.path === activePath && stop.index === selection.index,
        );
  const stopPosition = activeStop ? stops.indexOf(activeStop) : -1;
  const hasEnding = Boolean(result?.ending) && stops.length > 0;
  const endingActive = hasEnding && cursor.ending === true;
  const storyLength = stops.length + (hasEnding ? 1 : 0);
  /** Stops are 0..n-1; the ending, when present, is the position after the last stop. */
  const storyPosition = endingActive ? stops.length : stopPosition;
  const fileExplained = Boolean(
    activePath && result?.explainedPaths.includes(activePath),
  );
  const chapterByPath = useMemo(() => {
    const titles = new Map<string, string>();
    for (const group of railGroups) {
      if (!group.title) continue;
      for (const path of group.files) titles.set(path, group.title);
    }
    return titles;
  }, [railGroups]);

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

  const targeted = useMemo(() => {
    if (!focusStop || !activeStop || pair?.kind !== "text") return null;
    return buildTargetedDiff(
      pair.original ?? "",
      pair.modified ?? "",
      activeStop,
    );
  }, [activeStop, focusStop, pair]);

  function goToStop(stop: Stop) {
    setCursor({ path: stop.path, index: stop.index });
  }

  function jumpTo(position: number) {
    const clamped = Math.max(0, Math.min(storyLength - 1, position));
    if (clamped < stops.length) {
      goToStop(stops[clamped]);
      return;
    }
    const last = stops[stops.length - 1];
    setCursor({ path: last.path, index: last.index, ending: true });
  }

  function step(delta: 1 | -1) {
    if (storyLength === 0) return;
    if (storyPosition < 0) {
      jumpTo(delta === 1 ? 0 : storyLength - 1);
      return;
    }
    jumpTo(storyPosition + delta);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "j" && event.key !== "k") return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, select, textarea, [contenteditable='true'], .monaco-editor",
        )
      ) {
        return;
      }
      event.preventDefault();
      step(event.key === "j" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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

  const theme = resolveTheme(preferences ?? { theme: "dark" });
  const fontSize = preferences?.editorFontSize ?? 13;
  const fontFamily = resolveFont(preferences?.fontId).cssFamily;

  const statusLine =
    status === "collecting"
      ? `Reading changed files${entry?.loaded ? ` ${entry.loaded.done} of ${entry.loaded.total}` : ""}`
      : status === "running" && entry?.weaving
        ? "Weaving the story from every part"
        : status === "running"
          ? `Explaining · ${progress?.done ?? 0} of ${progress?.total ?? 0} parts done`
          : result
            ? `Explained with ${result.modelName ?? "Rook"}`
            : null;

  const parts: BranchExplainPart[] = entry?.parts ?? [];

  function partText(part: BranchExplainPart): string {
    switch (part.status) {
      case "queued":
        return "Queued";
      case "starting":
        return "Starting Rook…";
      case "waiting":
        return "Waiting for the model…";
      case "streaming":
        return `Writing · ${part.chars.toLocaleString()} chars`;
      case "done":
        return `Done · ${part.stops} stop(s)`;
      case "error":
        return part.error ?? "Failed";
    }
  }

  const failedParts = parts.filter((part) => part.status === "error").length;

  const story = (
    <div className="rev-explain-story">
      <div className="rev-explain-story-head">
        {(statusLine || entry?.error || (failedParts > 0 && !busy)) && (
          <div className="rev-explain-status">
            {statusLine && (
              <span>
                {statusLine}
                {elapsed ? ` · ${elapsed}` : ""}
              </span>
            )}
            {busy && progress && (
              <span
                className="rev-explain-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.done}
              >
                <span
                  style={{
                    width: `${Math.round((progress.done / progress.total) * 100)}%`,
                  }}
                />
              </span>
            )}
            {entry?.error && (
              <span className="rev-explain-error" role="alert">
                {entry.error}
              </span>
            )}
            {failedParts > 0 && !busy && (
              <button
                type="button"
                className="button button-quiet rev-compact-btn"
                onClick={() =>
                  void retryBranchExplainParts({
                    service,
                    projectId,
                    baseRef,
                    headRef,
                    files,
                    modelOverride,
                  })
                }
              >
                Retry {failedParts} failed part(s) ↗
              </button>
            )}
          </div>
        )}

        {parts.length > 0 && (
          <details className="rev-explain-parts" open={busy || undefined}>
            <summary>
              Parts · {parts.filter((part) => part.status === "done").length} of{" "}
              {parts.length} done
            </summary>
            <ol>
              {parts.map((part) => (
                <li
                  key={part.index}
                  className={`rev-explain-part is-${part.status}`}
                >
                  <span className="rev-explain-part-dot" aria-hidden="true" />
                  <span className="rev-explain-part-body">
                    <span className="rev-explain-part-label">{part.label}</span>
                    <small>{partText(part)}</small>
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}

        {result?.overview && (
          <section
            className="rev-explain-beat"
            aria-label="Where the story starts"
          >
            <span className="rev-explain-beat-label">Where it starts</span>
            <p className="rev-explain-overview">{result.overview}</p>
          </section>
        )}

        {result && result.omittedPaths.length > 0 && (
          <p className="rev-explain-note">
            {result.omittedPaths.length} file(s) are beyond the request limit.
            Open them in Files and choose Explain this file.
          </p>
        )}
      </div>
      <div className="rev-explain-story-focus">
        {endingActive && result ? (
          <article className="rev-explain-card is-ending" aria-live="polite">
            <span className="rev-explain-beat-label">Where it ends</span>
            <h3 className="rev-explain-card-title">End of the walkthrough</h3>
            <p className="rev-explain-prose">{result.ending}</p>
          </article>
        ) : activeStop ? (
          <article className="rev-explain-card" aria-live="polite">
            {chapterByPath.get(activeStop.path) && (
              <span className="rev-explain-beat-label">
                {chapterByPath.get(activeStop.path)}
              </span>
            )}
            <p className="rev-explain-location">
              {activeStop.path} · L{activeStop.startLine}
              {activeStop.endLine > activeStop.startLine
                ? `–${activeStop.endLine}`
                : ""}
            </p>
            <h3 className="rev-explain-card-title">{activeStop.title}</h3>
            <p className="rev-explain-prose">{activeStop.explanation}</p>
            {activeStop.beforeAfter && (
              <p className="rev-explain-change">
                <span>What changed</span>
                {activeStop.beforeAfter}
              </p>
            )}
            {onAskRook && (
              <div className="rev-explain-card-actions">
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() =>
                    onAskRook(
                      buildAskAboutStopPrompt({
                        baseRef,
                        headRef,
                        path: activeStop.path,
                        startLine: activeStop.startLine,
                        endLine: activeStop.endLine,
                        title: activeStop.title,
                        explanation: activeStop.explanation,
                        beforeAfter: activeStop.beforeAfter,
                      }),
                    )
                  }
                >
                  Ask Rook about this ↗
                </button>
              </div>
            )}
          </article>
        ) : !result ? (
          busy ? null : (
            <p className="rev-explain-empty">
              Run Explain branch to walk through the {files.length} changed
              file(s), one stop at a time.
            </p>
          )
        ) : fileExplained ? (
          <p className="rev-explain-empty">
            Nothing to walk through in this file. Only imports, comments, or
            unchanged code differ.
          </p>
        ) : (
          <div className="rev-explain-empty">
            <p>No walkthrough stop for this file yet.</p>
            <button
              type="button"
              className="button button-quiet rev-compact-btn"
              disabled={busy || !canRun || !activePath}
              onClick={explainFile}
            >
              Explain this file ↗
            </button>
          </div>
        )}
      </div>

      {stops.length > 0 && (
        <nav className="rev-explain-nav" aria-label="Walkthrough navigation">
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            disabled={storyPosition === 0}
            onClick={() => step(-1)}
          >
            ← Previous
          </button>
          <span className="rev-explain-position">
            {storyPosition < 0
              ? `${stops.length} stops`
              : endingActive
                ? "The end"
                : `${storyPosition + 1} / ${stops.length}`}
          </span>
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            disabled={storyPosition === storyLength - 1}
            onClick={() => step(1)}
          >
            Next →
          </button>
          <span className="rev-explain-hint" aria-hidden="true">
            j / k
          </span>
        </nav>
      )}

      <div className="rev-explain-story-list">
        {stops.length > 0 && (
          <details
            className="rev-explain-all"
            open={stops.length <= LONG_LIST_STOPS}
          >
            <summary>All {stops.length} stops</summary>
            <ol className="rev-explain-stops" aria-label="Walkthrough stops">
              {stops.map((stop, position) => {
                const active = stop === activeStop;
                const chapter = chapterByPath.get(stop.path);
                const previousChapter =
                  position > 0
                    ? chapterByPath.get(stops[position - 1].path)
                    : undefined;
                return (
                  <Fragment key={`${stop.path}#${stop.index}`}>
                    {chapter && chapter !== previousChapter && (
                      <li
                        className="rev-explain-stop-chapter"
                        aria-hidden="true"
                      >
                        {chapter}
                      </li>
                    )}
                    <li>
                      <button
                        type="button"
                        className={`rev-explain-stop${active && !endingActive ? " is-active" : ""}`}
                        aria-current={
                          active && !endingActive ? "step" : undefined
                        }
                        onClick={() => goToStop(stop)}
                      >
                        <span className="rev-explain-stop-num">
                          {position + 1}
                        </span>
                        <span className="rev-explain-stop-body">
                          <span className="rev-explain-stop-title">
                            {stop.title}
                          </span>
                          <small>
                            {fileName(stop.path)} · L{stop.startLine}
                          </small>
                        </span>
                      </button>
                    </li>
                  </Fragment>
                );
              })}
              {hasEnding && (
                <li>
                  <button
                    type="button"
                    className={`rev-explain-stop is-ending${endingActive ? " is-active" : ""}`}
                    aria-current={endingActive ? "step" : undefined}
                    onClick={() => jumpTo(stops.length)}
                  >
                    <span className="rev-explain-stop-num">■</span>
                    <span className="rev-explain-stop-body">
                      <span className="rev-explain-stop-title">
                        How it ends
                      </span>
                    </span>
                  </button>
                </li>
              )}
            </ol>
          </details>
        )}
      </div>
    </div>
  );

  const filesPane = (
    <>
      {activePath && (
        <div className="rev-explain-file-action">
          <span>
            {stopCountByPath.get(activePath) ?? 0} stop(s) in{" "}
            <code>{fileName(activePath)}</code>
          </span>
          {!fileExplained && (
            <button
              type="button"
              className="button button-quiet rev-compact-btn"
              disabled={busy || !canRun}
              onClick={explainFile}
            >
              Explain this file ↗
            </button>
          )}
        </div>
      )}
      {files.length === 0 ? (
        <p className="rev-explain-empty">
          {filesLoading
            ? "Comparing branches…"
            : "No changed files between these branches."}
        </p>
      ) : (
        railGroups.map((group, groupIndex) => (
          <section className="rev-explain-chapter" key={groupIndex}>
            {group.title && (
              <h4 className="rev-explain-chapter-title">
                {groupIndex + 1}. {group.title}
              </h4>
            )}
            <ul className="rev-explain-filelist">
              {group.files.map((path) => {
                const file = fileByPath.get(path);
                if (!file) return null;
                const active = path === activePath;
                const count = stopCountByPath.get(path) ?? 0;
                return (
                  <li key={path}>
                    <button
                      type="button"
                      className={`rev-explain-file${active ? " is-active" : ""}`}
                      aria-current={active ? "true" : undefined}
                      onClick={() => setCursor({ path })}
                    >
                      <span className="rev-explain-tag">
                        {statusTag(file.status)}
                      </span>
                      <span className="rev-explain-file-name">
                        <strong>{fileName(path)}</strong>
                        {fileDir(path) && <small>{fileDir(path)}</small>}
                      </span>
                      <span className="rev-explain-file-meta">
                        {count > 0 && (
                          <span
                            className="rev-explain-explained"
                            title={`${count} stop(s)`}
                          >
                            {count}
                          </span>
                        )}
                        <span className="rev-file-delta">
                          +{file.addedLines}/-{file.removedLines}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </>
  );

  return (
    <section className="rev-explain" aria-label="Branch walkthrough">
      <div className="rev-explain-workbench">
        <section className="rev-explain-stage" aria-label="Read-only diff">
          {activePath && (
            <header className="rev-explain-stage-bar">
              <div className="rev-explain-path">
                <code>{activePath}</code>
                <span className="rev-explain-readonly">Read-only</span>
              </div>
              <div className="rev-explain-controls">
                <button
                  type="button"
                  className={`rev-toggle-pill${sideBySide ? " is-active" : ""}`}
                  aria-pressed={sideBySide}
                  onClick={() => setSideBySide((value) => !value)}
                >
                  {sideBySide ? "Inline" : "Side-by-side"}
                </button>
                <button
                  type="button"
                  className={`rev-toggle-pill${hideUnchanged ? " is-active" : ""}`}
                  aria-pressed={hideUnchanged}
                  onClick={() => setHideUnchanged((value) => !value)}
                >
                  {hideUnchanged ? "Show all lines" : "Hide unchanged"}
                </button>
                {activeStop && (
                  <button
                    type="button"
                    className={`rev-toggle-pill${focusStop ? " is-active" : ""}`}
                    aria-pressed={focusStop}
                    onClick={() => setFocusStop((value) => !value)}
                  >
                    Only this stop
                  </button>
                )}
              </div>
            </header>
          )}
          <div className="rev-explain-editor">
            {pair?.kind === "text" ? (
              <Suspense
                fallback={<p className="rev-muted-copy">Loading editor…</p>}
              >
                <BranchExplainDiffEditor
                  path={pair.path}
                  original={targeted?.original ?? pair.original ?? ""}
                  modified={pair.modified ?? ""}
                  target={targeted?.target ?? null}
                  themeId={theme.id}
                  fontSize={fontSize}
                  fontFamily={fontFamily}
                  sideBySide={sideBySide}
                  hideUnchanged={hideUnchanged}
                />
              </Suspense>
            ) : pairError ? (
              <p className="inline-error" role="alert">
                {pairError}
              </p>
            ) : pair ? (
              <p className="review-binary-note">
                {pair.kind === "binary"
                  ? "Binary file diff cannot be shown."
                  : "File exceeds the inline diff limit."}
              </p>
            ) : diffLoading || loadingPath === activePath ? (
              <p className="rev-muted-copy">Loading diff…</p>
            ) : null}
          </div>
        </section>

        <aside className="rev-explain-side" aria-label="Walkthrough">
          <div
            className="rev-explain-tabs"
            role="tablist"
            aria-label="Walkthrough view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "story"}
              className={`rev-explain-tab${tab === "story" ? " is-active" : ""}`}
              onClick={() => setTab("story")}
            >
              Story <span>{stops.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "files"}
              className={`rev-explain-tab${tab === "files" ? " is-active" : ""}`}
              onClick={() => setTab("files")}
            >
              Files <span>{files.length}</span>
            </button>
          </div>
          <div className="rev-explain-side-body">
            {tab === "story" ? (
              story
            ) : (
              <div className="rev-explain-files-scroll">{filesPane}</div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
