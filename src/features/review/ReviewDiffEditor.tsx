import { useEffect, useRef, useState } from "react";
import { DiffEditor, loader } from "@monaco-editor/react";
import * as monacoApi from "monaco-editor";
import type { editor } from "monaco-editor";
import type { GitFileBlame } from "../../services/contracts";
import {
  monacoThemeName,
  registerLaplaceMonacoThemes,
} from "../editor/monaco-theme";
import type { DiffLensResult } from "./diff-lens";
import {
  computeBlameAgeBucket,
  formatInlineBlameLabel,
  lookupBlameForLine,
} from "./review-domain";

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

export function ReviewDiffEditor({
  path,
  original,
  modified,
  themeId,
  fontSize,
  fontFamily,
  sideBySide,
  readOnly,
  revealLine,
  blame,
  showBlame = true,
  hideUnchanged = false,
  lensResult,
  showLensMarkers = true,
  onCursorLineChange,
  onChange,
}: {
  path: string;
  original: string;
  modified: string;
  themeId: string;
  fontSize: number;
  fontFamily: string;
  sideBySide: boolean;
  readOnly: boolean;
  revealLine?: number;
  blame?: GitFileBlame | null;
  showBlame?: boolean;
  hideUnchanged?: boolean;
  lensResult?: DiffLensResult | null;
  showLensMarkers?: boolean;
  onCursorLineChange?: (line: number) => void;
  onChange: (value: string) => void;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorLineRef = useRef(onCursorLineChange);
  onCursorLineRef.current = onCursorLineChange;

  const contentListenerRef = useRef<{ dispose(): void } | undefined>(undefined);
  const cursorListenerRef = useRef<{ dispose(): void } | undefined>(undefined);
  const diffEditorRef = useRef<editor.IStandaloneDiffEditor | undefined>(
    undefined,
  );
  const monacoRef = useRef<typeof monacoApi | undefined>(undefined);
  const blameRailRef = useRef<editor.IEditorDecorationsCollection | undefined>(
    undefined,
  );
  const activeBlameRef = useRef<
    editor.IEditorDecorationsCollection | undefined
  >(undefined);
  const lensDecorationsRef = useRef<
    editor.IEditorDecorationsCollection | undefined
  >(undefined);
  const [cursorLine, setCursorLine] = useState<number>(1);
  const [mountNonce, setMountNonce] = useState(0);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    registerLaplaceMonacoThemes(monaco);
    monaco.editor.setTheme(monacoThemeName(themeId));
  }, [themeId]);

  useEffect(() => {
    if (!revealLine || revealLine < 1) return;
    const mod = diffEditorRef.current?.getModifiedEditor();
    mod?.revealLineInCenter(revealLine);
    setCursorLine(revealLine);
  }, [revealLine, path]);

  useEffect(() => {
    const mod = diffEditorRef.current?.getModifiedEditor();
    const monaco = monacoRef.current;
    const model = mod?.getModel();
    if (!mod || !monaco || !model || !blameRailRef.current) return;
    if (!showBlame || !blame || blame.lines.length === 0) {
      blameRailRef.current.set([]);
      return;
    }
    const maxLine = Math.max(1, model.getLineCount());
    const now = Date.now();
    const decorations: editor.IModelDeltaDecoration[] = [];
    for (const entry of blame.lines) {
      if (entry.line < 1 || entry.line > maxLine) continue;
      const commit = blame.commits[entry.sha];
      if (!commit) continue;
      const bucket = computeBlameAgeBucket(
        commit.authoredAt,
        commit.uncommitted,
        now,
      );
      decorations.push({
        range: new monaco.Range(entry.line, 1, entry.line, 1),
        options: {
          isWholeLine: true,
          linesDecorationsClassName: `laplace-blame-rail-${bucket}`,
        },
      });
    }
    blameRailRef.current.set(decorations);
  }, [blame, showBlame, path, modified, mountNonce]);

  useEffect(() => {
    const mod = diffEditorRef.current?.getModifiedEditor();
    const monaco = monacoRef.current;
    const model = mod?.getModel();
    if (!mod || !monaco || !model || !activeBlameRef.current) return;
    if (!showBlame || !blame || cursorLine < 1) {
      activeBlameRef.current.set([]);
      return;
    }
    const maxLine = Math.max(1, model.getLineCount());
    const clampedLine = Math.min(cursorLine, maxLine);
    const commit = lookupBlameForLine(blame, clampedLine);
    if (!commit) {
      activeBlameRef.current.set([]);
      return;
    }
    const endCol = model.getLineMaxColumn(clampedLine);
    activeBlameRef.current.set([
      {
        range: new monaco.Range(clampedLine, endCol, clampedLine, endCol),
        options: {
          after: {
            content: `   ${formatInlineBlameLabel(commit)}`,
            inlineClassName: commit.uncommitted
              ? "laplace-blame-ghost is-local"
              : "laplace-blame-ghost",
          },
        },
      },
    ]);
  }, [blame, showBlame, cursorLine, path, modified, mountNonce]);

  useEffect(() => {
    const mod = diffEditorRef.current?.getModifiedEditor();
    const monaco = monacoRef.current;
    const model = mod?.getModel();
    if (!mod || !monaco || !model || !lensDecorationsRef.current) return;
    if (!showLensMarkers || !lensResult) {
      lensDecorationsRef.current.set([]);
      return;
    }
    const maxLine = Math.max(1, model.getLineCount());
    const decorations: editor.IModelDeltaDecoration[] = [];
    for (const hunk of lensResult.hunks) {
      for (const finding of hunk.findings) {
        const line = Math.max(1, Math.min(finding.line, maxLine));
        decorations.push({
          range: new monaco.Range(line, 1, line, 1),
          options: {
            isWholeLine: true,
            className: `laplace-lens-line-${hunk.risk}`,
            linesDecorationsClassName: `laplace-lens-rail-${hunk.risk}`,
            hoverMessage: {
              value: `**GEN-LENS [${finding.kind.toUpperCase()}]** ${finding.title}\n\n${finding.detail}`,
            },
          },
        });
      }
    }
    lensDecorationsRef.current.set(decorations);
  }, [lensResult, showLensMarkers, path, modified, mountNonce]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  }, [fontFamily]);

  useEffect(() => {
    return () => {
      contentListenerRef.current?.dispose();
      cursorListenerRef.current?.dispose();
      contentListenerRef.current = undefined;
      cursorListenerRef.current = undefined;
      blameRailRef.current = undefined;
      activeBlameRef.current = undefined;
      lensDecorationsRef.current = undefined;
      diffEditorRef.current = undefined;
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
        diffEditorRef.current = diffEditor;
        monacoRef.current = monaco as typeof monacoApi;
        registerLaplaceMonacoThemes(monaco);
        monaco.editor.setTheme(monacoThemeName(themeId));

        contentListenerRef.current?.dispose();
        cursorListenerRef.current?.dispose();

        const modifiedEditor = diffEditor.getModifiedEditor();
        blameRailRef.current = modifiedEditor.createDecorationsCollection();
        activeBlameRef.current = modifiedEditor.createDecorationsCollection();
        lensDecorationsRef.current =
          modifiedEditor.createDecorationsCollection();

        contentListenerRef.current = modifiedEditor.onDidChangeModelContent(
          () => {
            onChangeRef.current(modifiedEditor.getValue());
          },
        );
        cursorListenerRef.current = modifiedEditor.onDidChangeCursorPosition(
          (event) => {
            const line = event.position.lineNumber;
            setCursorLine(line);
            onCursorLineRef.current?.(line);
          },
        );

        if (revealLine && revealLine >= 1) {
          modifiedEditor.revealLineInCenter(revealLine);
          setCursorLine(revealLine);
        }
        setMountNonce((n) => n + 1);
      }}
      options={{
        automaticLayout: true,
        originalEditable: false,
        readOnly,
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
