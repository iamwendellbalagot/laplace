import { useEffect, useRef, useState } from "react";
import { THEMES, getTheme } from "./registry";
import type { ThemeDefinition } from "./types";
import "./theme-dialog.css";

function groupByFamily(): Array<[string, ThemeDefinition[]]> {
  const families = new Map<string, ThemeDefinition[]>();
  for (const theme of THEMES) {
    families.set(theme.family, [...(families.get(theme.family) ?? []), theme]);
  }
  return [...families];
}

const FAMILIES = groupByFamily();

export function ThemeDialog({
  open,
  value,
  saving,
  onCancel,
  onApply,
}: {
  open: boolean;
  value: string;
  saving: boolean;
  onCancel: () => void;
  onApply: (themeId: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
      }
      setDraft(value);
      queueMicrotask(() => selectRef.current?.focus());
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  const { palette, name } = getTheme(draft);

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal theme-dialog"
      aria-labelledby="theme-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
    >
      <div className="anime-modal-frame">
        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">SETTINGS // THEME</span>
          </div>
          <button
            type="button"
            className="anime-modal-close"
            aria-label="Close theme picker"
            title="Cancel (Esc)"
            disabled={saving}
            onClick={onCancel}
          >
            ×
          </button>
        </header>

        <div className="close-window-body">
          <h1 id="theme-dialog-title" className="close-window-title">
            Choose theme
          </h1>
          <label className="theme-dialog-select">
            <span className="eyebrow">Theme</span>
            <select
              ref={selectRef}
              value={draft}
              disabled={saving}
              onChange={(event) => setDraft(event.currentTarget.value)}
            >
              {FAMILIES.map(([family, themes]) => (
                <optgroup key={family} label={family}>
                  {themes.map((theme) => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <div
            className="theme-dialog-preview"
            aria-label={`Preview of ${name}`}
            style={{
              background: palette.background,
              color: palette.foreground,
              borderColor: palette.border,
            }}
          >
            <code>
              <span style={{ color: palette.keyword }}>const</span> ui = {"{ "}
              theme: <span style={{ color: palette.green }}>"{name}"</span>
              {" }"}
            </code>
            <span style={{ color: palette.muted }}>// muted comment</span>
            <div className="theme-dialog-chips">
              {[
                palette.accent,
                palette.red,
                palette.orange,
                palette.yellow,
                palette.green,
                palette.cyan,
                palette.blue,
                palette.magenta,
              ].map((color, index) => (
                <i key={index} style={{ background: color }} />
              ))}
            </div>
          </div>
        </div>

        <footer className="close-window-actions">
          <button
            type="button"
            className="button button-quiet"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-primary anime-cta-chamfer"
            disabled={saving || draft === value}
            onClick={() => onApply(draft)}
          >
            {saving ? "Saving…" : "Apply theme"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
