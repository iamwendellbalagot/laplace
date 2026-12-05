import { useEffect, useRef } from "react";
import type { AppService } from "../../services/app-service";
import type {
  CodeReviewChangeset,
  CodeReviewDefect,
  CodeReviewResult,
  CodeReviewVerdict,
} from "./code-review";
import {
  cancelCodeReview,
  codeReviewKey,
  runCodeReview,
  useCodeReviewStore,
} from "./code-review-runner";

const VERDICT_STYLE: Record<
  CodeReviewVerdict,
  { label: string; tone: string }
> = {
  good_to_go: { label: "GOOD TO GO", tone: "is-good" },
  ship_with_caution: { label: "SHIP WITH CAUTION", tone: "is-caution" },
  fix_before_merge: { label: "FIX BEFORE MERGE", tone: "is-fix" },
};

function ReviewList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="rev-review-section">
      <h3>{title}</h3>
      <ul className="rev-review-list">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function DefectList({
  title,
  defects,
  onOpenDefect,
}: {
  title: string;
  defects: CodeReviewDefect[];
  onOpenDefect?: (defect: CodeReviewDefect) => void;
}) {
  if (defects.length === 0) return null;
  return (
    <section className="rev-review-section">
      <h3>
        {title} ({defects.length})
      </h3>
      <ol className="rev-review-defects">
        {defects.map((defect, index) => (
          <li
            key={`${defect.filePath}:${defect.line ?? 0}:${index}`}
            className={`rev-review-defect is-${defect.severity}`}
          >
            <div className="rev-review-defect-head">
              <strong>{defect.title}</strong>
              <code>
                {defect.filePath}
                {defect.line ? `:${defect.line}` : ""}
              </code>
              {onOpenDefect && (
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() => onOpenDefect(defect)}
                >
                  Open ↗
                </button>
              )}
            </div>
            {defect.detail && <p>{defect.detail}</p>}
            {defect.fix && (
              <p className="rev-review-fix">
                <span>Fix:</span> {defect.fix}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ReviewVerdict({
  result,
  onOpenDefect,
}: {
  result: CodeReviewResult;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
}) {
  const style = VERDICT_STYLE[result.verdict];
  const mustFix = result.defects.filter((d) => d.severity === "must_fix");
  const risks = result.defects.filter((d) => d.severity === "risk");
  const omitted = result.omittedPaths.slice(0, 5).join(", ");
  return (
    <div className="rev-review-result">
      <section className={`rev-review-verdict ${style.tone}`}>
        <span className="rev-review-verdict-label">{style.label}</span>
        <p>{result.summary || "Review complete."}</p>
      </section>
      <ReviewList title="Reasoning" items={result.reasoning} />
      <ReviewList title="Checked in the codebase" items={result.verified} />
      <ReviewList title="Not verified" items={result.gaps} />
      {result.defects.length === 0 ? (
        <p className="rev-review-clear">No defects found.</p>
      ) : (
        <>
          <DefectList
            title="Must fix"
            defects={mustFix}
            onOpenDefect={onOpenDefect}
          />
          <DefectList
            title="Risks"
            defects={risks}
            onOpenDefect={onOpenDefect}
          />
        </>
      )}
      <p className="rev-review-meta">
        {result.modelName ?? "Rook"} · {result.fileCount} files reviewed ·{" "}
        {new Date(result.createdAt).toLocaleTimeString()}
        {omitted && ` · not in diff, read by Rook: ${omitted}`}
      </p>
    </div>
  );
}

export function CodeReviewDialog({
  service,
  projectId,
  open,
  onDismiss,
  scopeKey,
  scopeLabel,
  collect,
  onOpenDefect,
}: {
  service: AppService;
  projectId: string;
  open: boolean;
  onDismiss: () => void;
  scopeKey: string;
  scopeLabel: string;
  collect: () => Promise<CodeReviewChangeset>;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const entry = useCodeReviewStore(
    (state) => state.entries[codeReviewKey(projectId, scopeKey)],
  );
  const status = entry?.status ?? "idle";
  const busy = status === "collecting" || status === "running";
  const result = entry?.result ?? null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal close-window-modal rev-review-modal"
      aria-labelledby="delta-review-title"
      onClose={onDismiss}
    >
      <div className="anime-modal-frame">
        <svg
          className="anime-modal-reticles"
          viewBox="0 0 520 320"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 16V2H16 M504 2H518V16 M2 304V318H16 M504 318H518V304" />
        </svg>
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">DELTA // AI REVIEW</span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Close review"
            onClick={onDismiss}
          >
            ×
          </button>
        </header>
        <div className="close-window-body rev-review-body">
          <h2 id="delta-review-title" className="close-window-title">
            Is this good to go?
          </h2>
          <p className="close-window-desc">
            Rook reads <code>{scopeLabel}</code>, follows the code it touches,
            and returns a verdict with its reasoning and defects.
          </p>
          {status === "collecting" && (
            <p className="rev-review-status" role="status">
              <span className="tools-draft-pulse" aria-hidden="true" />{" "}
              Collecting changed files…
            </p>
          )}
          {status === "running" && (
            <p className="rev-review-status" role="status">
              <span className="tools-draft-pulse" aria-hidden="true" /> ROOK
              INSPECTING // reading changes and the code around them
            </p>
          )}
          {entry?.error && (
            <p className="inline-error" role="alert">
              {entry.error}
            </p>
          )}
          {result && (
            <ReviewVerdict result={result} onOpenDefect={onOpenDefect} />
          )}
          {!result && !busy && !entry?.error && (
            <p className="close-window-desc">
              No review for this scope yet. Rook only reads; it cannot edit
              files or run commands.
            </p>
          )}
        </div>
        <footer className="close-window-actions">
          {busy && (
            <button
              type="button"
              className="button button-quiet"
              onClick={() => cancelCodeReview(service, projectId, scopeKey)}
            >
              Stop review
            </button>
          )}
          <button
            type="button"
            className="button button-quiet"
            onClick={onDismiss}
          >
            Close
          </button>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer"
            disabled={busy}
            onClick={() =>
              void runCodeReview({
                service,
                projectId,
                scopeKey,
                label: scopeLabel,
                collect,
              })
            }
          >
            {result ? "Run again ↗" : "Review changes ↗"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
