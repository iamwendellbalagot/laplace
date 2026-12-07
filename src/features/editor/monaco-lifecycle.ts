let disposeModelsHandler: ((projectId: string) => void) | null = null;
let disposeModelHandler:
  | ((projectId: string | undefined, path: string) => void)
  | null = null;
let clearExtraLibsHandler: (() => void) | null = null;

/**
 * Strip a redundant leading `projectId` prefix when a caller passes
 * `${projectId}/${relPath}` so model URIs never double the project root.
 */
export function normalizeProjectRelativePath(
  projectId: string | undefined,
  path: string,
): string {
  const normalizedPath = path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!projectId) return normalizedPath;
  const normalizedRoot = projectId
    .replaceAll("\\", "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  if (normalizedRoot && normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1);
  }
  return normalizedPath;
}

export function registerMonacoLifecycleHandlers(handlers: {
  disposeProjectModels: (projectId: string) => void;
  disposeModel: (projectId: string | undefined, path: string) => void;
  clearExtraLibs: () => void;
}): void {
  disposeModelsHandler = handlers.disposeProjectModels;
  disposeModelHandler = handlers.disposeModel;
  clearExtraLibsHandler = handlers.clearExtraLibs;
}

export function disposeProjectMonacoModels(projectId: string): void {
  disposeModelsHandler?.(projectId);
}

export function disposeMonacoModel(
  projectId: string | undefined,
  path: string,
): void {
  disposeModelHandler?.(projectId, path);
}

export function clearMonacoExtraLibs(): void {
  clearExtraLibsHandler?.();
}
