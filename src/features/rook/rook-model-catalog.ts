import type { RookModel, RookProvider } from "../../services/contracts";

export type ModelAvailabilityFilter = "all" | "ready" | "local";

export interface ModelCatalogGroup {
  provider: string;
  name: string;
  configured: boolean;
  source: "provider" | "workspace";
  endpoint?: string;
  models: RookModel[];
}

export interface ProviderDivisionSummary {
  id: string;
  name: string;
  configured: boolean;
  totalCount: number;
  readyCount: number;
}

export interface ModelCatalogView {
  groups: ModelCatalogGroup[];
  divisions: ProviderDivisionSummary[];
  totalModelsCount: number;
  readyModelsCount: number;
  localModelsCount: number;
  filteredModelsCount: number;
  configuredProvidersCount: number;
  totalProvidersCount: number;
}

export function isModelReady(
  model: RookModel,
  provider?: RookProvider,
): boolean {
  return model.configured !== false && Boolean(provider?.configured);
}

export function buildModelCatalogView(
  providers: RookProvider[],
  models: RookModel[],
  options: {
    search: string;
    providerFilter: string;
    availabilityFilter: ModelAvailabilityFilter;
  },
): ModelCatalogView {
  const needle = options.search.trim().toLowerCase();
  const providerById = new Map(providers.map((p) => [p.id, p]));

  const sortedProviders = [...providers].sort((left, right) => {
    if (left.configured !== right.configured) {
      return left.configured ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });

  const readyModelsCount = models.filter((model) =>
    isModelReady(model, providerById.get(model.provider)),
  ).length;
  const localModelsCount = models.filter(
    (model) => model.source === "workspace",
  ).length;

  const divisions: ProviderDivisionSummary[] = [];
  const groups: ModelCatalogGroup[] = [];

  for (const provider of sortedProviders) {
    const providerModels = models.filter((m) => m.provider === provider.id);
    if (providerModels.length === 0) continue;

    const providerReadyCount = providerModels.filter((m) =>
      isModelReady(m, provider),
    ).length;

    divisions.push({
      id: provider.id,
      name: provider.name,
      configured: provider.configured,
      totalCount: providerModels.length,
      readyCount: providerReadyCount,
    });

    if (
      options.providerFilter !== "all" &&
      options.providerFilter !== provider.id
    ) {
      continue;
    }

    const filteredModels = providerModels.filter((model) => {
      if (
        options.availabilityFilter === "ready" &&
        !isModelReady(model, provider)
      ) {
        return false;
      }
      if (
        options.availabilityFilter === "local" &&
        model.source !== "workspace"
      ) {
        return false;
      }
      if (!needle) return true;
      return `${model.name} ${model.provider} ${provider.name} ${model.id}`
        .toLowerCase()
        .includes(needle);
    });

    if (filteredModels.length > 0) {
      groups.push({
        provider: provider.id,
        name: provider.name,
        configured: provider.configured,
        source: provider.source,
        endpoint: provider.endpoint,
        models: filteredModels,
      });
    }
  }

  return {
    groups,
    divisions,
    totalModelsCount: models.length,
    readyModelsCount,
    localModelsCount,
    filteredModelsCount: groups.reduce((acc, g) => acc + g.models.length, 0),
    configuredProvidersCount: providers.filter((p) => p.configured).length,
    totalProvidersCount: providers.length,
  };
}
