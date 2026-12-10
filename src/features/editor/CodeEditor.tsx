import { memo, useEffect, useRef } from "react";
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
import { monacoThemeName, registerLaplaceMonacoThemes } from "./monaco-theme";
import {
  normalizeProjectRelativePath,
  registerMonacoLifecycleHandlers,
} from "./monaco-lifecycle";
import {
  hydrateWorkspaceTypeScript,
  isTypeScriptFamilyLanguage,
  resetHydratedTsCache,
} from "./ts-project-hydration";

export type CodeEditorOnMount = (
  editor: MonacoEditor.IStandaloneCodeEditor,
  monaco: typeof monacoApi,
) => void;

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

const MAX_VIEW_STATES = 32;
const hydratedVersions = new Map<string, number>();
const editorViewStates = new Map<
  string,
  MonacoEditor.ICodeEditorViewState | null
>();

function saveViewStateBounded(
  uriString: string,
  viewState: MonacoEditor.ICodeEditorViewState | null,
): void {
  editorViewStates.delete(uriString);
  editorViewStates.set(uriString, viewState);
  while (editorViewStates.size > MAX_VIEW_STATES) {
    const oldestKey = editorViewStates.keys().next().value;
    if (oldestKey === undefined) break;
    editorViewStates.delete(oldestKey);
  }
}

export function projectModelUri(
  projectId: string | undefined,
  path: string,
): string {
  const normalizedRel = normalizeProjectRelativePath(projectId, path);
  if (!projectId) return Uri.file(normalizedRel).toString();
  const normalizedRoot = projectId.replaceAll("\\", "/").replace(/\/+$/, "");
  return Uri.file(
    normalizedRel ? `${normalizedRoot}/${normalizedRel}` : normalizedRoot,
  ).toString();
}

function disposeMonacoModel(projectId: string | undefined, path: string): void {
  const uriString = projectModelUri(projectId, path);
  editorViewStates.delete(uriString);
  const model = monacoApi.editor.getModel(Uri.parse(uriString));
  if (model && !model.isDisposed()) {
    model.dispose();
  }
}

function disposeProjectMonacoModels(projectId: string): void {
  hydratedVersions.delete(projectId);
  const normalizedRoot = projectId.replaceAll("\\", "/").replace(/\/+$/, "");
  const prefix = `${Uri.file(normalizedRoot).toString()}/`;
  for (const key of Array.from(editorViewStates.keys())) {
    if (key.startsWith(prefix)) {
      editorViewStates.delete(key);
    }
  }
  for (const model of monacoApi.editor.getModels()) {
    if (model.uri.toString().startsWith(prefix)) {
      model.dispose();
    }
  }
}

function clearMonacoExtraLibs(): void {
  hydratedVersions.clear();
  resetHydratedTsCache();
  monacoApi.typescript?.typescriptDefaults?.setExtraLibs([]);
  monacoApi.typescript?.javascriptDefaults?.setExtraLibs([]);
}

registerMonacoLifecycleHandlers({
  disposeProjectModels: disposeProjectMonacoModels,
  disposeModel: disposeMonacoModel,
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
  themeId,
  fontSize,
  fontFamily,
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
  themeId: string;
  fontSize: number;
  fontFamily: string;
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
  onMount?: CodeEditorOnMount;
  vimMode?: boolean;
  relativeLineNumbers?: boolean;
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoApi | null>(null);
  const decorationsRef =
    useRef<MonacoEditor.IEditorDecorationsCollection | null>(null);
  const xrayDecorationsRef =
    useRef<MonacoEditor.IEditorDecorationsCollection | null>(null);
  const changeCbRef = useRef(onChange);
  const selectionCbRef = useRef(onSelectionChange);
  const cursorCbRef = useRef(onCursorChange);
  const diagnosticsCbRef = useRef(onDiagnosticsChange);
  const focusCbRef = useRef(onFocus);
  const onMountRef = useRef(onMount);
  const valueRef = useRef(value);
  const themeRef = useRef(themeId);
  const fontSizeRef = useRef(fontSize);
  const fontFamilyRef = useRef(fontFamily);
  const relativeLineNumbersRef = useRef(relativeLineNumbers);
  const revealTargetRef = useRef(revealTarget);
  const focusNonceRef = useRef(focusNonce);
  const gutterMarkersRef = useRef(gutterMarkers);
  const xrayHighlightRef = useRef(xrayHighlight);
  const isApplyingExternalValueRef = useRef(false);
  const disposablesRef = useRef<monacoApi.IDisposable[]>([]);
  const focusedPaneRef = useRef(isFocusedPane);
  const vimModeRef = useRef(vimMode);
  const vimHudRef = useRef<HTMLDivElement | null>(null);
  const vimAdapterRef = useRef<VimAdapterInstance | null>(null);

  changeCbRef.current = onChange;
  selectionCbRef.current = onSelectionChange;
  cursorCbRef.current = onCursorChange;
  diagnosticsCbRef.current = onDiagnosticsChange;
  focusCbRef.current = onFocus;
  onMountRef.current = onMount;
  valueRef.current = value;
  themeRef.current = themeId;
  fontSizeRef.current = fontSize;
  fontFamilyRef.current = fontFamily;
  relativeLineNumbersRef.current = relativeLineNumbers;
  revealTargetRef.current = revealTarget;
  focusNonceRef.current = focusNonce;
  gutterMarkersRef.current = gutterMarkers;
  xrayHighlightRef.current = xrayHighlight;
  focusedPaneRef.current = isFocusedPane;
  vimModeRef.current = vimMode;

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

  function getOrCreateModel(
    uriString: string,
    initialValue: string,
    language: string,
  ): MonacoEditor.ITextModel {
    const uri = Uri.parse(uriString);
    const existing = monacoApi.editor.getModel(uri);
    if (existing && !existing.isDisposed()) {
      if (existing.getLanguageId() !== language) {
        monacoApi.editor.setModelLanguage(existing, language);
      }
      return existing;
    }
    return monacoApi.editor.createModel(initialValue, language, uri);
  }

  function syncModelValue(model: MonacoEditor.ITextModel, nextValue: string) {
    if (model.getValue() === nextValue) return;
    const editor = editorRef.current;
    isApplyingExternalValueRef.current = true;
    try {
      if (editor && editor.getModel() === model) {
        editor.executeEdits("", [
          {
            range: model.getFullModelRange(),
            text: nextValue,
            forceMoveMarkers: true,
          },
        ]);
        editor.pushUndoStop();
      } else {
        model.setValue(nextValue);
      }
    } finally {
      isApplyingExternalValueRef.current = false;
    }
  }

  function applyGutterDecorations(
    markers: GutterLineMarker[] | undefined,
  ): void {
    const editor = editorRef.current;
    if (!editor) return;
    if (!decorationsRef.current) {
      decorationsRef.current = editor.createDecorationsCollection();
    }
    const items = (markers ?? []).map((marker) => ({
      range: new monacoApi.Range(marker.startLine, 1, marker.endLine, 1),
      options: {
        isWholeLine: true,
        linesDecorationsClassName: `laplace-gutter-${marker.kind}`,
      },
    }));
    decorationsRef.current.set(items);
  }

  function applyXRayDecorations(
    highlight: XRayLineHighlight | null | undefined,
  ): void {
    const editor = editorRef.current;
    if (!editor) return;
    if (!xrayDecorationsRef.current) {
      xrayDecorationsRef.current = editor.createDecorationsCollection();
    }
    const model = editor.getModel();
    if (!highlight || !model) {
      xrayDecorationsRef.current.set([]);
      return;
    }
    const maxLine = Math.max(1, model.getLineCount());
    const start = Math.max(1, Math.min(highlight.startLine, maxLine));
    const end = Math.max(start, Math.min(highlight.endLine, maxLine));
    const cls = highlight.tone === "hover" ? "hover" : "active";
    xrayDecorationsRef.current.set([
      {
        range: new monacoApi.Range(start, 1, end, 1),
        options: {
          isWholeLine: true,
          className: `laplace-xray-line-${cls}`,
          linesDecorationsClassName: `laplace-xray-rail-${cls}`,
        },
      },
    ]);
  }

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
    const container = containerRef.current;
    if (!container) return;

    registerLaplaceMonacoThemes(monacoApi);
    monacoApi.editor.setTheme(monacoThemeName(themeRef.current));

    const initialUri = projectModelUri(projectId, path);
    const initialModel = getOrCreateModel(
      initialUri,
      valueRef.current,
      languageFor(path),
    );
    syncModelValue(initialModel, valueRef.current);

    const editor = monacoApi.editor.create(container, {
      model: initialModel,
      automaticLayout: true,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      "semanticHighlighting.enabled": false,
      maxTokenizationLineLength: 4000,
      fontSize: fontSizeRef.current,
      fontFamily: fontFamilyRef.current,
      scrollBeyondLastLine: false,
      tabSize: 2,
      wordWrap: "off",
      renderWhitespace: "selection",
      largeFileOptimizations: true,
      stopRenderingLineAfter: 10000,
      lineNumbers: relativeLineNumbersRef.current ? "relative" : "on",
    });

    editorRef.current = editor;
    monacoRef.current = monacoApi;

    const savedState = editorViewStates.get(initialUri);
    if (savedState) {
      editor.restoreViewState(savedState);
    }

    decorationsRef.current = editor.createDecorationsCollection();
    xrayDecorationsRef.current = editor.createDecorationsCollection();
    applyGutterDecorations(gutterMarkersRef.current);
    applyXRayDecorations(xrayHighlightRef.current);
    attachVim();

    disposablesRef.current.push(
      editor.onDidChangeModelContent(() => {
        if (isApplyingExternalValueRef.current) return;
        if (!focusedPaneRef.current && !editor.hasTextFocus()) return;
        changeCbRef.current(editor.getValue());
      }),
    );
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
        const word = model?.getWordAtPosition(event.position)?.word ?? null;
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
      monacoApi.editor.onDidChangeMarkers((uris: readonly Uri[]) => {
        const model = editor.getModel();
        if (!model) return;
        if (uris.some((u: Uri) => u.toString() === model.uri.toString())) {
          emitDiagnosticsForCurrentModel();
        }
      }),
    );

    emitDiagnosticsForCurrentModel();
    const initialReveal = revealTargetRef.current;
    if (initialReveal) {
      const position = {
        lineNumber: Math.max(1, initialReveal.line),
        column: Math.max(1, initialReveal.column ?? 1),
      };
      editor.setPosition(position);
      editor.revealLineInCenter(position.lineNumber);
    }
    if (focusedPaneRef.current && focusNonceRef.current) {
      window.requestAnimationFrame(() => editor.focus());
    }
    onMountRef.current?.(editor, monacoApi);

    return () => {
      const currentModel = editor.getModel();
      if (currentModel && !currentModel.isDisposed()) {
        saveViewStateBounded(
          currentModel.uri.toString(),
          editor.saveViewState(),
        );
      }
      detachVim();
      for (const disposable of disposablesRef.current) {
        disposable.dispose();
      }
      disposablesRef.current = [];
      decorationsRef.current?.clear();
      decorationsRef.current = null;
      xrayDecorationsRef.current?.clear();
      xrayDecorationsRef.current = null;
      editor.dispose();
      editorRef.current = null;
      monacoRef.current = null;
    };
    // Mount once per CodeEditor pane instance; model/options/theme sync via dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const nextUri = projectModelUri(projectId, path);
    const prevModel = editor.getModel();
    if (prevModel && !prevModel.isDisposed()) {
      if (prevModel.uri.toString() === nextUri) {
        const language = languageFor(path);
        if (prevModel.getLanguageId() !== language) {
          monacoApi.editor.setModelLanguage(prevModel, language);
        }
        return;
      }
      saveViewStateBounded(prevModel.uri.toString(), editor.saveViewState());
    }
    const nextModel = getOrCreateModel(
      nextUri,
      valueRef.current,
      languageFor(path),
    );
    syncModelValue(nextModel, valueRef.current);
    editor.setModel(nextModel);
    const savedState = editorViewStates.get(nextUri);
    if (savedState) {
      editor.restoreViewState(savedState);
    }
    emitDiagnosticsForCurrentModel();
  }, [projectId, path]);

  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || model.isDisposed()) return;
    syncModelValue(model, value);
  }, [value]);

  useEffect(() => {
    if (vimMode) attachVim();
    else detachVim();
  }, [vimMode]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontSize,
      fontFamily,
      lineNumbers: relativeLineNumbers ? "relative" : "on",
    });
    const monaco = monacoRef.current;
    if (monaco)
      void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
  }, [fontSize, fontFamily, relativeLineNumbers]);

  useEffect(() => {
    applyGutterDecorations(gutterMarkers);
  }, [gutterMarkers, path, projectId]);

  useEffect(() => {
    applyXRayDecorations(xrayHighlight);
  }, [
    xrayHighlight?.startLine,
    xrayHighlight?.endLine,
    xrayHighlight?.tone,
    path,
    projectId,
  ]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco || !service || !projectId) return;
    if (!isTypeScriptFamilyLanguage(languageFor(path))) return;
    const prevVersion = hydratedVersions.get(projectId);
    if (prevVersion === syncVersion) return;
    const timer = window.setTimeout(() => {
      hydratedVersions.set(projectId, syncVersion);
      void hydrateWorkspaceTypeScript(service, monaco, projectId);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [projectId, service, syncVersion, path]);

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
    monaco.editor.setTheme(monacoThemeName(themeId));
  }, [themeId]);

  return (
    <>
      <section
        ref={containerRef}
        className="code-editor-surface"
        style={{ width: "100%", height: "100%" }}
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
    previous.themeId === next.themeId &&
    previous.fontSize === next.fontSize &&
    previous.fontFamily === next.fontFamily &&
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
