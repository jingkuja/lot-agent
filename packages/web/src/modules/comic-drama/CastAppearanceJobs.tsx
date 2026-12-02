import { useCallback, useEffect, useState } from "react";
import type { ComicCastAsset } from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import type { CharacterImageUploadResult } from "./CharacterImageDialogs.js";
import { comicGenerationApi } from "./generation-api.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { MediaOriginalDialog, useComicChoices } from "./LibraryParts.js";

export function CastAppearanceJobs({ characterId, outfitId, requestId, upload, lockedAssets, disabled, onReady, onUseLatest, useDisabled }: {
  characterId: string;
  outfitId: string;
  requestId?: string;
  upload?: CharacterImageUploadResult;
  lockedAssets?: ComicCastAsset[];
  disabled: boolean;
  onReady: () => void;
  onUseLatest?: () => void;
  useDisabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const slots = useComicChoices("slot");
  const [preview, setPreview] = useState<{ id: string; label: string } | null>(null);
  const load = useCallback(async (signal: AbortSignal) => (await comicGenerationApi.characterTakes(characterId, signal)).filter(take =>
    take.characterTarget?.kind === "slot" && take.characterTarget.outfitId === outfitId), [characterId, outfitId]);
  const history = useGenerationHistory(load, 5_000, requestId, { shouldPoll: hasActiveComicTakes });
  const latestReady = history.current?.find(take => take.state === "ready")?.id;
  useEffect(() => {
    if (latestReady) onReady();
  }, [latestReady, onReady]);

  const isLocked = (mediaId: string | null) => lockedAssets?.some(asset => asset.media.id === mediaId);
  const takes = history.current?.filter(take => {
    if (take.state === "ready") return take.requestId === requestId && !isLocked(take.mediaId);
    return take.requestId === requestId || ["pending", "running", "recoverable", "unknown"].includes(take.state);
  }) ?? [];
  const pending = requestId && !history.current?.some(take => take.requestId === requestId);
  const uploaded = upload && !isLocked(upload.mediaId) ? upload : null;
  if (!takes.length && !pending && !uploaded) return null;

  const slotLabel = (key: string) => slots.find(item => item.key === key)?.labels[locale] ?? key;
  const imageActions = (mediaId: string, label: string) => <div className="comic-actions">
    <button type="button" onClick={() => setPreview({ id: mediaId, label })}>{t("查看原图")}</button>
    {onUseLatest && <button type="button" className="primary" title={t("同步最新造型")} disabled={disabled || useDisabled} onClick={onUseLatest}>
      {t("选用")}
    </button>}
  </div>;
  return <>
    <ul className="comic-generation-status-list">
      {history.failed && (takes.length > 0 || pending) && <li><span role="alert">{t("读取图片任务失败，请重试")}</span>
        <button type="button" onClick={history.refresh}>{t("重新读取")}</button></li>}
      {uploaded && <li>
        <strong>{slotLabel(uploaded.key)}</strong>
        <span className="comic-take-status" role="status">{t("已上传")}</span>
        {imageActions(uploaded.mediaId, slotLabel(uploaded.key))}
      </li>}
      {pending && !history.failed && <li><span role="status">{t("等待生成")}</span></li>}
      {takes.map(take => {
        const label = slotLabel(take.characterTarget?.key ?? "");
        const mediaId = take.state === "ready" ? take.mediaId : null;
        return <li key={take.id}>
          <strong>{label}</strong>
          <span role="status"><ComicTakeStatus take={take} /></span>
          {mediaId && imageActions(mediaId, label)}
          {!disabled && <ImageTakeActions take={take} refreshed={history.refresh} />}
        </li>;
      })}
    </ul>
    {preview && <MediaOriginalDialog media={{ id: preview.id, hasThumbnail: true, durationMs: null }}
      title={preview.label} close={() => setPreview(null)} />}
  </>;
}
