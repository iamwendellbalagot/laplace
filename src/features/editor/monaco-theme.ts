import type { editor } from "monaco-editor";
import { monacoThemeData } from "../themes/adapters/monaco";
import { THEMES } from "../themes/registry";

interface MonacoLike {
  editor: {
    defineTheme: (name: string, data: editor.IStandaloneThemeData) => void;
  };
}

const registeredInstances = new WeakSet<object>();

export function monacoThemeName(themeId: string): string {
  return `laplace-theme-${themeId}`;
}

/** Register every app theme with a monaco instance, once per instance. */
export function registerLaplaceMonacoThemes(
  monaco: MonacoLike,
  force = false,
): void {
  if (!force && registeredInstances.has(monaco)) return;
  registeredInstances.add(monaco);

  for (const theme of THEMES) {
    monaco.editor.defineTheme(
      monacoThemeName(theme.id),
      monacoThemeData(theme),
    );
  }
}
