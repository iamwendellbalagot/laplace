import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  RookContextChip,
  RunConfigSummary,
  RunEvent,
  RunInstance,
  WorkspaceLayoutInfo,
} from "../../services/contracts";
import { extractStackFrames, formatFailureContextExcerpt } from "./stack-trace";

interface RunPanelProps {
  service: AppService;
  projectId: string;
  projectPath: string;
  workspaceTrusted: boolean;
  browserPreview: boolean;
  onTrustWorkspace: () => Promise<void>;
  onJumpToLocation: (
    relativePath: string,
    line: number,
    column?: number,
  ) => void;
  onInvestigateInRook: (chip: RookContextChip) => void;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

export function LinkedStackOutput({
  output,
  projectPath,
  onJump,
}: {
  output: string;
  projectPath?: string;
  onJump: (relativePath: string, line: number, column?: number) => void;
}) {
  const frames = useMemo(
    () => extractStackFrames(output, projectPath),
    [output, projectPath],
  );
  if (!output) {
    return <pre className="stack-output is-empty">(waiting for output)</pre>;
  }
  if (frames.length === 0) {
    return <pre className="stack-output">{output}</pre>;
  }
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  frames.forEach((frame, index) => {
    if (frame.startIndex > cursor) {
      nodes.push(output.slice(cursor, frame.startIndex));
    }
    nodes.push(
      <button
        key={`${frame.relativePath}:${frame.line}:${index}`}
        type="button"
        className="stack-frame-link"
        title={`Open ${frame.relativePath} at line ${frame.line}`}
        onClick={() => onJump(frame.relativePath, frame.line, frame.column)}
      >
        {frame.raw}
      </button>,
    );
    cursor = frame.endIndex;
  });
  if (cursor < output.length) {
    nodes.push(output.slice(cursor));
  }
  return <pre className="stack-output">{nodes}</pre>;
}

export function RunPanel({
  service,
  projectId,
  projectPath,
  workspaceTrusted,
  browserPreview,
  onTrustWorkspace,
  onJumpToLocation,
  onInvestigateInRook,
}: RunPanelProps) {
  const [layout, setLayout] = useState<WorkspaceLayoutInfo>();
  const [configs, setConfigs] = useState<RunConfigSummary[]>([]);
  const [instances, setInstances] = useState<RunInstance[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>();
  const [portOverrides, setPortOverrides] = useState<Record<string, string>>(
    {},
  );
  const [editingPortFor, setEditingPortFor] = useState<string | null>(null);
  const [clearedOffsets, setClearedOffsets] = useState<Record<string, number>>(
    {},
  );
  const [autoScroll, setAutoScroll] = useState(true);
  const [pendingName, setPendingName] = useState<string>();
  const [error, setError] = useState<string>();
  const logBodyRef = useRef<HTMLDivElement>(null);

  const loadConfigsAndInstances = useCallback(async () => {
    if (browserPreview) return;
    try {
      const [cfgRes, instList] = await Promise.all([
        service.listRunConfigs(projectId),
        service.listRunInstances(projectId),
      ]);
      setLayout(cfgRes.layout);
      setConfigs(cfgRes.configs);
      setInstances(instList);
      setSelectedInstanceId((current) =>
        current && instList.some((item) => item.id === current)
          ? current
          : instList[0]?.id,
      );
    } catch (failure) {
      setError(errorText(failure, "Run configurations could not be loaded."));
    }
  }, [browserPreview, projectId, service]);

  useEffect(() => {
    void loadConfigsAndInstances();
  }, [loadConfigsAndInstances]);

  useEffect(() => {
    if (browserPreview) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void service
      .listenRunEvents((event: RunEvent) => {
        if (!active || event.workspaceId !== projectId) return;
        setInstances((current) =>
          current.map((item) => {
            if (item.id !== event.instanceId) return item;
            if (event.kind === "output") {
              const nextOut = item.output + (event.chunk ?? "");
              const bounded =
                nextOut.length > 262_144
                  ? nextOut.slice(nextOut.length - 262_144)
                  : nextOut;
              return {
                ...item,
                output: bounded,
                detectedUrl: item.detectedUrl ?? event.detectedUrl,
              };
            }
            return {
              ...item,
              status: event.status ?? item.status,
              exitCode: event.exitCode ?? item.exitCode,
              finishedAt: Date.now(),
            };
          }),
        );
      })
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, [browserPreview, projectId, service]);

  const activeInstance =
    instances.find((item) => item.id === selectedInstanceId) ?? instances[0];

  const displayedOutput = activeInstance
    ? activeInstance.output.slice(clearedOffsets[activeInstance.id] ?? 0)
    : "";

  useEffect(() => {
    if (!autoScroll || !logBodyRef.current) return;
    logBodyRef.current.scrollTop = logBodyRef.current.scrollHeight;
  }, [autoScroll, displayedOutput, activeInstance?.id]);

  async function handleStart(config: RunConfigSummary) {
    setPendingName(config.name);
    setError(undefined);
    try {
      const rawPort = portOverrides[config.name]?.trim();
      const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : undefined;
      if (
        rawPort &&
        (!Number.isInteger(parsedPort) ||
          (parsedPort ?? 0) < 1 ||
          (parsedPort ?? 0) > 65535)
      ) {
        setError("Port override must be a number between 1 and 65535.");
        return;
      }
      const started = await service.startRunConfig(
        projectId,
        config.name,
        parsedPort,
      );
      setInstances((current) => [
        started,
        ...current.filter((item) => item.id !== started.id),
      ]);
      setSelectedInstanceId(started.id);
      setEditingPortFor(null);
    } catch (failure) {
      setError(errorText(failure, `Could not start "${config.name}".`));
    } finally {
      setPendingName(undefined);
    }
  }

  async function handleStop(instance: RunInstance) {
    setPendingName(instance.name);
    setError(undefined);
    try {
      const stopped = await service.stopRunConfig(projectId, instance.id);
      setInstances((current) =>
        current.map((item) => (item.id === stopped.id ? stopped : item)),
      );
    } catch (failure) {
      setError(errorText(failure, `Could not stop "${instance.name}".`));
    } finally {
      setPendingName(undefined);
    }
  }

  if (browserPreview) {
    return (
      <section className="run-panel" aria-label="Workspace runs">
        <div className="workspace-drawer-empty">
          <p role="status">
            Run configurations require the native desktop app.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="run-panel" aria-label="Workspace runs">
      <div className="run-panel-bar">
        <div className="run-layout-meta">
          <span className="status-pill run-layout-pill">
            {layout?.packageManager
              ? `${layout.packageManager} · ${layout.layout.replaceAll("_", " ")}`
              : (layout?.layout.replaceAll("_", " ") ?? "Workspace")}
          </span>
          {layout?.warnings.map((warning) => (
            <span key={warning} className="run-warning-pill" role="status">
              {warning}
            </span>
          ))}
        </div>
        <div className="run-panel-bar-actions">
          {!workspaceTrusted && (
            <button
              type="button"
              className="button button-primary workspace-bar-btn"
              onClick={() =>
                void onTrustWorkspace().catch((failure) =>
                  setError(
                    errorText(failure, "Project trust could not be saved."),
                  ),
                )
              }
            >
              Trust project to run
            </button>
          )}
          <button
            type="button"
            className="workspace-mini-btn"
            onClick={() => void loadConfigsAndInstances()}
          >
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <p className="inline-error workspace-drawer-error" role="alert">
          {error}
        </p>
      )}

      <div className="run-panel-grid">
        <div className="run-config-list" aria-label="Configured runs">
          {configs.length === 0 ? (
            <p className="run-empty">
              No runnable scripts detected. Add <code>[runs.dev]</code> in{" "}
              <code>.laplace/recipes.toml</code>.
            </p>
          ) : (
            configs.map((config) => {
              const running = instances.find(
                (item) =>
                  item.name === config.name && item.status === "running",
              );
              const isPortOpen = editingPortFor === config.name;
              const effectivePort =
                portOverrides[config.name]?.trim() ||
                (config.port ? String(config.port) : undefined);
              return (
                <div
                  className={`run-config-row${running ? " is-running" : ""}`}
                  key={config.name}
                >
                  <div className="run-config-top">
                    <div className="run-config-info">
                      <div className="run-config-title-line">
                        <span
                          className={`run-config-dot${running ? " is-running" : ""}`}
                          aria-hidden="true"
                        />
                        <strong>{config.name}</strong>
                        {effectivePort && (
                          <span className="run-port-tag">:{effectivePort}</span>
                        )}
                      </div>
                      <code
                        className="run-config-cmd"
                        title={`${config.program} ${config.args.join(" ")}`}
                      >
                        {config.program} {config.args.join(" ")}
                      </code>
                      {(config.cwd || config.sharedServices.length > 0) && (
                        <span className="run-config-source">
                          {config.cwd ?? config.source}
                          {config.sharedServices.length > 0
                            ? ` · ${config.sharedServices.join(", ")}`
                            : ""}
                        </span>
                      )}
                    </div>
                    <div className="run-config-actions">
                      <button
                        type="button"
                        className={`workspace-mini-btn workspace-mini-btn-icon${isPortOpen ? " is-active" : ""}`}
                        aria-label={`Set port override for ${config.name}`}
                        aria-expanded={isPortOpen}
                        title="Port override"
                        onClick={() =>
                          setEditingPortFor((cur) =>
                            cur === config.name ? null : config.name,
                          )
                        }
                      >
                        #
                      </button>
                      {running ? (
                        <>
                          <button
                            type="button"
                            className="workspace-mini-btn workspace-mini-btn-icon"
                            aria-label={`Restart ${config.name}`}
                            title={`Restart ${config.name}`}
                            disabled={pendingName === config.name}
                            onClick={() => void handleStart(config)}
                          >
                            ↻
                          </button>
                          <button
                            type="button"
                            className="workspace-mini-btn workspace-mini-btn-icon is-danger"
                            aria-label={`Stop ${config.name}`}
                            title={`Stop ${config.name}`}
                            disabled={pendingName === config.name}
                            onClick={() => void handleStop(running)}
                          >
                            ■
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="workspace-mini-btn workspace-mini-btn-play"
                          aria-label={`Start ${config.name}`}
                          title={`Start ${config.name}`}
                          disabled={
                            !workspaceTrusted || pendingName === config.name
                          }
                          onClick={() => void handleStart(config)}
                        >
                          ▶
                        </button>
                      )}
                    </div>
                  </div>
                  {isPortOpen && (
                    <div className="run-port-popover">
                      <label>
                        <span>Port</span>
                        <input
                          className="run-port-input"
                          inputMode="numeric"
                          aria-label={`Port override for ${config.name}`}
                          placeholder={
                            config.port ? String(config.port) : "PORT"
                          }
                          value={portOverrides[config.name] ?? ""}
                          onChange={(event) =>
                            setPortOverrides((current) => ({
                              ...current,
                              [config.name]: event.target.value,
                            }))
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="run-output-pane" aria-label="Run output">
          <div className="run-output-header">
            <div className="run-instance-tabs">
              {instances.slice(0, 6).map((inst) => (
                <button
                  key={inst.id}
                  type="button"
                  className={`run-instance-tab${activeInstance?.id === inst.id ? " is-active" : ""}`}
                  onClick={() => setSelectedInstanceId(inst.id)}
                >
                  <span
                    className={`run-config-dot${inst.status === "running" ? " is-running" : inst.status === "failed" ? " is-failed" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{inst.name}</span>
                  <span className="run-instance-status">
                    {inst.exitCode !== null
                      ? `exit ${inst.exitCode}`
                      : inst.status}
                  </span>
                </button>
              ))}
              {instances.length === 0 && (
                <span className="run-output-placeholder-title">
                  Process log
                </span>
              )}
            </div>
            {activeInstance && (
              <div className="run-output-actions">
                {activeInstance.detectedUrl && (
                  <button
                    type="button"
                    className="workspace-tools-verify-link"
                    onClick={() =>
                      void service
                        .openRookAuthUrl(activeInstance.detectedUrl!)
                        .catch(() => undefined)
                    }
                  >
                    Open {activeInstance.detectedUrl} ↗
                  </button>
                )}
                {activeInstance.status === "failed" && (
                  <button
                    type="button"
                    className="workspace-mini-btn"
                    onClick={() =>
                      onInvestigateInRook({
                        id: `run-${activeInstance.id}`,
                        kind: "run_failure",
                        label: `Run failure · ${activeInstance.name}`,
                        content: formatFailureContextExcerpt(
                          `${activeInstance.program} ${activeInstance.args.join(" ")}`,
                          activeInstance.output,
                          projectPath,
                        ),
                      })
                    }
                  >
                    Investigate in Rook ↗
                  </button>
                )}
                <button
                  type="button"
                  className={`workspace-mini-btn${autoScroll ? " is-active" : ""}`}
                  aria-pressed={autoScroll}
                  title="Follow log output"
                  onClick={() => setAutoScroll((v) => !v)}
                >
                  Follow
                </button>
                <button
                  type="button"
                  className="workspace-mini-btn"
                  title="Clear log output"
                  onClick={() =>
                    setClearedOffsets((current) => ({
                      ...current,
                      [activeInstance.id]: activeInstance.output.length,
                    }))
                  }
                >
                  Clear
                </button>
              </div>
            )}
          </div>
          <div ref={logBodyRef} className="run-output-scroll">
            {activeInstance ? (
              <LinkedStackOutput
                output={displayedOutput}
                projectPath={projectPath}
                onJump={onJumpToLocation}
              />
            ) : (
              <p className="run-empty">
                Start a script on the left to stream logs and clickable stack
                traces.
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
