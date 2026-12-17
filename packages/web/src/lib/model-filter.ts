export interface CatalogModel {
  id: string;
  /** Picker entries keep the wire id separately from their provider-qualified selection key. */
  modelId?: string;
  type: "llm" | "image" | "video";
  provider: string;
  label?: string;
  role?: "chat" | "image" | "video";
  description?: string;
}

export function isSeedreamImage(id: string | null | undefined): boolean {
  return /seedream/i.test(id ?? "");
}

export function isGptImage(id: string | null | undefined): boolean {
  return /gpt[-_ ]?image/i.test(id ?? "");
}

/** gpt-image 1.5 only accepts the three standard sizes; custom WxH is rejected. */
export function isGptImage15(id: string | null | undefined): boolean {
  return /gpt[-_ ]?image[-_ ]?1[\.\-_]?5(?!\d)/i.test(id ?? "");
}

/** gpt-image 2.5 flare — image picker displays this as 默认. */
export function isGptImage25Flare(id: string | null | undefined): boolean {
  return /gpt[-_ ]?image[-_ ]?2[\.\-_]?5[-_ ]?flare/i.test(id ?? "");
}

/** gpt-image 2.5 sunburst — image picker displays this as 旗舰. */
export function isGptImage25Sunburst(id: string | null | undefined): boolean {
  return /gpt[-_ ]?image[-_ ]?2[\.\-_]?5[-_ ]?sunburst/i.test(id ?? "");
}

/** gpt-image 2 (not 2.5). Fallback 默认 when flare/sunburst are both missing. */
export function isGptImage2(id: string | null | undefined): boolean {
  const value = id ?? "";
  if (isGptImage25Flare(value) || isGptImage25Sunburst(value)) return false;
  return /gpt[-_ ]?image[-_ ]?2(?![\.\-_]?5)/i.test(value);
}

const IMAGE_DEFAULT_LABEL = "默认";
const IMAGE_FLAGSHIP_LABEL = "旗舰";

export function isLingquImage(id: string | null | undefined): boolean {
  // The live gateway publishes `linqu-image`; also accept the original product spelling.
  return ["linqu-image", "lingqu-image"].includes((id ?? "").trim().toLowerCase());
}

export function imageModelDescription(id: string): string | undefined {
  if (isLingquImage(id)) return "复刻爆款，模特无限制";
  if (isGptImage25Sunburst(id)) return "追求更高品质的细节";
  if (isGptImage25Flare(id) || isGptImage2(id)) return "快速高质量出图";
  if (isSeedreamImage(id)) return "火山方舟 Seedream 高清生图";
  if (isGptImage(id)) return "OpenAI GPT Image 图像生成与编辑";
  return undefined;
}

const LEGACY_HIDDEN_IMAGE_PATTERN = /^(wanx-|qwen-image)/i;

/**
 * Image-generation picker: preserves legacy default/flagship aliases while exposing
 * configured OpenAI GPT Image, Volcengine Ark Seedream, and custom image models.
 */
export function visibleImageModels<T extends { id: string; label?: string }>(models: T[]): Array<T & { label: string }> {
  const labeled = (model: T, label: string): T & { label: string } => ({ ...model, label });
  const out: Array<T & { label: string }> = [];
  for (const model of models) if (isGptImage25Flare(model.id)) out.push(labeled(model, IMAGE_DEFAULT_LABEL));
  for (const model of models) if (isGptImage25Sunburst(model.id)) out.push(labeled(model, IMAGE_FLAGSHIP_LABEL));
  if (out.length === 0) {
    for (const model of models) if (isGptImage2(model.id)) out.push(labeled(model, IMAGE_DEFAULT_LABEL));
  }
  for (const model of models) {
    if (isGptImage25Flare(model.id) || isGptImage25Sunburst(model.id) || isGptImage2(model.id) || isLingquImage(model.id)) {
      continue;
    }
    if (LEGACY_HIDDEN_IMAGE_PATTERN.test(model.id.trim())) continue;
    out.push(labeled(model, model.label?.trim() || model.id));
  }
  for (const model of models) if (isLingquImage(model.id)) out.push(labeled(model, "电商爆款"));
  return out;
}

/** Seedance (and only Seedance) auto-adapts duration/ratio from a reference video. */
export function isSeedanceModel(id: string | null | undefined): boolean {
  return (id ?? "").toLowerCase().includes("seedance");
}

/** Kling video models (ids like `kling-video-v3-omni`) use a 720p / 1080p / 4k ladder. */
export function isKlingModel(id: string | null | undefined): boolean {
  return (id ?? "").toLowerCase().startsWith("kling");
}

/** xAI Grok Imagine 1.5; the lite and classic variants are separate models. */
export function isGrokVideoModel(id: string | null | undefined): boolean {
  return (id ?? "").trim().toLowerCase() === "grok-imagine-video-1.5";
}

/** Video picker: Grok is shown as spacebunny; requests keep the real model id. */
export function visibleVideoModels<T extends { id: string; label?: string }>(models: T[]): T[] {
  return models.map((model) => (isGrokVideoModel(model.id) && !model.label ? { ...model, label: "spacebunny" } : model));
}

/** MiniMax H3 Max (ids like `h3-max` / `minimax-video-h3-max`) uses 480P / 768P. */
export function isH3MaxModel(id: string | null | undefined): boolean {
  return /h3[-_ ]?max/i.test(id ?? "");
}

/** MiniMax H3 (ids like `minimax-video-h3`) uses 768P / 2K. Excludes H3 Max. */
export function isMinimaxH3Model(id: string | null | undefined): boolean {
  if (isH3MaxModel(id)) return false;
  return /minimax[-_ ]?(video[-_ ]?)?h3/i.test(id ?? "");
}

/** Seedance 2.5 (ids like `doubao-seedance-2.5` / `doubao-seedance-2-5`). */
export function isSeedance25Model(id: string | null | undefined): boolean {
  return /seedance[^a-z0-9]*2[\.\-_]?5(?!\d)/i.test(id ?? "");
}

export type SeedanceAssetKind = "Image" | "Video" | "Audio";

export function seedanceAssetMention(kind: SeedanceAssetKind, index: number): string {
  return `@${kind}${index + 1}`;
}

/** Mentions required by uploaded assets that are missing from the prompt. */
export function missingSeedanceMentions(
  prompt: string,
  counts: { images?: number; videos?: number; audios?: number }
): string[] {
  const text = prompt.toLowerCase();
  const missing: string[] = [];
  const check = (kind: SeedanceAssetKind, n: number) => {
    for (let i = 0; i < n; i++) {
      const tag = seedanceAssetMention(kind, i);
      if (!text.includes(tag.toLowerCase())) missing.push(tag);
    }
  };
  check("Image", counts.images ?? 0);
  check("Video", counts.videos ?? 0);
  check("Audio", counts.audios ?? 0);
  return missing;
}

export function modelDisplayName(name: string, international: boolean): string {
  return international ? name.replace(/^[a-z][\w.]*-/i, "linqu-") : name;
}

/** Case-insensitive substring quick-filter over the id, label and displayed name. */
export function filterModels(models: CatalogModel[], query: string, international = false): CatalogModel[] {
  const q = query.trim().toLowerCase();
  if (!q) return models;
  return models.filter(
    (m) => m.id.toLowerCase().includes(q) || (m.label?.toLowerCase().includes(q) ?? false)
      || modelDisplayName(m.label ?? m.id, international).toLowerCase().includes(q)
  );
}
