import type { ITheme } from "@xterm/xterm";
import { mix } from "../color";
import type { ThemeDefinition } from "../types";

export function terminalColorsFor(theme: ThemeDefinition): ITheme {
  const p = theme.palette;
  const dark = theme.polarity === "dark";
  const bright = (hex: string) =>
    mix(hex, dark ? "#ffffff" : p.foreground, 0.25);
  return {
    background: p.background,
    foreground: p.foreground,
    cursor: p.accent,
    cursorAccent: p.background,
    selectionBackground: `${p.accent}36`,
    black: dark ? p.surface : p.foreground,
    red: p.red,
    green: p.green,
    yellow: p.yellow,
    blue: p.blue,
    magenta: p.magenta,
    cyan: p.cyan,
    white: dark
      ? mix(p.muted, p.foreground, 0.5)
      : mix(p.background, p.muted, 0.35),
    brightBlack: p.muted,
    brightRed: bright(p.red),
    brightGreen: bright(p.green),
    brightYellow: bright(p.yellow),
    brightBlue: bright(p.blue),
    brightMagenta: bright(p.magenta),
    brightCyan: bright(p.cyan),
    brightWhite: p.foreground,
  };
}
