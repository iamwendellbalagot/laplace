export type ThemePolarity = "dark" | "light";

/** Six-digit hex colors (`#rrggbb`). Every other UI, editor, and terminal color is derived from these. */
export interface ThemePalette {
  background: string;
  surface: string;
  foreground: string;
  muted: string;
  border: string;
  accent: string;
  red: string;
  orange: string;
  yellow: string;
  green: string;
  cyan: string;
  blue: string;
  magenta: string;
  keyword: string;
}

export interface ThemeEffects {
  /** Adds a neon text glow to headings. */
  glow?: boolean;
  /** `false` disables italic comments. Defaults to italic. */
  italics?: boolean;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  family: string;
  polarity: ThemePolarity;
  palette: ThemePalette;
  effects?: ThemeEffects;
}
