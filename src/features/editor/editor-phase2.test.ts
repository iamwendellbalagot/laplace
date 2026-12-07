import { describe, expect, it, vi } from "vitest";
import type * as Monaco from "monaco-editor";
import type { AppService } from "../../services/app-service";
import { parseUnifiedDiffHunksForFile } from "./git-gutter";
import {
  hydrateWorkspaceTypeScript,
  isTypeScriptFamilyLanguage,
  parseTsCompilerOptions,
  resetHydratedTsCache,
  stripJsonComments,
} from "./ts-project-hydration";
import {
  disposeMonacoModel,
  normalizeProjectRelativePath,
  registerMonacoLifecycleHandlers,
} from "./monaco-lifecycle";
import { extractProposedCodeBlock, spliceLines } from "./InlineCommandBar";
import {
  LAPLACE_MONACO_DARK,
  LAPLACE_MONACO_LIGHT,
  monacoThemeFor,
  registerLaplaceMonacoThemes,
} from "./monaco-theme";

describe("git-gutter parser", () => {
  it("parses added, modified, and deleted hunks for target file", () => {
    const diff = [
      "diff --git a/src/other.ts b/src/other.ts",
      "@@ -1,2 +1,2 @@",
      "-a",
      "+b",
      "diff --git a/src/app.ts b/src/app.ts",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -3,0 +4,2 @@",
      "+added1",
      "+added2",
      "@@ -10,2 +12,2 @@",
      "-old",
      "+new",
      "@@ -20,3 +22,0 @@",
    ].join("\n");

    expect(parseUnifiedDiffHunksForFile(diff, "src/app.ts")).toEqual([
      { startLine: 4, endLine: 5, kind: "added" },
      { startLine: 12, endLine: 13, kind: "modified" },
      { startLine: 22, endLine: 22, kind: "deleted" },
    ]);
  });
});

describe("ts-project-hydration helpers", () => {
  it("strips JSONC comments and trailing commas cleanly", () => {
    const raw = `{
      // line comment
      "compilerOptions": {
        "strict": true, /* block comment */
        "jsx": "react-jsx",
      }
    }`;
    const cleaned = stripJsonComments(raw);
    expect(JSON.parse(cleaned)).toEqual({
      compilerOptions: { strict: true, jsx: "react-jsx" },
    });
    const opts = parseTsCompilerOptions(raw);
    expect(opts.strict).toBe(true);
  });
});

describe("InlineCommandBar code extraction & splicing", () => {
  it("extracts fenced code blocks and splices line ranges cleanly", () => {
    const reply = "Here is the update:\n```ts\nconst x = 42;\nreturn x;\n```\n";
    expect(extractProposedCodeBlock(reply)).toBe("const x = 42;\nreturn x;");

    const original = "line1\nline2\nline3\nline4";
    expect(spliceLines(original, 2, 3, "const x = 42;\nreturn x;")).toBe(
      "line1\nconst x = 42;\nreturn x;\nline4",
    );
  });
});

describe("monaco terminal themes", () => {
  it("registers dark and light terminal themes idempotently", () => {
    const defined: Record<
      string,
      { base: string; colors: Record<string, string> }
    > = {};
    const fakeMonaco = {
      editor: {
        defineTheme: (
          name: string,
          data: { base: string; colors: Record<string, string> },
        ) => {
          defined[name] = data;
        },
      },
    };
    registerLaplaceMonacoThemes(fakeMonaco);
    registerLaplaceMonacoThemes(fakeMonaco);
    expect(monacoThemeFor("dark")).toBe(LAPLACE_MONACO_DARK);
    expect(monacoThemeFor("light")).toBe(LAPLACE_MONACO_LIGHT);
    expect(defined[LAPLACE_MONACO_DARK]?.base).toBe("vs-dark");
    expect(defined[LAPLACE_MONACO_DARK]?.colors["editor.background"]).toBe(
      "#0b0e12",
    );
    expect(defined[LAPLACE_MONACO_LIGHT]?.base).toBe("vs");
    expect(defined[LAPLACE_MONACO_LIGHT]?.colors["editor.background"]).toBe(
      "#f6f8fa",
    );
  });
});

describe("monaco RAM lifecycle & TS hydration guards", () => {
  it("normalizes redundant projectId prefixes so model URIs never double", () => {
    expect(
      normalizeProjectRelativePath(
        "/Users/dev/laplace",
        "/Users/dev/laplace/src/App.tsx",
      ),
    ).toBe("src/App.tsx");
    expect(
      normalizeProjectRelativePath("/Users/dev/laplace", "src/App.tsx"),
    ).toBe("src/App.tsx");
    expect(normalizeProjectRelativePath(undefined, "/src/App.tsx")).toBe(
      "src/App.tsx",
    );
  });

  it("forwards per-tab model disposal through monaco-lifecycle", () => {
    const disposeModel = vi.fn();
    registerMonacoLifecycleHandlers({
      disposeProjectModels: vi.fn(),
      disposeModel,
      clearExtraLibs: vi.fn(),
    });
    disposeMonacoModel("/Users/dev/laplace", "src/App.tsx");
    expect(disposeModel).toHaveBeenCalledWith(
      "/Users/dev/laplace",
      "src/App.tsx",
    );
  });

  it("gates TS worker hydration to JS/TS languages", () => {
    expect(isTypeScriptFamilyLanguage("typescript")).toBe(true);
    expect(isTypeScriptFamilyLanguage("javascript")).toBe(true);
    expect(isTypeScriptFamilyLanguage("rust")).toBe(false);
    expect(isTypeScriptFamilyLanguage("markdown")).toBe(false);
  });

  it("disables eagerModelSync and skips setExtraLibs when TS contents are unchanged", async () => {
    resetHydratedTsCache();
    const setExtraLibs = vi.fn();
    const setEagerModelSync = vi.fn();
    const jsSetEagerModelSync = vi.fn();
    const setCompilerOptions = vi.fn();
    const jsSetCompilerOptions = vi.fn();

    const fakeMonaco = {
      Uri: {
        file: (p: string) => ({ toString: () => `file://${p}` }),
      },
      typescript: {
        ScriptTarget: { ESNext: 99, ES2020: 7 },
        ModuleKind: { ESNext: 99, CommonJS: 1 },
        ModuleResolutionKind: { NodeJs: 2 },
        JsxEmit: { ReactJSX: 4, React: 2, Preserve: 1 },
        typescriptDefaults: {
          setCompilerOptions,
          setEagerModelSync,
          setExtraLibs,
        },
        javascriptDefaults: {
          setCompilerOptions: jsSetCompilerOptions,
          setEagerModelSync: jsSetEagerModelSync,
        },
      },
    } as unknown as typeof Monaco;

    const files: Record<string, string> = {
      "tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "src/main.ts": "export const x = 1;",
      "src/types.d.ts": "export type Id = string;",
    };
    const fakeService = {
      listProjectFiles: vi.fn(async () => Object.keys(files)),
      readProjectFile: vi.fn(async (_projectId: string, relPath: string) => ({
        kind: "text" as const,
        sizeBytes: files[relPath].length,
        content: files[relPath],
      })),
    } as unknown as AppService;

    const first = await hydrateWorkspaceTypeScript(
      fakeService,
      fakeMonaco,
      "/repo",
    );
    expect(first).toBe(true);
    expect(setEagerModelSync).toHaveBeenCalledWith(false);
    expect(jsSetEagerModelSync).toHaveBeenCalledWith(false);
    expect(setExtraLibs).toHaveBeenCalledTimes(1);
    expect(setExtraLibs.mock.calls[0][0][0].filePath).toBe(
      "file:///repo/src/types.d.ts",
    );

    const second = await hydrateWorkspaceTypeScript(
      fakeService,
      fakeMonaco,
      "/repo",
    );
    expect(second).toBe(false);
    expect(setExtraLibs).toHaveBeenCalledTimes(1);

    resetHydratedTsCache();
    const third = await hydrateWorkspaceTypeScript(
      fakeService,
      fakeMonaco,
      "/repo",
    );
    expect(third).toBe(true);
    expect(setExtraLibs).toHaveBeenCalledTimes(2);
  });
});
