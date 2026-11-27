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
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">
              ROOK // QUALITY REMEDIATION
            </span>
            <h2 id={titleId} className="anime-modal-title">
              {preset === "single"
                ? "Fix one quality issue"
                : `Fix ${plan.findings.length} selected issue(s)`}
            </h2>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              {plan.findings.length} ISSUE
              {plan.findings.length === 1 ? "" : "S"} · {plan.groups.length}{" "}
              FILE{plan.groups.length === 1 ? "" : "S"}
            </span>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close"
              disabled={launching}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="security-remediate-body">
          <p className="quality-modal-copy">
            Model: <strong>{rookModelName ?? "Not configured"}</strong>.
            Selected finding metadata will be sent to your configured Rook model
            provider.
          </p>

          {!rookModelConfigured && (
            <div className="security-remediate-notice is-warn">
              Configure a Rook model before sending remediation work.{" "}
              <button
                type="button"
                className="qs-text-action"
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
            <p className="security-remediate-notice is-warn">
              Batch capped at {plan.findings.length} prioritized issues;{" "}
              {plan.truncatedCount} lower-priority selection(s) omitted.
            </p>
          )}

          <div className="security-remediate-row">
            <span className="security-field-label">EXECUTION TARGET</span>
            <div className="security-remediate-target-group">
              {canUseWorktree && (
                <button
                  type="button"
                  className={`security-remediate-target-btn ${effectiveTarget === "worktree" ? "is-active" : ""}`}
                  onClick={() => setTarget("worktree")}
                >
                  Isolated worktree (recommended)
                </button>
              )}
              <button
                type="button"
                className={`security-remediate-target-btn ${effectiveTarget === "direct" ? "is-active" : ""}`}
                onClick={() => setTarget("direct")}
              >
                Direct workspace
              </button>
            </div>
            {dirtyWorktreeWarning && (
              <p className="security-remediate-notice is-warn">
                This workspace has uncommitted or unsaved edits, while a fresh
                Git worktree starts from HEAD. Use Direct workspace to edit
                those changes in place, or commit/save first.
              </p>
            )}
            <p className="security-remediate-notice">
              Verification plan: Rook edits do not certify resolution.
              Re-analyze saved project files after applying changes.
            </p>
          </div>

          <div className="security-remediate-row">
            <span className="security-field-label">AFFECTED FILES</span>
            <div className="security-remediate-manifest">
              {plan.groups.slice(0, 8).map((group) => (
                <div key={group.path} className="security-remediate-group">
                  <div className="security-remediate-group-head">
                    <strong>{group.path}</strong>
                    <span>{group.findings.length}</span>
                  </div>
                </div>
              ))}
              {plan.groups.length > 8 && (
                <p className="quality-modal-copy">
                  + {plan.groups.length - 8} more file(s)
                </p>
              )}
            </div>
          </div>

          <div className="security-remediate-prompt-wrap">
            <button
              type="button"
              className="button button-quiet qs-compact-btn"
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
            <p className="security-remediate-notice is-warn" role="alert">
              {launchError}
            </p>
          )}
        </div>

        <footer className="security-remediate-foot">
          <button
            type="button"
            className="button button-quiet"
            disabled={launching}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer"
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
        </footer>
      </div>
    </dialog>
  );
}
