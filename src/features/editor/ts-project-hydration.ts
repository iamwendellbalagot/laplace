import type * as Monaco from "monaco-editor";
import type { AppService } from "../../services/app-service";

const MAX_HYDRATED_TS_FILES = 60;
const MAX_HYDRATED_TOTAL_BYTES = 524_288;

let lastHydratedSignature: string | null = null;
let hydrationEpoch = 0;

export function isTypeScriptFamilyLanguage(language: string): boolean {
  return language === "typescript" || language === "javascript";
}

export function resetHydratedTsCache(): void {
  lastHydratedSignature = null;
  hydrationEpoch += 1;
}

function fastHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function stripJsonComments(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (
        i < input.length - 1 &&
        !(input[i] === "*" && input[i + 1] === "/")
      ) {
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

export function parseTsCompilerOptions(
  tsconfigText: string,
  monaco?: typeof Monaco,
): Monaco.typescript.CompilerOptions {
  const ts = monaco?.typescript;
  const targetEnum = ts?.ScriptTarget;
  const moduleEnum = ts?.ModuleKind;
  const resolutionEnum = ts?.ModuleResolutionKind;
  const jsxEnum = ts?.JsxEmit;

  const base: Monaco.typescript.CompilerOptions = {
    allowNonTsExtensions: true,
    allowJs: true,
    esModuleInterop: true,
    skipLibCheck: true,
    target: targetEnum?.ESNext ?? targetEnum?.ES2020 ?? 99,
    module: moduleEnum?.ESNext ?? 99,
    moduleResolution: resolutionEnum?.NodeJs ?? 2,
    jsx: jsxEnum?.ReactJSX ?? 4,
  };

  try {
    const parsed = JSON.parse(stripJsonComments(tsconfigText)) as {
      compilerOptions?: Record<string, unknown>;
    };
    const opts = parsed.compilerOptions;
    if (!opts || typeof opts !== "object") return base;

    if (typeof opts.strict === "boolean") base.strict = opts.strict;
    if (typeof opts.allowJs === "boolean") base.allowJs = opts.allowJs;
    if (typeof opts.noEmit === "boolean") base.noEmit = opts.noEmit;
    if (typeof opts.jsx === "string" && jsxEnum) {
      const jsx = opts.jsx.toLowerCase();
      if (jsx === "react-jsx") base.jsx = jsxEnum.ReactJSX;
      else if (jsx === "react") base.jsx = jsxEnum.React;
      else if (jsx === "preserve") base.jsx = jsxEnum.Preserve;
    }
    if (typeof opts.module === "string" && moduleEnum) {
      const mod = opts.module.toLowerCase();
      if (mod === "commonjs") base.module = moduleEnum.CommonJS;
      else if (mod === "esnext") base.module = moduleEnum.ESNext;
    }
  } catch {
    return base;
  }

  return base;
}

/**
 * Hydrate Monaco's TypeScript/JavaScript language worker with `tsconfig.json`
 * and bounded workspace `.ts`/`.tsx`/`.d.ts` files for cross-file intelligence.
 */
export async function hydrateWorkspaceTypeScript(
  service: AppService,
  monaco: typeof Monaco,
  projectId: string,
): Promise<boolean> {
  const tsDefaults = monaco.typescript?.typescriptDefaults;
  const jsDefaults = monaco.typescript?.javascriptDefaults;
  if (!tsDefaults || !jsDefaults) return false;

  const epoch = ++hydrationEpoch;
  const allFiles = await service.listProjectFiles(projectId);
  if (epoch !== hydrationEpoch) return false;

  const tsconfigPath = allFiles.find((file) => file === "tsconfig.json");
  let tsconfigText = "{}";
  if (tsconfigPath) {
    const read = await service.readProjectFile(projectId, tsconfigPath);
    if (epoch !== hydrationEpoch) return false;
    if (read.kind === "text" && read.content !== null) {
      tsconfigText = read.content;
    }
  }

  const tsCandidates = allFiles
    .filter((file) => /\.(tsx?|d\.ts|mts|cts)$/i.test(file))
    .sort((left, right) => {
      const leftTest = /\.(test|spec)\./i.test(left) ? 1 : 0;
      const rightTest = /\.(test|spec)\./i.test(right) ? 1 : 0;
      if (leftTest !== rightTest) return leftTest - rightTest;
      const leftDts = /\.d\.ts$/i.test(left) ? 0 : 1;
      const rightDts = /\.d\.ts$/i.test(right) ? 0 : 1;
      if (leftDts !== rightDts) return leftDts - rightDts;
      return left.localeCompare(right);
    })
    .slice(0, MAX_HYDRATED_TS_FILES);

  const libs: Array<{ content: string; filePath: string }> = [];
  const sigParts: string[] = [
    projectId,
    `${tsconfigText.length}:${fastHash(tsconfigText)}`,
  ];
  let totalBytes = 0;

  for (const relPath of tsCandidates) {
    if (totalBytes >= MAX_HYDRATED_TOTAL_BYTES) break;
    try {
      const read = await service.readProjectFile(projectId, relPath);
      if (epoch !== hydrationEpoch) return false;
      if (read.kind !== "text" || read.content === null) continue;
      if (totalBytes + read.content.length > MAX_HYDRATED_TOTAL_BYTES) continue;
      totalBytes += read.content.length;
      const fullPath = `${projectId}/${relPath}`.replaceAll("\\", "/");
      const filePath = monaco.Uri.file(fullPath).toString();
      libs.push({
        content: read.content,
        filePath,
      });
      sigParts.push(
        `${filePath}:${read.content.length}:${fastHash(read.content)}`,
      );
    } catch {
      // Skip unreadable file cleanly without aborting workspace hydration.
    }
  }

  if (epoch !== hydrationEpoch) return false;

  const signature = sigParts.join("|");
  if (signature === lastHydratedSignature) {
    return false;
  }

  const options = parseTsCompilerOptions(tsconfigText, monaco);
  tsDefaults.setCompilerOptions(options);
  jsDefaults.setCompilerOptions({
    ...options,
    allowJs: true,
    checkJs: false,
  });
  // Keep eager model sync disabled so inactive tabs and diff buffers are not
  // continuously mirrored and type-checked inside ts.worker.
  tsDefaults.setEagerModelSync(false);
  jsDefaults.setEagerModelSync(false);
  tsDefaults.setExtraLibs(libs);
  lastHydratedSignature = signature;
  return true;
}
