import type { ModelCategory, ModelDefaultScene, ModelSettingsSnapshot } from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { CATEGORIES, SCENE_META, collectSceneModelOptions } from "./metadata.js";

interface DefaultsSectionProps {
  category: ModelCategory;
  snapshot: ModelSettingsSnapshot;
  savingScene: ModelDefaultScene | null;
  savedScene: ModelDefaultScene | null;
  error: string | null;
  onChange: (scene: ModelDefaultScene, providerId: string | null, modelId: string) => void;
}

export function DefaultsSection({
  category,
  snapshot,
  savingScene,
  savedScene,
  error,
  onChange,
}: DefaultsSectionProps) {
  const { t } = useI18n();
  const meta = CATEGORIES.find((item) => item.id === category);
  if (!meta) return null;

  return (
    <section className="ms-defaults-card" aria-label={t("默认场景绑定")}>
      <div className="ms-defaults-head">
        <strong>{t("默认场景模型")}</strong>
        <small>{t("为不同业务环节指定首选模型，未指定时自动选用第一个已配置模型。")}</small>
      </div>
      {error && <p className="ms-banner ms-banner-error" role="alert">{t(error)}</p>}
      <div className="ms-defaults-grid">
        {meta.scenes.map((scene) => {
          const info = SCENE_META[scene];
          const binding = snapshot.defaults[scene] ?? { providerId: null, modelId: "" };
          const options = collectSceneModelOptions(snapshot.providers, category, scene);
          const currentValue = binding.providerId && binding.modelId
            ? `${binding.providerId}::${binding.modelId}`
            : "";

          return (
            <label key={scene} className="ms-default-row">
              <span className="ms-default-copy">
                <strong>{t(info.label)}</strong>
                <small>{t(info.hint)}</small>
              </span>
              <span className="ms-default-control">
                <select
                  className="ms-select"
                  value={currentValue}
                  disabled={savingScene === scene}
                  aria-label={t(info.label)}
                  onChange={(event) => {
                    const raw = event.target.value;
                    if (!raw) {
                      onChange(scene, null, "");
                      return;
                    }
                    const [providerId, ...rest] = raw.split("::");
                    onChange(scene, providerId, rest.join("::"));
                  }}
                >
                  <option value="">{t("自动选择（优先首个可用模型）")}</option>
                  {options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {savedScene === scene && (
                  <span className="ms-inline-saved">{t("已保存")}</span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
