import { describe, expect, it } from "vitest";
import type { RookModel, RookProvider } from "../../services/contracts";
import { buildModelCatalogView } from "./rook-model-catalog";

const providers: RookProvider[] = [
  {
    id: "openai",
    name: "OpenAI",
    configured: false,
    source: "provider",
    authMethods: [{ type: "api_key", name: "API key" }],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    configured: true,
    source: "provider",
    authMethods: [],
  },
  {
    id: "local_ws",
    name: "Local Mesh",
    configured: true,
    source: "workspace",
    endpoint: "http://127.0.0.1:8080/v1",
    authMethods: [],
  },
];

const models: RookModel[] = [
  { provider: "openai", id: "gpt-5", name: "GPT-5" },
  { provider: "anthropic", id: "claude-sonnet", name: "Claude Sonnet" },
  {
    provider: "anthropic",
    id: "claude-beta",
    name: "Claude Beta",
    configured: false,
  },
  {
    provider: "local_ws",
    id: "qwen-coder",
    name: "Qwen Coder",
    source: "workspace",
  },
];

describe("buildModelCatalogView", () => {
  it("sorts configured divisions before unconfigured and counts readiness", () => {
    const view = buildModelCatalogView(providers, models, {
      search: "",
      providerFilter: "all",
      availabilityFilter: "all",
    });

    expect(view.divisions.map((d) => d.id)).toEqual([
      "anthropic",
      "local_ws",
      "openai",
    ]);
    expect(view.totalModelsCount).toBe(4);
    expect(view.readyModelsCount).toBe(2);
    expect(view.localModelsCount).toBe(1);
    expect(view.filteredModelsCount).toBe(4);
    expect(view.configuredProvidersCount).toBe(2);
  });

  it("filters by ready availability, local scope, provider, and search", () => {
    const readyOnly = buildModelCatalogView(providers, models, {
      search: "",
      providerFilter: "all",
      availabilityFilter: "ready",
    });
    expect(readyOnly.filteredModelsCount).toBe(2);
    expect(readyOnly.groups.map((g) => g.provider)).toEqual([
      "anthropic",
      "local_ws",
    ]);

    const localOnly = buildModelCatalogView(providers, models, {
      search: "qwen",
      providerFilter: "all",
      availabilityFilter: "local",
    });
    expect(localOnly.filteredModelsCount).toBe(1);
    expect(localOnly.groups[0]?.models[0]?.id).toBe("qwen-coder");

    const providerOnly = buildModelCatalogView(providers, models, {
      search: "",
      providerFilter: "openai",
      availabilityFilter: "all",
    });
    expect(providerOnly.filteredModelsCount).toBe(1);
    expect(providerOnly.groups[0]?.provider).toBe("openai");
  });
});
