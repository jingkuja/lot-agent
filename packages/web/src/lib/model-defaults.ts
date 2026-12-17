import { visibleImageModels, visibleVideoModels, type CatalogModel } from "./model-filter.js";

export type ModelGroup = "llm" | "image" | "video";

/** 每组各自记住的选中模型;null = 尚未选择(目录为空时保持 null,由服务端默认兜底)。 */
export type SelectedModels = Record<ModelGroup, string | null>;

export const EMPTY_SELECTED: SelectedModels = { llm: null, image: null, video: null };

/** Agent kind → 模型目录分组(文字类 Agent 都用 llm 组)。 */
export function groupForKind(kind: string | undefined): ModelGroup {
  return kind === "image" || kind === "video" ? kind : "llm";
}

/** 只填补还未选择(null)的槽位:取各组接口返回的第一个模型;已有选择保持不变。
 * 图像组只认输入框展示的 flare / sunburst（或 gpt-image-2 兜底）和 linqu-image / lingqu-image，优先选「默认」。 */
export function fillModelDefaults(
  prev: SelectedModels,
  catalog: { llm: CatalogModel[]; image: CatalogModel[]; video: CatalogModel[] }
): SelectedModels {
  const visibleVideos = visibleVideoModels(catalog.video);
  return {
    llm: prev.llm ?? catalog.llm[0]?.id ?? null,
    image: resolveImageSelection(prev.image, catalog.image),
    video: prev.video && visibleVideos.some((model) => model.id === prev.video)
      ? prev.video
      : visibleVideos[0]?.id ?? prev.video ?? null,
  };
}

/** 图像输入框可见模型:已选且仍可见则沿用,否则回落到「默认」。 */
export function resolveImageSelection(
  persisted: string | null,
  imageCatalog: CatalogModel[]
): string | null {
  const visible = visibleImageModels(imageCatalog);
  if (persisted && visible.some((model) => model.id === persisted)) return persisted;
  return visible[0]?.id ?? null;
}

/**
 * 选 llm 组模型:对话已存的模型若仍在目录中则沿用,否则回落到目录第一个。
 * 用于切换 API key / 目录刷新后,避免选中已失效(不在新目录中)的模型。
 */
export function resolveLlmSelection(
  persisted: string | null,
  llmCatalog: CatalogModel[]
): string | null {
  if (persisted && llmCatalog.some((m) => m.id === persisted)) return persisted;
  return llmCatalog[0]?.id ?? null;
}

/** Only UI keys are encoded. API requests always carry the original model and provider separately. */
export function pickerModels(models: CatalogModel[], translate: (label: string) => string = value => value) {
  const counts = new Map<string, number>();
  for (const m of models) counts.set(m.id, (counts.get(m.id) ?? 0) + 1);
  return models.map(m => ({
    ...m, modelId: m.id, id: JSON.stringify([m.provider, m.id]),
    label: counts.get(m.id) === 1 ? m.label ?? m.id : `${translate(m.label ?? m.id)} · ${m.provider}`,
  }));
}

export function pickerSelection(models: ReturnType<typeof pickerModels>, model?: string | null, provider?: string | null) {
  if (!model) return models[0]?.id ?? null;
  const matches = models.filter(m => m.modelId === model && (!provider || provider === m.provider));
  return matches.length === 1 ? matches[0].id : null;
}

export function selectedOption(
  models: ReturnType<typeof pickerModels>,
  key: string | null,
  binding?: { modelId: string; providerId: string | null },
) {
  const selected = key ?? pickerSelection(models, binding?.modelId, binding?.providerId);
  return models.find(item => item.id === selected);
}

export { pickerModels as llmPickerModels, pickerSelection as llmPickerSelection };
