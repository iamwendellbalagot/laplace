import { mix } from "../color";
import type { ThemeDefinition } from "../types";

/** Overrides the `.app-shell` tokens in `styles/tokens.css` for one theme. */
export function themeCssVars(theme: ThemeDefinition): Record<string, string> {
  const { background, surface, foreground, muted, border, accent } =
    theme.palette;
  return {
    "--canvas": background,
    "--shell": mix(background, surface, 0.5),
    "--surface": surface,
    "--surface-raised": mix(surface, foreground, 0.04),
    "--surface-elevated": mix(surface, foreground, 0.04),
    "--surface-hover": mix(surface, foreground, 0.1),
    "--border": border,
    "--border-soft": mix(background, border, 0.5),
    "--text": foreground,
    "--text-secondary": mix(foreground, muted, 0.3),
    "--muted": muted,
    "--text-muted": muted,
    "--dim": mix(muted, background, 0.35),
    "--brass": accent,
    "--accent": accent,
    "--brass-light": mix(accent, foreground, 0.3),
    "--brass-tint": `${accent}1f`,
    "--selection": `${accent}38`,
    "--on-accent": theme.polarity === "dark" ? background : "#ffffff",
    "--green": theme.palette.green,
    "--amber": theme.palette.yellow,
    "--cyan": theme.palette.cyan,
    "--info": theme.palette.cyan,
    "--red": theme.palette.red,
    "--magenta": theme.palette.magenta,
    "--blue": theme.palette.blue,
  };
}
