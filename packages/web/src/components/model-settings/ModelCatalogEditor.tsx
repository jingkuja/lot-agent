import type { ModelCategory, ProviderModelEntry } from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { defaultRoleForCategory, isSameModelCatalog } from "./metadata.js";

interface ModelCatalogEditorProps {
  category: ModelCategory;
  models: ProviderModelEntry[];
  presetDefaultModels?: ProviderModelEntry[];
  onChange: (next: ProviderModelEntry[]) => void;
}

export function ModelCatalogEditor({
  category,
  models,
  presetDefaultModels,
  onChange,
}: ModelCatalogEditorProps) {
  const { t } = useI18n();
  const usingDefaults = Boolean(presetDefaultModels && isSameModelCatalog(models, presetDefaultModels));

  const updateRow = (index: number, patch: Partial<ProviderModelEntry>) => {
    onChange(models.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const moveRow = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    const copy = [...models];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(copy);
  };

  const removeRow = (index: number) => {
    onChange(models.filter((_, idx) => idx !== index));
  };

  const addRow = () => {
    onChange([
      ...models,
      { id: "", label: "", enabled: true, role: defaultRoleForCategory(category) },
    ]);
  };

  return (
    <div className="ms-catalog-section">
      <div className="ms-catalog-head">
        <div>
          <label className="ms-field-label">{t("模型目录")}</label>
          <p className="ms-field-note">
            {usingDefaults ? t("正在使用适配器默认模型") : t("已自定义模型列表，按顺序优先展示")}
          </p>
        </div>
        {presetDefaultModels && !usingDefaults && (
          <button
            type="button"
            className="ms-link-btn"
            onClick={() => onChange(presetDefaultModels.map((item) => ({ ...item })))}
          >
            {t("恢复默认模型")}
          </button>
        )}
      </div>

      <div className="ms-catalog-rows">
        {models.map((item, index) => (
          <div key={index} className="ms-catalog-row">
            <div className="ms-catalog-order" aria-label={t("排序")}>
              <span className="ms-drag-handle" aria-hidden>≡</span>
              <button
                type="button"
                className="ms-icon-mini"
                disabled={index === 0}
                onClick={() => moveRow(index, -1)}
                title={t("上移")}
                aria-label={t("上移模型")}
              >
                ↑
              </button>
              <button
                type="button"
                className="ms-icon-mini"
                disabled={index === models.length - 1}
                onClick={() => moveRow(index, 1)}
                title={t("下移")}
                aria-label={t("下移模型")}
              >
                ↓
              </button>
            </div>
            <input
              type="text"
              className="ms-input ms-catalog-id"
              placeholder={t("模型 ID（如 gpt-4.1）")}
              value={item.id}
              aria-label={t("模型 ID")}
              onChange={(event) => updateRow(index, { id: event.target.value })}
            />
            <input
              type="text"
              className="ms-input ms-catalog-label"
              placeholder={t("显示名称（可选）")}
              value={item.label ?? ""}
              aria-label={t("模型显示名称")}
              onChange={(event) => updateRow(index, { label: event.target.value })}
            />
            <label className="ms-toggle-inline" title={t("启用此模型")}>
              <input
                type="checkbox"
                checked={item.enabled !== false}
                onChange={(event) => updateRow(index, { enabled: event.target.checked })}
              />
              <span>{t("启用")}</span>
            </label>
            <button
              type="button"
              className="ms-icon-danger"
              onClick={() => removeRow(index)}
              title={t("移除模型")}
              aria-label={t("移除模型")}
            >
              🗑
            </button>
          </div>
        ))}
      </div>

      <button type="button" className="ms-btn ms-btn-secondary ms-add-model-btn" onClick={addRow}>
        + {t("添加模型")}
      </button>
    </div>
  );
}
