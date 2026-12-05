import { useEffect, useMemo, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type { ExecutionRecord, UiPreferences } from "../../services/contracts";
import { useRookStore } from "../../state/rook-store";
import {
  buildFixDefectsPrompt,
  buildGuardrailPrompt,
  type CodeReviewChangeset,
  type CodeReviewDefect,
  type CodeReviewResult,
  type CodeReviewVerdict,
  type GuardrailTarget,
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
  onFixDefect,
  onPromoteGuardrail,
}: {
  title: string;
  defects: CodeReviewDefect[];
  onOpenDefect?: (defect: CodeReviewDefect) => void;
  onFixDefect?: (defect: CodeReviewDefect) => void;
  onPromoteGuardrail?: (
    defect: CodeReviewDefect,
    target: GuardrailTarget,
  ) => void;
}) {
  const [guardrailIndex, setGuardrailIndex] = useState<number | null>(null);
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
              {onFixDefect && (
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() => onFixDefect(defect)}
                >
                  Fix ↗
                </button>
              )}
              {onPromoteGuardrail && (
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  aria-expanded={guardrailIndex === index}
                  onClick={() =>
                    setGuardrailIndex((cur) => (cur === index ? null : index))
                  }
                >
                  Guardrail ↗
                </button>
              )}
            </div>
            {defect.detail && <p>{defect.detail}</p>}
            {defect.fix && (
              <p className="rev-review-fix">
                <span>Fix:</span> {defect.fix}
              </p>
            )}
            {onPromoteGuardrail && guardrailIndex === index && (
              <div className="rev-review-guardrail-bar">
                <span>Promote as code:</span>
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() => onPromoteGuardrail(defect, "recipe")}
                >
                  + Recipe check
                </button>
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() => onPromoteGuardrail(defect, "permission")}
                >
                  + Permission rule
                </button>
                <button
                  type="button"
                  className="button button-quiet rev-compact-btn"
                  onClick={() => onPromoteGuardrail(defect, "skill")}
                >
                  + Rook skill
                </button>
              </div>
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
  onFixDefect,
  onPromoteGuardrail,
}: {
  result: CodeReviewResult;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
  onFixDefect?: (defect: CodeReviewDefect) => void;
  onPromoteGuardrail?: (
    defect: CodeReviewDefect,
    target: GuardrailTarget,
  ) => void;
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
            onFixDefect={onFixDefect}
            onPromoteGuardrail={onPromoteGuardrail}
          />
          <DefectList
            title="Risks"
            defects={risks}
            onOpenDefect={onOpenDefect}
            onFixDefect={onFixDefect}
            onPromoteGuardrail={onPromoteGuardrail}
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
  executions,
  preferences,
  onSavePreferences,
  onOpenDefect,
  onSendToRook,
}: {
  service: AppService;
  projectId: string;
  open: boolean;
  onDismiss: () => void;
  scopeKey: string;
  scopeLabel: string;
  collect: () => Promise<CodeReviewChangeset>;
  executions?: readonly ExecutionRecord[];
  preferences?: UiPreferences;
  onSavePreferences?: (next: UiPreferences) => Promise<void> | void;
  onOpenDefect?: (defect: CodeReviewDefect) => void;
  onSendToRook?: (prompt: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const entry = useCodeReviewStore(
    (state) => state.entries[codeReviewKey(projectId, scopeKey)],
  );
  const models = useRookStore((state) => state.models);
  const providers = useRookStore((state) => state.providers);
  const currentModel = useRookStore((state) => state.currentModel);
  const [localOverride, setLocalOverride] = useState<{
    provider: string;
    id: string;
  } | null>(preferences?.reviewModel ?? null);

  useEffect(() => {
    setLocalOverride(preferences?.reviewModel ?? null);
  }, [preferences?.reviewModel]);

  const effectiveOverride = preferences
    ? (preferences.reviewModel ?? null)
    : localOverride;
  const selectableModels = useMemo(() => {
    const configured = new Set(
      providers.filter((p) => p.configured).map((p) => p.id),
    );
    const list =
      configured.size > 0
        ? models.filter((m) => configured.has(m.provider))
        : models;
    if (
      effectiveOverride &&
      !list.some(
        (m) =>
          m.provider === effectiveOverride.provider &&
          m.id === effectiveOverride.id,
      )
    ) {
      return [
        ...list,
        {
          provider: effectiveOverride.provider,
          id: effectiveOverride.id,
          name: `${effectiveOverride.provider}/${effectiveOverride.id}`,
        },
      ];
    }
    return list;
  }, [effectiveOverride, models, providers]);

  const checkEvidenceCount = useMemo(() => {
    if (!executions?.length) return 0;
    const unique = new Set(
      executions
        .filter((r) => r.status !== "running")
        .map((r) => `${r.program} ${r.args.join(" ")}`.trim()),
    );
    return unique.size;
  }, [executions]);

  const status = entry?.status ?? "idle";
  const busy = status === "collecting" || status === "running";
  const result = entry?.result ?? null;
  const mustFixDefects = result
    ? result.defects.filter((d) => d.severity === "must_fix")
    : [];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  const sendDraftToRook = onSendToRook
    ? (prompt: string) => {
        onDismiss();
        onSendToRook(prompt);
      }
    : undefined;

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
          <div className="rev-review-controls">
            <label className="rev-review-model-field">
              <span>Reviewer model</span>
              <select
                value={
                  effectiveOverride
                    ? `${effectiveOverride.provider}\0${effectiveOverride.id}`
                    : ""
                }
                disabled={busy}
                onChange={(event) => {
                  const raw = event.target.value;
                  const nextModel = raw
                    ? (() => {
                        const [provider, id] = raw.split("\0");
                        return provider && id ? { provider, id } : undefined;
                      })()
                    : undefined;
                  setLocalOverride(nextModel ?? null);
                  if (preferences && onSavePreferences) {
                    void onSavePreferences({
                      ...preferences,
                      reviewModel: nextModel,
                    });
                  }
                }}
              >
                <option value="">
                  Same as Rook ({currentModel?.name ?? "default"})
                </option>
                {selectableModels.map((model) => (
                  <option
                    key={`${model.provider}:${model.id}`}
                    value={`${model.provider}\0${model.id}`}
                  >
                    {model.name} ({model.provider})
                  </option>
                ))}
              </select>
            </label>
            <span className="rev-review-evidence-pill">
              {checkEvidenceCount > 0
                ? `${checkEvidenceCount} check${checkEvidenceCount === 1 ? "" : "s"} attached`
                : "No check evidence"}
            </span>
          </div>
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
            <ReviewVerdict
              result={result}
              onOpenDefect={onOpenDefect}
              onFixDefect={
                sendDraftToRook
                  ? (defect) =>
                      sendDraftToRook(
                        buildFixDefectsPrompt(scopeLabel, [defect]),
                      )
                  : undefined
              }
              onPromoteGuardrail={
                sendDraftToRook
                  ? (defect, target) =>
                      sendDraftToRook(buildGuardrailPrompt(defect, target))
                  : undefined
              }
            />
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
          {mustFixDefects.length > 0 && sendDraftToRook && !busy && (
            <button
              type="button"
              className="button button-quiet"
              onClick={() =>
                sendDraftToRook(
                  buildFixDefectsPrompt(scopeLabel, mustFixDefects),
                )
              }
            >
              Fix {mustFixDefects.length} Must-Fix in Rook →
            </button>
          )}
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
                executions,
                modelOverride: effectiveOverride,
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
