import { useState, type ReactNode } from "react";
import { resolveShortcutBindings, shortcutLabel } from "../../app/shortcuts";
import type { AppService } from "../../services/app-service";
import type {
  ProjectEntryKind,
  RookDevSettings,
  UiPreferences,
} from "../../services/contracts";
import { defaultInspectorWidth } from "../../state/app-store";
import {
  FILE_ICON_STYLES,
  FileEntryIcon,
  resolveFileIconStyle,
} from "../editor/file-icons";
import { FONTS, resolveFont } from "../fonts/registry";
import { ThemeDialog } from "../themes/ThemeDialog";
import { getTheme, resolveTheme } from "../themes/registry";
import { RuntimeDiagnosticsPanel } from "./RuntimeDiagnosticsPanel";
import { ShortcutsPanel } from "./ShortcutsPanel";

const FILE_ICON_SAMPLE: Array<[string, ProjectEntryKind]> = [
  ["src", "directory"],
  ["App.tsx", "file"],
  ["App.test.tsx", "file"],
  ["settings.json", "file"],
  ["Cargo.lock", "file"],
  ["README.md", "file"],
];

function PreferenceRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="preference-row">
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <div className="preference-control">{children}</div>
    </div>
  );
}

export function SettingsScreen({
  service,
  preferences,
  onPreferencesChange,
  savingPreferences,
  rookDevSettings,
  rookDevError,
  onChooseRookCheckout,
  onClearRookCheckout,
  browserPreview,
}: {
  service: AppService;
  preferences: UiPreferences;
  onPreferencesChange: (preferences: UiPreferences) => Promise<void>;
  savingPreferences: boolean;
  rookDevSettings?: RookDevSettings;
  rookDevError?: string;
  onChooseRookCheckout: () => void;
  onClearRookCheckout: () => void;
  browserPreview: boolean;
}) {
  const [activeSection, setActiveSection] = useState("appearance");
  const shortcutBindings = resolveShortcutBindings(preferences.keybindings);
  const activeTheme = resolveTheme(preferences);
  const activeFont = resolveFont(preferences.fontId);
  const fileIconStyle = resolveFileIconStyle(preferences.fileIconStyle);
  const [themeDialogOpen, setThemeDialogOpen] = useState(false);
  const navSections = [
    { id: "appearance", label: "Appearance" },
    { id: "editor", label: "Editor" },
    { id: "layout", label: "Layout" },
    { id: "shortcuts", label: "Keyboard shortcuts" },
    { id: "runtime", label: "Runtime" },
    ...(rookDevSettings?.enabled
      ? [{ id: "developer", label: "Developer" }]
      : []),
  ];

  return (
    <section
      className="content-page settings-page"
      aria-labelledby="screen-title"
    >
      <header className="page-heading settings-header">
        <p className="eyebrow">Workspace preferences</p>
        <h1 id="screen-title">Settings</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-menu" aria-label="Settings sections">
          {navSections.map((section) => (
            <a
              key={section.id}
              className={
                activeSection === section.id
                  ? "settings-menu-active"
                  : undefined
              }
              href={`#${section.id}`}
              onClick={() => setActiveSection(section.id)}
            >
              {section.label}
            </a>
          ))}
        </nav>
        <div className="settings-content">
          <section
            className="settings-group"
            id="appearance"
            aria-labelledby="appearance-title"
          >
            <h2 id="appearance-title">Appearance</h2>
            <p>
              Quiet contrast and readable density for long sessions in the
              editor and review surfaces.
            </p>
            <PreferenceRow
              title="Theme"
              description="Colors for the interface, code editor, diff views, and terminal."
            >
              <div className="theme-row-control">
                <span className="mono-value">{activeTheme.name}</span>
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={savingPreferences}
                  onClick={() => setThemeDialogOpen(true)}
                >
                  Change theme
                </button>
              </div>
            </PreferenceRow>
            <ThemeDialog
              open={themeDialogOpen}
              value={activeTheme.id}
              saving={savingPreferences}
              onCancel={() => setThemeDialogOpen(false)}
              onApply={(themeId) => {
                setThemeDialogOpen(false);
                void onPreferencesChange({
                  ...preferences,
                  themeId,
                  theme: getTheme(themeId).polarity,
                });
              }}
            />
            <PreferenceRow
              title="File icons"
              description="Icons shown beside files and folders in the explorer."
            >
              <label className="select-label">
                <span className="visually-hidden">File icons</span>
                <select
                  value={fileIconStyle}
                  disabled={savingPreferences}
                  onChange={(event) =>
                    void onPreferencesChange({
                      ...preferences,
                      fileIconStyle: resolveFileIconStyle(
                        event.currentTarget.value,
                      ),
                    })
                  }
                >
                  {FILE_ICON_STYLES.map((style) => (
                    <option key={style.id} value={style.id}>
                      {style.label}
                    </option>
                  ))}
                </select>
              </label>
            </PreferenceRow>
            <PreferenceRow
              title="Interface density"
              description="Comfortable spacing or a more compact workspace."
            >
              <div
                className="segmented-control"
                role="radiogroup"
                aria-label="Interface density"
              >
                {(["comfortable", "compact"] as const).map((density) => (
                  <button
                    key={density}
                    type="button"
                    role="radio"
                    aria-checked={preferences.density === density}
                    className={
                      preferences.density === density ? "segment-active" : ""
                    }
                    disabled={savingPreferences}
                    onClick={() =>
                      void onPreferencesChange({ ...preferences, density })
                    }
                  >
                    {density === "comfortable" ? "Comfortable" : "Compact"}
                  </button>
                ))}
              </div>
            </PreferenceRow>
            <PreferenceRow
              title="Font"
              description="Typeface for the whole app, the code editor, diffs, and terminal."
            >
              <label className="select-label">
                <span className="visually-hidden">Font</span>
                <select
                  value={activeFont.id}
                  disabled={savingPreferences}
                  onChange={(event) =>
                    void onPreferencesChange({
                      ...preferences,
                      fontId: resolveFont(event.currentTarget.value).id,
                    })
                  }
                >
                  <optgroup label="Bundled">
                    {FONTS.filter((font) => font.source === "bundled").map(
                      (font) => (
                        <option key={font.id} value={font.id}>
                          {font.name}
                        </option>
                      ),
                    )}
                  </optgroup>
                  <optgroup label="System">
                    {FONTS.filter((font) => font.source === "system").map(
                      (font) => (
                        <option key={font.id} value={font.id}>
                          {font.name}
                        </option>
                      ),
                    )}
                  </optgroup>
                </select>
              </label>
            </PreferenceRow>
            <PreferenceRow
              title="Editor font size"
              description="Applied to source and engineering details."
            >
              <label className="select-label">
                <span className="visually-hidden">Editor font size</span>
                <select
                  value={preferences.editorFontSize}
                  disabled={savingPreferences}
                  onChange={(event) =>
                    void onPreferencesChange({
                      ...preferences,
                      editorFontSize: Number(event.currentTarget.value),
                    })
                  }
                >
                  {[11, 12, 13, 14, 15, 16].map((size) => (
                    <option key={size} value={size}>
                      {size} px
                    </option>
                  ))}
                </select>
              </label>
            </PreferenceRow>
            <div className="preference-preview" aria-label="Appearance preview">
              <div className="preference-preview-head">
                <span className="eyebrow">Preview</span>
                <span className="preference-preview-meta mono">
                  {activeTheme.name.toUpperCase()} ·{" "}
                  {preferences.density.toUpperCase()} ·{" "}
                  {preferences.editorFontSize}px
                </span>
              </div>
              <h3>Live editor sample</h3>
              <code>
                <span>const</span> ui = &#123; theme:{" "}
                <em>&quot;{activeTheme.id}&quot;</em>, font:{" "}
                {preferences.editorFontSize} &#125;;
              </code>
              <div className="file-icon-sample" aria-label="File icon sample">
                {FILE_ICON_SAMPLE.map(([name, kind]) => (
                  <span key={name} className="file-icon-sample-item">
                    <FileEntryIcon
                      iconStyle={fileIconStyle}
                      kind={kind}
                      name={name}
                      expanded={kind === "directory"}
                    />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
            </div>
          </section>

          {rookDevSettings?.enabled && (
            <section
              className="settings-group"
              id="developer"
              aria-labelledby="developer-title"
            >
              <h2 id="developer-title">Developer</h2>
              <p>
                Use a local Rook source checkout for Tauri development. This
                setting is unavailable in release builds. Rebuild Rook with{" "}
                <code>pnpm build</code> after changing its source.
              </p>
              <PreferenceRow
                title="Rook checkout"
                description={
                  rookDevSettings.checkoutPath ??
                  "No local Rook checkout selected."
                }
              >
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={onChooseRookCheckout}
                >
                  Choose checkout
                </button>
              </PreferenceRow>
              {rookDevSettings.checkoutPath && (
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={onClearRookCheckout}
                >
                  Clear checkout
                </button>
              )}
              {rookDevError && (
                <p className="inline-error" role="alert">
                  {rookDevError}
                </p>
              )}
            </section>
          )}

          <section
            className="settings-group"
            id="editor"
            aria-labelledby="editor-title"
          >
            <h2 id="editor-title">Editor</h2>
            <p>
              Optional editing behavior for the workspace code editor. Both
              options are off until you turn them on.
            </p>
            <PreferenceRow
              title="Vim keybindings"
              description="Modal editing (normal, insert, visual) in the workspace code editor. Vim keys take precedence over Laplace shortcuts while the cursor is in the editor."
            >
              <button
                type="button"
                className="button button-quiet"
                aria-pressed={Boolean(preferences.editorVimMode)}
                disabled={savingPreferences}
                onClick={() =>
                  void onPreferencesChange({
                    ...preferences,
                    editorVimMode: !preferences.editorVimMode,
                  })
                }
              >
                {preferences.editorVimMode ? "On" : "Off"}
              </button>
            </PreferenceRow>
            <PreferenceRow
              title="Relative line numbers"
              description="Number lines relative to the cursor line. Useful with Vim motions such as 5j."
            >
              <button
                type="button"
                className="button button-quiet"
                aria-pressed={Boolean(preferences.editorRelativeLineNumbers)}
                disabled={savingPreferences}
                onClick={() =>
                  void onPreferencesChange({
                    ...preferences,
                    editorRelativeLineNumbers:
                      !preferences.editorRelativeLineNumbers,
                  })
                }
              >
                {preferences.editorRelativeLineNumbers ? "On" : "Off"}
              </button>
            </PreferenceRow>
          </section>

          <section
            className="settings-group"
            id="layout"
            aria-labelledby="layout-title"
          >
            <h2 id="layout-title">Layout</h2>
            <p>
              Layout and inspector choices are saved by Laplace and restored on
              the next launch.
            </p>
            <PreferenceRow
              title="Co-pilot & context panel"
              description="Keep Rook and source context docked beside the Editor."
            >
              <button
                type="button"
                className="button button-quiet"
                aria-pressed={preferences.inspectorCollapsed}
                disabled={savingPreferences}
                onClick={() =>
                  void onPreferencesChange({
                    ...preferences,
                    inspectorCollapsed: !preferences.inspectorCollapsed,
                  })
                }
              >
                {preferences.inspectorCollapsed ? "Hidden" : "Shown"}
              </button>
            </PreferenceRow>
            <PreferenceRow
              title="File explorer"
              description={`Show or hide the workspace file tree and search sidebar (${shortcutLabel("explorer.toggle", shortcutBindings)}).`}
            >
              <button
                type="button"
                className="button button-quiet"
                aria-pressed={Boolean(preferences.explorerCollapsed)}
                disabled={savingPreferences}
                onClick={() =>
                  void onPreferencesChange({
                    ...preferences,
                    explorerCollapsed: !preferences.explorerCollapsed,
                  })
                }
              >
                {preferences.explorerCollapsed ? "Hidden" : "Shown"}
              </button>
            </PreferenceRow>
            <PreferenceRow
              title="Bottom tools drawer"
              description={`Show or hide Terminal, Run, Git, and Verify below the editor (${shortcutLabel("drawer.toggle", shortcutBindings)}).`}
            >
              <button
                type="button"
                className="button button-quiet"
                aria-pressed={Boolean(preferences.bottomDrawerCollapsed)}
                disabled={savingPreferences}
                onClick={() =>
                  void onPreferencesChange({
                    ...preferences,
                    bottomDrawerCollapsed: !preferences.bottomDrawerCollapsed,
                  })
                }
              >
                {preferences.bottomDrawerCollapsed ? "Hidden" : "Shown"}
              </button>
            </PreferenceRow>
            <PreferenceRow
              title="Panel width"
              description="Resize Workspace sidebars and drawer with their dividers or arrow keys."
            >
              <span className="mono-value">
                {preferences.explorerWidth ?? 238} ·{" "}
                {preferences.inspectorWidth ?? defaultInspectorWidth()} px
              </span>
            </PreferenceRow>
          </section>

          <section
            className="settings-group"
            id="shortcuts"
            aria-labelledby="shortcuts-title"
          >
            <h2 id="shortcuts-title">Keyboard shortcuts</h2>
            <p>
              Every Laplace shortcut and its current binding. Changes are saved
              with your preferences and apply immediately.
            </p>
            <ShortcutsPanel
              preferences={preferences}
              onPreferencesChange={onPreferencesChange}
              disabled={savingPreferences}
            />
          </section>

          <section
            className="settings-group"
            id="runtime"
            aria-labelledby="runtime-title"
          >
            <h2 id="runtime-title">Runtime &amp; diagnostics</h2>
            <p>
              Which Rook runtime Laplace launches, database schema and backup
              status, and outbound network behavior. Copied diagnostics contain
              no credentials.
            </p>
            <RuntimeDiagnosticsPanel
              service={service}
              browserPreview={browserPreview}
            />
          </section>
        </div>
      </div>
      {savingPreferences && (
        <span className="save-indicator" role="status">
          Saving preferences…
        </span>
      )}
    </section>
  );
}
