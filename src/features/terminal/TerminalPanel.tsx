import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import type { AppService } from "../../services/app-service";
import type { TerminalEvent } from "../../services/contracts";
import { terminalColorsFor } from "../themes/adapters/terminal";
import { getTheme } from "../themes/registry";
import { resolveFont } from "../fonts/registry";

interface Props {
  service: AppService;
  workspaceId: string;
  projectPath?: string;
  browserPreview: boolean;
  trusted: boolean;
  themeId?: string;
  fontFamily?: string;
  onTrust: () => Promise<void>;
  onUntrust?: () => Promise<void>;
}

export function TerminalPanel({
  service,
  workspaceId,
  projectPath,
  browserPreview,
  trusted,
  themeId = "laplace-dark",
  fontFamily = resolveFont().cssFamily,
  onTrust,
  onUntrust,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const themeRef = useRef(themeId);
  themeRef.current = themeId;
  const fontFamilyRef = useRef(fontFamily);
  fontFamilyRef.current = fontFamily;
  const refitRef = useRef<(() => void) | null>(null);
  const [error, setError] = useState<string>();
  const [restartNonce, setRestartNonce] = useState(0);
  const [trusting, setTrusting] = useState(false);
  const workspaceLabel =
    projectPath?.split(/[\\/]/).filter(Boolean).at(-1) || workspaceId;

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = terminalColorsFor(getTheme(themeId));
    }
  }, [themeId]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontFamily = fontFamily;
    void document.fonts.ready.then(() => refitRef.current?.());
  }, [fontFamily]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || browserPreview || !trusted) return;
    const id = crypto.randomUUID().replaceAll("-", "");
    const terminal = new Terminal({
      convertEol: false,
      fontFamily: fontFamilyRef.current,
      fontSize: 12,
      theme: terminalColorsFor(getTheme(themeRef.current)),
    });
    terminalRef.current = terminal;
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    fit.fit();
    let unlisten: (() => void) | undefined;
    let stopped = false;
    const sendResize = () =>
      void service
        .writeTerminal(id, workspaceId, undefined, terminal.rows, terminal.cols)
        .catch(() => undefined);
    const resize = new ResizeObserver(() => {
      if (host.clientWidth > 0 && host.clientHeight > 0) {
        fit.fit();
        sendResize();
      }
    });
    resize.observe(host);
    refitRef.current = () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) {
        fit.fit();
        sendResize();
      }
    };
    void service
      .listenTerminal((event: TerminalEvent) => {
        if (event.sessionId !== id || event.workspaceId !== workspaceId) return;
        if (event.kind === "output" && event.data) terminal.write(event.data);
        if (event.kind === "exited")
          terminal.write(
            `\r\n[process exited${event.exitCode === null ? "" : ` with code ${event.exitCode}`} ]\r\n`,
          );
      })
      .then(async (stop) => {
        if (stopped) {
          stop();
          return;
        }
        unlisten = stop;
        await service.startTerminal(id, workspaceId);
      })
      .then(() => {
        terminal.write(`Laplace terminal · ${workspaceLabel}\r\n`);
        sendResize();
        terminal.onData(
          (data) =>
            void service
              .writeTerminal(id, workspaceId, data)
              .catch((failure) => setError(String(failure))),
        );
      })
      .catch((failure) =>
        setError(
          failure instanceof Error
            ? failure.message
            : "Terminal could not be started.",
        ),
      );
    return () => {
      stopped = true;
      resize.disconnect();
      refitRef.current = null;
      unlisten?.();
      terminalRef.current = null;
      void service.stopTerminal(id, workspaceId).catch(() => undefined);
      terminal.dispose();
    };
  }, [
    browserPreview,
    restartNonce,
    service,
    trusted,
    workspaceId,
    workspaceLabel,
  ]);

  return (
    <section
      className={`terminal-panel${!browserPreview && trusted ? " terminal-panel-active" : ""}`}
      aria-label="Workspace terminal"
    >
      {browserPreview ? (
        <div className="workspace-drawer-empty">
          <p role="status">Terminal requires the native desktop app.</p>
        </div>
      ) : !trusted ? (
        <div className="terminal-trust-card">
          <div className="terminal-trust-head">
            <span className="terminal-trust-prompt" aria-hidden="true">
              $
            </span>
            <div>
              <strong>Trust {workspaceLabel} to start interactive shell</strong>
              <p>
                Project config scripts and local binaries may run in this
                workspace directory.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="button button-primary"
            disabled={trusting}
            onClick={() => {
              setTrusting(true);
              void onTrust()
                .then(() => setError(undefined))
                .catch((failure) => setError(String(failure)))
                .finally(() => setTrusting(false));
            }}
          >
            {trusting ? "Starting shell…" : "Trust & start shell"}
          </button>
        </div>
      ) : (
        <>
          <div className="terminal-session-bar">
            <div className="terminal-session-meta">
              <span className="terminal-session-dot" aria-hidden="true" />
              <span className="terminal-session-cwd" title={projectPath}>
                {workspaceLabel}
              </span>
            </div>
            <div className="terminal-session-actions">
              <button
                type="button"
                className="workspace-mini-btn"
                title="Clear terminal buffer"
                onClick={() => terminalRef.current?.clear()}
              >
                Clear
              </button>
              <button
                type="button"
                className="workspace-mini-btn"
                title="Restart shell session"
                onClick={() => setRestartNonce((n) => n + 1)}
              >
                Restart
              </button>
              {onUntrust && (
                <button
                  type="button"
                  className="workspace-mini-btn workspace-mini-btn-icon"
                  aria-label="Revoke project trust"
                  title="Revoke project trust"
                  onClick={() =>
                    void onUntrust().catch((failure) =>
                      setError(String(failure)),
                    )
                  }
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect
                      x="3.5"
                      y="7.25"
                      width="9"
                      height="6.25"
                      rx="1.25"
                      stroke="currentColor"
                      strokeWidth="1.35"
                    />
                    <path
                      d="M5.5 7.25V5.25a2.5 2.5 0 0 1 5 0v2"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>
          <div ref={hostRef} className="terminal-host" />
        </>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
