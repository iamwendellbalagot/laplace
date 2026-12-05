import { describe, expect, it } from "vitest";
import {
  chordFromEvent,
  findGlobalShortcut,
  findLeaderShortcut,
  findShortcutConflict,
  formatChord,
  isVimReservedChord,
  leaderHintGroups,
  matchesChord,
  resolveShortcutBindings,
  shouldYieldToVim,
  withShortcutOverride,
} from "./shortcuts";

function keyEvent(
  key: string,
  init: Partial<KeyboardEventInit & { code: string }> = {},
): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, ...init });
}

describe("shortcut chords", () => {
  it("matches Mod chords against either meta or ctrl without extra modifiers", () => {
    expect(matchesChord(keyEvent("s", { metaKey: true }), "Mod+S")).toBe(true);
    expect(matchesChord(keyEvent("s", { ctrlKey: true }), "Mod+S")).toBe(true);
    expect(
      matchesChord(keyEvent("S", { metaKey: true, shiftKey: true }), "Mod+S"),
    ).toBe(false);
    expect(
      matchesChord(
        keyEvent("S", { metaKey: true, shiftKey: true }),
        "Mod+Shift+S",
      ),
    ).toBe(true);
  });

  it("keeps literal Ctrl chords separate from Meta chords", () => {
    expect(matchesChord(keyEvent("e", { ctrlKey: true }), "Ctrl+E")).toBe(true);
    expect(
      matchesChord(keyEvent("e", { ctrlKey: true, metaKey: true }), "Ctrl+E"),
    ).toBe(false);
  });

  it("records a pressed chord in canonical form", () => {
    expect(
      chordFromEvent(keyEvent("P", { metaKey: true, shiftKey: true })),
    ).toBe("Mod+Shift+p");
    expect(chordFromEvent(keyEvent("Shift"))).toBeNull();
  });

  it("formats chords for display", () => {
    expect(formatChord("Mod+Shift+p", true)).toBe("⌘⇧P");
    expect(formatChord("Ctrl+b", false)).toBe("Ctrl+B");
    expect(formatChord("Alt+ArrowLeft", false)).toBe("Alt+←");
  });
});

describe("binding resolution", () => {
  it("applies sparse overrides and treats null as unbound", () => {
    const bindings = resolveShortcutBindings({
      "leader.prefix": "Alt+b",
      quickOpen: null,
    });
    expect(bindings["leader.prefix"]).toBe("Alt+b");
    expect(bindings.quickOpen).toBeNull();
    expect(bindings["palette.toggle"]).toBe("Mod+Shift+P");
  });

  it("ignores unparseable override strings", () => {
    const bindings = resolveShortcutBindings({ quickOpen: "Hyper+" });
    expect(bindings.quickOpen).toBe("Mod+P");
  });

  it("finds the global action for a chord and skips unbound entries", () => {
    const bindings = resolveShortcutBindings({ quickOpen: null });
    expect(
      findGlobalShortcut(keyEvent("p", { metaKey: true }), bindings),
    ).toBeNull();
    expect(
      findGlobalShortcut(
        keyEvent("p", { metaKey: true, shiftKey: true }),
        bindings,
      ),
    ).toBe("palette.toggle");
  });

  it("resolves leader keys by key or physical code", () => {
    const bindings = resolveShortcutBindings();
    expect(findLeaderShortcut(keyEvent("n"), bindings)).toBe(
      "leader.nextWindow",
    );
    expect(findLeaderShortcut(keyEvent("ñ", { code: "KeyN" }), bindings)).toBe(
      "leader.nextWindow",
    );
    expect(findLeaderShortcut(keyEvent("|"), bindings)).toBe(
      "leader.splitVertical",
    );
  });
});

describe("conflicts and overrides", () => {
  it("detects a conflict inside the same scope only", () => {
    const bindings = resolveShortcutBindings();
    expect(findShortcutConflict("quickOpen", "Mod+Shift+P", bindings)).toBe(
      "palette.toggle",
    );
    expect(findShortcutConflict("quickOpen", "p", bindings)).toBeNull();
    expect(findShortcutConflict("leader.nextWindow", "p", bindings)).toBe(
      "leader.prevWindow",
    );
  });

  it("drops overrides that equal the default", () => {
    const overrides = withShortcutOverride({}, "quickOpen", "Alt+p");
    expect(overrides).toEqual({ quickOpen: "Alt+p" });
    expect(withShortcutOverride(overrides, "quickOpen", "Mod+P")).toEqual({});
  });

  it("builds the leader hint groups from the bindings", () => {
    const groups = leaderHintGroups(resolveShortcutBindings());
    expect(groups.find((group) => group.label === "Win")?.keys).toBe("N/P");
    expect(groups.find((group) => group.label === "Move")?.keys).toBe(
      "H/J/K/L",
    );
  });
});

describe("vim precedence", () => {
  it("yields reserved literal Ctrl chords to vim", () => {
    expect(shouldYieldToVim(keyEvent("r", { ctrlKey: true }))).toBe(true);
    expect(shouldYieldToVim(keyEvent("r", { metaKey: true }))).toBe(false);
    expect(shouldYieldToVim(keyEvent("k", { ctrlKey: true }))).toBe(false);
    expect(isVimReservedChord("Ctrl+B")).toBe(true);
    expect(isVimReservedChord("Alt+b")).toBe(false);
  });
});
