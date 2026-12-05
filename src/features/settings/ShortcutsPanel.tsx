import { useEffect, useState } from "react";
import {
  chordFromEvent,
  chordHasModifier,
  findShortcutConflict,
  formatChord,
  isVimReservedChord,
  leaderKeyFromEvent,
  resolveShortcutBindings,
  SHORTCUT_DEFINITIONS,
  withShortcutOverride,
  type ShortcutId,
  type ShortcutOverrides,
} from "../../app/shortcuts";
import type { UiPreferences } from "../../services/contracts";

interface PendingAssignment {
  id: ShortcutId;
  chord: string;
  conflictId: ShortcutId;
}

const GROUPS = [...new Set(SHORTCUT_DEFINITIONS.map((item) => item.group))];

export function ShortcutsPanel({
  preferences,
  onPreferencesChange,
  disabled,
}: {
  preferences: UiPreferences;
  onPreferencesChange: (preferences: UiPreferences) => Promise<void>;
  disabled: boolean;
}) {
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [pending, setPending] = useState<PendingAssignment | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const overrides: ShortcutOverrides = preferences.keybindings ?? {};
  const bindings = resolveShortcutBindings(overrides);
  const leaderLabel = formatChord(bindings["leader.prefix"]);

  function commit(next: ShortcutOverrides) {
    void onPreferencesChange({ ...preferences, keybindings: next });
  }

  function assign(id: ShortcutId, chord: string) {
    const conflictId = findShortcutConflict(id, chord, bindings);
    setNotice(null);
    if (conflictId) {
      setPending({ id, chord, conflictId });
      return;
    }
    const definition = SHORTCUT_DEFINITIONS.find((item) => item.id === id);
    if (
      preferences.editorVimMode &&
      definition?.scope === "global" &&
      isVimReservedChord(chord)
    ) {
      setNotice(
        `Vim claims ${formatChord(chord)} inside the editor. It still works everywhere else.`,
      );
    }
    commit(withShortcutOverride(overrides, id, chord));
  }

  function swap(conflict: PendingAssignment) {
    const previous = bindings[conflict.id];
    const next = withShortcutOverride(
      withShortcutOverride(overrides, conflict.id, conflict.chord),
      conflict.conflictId,
      previous,
    );
    setPending(null);
    commit(next);
  }

  useEffect(() => {
    if (!recordingId) return;
    const definition = SHORTCUT_DEFINITIONS.find(
      (item) => item.id === recordingId,
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setRecordingId(null);
        return;
      }
      const chord =
        definition?.scope === "leader"
          ? leaderKeyFromEvent(event)
          : chordFromEvent(event);
      if (!chord) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (definition?.scope === "global" && !chordHasModifier(chord)) {
        setNotice(
          "Global shortcuts need Mod, Ctrl, Alt, or Shift so typing is never captured.",
        );
        return;
      }
      setRecordingId(null);
      assign(recordingId, chord);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingId, preferences]);

  return (
    <div className="shortcuts-panel">
      <p className="shortcuts-intro">
        Rebind a shortcut, then press the new combination. Leader shortcuts are
        pressed after the leader prefix ({leaderLabel}). Conflicts inside the
        same scope can be swapped.
      </p>
      {notice && (
        <p className="shortcuts-notice" role="status">
          {notice}
        </p>
      )}
      {GROUPS.map((group) => (
        <div key={group} className="shortcuts-group">
          <h3 className="shortcuts-group-title">
            {group === "Leader" ? `Leader (${leaderLabel} then)` : group}
          </h3>
          {SHORTCUT_DEFINITIONS.filter((item) => item.group === group).map(
            (definition) => {
              const id = definition.id as ShortcutId;
              const chord = bindings[id];
              const isOverridden = Object.hasOwn(overrides, id);
              const isRecording = recordingId === id;
              const conflict = pending?.id === id ? pending : null;
              const conflictLabel = conflict
                ? SHORTCUT_DEFINITIONS.find(
                    (item) => item.id === conflict.conflictId,
                  )?.label
                : null;
              return (
                <div key={id} className="shortcut-row">
                  <div className="shortcut-meta">
                    <strong>{definition.label}</strong>
                    {isRecording ? (
                      <span
                        className="shortcut-recording"
                        data-shortcut-recording="true"
                        role="status"
                      >
                        Press new keys · Esc cancels
                      </span>
                    ) : (
                      <span className="shortcut-binding">
                        {chord ? (
                          <kbd>{formatChord(chord)}</kbd>
                        ) : (
                          <span className="shortcut-unbound">Unbound</span>
                        )}
                      </span>
                    )}
                  </div>
                  {preferences.editorVimMode &&
                    definition.scope === "global" &&
                    chord &&
                    isVimReservedChord(chord) && (
                      <p className="shortcut-vim-note">
                        Vim claims this chord inside the code editor. It still
                        works everywhere else.
                      </p>
                    )}
                  <div className="shortcut-actions">
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={disabled || isRecording}
                      onClick={() => {
                        setPending(null);
                        setNotice(null);
                        setRecordingId(id);
                      }}
                    >
                      Rebind
                    </button>
                    {chord && (
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={disabled || isRecording}
                        onClick={() =>
                          commit(withShortcutOverride(overrides, id, null))
                        }
                      >
                        Unbind
                      </button>
                    )}
                    {isOverridden && (
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={disabled || isRecording}
                        onClick={() =>
                          commit(
                            withShortcutOverride(
                              overrides,
                              id,
                              definition.defaultChord,
                            ),
                          )
                        }
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  {conflict && (
                    <div className="shortcut-conflict" role="alert">
                      <span>
                        {formatChord(conflict.chord)} is already used by{" "}
                        <strong>{conflictLabel}</strong>.
                      </span>
                      <div className="shortcut-actions">
                        <button
                          type="button"
                          className="button button-quiet"
                          onClick={() => setPending(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="button"
                          onClick={() => swap(conflict)}
                        >
                          Swap
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            },
          )}
        </div>
      ))}
      {confirmResetAll ? (
        <div className="shortcut-conflict" role="alert">
          <span>Reset every shortcut to its default?</span>
          <div className="shortcut-actions">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setConfirmResetAll(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => {
                setConfirmResetAll(false);
                commit({});
              }}
            >
              Reset all
            </button>
          </div>
        </div>
      ) : (
        <div className="shortcuts-footer">
          <button
            type="button"
            className="button button-quiet"
            disabled={disabled || Object.keys(overrides).length === 0}
            onClick={() => setConfirmResetAll(true)}
          >
            Reset all to defaults
          </button>
        </div>
      )}
    </div>
  );
}
