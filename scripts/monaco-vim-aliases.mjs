import { fileURLToPath } from "node:url";

const nodeModule = (relativePath) =>
  fileURLToPath(new URL(`../node_modules/${relativePath}`, import.meta.url));

// monaco-vim's browser export is a UMD bundle that calls require(), which fails
// under Vite. Use its ESM build so it shares the app's monaco-editor.
// monaco-vim 0.4.4 imports deep ESM paths that monaco-editor 0.57's "exports"
// map no longer exposes, so those point at the real files.
export const monacoVimAliases = {
  "monaco-vim": nodeModule("monaco-vim/dist/index.mjs"),
  "monaco-editor/esm/vs/editor/editor.api": nodeModule(
    "monaco-editor/esm/vs/editor/editor.api.js",
  ),
  "monaco-editor/esm/vs/editor/common/commands/shiftCommand": nodeModule(
    "monaco-editor/esm/vs/editor/common/commands/shiftCommand.js",
  ),
};
