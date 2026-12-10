import { ayuThemes } from "./presets/ayu";
import { catppuccinThemes } from "./presets/catppuccin";
import { classicThemes } from "./presets/classics";
import { githubThemes } from "./presets/github";
import { laplaceThemes } from "./presets/laplace";
import { nightfoxThemes } from "./presets/nightfox";
import { noctisThemes } from "./presets/noctis";
import { owlHorizonBlulocoThemes } from "./presets/owl-horizon-bluloco";
import { winterIsComingThemes } from "./presets/winter-is-coming";
import type { ThemeDefinition, ThemePolarity } from "./types";

export const THEMES: readonly ThemeDefinition[] = [
  ...laplaceThemes,
  ...ayuThemes,
  ...catppuccinThemes,
  ...githubThemes,
  ...noctisThemes,
  ...nightfoxThemes,
  ...winterIsComingThemes,
  ...owlHorizonBlulocoThemes,
  ...classicThemes,
];

const BY_ID = new Map(THEMES.map((theme) => [theme.id, theme]));
export const DEFAULT_THEME = THEMES[0];

export function getTheme(themeId: string): ThemeDefinition {
  return BY_ID.get(themeId) ?? DEFAULT_THEME;
}

/** Unknown or missing ids fall back to the Laplace theme for the saved polarity. */
export function resolveTheme(preferences: {
  theme: ThemePolarity;
  themeId?: string;
}): ThemeDefinition {
  return (
    BY_ID.get(preferences.themeId ?? "") ??
    BY_ID.get(`laplace-${preferences.theme}`) ??
    DEFAULT_THEME
  );
}
