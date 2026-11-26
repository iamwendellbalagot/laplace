import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type { GitFileStatus, GitStatus } from "../../services/contracts";

function splitDiffByFile(patch: string): Record<string, string> {
  if (!patch.trim()) return {};
  const map: Record<string, string> = {};
  const sections = patch.split(/^diff --git /m);
  for (const rawSection of sections) {
    if (!rawSection.trim()) continue;
    const section = `diff --git ${rawSection}`;
    const headerMatch = /^diff --git a\/(.+?) b\/(.+)$/m.exec(section);
    if (headerMatch) {
      map[headerMatch[2]] = section;
      map[headerMatch[1]] = section;
    }
  }
  return map;
}

function statusBadgeInfo(file: GitFileStatus): { code: string; tone: string } {
  const raw = `${file.indexStatus}${file.worktreeStatus}`.trim() || "?";
  if (raw.includes("?")) return { code: "U", tone: "add" };
  if (raw.includes("A")) return { code: "A", tone: "add" };
  if (raw.includes("D")) return { code: "D", tone: "del" };
  if (raw.includes("R")) return { code: "R", tone: "rename" };
  return { code: "M", tone: "mod" };
}

function splitPathParts(filePath: string): { name: string; dir: string } {
  const parts = filePath.split("/");
  const name = parts.pop() || filePath;
  return { name, dir: parts.join("/") };
}

export function GitPanel({
  service,
  projectId,
  status: initialStatus,
  syncVersion = 0,
  onStatus,
  onOpenFile,
  onOpenInReview,
}: {
  service: AppService;
  projectId: string;
  status?: GitStatus;
  syncVersion?: number;
  onStatus: (status: GitStatus) => void;
  onOpenFile?: (relativePath: string) => void;
  onOpenInReview?: (selectedPaths: string[]) => void;
}) {
  const status = initialStatus;
  const [diff, setDiff] = useState("");
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string>();
  const [error, setError] = useState<string>();

  const refresh = useCallback(() => {
    setError(undefined);
    void Promise.all([service.gitStatus(projectId), service.gitDiff(projectId)])
      .then(([next, patch]) => {
        onStatus(next);
        setDiff(patch);
        const livePaths = next.files.map((file) => file.path);
        setSelectedPaths((current) => {
          const kept = current.filter((path) => livePaths.includes(path));
          return kept.length > 0 ? kept : livePaths;
        });
        setActiveFilePath((current) =>
          current && livePaths.includes(current) ? current : livePaths[0],
        );
      })
      .catch((failure) =>
        setError(
          failure instanceof Error
            ? failure.message
            : "Git status could not be read.",
        ),
      );
  }, [onStatus, projectId, service]);

  useEffect(() => {
    refresh();
  }, [refresh, syncVersion]);

  const diffByFile = useMemo(() => splitDiffByFile(diff), [diff]);
  const files = status?.files ?? [];
  const activeFile = files.find((f) => f.path === activeFilePath) ?? files[0];
  const activeDiff = activeFile ? (diffByFile[activeFile.path] ?? "") : "";
  const activeDiffLines = useMemo(
    () => (activeDiff ? activeDiff.split("\n") : []),
    [activeDiff],
  );
  const diffCounts = useMemo(() => {
    let adds = 0;
    let dels = 0;
    for (const line of activeDiffLines) {
      if (line.startsWith("+") && !line.startsWith("+++")) adds += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) dels += 1;
    }
    return { adds, dels };
  }, [activeDiffLines]);

  return (
    <section className="git-panel" aria-label="Git changes">
      <header className="git-header-bar">
        <div className="git-branch-meta">
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M5 4.5v7M5 10.25c0-2.5 5.5-2.1 5.5-4.75"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <circle cx="5" cy="3.25" r="1.35" fill="currentColor" />
            <circle cx="5" cy="12.25" r="1.35" fill="currentColor" />
            <circle cx="10.5" cy="4.75" r="1.35" fill="currentColor" />
          </svg>
          <strong>{status?.branch ?? "Git status"}</strong>
          <span className="git-count-pill">{files.length} changed</span>
        </div>
        <div className="git-header-actions">
          {files.length > 0 && onOpenInReview && (
            <button
              type="button"
              className="button button-primary workspace-bar-btn"
              disabled={selectedPaths.length === 0}
              onClick={() => onOpenInReview(selectedPaths)}
            >
              Review {selectedPaths.length} file(s) ↗
            </button>
          )}
          <button
            type="button"
            className="workspace-mini-btn"
            onClick={refresh}
          >
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="inline-error workspace-drawer-error">
          {error}
        </p>
      )}

      {files.length === 0 ? (
        <div className="git-empty-state">
          <p>Working tree clean — no tracked or untracked changes.</p>
        </div>
      ) : (
        <div className="git-panel-grid">
          <ul className="git-file-list" aria-label="Changed files">
            {files.map((file) => {
              const checked = selectedPaths.includes(file.path);
              const badge = statusBadgeInfo(file);
              const isSelected = activeFile?.path === file.path;
              const { name, dir } = splitPathParts(file.path);
              return (
                <li
                  key={`${file.path}:${file.indexStatus}:${file.worktreeStatus}`}
                  className={`git-file-row${isSelected ? " is-active" : ""}`}
                >
                  {onOpenInReview && (
                    <input
                      type="checkbox"
                      className="git-file-check"
                      checked={checked}
                      aria-label={`Select ${file.path} for Review`}
                      onChange={(event) =>
                        setSelectedPaths((current) =>
                          event.target.checked
                            ? [...new Set([...current, file.path])]
                            : current.filter((item) => item !== file.path),
                        )
                      }
                    />
                  )}
                  <button
                    type="button"
                    className="git-file-select"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => setActiveFilePath(file.path)}
                    onDoubleClick={() => onOpenFile?.(file.path)}
                  >
                    <span className={`git-status-badge is-${badge.tone}`}>
                      {badge.code}
                    </span>
                    <span className="git-file-names">
                      <span className="git-file-name">{name}</span>
                      {dir && <span className="git-file-dir">{dir}</span>}
                    </span>
                  </button>
                  {onOpenFile && (
                    <button
                      type="button"
                      className="workspace-mini-btn workspace-mini-btn-icon git-file-open-btn"
                      aria-label={`Open ${file.path} in editor`}
                      title="Open in editor"
                      onClick={() => onOpenFile(file.path)}
                    >
                      ↗
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="git-diff-pane" aria-label="Git diff">
            {activeFile && (
              <div className="git-diff-subhead">
                <span className="git-diff-path" title={activeFile.path}>
                  {activeFile.path}
                </span>
                <div className="git-diff-subhead-actions">
                  {activeDiff && (
                    <span className="git-diff-stat">
                      <span className="is-add">+{diffCounts.adds}</span>{" "}
                      <span className="is-del">-{diffCounts.dels}</span>
                    </span>
                  )}
                  {onOpenFile && (
                    <button
                      type="button"
                      className="workspace-mini-btn"
                      onClick={() => onOpenFile(activeFile.path)}
                    >
                      Open file ↗
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="git-diff-scroll">
              {activeDiffLines.length > 0 ? (
                <pre className="git-diff-pre">
                  {activeDiffLines.map((line, index) => {
                    const cls =
                      line.startsWith("+") && !line.startsWith("+++")
                        ? "is-add"
                        : line.startsWith("-") && !line.startsWith("---")
                          ? "is-del"
                          : line.startsWith("@@")
                            ? "is-hunk"
                            : line.startsWith("diff --git") ||
                                line.startsWith("index ") ||
                                line.startsWith("---") ||
                                line.startsWith("+++")
                              ? "is-meta"
                              : "";
                    return (
                      <span
                        key={index}
                        className={`git-diff-line${cls ? ` ${cls}` : ""}`}
                      >
                        {line || " "}
                      </span>
                    );
                  })}
                </pre>
              ) : (
                <p className="git-diff-empty">
                  {activeFile &&
                  `${activeFile.indexStatus}${activeFile.worktreeStatus}`.includes(
                    "?",
                  )
                    ? "Untracked file — open in editor to inspect contents."
                    : "No unified diff recorded for this entry."}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
