import { describe, expect, it } from "vitest";
import { themeCssVars } from "./adapters/css-vars";
import { monacoThemeData } from "./adapters/monaco";
import { terminalColorsFor } from "./adapters/terminal";
import { mix } from "./color";
import { THEMES, getTheme, resolveTheme } from "./registry";

const HEX = /^#[0-9a-f]{6}$/i;

describe("theme registry", () => {
  it("has unique ids and six-digit hex palettes", () => {
    const ids = THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const theme of THEMES) {
      for (const color of Object.values(theme.palette)) {
        expect(color, `${theme.id}`).toMatch(HEX);
      }
    }
  });

  it("resolves a saved id and falls back to the saved polarity", () => {
    expect(resolveTheme({ theme: "light", themeId: "dracula" }).id).toBe(
      "dracula",
    );
    expect(resolveTheme({ theme: "light", themeId: "missing" }).id).toBe(
      "laplace-light",
    );
    expect(resolveTheme({ theme: "dark" }).id).toBe("laplace-dark");
    expect(getTheme("missing").id).toBe("laplace-dark");
  });
});

describe("theme adapters", () => {
  it("maps the palette onto the app shell tokens", () => {
    const theme = getTheme("laplace-dark");
    const vars = themeCssVars(theme);
    expect(vars["--canvas"]).toBe(theme.palette.background);
    expect(vars["--brass"]).toBe(theme.palette.accent);
    expect(vars["--selection"]).toBe(`${theme.palette.accent}38`);
  });

  it("turns off italics only when a theme asks for it", () => {
    const italic = monacoThemeData(getTheme("winter-is-coming-dark"));
    const upright = monacoThemeData(
      getTheme("winter-is-coming-dark-no-italics"),
    );
    expect(italic.rules[0]?.fontStyle).toBe("italic");
    expect(upright.rules[0]?.fontStyle).toBeUndefined();
  });

  it("builds terminal colors from the palette", () => {
    const theme = getTheme("dracula");
    const colors = terminalColorsFor(theme);
    expect(colors.background).toBe(theme.palette.background);
    expect(colors.red).toBe(theme.palette.red);
  });
});

describe("mix", () => {
  it("blends channels linearly", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});
