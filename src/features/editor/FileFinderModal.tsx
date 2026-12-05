import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { AppService } from "../../services/app-service";
import type { GitStatus } from "../../services/contracts";
import type { EditorDocument } from "../../state/workspace-store";
import { gitBadgesByPath } from "./FileTreeExplorer";
import { matchBufferLines, replaceInText } from "./file-finder";

export type FinderMode = "files" | "git" | "buffer";

export interface FinderOpenOptions {
  split?: boolean;
  line?: number;
  column?: number;
}

interface FinderHit {
  path?: string;
  line: number;
  column: number;
  length: number;
  text: string;
}

const MODES: { id: FinderMode; label: string }[] = [
  { id: "files", label: "01 ALL FILES" },
  { id: "git", label: "02 GIT FILES" },
  { id: "buffer", label: "03 ACTIVE BUFFER" },
];

const MAX_HITS = 120;

export function FileFinderModal({
  open,
  mode,
  service,
  projectId,
  isGitRepository,
  gitStatus,
  buffer,
  dirtyPaths,
  onModeChange,
  onOpenChange,
  onOpenFile,
  onBufferChange,
}: {
  open: boolean;
  mode: FinderMode;
  service: AppService;
  projectId?: string;
  isGitRepository: boolean;
  gitStatus?: GitStatus;
  buffer?: Pick<EditorDocument, "path" | "content">;
  dirtyPaths: string[];
  onModeChange: (mode: FinderMode) => void;
  onOpenChange: (open: boolean) => void;
  onOpenFile: (path: string, options: FinderOpenOptions) => void;
  onBufferChange: (content: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [index, setIndex] = useState(0);
  const [hits, setHits] = useState<FinderHit[]>([]);
  const [hitTotal, setHitTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [armed, setArmed] = useState(false);
  const [status, setStatus] = useState("");
  const term = query;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !projectId || mode === "buffer" || !term) {
      setHits([]);
      setHitTotal(0);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      service
        .searchProjectText(projectId, term, {
          caseSensitive,
          wholeWord,
          gitOnly: mode === "git",
          maxResults: MAX_HITS,
        })
        .then((response) => {
          if (cancelled) return;
          setHits(
            response.files.flatMap((file) =>
              file.matches.map((match) => ({
                path: file.relativePath,
                line: match.line,
                column: match.column,
                length: match.matchLength,
                text: match.lineText,
              })),
            ),
          );
          setHitTotal(response.totalMatches);
        })
        .catch(() => {
          if (cancelled) return;
          setHits([]);
          setHitTotal(0);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    term,
    caseSensitive,
    wholeWord,
    mode,
    projectId,
    service,
    isGitRepository,
    refreshKey,
  ]);

  useEffect(() => {
    setIndex(0);
    setArmed(false);
    setStatus("");
  }, [query, mode, caseSensitive, wholeWord, replacement]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(".is-active")
      ?.scrollIntoView?.({ block: "nearest" });
  }, [index]);

  const gitBadges = useMemo(() => gitBadgesByPath(gitStatus), [gitStatus]);
  const results: { items: FinderHit[]; total: number } =
    mode === "buffer"
      ? matchBufferLines(buffer?.content ?? "", term, {
          caseSensitive,
          wholeWord,
        })
      : { items: hits, total: hitTotal };
  const canReplace =
    mode === "buffer"
      ? Boolean(buffer)
      : Boolean(projectId) && (mode === "files" || isGitRepository);

  function openResult(position: number, split: boolean) {
    const hit = results.items[position];
    const path = hit?.path ?? buffer?.path;
    if (!hit || !path) return;
    onOpenFile(path, {
      split: split && Boolean(hit.path),
      line: hit.line,
      column: hit.column,
    });
    onOpenChange(false);
  }

  async function replaceAll() {
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    if (!term) return;
    if (mode === "buffer") {
      if (!buffer) return;
      const next = replaceInText(buffer.content, term, replacement, {
        caseSensitive,
        wholeWord,
      });
      onBufferChange(next.content);
      setStatus(`REPLACED ${next.count} IN BUFFER`);
      return;
    }
    if (!projectId) return;
    try {
      const result = await service.replaceProjectText(
        projectId,
        term,
        replacement,
        {
          caseSensitive,
          wholeWord,
          gitOnly: mode === "git",
          skipPaths: dirtyPaths,
        },
      );
      const skipped = result.skippedFiles
        ? ` · SKIPPED ${result.skippedFiles}`
        : "";
      setStatus(
        `REPLACED ${result.replacedMatches} IN ${result.replacedFiles} FILES${skipped}`,
      );
      setRefreshKey((key) => key + 1);
    } catch {
      setStatus("REPLACE FAILED");
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const count = results.items.length;
    const key = event.key.toLowerCase();
    if (event.key === "ArrowDown" || (event.ctrlKey && key === "n")) {
      event.preventDefault();
      setIndex((current) => (count ? (current + 1) % count : 0));
    } else if (event.key === "ArrowUp" || (event.ctrlKey && key === "p")) {
      event.preventDefault();
      setIndex((current) => (count ? (current - 1 + count) % count : 0));
    } else if (event.altKey && event.code === "KeyC") {
      event.preventDefault();
      setCaseSensitive((current) => !current);
    } else if (event.altKey && event.code === "KeyW") {
      event.preventDefault();
      setWholeWord((current) => !current);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const step = event.shiftKey ? MODES.length - 1 : 1;
      const current = MODES.findIndex((item) => item.id === mode);
      onModeChange(MODES[(current + step) % MODES.length].id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      openResult(index, event.metaKey || event.ctrlKey);
    }
  }

  const emptyMessage =
    mode === "git" && !isGitRepository
      ? "NON-GIT WORKSPACE // GIT FILES UNAVAILABLE"
      : mode === "buffer" && !buffer
        ? "NO ACTIVE BUFFER // OPEN A FILE FIRST"
        : searching
          ? "SCANNING FILE CONTENTS…"
          : results.items.length > 0
            ? null
            : term
              ? "NO MATCHES"
              : mode === "buffer"
                ? "TYPE TO SEARCH THIS BUFFER"
                : "TYPE TO SEARCH FILE CONTENTS";

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal finder-modal"
      aria-labelledby="finder-title"
      onClose={() => onOpenChange(false)}
      onClick={(event) => {
        if (event.target === dialogRef.current) onOpenChange(false);
      }}
    >
      <div className="anime-modal-frame finder-frame">
        <svg
          className="anime-modal-reticles"
          viewBox="0 0 600 400"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 18V2H18" />
          <path d="M582 2H598V18" />
          <path d="M2 382V398H18" />
          <path d="M582 398H598V382" />
        </svg>

        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">FND // TACTICAL LOCATOR</span>
            <h1 id="finder-title" className="anime-modal-title">
              Find
            </h1>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              [{results.items.length} / {results.total}]
            </span>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close finder"
              onClick={() => onOpenChange(false)}
            >
              ×
            </button>
          </div>
        </header>

        <div className="finder-modes" role="tablist" aria-label="Finder mode">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === mode}
              className={`finder-mode${item.id === mode ? " is-active" : ""}`}
              onClick={() => {
                onModeChange(item.id);
                inputRef.current?.focus();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="finder-query">
          <label className="finder-query-input">
            <span aria-hidden="true">QUERY://</span>
            <input
              ref={inputRef}
              aria-label="Find query"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
            />
          </label>
          <button
            type="button"
            className={`finder-toggle${caseSensitive ? " is-active" : ""}`}
            aria-pressed={caseSensitive}
            title="Match case (Alt+C)"
            onClick={() => {
              setCaseSensitive((current) => !current);
              inputRef.current?.focus();
            }}
          >
            Aa
          </button>
          <button
            type="button"
            className={`finder-toggle${wholeWord ? " is-active" : ""}`}
            aria-pressed={wholeWord}
            title="Whole word (Alt+W)"
            onClick={() => {
              setWholeWord((current) => !current);
              inputRef.current?.focus();
            }}
          >
            ab
          </button>
        </div>

        <div className="finder-query finder-replace">
          <label className="finder-query-input">
            <span aria-hidden="true">REPLACE://</span>
            <input
              aria-label="Replacement"
              autoComplete="off"
              spellCheck={false}
              value={replacement}
              onChange={(event) => setReplacement(event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            className={`finder-action${armed ? " is-armed" : ""}`}
            disabled={!term || !canReplace}
            onClick={() => void replaceAll()}
          >
            {armed ? "CONFIRM REPLACE" : "REPLACE ALL"}
          </button>
        </div>

        <div
          ref={listRef}
          className="finder-results"
          role="listbox"
          aria-label="Results"
        >
          {emptyMessage ? (
            <p className="finder-empty">{emptyMessage}</p>
          ) : (
            results.items.map((hit, position) => {
              const slash = hit.path?.lastIndexOf("/") ?? -1;
              const badge = hit.path ? gitBadges.get(hit.path) : undefined;
              return (
                <button
                  key={`${hit.path ?? ""}:${hit.line}:${hit.column}`}
                  type="button"
                  role="option"
                  title={hit.path}
                  aria-selected={position === index}
                  className={`finder-row${position === index ? " is-active" : ""}`}
                  onMouseEnter={() => setIndex(position)}
                  onClick={(event) =>
                    openResult(position, event.metaKey || event.ctrlKey)
                  }
                >
                  {hit.path && (
                    <>
                      <strong className="finder-row-name">
                        {hit.path.slice(slash + 1)}
                      </strong>
                      <span className="finder-row-dir">
                        {slash > 0 ? hit.path.slice(0, slash) : ""}
                      </span>
                    </>
                  )}
                  <span className="finder-line-no">L{hit.line}</span>
                  <code>
                    {hit.text.slice(0, hit.column - 1)}
                    <mark>
                      {hit.text.slice(
                        hit.column - 1,
                        hit.column - 1 + hit.length,
                      )}
                    </mark>
                    {hit.text.slice(hit.column - 1 + hit.length)}
                  </code>
                  {badge && (
                    <span className={`explorer-git-badge is-${badge.tone}`}>
                      {badge.label}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {status && (
          <p className="finder-status" role="status">
            {status}
          </p>
        )}

        <footer className="anime-modal-foot" aria-hidden="true">
          <span>↑↓ / ^N ^P Move</span>
          <span>Tab Mode</span>
          <span>Alt+C / Alt+W Options</span>
          <span>↵ Open</span>
          <span>⌘↵ Split</span>
          <span>Esc Dismiss</span>
        </footer>
      </div>
    </dialog>
  );
}
