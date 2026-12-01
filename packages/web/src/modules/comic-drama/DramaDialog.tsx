import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  comicVideoOptions, selectComicVideoModel,
  type ComicDrama, type ComicDramaCreateInput, type ComicDramaSeriesInput, type ComicDramaUpdateInput,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { ComicStylePicker, type ComicStyleSelection } from "./ComicStylePicker.js";
import type { ComicDramaModel } from "./SeriesDialog.js";
import { comicLibraryApi } from "./library-api.js";

export function DramaDialog({
  drama, models, close, save, error, focusVideoModel = false,
}: {
  drama?: ComicDrama;
  models: readonly ComicDramaModel[];
  close: () => void;
  save: (fields: ComicDramaCreateInput | ComicDramaUpdateInput) => Promise<boolean>;
  error: string | null;
  focusVideoModel?: boolean;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [styleSelection, setStyleSelection] = useState<ComicStyleSelection>({
    styleKey: drama?.styleKey ?? "thick_painting",
    styleProfile: drama?.styleProfile ?? null,
    styleReferenceMediaId: drama?.styleReferenceMediaId ?? null,
    styleReferenceMedia: drama?.styleReferenceMedia ?? null,
  });
  const [syncStyleToEpisodes, setSyncStyleToEpisodes] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<ComicDramaSeriesInput["aspectRatio"]>(drama?.aspectRatio ?? "9:16");
  const [videoModel, setVideoModel] = useState(drama?.videoModel ?? selectComicVideoModel(models) ?? "");
  const [preferredVideo, setPreferredVideo] = useState<string | null>(null);
  const videoTouched = useRef(false);
  const available = comicVideoOptions(models, videoModel);
  const modelChanged = !!drama && (videoModel || null) !== drama.videoModel;
  const styleChanged = !!drama && (
    styleSelection.styleKey !== drama.styleKey
    || JSON.stringify(styleSelection.styleProfile ?? null) !== JSON.stringify(drama.styleProfile ?? null)
    || (styleSelection.styleReferenceMediaId ?? null) !== (drama.styleReferenceMediaId ?? null)
  );

  useEffect(() => {
    const element = dialog.current;
    if (!element?.open) element?.showModal();
    if (focusVideoModel) element?.querySelector<HTMLSelectElement>('select[name="videoModel"]')?.focus();
  }, [focusVideoModel]);
  useEffect(() => {
    if (drama) return;
    const controller = new AbortController();
    void comicLibraryApi.settings(controller.signal).then(data => {
      if (!controller.signal.aborted) setPreferredVideo(data.preferences.defaultVideoModel ?? null);
    }).catch(() => {});
    return () => controller.abort();
  }, [drama]);
  useEffect(() => {
    if (!drama && !videoTouched.current) setVideoModel(selectComicVideoModel(models, preferredVideo) ?? "");
  }, [drama, models, preferredVideo]);

  const chooseVideoModel = (id: string) => {
    videoTouched.current = true;
    setVideoModel(id);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(true);
    try {
      const payload = drama
        ? {
          title: get("title"),
          synopsis: get("synopsis"),
          styleKey: styleSelection.styleKey,
          styleProfile: styleSelection.styleProfile,
          styleReferenceMediaId: styleSelection.styleReferenceMediaId,
          ...(styleChanged && syncStyleToEpisodes ? { syncStyleToEpisodes: true } : {}),
          aspectRatio,
          videoModel: videoModel || null,
          expectedRevision: drama.revision,
        }
        : {
          title: get("title"),
          synopsis: get("synopsis"),
          styleKey: styleSelection.styleKey,
          styleProfile: styleSelection.styleProfile,
          styleReferenceMediaId: styleSelection.styleReferenceMediaId,
          aspectRatio,
          videoModel: videoModel || null,
          createFirstEpisode: false,
        };
      if (await save(payload)) close();
    } finally { setBusy(false); }
  }

  return (
    <dialog ref={dialog} className={`comic-dialog${focusVideoModel ? "" : " comic-dialog--wide"}`} aria-labelledby="comic-drama-dialog-title"
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={submit}>
        <h2 id="comic-drama-dialog-title">{t(focusVideoModel ? "更换默认视频模型" : drama ? "编辑整部剧集" : "新建新剧")}</h2>
        {!drama && (
          <p className="comic-dialog-lead">
            {t("先创建整部剧，定好大纲、角色和剧本后，再从第 1 集开始创建分集与分镜。")}
          </p>
        )}
        <fieldset disabled={busy}>
          <label>{t("剧名")}
            <input name="title" required maxLength={120} defaultValue={drama?.title}
              placeholder={t("例如：雨夜便利店")} autoFocus={!focusVideoModel} />
          </label>
          <label>{t("一句话简介（可选）")}
            <textarea name="synopsis" maxLength={2000} defaultValue={drama?.synopsis} rows={2}
              placeholder={t("简短概括题材与核心看点，创建后可编写完整大纲")} />
          </label>
          {!focusVideoModel && (
            <div className="comic-style-field">
              <span className="comic-field-label">{t("默认画风")}</span>
              <ComicStylePicker value={styleSelection} onChange={setStyleSelection} />
              {styleChanged && (
                <label className="comic-sequel-option">
                  <input
                    type="checkbox"
                    checked={syncStyleToEpisodes}
                    onChange={event => setSyncStyleToEpisodes(event.target.checked)}
                  />
                  {t("同步画风与参考图到本剧所有未归档分集（覆盖单集微调）")}
                </label>
              )}
            </div>
          )}
          <div className="comic-fields">
            <label>{t("默认画幅")}
              <select name="aspectRatio" value={aspectRatio}
                onChange={event => setAspectRatio(event.target.value as ComicDramaSeriesInput["aspectRatio"])}>
                <option>9:16</option><option>16:9</option><option>1:1</option>
              </select>
            </label>
            <label>{t("默认视频模型")}
              <select name="videoModel" value={videoModel} onChange={event => chooseVideoModel(event.target.value)}>
                {(drama ? !drama.videoModel : !available.length) && (
                  <option value="">{t(drama ? "稍后选择" : "沿用默认视频模型")}</option>
                )}
                {drama?.videoModel && !available.some(model => model.id === drama.videoModel) && (
                  <option value={drama.videoModel}>{drama.videoModel}</option>
                )}
                {available.map(model => <option key={model.id} value={model.id}>{t(model.label)}</option>)}
              </select>
            </label>
          </div>
          {(focusVideoModel || modelChanged) && <p className="comic-safe-hint">{t("默认视频模型用于新建分集。已创建的分集可在本集单独更换模型。")}</p>}
          {(focusVideoModel || modelChanged) && <p className="comic-compat-box" role="status">{t("更换视频模型后，画面风格可能不连贯。")}</p>}
          {focusVideoModel && !available.some(model => model.id !== drama?.videoModel) && (
            <p className="comic-safe-hint">{t("当前账号没有其他可用的视频模型。")}</p>
          )}
          {error && <p className="comic-error" role="alert">{error}</p>}
          <div className="comic-actions">
            <button type="button" onClick={close}>{t("取消")}</button>
            <button className="primary" type="submit" disabled={focusVideoModel && !modelChanged}>{t(drama ? "保存" : "创建新剧")}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
