import { useCallback, useEffect, useState } from "react";
import type { ComicCastAsset } from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { comicGenerationApi } from "./generation-api.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { MediaOriginalDialog, useComicChoices } from "./LibraryParts.js";

export function CastAppearanceJobs({ characterId, outfitId, requestId, lockedAssets, disabled, onReady }: {
  characterId: string;
  outfitId: string;
  requestId?: string;
  lockedAssets?: ComicCastAsset[];
  disabled: boolean;
  onReady: () => void;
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

  const takes = history.current?.filter(take => {
    if (take.state === "ready") return take.requestId === requestId && !lockedAssets?.some(asset => asset.media.id === take.mediaId);
    return take.requestId === requestId || ["pending", "running", "recoverable", "unknown"].includes(take.state);
  }) ?? [];
  const pending = requestId && !history.current?.some(take => take.requestId === requestId);
  if (!takes.length && !pending) return null;
  return <>
    <ul className="comic-generation-status-list">
      {history.failed && <li><span role="alert">{t("读取图片任务失败，请重试")}</span>
        <button type="button" onClick={history.refresh}>{t("重新读取")}</button></li>}
      {pending && !history.failed && <li><span role="status">{t("等待生成")}</span></li>}
      {takes.map(take => {
        const key = take.characterTarget?.key ?? "";
        const label = slots.find(item => item.key === key)?.labels[locale] ?? key;
        const mediaId = take.state === "ready" ? take.mediaId : null;
        return <li key={take.id}>
          <strong>{label}</strong>
          <span role="status"><ComicTakeStatus take={take} /></span>
          {mediaId && <button type="button" onClick={() => setPreview({ id: mediaId, label })}>{t("查看原图")}</button>}
          {!disabled && <ImageTakeActions take={take} refreshed={history.refresh} />}
        </li>;
      })}
    </ul>
    {preview && <MediaOriginalDialog media={{ id: preview.id, hasThumbnail: true, durationMs: null }}
      title={preview.label} close={() => setPreview(null)} />}
  </>;
}
