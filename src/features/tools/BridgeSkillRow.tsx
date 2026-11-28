import type { CapabilityExternalSkillSummary } from "../../services/contracts";
import { externalSourceLabel, externalSyncLabel } from "./tools-helpers";

export function ExternalSkillRow({
  skill,
  workspaceTrusted,
  pending,
  onImport,
}: {
  skill: CapabilityExternalSkillSummary;
  workspaceTrusted: boolean;
  pending: boolean;
  onImport: (
    sourceKind: string,
    dirName: string,
    targetScope: "project" | "global",
    overwrite: boolean,
  ) => void;
}) {
  const synced = skill.syncStatus === "synced";
  const overwrite = skill.syncStatus === "drifted";
  const verb = overwrite ? "Re-sync" : "Import";
  return (
    <li>
      <div>
        <strong>{skill.name}</strong>
        <p>
          {externalSourceLabel(skill.sourceKind)}/{skill.dirName}
          {skill.rookScope && ` · in Rook (${skill.rookScope})`}
        </p>
      </div>
      <div className="tools-row-right">
        <span
          className={`verify-status-pill verify-status-${synced ? "passed" : overwrite ? "failed" : "stale"}`}
        >
          {externalSyncLabel(skill.syncStatus)}
        </span>
        {!synced && (
          <>
            <button
              type="button"
              className="button button-quiet"
              disabled={pending}
              onClick={() =>
                onImport(skill.sourceKind, skill.dirName, "global", overwrite)
              }
            >
              {verb} → Global Rook
            </button>
            <button
              type="button"
              className="button button-quiet"
              disabled={pending || !workspaceTrusted}
              onClick={() =>
                onImport(skill.sourceKind, skill.dirName, "project", overwrite)
              }
            >
              {verb} → Project
            </button>
          </>
        )}
      </div>
    </li>
  );
}
