import type { editor } from "monaco-editor";
import { mix } from "../color";
import type { ThemeDefinition } from "../types";

export function monacoThemeData(
  theme: ThemeDefinition,
): editor.IStandaloneThemeData {
  const p = theme.palette;
  const bare = (hex: string) => hex.slice(1);
  return {
    base: theme.polarity === "dark" ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      {
        token: "comment",
        foreground: bare(p.muted),
        fontStyle: theme.effects?.italics === false ? undefined : "italic",
      },
      { token: "keyword", foreground: bare(p.keyword) },
      { token: "string", foreground: bare(p.green) },
      { token: "number", foreground: bare(p.orange) },
      {
        token: "type",
        foreground: bare(mix(p.accent, p.foreground, 0.3)),
      },
      { token: "identifier", foreground: bare(p.foreground) },
      { token: "delimiter", foreground: bare(p.muted) },
    ],
    colors: {
      "editor.background": p.background,
      "editor.foreground": p.foreground,
      "editorLineNumber.foreground": p.muted,
      "editorLineNumber.activeForeground": p.accent,
      "editorCursor.foreground": p.accent,
      "editor.selectionBackground": `${p.accent}36`,
      "editor.inactiveSelectionBackground": `${p.accent}1f`,
      "editor.lineHighlightBackground": p.surface,
      "editorGutter.background": p.background,
      "editorIndentGuide.background1": mix(p.background, p.border, 0.6),
      "editorIndentGuide.activeBackground1": p.border,
      "editorWidget.background": p.surface,
      "editorWidget.border": p.border,
      "diffEditor.insertedTextBackground": `${p.green}24`,
      "diffEditor.removedTextBackground": `${p.red}26`,
      "diffEditor.insertedLineBackground": `${p.green}14`,
      "diffEditor.removedLineBackground": `${p.red}16`,
      "editor.findMatchBackground": `${p.accent}59`,
      "editor.findMatchHighlightBackground": `${p.cyan}33`,
      "editor.findMatchBorder": p.accent,
      "editor.findMatchHighlightBorder": p.cyan,
      "input.background": p.background,
      "input.border": p.border,
      "input.foreground": p.foreground,
      focusBorder: p.cyan,
    },
  };
}
