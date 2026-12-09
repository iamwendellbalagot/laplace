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
  cancelBranchExplain,
  runBranchExplain,
  useBranchExplainStore,
} from "./branch-explain-runner";

const ReviewDiffEditor = lazy(() =>
  import("./ReviewDiffEditor").then((module) => ({
    default: module.ReviewDiffEditor,
  })),
);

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

  const [pickedPath, setPickedPath] = useState<string>();
  const [sideBySide, setSideBySide] = useState(false);
  const activePath = files.some((file) => file.path === pickedPath)
    ? pickedPath
    : files[0]?.path;
  const fileByPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  );
  const activeSummary = result?.files.find(
    (file) => file.path === activePath,
  )?.summary;
  const chapters = result?.chapters ?? [
    { title: "Changed files", files: files.map((file) => file.path) },
  ];

  const [diffPair, setDiffPair] = useState<GitDiffPair>();
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string>();

  useEffect(() => {
    setDiffPair(undefined);
    setDiffError(undefined);
    if (!activePath) return;
    let cancelled = false;
    setDiffLoading(true);
    void service
      .readGitFileDiffPair(projectId, activePath, {
        baseRef,
        headRef,
        useMergeBase: true,
      })
      .then((pair) => {
        if (!cancelled) setDiffPair(pair);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setDiffError(
            cause instanceof Error
              ? cause.message
              : "File diff could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activePath, baseRef, headRef, projectId, service]);

  const theme = resolveTheme(preferences ?? { theme: "dark" });
  const fontSize = preferences?.editorFontSize ?? 13;

  const statusText = busy
    ? status === "collecting"
      ? "Collecting branch diff…"
      : "Rook is explaining the branch…"
    : result
      ? `Explained with ${result.modelName ?? "Rook"}`
      : "Read-only diff. Run Explain for an overview and a file-by-file walkthrough.";

  return (
    <section className="rev-explain" aria-label="Branch explanation">
      <div className="rev-explain-bar">
        <span className="rev-explain-status">{statusText}</span>
        {busy ? (
          <button
            type="button"
            className="button button-quiet rev-compact-btn"
            onClick={() => cancelBranchExplain(service, key)}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary anime-cta-chamfer rev-compact-btn"
            disabled={!canRun || filesLoading || files.length === 0}
            onClick={() =>
              void runBranchExplain({
                service,
                projectId,
                baseRef,
                headRef,
                files,
                modelOverride,
              })
            }
          >
            {result ? "Explain again ↗" : "Explain branch ↗"}
          </button>
        )}
      </div>

      {entry?.error && (
        <p className="inline-error" role="alert">
          {entry.error}
        </p>
      )}

      {result && (
        <section className="rev-explain-overview">
          <h3>What this branch does</h3>
          <p>{result.overview || "Rook returned no overview."}</p>
        </section>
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
            chapters.map((chapter, chapterIndex) => (
              <div className="rev-explain-chapter" key={chapterIndex}>
                {chapters.length > 1 && (
                  <span className="review-role-heading">
                    {chapterIndex + 1}. {chapter.title} ({chapter.files.length})
                  </span>
                )}
                {chapter.files.map((path) => {
                  const file = fileByPath.get(path);
                  if (!file) return null;
                  const active = path === activePath;
                  return (
                    <button
                      type="button"
                      key={path}
                      className={`rev-explain-file${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setPickedPath(path)}
                    >
                      <span className="rev-explain-tag">
                        {statusTag(file.status)}
                      </span>
                      <span className="rev-explain-file-name">
                        <strong>{fileName(path)}</strong>
                        {fileDir(path) && <small>{fileDir(path)}</small>}
                      </span>
                      <span className="rev-file-delta">
                        +{file.addedLines}/-{file.removedLines}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </aside>

        <section
          className="rev-explain-diff"
          aria-label="Read-only branch diff"
        >
          {activePath && (
            <div className="rev-explain-diff-head">
              <code>{activePath}</code>
              <span className="rev-explain-readonly">
                READ-ONLY · {baseRef}...{headRef}
              </span>
              <button
                type="button"
                className="rev-mini-btn"
                onClick={() => setSideBySide((value) => !value)}
              >
                {sideBySide ? "Inline" : "Side-by-side"}
              </button>
            </div>
          )}
          {activeSummary && (
            <p className="rev-explain-file-summary">{activeSummary}</p>
          )}
          {diffError ? (
            <p className="inline-error" role="alert">
              {diffError}
            </p>
          ) : diffLoading || (activePath && !diffPair) ? (
            <p className="rev-muted-copy">Loading diff…</p>
          ) : diffPair?.kind === "text" ? (
            <Suspense
              fallback={<p className="rev-muted-copy">Loading editor…</p>}
            >
              <div className="rev-explain-editor">
                <ReviewDiffEditor
                  path={diffPair.path}
                  original={diffPair.original ?? ""}
                  modified={diffPair.modified ?? ""}
                  themeId={theme.id}
                  fontSize={fontSize}
                  sideBySide={sideBySide}
                  readOnly
                  showBlame={false}
                  onChange={() => undefined}
                />
              </div>
            </Suspense>
          ) : diffPair ? (
            <p className="review-binary-note">
              {diffPair.kind === "binary"
                ? "Binary file diff cannot be shown."
                : "File exceeds the inline diff limit."}
            </p>
          ) : null}
        </section>
      </div>
    </section>
  );
}
