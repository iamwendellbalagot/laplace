import { useEffect, useMemo, useState } from "react";
import laplaceWordmark from "../../assets/brand/laplace-wordmark.png";
import type {
  ProjectSummary,
  RookSessionSummary,
  WorkspacePulse,
} from "../../services/contracts";
import type { PageId } from "../../state/app-store";
import { HomeMiniCrest, HomeRadarEmblem } from "./HomeRadarEmblem";
import {
  buildHomeTelemetryCells,
  buildQuickLaunchItems,
} from "./home-telemetry";

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest('[role="dialog"]'));
}

export function ProjectPulseHome({
  activeProject,
  recentProjects,
  workspacePulse,
  rookSessions,
  projectPending,
  browserPreview,
  workspaceTrusted = false,
  rookConnected = false,
  rookMode = "ask",
  onOpenProject,
  onNavigate,
  onResumeRookSession,
}: {
  activeProject?: ProjectSummary;
  recentProjects: ProjectSummary[];
  workspacePulse: WorkspacePulse | null;
  rookSessions: RookSessionSummary[];
  projectPending: boolean;
  browserPreview: boolean;
  workspaceTrusted?: boolean;
  rookConnected?: boolean;
  rookMode?: "ask" | "build";
  onOpenProject: (path?: string) => void;
  onNavigate: (page: PageId) => void;
  onResumeRookSession: (id: string) => void;
}) {
  const [sweepPaused, setSweepPaused] = useState(false);

  const dirtyTotal =
    (workspacePulse?.dirtyCount ?? 0) + (workspacePulse?.untrackedCount ?? 0);
  const telemetryCells = useMemo(
    () =>
      buildHomeTelemetryCells({
        activeProject,
        workspacePulse,
        workspaceTrusted,
        rookConnected,
        rookMode,
      }),
    [activeProject, workspacePulse, workspaceTrusted, rookConnected, rookMode],
  );
  const quickLaunchItems = useMemo(
    () =>
      buildQuickLaunchItems({
        activeProject,
        rookSessions,
        recentProjects,
      }),
    [activeProject, rookSessions, recentProjects],
  );

  const rookLaunchItems = quickLaunchItems.filter(
    (item) => item.kind === "rook",
  );
  const projectLaunchItems = quickLaunchItems.filter(
    (item) => item.kind === "project",
  );
  const hasSecondaryLists =
    rookLaunchItems.length > 0 || recentProjects.length > 0;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableKeyboardTarget(event.target)
      ) {
        return;
      }

      if (event.key >= "1" && event.key <= "9") {
        const slot = Number(event.key);
        const match = quickLaunchItems.find((item) => item.slot === slot);
        if (!match) return;
        event.preventDefault();
        if (match.kind === "rook") {
          onResumeRookSession(match.session.id);
        } else if (!projectPending) {
          onOpenProject(match.project.path);
        }
        return;
      }

      const lower = event.key.toLowerCase();
      if (lower === "o" && !projectPending && !browserPreview) {
        event.preventDefault();
        onOpenProject();
      } else if (lower === "w") {
        event.preventDefault();
        onNavigate("editor");
      } else if (lower === "c" && activeProject?.isGitRepository) {
        event.preventDefault();
        onNavigate("changes");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    quickLaunchItems,
    activeProject?.isGitRepository,
    browserPreview,
    projectPending,
    onNavigate,
    onOpenProject,
    onResumeRookSession,
  ]);

  const lockBadge = activeProject
    ? workspaceTrusted
      ? "TRUSTED WORKSPACE"
      : "READ-ONLY LOCK"
    : "SAFE STANDBY";

  return (
    <section
      className={`home-page${hasSecondaryLists ? " home-page-with-lists" : ""}`}
      aria-labelledby="screen-title"
    >
      <div className="home-copy">
        <div className="home-hud-bar">
          <span className="eyebrow">SYS-01 // LOCAL WORKSPACE</span>
          <span
            className={`home-hud-badge${activeProject && workspaceTrusted ? " is-trusted" : ""}`}
          >
            {lockBadge}
          </span>
        </div>

        <div className="home-wordmark-row">
          <img
            className="home-brand-wordmark"
            src={laplaceWordmark}
            alt="Laplace"
            width={144}
            height={45}
            decoding="async"
          />
          <span className="home-wordmark-ver" aria-hidden="true">
            GLASS-BOX IDE // VER 0.1
          </span>
        </div>

        <h1 id="screen-title">
          Code when you want.
          <br />
          Delegate when you need.
        </h1>
        <p className="home-intro">
          Understand, change, and verify software in one local-first glass-box
          workflow.
        </p>

        <div
          className="home-telemetry-grid"
          role="region"
          aria-label="Workspace telemetry"
        >
          {telemetryCells.map((cell) => (
            <div
              key={cell.id}
              className={`home-telemetry-cell tone-${cell.tone}`}
            >
              <span className="home-telemetry-label">{cell.label}</span>
              <strong title={cell.value}>{cell.value}</strong>
              <small title={cell.detail}>{cell.detail}</small>
            </div>
          ))}
        </div>

        <p className="home-note">
          Opening a folder never runs project code. Package scripts, shells, and
          agent tools remain locked until you explicitly trust or invoke them.
        </p>

        <div className="home-actions">
          {activeProject ? (
            <>
              <button
                className="button button-primary home-action-chamfer"
                type="button"
                onClick={() => onNavigate("editor")}
              >
                Return to workspace
                <kbd className="home-keycap" aria-hidden="true">
                  W
                </kbd>
              </button>
              <button
                className="button button-quiet"
                type="button"
                disabled={projectPending || browserPreview}
                onClick={() => onOpenProject()}
              >
                {browserPreview
                  ? "Open project · desktop app only"
                  : projectPending
                    ? "Opening…"
                    : "Open project folder"}
                {!projectPending && !browserPreview && (
                  <kbd className="home-keycap" aria-hidden="true">
                    O
                  </kbd>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                className="button button-primary home-action-chamfer"
                type="button"
                disabled={projectPending || browserPreview}
                onClick={() => onOpenProject()}
              >
                {browserPreview
                  ? "Open project · desktop app only"
                  : projectPending
                    ? "Opening…"
                    : "Open project folder"}
                {!projectPending && !browserPreview && (
                  <kbd className="home-keycap" aria-hidden="true">
                    O
                  </kbd>
                )}
              </button>
              <button
                className="button button-quiet"
                type="button"
                onClick={() => onNavigate("editor")}
              >
                View workspace shell
                <kbd className="home-keycap" aria-hidden="true">
                  W
                </kbd>
              </button>
            </>
          )}
          {activeProject?.isGitRepository && (
            <button
              className="button button-quiet"
              type="button"
              onClick={() => onNavigate("changes")}
            >
              Review changes{dirtyTotal > 0 ? ` (${dirtyTotal})` : ""}
              <kbd className="home-keycap" aria-hidden="true">
                C
              </kbd>
            </button>
          )}
        </div>
      </div>

      {hasSecondaryLists ? (
        <aside className="home-secondary" aria-label="Quick launch dock">
          <div className="home-secondary-head">
            <div className="home-secondary-title">
              <HomeMiniCrest />
              <span className="eyebrow">DISPATCH // QUICK LAUNCH</span>
            </div>
            <span className="home-dock-status" aria-hidden="true">
              {quickLaunchItems.length} SLOTS
            </span>
          </div>

          {rookLaunchItems.length > 0 && (
            <section
              className="recent-projects"
              aria-label="Recent Rook sessions"
            >
              <p className="eyebrow">LOG // RECENT ROOK</p>
              {rookLaunchItems.map((item) => {
                if (item.kind !== "rook") return null;
                const { session, slot } = item;
                return (
                  <button
                    className="recent-project-item"
                    key={session.id}
                    type="button"
                    onClick={() => onResumeRookSession(session.id)}
                  >
                    <kbd className="home-slot-key" aria-hidden="true">
                      {slot}
                    </kbd>
                    <span>
                      <strong>
                        {(
                          session.name ||
                          session.firstMessage ||
                          "Untitled Ask"
                        ).trim()}
                      </strong>
                      <small>
                        LOG · {session.messageCount} msgs ·{" "}
                        {new Date(session.modified).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </small>
                    </span>
                  </button>
                );
              })}
            </section>
          )}

          {recentProjects.length > 0 && (
            <section className="recent-projects" aria-label="Recent projects">
              <p className="eyebrow">DIR // RECENT FOLDERS · NO TOOLS RUN</p>
              {recentProjects.map((project, index) => {
                const slotItem = projectLaunchItems.find(
                  (item) =>
                    item.kind === "project" && item.project.id === project.id,
                );
                const slot = slotItem?.slot;
                return (
                  <button
                    className="recent-project-item"
                    key={project.id}
                    type="button"
                    disabled={projectPending}
                    onClick={() => onOpenProject(project.path)}
                  >
                    {slot !== undefined ? (
                      <kbd className="home-slot-key" aria-hidden="true">
                        {slot}
                      </kbd>
                    ) : (
                      <span className="project-avatar" aria-hidden="true">
                        {project.name.slice(0, 1)}
                      </span>
                    )}
                    <span>
                      <strong>{project.name}</strong>
                      <small title={project.path}>
                        DIR#{index + 1} · {project.path}
                      </small>
                    </span>
                  </button>
                );
              })}
            </section>
          )}

          <footer className="home-secondary-footer" aria-hidden="true">
            <span>KEYS: 1–9 LAUNCH · O OPEN · W WORKSPACE · C CHANGES</span>
          </footer>
        </aside>
      ) : (
        <HomeRadarEmblem
          targetLabel={
            activeProject ? activeProject.name.toUpperCase() : "STANDBY"
          }
          sweepPaused={sweepPaused}
          onToggleSweep={() => setSweepPaused((prev) => !prev)}
        />
      )}
    </section>
  );
}
