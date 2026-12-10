import { describe, expect, it } from "vitest";
import { DEFAULT_FONT, FONTS, resolveFont } from "./registry";

describe("font registry", () => {
  it("lists unique font ids and defaults to JetBrains Mono", () => {
    const ids = FONTS.map((font) => font.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DEFAULT_FONT.id).toBe("jetbrains-mono");
  });

  it("resolves a saved font id", () => {
    expect(resolveFont("fira-code").name).toBe("Fira Code");
  });

  it("falls back to the default for missing or unknown ids", () => {
    expect(resolveFont(undefined).id).toBe(DEFAULT_FONT.id);
    expect(resolveFont("comic-sans").id).toBe(DEFAULT_FONT.id);
  });

  it("gives every font a generic monospace fallback", () => {
    for (const font of FONTS) {
      expect(font.cssFamily).toMatch(/monospace$/);
    }
  });
});
