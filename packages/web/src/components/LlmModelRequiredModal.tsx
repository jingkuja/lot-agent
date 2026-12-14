import { useI18n } from "../i18n/index.js";

export const LLM_MODEL_REQUIRED_MESSAGE = "尚未配置 LLM 模型，请点击左下角「模型设置」检查模型与 API 密钥配置。";

interface LlmModelRequiredModalProps {
  title: string;
  onClose: () => void;
  onOpenModelSettings?: () => void;
}

export function LlmModelRequiredModal({ title, onClose, onOpenModelSettings }: LlmModelRequiredModalProps) {
  const { t } = useI18n();
  return (
    <div className="account-dialog-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="account-dialog llm-model-required-modal" role="dialog" aria-modal="true" aria-labelledby="llm-model-required-title">
        <header className="account-dialog-head">
          <span>
            <h2 id="llm-model-required-title">{t(title)}</h2>
            <p>{t("模型配置")}</p>
          </span>
          <button type="button" onClick={onClose} aria-label={t("关闭提示")}>×</button>
        </header>
        <div className="llm-model-required-body">
          <strong className="llm-model-required-heading">{t("没有获取到 LLM 模型")}</strong>
          <p className="llm-model-required-hint">{t(LLM_MODEL_REQUIRED_MESSAGE)}</p>
          <div className="llm-model-required-actions">
            {onOpenModelSettings && (
              <button
                type="button"
                className="confirm-dialog-btn primary"
                onClick={() => {
                  onClose();
                  onOpenModelSettings();
                }}
              >
                {t("前往模型设置")}
              </button>
            )}
            <button type="button" className={onOpenModelSettings ? "confirm-dialog-btn" : "confirm-dialog-btn primary"} onClick={onClose}>
              {t("知道了")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
