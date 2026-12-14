import { useState, useEffect, useCallback } from "react";
import { api, type ModelSettingsSnapshot } from "../api/client.js";
import type { CatalogModel } from "../lib/model-filter.js";

export type ModelCatalog = {
  llm: CatalogModel[];
  image: CatalogModel[];
  video: CatalogModel[];
  defaults?: ModelSettingsSnapshot["defaults"];
};
const EMPTY: ModelCatalog = { llm: [], image: [], video: [] };

/** Fetch the caller's available models once on mount (server caches ~5min). */
export function useModels() {
  const [models, setModels] = useState<ModelCatalog>(EMPTY);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await api.listModels();
      setModels(next);
      return next;
    } catch {
      setModels(EMPTY);
      return EMPTY;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { models, loading, reload };
}
