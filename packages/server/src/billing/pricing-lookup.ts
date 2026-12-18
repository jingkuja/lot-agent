import type { ModelConfig, ModelType } from "@lot-agent/core";
import { resolvePricing, type ModelCatalogConfig } from "../models/catalog.js";

/** Synthesize a ModelConfig (for the UsageMeter) for a dynamically-discovered
 * model id that isn't in the static config, using the catalog's pricing table
 * with per-type default fallback. */
export function catalogModelConfig(
  cfg: ModelCatalogConfig,
  id: string,
  type: ModelType
): ModelConfig {
  const p = resolvePricing(cfg, id, type);
  const billingUnit = type === "llm" ? "token" : type === "video" ? "second" : "image";
  return { id, type, provider: "", billingUnit, ...p, enabled: true };
}

/** Chat and background tasks share the same pricing resolution for dynamically configured models. */
export function makePricingLookup(
  staticLookup: (id: string) => ModelConfig | undefined,
  catalog: ModelCatalogConfig,
  type: ModelType = "llm"
): (id: string) => ModelConfig | undefined {
  return (id: string) => staticLookup(id) ?? catalogModelConfig(catalog, id, type);
}
