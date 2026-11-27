import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SecurityScanRecord } from "../../services/contracts";
import type { SecurityFinding } from "./security-domain";
import {
  buildRemediationPlan,
  buildRookRemediationPrompt,
  buildRookRemediationSummary,
  countRemediationPresetMatches,
  type SecurityRemediationLaunchRequest,
  type SecurityRemediationPreset,
} from "./security-remediation";
import type { DeepReviewAssessment } from "./security-review";

interface SecurityRemediationModalProps {
  open: boolean;
  initialPreset: SecurityRemediationPreset;
  singleFindingId: string | null;
  scan: SecurityScanRecord;
  findings: SecurityFinding[];
  selectedIds: string[];
  assessments: Record<string, DeepReviewAssessment>;
  canUseWorktree: boolean;
  workspaceTrusted: boolean;
  rookBusy: boolean;
  onClose: () => void;
  onLaunch: (request: SecurityRemediationLaunchRequest) => Promise<void>;
}

export function SecurityRemediationModal({
  open,
  initialPreset,
  singleFindingId,
  scan,
  findings,
  selectedIds,
  assessments,
  canUseWorktree,
  workspaceTrusted,
  rookBusy,
  onClose,
  onLaunch,
}: SecurityRemediationModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [preset, setPreset] =
    useState<SecurityRemediationPreset>(initialPreset);
  const [includeDependencies, setIncludeDependencies] = useState(true);
  const [target, setTarget] = useState<"worktree" | "direct">(
    canUseWorktree ? "worktree" : "direct",
  );
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  const presetCounts = useMemo(
    () => countRemediationPresetMatches(findings, selectedIds),
    [findings, selectedIds],
  );

  const plan = useMemo(
    () =>
      buildRemediationPlan({
        findings,
        preset,
        selectedIds,
        singleFindingId,
        includeDependencies,
      }),
    [findings, includeDependencies, preset, selectedIds, singleFindingId],
  );

  const dependencyCandidateCount = useMemo(
    () =>
      plan.allCandidates.filter((item) => item.category === "dependency")
        .length,
    [plan.allCandidates],
  );

  const effectiveTarget =
    target === "worktree" && canUseWorktree ? "worktree" : "direct";

  const promptPreview = useMemo(() => {
    if (plan.actionableFindings.length === 0) return "";
    return buildRookRemediationPrompt({
      plan,
      scan,
      target: effectiveTarget,
      assessments,
    });
  }, [assessments, effectiveTarget, plan, scan]);

  async function handleLaunch() {
    if (launching || rookBusy || plan.actionableFindings.length === 0) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      await onLaunch({
        scanId: scan.scanId,
        preset,
        findingIds: plan.actionableFindings.map((item) => item.id),
        target: effectiveTarget,
        summaryText: buildRookRemediationSummary(plan, scan, effectiveTarget),
        promptText: promptPreview,
      });
      onClose();
    } catch (error) {
      setLaunchError(
        error instanceof Error
          ? error.message
          : "Could not launch Rook remediation batch.",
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
      onPointerDown={(event) => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const rect = dialog.getBoundingClientRect();
        pressedOutsideRef.current =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom;
      }}
      onPointerUp={(event) => {
        const dialog = dialogRef.current;
        if (!dialog || !pressedOutsideRef.current || launching) {
          pressedOutsideRef.current = false;
          return;
        }
        const rect = dialog.getBoundingClientRect();
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom;
        pressedOutsideRef.current = false;
        if (outside) onClose();
      }}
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
            <span className="anime-modal-code">ROOK // REMEDIATION BATCH</span>
            <h1 id={titleId} className="anime-modal-title">
              Fix security findings with Rook
            </h1>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">
              {plan.actionableFindings.length} targeted
            </span>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close remediation modal"
              disabled={launching}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="security-remediate-body">
          {initialPreset !== "single" ? (
            <div className="security-remediate-row">
              <span className="security-field-label">REMEDIATION SCOPE</span>
              <div
                className="security-remediate-presets"
                role="group"
                aria-label="Remediation preset"
              >
                {(
                  [
                    {
                      id: "selected",
                      label: `Selected (${presetCounts.selectedCount})`,
                    },
                    {
                      id: "confirmed",
                      label: `Confirmed only (${presetCounts.confirmedCount})`,
                    },
                    {
                      id: "all",
                      label: `Fix All (${presetCounts.allCount})`,
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={preset === item.id}
                    className={`security-remediate-preset-btn${preset === item.id ? " is-active" : ""}`}
                    onClick={() => setPreset(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="security-remediate-controls">
            <div className="security-remediate-control-block">
              <span className="security-field-label">BUILD TARGET</span>
              <div
                className="security-remediate-target-group"
                role="group"
                aria-label="Remediation build target"
              >
                <button
                  type="button"
                  aria-pressed={effectiveTarget === "worktree"}
                  disabled={!canUseWorktree || launching}
                  title={
                    canUseWorktree
                      ? "Apply fixes in an isolated candidate Git worktree"
                      : "Requires a usable Git repository"
                  }
                  className={`security-remediate-target-btn${effectiveTarget === "worktree" ? " is-active" : ""}`}
                  onClick={() => setTarget("worktree")}
                >
                  Worktree{canUseWorktree ? " (Recommended)" : ""}
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveTarget === "direct"}
                  disabled={launching}
                  title="Edit files directly in the project workspace"
                  className={`security-remediate-target-btn${effectiveTarget === "direct" ? " is-active" : ""}`}
                  onClick={() => setTarget("direct")}
                >
                  Direct workspace
                </button>
              </div>
            </div>

            {dependencyCandidateCount > 0 ? (
              <label className="security-review-checkbox security-remediate-dep-toggle">
                <input
                  type="checkbox"
                  checked={includeDependencies}
                  disabled={launching}
                  onChange={(event) =>
                    setIncludeDependencies(event.target.checked)
                  }
                />
                <span>
                  Include {dependencyCandidateCount} dependency upgrade
                  {dependencyCandidateCount === 1 ? "" : "s"}
                </span>
              </label>
            ) : null}
          </div>

          {plan.excludedDisputedCount > 0 ||
          plan.excludedResolvedCount > 0 ||
          plan.truncatedCount > 0 ||
          plan.secretFindings.length > 0 ||
          !workspaceTrusted ||
          rookBusy ? (
            <div className="security-remediate-notices">
              {plan.excludedDisputedCount > 0 ? (
                <p className="security-remediate-notice">
                  Skipped {plan.excludedDisputedCount} disputed finding
                  {plan.excludedDisputedCount === 1 ? "" : "s"}.
                </p>
              ) : null}
              {plan.excludedResolvedCount > 0 ? (
                <p className="security-remediate-notice">
                  Skipped {plan.excludedResolvedCount} already-resolved finding
                  {plan.excludedResolvedCount === 1 ? "" : "s"}.
                </p>
              ) : null}
              {plan.truncatedCount > 0 ? (
                <p className="security-remediate-notice is-warn">
                  Capped at {plan.actionableFindings.length} highest-risk
                  findings ({plan.truncatedCount} lower-priority items omitted).
                </p>
              ) : null}
              {plan.secretFindings.length > 0 ? (
                <p className="security-remediate-notice is-warn">
                  {plan.secretFindings.length} redacted secret finding
                  {plan.secretFindings.length === 1 ? "" : "s"}: Rook will
                  refactor lookups to env vars only—rotate exposed keys
                  manually.
                </p>
              ) : null}
              {!workspaceTrusted ? (
                <p className="security-remediate-notice is-warn">
                  Launching Rook Build will trust this project workspace to edit
                  files and run verification commands.
                </p>
              ) : null}
              {rookBusy ? (
                <p className="security-remediate-notice is-warn">
                  Rook currently has an active turn running; wait for it to
                  settle before launching this batch.
                </p>
              ) : null}
            </div>
          ) : null}

          {plan.actionableFindings.length === 0 ? (
            <div className="security-remediate-empty">
              <strong>No actionable findings in this scope</strong>
              <p>
                Switch presets above, select queue findings, or enable
                dependency upgrades to build a remediation batch.
              </p>
            </div>
          ) : (
            <div className="security-remediate-manifest">
              {plan.codeGroups.map((group) => (
                <div key={group.path} className="security-remediate-group">
                  <div className="security-remediate-group-head">
                    <span>{group.path}</span>
                    <strong>{group.findings.length}</strong>
                  </div>
                  <ul>
                    {group.findings.map((finding) => (
                      <li key={finding.id}>
                        <span
                          className={`security-sev-badge is-${finding.severity}`}
                        >
                          {finding.severity.toUpperCase()}
                        </span>
                        <span className="security-remediate-line">
                          {finding.startLine != null
                            ? `L${finding.startLine}`
                            : "file"}
                        </span>
                        <span className="security-remediate-item-title">
                          {finding.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}

              {plan.dependencyFindings.length > 0 ||
              plan.advisoryOnlyDependencies.length > 0 ? (
                <div className="security-remediate-group">
                  <div className="security-remediate-group-head">
                    <span>Dependency Upgrades (Trivy)</span>
                    <strong>
                      {plan.dependencyFindings.length +
                        plan.advisoryOnlyDependencies.length}
                    </strong>
                  </div>
                  <ul>
                    {[
                      ...plan.dependencyFindings,
                      ...plan.advisoryOnlyDependencies,
                    ].map((finding) => (
                      <li key={finding.id}>
                        <span
                          className={`security-sev-badge is-${finding.severity}`}
                        >
                          {finding.severity.toUpperCase()}
                        </span>
                        <span className="security-remediate-item-title">
                          {finding.package
                            ? `${finding.package.name}@${finding.package.installedVersion ?? "?"}`
                            : finding.title}
                          {finding.package?.fixedVersion
                            ? ` → ${finding.package.fixedVersion}`
                            : " (advisory)"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}

          {plan.actionableFindings.length > 0 ? (
            <div className="security-remediate-prompt-wrap">
              <button
                type="button"
                className="security-text-action"
                onClick={() => setShowPromptPreview((value) => !value)}
              >
                {showPromptPreview ? "Hide Rook prompt" : "Preview Rook prompt"}
              </button>
              {showPromptPreview ? (
                <pre className="security-context-preview">{promptPreview}</pre>
              ) : null}
            </div>
          ) : null}

          {launchError ? (
            <p className="security-review-error" role="status">
              {launchError}
            </p>
          ) : null}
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
              launching || rookBusy || plan.actionableFindings.length === 0
            }
            onClick={() => void handleLaunch()}
          >
            {launching
              ? "Launching Rook Build…"
              : !workspaceTrusted
                ? "Trust & Launch Rook Build ↗"
                : "Launch Rook Build ↗"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
