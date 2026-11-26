let disposeModelsHandler: ((projectId: string) => void) | null = null;
let clearExtraLibsHandler: (() => void) | null = null;

export function registerMonacoLifecycleHandlers(handlers: {
  disposeProjectModels: (projectId: string) => void;
  clearExtraLibs: () => void;
}): void {
  disposeModelsHandler = handlers.disposeProjectModels;
  clearExtraLibsHandler = handlers.clearExtraLibs;
}

export function disposeProjectMonacoModels(projectId: string): void {
  disposeModelsHandler?.(projectId);
}

export function clearMonacoExtraLibs(): void {
  clearExtraLibsHandler?.();
}
