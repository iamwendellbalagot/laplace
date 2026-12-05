export type ShortcutScope = "global" | "leader";

export interface ShortcutDefinition {
  id: string;
  label: string;
  group: string;
  scope: ShortcutScope;
  defaultChord: string | null;
}

export const LEADER_PREFIX_ID = "leader.prefix";

export const SHORTCUT_DEFINITIONS = [
  {
    id: "leader.prefix",
    label: "Window & split leader",
    group: "Workspace",
    scope: "global",
    defaultChord: "Ctrl+B",
  },
  {
    id: "palette.toggle",
    label: "Command palette",
    group: "Workspace",
    scope: "global",
    defaultChord: "Mod+Shift+P",
  },
  {
    id: "quickOpen",
    label: "Find in all files",
    group: "Workspace",
    scope: "global",
    defaultChord: "Mod+P",
  },
  {
    id: "finder.gitFiles",
    label: "Find in git files",
    group: "Workspace",
    scope: "global",
    defaultChord: "Mod+Shift+G",
  },
  {
    id: "finder.activeBuffer",
    label: "Find in active buffer",
    group: "Workspace",
    scope: "global",
    defaultChord: "Mod+Shift+B",
  },
  {
    id: "search.focus",
    label: "Filter file tree",
    group: "Workspace",
    scope: "global",
    defaultChord: "Mod+Shift+F",
  },
  {
    id: "explorer.toggle",
    label: "Toggle file explorer",
    group: "Panels",
    scope: "global",
    defaultChord: "Ctrl+E",
  },
  {
    id: "rook.toggleDock",
    label: "Toggle Rook dock",
    group: "Panels",
    scope: "global",
    defaultChord: "Ctrl+R",
  },
  {
    id: "rook.focus",
    label: "Focus Rook",
    group: "Panels",
    scope: "global",
    defaultChord: "Mod+L",
  },
  {
    id: "rook.expand",
    label: "Expand Rook focus view",
    group: "Panels",
    scope: "global",
    defaultChord: "Mod+Shift+R",
  },
  {
    id: "drawer.toggle",
    label: "Toggle bottom drawer",
    group: "Panels",
    scope: "global",
    defaultChord: "Mod+J",
  },
  {
    id: "file.save",
    label: "Save file",
    group: "Editor",
    scope: "global",
    defaultChord: "Mod+S",
  },
  {
    id: "file.saveAll",
    label: "Save all files",
    group: "Editor",
    scope: "global",
    defaultChord: "Mod+Shift+S",
  },
  {
    id: "inline.edit",
    label: "Inline edit with Rook",
    group: "Editor",
    scope: "global",
    defaultChord: "Mod+K",
  },
  {
    id: "xray.trigger",
    label: "Code X-Ray",
    group: "Editor",
    scope: "global",
    defaultChord: "Mod+Shift+X",
  },
  {
    id: "split.toggle",
    label: "Toggle split pane",
    group: "Editor",
    scope: "global",
    defaultChord: "Mod+\\",
  },
  {
    id: "history.back",
    label: "Navigate back",
    group: "Editor",
    scope: "global",
    defaultChord: "Alt+ArrowLeft",
  },
  {
    id: "history.forward",
    label: "Navigate forward",
    group: "Editor",
    scope: "global",
    defaultChord: "Alt+ArrowRight",
  },
  {
    id: "leader.nextWindow",
    label: "Next window",
    group: "Leader",
    scope: "leader",
    defaultChord: "n",
  },
  {
    id: "leader.prevWindow",
    label: "Previous window",
    group: "Leader",
    scope: "leader",
    defaultChord: "p",
  },
  {
    id: "leader.listWindows",
    label: "List windows",
    group: "Leader",
    scope: "leader",
    defaultChord: "s",
  },
  {
    id: "leader.closeWindow",
    label: "Close window",
    group: "Leader",
    scope: "leader",
    defaultChord: "x",
  },
  {
    id: "leader.createWindow",
    label: "New window",
    group: "Leader",
    scope: "leader",
    defaultChord: "c",
  },
  {
    id: "leader.splitVertical",
    label: "Split right",
    group: "Leader",
    scope: "leader",
    defaultChord: "|",
  },
  {
    id: "leader.splitHorizontal",
    label: "Split down",
    group: "Leader",
    scope: "leader",
    defaultChord: "_",
  },
  {
    id: "leader.removeSplit",
    label: "Close pane",
    group: "Leader",
    scope: "leader",
    defaultChord: "-",
  },
  {
    id: "leader.focusLeft",
    label: "Focus pane left",
    group: "Leader",
    scope: "leader",
    defaultChord: "h",
  },
  {
    id: "leader.focusUp",
    label: "Focus pane up",
    group: "Leader",
    scope: "leader",
    defaultChord: "j",
  },
  {
    id: "leader.focusDown",
    label: "Focus pane down",
    group: "Leader",
    scope: "leader",
    defaultChord: "k",
  },
  {
    id: "leader.focusRight",
    label: "Focus pane right",
    group: "Leader",
    scope: "leader",
    defaultChord: "l",
  },
  {
    id: "leader.findFiles",
    label: "Find in all files",
    group: "Leader",
    scope: "leader",
    defaultChord: "f",
  },
  {
    id: "leader.findGitFiles",
    label: "Find in git files",
    group: "Leader",
    scope: "leader",
    defaultChord: "g",
  },
  {
    id: "leader.findBuffer",
    label: "Find in active buffer",
    group: "Leader",
    scope: "leader",
    defaultChord: "b",
  },
] as const satisfies readonly ShortcutDefinition[];

export type ShortcutId = (typeof SHORTCUT_DEFINITIONS)[number]["id"];
export type ShortcutBindings = Record<ShortcutId, string | null>;
export type ShortcutOverrides = Record<string, string | null>;

const VIM_RESERVED_CTRL_KEYS = new Set([
  "r",
  "b",
  "e",
  "f",
  "d",
  "u",
  "y",
  "o",
  "a",
  "x",
  "v",
  "w",
  "i",
  "g",
  "[",
]);

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Meta",
  "Alt",
  "AltGraph",
  "OS",
]);

const KEY_DISPLAY: Record<string, string> = {
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  space: "Space",
  escape: "Esc",
  enter: "Enter",
  backspace: "Backspace",
  tab: "Tab",
};

export interface ParsedChord {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export function normalizeKeyName(key: string): string {
  return key === " " ? "space" : key.toLowerCase();
}

export function parseChord(chord: string): ParsedChord | null {
  const trimmed = chord.trim();
  if (!trimmed) return null;
  const keyToken = trimmed.endsWith("++")
    ? "+"
    : trimmed.slice(trimmed.lastIndexOf("+") + 1);
  if (!keyToken) return null;
  const modifiers = trimmed
    .slice(0, trimmed.length - keyToken.length)
    .split("+")
    .filter(Boolean);
  const parsed: ParsedChord = {
    mod: false,
    ctrl: false,
    alt: false,
    shift: false,
    key: normalizeKeyName(keyToken),
  };
  for (const modifier of modifiers) {
    switch (modifier.toLowerCase()) {
      case "mod":
        parsed.mod = true;
        break;
      case "ctrl":
        parsed.ctrl = true;
        break;
      case "alt":
        parsed.alt = true;
        break;
      case "shift":
        parsed.shift = true;
        break;
      default:
        return null;
    }
  }
  return parsed;
}

function canonicalChord(parsed: ParsedChord): string {
  const tokens = [
    parsed.mod ? "Mod" : null,
    parsed.ctrl ? "Ctrl" : null,
    parsed.alt ? "Alt" : null,
    parsed.shift ? "Shift" : null,
  ].filter((token): token is string => token !== null);
  return [...tokens, parsed.key].join("+");
}

function hasModifier(parsed: ParsedChord): boolean {
  return parsed.mod || parsed.ctrl || parsed.alt || parsed.shift;
}

export function isMacPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
  );
}

export function formatChord(chord: string | null, isMac = isMacPlatform()) {
  if (!chord) return "Unbound";
  const parsed = parseChord(chord);
  if (!parsed) return chord;
  const keyLabel =
    parsed.key.length === 1
      ? parsed.key.toUpperCase()
      : (KEY_DISPLAY[parsed.key] ?? parsed.key);
  if (isMac) {
    return [
      parsed.mod ? "⌘" : "",
      parsed.ctrl ? "⌃" : "",
      parsed.alt ? "⌥" : "",
      parsed.shift ? "⇧" : "",
      keyLabel,
    ].join("");
  }
  return [
    parsed.mod ? "Ctrl" : null,
    parsed.ctrl ? "Ctrl" : null,
    parsed.alt ? "Alt" : null,
    parsed.shift ? "Shift" : null,
    keyLabel,
  ]
    .filter((token): token is string => token !== null)
    .join("+");
}

export function chordFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const tokens = [
    event.metaKey ? "Mod" : null,
    event.ctrlKey && !event.metaKey ? "Ctrl" : null,
    event.altKey ? "Alt" : null,
    event.shiftKey ? "Shift" : null,
  ].filter((token): token is string => token !== null);
  return [...tokens, normalizeKeyName(event.key)].join("+");
}

export function leaderKeyFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.key === "Escape") return null;
  return normalizeKeyName(event.key);
}

export function chordHasModifier(chord: string): boolean {
  const parsed = parseChord(chord);
  return parsed !== null && hasModifier(parsed);
}

export function matchesChord(event: KeyboardEvent, chord: string): boolean {
  const parsed = parseChord(chord);
  if (!parsed) return false;
  if (normalizeKeyName(event.key) !== parsed.key) return false;
  if (event.altKey !== parsed.alt || event.shiftKey !== parsed.shift) {
    return false;
  }
  if (parsed.mod) return event.metaKey || event.ctrlKey;
  if (parsed.ctrl) return event.ctrlKey && !event.metaKey;
  return !event.ctrlKey && !event.metaKey;
}

export function matchesLeaderKey(event: KeyboardEvent, key: string): boolean {
  const target = normalizeKeyName(key);
  if (normalizeKeyName(event.key) === target) return true;
  return /^[a-z]$/.test(target) && event.code === `Key${target.toUpperCase()}`;
}

export function resolveShortcutBindings(
  overrides?: ShortcutOverrides | null,
): ShortcutBindings {
  const bindings = {} as ShortcutBindings;
  for (const definition of SHORTCUT_DEFINITIONS) {
    const id = definition.id as ShortcutId;
    const override = overrides?.[id];
    const usable =
      override === null ||
      (typeof override === "string" &&
        (definition.scope === "leader"
          ? override.length > 0
          : parseChord(override) !== null));
    bindings[id] =
      override !== undefined && usable ? override : definition.defaultChord;
  }
  return bindings;
}

export function findGlobalShortcut(
  event: KeyboardEvent,
  bindings: ShortcutBindings,
): ShortcutId | null {
  for (const definition of SHORTCUT_DEFINITIONS) {
    const id = definition.id as ShortcutId;
    const chord = bindings[id];
    if (definition.scope === "global" && chord && matchesChord(event, chord)) {
      return id;
    }
  }
  return null;
}

export function findLeaderShortcut(
  event: KeyboardEvent,
  bindings: ShortcutBindings,
): ShortcutId | null {
  for (const definition of SHORTCUT_DEFINITIONS) {
    const id = definition.id as ShortcutId;
    const key = bindings[id];
    if (definition.scope === "leader" && key && matchesLeaderKey(event, key)) {
      return id;
    }
  }
  return null;
}

function comparableValue(scope: ShortcutScope, value: string): string | null {
  if (scope === "leader") return normalizeKeyName(value);
  const parsed = parseChord(value);
  return parsed ? canonicalChord(parsed) : null;
}

export function findShortcutConflict(
  id: ShortcutId,
  value: string,
  bindings: ShortcutBindings,
): ShortcutId | null {
  const self = SHORTCUT_DEFINITIONS.find((definition) => definition.id === id);
  if (!self) return null;
  const target = comparableValue(self.scope, value);
  if (!target) return null;
  for (const definition of SHORTCUT_DEFINITIONS) {
    const other = definition.id as ShortcutId;
    const otherValue = bindings[other];
    if (
      other !== id &&
      definition.scope === self.scope &&
      otherValue &&
      comparableValue(definition.scope, otherValue) === target
    ) {
      return other;
    }
  }
  return null;
}

export function withShortcutOverride(
  overrides: ShortcutOverrides,
  id: ShortcutId,
  value: string | null,
): ShortcutOverrides {
  const definition = SHORTCUT_DEFINITIONS.find((item) => item.id === id);
  const next = { ...overrides };
  if (!definition || value === definition.defaultChord) {
    delete next[id];
  } else {
    next[id] = value;
  }
  return next;
}

export function isVimReservedChord(chord: string): boolean {
  const parsed = parseChord(chord);
  return (
    parsed !== null &&
    parsed.ctrl &&
    !parsed.mod &&
    !parsed.alt &&
    VIM_RESERVED_CTRL_KEYS.has(parsed.key)
  );
}

export function shouldYieldToVim(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    VIM_RESERVED_CTRL_KEYS.has(normalizeKeyName(event.key))
  );
}

export interface LeaderHintGroup {
  label: string;
  keys: string;
}

const LEADER_HINT_GROUPS: ReadonlyArray<{
  label: string;
  ids: readonly ShortcutId[];
}> = [
  {
    label: "Win",
    ids: ["leader.nextWindow", "leader.prevWindow"],
  },
  { label: "List", ids: ["leader.listWindows"] },
  { label: "Close", ids: ["leader.closeWindow"] },
  { label: "New", ids: ["leader.createWindow"] },
  { label: "Split V", ids: ["leader.splitVertical"] },
  { label: "Split H", ids: ["leader.splitHorizontal"] },
  { label: "Close Pane", ids: ["leader.removeSplit"] },
  {
    label: "Find",
    ids: ["leader.findFiles", "leader.findGitFiles", "leader.findBuffer"],
  },
  {
    label: "Move",
    ids: [
      "leader.focusLeft",
      "leader.focusUp",
      "leader.focusDown",
      "leader.focusRight",
    ],
  },
];

export function leaderHintGroups(
  bindings: ShortcutBindings,
): LeaderHintGroup[] {
  return LEADER_HINT_GROUPS.map((group) => ({
    label: group.label,
    keys: group.ids
      .map((id) => bindings[id])
      .filter((key): key is string => Boolean(key))
      .map((key) => formatChord(key))
      .join("/"),
  })).filter((group) => group.keys.length > 0);
}

export function shortcutLabel(
  id: ShortcutId,
  bindings: ShortcutBindings,
): string {
  return formatChord(bindings[id]);
}
