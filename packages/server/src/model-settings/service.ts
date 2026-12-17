import {
  arkApiV3Base,
  assertPublicUrl,
  SsrfError,
  type ImageGenerationProvider,
  type LLMProvider,
  type VideoGenerationProvider,
} from "@lot-agent/core";
import { isHiddenVideoModel } from "../models/catalog.js";
import {
  buildImageProvider,
  buildLlmProvider,
  buildVideoProvider,
} from "../models/provider-factory.js";
import {
  findPreset,
  MODEL_PRESETS,
  PRESET_SAFE_HOSTS,
  resolvePresetBaseUrl,
  resolvePresetEnvKey,
} from "./presets.js";
import type { ModelSettingsRepository } from "./repository.js";
import {
  CreateProviderSchema,
  MODEL_CATEGORIES,
  MODEL_DEFAULT_SCENES,
  MODEL_PROTOCOLS_BY_CATEGORY,
  SCENE_CATEGORY_MAP,
  TestProviderSchema,
  UpdateDefaultsSchema,
  UpsertProviderSchema,
  type ModelCategory,
  type ModelDefaultBinding,
  type ModelDefaultScene,
  type ModelProtocol,
  type ModelProviderRecord,
  type ModelSettingsSnapshot,
  type ProviderModelEntry,
  type PublicModelProvider,
  type ResolvedModelTarget,
} from "./types.js";

const VALID_PROTOCOLS: ReadonlySet<string> = new Set(Object.values(MODEL_PROTOCOLS_BY_CATEGORY).flat());
const VALID_CATEGORIES: ReadonlySet<string> = new Set(MODEL_CATEGORIES);

function isSupportedRecord(record: ModelProviderRecord): boolean {
  return VALID_CATEGORIES.has(record.category) && VALID_PROTOCOLS.has(record.protocol);
}

const METADATA_HOSTS = new Set(["169.254.169.254", "100.100.100.200", "fd00:ec2::254"]);
const TEST_TIMEOUT_MS = 15_000;

export class ModelSettingsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
    readonly code = "MODEL_SETTINGS_INVALID",
  ) {
    super(message);
    this.name = "ModelSettingsError";
  }
}

export function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return "";
  if (s.length <= 6) return "••••••";
  if (s.length <= 12) return `${s.slice(0, 3)}••••${s.slice(-2)}`;
  return `${s.slice(0, 8)}••••••••••••••••••••${s.slice(-4)}`;
}

function allowedPrivateHosts(): string[] {
  return (process.env.MODEL_ALLOWED_PRIVATE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
}

export async function validateProviderBaseUrl(rawUrl: string): Promise<void> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ModelSettingsError("API 地址格式无效", 400, "INVALID_BASE_URL");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new ModelSettingsError("API 地址仅支持 http:// 或 https://", 400, "INVALID_BASE_URL");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ModelSettingsError("API 地址不能包含凭证、查询参数或片段", 400, "INVALID_BASE_URL");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (METADATA_HOSTS.has(host)) {
    throw new ModelSettingsError("禁止访问云元数据地址", 400, "SSRF_BLOCKED");
  }
  if (PRESET_SAFE_HOSTS.has(host)) return;
  if (process.env.MODEL_ALLOW_PRIVATE_URLS === "1") return;
  try {
    await assertPublicUrl(parsed.href, { allowHosts: allowedPrivateHosts() });
  } catch (err) {
    if (err instanceof SsrfError) {
      throw new ModelSettingsError("API 地址解析到内网或受限 IP，已拒绝", 400, "SSRF_BLOCKED");
    }
    throw new ModelSettingsError("API 地址无法校验或解析", 400, "INVALID_BASE_URL");
  }
}

function assertCategoryProtocol(category: ModelCategory, protocol: ModelProtocol): void {
  const allowed = MODEL_PROTOCOLS_BY_CATEGORY[category] as readonly string[];
  if (!allowed.includes(protocol)) {
    throw new ModelSettingsError(`分类 ${category} 不支持协议 ${protocol}`, 400, "PROTOCOL_MISMATCH");
  }
}

function dedupeModels(models: ProviderModelEntry[]): ProviderModelEntry[] {
  const seen = new Set<string>();
  const out: ProviderModelEntry[] = [];
  for (const m of models) {
    const id = m.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      ...(m.label?.trim() ? { label: m.label.trim() } : {}),
      enabled: m.enabled !== false,
      ...(m.role ? { role: m.role } : {}),
      ...(m.protocolOverride ? { protocolOverride: m.protocolOverride } : {}),
    });
  }
  return out;
}

export interface ModelCatalogItem {
  id: string;
  type: "llm" | "image" | "video";
  provider: string;
  label?: string;
  role?: ProviderModelEntry["role"];
  pricing: { inputPrice: number; outputPrice: number; unitPrice: number };
}

export interface DynamicModelCatalog {
  llm: ModelCatalogItem[];
  image: ModelCatalogItem[];
  video: ModelCatalogItem[];
  defaults: Record<ModelDefaultScene, { providerId: string | null; modelId: string }>;
}

const ZERO_PRICING = { inputPrice: 0, outputPrice: 0, unitPrice: 0 };

export class ModelSettingsService {
  private readonly validateBaseUrl: (url: string) => Promise<void>;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly repo: ModelSettingsRepository,
    opts: {
      validateBaseUrl?: (url: string) => Promise<void>;
      fetchImpl?: typeof fetch;
      now?: () => number;
    } = {},
  ) {
    this.validateBaseUrl = opts.validateBaseUrl ?? validateProviderBaseUrl;
    this.fetcher = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  private toPublic(record: ModelProviderRecord): PublicModelProvider {
    const preset = record.presetId ? findPreset(record.presetId) : findPreset(record.id);
    const effectiveKey = record.apiKey || (preset ? resolvePresetEnvKey(preset) : "");
    const usingEnvKey = !record.apiKey && Boolean(effectiveKey);
    return {
      id: record.id,
      category: record.category,
      kind: record.kind,
      presetId: record.presetId,
      displayName: record.displayName,
      protocol: record.protocol,
      baseUrl: record.baseUrl,
      hasApiKey: Boolean(effectiveKey),
      maskedApiKey: maskSecret(effectiveKey),
      hasAccessKey: Boolean(record.extraSecrets.accessKey),
      maskedAccessKey: maskSecret(record.extraSecrets.accessKey ?? ""),
      hasSecretKey: Boolean(record.extraSecrets.secretKey),
      maskedSecretKey: maskSecret(record.extraSecrets.secretKey ?? ""),
      retryPolicy: record.retryPolicy,
      models: record.models,
      settings: record.settings,
      enabled: record.enabled,
      sortOrder: record.sortOrder,
      ...(usingEnvKey ? { usingEnvKey: true } : {}),
      ...(record.updatedAt ? { updatedAt: record.updatedAt } : {}),
    };
  }

  private async buildDefaultsMap(): Promise<Record<ModelDefaultScene, { providerId: string | null; modelId: string }>> {
    const map = {} as Record<ModelDefaultScene, { providerId: string | null; modelId: string }>;
    for (const scene of MODEL_DEFAULT_SCENES) {
      map[scene] = { providerId: null, modelId: "" };
    }
    const rows = await this.repo.listDefaults();
    for (const row of rows) {
      if (row.scene in map) {
        map[row.scene] = { providerId: row.providerId, modelId: row.modelId };
      }
    }
    return map;
  }

  async hasUtilityBinding(): Promise<boolean> {
    const { providerId, modelId } = (await this.buildDefaultsMap()).llm_utility;
    return !!providerId && !!modelId;
  }

  async getSettings(): Promise<ModelSettingsSnapshot> {
    const [records, defaults] = await Promise.all([this.repo.listProviders(), this.buildDefaultsMap()]);
    return {
      presets: [...MODEL_PRESETS],
      providers: records.filter(isSupportedRecord).map((r) => this.toPublic(r)),
      defaults,
    };
  }

  async createProvider(rawInput: unknown): Promise<PublicModelProvider> {
    const parsed = CreateProviderSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ModelSettingsError(parsed.error.issues[0]?.message ?? "提供商参数无效", 400);
    }
    const input = parsed.data;
    if (findPreset(input.id)) {
      throw new ModelSettingsError("该 Provider ID 为系统预设保留，请使用预设配置或更换 ID", 409, "PROVIDER_RESERVED");
    }
    if (await this.repo.getProvider(input.id)) {
      throw new ModelSettingsError(`Provider ID "${input.id}" 已存在`, 409, "PROVIDER_EXISTS");
    }
    assertCategoryProtocol(input.category, input.protocol);
    await this.validateBaseUrl(input.baseUrl);
    for (const m of input.models) {
      if (m.protocolOverride) assertCategoryProtocol(input.category, m.protocolOverride);
    }
    const existing = await this.repo.listProviders(input.category);
    const created = await this.repo.createProvider({
      id: input.id,
      category: input.category,
      kind: "custom",
      presetId: null,
      displayName: input.displayName,
      protocol: input.protocol,
      baseUrl: input.baseUrl.replace(/\/+$/, ""),
      apiKey: input.apiKey ?? "",
      extraSecrets: {
        ...(input.accessKey ? { accessKey: input.accessKey } : {}),
        ...(input.secretKey ? { secretKey: input.secretKey } : {}),
      },
      retryPolicy: input.retryPolicy,
      models: dedupeModels(input.models),
      settings: input.settings,
      enabled: input.enabled,
      sortOrder: existing.length,
    });
    return this.toPublic(created);
  }

  async upsertProvider(id: string, rawInput: unknown): Promise<PublicModelProvider> {
    const parsed = UpsertProviderSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ModelSettingsError(parsed.error.issues[0]?.message ?? "提供商更新参数无效", 400);
    }
    const input = parsed.data;
    const preset = findPreset(id);
    const existing = await this.repo.getProvider(id);
    if (!preset && !existing) {
      throw new ModelSettingsError(`提供商 "${id}" 不存在`, 404, "PROVIDER_NOT_FOUND");
    }

    const category = existing?.category ?? preset!.category;
    if (input.category && input.category !== category) {
      throw new ModelSettingsError("不允许修改已有提供商的分类", 400, "CATEGORY_IMMUTABLE");
    }
    const protocol = (input.protocol ?? existing?.protocol ?? preset!.protocol) as ModelProtocol;
    assertCategoryProtocol(category, protocol);

    const nextBaseUrl = input.baseUrl !== undefined
      ? (input.baseUrl.trim() || (preset ? resolvePresetBaseUrl(preset) : ""))
      : (existing?.baseUrl ?? resolvePresetBaseUrl(preset!));
    if (!nextBaseUrl) {
      throw new ModelSettingsError("API 地址不能为空", 400, "INVALID_BASE_URL");
    }
    await this.validateBaseUrl(nextBaseUrl);

    let nextApiKey = existing?.apiKey ?? "";
    if (input.clearApiKey) nextApiKey = "";
    else if (input.apiKey !== undefined) nextApiKey = input.apiKey;

    let nextExtra = { ...(existing?.extraSecrets ?? {}) };
    if (input.clearExtraSecrets) {
      nextExtra = {};
    } else {
      if (input.accessKey !== undefined) nextExtra.accessKey = input.accessKey || undefined;
      if (input.secretKey !== undefined) nextExtra.secretKey = input.secretKey || undefined;
    }

    const rawModels = input.models ?? existing?.models ?? preset!.defaultModels;
    const models = dedupeModels(rawModels);
    for (const m of models) {
      if (m.protocolOverride) assertCategoryProtocol(category, m.protocolOverride);
    }

    const saved = await this.repo.upsertProvider({
      id,
      category,
      kind: preset ? "preset" : "custom",
      presetId: preset ? preset.id : (existing?.presetId ?? null),
      displayName: input.displayName ?? existing?.displayName ?? preset!.displayName,
      protocol,
      baseUrl: nextBaseUrl.replace(/\/+$/, ""),
      apiKey: nextApiKey,
      extraSecrets: nextExtra,
      retryPolicy: input.retryPolicy ?? existing?.retryPolicy ?? "default",
      models,
      settings: input.settings ?? existing?.settings ?? {},
      enabled: input.enabled ?? existing?.enabled ?? true,
      sortOrder: existing?.sortOrder ?? (preset ? MODEL_PRESETS.indexOf(preset) : 100),
    });
    return this.toPublic(saved);
  }

  async deleteProvider(id: string): Promise<{ deleted: boolean }> {
    const deleted = await this.repo.deleteProvider(id);
    if (!deleted) {
      throw new ModelSettingsError(`提供商 "${id}" 不存在`, 404, "PROVIDER_NOT_FOUND");
    }
    const currentDefaults = await this.repo.listDefaults();
    const cleared: ModelDefaultBinding[] = currentDefaults
      .filter((d) => d.providerId === id)
      .map((d) => ({ scene: d.scene, providerId: null, modelId: "" }));
    if (cleared.length) await this.repo.setDefaults(cleared);
    return { deleted: true };
  }

  async updateDefaults(rawInput: unknown): Promise<Record<ModelDefaultScene, { providerId: string | null; modelId: string }>> {
    const parsed = UpdateDefaultsSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ModelSettingsError(parsed.error.issues[0]?.message ?? "默认模型绑定参数无效", 400);
    }
    const entries: ModelDefaultBinding[] = [];
    const defaultEntries = Object.entries(parsed.data.defaults) as Array<
      [ModelDefaultScene, { providerId: string | null; modelId: string } | undefined]
    >;
    for (const [scene, binding] of defaultEntries) {
      if (!binding || !binding.providerId) {
        entries.push({ scene, providerId: null, modelId: "" });
        continue;
      }
      const provider = await this.repo.getProvider(binding.providerId);
      if (!provider) {
        throw new ModelSettingsError(`默认绑定引用的提供商 "${binding.providerId}" 不存在`, 400, "PROVIDER_NOT_FOUND");
      }
      if (provider.category !== SCENE_CATEGORY_MAP[scene]) {
        throw new ModelSettingsError(`场景 ${scene} 与提供商分类 ${provider.category} 不匹配`, 400, "CATEGORY_MISMATCH");
      }
      if (!binding.modelId) {
        throw new ModelSettingsError(`场景 ${scene} 必须指定模型 ID`, 400, "MODEL_REQUIRED");
      }
      if (provider.models.length > 0 && !provider.models.some((m) => m.id === binding.modelId)) {
        throw new ModelSettingsError(`提供商 "${provider.displayName}" 目录中不存在模型 "${binding.modelId}"`, 400, "MODEL_NOT_FOUND");
      }
      entries.push({ scene, providerId: binding.providerId, modelId: binding.modelId });
    }
    await this.repo.setDefaults(entries);
    return this.buildDefaultsMap();
  }

  private effectiveRecord(record: ModelProviderRecord): { apiKey: string; baseUrl: string } {
    const preset = record.presetId ? findPreset(record.presetId) : findPreset(record.id);
    const apiKey = record.apiKey || (preset ? resolvePresetEnvKey(preset) : "");
    const baseUrl = record.baseUrl || (preset ? resolvePresetBaseUrl(preset) : "");
    return { apiKey, baseUrl };
  }

  private envPresetsForCategory(category: ModelCategory, configuredIds: Set<string>): ModelProviderRecord[] {
    const out: ModelProviderRecord[] = [];
    for (const [idx, preset] of MODEL_PRESETS.entries()) {
      if (preset.category !== category || configuredIds.has(preset.id)) continue;
      const apiKey = resolvePresetEnvKey(preset);
      if (!apiKey) continue;
      out.push({
        id: preset.id,
        category: preset.category,
        kind: "preset",
        presetId: preset.id,
        displayName: preset.displayName,
        protocol: preset.protocol,
        baseUrl: resolvePresetBaseUrl(preset),
        apiKey,
        extraSecrets: {},
        retryPolicy: "default",
        models: preset.defaultModels,
        settings: {},
        enabled: true,
        sortOrder: idx,
      });
    }
    return out;
  }

  private async activeProviders(category?: ModelCategory): Promise<Array<{ record: ModelProviderRecord; apiKey: string; baseUrl: string }>> {
    const dbRecords = (await this.repo.listProviders(category)).filter(isSupportedRecord);
    const seen = new Set(dbRecords.map((r) => r.id));
    const merged: ModelProviderRecord[] = [...dbRecords];
    const cats = category ? [category] : MODEL_CATEGORIES;
    for (const cat of cats) {
      merged.push(...this.envPresetsForCategory(cat, seen));
    }
    const active: Array<{ record: ModelProviderRecord; apiKey: string; baseUrl: string }> = [];
    for (const record of merged) {
      if (!record.enabled) continue;
      const { apiKey, baseUrl } = this.effectiveRecord(record);
      if (!apiKey) continue;
      active.push({ record, apiKey, baseUrl });
    }
    return active;
  }

  async getCatalog(): Promise<DynamicModelCatalog> {
    const [active, defaults] = await Promise.all([this.activeProviders(), this.buildDefaultsMap()]);
    const buckets: Record<ModelCategory, ModelCatalogItem[]> = { llm: [], image: [], video: [] };
    for (const { record } of active) {
      const seen = new Set<string>();
      for (const m of record.models) {
        if (!m.enabled || seen.has(m.id)) continue;
        if (record.category === "video" && isHiddenVideoModel(m.id)) continue;
        seen.add(m.id);
        buckets[record.category].push({
          id: m.id,
          type: record.category,
          provider: record.id,
          ...(m.label ? { label: m.label } : {}),
          ...(m.role ? { role: m.role } : {}),
          pricing: ZERO_PRICING,
        });
      }
    }

    const promote = (category: ModelCategory, scene: ModelDefaultScene) => {
      const { providerId, modelId } = defaults[scene];
      const items = buckets[category];
      const idx = items.findIndex(item => item.provider === providerId && item.id === modelId);
      if (idx > 0) items.unshift(...items.splice(idx, 1));
      return items;
    };

    return {
      llm: promote("llm", "llm_default"),
      image: promote("image", "image_default"),
      video: promote("video", "video_default"),
      defaults,
    };
  }

  private toResolved(
    entry: { record: ModelProviderRecord; apiKey: string; baseUrl: string },
    model: ProviderModelEntry,
  ): ResolvedModelTarget {
    return {
      category: entry.record.category,
      providerId: entry.record.id,
      displayName: entry.record.displayName,
      modelId: model.id,
      protocol: model.protocolOverride ?? entry.record.protocol,
      baseUrl: entry.baseUrl,
      apiKey: entry.apiKey,
      extraSecrets: entry.record.extraSecrets,
      retryPolicy: entry.record.retryPolicy,
      settings: entry.record.settings,
    };
  }

  async resolveModel(
    category: ModelCategory,
    modelId?: string | null,
    scene?: ModelDefaultScene,
    allowSceneFallback = true,
    providerId?: string | null,
    requireUnambiguous = false,
  ): Promise<ResolvedModelTarget | null> {
    const active = await this.activeProviders(category);
    if (providerId) {
      const entry = active.find(item => item.record.id === providerId);
      const match = entry?.record.models.find(m => m.enabled && m.id === modelId);
      if (!entry || !match) throw new ModelSettingsError("所选供应商或模型已不可用，请重新选择模型。", 409, "MODEL_UNAVAILABLE");
      return this.toResolved(entry, match);
    }
    // A model name alone must never silently redirect a disabled scene binding to a namesake.
    const defaults = await this.buildDefaultsMap();
    const unavailable = () => new ModelSettingsError("默认供应商或模型已不可用，请在模型设置中重新选择。", 409, "MODEL_UNAVAILABLE");
    const ambiguous = () => new ModelSettingsError("多个供应商提供同名模型，请重新选择供应商和模型。", 409, "AMBIGUOUS_MODEL");

    if (modelId) {
      const matches = active.flatMap(entry => {
        const model = entry.record.models.find(m => m.enabled && m.id === modelId);
        return model ? [this.toResolved(entry, model)] : [];
      });
      const binding = scene && defaults[scene];
      if (binding?.providerId && binding.modelId === modelId) {
        const selected = matches.find(item => item.providerId === binding.providerId);
        if (!selected) throw unavailable();
        if (!requireUnambiguous) return selected;
      }
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) throw ambiguous();
      if (!allowSceneFallback || !active.length) return null;
    }

    const candidateScenes: ModelDefaultScene[] = [];
    if (scene) candidateScenes.push(scene);
    if (category === "llm" && scene !== "llm_default") candidateScenes.push("llm_default");

    for (const s of candidateScenes) {
      const binding = defaults[s];
      if (!binding?.providerId || !binding.modelId) continue;
      const entry = active.find((item) => item.record.id === binding.providerId);
      const match = entry?.record.models.find((m) => m.enabled && m.id === binding.modelId);
      if (entry && match) return this.toResolved(entry, match);
      throw unavailable();
    }

    for (const entry of active) {
      const match = entry.record.models.find((m) => m.enabled);
      if (!match) continue;
      // Unbound chat media tools have no provider picker. Don't let catalog order choose a namesake for a paid job.
      if (category !== "llm" && active.some(other => other !== entry && other.record.models.some(m => m.enabled && m.id === match.id))) {
        throw ambiguous();
      }
      return this.toResolved(entry, match);
    }
    return null;
  }

  async resolveLlmProvider(opts: {
    providerId?: string | null;
    requireUnambiguous?: boolean;
    modelId?: string | null;
    scene?: ModelDefaultScene;
    allowSceneFallback?: boolean;
  } = {}, llmFetch?: typeof fetch): Promise<{ target: ResolvedModelTarget; llm: LLMProvider } | null> {
    const target = await this.resolveModel(
      "llm", opts.modelId, opts.scene ?? "llm_default", opts.allowSceneFallback ?? true, opts.providerId, opts.requireUnambiguous,
    );
    if (!target) return null;
    return { target, llm: buildLlmProvider(target, llmFetch) };
  }

  async resolveImageProvider(
    modelId?: string | null,
    allowFallback = true,
    providerId?: string,
  ): Promise<{ target: ResolvedModelTarget; provider: ImageGenerationProvider } | null> {
    const target = await this.resolveModel("image", modelId, "image_default", allowFallback, providerId);
    if (!target) return null;
    return { target, provider: buildImageProvider(target) };
  }

  async resolveVideoProvider(
    modelId?: string | null,
    scene: ModelDefaultScene = "video_default",
    allowFallback = true,
    providerId?: string,
  ): Promise<{ target: ResolvedModelTarget; provider: VideoGenerationProvider } | null> {
    const target = await this.resolveModel("video", modelId, scene, allowFallback, providerId);
    if (!target) return null;
    return { target, provider: buildVideoProvider(target) };
  }

  async resolveVolcAssetConfig(): Promise<{
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    accessKey?: string;
    secretKey?: string;
    projectName?: string;
    assetHost?: string;
  }> {
    const active = await this.activeProviders("video");
    const volc = active.find((item) => item.record.protocol === "volcengine-seedance");
    if (volc) {
      const enabled = volc.record.settings.volcAssetEnabled === true
        && process.env.SEEDANCE_USE_ASSET_URLS !== "1";
      return {
        enabled,
        baseUrl: volc.baseUrl,
        apiKey: volc.apiKey,
        accessKey: volc.record.extraSecrets.accessKey,
        secretKey: volc.record.extraSecrets.secretKey,
        projectName: volc.record.settings.volcProjectName || "default",
        assetHost: volc.record.settings.volcAssetHost,
      };
    }
    return { enabled: false, baseUrl: "", apiKey: "" };
  }

  async testProvider(rawInput: unknown): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const parsed = TestProviderSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ModelSettingsError(parsed.error.issues[0]?.message ?? "测试参数无效", 400);
    }
    const input = parsed.data;
    const existing = input.providerId ? await this.repo.getProvider(input.providerId) : null;
    const preset = input.providerId ? findPreset(input.providerId) : undefined;
    if (input.providerId && !existing && !preset) {
      throw new ModelSettingsError(`提供商 "${input.providerId}" 不存在`, 404, "PROVIDER_NOT_FOUND");
    }

    const protocol = input.protocol ?? existing?.protocol ?? preset?.protocol;
    const baseUrl = input.baseUrl?.trim()
      || existing?.baseUrl
      || (preset ? resolvePresetBaseUrl(preset) : "");
    const apiKey = input.apiKey?.trim()
      || existing?.apiKey
      || (preset ? resolvePresetEnvKey(preset) : "");
    const settings = input.settings ?? existing?.settings ?? {};

    if (!protocol || !baseUrl) {
      throw new ModelSettingsError("请填写 API 协议与 API 地址后再测试连接", 400, "INVALID_TEST_CONFIG");
    }
    if (!apiKey) {
      throw new ModelSettingsError("请填写 API 密钥后再测试连接", 400, "MISSING_API_KEY");
    }
    await this.validateBaseUrl(baseUrl);

    const started = this.now();
    const signal = AbortSignal.timeout(TEST_TIMEOUT_MS);
    try {
      const res = await this.performProbe(protocol, baseUrl, apiKey, settings, signal);
      const latencyMs = Math.max(0, this.now() - started);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, latencyMs, message: `鉴权失败（HTTP ${res.status}），请检查 API 密钥是否正确。` };
      }
      if (res.status === 404 && !["volcengine-seedream", "volcengine-seedance", "openai-images", "openai-video"].includes(protocol)) {
        return { ok: false, latencyMs, message: "接口地址返回 404，请确认 Base URL 路径是否正确。" };
      }
      if (!res.ok && res.status >= 400 && res.status !== 404) {
        return { ok: false, latencyMs, message: `连接异常（HTTP ${res.status}），请检查配置或稍后重试。` };
      }
      return { ok: true, latencyMs, message: "连接测试成功" };
    } catch (error) {
      const latencyMs = Math.max(0, this.now() - started);
      const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return {
        ok: false,
        latencyMs,
        message: isTimeout ? "连接超时，请检查网络或 API 地址是否可达。" : "无法连接到目标 API 地址，请检查网络或地址配置。",
      };
    }
  }

  private async performProbe(
    protocol: ModelProtocol,
    baseUrl: string,
    apiKey: string,
    settings: ModelProviderRecord["settings"],
    signal: AbortSignal,
  ): Promise<Response> {
    const customHeaders = settings.customHeaders ?? {};
    const clean = baseUrl.replace(/\/+$/, "");
    if (protocol === "anthropic-messages") {
      const root = clean.replace(/\/v1$/, "");
      return this.fetcher(`${root}/v1/models`, {
        method: "GET",
        redirect: "error",
        signal,
        headers: { ...customHeaders, "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      });
    }
    if (protocol === "gemini") {
      const ver = settings.geminiApiVersion ?? "v1beta";
      const hasVer = /\/v\d+(?:beta\d*)?$/i.test(clean);
      const root = hasVer ? clean : `${clean}/${ver}`;
      return this.fetcher(`${root}/models`, {
        method: "GET",
        redirect: "error",
        signal,
        headers: { ...customHeaders, "x-goog-api-key": apiKey },
      });
    }
    if (protocol === "volcengine-seedream" || protocol === "volcengine-seedance") {
      return this.fetcher(`${arkApiV3Base(clean)}/models`, {
        method: "GET",
        redirect: "error",
        signal,
        headers: { ...customHeaders, Authorization: `Bearer ${apiKey}` },
      });
    }
    return this.fetcher(`${clean}/models`, {
      method: "GET",
      redirect: "error",
      signal,
      headers: { ...customHeaders, Authorization: `Bearer ${apiKey}` },
    });
  }
}
