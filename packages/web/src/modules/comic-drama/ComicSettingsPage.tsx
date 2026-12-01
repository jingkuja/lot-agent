import { useEffect, useState } from "react";
import {
  comicImageOptions, comicStyleDefinition, comicVideoOptions, selectComicImageModel, selectComicVideoModel,
  type ComicCustomStyle, type ComicUserPreferences, type ComicUserSettings,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { CustomStyleDialog } from "./CustomStyleDialog.js";
import { DictionarySettings } from "./DictionarySettings.js";
import { comicLibraryApi } from "./library-api.js";
import { libraryError, MediaPreview, useComicChoices } from "./LibraryParts.js";
import type { ComicDramaModel } from "./SeriesDialog.js";

const images = "image/jpeg,image/png,image/webp";

export function ComicSettingsPage({
  videoModels,
  imageModels = [],
}: {
  videoModels: readonly ComicDramaModel[];
  imageModels?: readonly ComicDramaModel[];
}) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<"styles" | "models" | "dictionary">("styles");
  const [settings, setSettings] = useState<ComicUserSettings | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [customStyleDialog, setCustomStyleDialog] = useState<ComicCustomStyle | "create" | null>(null);
  const styles = useComicChoices("style", refresh);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void comicLibraryApi.settings(controller.signal).then(data => {
      if (!controller.signal.aborted) setSettings(data);
    }).catch(reason => { if (!controller.signal.aborted) setError(libraryError(reason)); });
    return () => controller.abort();
  }, [refresh]);

  const [prefs, setPrefs] = useState<ComicUserPreferences>({});
  const eligibleVideos = comicVideoOptions(videoModels, prefs.defaultVideoModel);
  const eligibleImages = comicImageOptions(imageModels);
  const selectedVideo = selectComicVideoModel(videoModels, prefs.defaultVideoModel) ?? "";
  const selectedImage = selectComicImageModel(imageModels, prefs.defaultImageModel);
  useEffect(() => {
    if (settings) setPrefs(settings.preferences);
  }, [settings]);

  const saveModels = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await comicLibraryApi.updateSettings({
        defaultVideoModel: selectedVideo || null,
        ...(selectedImage ? { defaultImageModel: selectedImage } : {}),
      });
      setPrefs(next);
      setSettings(cur => cur ? { ...cur, preferences: next } : cur);
      setNotice("默认模型设置已保存");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  const uploadStyleRef = async (styleKey: string, file: File) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const preset = await comicLibraryApi.uploadStyleReference(styleKey, file, AbortSignal.timeout(30_000));
      setSettings(cur => cur ? {
        ...cur,
        stylePresets: [...cur.stylePresets.filter(item => item.styleKey !== styleKey), preset],
      } : cur);
      setNotice("画风参考图已更新");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeStyleRef = async (styleKey: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      await comicLibraryApi.removeStyleReference(styleKey);
      setSettings(cur => cur ? {
        ...cur,
        stylePresets: cur.stylePresets.filter(item => item.styleKey !== styleKey),
      } : cur);
      setNotice("已移除画风参考图");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  const uploadCustomStyleRef = async (id: string, file: File) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const updated = await comicLibraryApi.uploadCustomStyleReference(id, file, AbortSignal.timeout(30_000));
      setSettings(cur => cur ? {
        ...cur,
        customStyles: (cur.customStyles ?? []).map(item => item.id === id ? updated : item),
      } : cur);
      setNotice("自定义风格参考图已更新");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  const removeCustomStyleRef = async (id: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const updated = await comicLibraryApi.removeCustomStyleReference(id);
      setSettings(cur => cur ? {
        ...cur,
        customStyles: (cur.customStyles ?? []).map(item => item.id === id ? updated : item),
      } : cur);
      setNotice("已移除自定义风格参考图");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  const deleteCustomStyle = async (entry: ComicCustomStyle) => {
    if (!window.confirm(t("删除自定义风格「{0}」？已使用该风格的剧目会保留现有画面描述。", [entry.name]))) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await comicLibraryApi.deleteCustomStyle(entry.id);
      setSettings(cur => cur ? {
        ...cur,
        customStyles: (cur.customStyles ?? []).filter(item => item.id !== entry.id),
      } : cur);
      setNotice("已删除自定义风格");
    } catch (reason) {
      setError(libraryError(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="comic-heading"><h1>{t("设置")}</h1></header>
      <nav className="comic-steps" aria-label={t("设置")}>
        <button type="button" aria-pressed={tab === "styles"} onClick={() => setTab("styles")}>{t("画风预设")}</button>
        <button type="button" aria-pressed={tab === "models"} onClick={() => setTab("models")}>{t("默认模型")}</button>
        <button type="button" aria-pressed={tab === "dictionary"} onClick={() => setTab("dictionary")}>{t("数据字典")}</button>
      </nav>
      {error && <p className="comic-error" role="alert">{t(error)}</p>}
      {notice && <p className="comic-generation-note" role="status">{t(notice)}</p>}

      {tab === "styles" && (
        <>
          <section className="comic-edit-card">
            <header>
              <h2>{t("我的自定义风格")}</h2>
              <button type="button" className="primary" onClick={() => setCustomStyleDialog("create")}>
                ＋ {t("新建自定义风格")}
              </button>
            </header>
            <p className="comic-generation-note">
              {t("创建不局限于系统预设的专属画风，支持上传参考图、填写风格描述并跨剧复用。")}
            </p>
            {(settings?.customStyles ?? []).length === 0 ? (
              <div className="comic-empty">{t("暂无自定义风格，点击右上角创建")}</div>
            ) : (
              <div className="comic-custom-style-grid">
                {(settings?.customStyles ?? []).map(entry => (
                  <article className="comic-custom-style-card" key={entry.id}>
                    {entry.referenceMedia ? (
                      <MediaPreview media={entry.referenceMedia} title={entry.name} openOriginal />
                    ) : (
                      <div className="comic-media-well comic-character-initial" aria-hidden="true">
                        {entry.name.slice(0, 2)}
                      </div>
                    )}
                    <strong>{entry.name}</strong>
                    {entry.description && <small>{entry.description}</small>}
                    <div className="comic-actions">
                      <button type="button" disabled={busy} onClick={() => setCustomStyleDialog(entry)}>
                        {t("编辑")}
                      </button>
                      <label className="comic-file-button">
                        {t(entry.referenceMedia ? "更换参考图" : "上传参考图")}
                        <input
                          type="file"
                          accept={images}
                          disabled={busy}
                          hidden
                          onChange={event => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadCustomStyleRef(entry.id, file);
                          }}
                        />
                      </label>
                      {entry.referenceMedia && (
                        <button type="button" disabled={busy} onClick={() => void removeCustomStyleRef(entry.id)}>
                          {t("移除参考图")}
                        </button>
                      )}
                      <button type="button" disabled={busy} onClick={() => void deleteCustomStyle(entry)}>
                        {t("删除")}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
          <section className="comic-edit-card">
            <header>
              <h2>{t("画风预设与参考图")}</h2>
              <button type="button" onClick={() => setTab("dictionary")}>{t("管理画风字典")}</button>
            </header>
            <p className="comic-generation-note">{t("所选画风的参考图可用于角色图、素材图、分镜首帧和直接参考生成视频。")}</p>
            <div className="comic-library-grid">
              {styles.filter(entry => !entry.inactive).map(entry => {
                const bound = settings?.stylePresets.find(item => item.styleKey === entry.key);
                const genres = entry.system && comicStyleDefinition(entry.key)?.genres[locale];
                return (
                  <article className="comic-library-card" key={entry.key}>
                    {bound ? <MediaPreview media={bound.media} title={entry.labels[locale]} openOriginal /> : (
                      <div className="comic-media-well comic-character-initial" aria-hidden="true">{entry.labels[locale].slice(0, 2)}</div>
                    )}
                    <strong>{entry.labels[locale]}</strong>
                    {genres && <small>{t("适用题材")} · {genres}</small>}
                    <small><code>{entry.key}</code> · {bound ? t("已绑定参考图") : t("未绑定参考图")}</small>
                    <div className="comic-actions">
                      <label className="comic-file-button">
                        {t(bound ? "更换参考图" : "上传参考图")}
                        <input type="file" accept={images} disabled={busy} hidden onChange={event => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void uploadStyleRef(entry.key, file);
                        }} />
                      </label>
                      {bound && (
                        <button type="button" disabled={busy} onClick={() => void removeStyleRef(entry.key)}>{t("移除参考图")}</button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
          {customStyleDialog && (
            <CustomStyleDialog
              style={customStyleDialog === "create" ? undefined : customStyleDialog}
              close={() => setCustomStyleDialog(null)}
              saved={saved => {
                setSettings(cur => {
                  const list = cur?.customStyles ?? [];
                  const next = [saved, ...list.filter(item => item.id !== saved.id)];
                  return cur ? { ...cur, customStyles: next } : cur;
                });
                setNotice(customStyleDialog === "create" ? "已创建自定义风格" : "已保存自定义风格");
              }}
            />
          )}
        </>
      )}

      {tab === "models" && (
        <section className="comic-edit-card comic-settings-models">
          <header><h2>{t("默认模型设置")}</h2></header>
          <p className="comic-generation-note">
            {t("视频默认模型用于新建剧集，图片档位用于角色造型、分镜首帧和图片素材。导演文字模型由系统自动选择。")}
          </p>
          <fieldset className="comic-clip-fields" disabled={busy || !settings}>
            <div className="comic-fields">
              <label>
                {t("默认视频模型")}
                <select value={selectedVideo} disabled={!eligibleVideos.length}
                  onChange={event => setPrefs(cur => ({ ...cur, defaultVideoModel: event.target.value || null }))}>
                  {!eligibleVideos.length && <option value="">{t("沿用系统默认")}</option>}
                  {eligibleVideos.map(model => <option key={model.id} value={model.id}>{t(model.label)}</option>)}
                </select>
              </label>
              <label>
                {t("默认图片模型")}
                <select value={selectedImage ?? ""} disabled={!eligibleImages.length}
                  onChange={event => setPrefs(cur => ({ ...cur, defaultImageModel: event.target.value || null }))}>
                  {!eligibleImages.length && <option value="">{t("当前账号没有可用的漫剧图片模型")}</option>}
                  {eligibleImages.map(model => <option key={model.id} value={model.id}>{t(model.label)}</option>)}
                </select>
              </label>
            </div>
            <div className="comic-actions">
              <button type="button" className="primary" onClick={() => void saveModels()}>{t("保存设置")}</button>
              <button type="button" onClick={() => setRefresh(v => v + 1)}>{t("重新读取")}</button>
            </div>
          </fieldset>
        </section>
      )}

      {tab === "dictionary" && <DictionarySettings />}
    </>
  );
}
