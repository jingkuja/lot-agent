import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  api,
  type ModelDefaultScene,
  type ModelSettingsSnapshot,
  type TestProviderResult,
} from "../api/client.js";
import type { ModelCatalog } from "../hooks/useModels.js";
import { useI18n } from "../i18n/index.js";
import { DefaultsSection } from "./model-settings/DefaultsSection.js";
import { CustomProviderCreator, ExistingProviderEditor } from "./model-settings/ProviderEditor.js";
import {
  CATEGORIES,
  buildCreatePayload,
  buildProviderDraft,
  buildUpsertPayload,
  cleanProviderSettings,
  createEmptyCustomDraft,
  validateCustomDraft,
  type CustomProviderDraft,
  type ProviderDraft,
  type ProviderSelectionMode,
} from "./model-settings/metadata.js";
import "./model-settings/model-settings.css";

export type ModelSettingsCategory = "llm" | "image" | "video";

interface ModelSettingsModalProps {
  modelCatalog: ModelCatalog;
  initialCategory?: ModelSettingsCategory;
  onSaved?: () => void;
  onClose: () => void;
}

export function ModelSettingsModal({
  initialCategory = "llm",
  onSaved,
  onClose,
}: ModelSettingsModalProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<ModelSettingsCategory>(initialCategory);
  const [mode, setMode] = useState<ProviderSelectionMode>("providers");
  const [snapshot, setSnapshot] = useState<ModelSettingsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null);
  const [customDraft, setCustomDraft] = useState<CustomProviderDraft>(() => createEmptyCustomDraft(initialCategory));

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestProviderResult | null>(null);

  const [savingScene, setSavingScene] = useState<ModelDefaultScene | null>(null);
  const [savedScene, setSavedScene] = useState<ModelDefaultScene | null>(null);
  const [defaultsError, setDefaultsError] = useState<string | null>(null);

  const syncSelection = useCallback((
    snap: ModelSettingsSnapshot,
    cat: ModelSettingsCategory,
    preferredId: string | null,
  ) => {
    const presets = snap.presets.filter((item) => item.category === cat);
    const saved = snap.providers.filter((item) => item.category === cat);
    const allIds = [
      ...presets.map((item) => item.id),
      ...saved.filter((item) => item.kind === "custom").map((item) => item.id),
    ];
    const nextId = preferredId && allIds.includes(preferredId)
      ? preferredId
      : (allIds[0] ?? null);
    setSelectedId(nextId);
    if (nextId) {
      const preset = presets.find((item) => item.id === nextId);
      const existing = saved.find((item) => item.id === nextId);
      setProviderDraft(buildProviderDraft(preset, existing));
    } else {
      setProviderDraft(null);
    }
  }, []);

  const loadSnapshot = useCallback(async (preferredId: string | null = null) => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await api.getModelSettings();
      setSnapshot(next);
      syncSelection(next, category, preferredId);
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "模型设置加载失败");
    } finally {
      setLoading(false);
    }
  }, [category, syncSelection]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const categoryPresets = useMemo(
    () => (snapshot?.presets ?? []).filter((item) => item.category === category),
    [snapshot, category],
  );
  const categoryCustom = useMemo(
    () => (snapshot?.providers ?? []).filter((item) => item.category === category && item.kind === "custom"),
    [snapshot, category],
  );

  const handleCategoryChange = (nextCategory: ModelSettingsCategory) => {
    setCategory(nextCategory);
    setMode("providers");
    setFormError(null);
    setSavedNotice(null);
    setTestResult(null);
    setDefaultsError(null);
    setCustomDraft(createEmptyCustomDraft(nextCategory));
    if (snapshot) syncSelection(snapshot, nextCategory, null);
  };

  const handleSelectProvider = (id: string) => {
    setMode("providers");
    setFormError(null);
    setSavedNotice(null);
    setTestResult(null);
    if (snapshot) syncSelection(snapshot, category, id);
  };

  const handleOpenCustomCreator = () => {
    setMode("custom");
    setFormError(null);
    setSavedNotice(null);
    setTestResult(null);
    setCustomDraft(createEmptyCustomDraft(category));
  };

  const handleSavePresetOrCustom = async () => {
    if (!providerDraft || !snapshot) return;
    setBusy(true);
    setFormError(null);
    setSavedNotice(null);
    try {
      await api.upsertModelProvider(providerDraft.id, buildUpsertPayload(providerDraft));
      const next = await api.getModelSettings();
      setSnapshot(next);
      syncSelection(next, category, providerDraft.id);
      setSavedNotice("配置已保存");
      onSaved?.();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "保存配置失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  const handleTestExisting = async () => {
    if (!providerDraft) return;
    setTesting(true);
    setFormError(null);
    setTestResult(null);
    try {
      const res = await api.testModelProvider({
        category: providerDraft.category,
        protocol: providerDraft.protocol,
        baseUrl: providerDraft.baseUrl.trim() || undefined,
        ...(providerDraft.apiKeyInput.trim() ? { apiKey: providerDraft.apiKeyInput.trim() } : {}),
        settings: cleanProviderSettings(providerDraft.settings, providerDraft.protocol),
      }, providerDraft.id);
      setTestResult(res);
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "连接测试失败");
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteProvider = async () => {
    if (!providerDraft) return;
    setBusy(true);
    setFormError(null);
    setSavedNotice(null);
    try {
      await api.deleteModelProvider(providerDraft.id);
      const next = await api.getModelSettings();
      setSnapshot(next);
      syncSelection(next, category, null);
      setSavedNotice("已移除提供商配置");
      onSaved?.();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "删除提供商失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustom = async () => {
    const issue = validateCustomDraft(customDraft);
    if (issue) {
      setFormError(issue);
      return;
    }
    setBusy(true);
    setFormError(null);
    setSavedNotice(null);
    try {
      const payload = buildCreatePayload(customDraft);
      await api.createModelProvider(payload);
      const next = await api.getModelSettings();
      setSnapshot(next);
      setMode("providers");
      syncSelection(next, category, payload.id);
      setSavedNotice("自定义模型 API 已添加");
      onSaved?.();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "添加自定义模型 API 失败");
    } finally {
      setBusy(false);
    }
  };

  const handleTestCustom = async () => {
    setTesting(true);
    setFormError(null);
    setTestResult(null);
    try {
      const res = await api.testModelProvider({
        category: customDraft.category,
        protocol: customDraft.protocol,
        baseUrl: customDraft.baseUrl.trim(),
        apiKey: customDraft.apiKey.trim(),
        settings: cleanProviderSettings(customDraft.settings, customDraft.protocol),
      });
      setTestResult(res);
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "连接测试失败");
    } finally {
      setTesting(false);
    }
  };

  const handleDefaultChange = async (
    scene: ModelDefaultScene,
    providerId: string | null,
    modelId: string,
  ) => {
    if (!snapshot) return;
    setSavingScene(scene);
    setSavedScene(null);
    setDefaultsError(null);
    try {
      const { defaults } = await api.updateModelDefaults({ [scene]: { providerId, modelId } });
      setSnapshot({ ...snapshot, defaults });
      setSavedScene(scene);
      onSaved?.();
    } catch (reason) {
      setDefaultsError(reason instanceof Error ? reason.message : "更新默认模型失败");
    } finally {
      setSavingScene(null);
    }
  };

  const configuredCount = (cat: ModelSettingsCategory) =>
    (snapshot?.providers ?? []).filter((p) => p.category === cat && p.enabled && (p.hasApiKey || p.usingEnvKey)).length;

  const activeMeta = CATEGORIES.find((item) => item.id === category) ?? CATEGORIES[0];
  const selectedPreset = selectedId ? categoryPresets.find((item) => item.id === selectedId) : undefined;
  const selectedSaved = selectedId
    ? (snapshot?.providers ?? []).find((item) => item.id === selectedId)
    : undefined;

  return createPortal(
    <div className="account-dialog-overlay" onClick={onClose}>
      <section
        className="account-dialog model-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="account-dialog-head">
          <span>
            <h2 id="model-settings-title">{t("模型设置")}</h2>
            <p>{t("按 LLM、图片、视频三类管理模型提供商与自定义模型 API。")}</p>
          </span>
          <button type="button" onClick={onClose} aria-label={t("关闭")}>×</button>
        </header>

        <div className="model-settings-body">
          <div className="ms-top-bar">
            <div className="model-settings-tabs" role="tablist" aria-label={t("模型类别")}>
              {CATEGORIES.map((item) => {
                const count = configuredCount(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={category === item.id}
                    className={`model-settings-tab${category === item.id ? " active" : ""}`}
                    onClick={() => handleCategoryChange(item.id)}
                  >
                    <span>{t(item.label)}</span>
                    {count > 0 && <span className="ms-tab-count">{count}</span>}
                  </button>
                );
              })}
            </div>
            <p className="model-settings-hint">{t(activeMeta.hint)}</p>
          </div>

          {loading ? (
            <div className="account-dialog-state">
              <strong>{t("正在加载模型设置…")}</strong>
            </div>
          ) : loadError ? (
            <div className="account-dialog-state error">
              <strong>{t(loadError)}</strong>
              <button type="button" onClick={() => void loadSnapshot()}>{t("重试")}</button>
            </div>
          ) : snapshot ? (
            <div className="ms-layout">
              <aside className="ms-rail">
                <div className="ms-mode-switch" role="group" aria-label={t("接入方式")}>
                  <button
                    type="button"
                    className={`ms-mode-btn${mode === "providers" ? " active" : ""}`}
                    aria-pressed={mode === "providers"}
                    onClick={() => {
                      setMode("providers");
                      setFormError(null);
                      setSavedNotice(null);
                      setTestResult(null);
                    }}
                  >
                    {t("第三方模型提供商")}
                  </button>
                  <button
                    type="button"
                    className={`ms-mode-btn${mode === "custom" ? " active" : ""}`}
                    aria-pressed={mode === "custom"}
                    onClick={handleOpenCustomCreator}
                  >
                    {t("自定义模型 API")}
                  </button>
                </div>

                <div className="ms-provider-list" role="list">
                  {categoryPresets.map((preset) => {
                    const saved = snapshot.providers.find((p) => p.id === preset.id);
                    const configured = Boolean(saved && (saved.hasApiKey || saved.usingEnvKey));
                    const active = mode === "providers" && selectedId === preset.id;
                    const dotClass = !configured
                      ? "ms-dot-idle"
                      : saved?.enabled === false
                        ? "ms-dot-paused"
                        : saved?.usingEnvKey
                          ? "ms-dot-env"
                          : "ms-dot-ready";

                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`ms-provider-item${active ? " active" : ""}`}
                        onClick={() => handleSelectProvider(preset.id)}
                      >
                        <span className={`ms-status-dot ${dotClass}`} aria-hidden />
                        <span className="ms-provider-item-copy">
                          <strong>{preset.displayName}</strong>
                          <small>{configured ? t("已配置") : t("未配置")}</small>
                        </span>
                      </button>
                    );
                  })}

                  {categoryCustom.map((custom) => {
                    const active = mode === "providers" && selectedId === custom.id;
                    const dotClass = !custom.enabled
                      ? "ms-dot-paused"
                      : custom.hasApiKey
                        ? "ms-dot-ready"
                        : "ms-dot-idle";

                    return (
                      <button
                        key={custom.id}
                        type="button"
                        className={`ms-provider-item${active ? " active" : ""}`}
                        onClick={() => handleSelectProvider(custom.id)}
                      >
                        <span className={`ms-status-dot ${dotClass}`} aria-hidden />
                        <span className="ms-provider-item-copy">
                          <strong>{custom.displayName}</strong>
                          <small>{t("自定义")} · {custom.id}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </aside>

              <div className="ms-detail">
                {mode === "custom" ? (
                  <CustomProviderCreator
                    draft={customDraft}
                    busy={busy}
                    testing={testing}
                    error={formError}
                    testResult={testResult}
                    onChange={setCustomDraft}
                    onCreate={() => void handleCreateCustom()}
                    onTest={() => void handleTestCustom()}
                  />
                ) : providerDraft ? (
                  <ExistingProviderEditor
                    key={providerDraft.id}
                    draft={providerDraft}
                    preset={selectedPreset}
                    saved={selectedSaved}
                    busy={busy}
                    testing={testing}
                    savedNotice={savedNotice}
                    error={formError}
                    testResult={testResult}
                    onChange={setProviderDraft}
                    onSave={() => void handleSavePresetOrCustom()}
                    onTest={() => void handleTestExisting()}
                    onDelete={selectedSaved ? () => void handleDeleteProvider() : undefined}
                  />
                ) : null}

                <DefaultsSection
                  category={category}
                  snapshot={snapshot}
                  savingScene={savingScene}
                  savedScene={savedScene}
                  error={defaultsError}
                  onChange={(scene, providerId, modelId) =>
                    void handleDefaultChange(scene, providerId, modelId)}
                />
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  );
}
