import { useState } from "react";
import type {
  ModelProtocol,
  PresetDefinition,
  PublicModelProvider,
  RetryPolicy,
  TestProviderResult,
} from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { ModelCatalogEditor } from "./ModelCatalogEditor.js";
import {
  PROTOCOL_OPTIONS_BY_CATEGORY,
  RETRY_POLICY_OPTIONS,
  protocolLabel,
  type CustomProviderDraft,
  type ProviderDraft,
} from "./metadata.js";

interface ExistingProviderEditorProps {
  draft: ProviderDraft;
  preset?: PresetDefinition;
  saved?: PublicModelProvider;
  busy: boolean;
  testing: boolean;
  savedNotice: string | null;
  error: string | null;
  testResult: TestProviderResult | null;
  onChange: (next: ProviderDraft) => void;
  onSave: () => void;
  onTest: () => void;
  onDelete?: () => void;
}

export function ExistingProviderEditor({
  draft,
  preset,
  saved,
  busy,
  testing,
  savedNotice,
  error,
  testResult,
  onChange,
  onSave,
  onTest,
  onDelete,
}: ExistingProviderEditorProps) {
  const { t } = useI18n();
  const [editingKey, setEditingKey] = useState(false);
  const [showKeyText, setShowKeyText] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(saved && (saved.kind === "custom" || saved.baseUrl !== preset?.defaultBaseUrl)),
  );
  const [editingAk, setEditingAk] = useState(false);
  const [editingSk, setEditingSk] = useState(false);

  const protocolOptions = preset
    ? PROTOCOL_OPTIONS_BY_CATEGORY[draft.category].filter((opt) =>
      preset.supportedProtocols.includes(opt.value),
    )
    : PROTOCOL_OPTIONS_BY_CATEGORY[draft.category];

  const showMaskedBar = draft.hasApiKey && !draft.clearApiKey && !editingKey && !draft.apiKeyInput;
  const activeProtoLabel = protocolLabel(draft.category, draft.protocol);
  const basePlaceholder = preset?.baseUrlEnv
    ? `${preset.defaultBaseUrl}（${t("默认使用环境")} ${preset.baseUrlEnv}）`
    : PROTOCOL_OPTIONS_BY_CATEGORY[draft.category].find((p) => p.value === draft.protocol)?.placeholderUrl ?? "";
  const isVolcSeedance = preset?.supportsVolcAssets || draft.protocol === "volcengine-seedance";

  return (
    <form
      className="ms-editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="ms-editor-head">
        <div>
          <div className="ms-editor-title-row">
            <h3>{draft.displayName}</h3>
            <span className="ms-badge">{activeProtoLabel}</span>
            {draft.hasApiKey ? (
              <span className="ms-badge ms-badge-ok">
                {draft.usingEnvKey ? t("环境变量生效中") : t("已保存凭据")}
              </span>
            ) : (
              <span className="ms-badge ms-badge-muted">{t("未配置密钥")}</span>
            )}
          </div>
          {preset?.description && <p className="ms-editor-desc">{t(preset.description)}</p>}
        </div>
        <label className="ms-switch-row" title={t("启用或停用此提供商")}>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
          />
          <span>{draft.enabled ? t("已启用") : t("已停用")}</span>
        </label>
      </div>

      {draft.kind === "custom" && (
        <div className="ms-field">
          <label className="ms-field-label" htmlFor="ms-edit-display-name">{t("显示名称")}</label>
          <input
            id="ms-edit-display-name"
            type="text"
            className="ms-input"
            value={draft.displayName}
            onChange={(event) => onChange({ ...draft, displayName: event.target.value })}
          />
        </div>
      )}

      <div className="ms-field">
        <div className="ms-field-label-row">
          <label className="ms-field-label" htmlFor="ms-api-key">{t("API 密钥")}</label>
          {preset?.apiKeyEnv && (
            <span className="ms-env-tag">{t("环境变量")} {preset.apiKeyEnv}</span>
          )}
        </div>
        {showMaskedBar ? (
          <div className="ms-masked-key-wrap">
            <div className="ms-masked-key-box">
              <code>{draft.maskedApiKey}</code>
              <div className="ms-masked-key-actions">
                <button
                  type="button"
                  className="ms-link-btn"
                  onClick={() => setEditingKey(true)}
                >
                  {t("更换密钥")}
                </button>
                {saved && !draft.usingEnvKey && (
                  <button
                    type="button"
                    className="ms-link-btn ms-link-danger"
                    onClick={() => onChange({ ...draft, clearApiKey: true, hasApiKey: false, apiKeyInput: "" })}
                  >
                    {t("清除")}
                  </button>
                )}
              </div>
            </div>
            <p className="ms-key-saved-hint">
              {draft.usingEnvKey ? t("使用环境变量中的 API key。") : t("使用已保存的 API key。")}
            </p>
          </div>
        ) : (
          <div className="ms-secret-input-row">
            <input
              id="ms-api-key"
              type={showKeyText ? "text" : "password"}
              className="ms-input"
              placeholder={t("输入 API 密钥")}
              value={draft.apiKeyInput}
              autoComplete="off"
              onChange={(event) => onChange({ ...draft, apiKeyInput: event.target.value, clearApiKey: false })}
            />
            <button
              type="button"
              className="ms-btn ms-btn-ghost"
              onClick={() => setShowKeyText((v) => !v)}
            >
              {showKeyText ? t("隐藏") : t("显示")}
            </button>
            {editingKey && (
              <button
                type="button"
                className="ms-btn ms-btn-ghost"
                onClick={() => {
                  setEditingKey(false);
                  onChange({ ...draft, apiKeyInput: "", clearApiKey: false });
                }}
              >
                {t("取消")}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="ms-advanced-block">
        <button
          type="button"
          className="ms-collapse-toggle"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          <span aria-hidden>{advancedOpen ? "▾" : "▸"}</span>
          <span>{t("自定义设置")}</span>
        </button>

        {advancedOpen && (
          <div className="ms-advanced-body">
            <div className="ms-field">
              <label className="ms-field-label" htmlFor="ms-base-url">{t("API 地址")}</label>
              <input
                id="ms-base-url"
                type="text"
                className="ms-input"
                placeholder={basePlaceholder}
                value={draft.baseUrl}
                onChange={(event) => onChange({ ...draft, baseUrl: event.target.value })}
              />
              <p className="ms-field-note">
                {t("请填写兼容 {0} 协议的 API 地址。", [activeProtoLabel])}
              </p>
            </div>

            {protocolOptions.length > 1 && (
              <div className="ms-field">
                <label className="ms-field-label" htmlFor="ms-edit-protocol">{t("API 协议")}</label>
                <select
                  id="ms-edit-protocol"
                  className="ms-select"
                  value={draft.protocol}
                  onChange={(event) => onChange({ ...draft, protocol: event.target.value as ModelProtocol })}
                >
                  {protocolOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
                  ))}
                </select>
              </div>
            )}

            {draft.category === "llm" && (
              <div className="ms-field">
                <label className="ms-field-label" htmlFor="ms-retry-policy">{t("重试策略")}</label>
                <select
                  id="ms-retry-policy"
                  className="ms-select"
                  value={draft.retryPolicy}
                  onChange={(event) => onChange({ ...draft, retryPolicy: event.target.value as RetryPolicy })}
                >
                  {RETRY_POLICY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
                  ))}
                </select>
              </div>
            )}

            {draft.protocol === "gemini" && (
              <div className="ms-field">
                <label className="ms-field-label" htmlFor="ms-gemini-ver">{t("Gemini API 版本")}</label>
                <select
                  id="ms-gemini-ver"
                  className="ms-select"
                  value={draft.settings.geminiApiVersion ?? "v1beta"}
                  onChange={(event) => onChange({
                    ...draft,
                    settings: { ...draft.settings, geminiApiVersion: event.target.value as "v1" | "v1beta" },
                  })}
                >
                  <option value="v1beta">v1beta（{t("推荐")}）</option>
                  <option value="v1">v1</option>
                </select>
              </div>
            )}

            {draft.protocol === "openai-images" && (
              <div className="ms-field">
                <label className="ms-field-label" htmlFor="ms-edit-mode">{t("图片编辑请求格式")}</label>
                <select
                  id="ms-edit-mode"
                  className="ms-select"
                  value={draft.settings.openaiEditMode ?? "multipart"}
                  onChange={(event) => onChange({
                    ...draft,
                    settings: { ...draft.settings, openaiEditMode: event.target.value as "multipart" | "json" },
                  })}
                >
                  <option value="multipart">multipart/form-data（{t("OpenAI 官方标准")}）</option>
                  <option value="json">JSON（{t("兼容部分代理")}）</option>
                </select>
              </div>
            )}

            {isVolcSeedance && (
              <div className="ms-volc-assets-box">
                <div className="ms-volc-assets-head">
                  <strong>{t("火山素材库与 IAM 签名（可选）")}</strong>
                  <label className="ms-toggle-inline">
                    <input
                      type="checkbox"
                      checked={draft.settings.volcAssetEnabled === true}
                      onChange={(event) => onChange({
                        ...draft,
                        settings: { ...draft.settings, volcAssetEnabled: event.target.checked },
                      })}
                    />
                    <span>{t("启用素材库同步")}</span>
                  </label>
                </div>
                <div className="ms-two-col">
                  <div className="ms-field">
                    <label className="ms-field-label" htmlFor="ms-volc-ak">{t("Access Key (AK)")}</label>
                    {draft.hasAccessKey && !draft.clearExtraSecrets && !editingAk ? (
                      <div className="ms-masked-key-box">
                        <code>{draft.maskedAccessKey}</code>
                        <button type="button" className="ms-link-btn" onClick={() => setEditingAk(true)}>
                          {t("更换")}
                        </button>
                      </div>
                    ) : (
                      <input
                        id="ms-volc-ak"
                        type="text"
                        className="ms-input"
                        placeholder={t("输入火山 IAM Access Key")}
                        value={draft.accessKeyInput}
                        onChange={(event) => onChange({
                          ...draft, accessKeyInput: event.target.value, clearExtraSecrets: false,
                        })}
                      />
                    )}
                  </div>
                  <div className="ms-field">
                    <label className="ms-field-label" htmlFor="ms-volc-sk">{t("Secret Key (SK)")}</label>
                    {draft.hasSecretKey && !draft.clearExtraSecrets && !editingSk ? (
                      <div className="ms-masked-key-box">
                        <code>{draft.maskedSecretKey}</code>
                        <div className="ms-masked-key-actions">
                          <button type="button" className="ms-link-btn" onClick={() => setEditingSk(true)}>
                            {t("更换")}
                          </button>
                          <button
                            type="button"
                            className="ms-link-btn ms-link-danger"
                            onClick={() => onChange({
                              ...draft,
                              clearExtraSecrets: true,
                              hasAccessKey: false,
                              hasSecretKey: false,
                              accessKeyInput: "",
                              secretKeyInput: "",
                            })}
                          >
                            {t("清除")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <input
                        id="ms-volc-sk"
                        type="password"
                        className="ms-input"
                        placeholder={t("输入火山 IAM Secret Key")}
                        value={draft.secretKeyInput}
                        onChange={(event) => onChange({
                          ...draft, secretKeyInput: event.target.value, clearExtraSecrets: false,
                        })}
                      />
                    )}
                  </div>
                </div>
                <div className="ms-two-col">
                  <div className="ms-field">
                    <label className="ms-field-label" htmlFor="ms-volc-project">{t("素材项目名称")}</label>
                    <input
                      id="ms-volc-project"
                      type="text"
                      className="ms-input"
                      placeholder="default"
                      value={draft.settings.volcProjectName ?? ""}
                      onChange={(event) => onChange({
                        ...draft,
                        settings: { ...draft.settings, volcProjectName: event.target.value },
                      })}
                    />
                  </div>
                  <div className="ms-field">
                    <label className="ms-field-label" htmlFor="ms-volc-host">{t("素材库 Host")}</label>
                    <input
                      id="ms-volc-host"
                      type="text"
                      className="ms-input"
                      placeholder="ark.cn-beijing.volcengineapi.com"
                      value={draft.settings.volcAssetHost ?? ""}
                      onChange={(event) => onChange({
                        ...draft,
                        settings: { ...draft.settings, volcAssetHost: event.target.value },
                      })}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ModelCatalogEditor
        category={draft.category}
        models={draft.models}
        presetDefaultModels={preset?.defaultModels}
        onChange={(models) => onChange({ ...draft, models })}
      />

      {testResult && (
        <div className={`ms-banner ${testResult.ok ? "ms-banner-ok" : "ms-banner-error"}`} role="status">
          <span>{t(testResult.message)}</span>
          <small>{testResult.latencyMs} ms</small>
        </div>
      )}
      {savedNotice && <div className="ms-banner ms-banner-ok" role="status">{t(savedNotice)}</div>}
      {error && <div className="ms-banner ms-banner-error" role="alert">{t(error)}</div>}

      <div className="ms-editor-actions">
        <div className="ms-editor-actions-left">
          {onDelete && saved && (
            <button
              type="button"
              className="ms-btn ms-btn-danger"
              disabled={busy || testing}
              onClick={onDelete}
            >
              {draft.kind === "custom" ? t("删除提供商") : t("删除已保存配置")}
            </button>
          )}
        </div>
        <div className="ms-editor-actions-right">
          <button
            type="button"
            className="ms-btn ms-btn-secondary"
            disabled={busy || testing}
            onClick={onTest}
          >
            {testing ? t("测试中…") : t("测试连接")}
          </button>
          <button
            type="submit"
            className="ms-btn ms-btn-primary"
            disabled={busy || testing}
          >
            {busy ? t("保存中…") : t("保存配置")}
          </button>
        </div>
      </div>
    </form>
  );
}

interface CustomProviderCreatorProps {
  draft: CustomProviderDraft;
  busy: boolean;
  testing: boolean;
  error: string | null;
  testResult: TestProviderResult | null;
  onChange: (next: CustomProviderDraft) => void;
  onCreate: () => void;
  onTest: () => void;
}

export function CustomProviderCreator({
  draft,
  busy,
  testing,
  error,
  testResult,
  onChange,
  onCreate,
  onTest,
}: CustomProviderCreatorProps) {
  const { t } = useI18n();
  const [showKeyText, setShowKeyText] = useState(false);
  const protocolOptions = PROTOCOL_OPTIONS_BY_CATEGORY[draft.category];
  const currentProto = protocolOptions.find((opt) => opt.value === draft.protocol) ?? protocolOptions[0];

  return (
    <form
      className="ms-editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        onCreate();
      }}
    >
      <div className="ms-custom-intro">
        <p>{t("连接中转站、自部署服务或其他兼容当前分类协议的接口，需填写 API 地址、协议和模型。")}</p>
      </div>

      <div className="ms-field">
        <label className="ms-field-label" htmlFor="ms-custom-id">Provider ID</label>
        <input
          id="ms-custom-id"
          type="text"
          className="ms-input"
          placeholder="acme-gateway"
          value={draft.id}
          onChange={(event) => onChange({ ...draft, id: event.target.value })}
        />
        <p className="ms-field-note">{t("以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名。")}</p>
      </div>

      <div className="ms-field">
        <label className="ms-field-label" htmlFor="ms-custom-name">{t("显示名称")}</label>
        <input
          id="ms-custom-name"
          type="text"
          className="ms-input"
          placeholder={t("显示名称")}
          value={draft.displayName}
          onChange={(event) => onChange({ ...draft, displayName: event.target.value })}
        />
      </div>

      <div className="ms-field">
        <label className="ms-field-label" htmlFor="ms-custom-url">{t("API 地址")}</label>
        <input
          id="ms-custom-url"
          type="text"
          className="ms-input"
          placeholder={currentProto.placeholderUrl}
          value={draft.baseUrl}
          onChange={(event) => onChange({ ...draft, baseUrl: event.target.value })}
        />
      </div>

      <div className="ms-field">
        <label className="ms-field-label" htmlFor="ms-custom-protocol">{t("API 协议")}</label>
        <select
          id="ms-custom-protocol"
          className="ms-select"
          value={draft.protocol}
          onChange={(event) => onChange({ ...draft, protocol: event.target.value as ModelProtocol })}
        >
          {protocolOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
          ))}
        </select>
      </div>

      <div className="ms-field">
        <label className="ms-field-label" htmlFor="ms-custom-key">{t("API 密钥")}</label>
        <div className="ms-secret-input-row">
          <input
            id="ms-custom-key"
            type={showKeyText ? "text" : "password"}
            className="ms-input"
            placeholder={t("输入 API 密钥")}
            value={draft.apiKey}
            autoComplete="off"
            onChange={(event) => onChange({ ...draft, apiKey: event.target.value })}
          />
          <button
            type="button"
            className="ms-btn ms-btn-ghost"
            onClick={() => setShowKeyText((v) => !v)}
          >
            {showKeyText ? t("隐藏") : t("显示")}
          </button>
        </div>
      </div>

      {draft.category === "llm" && (
        <div className="ms-field">
          <label className="ms-field-label" htmlFor="ms-custom-retry">{t("重试策略")}</label>
          <select
            id="ms-custom-retry"
            className="ms-select"
            value={draft.retryPolicy}
            onChange={(event) => onChange({ ...draft, retryPolicy: event.target.value as RetryPolicy })}
          >
            {RETRY_POLICY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
            ))}
          </select>
        </div>
      )}

      <ModelCatalogEditor
        category={draft.category}
        models={draft.models}
        onChange={(models) => onChange({ ...draft, models })}
      />

      {testResult && (
        <div className={`ms-banner ${testResult.ok ? "ms-banner-ok" : "ms-banner-error"}`} role="status">
          <span>{t(testResult.message)}</span>
          <small>{testResult.latencyMs} ms</small>
        </div>
      )}
      {error && <div className="ms-banner ms-banner-error" role="alert">{t(error)}</div>}

      <div className="ms-editor-actions">
        <span />
        <div className="ms-editor-actions-right">
          <button
            type="button"
            className="ms-btn ms-btn-secondary"
            disabled={busy || testing}
            onClick={onTest}
          >
            {testing ? t("测试中…") : t("测试连接")}
          </button>
          <button
            type="submit"
            className="ms-btn ms-btn-primary"
            disabled={busy || testing}
          >
            {busy ? t("添加中…") : t("添加自定义模型 API")}
          </button>
        </div>
      </div>
    </form>
  );
}
