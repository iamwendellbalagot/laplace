import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppService } from "../../services/app-service";
import type {
  CapabilitiesSnapshot,
  CapabilityMcpServerSummary,
  CapabilitySkillSummary,
  McpRuntimeAction,
  McpRuntimeNotice,
  McpRuntimeStatus,
  McpServerUpdateInput,
  ProjectSummary,
  SaveSkillInput,
  SkillInspectResult,
} from "../../services/contracts";
import { BridgePanel } from "./BridgePanel";
import { McpBusPanel } from "./McpBusPanel";
import { type ForgeSeed, SkillForge } from "./SkillForge";
import { SkillReadout } from "./SkillReadout";
import { ToolsConfirmModal } from "./ToolsConfirmModal";
import {
  buildSkillMarkdown,
  buildSkillTestPrompt,
  capabilityMonogram,
  filterMcpServers,
  filterSkills,
  readFrontmatterField,
  type ScopeFilter,
  skillKey,
  slugifySkill,
  SKILL_TEMPLATES,
} from "./tools-helpers";
import "./tools.css";

type ToolsTab = "skills" | "mcp" | "bridge";

type PendingDelete =
  | { kind: "skill"; skill: CapabilitySkillSummary }
  | { kind: "mcp"; server: CapabilityMcpServerSummary };

const FILTERS: { id: ScopeFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "project", label: "Project" },
  { id: "global", label: "Global" },
  { id: "alerts", label: "Alerts" },
];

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

function blankSeed(): ForgeSeed {
  const blank = SKILL_TEMPLATES[SKILL_TEMPLATES.length - 1];
  return {
    mode: "new",
    scope: "global",
    slug: "",
    content: buildSkillMarkdown({
      name: "",
      description: "",
      body: blank.body,
    }),
  };
}

export function ToolsScreen({
  service,
  project,
  workspaceTrusted,
  isActive: _isActive = true,
  onDraftChange,
  onTrustWorkspace,
  onOpenRookWorkspace,
  onOpenRookTerminal,
  onOpenProjectFile,
  onDraftRookPrompt,
}: {
  service: AppService;
  project: ProjectSummary;
  workspaceTrusted: boolean;
  isActive?: boolean;
  onDraftChange?: (hasDraft: boolean) => void;
  onTrustWorkspace: () => Promise<void>;
  onOpenRookWorkspace: () => void;
  onOpenRookTerminal: (command?: string) => void;
  onOpenProjectFile: (relativePath: string) => void;
  onDraftRookPrompt: (prompt: string) => void;
}) {
  const [tab, setTab] = useState<ToolsTab>("skills");
  const [snapshot, setSnapshot] = useState<CapabilitiesSnapshot>();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [statusMessage, setStatusMessage] = useState<string>();

  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");

  const [selectedSkillKey, setSelectedSkillKey] = useState<string>();
  const [inspected, setInspected] = useState<SkillInspectResult>();
  const [inspectLoading, setInspectLoading] = useState(false);
  const [forge, setForge] = useState<ForgeSeed | null>(null);

  useEffect(() => {
    onDraftChange?.(Boolean(forge));
  }, [forge, onDraftChange]);

  const [selectedMcpName, setSelectedMcpName] = useState<string>();
  const [mcpAddSignal, setMcpAddSignal] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<PendingDelete | null>(
    null,
  );

  const applySnapshot = useCallback((next: CapabilitiesSnapshot) => {
    setSnapshot(next);
    setSelectedSkillKey((current) =>
      current && next.skills.some((s) => skillKey(s) === current)
        ? current
        : next.skills[0] && skillKey(next.skills[0]),
    );
    setSelectedMcpName((current) =>
      current && next.mcpServers.some((s) => s.name === current)
        ? current
        : next.mcpServers[0]?.name,
    );
  }, []);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      applySnapshot(await service.getCapabilitiesSnapshot(project.id));
    } catch (failure) {
      setError(errorText(failure, "Capabilities could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, [applySnapshot, project.id, service]);

  const [runtime, setRuntime] = useState<McpRuntimeStatus>();
  const [runtimeBusy, setRuntimeBusy] = useState<string>();
  const [runtimeNotices, setRuntimeNotices] = useState<{
    server: string;
    notices: McpRuntimeNotice[];
  }>();

  const loadRuntime = useCallback(async () => {
    try {
      setRuntime(await service.getMcpRuntimeStatus(project.id));
    } catch {
      setRuntime(undefined);
    }
  }, [project.id, service]);

  useEffect(() => {
    void loadSnapshot();
    void loadRuntime();
  }, [loadRuntime, loadSnapshot, workspaceTrusted]);

  async function runRuntimeAction(name: string, action: McpRuntimeAction) {
    setRuntimeBusy(name);
    setError(undefined);
    setRuntimeNotices(undefined);
    try {
      let result = await service.runMcpServerAction(project.id, action, name);
      if (result.authorizationUrl) {
        await service.openRookAuthUrl(result.authorizationUrl);
        result = await service.runMcpServerAction(project.id, "complete", name);
      }
      setRuntimeNotices({ server: name, notices: result.notices });
    } catch (failure) {
      setError(errorText(failure, `MCP ${action} failed for "${name}".`));
    } finally {
      setRuntimeBusy(undefined);
      await loadRuntime();
    }
  }

  /** Runs one mutation; the backend returns the refreshed snapshot. */
  async function mutate(
    action: () => Promise<CapabilitiesSnapshot>,
    success: string,
    fallback: string,
  ): Promise<boolean> {
    setPending(true);
    setError(undefined);
    setStatusMessage(undefined);
    try {
      applySnapshot(await action());
      setStatusMessage(success);
      return true;
    } catch (failure) {
      setError(errorText(failure, fallback));
      return false;
    } finally {
      setPending(false);
    }
  }

  const skills = snapshot?.skills ?? [];
  const mcpServers = snapshot?.mcpServers ?? [];
  const visibleSkills = useMemo(
    () => filterSkills(skills, query, scopeFilter),
    [skills, query, scopeFilter],
  );
  const visibleMcp = useMemo(
    () => filterMcpServers(mcpServers, query, scopeFilter),
    [mcpServers, query, scopeFilter],
  );
  const selectedSkill = skills.find((s) => skillKey(s) === selectedSkillKey);

  useEffect(() => {
    setInspected(undefined);
    if (!selectedSkill) return;
    let cancelled = false;
    setInspectLoading(true);
    service
      .inspectSkillSource(
        project.id,
        selectedSkill.name,
        selectedSkill.scope === "project" ? "project" : "global",
      )
      .then((result) => !cancelled && setInspected(result))
      .catch(
        (failure) =>
          !cancelled &&
          setError(errorText(failure, "SKILL.md could not be inspected.")),
      )
      .finally(() => !cancelled && setInspectLoading(false));
    return () => {
      cancelled = true;
    };
    // Re-read when the file changes on disk (digest) or the selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSkillKey, selectedSkill?.digest, project.id, service]);

  function openForge(seed: ForgeSeed) {
    setTab("skills");
    setForge(seed);
    setError(undefined);
    setStatusMessage(undefined);
  }

  function editSkill(skill: CapabilitySkillSummary, override: boolean) {
    if (!inspected || inspected.truncated) return;
    const folder =
      skill.baseDir.split(/[\\/]/).pop() ?? slugifySkill(skill.name);
    openForge({
      mode: override ? "override" : "edit",
      scope: override
        ? "project"
        : skill.scope === "project"
          ? "project"
          : "global",
      slug: override ? slugifySkill(skill.name) || folder : folder,
      content: inspected.content,
    });
  }

  async function saveSkill(input: SaveSkillInput) {
    const ok = await mutate(
      () => service.saveSkill(project.id, input),
      `Saved ${input.scope === "project" ? ".rook/skills" : "~/.rook/skills"}/${input.slug}${input.publishToAgents ? " and published to ~/.agents/skills" : ""}.`,
      "Skill could not be saved.",
    );
    if (ok) {
      setForge(null);
      setSelectedSkillKey(
        `${input.scope}:${readFrontmatterField(input.content, "name")}`,
      );
    }
  }

  async function runConfirmedDelete() {
    const target = confirmDelete;
    if (!target) return;
    const ok =
      target.kind === "skill"
        ? await mutate(
            () =>
              service.deleteSkill(
                project.id,
                target.skill.name,
                target.skill.scope === "project" ? "project" : "global",
              ),
            `Deleted skill "${target.skill.name}".`,
            "Skill could not be deleted.",
          )
        : await mutate(
            () =>
              service.updateMcpServerConfig(project.id, {
                action: "remove",
                scope: target.server.scope === "project" ? "project" : "global",
                name: target.server.name,
              }),
            `Removed "${target.server.name}" from ${target.server.scope} mcp.json.`,
            "MCP server could not be removed.",
          );
    setConfirmDelete(null);
    if (ok && target.kind === "skill") setForge(null);
    if (target.kind === "mcp") await loadRuntime();
  }

  async function updateMcp(input: McpServerUpdateInput) {
    const verb =
      input.action === "toggle"
        ? input.enabled
          ? "Enabled"
          : "Disabled"
        : input.action === "add"
          ? "Mounted"
          : "Updated";
    const ok = await mutate(
      () => service.updateMcpServerConfig(project.id, input),
      `${verb} MCP server "${input.name}" in ${input.scope} mcp.json.`,
      `Could not update MCP server "${input.name}".`,
    );
    await loadRuntime();
    return ok;
  }

  function importSkill(
    sourceKind: string,
    dirName: string,
    targetScope: "project" | "global",
    overwrite: boolean,
  ) {
    void mutate(
      () =>
        service.importExternalSkill(project.id, {
          sourceKind,
          dirName,
          targetScope,
          overwrite,
        }),
      `Copied "${dirName}" into ${targetScope === "project" ? ".rook/skills" : "~/.rook/skills"}.`,
      "Skill could not be imported.",
    );
  }

  const armed = mcpServers.filter((s) => s.enabled).length;
  const projectSkills = skills.filter((s) => s.scope === "project").length;
  const live = snapshot?.runtimeSource === "rook_stdio";
  const pad = (n: number) => String(n).padStart(2, "0");

  const filterBar = (
    <div className="tools-filterbar">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search name or description"
        aria-label="Search capabilities"
      />
      <div className="tools-chips" role="group" aria-label="Scope filter">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`tools-chip${scopeFilter === f.id ? " is-active" : ""}`}
            aria-pressed={scopeFilter === f.id}
            onClick={() => setScopeFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <section className="tools-page" aria-labelledby="screen-title">
      <header className="tools-command-bar">
        <div className="tools-command-main">
          <span className="tools-reticle" aria-hidden="true">
            04
          </span>
          <div className="tools-command-title">
            <span className="tools-code">ARM-04 // CAPABILITY HANGAR</span>
            <h1 id="screen-title">Arsenal &amp; capabilities</h1>
          </div>
          <dl className="tools-telemetry" aria-label="Capability telemetry">
            <div>
              <dt>Skills</dt>
              <dd>
                {pad(skills.length)}
                <small> / {pad(projectSkills)} proj</small>
              </dd>
            </div>
            <div>
              <dt>MCP armed</dt>
              <dd>
                {pad(armed)}
                <small> / {pad(mcpServers.length)}</small>
              </dd>
            </div>
            <div>
              <dt>Trust</dt>
              <dd className={workspaceTrusted ? "is-ok" : "is-warn"}>
                {workspaceTrusted ? "OK" : "OPEN"}
              </dd>
            </div>
            <div>
              <dt>Runtime</dt>
              <dd className={live ? "is-ok" : ""}>{live ? "ROOK" : "DISK"}</dd>
            </div>
          </dl>
          <div className="tools-command-actions">
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              onClick={() => openForge(blankSeed())}
            >
              + Forge skill
            </button>
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              onClick={() => {
                setTab("mcp");
                setMcpAddSignal((n) => n + 1);
              }}
            >
              + Mount MCP
            </button>
          </div>
        </div>
        <div className="tools-command-foot">
          <div
            className="tools-tabs"
            role="tablist"
            aria-label="Capability categories"
          >
            {(
              [
                ["skills", "01 Skills", pad(skills.length)],
                ["mcp", "02 MCP bus", pad(mcpServers.length)],
                [
                  "bridge",
                  "03 Bridge & audit",
                  pad(snapshot?.externalSkills?.length ?? 0),
                ],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`tools-tab${tab === id ? " is-active" : ""}`}
                onClick={() => setTab(id)}
              >
                {label} <span>{count}</span>
              </button>
            ))}
          </div>
          <div className="tools-runtime-meta">
            <span>
              {live ? "LIVE ROOK STDIO" : "DISK MODE // EDITS WRITE DIRECTLY"}
            </span>
            <button
              type="button"
              className="button button-quiet"
              disabled={loading}
              onClick={() => void loadSnapshot()}
            >
              Refresh
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={onOpenRookWorkspace}
            >
              Rook ↗
            </button>
          </div>
        </div>
      </header>

      {snapshot?.unreviewedProjectChanges && (
        <div className="tools-warning-banner" role="alert">
          <div>
            <strong>
              Workspace defines or modified capabilities (
              {snapshot.changedProjectAreas.join(", ")}).
            </strong>{" "}
            Review them before trusting or activating project-scoped
            capabilities.
          </div>
          <div className="tools-warning-actions">
            {!workspaceTrusted && (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => void onTrustWorkspace()}
              >
                Trust workspace
              </button>
            )}
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              disabled={pending}
              onClick={() =>
                void mutate(
                  () => service.acknowledgeWorkspaceCapabilities(project.id),
                  "Recorded review of current workspace capabilities.",
                  "Could not save capability review.",
                )
              }
            >
              Mark reviewed
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {statusMessage && (
        <p className="tools-status-note" role="status">
          {statusMessage}
        </p>
      )}

      <div className="tools-body">
        {tab === "skills" && (
          <div className="tools-cockpit">
            <div className="tools-rail">
              {filterBar}
              {loading ? (
                <p className="tools-empty">Scanning Rook skill directories…</p>
              ) : visibleSkills.length === 0 ? (
                <div className="tools-empty-box">
                  <p>
                    {skills.length === 0
                      ? "No Rook skills discovered in project or global scope."
                      : "No skills match this filter."}
                  </p>
                  {skills.length === 0 && (
                    <small>
                      Project: <code>{snapshot?.skillDirectories.project}</code>
                      <br />
                      Global: <code>{snapshot?.skillDirectories.global}</code>
                    </small>
                  )}
                </div>
              ) : (
                <ul className="tools-row-list">
                  {visibleSkills.map((skill) => {
                    const key = skillKey(skill);
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`tools-row${key === selectedSkillKey ? " is-selected" : ""}`}
                          onClick={() => {
                            setSelectedSkillKey(key);
                            setForge(null);
                          }}
                        >
                          <span className="tools-monogram" aria-hidden="true">
                            {capabilityMonogram(skill.name)}
                          </span>
                          <span className="tools-row-main">
                            <strong>{skill.name}</strong>
                            <span className="tools-row-desc">
                              {skill.description ||
                                "Instructions loaded from SKILL.md"}
                            </span>
                            <span className="tools-row-meta">
                              {skill.scope === "project"
                                ? "PROJECT"
                                : "GLOBAL ROOK"}
                            </span>
                          </span>
                          <span
                            className={`verify-status-pill verify-status-${skill.precedence === "active" ? "passed" : "stale"}`}
                          >
                            {skill.precedence}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="tools-footnote">
                Global skills live in <code>~/.rook/skills</code> and apply to
                every project and the <code>rook</code> CLI. Project skills live
                in <code>.rook/skills</code>.
              </p>
            </div>

            <aside className="tools-deck" aria-label="Skill details">
              {forge ? (
                <SkillForge
                  key={`${forge.mode}:${forge.slug}:${forge.scope}`}
                  seed={forge}
                  service={service}
                  projectId={project.id}
                  workspaceTrusted={workspaceTrusted}
                  pending={pending}
                  onSave={(input) => void saveSkill(input)}
                  onCancel={() => setForge(null)}
                />
              ) : selectedSkill ? (
                <SkillReadout
                  skill={selectedSkill}
                  inspected={inspected}
                  inspectLoading={inspectLoading}
                  workspaceTrusted={workspaceTrusted}
                  pending={pending}
                  onEdit={() => editSkill(selectedSkill, false)}
                  onOverride={() => editSkill(selectedSkill, true)}
                  onTest={() =>
                    onDraftRookPrompt(buildSkillTestPrompt(selectedSkill.name))
                  }
                  onDelete={() =>
                    setConfirmDelete({ kind: "skill", skill: selectedSkill })
                  }
                />
              ) : (
                <p className="tools-empty">
                  Select a skill to inspect it, or forge a new one.
                </p>
              )}
            </aside>
          </div>
        )}

        {tab === "mcp" && (
          <McpBusPanel
            servers={visibleMcp}
            totalCount={mcpServers.length}
            selectedName={selectedMcpName}
            mcpErrors={snapshot?.mcpErrors ?? []}
            configPaths={snapshot?.mcpConfigPaths}
            workspaceTrusted={workspaceTrusted}
            pending={pending}
            addSignal={mcpAddSignal}
            filterBar={filterBar}
            runtime={runtime}
            runtimeBusy={runtimeBusy}
            runtimeNotices={runtimeNotices}
            onSelect={setSelectedMcpName}
            onUpdate={updateMcp}
            onRuntimeAction={(name, action) =>
              void runRuntimeAction(name, action)
            }
            onRequestRemove={(server) =>
              setConfirmDelete({ kind: "mcp", server })
            }
            onOpenRookTerminal={onOpenRookTerminal}
          />
        )}

        {tab === "bridge" && (
          <BridgePanel
            snapshot={snapshot}
            workspaceTrusted={workspaceTrusted}
            pending={pending}
            onImport={importSkill}
            onOpenProjectFile={onOpenProjectFile}
            onOpenRookWorkspace={onOpenRookWorkspace}
            onOpenRookTerminal={onOpenRookTerminal}
          />
        )}
      </div>

      <ToolsConfirmModal
        open={confirmDelete !== null}
        code={
          confirmDelete?.kind === "skill"
            ? "SYS-WARN // DELETE SKILL"
            : "SYS-WARN // REMOVE MCP"
        }
        title={
          confirmDelete?.kind === "skill"
            ? `Delete skill "${confirmDelete.skill.name}"?`
            : `Remove MCP server "${confirmDelete?.server.name ?? ""}"?`
        }
        body={
          confirmDelete?.kind === "skill"
            ? `This permanently deletes ${confirmDelete.skill.baseDir} from the ${confirmDelete.skill.scope} skills directory.`
            : `This removes the entry from the ${confirmDelete?.server.scope ?? ""} mcp.json. Other keys in the file are kept.`
        }
        confirmLabel={confirmDelete?.kind === "skill" ? "Delete" : "Remove"}
        pending={pending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => void runConfirmedDelete()}
      />
    </section>
  );
}
