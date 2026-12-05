import type { CapabilitiesSnapshot } from "../../services/contracts";
import { ExternalSkillRow } from "./BridgeSkillRow";
import { parityStatusLabel } from "./tools-helpers";

export function BridgePanel({
  snapshot,
  workspaceTrusted,
  pending,
  onImport,
  onOpenProjectFile,
  onOpenRookWorkspace,
  onOpenRookTerminal,
}: {
  snapshot?: CapabilitiesSnapshot;
  workspaceTrusted: boolean;
  pending: boolean;
  onImport: (
    sourceKind: string,
    dirName: string,
    targetScope: "project" | "global",
    overwrite: boolean,
  ) => void;
  onOpenProjectFile: (relativePath: string) => void;
  onOpenRookWorkspace: () => void;
  onOpenRookTerminal: (command?: string) => void;
}) {
  const external = snapshot?.externalSkills ?? [];
  const steering = snapshot?.steeringFiles ?? [];
  return (
    <div className="tools-bridge">
      <section className="tools-panel">
        <span className="tools-deck-tag">BRIDGE // EXTERNAL SKILLS</span>
        <p className="tools-deck-desc">
          Rook only loads skills from <code>~/.rook/skills</code> and{" "}
          <code>.rook/skills</code> and rejects symlinks. Skills found in other
          agents&apos; folders are copied in, never linked.
        </p>
        {external.length === 0 ? (
          <p className="tools-empty">
            No skills found in ~/.agents/skills, ~/.pi/agent/skills, or
            .agents/skills.
          </p>
        ) : (
          <ul className="tools-bridge-list">
            {external.map((skill) => (
              <ExternalSkillRow
                key={`${skill.sourceKind}:${skill.dirName}`}
                skill={skill}
                workspaceTrusted={workspaceTrusted}
                pending={pending}
                onImport={onImport}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="tools-panel">
        <span className="tools-deck-tag">BRIDGE // STEERING FILES</span>
        <ul className="tools-plain-list">
          {steering.map((file) => (
            <li key={file.relativePath}>
              <div>
                <strong>{file.label}</strong>
                <p>
                  <code>{file.relativePath}</code>
                  {file.digest && <> · {file.digest.slice(0, 8)}</>}
                </p>
              </div>
              <div className="tools-row-right">
                <span
                  className={`verify-status-pill verify-status-${file.exists ? "passed" : "stale"}`}
                >
                  {file.exists ? "Present" : "Absent"}
                </span>
                {file.exists && (
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => onOpenProjectFile(file.relativePath)}
                  >
                    Open in editor ↗
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="tools-panel">
        <div className="tools-panel-head">
          <div>
            <span className="tools-deck-tag">BRIDGE // PROVIDERS</span>
            <p className="tools-deck-desc">
              Credentials stay in Rook/Pi storage. Laplace never stores provider
              API keys.
            </p>
          </div>
          <button
            type="button"
            className="button button-quiet"
            onClick={onOpenRookWorkspace}
          >
            Sign in / Select model in Rook ↗
          </button>
        </div>
        {(snapshot?.workspaceProviders.length ?? 0) > 0 ? (
          <ul className="tools-plain-list">
            {snapshot!.workspaceProviders.map((provider) => (
              <li key={provider.id}>
                <div>
                  <strong>{provider.id}</strong>
                  <p>
                    {provider.endpoint ?? "(no custom endpoint)"} · fingerprint{" "}
                    <code>{provider.endpointFingerprint}</code>
                    {provider.missingEnvironmentVariables.length > 0 &&
                      ` · missing env: ${provider.missingEnvironmentVariables.join(", ")}`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tools-empty">
            No workspace-defined providers in <code>models.json</code>.
          </p>
        )}
      </section>

      <section className="tools-panel">
        <span className="tools-deck-tag">BRIDGE // READ-ONLY SUBAGENTS</span>
        <p className="tools-deck-desc">
          Bounded research profiles invoked via <code>rook_agent</code> (max 3
          concurrent, 12 requests, 2m timeout). Customize in{" "}
          <code>.rook/agents.json</code>.
        </p>
        {(snapshot?.subagents?.length ?? 0) > 0 ? (
          <ul className="tools-plain-list">
            {snapshot!.subagents!.map((agent) => (
              <li key={agent.name}>
                <div>
                  <strong>{agent.name}</strong>
                  <p>
                    {agent.description} · tools:{" "}
                    <code>{agent.tools.join(", ")}</code>
                  </p>
                </div>
                <div className="tools-row-right">
                  <span
                    className={`verify-status-pill verify-status-${agent.source === "project" ? "passed" : "stale"}`}
                  >
                    {agent.source}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tools-empty">
            No read-only subagent profiles active for this workspace.
          </p>
        )}
      </section>

      <section className="tools-panel">
        <span className="tools-deck-tag">AUDIT // ROOK PARITY</span>
        <ul className="tools-plain-list">
          {(snapshot?.parityInventory ?? []).map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.feature}</strong>
                <p>{item.detail}</p>
              </div>
              <div className="tools-row-right">
                <span
                  className={`verify-status-pill verify-status-${item.status === "native" ? "passed" : item.status === "terminal_handoff" ? "stale" : "inconclusive"}`}
                >
                  {parityStatusLabel(item.status)}
                </span>
                {item.terminalCommand && (
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() =>
                      onOpenRookTerminal(item.terminalCommand ?? "rook")
                    }
                  >
                    Run in Terminal ↗
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {(snapshot?.recentActivity.length ?? 0) > 0 && (
        <section className="tools-panel">
          <span className="tools-deck-tag">AUDIT // RECENT ACTIVITY</span>
          <ul className="tools-plain-list">
            {snapshot!.recentActivity.slice(0, 12).map((act) => (
              <li key={act.id}>
                <div>
                  <strong>
                    {act.capabilityKind} · {act.capabilityName}
                  </strong>
                  <p>
                    {act.sourceScope} · {act.decision} · {act.detail}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
