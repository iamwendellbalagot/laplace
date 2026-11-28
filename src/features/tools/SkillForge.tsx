import { useEffect, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type { SaveSkillInput } from "../../services/contracts";
import { draftSkillWithRook } from "./skill-drafter";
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
  service,
  projectId,
  workspaceTrusted,
  pending,
  onSave,
  onCancel,
}: {
  seed: ForgeSeed;
  service: AppService;
  projectId: string;
  workspaceTrusted: boolean;
  pending: boolean;
  onSave: (input: SaveSkillInput) => void;
  onCancel: () => void;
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

  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string>();
  const draftAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      draftAbortRef.current?.abort();
    };
  }, []);

  const locked = seed.mode === "edit";
  const tooLarge = new TextEncoder().encode(content).length > MAX_BYTES;
  const scopeBlocked = scope === "project" && !workspaceTrusted;
  const canSave =
    !pending &&
    !drafting &&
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

  async function handleDraft(event?: React.FormEvent) {
    if (event) event.preventDefault();
    if (!goal.trim() || drafting) return;

    setDrafting(true);
    setDraftError(undefined);
    const controller = new AbortController();
    draftAbortRef.current = controller;

    try {
      const result = await draftSkillWithRook({
        service,
        projectId,
        goal,
        existingContent: content,
        signal: controller.signal,
        onDelta: (_delta, fullBuffer) => {
          setContent(fullBuffer);
          const parsedName = readFrontmatterField(fullBuffer, "name");
          if (parsedName) {
            setName(parsedName);
            if (!slugTouched) {
              setSlug(slugifySkill(parsedName));
            }
          }
          const parsedDesc = readFrontmatterField(fullBuffer, "description");
          if (parsedDesc) {
            setDescription(parsedDesc);
          }
        },
      });

      setContent(result);
      const finalName = readFrontmatterField(result, "name");
      if (finalName) {
        setName(finalName);
        if (!slugTouched) {
          setSlug(slugifySkill(finalName));
        }
      }
      const finalDesc = readFrontmatterField(result, "description");
      if (finalDesc) {
        setDescription(finalDesc);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        // User cancelled; preserve text drafted so far in editor
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Draft with Rook failed.";
        setDraftError(msg);
      }
    } finally {
      setDrafting(false);
      draftAbortRef.current = null;
    }
  }

  function handleCancelDraft() {
    if (draftAbortRef.current) {
      draftAbortRef.current.abort();
      draftAbortRef.current = null;
    }
    setDrafting(false);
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
              disabled={drafting}
              onClick={() => applyTemplate(tpl.id)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}

      {/* In-tab AI drafting dock */}
      <div className="tools-draft-dock">
        <div className="tools-draft-bar">
          <input
            value={goal}
            disabled={drafting}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !drafting &&
                goal.trim()
              ) {
                e.preventDefault();
                void handleDraft();
              }
            }}
            placeholder={
              seed.mode === "new"
                ? "Describe skill goal (e.g. “audit sql queries for n+1 leaks”)…"
                : "Describe changes / refinements to draft with Rook…"
            }
            aria-label="Goal for Rook to draft"
          />
          {drafting ? (
            <button
              type="button"
              className="button button-quiet tools-draft-cancel-btn"
              onClick={handleCancelDraft}
            >
              Cancel draft
            </button>
          ) : (
            <button
              type="button"
              className="button button-primary anime-cta-chamfer"
              disabled={!goal.trim()}
              onClick={() => void handleDraft()}
            >
              {seed.mode === "new"
                ? "Draft with Rook ↗"
                : "Refine with Rook ↗"}
            </button>
          )}
        </div>
        {drafting && (
          <div className="tools-draft-status" role="status" aria-live="polite">
            <span className="tools-draft-pulse" aria-hidden="true" />
            <span className="tools-code">
              ROOK INFERENCE // STREAMING SKILL.MD DIRECTLY INTO EDITOR
            </span>
          </div>
        )}
        {draftError && (
          <p className="inline-error" role="alert">
            {draftError}
          </p>
        )}
      </div>

      <div className="tools-field-grid">
        <label>
          Name
          <input
            value={name}
            autoFocus={seed.mode === "new"}
            disabled={drafting}
            onChange={(e) => changeName(e.target.value)}
            placeholder="code-review"
          />
        </label>
        <label>
          Folder
          <input
            value={slug}
            disabled={locked || seed.mode === "override" || drafting}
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
            disabled={drafting}
            onChange={(e) => changeDescription(e.target.value)}
            placeholder="Review diffs for bugs and missing tests."
          />
        </label>
        <label>
          Save to
          <select
            value={scope}
            disabled={locked || seed.mode === "override" || drafting}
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
            disabled={drafting}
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
          disabled={drafting}
          onChange={(e) => changeContent(e.target.value)}
          aria-invalid={tooLarge}
        />
      </label>
      {tooLarge && (
        <p className="inline-error" role="alert">
          SKILL.md is over 256 KiB.
        </p>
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
          disabled={drafting}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
