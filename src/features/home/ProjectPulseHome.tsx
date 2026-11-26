import { useEffect, useMemo } from "react";
import homeKeyvisual from "../../assets/brand/home-keyvisual.jpg";
import laplaceLogo from "../../assets/brand/laplace-logo.png";
import laplaceWordmark from "../../assets/brand/laplace-wordmark.png";
import type {
  ProjectSummary,
  RookSessionSummary,
  WorkspacePulse,
} from "../../services/contracts";
import type { PageId } from "../../state/app-store";
import {
  buildHomeTelemetryCells,
  buildQuickLaunchItems,
} from "./home-telemetry";

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest('[role="dialog"], dialog[open]'));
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

  const trustPillLabel = activeProject
    ? workspaceTrusted
      ? "Trusted"
      : "Read-only"
    : "Read-only";
  const isLaplaceProject =
    activeProject?.name.trim().toLowerCase() === "laplace";

  return (
    <section className="home-stage" aria-labelledby="screen-title">
      <div className="home-stage-backdrop" aria-hidden="true">
        <img
          className="home-stage-artwork"
          src={homeKeyvisual}
          alt=""
          width={1376}
          height={768}
          decoding="async"
        />
        <div className="home-stage-scrim" />
        <div className="home-stage-grain" />
        <svg
          className="home-stage-reticles"
          viewBox="0 0 1200 700"
          preserveAspectRatio="none"
          role="presentation"
        >
          <path d="M18 44 V18 H44" />
          <path d="M1156 18 H1182 V44" />
          <path d="M18 656 V682 H44" />
          <path d="M1156 682 H1182 V656" />
        </svg>
      </div>

      <header className="home-stage-top">
        <div className="home-stage-status">
          <img
            className="home-header-logo"
            src={laplaceLogo}
            alt=""
            width={24}
            height={24}
            decoding="async"
          />
          <span
            className={`home-trust-pill${activeProject && workspaceTrusted ? " is-trusted" : ""}`}
          >
            <span className="home-trust-dot" aria-hidden="true" />
            {trustPillLabel}
          </span>
        </div>

        <dl className="home-osd" aria-label="Workspace telemetry">
          {telemetryCells.map((cell) => (
            <div key={cell.id} className={`home-osd-item tone-${cell.tone}`}>
              <dt>{cell.label}</dt>
              <dd title={`${cell.value} — ${cell.detail}`}>
                <strong>{cell.value}</strong>
                <span>{cell.detail}</span>
              </dd>
            </div>
          ))}
        </dl>
      </header>

      <div className="home-stage-middle">
        <div className="home-stage-hero">
          <div className="home-hero-lockup">
            <div className="home-hero-crest-frame" aria-hidden="true">
              <svg
                className="home-hero-crest-reticles"
                viewBox="0 0 64 64"
                fill="none"
              >
                <path d="M2 14V2H14" />
                <path d="M50 2H62V14" />
                <path d="M2 50V62H14" />
                <path d="M50 62H62V50" />
              </svg>
              <img
                className="home-hero-crest"
                src={laplaceLogo}
                alt=""
                width={42}
                height={42}
                decoding="async"
              />
            </div>

            <div className="home-hero-brand-col">
              {activeProject && !isLaplaceProject ? (
                <>
                  <span className="home-hero-title">Active workspace</span>
                  <h1 id="screen-title" className="home-hero-title is-project">
                    {activeProject.name}
                  </h1>
                </>
              ) : isLaplaceProject && activeProject ? (
                <>
                  <h1 id="screen-title" className="home-hero-wordmark-heading">
                    <img
                      className="home-hero-wordmark"
                      src={laplaceWordmark}
                      alt={activeProject.name}
                      width={176}
                      height={55}
                      decoding="async"
                    />
                  </h1>
                  <span className="home-hero-title">Active workspace</span>
                </>
              ) : (
                <>
                  <img
                    className="home-hero-wordmark"
                    src={laplaceWordmark}
                    alt="Laplace"
                    width={176}
                    height={55}
                    decoding="async"
                  />
                  <h1 id="screen-title" className="home-hero-title">
                    Local workspace
                  </h1>
                </>
              )}
            </div>
          </div>

          <p
            className={`home-stage-subtitle${activeProject ? " is-path" : ""}`}
            title={activeProject?.path}
          >
            {activeProject
              ? activeProject.path
              : "Editor, Git diffs, checks, and Rook in one local app."}
          </p>

          <ul className="home-hero-specs" aria-label="Workspace modules">
            <li>Editor</li>
            <li>Git diffs</li>
            <li>Checks</li>
            <li>Rook</li>
          </ul>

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
      </div>

      <footer className="home-filmstrip" aria-label="Quick launch">
        <div className="home-filmstrip-bar">
          <span className="home-filmstrip-title">
            {quickLaunchItems.length > 0
              ? `Quick launch · ${quickLaunchItems.length}`
              : "Standby"}
          </span>
          <span className="home-filmstrip-hints" aria-hidden="true">
            {quickLaunchItems.length > 0
              ? "1–9 Launch · O Open · W Workspace · C Changes"
              : "O Open folder · W Workspace"}
          </span>
        </div>

        {quickLaunchItems.length > 0 ? (
          <div className="home-filmstrip-track">
            {quickLaunchItems.map((item) =>
              item.kind === "rook" ? (
                <button
                  key={`rook-${item.session.id}`}
                  className="home-film-tile"
                  type="button"
                  onClick={() => onResumeRookSession(item.session.id)}
                >
                  <div className="home-film-tile-head">
                    <kbd className="home-slot-key" aria-hidden="true">
                      {item.slot}
                    </kbd>
                    <span className="home-film-kind">ROOK</span>
                  </div>
                  <strong
                    title={(
                      item.session.name ||
                      item.session.firstMessage ||
                      "Untitled Ask"
                    ).trim()}
                  >
                    {(
                      item.session.name ||
                      item.session.firstMessage ||
                      "Untitled Ask"
                    ).trim()}
                  </strong>
                  <small>
                    {item.session.messageCount} msgs ·{" "}
                    {new Date(item.session.modified).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                </button>
              ) : (
                <button
                  key={`dir-${item.project.id}`}
                  className="home-film-tile"
                  type="button"
                  disabled={projectPending}
                  onClick={() => onOpenProject(item.project.path)}
                >
                  <div className="home-film-tile-head">
                    <kbd className="home-slot-key" aria-hidden="true">
                      {item.slot}
                    </kbd>
                    <span className="home-film-kind is-folder">FOLDER</span>
                  </div>
                  <strong title={item.project.name}>{item.project.name}</strong>
                  <small title={item.project.path}>{item.project.path}</small>
                </button>
              ),
            )}
          </div>
        ) : (
          <p className="home-filmstrip-empty">
            Open a folder to populate recent workspaces and Rook sessions.
          </p>
        )}
      </footer>
    </section>
  );
}
