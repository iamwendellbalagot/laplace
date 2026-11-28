import { useState } from "react";
import type { SaveSkillInput } from "../../services/contracts";
import {
  buildSkillMarkdown,
  isValidSkillSlug,
  readFrontmatterField,
  setFrontmatterField,
  SKILL_TEMPLATES,
  slugifySkill,
} from "./tools-helpers";

export interface ForgeSeed {
  mode: "new" | "edit" | "override";
  scope: "project" | "global";
  slug: string;
  content: string;
}

const MAX_BYTES = 256 * 1024;

export function SkillForge({
  seed,
  workspaceTrusted,
  pending,
  onSave,
  onCancel,
  onDraft,
}: {
  seed: ForgeSeed;
  workspaceTrusted: boolean;
  pending: boolean;
  onSave: (input: SaveSkillInput) => void;
  onCancel: () => void;
  onDraft: (goal: string) => void;
}) {
  const [scope, setScope] = useState(seed.scope);
  const [slug, setSlug] = useState(seed.slug);
  const [slugTouched, setSlugTouched] = useState(seed.mode !== "new");
  const [content, setContent] = useState(seed.content);
  const [name, setName] = useState(readFrontmatterField(seed.content, "name"));
  const [description, setDescription] = useState(
    readFrontmatterField(seed.content, "description"),
  );
  const [publish, setPublish] = useState(false);
  const [goal, setGoal] = useState("");

  const locked = seed.mode === "edit";
  const tooLarge = new TextEncoder().encode(content).length > MAX_BYTES;
  const scopeBlocked = scope === "project" && !workspaceTrusted;
  const canSave =
    !pending &&
    !tooLarge &&
    !scopeBlocked &&
    isValidSkillSlug(slug) &&
    readFrontmatterField(content, "name").length > 0;

  function changeName(value: string) {
    setName(value);
    setContent((c) => setFrontmatterField(c, "name", value));
    if (!slugTouched) setSlug(slugifySkill(value));
  }

  function changeDescription(value: string) {
    setDescription(value);
    setContent((c) => setFrontmatterField(c, "description", value));
  }

  function changeContent(value: string) {
    setContent(value);
    setName(readFrontmatterField(value, "name"));
    setDescription(readFrontmatterField(value, "description"));
  }

  function applyTemplate(id: string) {
    const tpl = SKILL_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    const nextDescription = tpl.description || description;
    setDescription(nextDescription);
    setContent(
      buildSkillMarkdown({
        name,
        description: nextDescription,
        body: tpl.body,
      }),
    );
  }

  const heading =
    seed.mode === "new"
      ? "Forge new skill"
      : seed.mode === "edit"
        ? `Edit ${seed.slug}`
        : `Override ${seed.slug} in project`;

  return (
    <form
      className="tools-forge"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave({
          scope,
          slug,
          content,
          overwrite: seed.mode === "edit",
          publishToAgents: publish,
        });
      }}
    >
      <span className="tools-deck-tag">SKILL // FORGE</span>
      <h2>{heading}</h2>

      {seed.mode === "new" && (
        <div
          className="tools-chips"
          role="group"
          aria-label="Starter templates"
        >
          {SKILL_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="tools-chip"
              onClick={() => applyTemplate(tpl.id)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}

      <div className="tools-field-grid">
        <label>
          Name
          <input
            value={name}
            autoFocus
            onChange={(e) => changeName(e.target.value)}
            placeholder="code-review"
          />
        </label>
        <label>
          Folder
          <input
            value={slug}
            disabled={locked || seed.mode === "override"}
            aria-invalid={slug !== "" && !isValidSkillSlug(slug)}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
            placeholder="code-review"
          />
        </label>
        <label className="tools-field-wide">
          Description (when should Rook use it?)
          <input
            value={description}
            onChange={(e) => changeDescription(e.target.value)}
            placeholder="Review diffs for bugs and missing tests."
          />
        </label>
        <label>
          Save to
          <select
            value={scope}
            disabled={locked || seed.mode === "override"}
            onChange={(e) => setScope(e.target.value as "project" | "global")}
          >
            <option value="global">Global Rook (~/.rook/skills)</option>
            <option value="project" disabled={!workspaceTrusted}>
              Project (.rook/skills)
              {!workspaceTrusted ? " — trust required" : ""}
            </option>
          </select>
        </label>
        <label className="tools-check">
          <input
            type="checkbox"
            checked={publish}
            onChange={(e) => setPublish(e.target.checked)}
          />
          Also publish to ~/.agents/skills
        </label>
      </div>

      <label className="tools-field-wide">
        SKILL.md
        <textarea
          className="tools-editor"
          spellCheck={false}
          value={content}
          onChange={(e) => changeContent(e.target.value)}
          aria-invalid={tooLarge}
        />
      </label>
      {tooLarge && (
        <p className="inline-error" role="alert">
          SKILL.md is over 256 KiB.
        </p>
      )}

      {seed.mode === "new" && (
        <div className="tools-draft">
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Goal for Rook to draft, e.g. “triage flaky tests”"
            aria-label="Goal for Rook to draft"
          />
          <button
            type="button"
            className="button button-quiet"
            disabled={!goal.trim()}
            onClick={() => onDraft(goal)}
          >
            Draft with Rook ↗
          </button>
        </div>
      )}

      <div className="tools-actions">
        <button
          type="submit"
          className="button button-primary anime-cta-chamfer"
          disabled={!canSave}
        >
          {pending ? "Saving…" : "Save skill"}
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
