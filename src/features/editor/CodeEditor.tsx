import { memo, useEffect, useRef } from "react";
import Editor, { loader, type OnMount } from "@monaco-editor/react";
import * as monacoApi from "monaco-editor";
import { Uri, type editor as MonacoEditor } from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker?worker";
import { initVimMode, VimMode, type VimAdapterInstance } from "monaco-vim";
import type { AppService } from "../../services/app-service";
import type { EditorDiagnostic } from "../../services/contracts";
import type { GutterLineMarker } from "./git-gutter";
import { dispatchEditorCommand } from "./editor-commands";
import { registerMakefileLanguage } from "./makefile-language";
import { monacoThemeFor, registerLaplaceMonacoThemes } from "./monaco-theme";
import { registerMonacoLifecycleHandlers } from "./monaco-lifecycle";
import { hydrateWorkspaceTypeScript } from "./ts-project-hydration";

loader.config({ monaco: monacoApi });
registerLaplaceMonacoThemes(monacoApi);
registerMakefileLanguage(monacoApi);

// monaco-vim exposes its Ex registry on the adapter class but does not type it.
const vimExRegistry = (VimMode as unknown as { Vim: VimExRegistry }).Vim;
type VimExRegistry = {
  defineEx(name: string, prefix: string, fn: () => void): void;
};
vimExRegistry.defineEx("write", "w", () => dispatchEditorCommand("save"));
vimExRegistry.defineEx("wall", "wa", () => dispatchEditorCommand("saveAll"));
vimExRegistry.defineEx("quit", "q", () => dispatchEditorCommand("close"));
vimExRegistry.defineEx("wq", "wq", () => dispatchEditorCommand("saveClose"));
vimExRegistry.defineEx("xit", "x", () => dispatchEditorCommand("saveClose"));
vimExRegistry.defineEx("split", "sp", () =>
  dispatchEditorCommand("splitHorizontal"),
);
vimExRegistry.defineEx("vsplit", "vsp", () =>
  dispatchEditorCommand("splitVertical"),
);

self.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === "typescript" || label === "javascript"
      ? new TypeScriptWorker()
      : new EditorWorker();
  },
};

const hydratedVersions = new Map<string, number>();

function projectModelUri(projectId: string | undefined, path: string): string {
  const normalizedRel = path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!projectId) return Uri.file(normalizedRel).toString();
  const normalizedRoot = projectId.replaceAll("\\", "/").replace(/\/+$/, "");
  return Uri.file(`${normalizedRoot}/${normalizedRel}`).toString();
}

function disposeProjectMonacoModels(projectId: string): void {
  hydratedVersions.delete(projectId);
  const normalizedRoot = projectId.replaceAll("\\", "/").replace(/\/+$/, "");
  const prefix = `${Uri.file(normalizedRoot).toString()}/`;
  for (const model of monacoApi.editor.getModels()) {
    if (model.uri.toString().startsWith(prefix)) {
      model.dispose();
    }
  }
}

function clearMonacoExtraLibs(): void {
  hydratedVersions.clear();
  monacoApi.typescript?.typescriptDefaults?.setExtraLibs([]);
  monacoApi.typescript?.javascriptDefaults?.setExtraLibs([]);
}

registerMonacoLifecycleHandlers({
  disposeProjectModels: disposeProjectMonacoModels,
  clearExtraLibs: clearMonacoExtraLibs,
});

export interface RevealTarget {
  line: number;
  column?: number;
  nonce: number;
}

export interface CodeSelectionChange {
  startLine: number;
  endLine: number;
  text: string;
}

export interface CodeCursorChange {
  line: number;
  column: number;
  word: string | null;
}

export interface XRayLineHighlight {
  startLine: number;
  endLine: number;
  tone: "hover" | "active";
}

export function CodeEditor({
  path,
  value,
  theme,
  fontSize,
  projectId,
  service,
  syncVersion = 0,
  gutterMarkers,
  xrayHighlight,
  revealTarget,
  isFocusedPane = true,
  focusNonce = 0,
  onChange,
  onSelectionChange,
  onCursorChange,
  onDiagnosticsChange,
  onFocus,
  onMount,
  vimMode = false,
  relativeLineNumbers = false,
}: {
  path: string;
  value: string;
  theme: "dark" | "light";
  fontSize: number;
  projectId?: string;
  service?: AppService;
  syncVersion?: number;
  gutterMarkers?: GutterLineMarker[];
  xrayHighlight?: XRayLineHighlight | null;
  revealTarget?: RevealTarget | null;
  isFocusedPane?: boolean;
  focusNonce?: number;
  onChange: (value: string) => void;
  onSelectionChange?: (selection: CodeSelectionChange | null) => void;
  onCursorChange?: (cursor: CodeCursorChange) => void;
  onDiagnosticsChange?: (diagnostics: EditorDiagnostic[]) => void;
  onFocus?: () => void;
  onMount?: OnMount;
  vimMode?: boolean;
  relativeLineNumbers?: boolean;
}) {
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const decorationsRef =
    useRef<MonacoEditor.IEditorDecorationsCollection | null>(null);
  const xrayDecorationsRef =
    useRef<MonacoEditor.IEditorDecorationsCollection | null>(null);
  const selectionCbRef = useRef(onSelectionChange);
  const cursorCbRef = useRef(onCursorChange);
  const diagnosticsCbRef = useRef(onDiagnosticsChange);
  const focusCbRef = useRef(onFocus);
  const disposablesRef = useRef<monacoApi.IDisposable[]>([]);
  const cleanupVersionRef = useRef(0);
  const focusedPaneRef = useRef(isFocusedPane);
  const vimModeRef = useRef(vimMode);
  const vimHudRef = useRef<HTMLDivElement | null>(null);
  const vimAdapterRef = useRef<VimAdapterInstance | null>(null);
  selectionCbRef.current = onSelectionChange;
  cursorCbRef.current = onCursorChange;
  diagnosticsCbRef.current = onDiagnosticsChange;
  focusCbRef.current = onFocus;
  focusedPaneRef.current = isFocusedPane;
  vimModeRef.current = vimMode;

  useEffect(() => {
    cleanupVersionRef.current += 1;
    return () => {
      const cleanupVersion = ++cleanupVersionRef.current;
      queueMicrotask(() => {
        if (cleanupVersionRef.current !== cleanupVersion) return;
        for (const disposable of disposablesRef.current) disposable.dispose();
        disposablesRef.current = [];
      });
    };
  }, []);

  function attachVim() {
    const editor = editorRef.current;
    const hud = vimHudRef.current;
    if (!editor || !hud || !vimModeRef.current || vimAdapterRef.current) return;
    vimAdapterRef.current = initVimMode(editor, hud);
  }

  function detachVim() {
    vimAdapterRef.current?.dispose();
    vimAdapterRef.current = null;
  }

  useEffect(() => {
    if (vimMode) attachVim();
    else detachVim();
  }, [vimMode]);

  useEffect(() => () => detachVim(), []);

  function emitDiagnosticsForCurrentModel() {
    if (!focusedPaneRef.current) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !diagnosticsCbRef.current) return;
    const model = editor.getModel();
    if (!model) {
      diagnosticsCbRef.current([]);
      return;
    }
    const markers = monaco.editor.getModelMarkers({ resource: model.uri });
    const mapped: EditorDiagnostic[] = markers
      .slice(0, 40)
      .map((marker: MonacoEditor.IMarker) => ({
        severity:
          marker.severity >= monaco.MarkerSeverity.Error
            ? "error"
            : marker.severity >= monaco.MarkerSeverity.Warning
              ? "warning"
              : "info",
        message: marker.message,
        line: marker.startLineNumber,
        column: marker.startColumn,
        source: marker.source,
      }));
    diagnosticsCbRef.current(mapped);
  }

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    if (!decorationsRef.current) {
      decorationsRef.current = editor.createDecorationsCollection();
    }
    const items = (gutterMarkers ?? []).map((marker) => ({
      range: new monaco.Range(marker.startLine, 1, marker.endLine, 1),
      options: {
        isWholeLine: true,
        linesDecorationsClassName: `laplace-gutter-${marker.kind}`,
      },
    }));
    decorationsRef.current.set(items);
  }, [gutterMarkers, path]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    if (!xrayDecorationsRef.current) {
      xrayDecorationsRef.current = editor.createDecorationsCollection();
    }
    const model = editor.getModel();
    if (!xrayHighlight || !model) {
      xrayDecorationsRef.current.set([]);
      return;
    }
    const maxLine = Math.max(1, model.getLineCount());
    const start = Math.max(1, Math.min(xrayHighlight.startLine, maxLine));
    const end = Math.max(start, Math.min(xrayHighlight.endLine, maxLine));
    const cls = xrayHighlight.tone === "hover" ? "hover" : "active";
    xrayDecorationsRef.current.set([
      {
        range: new monaco.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: `laplace-xray-line-${cls}`,
          linesDecorationsClassName: `laplace-xray-rail-${cls}`,
        },
      },
    ]);
  }, [
    xrayHighlight?.startLine,
    xrayHighlight?.endLine,
    xrayHighlight?.tone,
    path,
  ]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco || !service || !projectId) return;
    const prevVersion = hydratedVersions.get(projectId);
    if (prevVersion === syncVersion) return;
    const timer = window.setTimeout(() => {
      hydratedVersions.set(projectId, syncVersion);
      void hydrateWorkspaceTypeScript(service, monaco, projectId);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [projectId, service, syncVersion]);

  useEffect(() => {
    emitDiagnosticsForCurrentModel();
  }, [path, isFocusedPane]);

  useEffect(() => {
    if (!focusNonce || !isFocusedPane) return;
    const focusEditor = () => {
      if (!focusedPaneRef.current) return;
      editorRef.current?.focus();
    };
    focusEditor();
    const rafId = window.requestAnimationFrame(focusEditor);
    return () => window.cancelAnimationFrame(rafId);
  }, [focusNonce, isFocusedPane]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !revealTarget || !isFocusedPane) return;
    const position = {
      lineNumber: Math.max(1, revealTarget.line),
      column: Math.max(1, revealTarget.column ?? 1),
    };
    editor.setPosition(position);
    editor.revealLineInCenter(position.lineNumber);
    editor.focus();
  }, [revealTarget?.nonce, revealTarget?.line, revealTarget?.column]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    registerLaplaceMonacoThemes(monaco);
    monaco.editor.setTheme(monacoThemeFor(theme));
  }, [theme]);

  return (
    <>
      <Editor
        path={projectModelUri(projectId, path)}
        language={languageFor(path)}
        value={value}
        keepCurrentModel
        theme={monacoThemeFor(theme)}
        beforeMount={registerLaplaceMonacoThemes}
        onChange={(next) => {
          if (!focusedPaneRef.current && !editorRef.current?.hasTextFocus()) {
            return;
          }
          onChange(next ?? "");
        }}
        onMount={(editor, monaco) => {
          editorRef.current = editor;
          monacoRef.current = monaco;
          registerLaplaceMonacoThemes(monaco);
          monaco.editor.setTheme(monacoThemeFor(theme));
          attachVim();
          if (!decorationsRef.current) {
            decorationsRef.current = editor.createDecorationsCollection();
          }
          if (!xrayDecorationsRef.current) {
            xrayDecorationsRef.current = editor.createDecorationsCollection();
          }
          if (xrayHighlight) {
            const model = editor.getModel();
            const maxLine = Math.max(1, model?.getLineCount() ?? 1);
            const start = Math.max(
              1,
              Math.min(xrayHighlight.startLine, maxLine),
            );
            const end = Math.max(
              start,
              Math.min(xrayHighlight.endLine, maxLine),
            );
            const cls = xrayHighlight.tone === "hover" ? "hover" : "active";
            xrayDecorationsRef.current.set([
              {
                range: new monaco.Range(start, 1, end, 1),
                options: {
                  isWholeLine: true,
                  className: `laplace-xray-line-${cls}`,
                  linesDecorationsClassName: `laplace-xray-rail-${cls}`,
                },
              },
            ]);
          }
          if (service && projectId) {
            const prevVersion = hydratedVersions.get(projectId);
            if (prevVersion !== syncVersion) {
              hydratedVersions.set(projectId, syncVersion);
              void hydrateWorkspaceTypeScript(service, monaco, projectId);
            }
          }
          if (gutterMarkers?.length) {
            decorationsRef.current.set(
              gutterMarkers.map((marker) => ({
                range: new monaco.Range(marker.startLine, 1, marker.endLine, 1),
                options: {
                  isWholeLine: true,
                  linesDecorationsClassName: `laplace-gutter-${marker.kind}`,
                },
              })),
            );
          }
          disposablesRef.current.push(
            editor.onDidFocusEditorText(() => {
              focusedPaneRef.current = true;
              focusCbRef.current?.();
            }),
          );
          disposablesRef.current.push(
            editor.onDidChangeCursorPosition((event) => {
              if (!focusedPaneRef.current && !editor.hasTextFocus()) return;
              const model = editor.getModel();
              const word =
                model?.getWordAtPosition(event.position)?.word ?? null;
              cursorCbRef.current?.({
                line: event.position.lineNumber,
                column: event.position.column,
                word,
              });
            }),
          );
          disposablesRef.current.push(
            editor.onDidChangeCursorSelection((event) => {
              if (!focusedPaneRef.current && !editor.hasTextFocus()) return;
              const sel = event.selection;
              if (sel.isEmpty()) {
                selectionCbRef.current?.(null);
                return;
              }
              const model = editor.getModel();
              const text = model ? model.getValueInRange(sel) : "";
              selectionCbRef.current?.({
                startLine: sel.startLineNumber,
                endLine: sel.endLineNumber,
                text,
              });
            }),
          );
          disposablesRef.current.push(
            monaco.editor.onDidChangeMarkers((uris: readonly Uri[]) => {
              const model = editor.getModel();
              if (!model) return;
              if (
                uris.some((u: Uri) => u.toString() === model.uri.toString())
              ) {
                emitDiagnosticsForCurrentModel();
              }
            }),
          );
          emitDiagnosticsForCurrentModel();
          if (revealTarget) {
            const position = {
              lineNumber: Math.max(1, revealTarget.line),
              column: Math.max(1, revealTarget.column ?? 1),
            };
            editor.setPosition(position);
            editor.revealLineInCenter(position.lineNumber);
          }
          if (focusedPaneRef.current && focusNonce) {
            window.requestAnimationFrame(() => editor.focus());
          }
          onMount?.(editor, monaco);
        }}
        options={{
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize,
          fontFamily: '"JetBrains Mono", monospace',
          scrollBeyondLastLine: false,
          tabSize: 2,
          wordWrap: "off",
          renderWhitespace: "selection",
          largeFileOptimizations: true,
          stopRenderingLineAfter: 10000,
          lineNumbers: relativeLineNumbers ? "relative" : "on",
        }}
      />
      {vimMode && (
        <div
          ref={vimHudRef}
          className="code-editor-vim-hud"
          role="status"
          aria-label="Vim mode"
        />
      )}
    </>
  );
}

export const MemoCodeEditor = memo(
  CodeEditor,
  (previous, next) =>
    previous.path === next.path &&
    previous.value === next.value &&
    previous.theme === next.theme &&
    previous.fontSize === next.fontSize &&
    previous.projectId === next.projectId &&
    previous.service === next.service &&
    previous.syncVersion === next.syncVersion &&
    previous.gutterMarkers === next.gutterMarkers &&
    previous.xrayHighlight?.startLine === next.xrayHighlight?.startLine &&
    previous.xrayHighlight?.endLine === next.xrayHighlight?.endLine &&
    previous.xrayHighlight?.tone === next.xrayHighlight?.tone &&
    previous.revealTarget === next.revealTarget &&
    previous.isFocusedPane === next.isFocusedPane &&
    previous.focusNonce === next.focusNonce &&
    previous.vimMode === next.vimMode &&
    previous.relativeLineNumbers === next.relativeLineNumbers,
);

const LANGUAGE_BY_FILENAME: Record<string, string> = {
  Dockerfile: "dockerfile",
  Makefile: "makefile",
  makefile: "makefile",
  GNUmakefile: "makefile",
  Gemfile: "ruby",
  Rakefile: "ruby",
  ".editorconfig": "ini",
  ".gitattributes": "ini",
  ".gitconfig": "ini",
  ".env": "ini",
};

function languageFor(path: string) {
  const name = path.split("/").at(-1) ?? path;
  if (name.startsWith("Dockerfile.")) return "dockerfile";
  if (name.startsWith(".env.")) return "ini";
  if (LANGUAGE_BY_FILENAME[name]) return LANGUAGE_BY_FILENAME[name];
  const extension = name.split(".").at(-1)?.toLowerCase();
  const languages: Record<string, string> = {
    mjs: "javascript",
    cjs: "javascript",
    mts: "typescript",
    cts: "typescript",
    dockerfile: "dockerfile",
    mk: "makefile",
    proto: "proto",
    bat: "bat",
    cmd: "bat",
    ex: "elixir",
    exs: "elixir",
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
    go: "go",
    java: "java",
    c: "c",
    h: "c",
    cpp: "cpp",
    cc: "cpp",
    cxx: "cpp",
    hpp: "cpp",
    hh: "cpp",
    hxx: "cpp",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    swift: "swift",
    kt: "kotlin",
    kts: "kotlin",
    scss: "scss",
    less: "less",
    graphql: "graphql",
    gql: "graphql",
    sql: "sql",
    lua: "lua",
    ps1: "powershell",
    tf: "hcl",
    tfvars: "hcl",
    hcl: "hcl",
  };
  return extension ? (languages[extension] ?? "plaintext") : "plaintext";
}
