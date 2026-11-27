import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  QualityDecision,
  QualityFinding,
  QualityRun,
} from "../../services/contracts";
import { findingId } from "./quality-domain";
import {
  buildQualityRemediationPlan,
  buildQualityRemediationPrompt,
  buildQualityRemediationSummary,
  type QualityRemediationLaunchRequest,
  type QualityRemediationPreset,
} from "./quality-remediation";

interface Props {
  open: boolean;
  preset: QualityRemediationPreset;
  singleFinding: QualityFinding | null;
  run: QualityRun;
  selectedFingerprints: string[];
  decisions: Map<string, QualityDecision>;
  canUseWorktree: boolean;
  unsavedCount: number;
  rookWorktreeActive: boolean;
  rookBusy: boolean;
  rookModelConfigured: boolean;
  rookModelName: string | null;
  onClose: () => void;
  onOpenRookModelPicker: () => void;
  onLaunch: (request: QualityRemediationLaunchRequest) => Promise<void>;
}

export function QualityRemediationModal({
  open,
  preset,
  singleFinding,
  run,
  selectedFingerprints,
  decisions,
  canUseWorktree,
  unsavedCount,
  rookWorktreeActive,
  rookBusy,
  rookModelConfigured,
  rookModelName,
  onClose,
  onOpenRookModelPicker,
  onLaunch,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<"worktree" | "direct">(
    canUseWorktree ? "worktree" : "direct",
  );
  const [showPrompt, setShowPrompt] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    setTarget(canUseWorktree ? "worktree" : "direct");
  }, [canUseWorktree, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  const plan = useMemo(
    () =>
      buildQualityRemediationPlan({
        findings: run.findings,
        preset,
        selectedFingerprints,
        singleFinding,
        decisions,
      }),
    [decisions, preset, run.findings, selectedFingerprints, singleFinding],
  );

  const effectiveTarget =
    target === "worktree" && canUseWorktree ? "worktree" : "direct";

  const promptPreview = useMemo(() => {
    if (plan.findings.length === 0) return "";
    return buildQualityRemediationPrompt({
      plan,
      run,
      target: effectiveTarget,
    });
  }, [effectiveTarget, plan, run]);

  const dirtyWorktreeWarning =
    effectiveTarget === "worktree" &&
    !rookWorktreeActive &&
    ((run.changedFiles?.length ?? 0) > 0 || unsavedCount > 0);

  async function handleLaunch() {
    if (launching || rookBusy || plan.findings.length === 0) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      await onLaunch({
        runId: run.id,
        preset,
        findingFingerprints: plan.findings.map(findingId),
        findingPaths: plan.groups.map((g) => g.path),
        target: effectiveTarget,
        summaryText: buildQualityRemediationSummary(plan, run, effectiveTarget),
        promptText: promptPreview,
      });
      onClose();
    } catch (error) {
      setLaunchError(
        error instanceof Error
          ? error.message
          : "Could not start Rook remediation.",
      );
    } finally {
      setLaunching(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal security-remediate-modal"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <div className="anime-modal-frame">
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
        <p className="quality-kicker">ROOK // BOUNDED FIX PREFLIGHT</p>
        <h2 id={titleId}>
          {preset === "single"
            ? "Fix one quality issue"
            : `Fix ${plan.findings.length} selected issue(s)`}
        </h2>
        <p className="quality-modal-copy">
          Targeted scope: {plan.findings.length} issue(s) across{" "}
          {plan.groups.length} file(s). Model:{" "}
          <strong>{rookModelName ?? "Not configured"}</strong>. Selected finding
          metadata will be sent to your configured Rook model provider.
        </p>

        {!rookModelConfigured && (
          <div className="quality-notice">
            Configure a Rook model before sending remediation work.{" "}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenRookModelPicker();
              }}
            >
              Configure model in Rook ↗
            </button>
          </div>
        )}

        {plan.truncatedCount > 0 && (
          <p className="quality-notice">
            Batch capped at {plan.findings.length} prioritized issues;{" "}
            {plan.truncatedCount} lower-priority selection(s) omitted.
          </p>
        )}

        <div className="quality-modal-section">
          <p className="quality-kicker">EXECUTION TARGET</p>
          <div className="quality-actions">
            {canUseWorktree && (
              <button
                type="button"
                className={effectiveTarget === "worktree" ? "is-active" : ""}
                onClick={() => setTarget("worktree")}
              >
                Isolated worktree (recommended)
              </button>
            )}
            <button
              type="button"
              className={effectiveTarget === "direct" ? "is-active" : ""}
              onClick={() => setTarget("direct")}
            >
              Direct workspace
            </button>
          </div>
          {dirtyWorktreeWarning && (
            <p className="quality-notice">
              This workspace has uncommitted or unsaved edits, while a fresh Git
              worktree starts from HEAD. Use Direct workspace to edit those
              changes in place, or commit/save first.
            </p>
          )}
          <p className="quality-modal-copy">
            Verification plan: Rook edits do not certify resolution. Re-analyze
            saved project files after applying changes.
          </p>
        </div>

        <div className="quality-modal-section">
          <p className="quality-kicker">AFFECTED FILES</p>
          <ul className="quality-modal-files">
            {plan.groups.slice(0, 8).map((group) => (
              <li key={group.path}>
                <code>{group.path}</code> ({group.findings.length})
              </li>
            ))}
            {plan.groups.length > 8 && (
              <li>+ {plan.groups.length - 8} more file(s)</li>
            )}
          </ul>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowPrompt((prev) => !prev)}
            aria-expanded={showPrompt}
          >
            {showPrompt ? "Hide prompt preview" : "Preview prompt"}
          </button>
          {showPrompt && (
            <pre className="quality-prompt-preview">{promptPreview}</pre>
          )}
        </div>

        {launchError && (
          <p className="quality-notice" role="alert">
            {launchError}
          </p>
        )}

        <div className="quality-actions">
          <button type="button" disabled={launching} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="quality-primary"
            disabled={
              launching ||
              rookBusy ||
              !rookModelConfigured ||
              plan.findings.length === 0
            }
            onClick={() => void handleLaunch()}
          >
            {launching ? "Starting Rook…" : "Start Rook Fix ↗"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
