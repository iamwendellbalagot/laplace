import { type ReactNode, useEffect, useState } from "react";
import type {
  CapabilityMcpServerSummary,
  McpRuntimeAction,
  McpRuntimeNotice,
  McpRuntimeStatus,
  McpServerUpdateInput,
} from "../../services/contracts";
import {
  capabilityMonogram,
  MCP_PRESETS,
  mcpEditBlockReason,
  mcpRuntimeActions,
  mcpStatePills,
} from "./tools-helpers";

const RUNTIME_ACTION_LABELS: Record<McpRuntimeAction, string> = {
  login: "Sign in ↗",
  logout: "Sign out",
  reconnect: "Reconnect",
  complete: "Finish sign-in",
};

interface McpForm {
  mode: "add" | "edit";
  name: string;
  scope: "global" | "project";
  transport: "stdio" | "http";
  command: string;
  args: string;
  url: string;
}

const EMPTY_FORM: McpForm = {
  mode: "add",
  name: "",
  scope: "global",
  transport: "stdio",
  command: "",
  args: "",
  url: "",
};

export function McpBusPanel({
  servers,
  totalCount,
  selectedName,
  mcpErrors,
  configPaths,
  workspaceTrusted,
  pending,
  addSignal,
  filterBar,
  runtime,
  runtimeBusy,
  runtimeNotices,
  onSelect,
  onUpdate,
  onRuntimeAction,
  onRequestRemove,
  onOpenRookTerminal,
}: {
  servers: CapabilityMcpServerSummary[];
  totalCount: number;
  selectedName?: string;
  mcpErrors: string[];
  configPaths?: { global: string; project: string };
  workspaceTrusted: boolean;
  pending: boolean;
  /** Increment to open the add form from outside. */
  addSignal: number;
  filterBar: ReactNode;
  /** Live state from an open Rook session; undefined until first loaded. */
  runtime?: McpRuntimeStatus;
  /** Server whose sign-in, sign-out, or reconnect is running. */
  runtimeBusy?: string;
  runtimeNotices?: { server: string; notices: McpRuntimeNotice[] };
  onSelect: (name: string) => void;
  onUpdate: (input: McpServerUpdateInput) => Promise<boolean>;
  onRuntimeAction: (name: string, action: McpRuntimeAction) => void;
  onRequestRemove: (server: CapabilityMcpServerSummary) => void;
  onOpenRookTerminal: (command?: string) => void;
}) {
  const [form, setForm] = useState<McpForm | null>(null);
  const selected = servers.find((s) => s.name === selectedName);
  const runtimeEntry = selected
    ? runtime?.servers.find((item) => item.name === selected.name)
    : undefined;
  const runtimeActions = mcpRuntimeActions(runtime, runtimeEntry);

  useEffect(() => {
    if (addSignal > 0) setForm({ ...EMPTY_FORM });
  }, [addSignal]);

  function patch(next: Partial<McpForm>) {
    setForm((current) => (current ? { ...current, ...next } : current));
  }

  function openEdit(server: CapabilityMcpServerSummary) {
    const stdio = server.transport === "stdio";
    setForm({
      mode: "edit",
      name: server.name,
      scope: server.scope === "project" ? "project" : "global",
      transport: stdio ? "stdio" : "http",
      command: stdio ? (server.command ?? "") : "",
      args: stdio ? (server.args ?? []).join(" ") : "",
      url: stdio ? "" : server.target,
    });
  }

  const formValid =
    form !== null &&
    form.name.trim() !== "" &&
    (form.transport === "stdio"
      ? form.command.trim() !== ""
      : form.url.trim() !== "");

  async function submit() {
    if (!form || !formValid) return;
    const ok = await onUpdate({
      action: form.mode,
      scope: form.scope,
      name: form.name.trim(),
      transport: form.transport,
      ...(form.transport === "stdio"
        ? {
            command: form.command.trim(),
            args: form.args.trim().split(/\s+/).filter(Boolean),
          }
        : { url: form.url.trim() }),
    });
    if (ok) setForm(null);
  }

  const editBlock = selected ? mcpEditBlockReason(selected) : undefined;
  const lockedByTrust = selected?.scope === "project" && !workspaceTrusted;

  return (
    <div className="tools-cockpit">
      <div className="tools-rail">
        {filterBar}
        {mcpErrors.length > 0 && (
          <ul
            className="compare-warning-list"
            aria-label="MCP configuration errors"
          >
            {mcpErrors.map((msg) => (
              <li key={msg}>{msg}</li>
            ))}
          </ul>
        )}
        {servers.length === 0 ? (
          <div className="tools-empty-box">
            <p>
              {totalCount === 0
                ? "No MCP servers configured in global or project mcp.json."
                : "No MCP servers match this filter."}
            </p>
            {totalCount === 0 && (
              <small>
                Global: <code>{configPaths?.global}</code>
                <br />
                Project: <code>{configPaths?.project}</code>
              </small>
            )}
          </div>
        ) : (
          <ul className="tools-row-list">
            {servers.map((server) => {
              const active = server.name === selectedName;
              return (
                <li key={`${server.scope}:${server.name}`}>
                  <div
                    className={`tools-row${active ? " is-selected" : ""}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect(server.name)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(server.name);
                      }
                    }}
                  >
                    <span className="tools-monogram" aria-hidden="true">
                      {capabilityMonogram(server.name)}
                    </span>
                    <span className="tools-row-main">
                      <strong>{server.name}</strong>
                      <span className="tools-row-desc">
                        <code>{server.target}</code>
                      </span>
                      <span className="tools-row-meta">
                        {server.scope === "project" ? "PROJECT" : "GLOBAL"} /{" "}
                        {server.transport}
                        {server.binaryAvailable === false && (
                          <span className="tools-led is-bad">
                            {" "}
                            / BIN NOT FOUND
                          </span>
                        )}
                        {server.configured !== "valid" && (
                          <span className="tools-led is-bad"> / INVALID</span>
                        )}
                      </span>
                    </span>
                    <label
                      className="tools-switch-label"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Enable ${server.name} in ${server.scope} mcp.json`}
                        checked={server.configEnabled}
                        disabled={
                          pending ||
                          (server.scope === "project" && !workspaceTrusted)
                        }
                        onChange={(event) =>
                          void onUpdate({
                            action: "toggle",
                            scope:
                              server.scope === "project" ? "project" : "global",
                            name: server.name,
                            enabled: event.target.checked,
                          })
                        }
                      />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="tools-footnote">
          Changes write to <code>mcp.json</code> (through Rook when a session is
          live, otherwise directly). Live tools run in Rook chat sessions and
          each Ask-mode call asks for one-time approval.
        </p>
      </div>

      <aside className="tools-deck" aria-label="MCP server details">
        {form ? (
          <form
            className="tools-forge"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <span className="tools-deck-tag">
              MCP // {form.mode === "add" ? "MOUNT" : "EDIT"}
            </span>
            <h2>{form.mode === "add" ? "Mount MCP server" : form.name}</h2>
            {form.mode === "add" && (
              <div className="tools-chips" role="group" aria-label="Presets">
                {MCP_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="tools-chip"
                    onClick={() =>
                      patch({
                        name: p.name,
                        transport: p.transport,
                        command: p.command,
                        args: p.args,
                        url: p.url,
                      })
                    }
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            <div className="tools-field-grid">
              <label>
                Name
                <input
                  value={form.name}
                  disabled={form.mode === "edit"}
                  autoFocus
                  onChange={(e) => patch({ name: e.target.value })}
                  placeholder="docs"
                />
              </label>
              <label>
                Scope
                <select
                  value={form.scope}
                  disabled={form.mode === "edit"}
                  onChange={(e) =>
                    patch({ scope: e.target.value as "global" | "project" })
                  }
                >
                  <option value="global">Global (~/.pi/agent/mcp.json)</option>
                  <option value="project" disabled={!workspaceTrusted}>
                    Project (.pi/mcp.json)
                    {!workspaceTrusted ? " — trust required" : ""}
                  </option>
                </select>
              </label>
              <label>
                Transport
                <select
                  value={form.transport}
                  onChange={(e) =>
                    patch({ transport: e.target.value as "stdio" | "http" })
                  }
                >
                  <option value="stdio">stdio (local command)</option>
                  <option value="http">HTTP(S) URL</option>
                </select>
              </label>
              {form.transport === "stdio" ? (
                <>
                  <label>
                    Command
                    <input
                      value={form.command}
                      onChange={(e) => patch({ command: e.target.value })}
                      placeholder="npx"
                    />
                  </label>
                  <label className="tools-field-wide">
                    Arguments
                    <input
                      value={form.args}
                      onChange={(e) => patch({ args: e.target.value })}
                      placeholder="-y @modelcontextprotocol/server-filesystem ."
                    />
                  </label>
                </>
              ) : (
                <label className="tools-field-wide">
                  Endpoint URL (no embedded credentials)
                  <input
                    value={form.url}
                    onChange={(e) => patch({ url: e.target.value })}
                    placeholder="https://example.com/mcp"
                  />
                </label>
              )}
            </div>
            <div className="tools-actions">
              <button
                type="submit"
                className="button button-primary anime-cta-chamfer"
                disabled={pending || !formValid}
              >
                {pending ? "Saving…" : "Save to mcp.json"}
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setForm(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : selected ? (
          <>
            <span className="tools-deck-tag">MCP // READOUT</span>
            <h2>{selected.name}</h2>
            <div className="tools-state-pills">
              {mcpStatePills(selected, runtime).map((pill) => (
                <div key={pill.dimension} className="tools-state-pill-row">
                  <span>{pill.dimension}</span>
                  <span
                    className={`verify-status-pill verify-status-${pill.tone}`}
                  >
                    {pill.value}
                  </span>
                </div>
              ))}
              {selected.binaryAvailable != null && (
                <div className="tools-state-pill-row">
                  <span>Command on PATH</span>
                  <span
                    className={`verify-status-pill verify-status-${selected.binaryAvailable ? "passed" : "failed"}`}
                  >
                    {selected.binaryAvailable ? "Found" : "Not found"}
                  </span>
                </div>
              )}
            </div>
            <dl className="tools-dl">
              <div>
                <dt>Origin</dt>
                <dd>{selected.scope}</dd>
              </div>
              <div>
                <dt>Transport</dt>
                <dd>{selected.transport}</dd>
              </div>
              <div>
                <dt>Target</dt>
                <dd>
                  <code>{selected.target}</code>
                </dd>
              </div>
              <div>
                <dt>Exposure</dt>
                <dd>{selected.exposure}</dd>
              </div>
            </dl>
            <p className="tools-path">
              Source: <code>{selected.sourcePath}</code>
              {selected.overridePath && (
                <>
                  <br />
                  Project override: <code>{selected.overridePath}</code>
                </>
              )}
            </p>
            {selected.redactedHeaders.length > 0 && (
              <p className="tools-path">
                Secrets redacted: {selected.redactedHeaders.join(", ")}
              </p>
            )}
            <p className="tools-deck-desc">{selected.connectionNote}</p>
            {selected.errors.length > 0 && (
              <ul className="compare-warning-list">
                {selected.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            )}
            {runtimeEntry?.error && (
              <p className="tools-path">Last error: {runtimeEntry.error}</p>
            )}
            {!runtime?.live && (
              <p className="tools-path">
                Start a Rook chat in this workspace to connect this server and
                sign in.
              </p>
            )}
            {runtimeActions.length > 0 && (
              <div className="tools-actions">
                {runtimeActions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    className={`button ${action === "login" ? "button-primary anime-cta-chamfer" : "button-quiet"}`}
                    disabled={pending || Boolean(runtimeBusy)}
                    onClick={() => onRuntimeAction(selected.name, action)}
                  >
                    {runtimeBusy === selected.name
                      ? "Working…"
                      : RUNTIME_ACTION_LABELS[action]}
                  </button>
                ))}
              </div>
            )}
            {runtimeNotices?.server === selected.name &&
              runtimeNotices.notices.length > 0 && (
                <ul className="compare-warning-list">
                  {runtimeNotices.notices.map((notice, index) => (
                    <li key={`${index}:${notice.message}`}>{notice.message}</li>
                  ))}
                </ul>
              )}
            {editBlock && <p className="tools-path">{editBlock}</p>}
            <div className="tools-actions">
              <button
                type="button"
                className="button button-primary anime-cta-chamfer"
                disabled={pending || lockedByTrust || Boolean(editBlock)}
                onClick={() => openEdit(selected)}
              >
                Edit
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => onOpenRookTerminal("rook")}
              >
                Connect in Rook Terminal ↗
              </button>
              <button
                type="button"
                className="button anime-btn-danger"
                disabled={pending || lockedByTrust}
                onClick={() => onRequestRemove(selected)}
              >
                Remove
              </button>
            </div>
            <div className="tools-trust">
              <span className="eyebrow">Trust boundary</span>
              <p>{selected.authorizationNote}</p>
            </div>
          </>
        ) : (
          <p className="tools-empty">
            Select an MCP server, or mount a new one.
          </p>
        )}
      </aside>
    </div>
  );
}
