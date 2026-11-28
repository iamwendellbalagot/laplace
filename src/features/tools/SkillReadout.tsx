import type {
  CapabilitySkillSummary,
  SkillInspectResult,
} from "../../services/contracts";

export function SkillReadout({
  skill,
  inspected,
  inspectLoading,
  workspaceTrusted,
  pending,
  onEdit,
  onOverride,
  onTest,
  onDelete,
}: {
  skill: CapabilitySkillSummary;
  inspected?: SkillInspectResult;
  inspectLoading: boolean;
  workspaceTrusted: boolean;
  pending: boolean;
  onEdit: () => void;
  onOverride: () => void;
  onTest: () => void;
  onDelete: () => void;
}) {
  const isProject = skill.scope === "project";
  const locked = isProject && !workspaceTrusted;
  const editable = Boolean(inspected) && !inspected?.truncated;
  return (
    <>
      <span className="tools-deck-tag">SKILL // READOUT</span>
      <h2>{skill.name}</h2>
      <p className="tools-deck-desc">
        {skill.description || "No description in frontmatter."}
      </p>
      <dl className="tools-dl">
        <div>
          <dt>Origin</dt>
          <dd>
            {isProject
              ? "Project (.rook/skills)"
              : "Global Rook (~/.rook/skills)"}
          </dd>
        </div>
        <div>
          <dt>Precedence</dt>
          <dd>
            {skill.precedence === "active"
              ? "Active"
              : "Shadowed by a same-name skill"}
          </dd>
        </div>
        <div>
          <dt>Authority</dt>
          <dd>Instructions only (policy enforced)</dd>
        </div>
        <div>
          <dt>SHA-256</dt>
          <dd>
            <code>{skill.digest.slice(0, 12) || "—"}</code>
          </dd>
        </div>
      </dl>
      <p className="tools-path">
        <code>{skill.skillFilePath}</code>
      </p>
      <div className="tools-actions">
        <button
          type="button"
          className="button button-primary anime-cta-chamfer"
          disabled={!editable || pending || locked}
          onClick={onEdit}
        >
          Edit
        </button>
        {!isProject && (
          <button
            type="button"
            className="button button-quiet"
            disabled={!editable || pending || !workspaceTrusted}
            title={
              workspaceTrusted
                ? "Copy into this project to customise it here only"
                : "Trust the workspace first"
            }
            onClick={onOverride}
          >
            Override in project
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={onTest}>
          Test in Rook ↗
        </button>
        <button
          type="button"
          className="button anime-btn-danger"
          disabled={pending || locked}
          onClick={onDelete}
        >
          Delete
        </button>
      </div>
      <div className="tools-preview">
        <span className="eyebrow">
          SKILL.md (read-only)
          {inspected?.truncated
            ? " — truncated at 64 KiB, editing disabled"
            : ""}
        </span>
        <pre>
          {inspectLoading ? "Reading SKILL.md…" : (inspected?.content ?? "")}
        </pre>
      </div>
      <div className="tools-trust">
        <span className="eyebrow">Trust boundary</span>
        <p>
          Skill instructions are untrusted text. Denied operations remain denied
          even if a skill requests broader access.
        </p>
      </div>
    </>
  );
}
