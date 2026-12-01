import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  comicBaseStyleOptions, comicColorMoodOptions,
  type ComicBaseStyle, type ComicColorMood, type ComicCustomStyle, type ComicMedia, type ComicStyleProfile,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { comicDramaApi } from "./api.js";
import { comicLibraryApi } from "./library-api.js";
import { libraryError, MediaPreview } from "./LibraryParts.js";

const ACCEPTED_IMAGES = "image/jpeg,image/png,image/webp";

export function CustomStyleDialog({
  style,
  initialDescription = "",
  initialProfile,
  initialReferenceMedia = null,
  close,
  saved,
}: {
  style?: ComicCustomStyle;
  initialDescription?: string;
  initialProfile?: ComicStyleProfile | null;
  initialReferenceMedia?: ComicMedia | null;
  close: () => void;
  saved: (customStyle: ComicCustomStyle) => void;
}) {
  const { t, locale } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(style?.name ?? "");
  const [description, setDescription] = useState(style?.description ?? initialDescription);
  const [prevDescription, setPrevDescription] = useState<string | null>(null);
  const [baseStyle, setBaseStyle] = useState<ComicBaseStyle | null>(
    style?.styleProfile.baseStyle ?? initialProfile?.baseStyle ?? null,
  );
  const [colorMood, setColorMood] = useState<ComicColorMood | null>(
    style?.styleProfile.colorMood ?? initialProfile?.colorMood ?? null,
  );
  const [refMedia, setRefMedia] = useState<ComicMedia | null>(
    style?.referenceMedia ?? initialReferenceMedia,
  );
  const [busy, setBusy] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element?.open) element?.showModal();
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setError("");
    try {
      const uploaded = await comicLibraryApi.uploadStyleReferenceMedia(file, AbortSignal.timeout(30_000));
      setRefMedia(uploaded);
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setUploading(false);
    }
  };

  const handlePolish = async () => {
    const raw = description.trim();
    if (!raw || polishing || busy) return;
    setPolishing(true);
    setError("");
    try {
      const res = await comicDramaApi.polishStyleDescription({
        description: raw,
        styleProfile: {
          mode: "custom",
          baseStyle,
          colorMood,
          customDescription: raw,
        },
        language: locale,
      }, AbortSignal.timeout(30_000));
      setPrevDescription(description);
      setDescription(res.description);
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setPolishing(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy || uploading || polishing) return;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    if (!trimmedName) {
      setError("请填写风格名称");
      return;
    }
    if (!trimmedDesc && !refMedia && !baseStyle) {
      setError("请至少填写风格描述、上传参考图或选择基础风格");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const profile: ComicStyleProfile = {
        mode: "custom",
        baseStyle,
        artStyle: initialProfile?.artStyle ?? style?.styleProfile.artStyle ?? null,
        renderingTechnique: initialProfile?.renderingTechnique ?? style?.styleProfile.renderingTechnique ?? null,
        genre: initialProfile?.genre ?? style?.styleProfile.genre ?? null,
        colorMood,
        ...(trimmedDesc ? { customDescription: trimmedDesc } : {}),
      };
      const payload = {
        name: trimmedName,
        description: trimmedDesc,
        styleProfile: profile,
        referenceMediaId: refMedia?.id ?? null,
      };
      const result = style
        ? await comicLibraryApi.updateCustomStyle(style.id, payload)
        : await comicLibraryApi.createCustomStyle(payload);
      saved(result);
      close();
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="comic-dialog comic-custom-style-dialog"
      aria-labelledby="comic-custom-style-title"
      onCancel={event => {
        event.preventDefault();
        if (!busy && !uploading && !polishing) close();
      }}
    >
      <form onSubmit={handleSubmit}>
        <h2 id="comic-custom-style-title">{t(style ? "编辑自定义风格" : "新建自定义风格")}</h2>
        <p className="comic-dialog-lead">
          {t("上传全剧统一美术参考图或填写画面风格描述，保存后可跨剧复用。")}
        </p>
        <fieldset disabled={busy}>
          <label>
            {t("风格名称")}
            <input
              name="customStyleName"
              required
              maxLength={120}
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder={t("例如：暗黑国风电影 / 复古港风胶片")}
              autoFocus
            />
          </label>
          <div className="comic-custom-style-desc-head">
            <span>{t("风格描述（渲染、光影、材质与色调）")}</span>
            <div className="comic-actions">
              {prevDescription !== null && (
                <button
                  type="button"
                  disabled={polishing}
                  onClick={() => {
                    setDescription(prevDescription);
                    setPrevDescription(null);
                  }}
                >
                  {t("撤销润色")}
                </button>
              )}
              <button
                type="button"
                disabled={!description.trim() || polishing}
                onClick={() => void handlePolish()}
              >
                {t(polishing ? "AI 润色中…" : "AI 润色为专业画面描述")}
              </button>
            </div>
          </div>
          <textarea
            name="customStyleDescription"
            maxLength={500}
            rows={4}
            value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder={t("例如：35mm 胶片质感，低饱和青橙色调，柔和丁达尔逆光，细腻皮肤纹理与浅景深")}
          />

          <div className="comic-style-dim-group">
            <span>{t("基础风格（可选，用于视频动态连贯）")}</span>
            <div className="comic-style-pills">
              <button
                type="button"
                className="comic-style-pill"
                aria-pressed={baseStyle === null}
                onClick={() => setBaseStyle(null)}
              >
                {t("不限")}
              </button>
              {comicBaseStyleOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={baseStyle === opt.key}
                  onClick={() => setBaseStyle(opt.key)}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-dim-group">
            <span>{t("色彩氛围（可选）")}</span>
            <div className="comic-style-pills">
              <button
                type="button"
                className="comic-style-pill"
                aria-pressed={colorMood === null}
                onClick={() => setColorMood(null)}
              >
                {t("不限")}
              </button>
              {comicColorMoodOptions.map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className="comic-style-pill"
                  aria-pressed={colorMood === opt.key}
                  onClick={() => setColorMood(opt.key)}
                >
                  {opt.labels[locale]}
                </button>
              ))}
            </div>
          </div>

          <div className="comic-style-ref-bar">
            <div className="comic-style-ref-info">
              <strong>{t("风格参考图")}</strong>
              <small>{t(refMedia ? "已绑定风格参考图" : "可上传 1 张参考图统一色调与画风")}</small>
            </div>
            <div className="comic-actions">
              <label className="comic-file-button">
                {t(uploading ? "上传中…" : refMedia ? "更换参考图" : "上传参考图")}
                <input
                  type="file"
                  accept={ACCEPTED_IMAGES}
                  disabled={uploading || busy}
                  hidden
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleUpload(file);
                  }}
                />
              </label>
              {refMedia && (
                <button type="button" disabled={uploading} onClick={() => setRefMedia(null)}>
                  {t("移除参考图")}
                </button>
              )}
            </div>
          </div>
          {refMedia && (
            <div className="comic-style-ref-preview">
              <MediaPreview media={refMedia} title={name || t("风格参考图")} openOriginal />
            </div>
          )}

          {error && <p className="comic-error" role="alert">{t(error)}</p>}
          <div className="comic-actions">
            <button type="button" onClick={close}>{t("取消")}</button>
            <button className="primary" type="submit" disabled={uploading || polishing}>
              {t(style ? "保存修改" : "保存并选用")}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
