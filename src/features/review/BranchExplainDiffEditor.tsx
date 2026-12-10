import { useEffect, useRef } from "react";
import { DiffEditor, loader } from "@monaco-editor/react";
import * as monacoApi from "monaco-editor";
import type { editor } from "monaco-editor";
import {
  monacoThemeName,
  registerLaplaceMonacoThemes,
} from "../editor/monaco-theme";
import type { TargetRange } from "./targeted-diff";

loader.config({ monaco: monacoApi });
registerLaplaceMonacoThemes(monacoApi);

function languageFor(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase();
  const languages: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    json: "json",
    css: "css",
    html: "html",
    md: "markdown",
    rs: "rust",
    py: "python",
    sh: "shell",
    yml: "yaml",
    yaml: "yaml",
    toml: "ini",
    xml: "xml",
  };
  return extension ? (languages[extension] ?? "plaintext") : "plaintext";
}

/**
 * Read-only diff for the walkthrough. When `target` is set, `original` is the
 * targeted base text, so the highlights cover only that stop. The view starts
 * at the stop's first changed line, and it scrolls again after Monaco finishes
 * computing the diff.
 */
export function BranchExplainDiffEditor({
  path,
  original,
  modified,
  target,
  themeId,
  fontSize,
  fontFamily,
  sideBySide,
  hideUnchanged,
}: {
  path: string;
  original: string;
  modified: string;
  target: TargetRange | null;
  themeId: string;
  fontSize: number;
  fontFamily: string;
  sideBySide: boolean;
  hideUnchanged: boolean;
}) {
  const diffRef = useRef<editor.IStandaloneDiffEditor | undefined>(undefined);
  const monacoRef = useRef<typeof monacoApi | undefined>(undefined);
  const railRef = useRef<editor.IEditorDecorationsCollection | undefined>(
    undefined,
  );
  const updateListenerRef = useRef<{ dispose(): void } | undefined>(undefined);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    registerLaplaceMonacoThemes(monaco);
    monaco.editor.setTheme(monacoThemeName(themeId));
  }, [themeId]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  }, [fontFamily]);

  function focusTarget() {
    const modifiedEditor = diffRef.current?.getModifiedEditor();
    const monaco = monacoRef.current;
    if (!modifiedEditor || !monaco || !railRef.current) return;
    const current = targetRef.current;
    if (!current) {
      railRef.current.set([]);
      return;
    }
    const lastLine = Math.max(
      1,
      modifiedEditor.getModel()?.getLineCount() ?? 1,
    );
    const startLine = Math.min(current.startLine, lastLine);
    const endLine = Math.min(current.endLine, lastLine);
    railRef.current.set([
      {
        range: new monaco.Range(startLine, 1, endLine, 1),
        options: {
          isWholeLine: true,
          className: "rev-explain-target-line",
          linesDecorationsClassName: "rev-explain-target-rail",
        },
      },
    ]);
    modifiedEditor.revealLineNearTop(startLine);
  }

  /**
   * Scrolls once now and once after the next frame, because the diff's view
   * zones and hidden regions can still shift the layout when the diff updates.
   */
  function scheduleFocus() {
    focusTarget();
    requestAnimationFrame(focusTarget);
  }

  useEffect(() => {
    scheduleFocus();
  }, [path, original, modified, target]);

  useEffect(() => {
    return () => {
      updateListenerRef.current?.dispose();
      updateListenerRef.current = undefined;
      railRef.current = undefined;
      diffRef.current = undefined;
      monacoRef.current = undefined;
    };
  }, []);

  return (
    <DiffEditor
      original={original}
      modified={modified}
      language={languageFor(path)}
      theme={monacoThemeName(themeId)}
      beforeMount={registerLaplaceMonacoThemes}
      onMount={(diffEditor: editor.IStandaloneDiffEditor, monaco) => {
        diffRef.current = diffEditor;
        monacoRef.current = monaco as typeof monacoApi;
        registerLaplaceMonacoThemes(monaco);
        monaco.editor.setTheme(monacoThemeName(themeId));
        railRef.current = diffEditor
          .getModifiedEditor()
          .createDecorationsCollection();
        updateListenerRef.current?.dispose();
        updateListenerRef.current = diffEditor.onDidUpdateDiff(() =>
          scheduleFocus(),
        );
        scheduleFocus();
      }}
      options={{
        automaticLayout: true,
        originalEditable: false,
        readOnly: true,
        renderSideBySide: sideBySide,
        hideUnchangedRegions: { enabled: hideUnchanged },
        minimap: { enabled: false },
        fontSize,
        fontFamily,
        scrollBeyondLastLine: false,
        wordWrap: "off",
      }}
    />
  );
}
