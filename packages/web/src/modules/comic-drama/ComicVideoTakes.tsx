import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ComicDramaClip, ComicGenerationMode, ComicMediaLinks, ComicTake, ComicVideoReceipt, ComicVideoTake,
} from "@lot-agent/core/comic-drama";
import { ApiClientError } from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { ComicClipOriginBadge } from "./ComicHierarchyBar.js";
import { comicGenerationApi } from "./generation-api.js";
import { comicGenerationError } from "./GenerationQuoteDialog.js";
import { ComicTakeStatus, hasActiveComicTakes, useGenerationHistory } from "./GenerationHistory.js";
import { comicLibraryApi } from "./library-api.js";
import { SaveComicFrame } from "./SaveComicFrame.js";

export type ComicClipOrigin = {
  dramaTitle: string;
  episodeNo: number;
  episodeTitle: string;
  totalClips: number;
};

export function LatestEpisodeVideo({ seriesId, revision, openClip }: {
  seriesId: string; revision: string; openClip: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const player = useRef<HTMLVideoElement>(null);
  const load = useCallback((signal: AbortSignal) =>
    comicGenerationApi.videoHistory(new URLSearchParams({ seriesId }), signal), [seriesId]);
  const history = useGenerationHistory(load, 5_000, revision, { shouldPoll: () => false });
  const take = history.current?.entries.find(entry => entry.mediaId);
  return <section className="comic-edit-card comic-latest-video" aria-label={t("本集最新视频")}>
    <h2>{t("本集最新视频")}</h2>
    {history.failed && <button type="button" onClick={history.refresh}>{t("重新读取")}</button>}
    {take?.mediaId ? <div className="comic-screening">
      <div className="comic-screening-player">
        <VideoTakePlayer key={take.mediaId} mediaId={take.mediaId} posterMediaId={take.posterMediaId} version={take.version} player={player} />
      </div>
      <div className="comic-screening-info">
        <strong>{take.ordinal !== null ? t("分镜 {0}", [take.ordinal]) : t("分镜已被删除")}{take.scene && " · " + take.scene}</strong>
        <small>{t("版本 {0}", [take.version])} · {t("{0} 秒视频", [+(take.durationMs / 1000).toFixed(2)])}</small>
        <small>{new Date(take.completedAt ?? take.createdAt).toLocaleString(locale)}</small>
        {take.ordinal !== null && <button type="button" onClick={() => openClip(take.targetId)}>{t("查看此分镜的版本")}</button>}
      </div>
    </div> : !history.failed && <p className="comic-generation-note" role="status">
      {t(history.current ? "视频生成完成后，可以直接在这里播放。" : "加载中…")}
    </p>}
  </section>;
}

export function ClipVideoVersions({
  seriesId, clip, origin, refresh, disabled, quoting, preview, choose, onSeriesChanged,
  mode, onReviewKeyframe, onSwitchToReferences, videoModel, onSwitchVideoModel,
}: {
  seriesId: string; clip: ComicDramaClip; origin?: ComicClipOrigin; refresh: number; disabled: boolean; quoting: boolean; preview: () => void;
  choose: (id: string) => void; onSeriesChanged?: () => void;
  mode?: ComicGenerationMode; onReviewKeyframe?: () => void; onSwitchToReferences?: () => void;
  videoModel?: string | null; onSwitchVideoModel?: () => void;
}) {
  const { t } = useI18n();
  const load = useCallback((signal: AbortSignal) => comicGenerationApi.videos(seriesId, clip.id, signal), [seriesId, clip.id]);
  const onSeriesChangedRef = useRef(onSeriesChanged);
  onSeriesChangedRef.current = onSeriesChanged;
  const hadActiveRef = useRef(false);
  useEffect(() => { hadActiveRef.current = false; }, [clip.id]);
  const history = useGenerationHistory(load, 5_000, refresh, {
    shouldPoll: hasActiveComicTakes,
    onData: data => {
      const hasActive = hasActiveComicTakes(data);
      if (hadActiveRef.current && !hasActive) onSeriesChangedRef.current?.();
      hadActiveRef.current = hasActive;
    },
  });
  const [previewId, setPreviewId] = useState<string | null>(null);
  const busy = history.current?.some(take => ["pending", "running", "unknown", "recoverable"].includes(take.state));
  const selectionRevision = history.current?.[0]?.clipSelectionRevision ?? clip.selectionRevision ?? 1;
  const p = clip.progress;
  const keyframeGenerating = p?.keyframeState === "pending" || p?.keyframeState === "running";
  const needsKeyframeBanner = mode === "from_keyframe" && !p?.keyframeApproved;
  return <section className="comic-edit-card">
    <header>
      <div>
        {origin && (
          <ComicClipOriginBadge
            dramaTitle={origin.dramaTitle}
            episodeNo={origin.episodeNo}
            episodeTitle={origin.episodeTitle}
            clipOrdinal={clip.ordinal}
            totalClips={origin.totalClips}
          />
        )}
        <h2>{t("视频版本 · 分镜 {0}", [clip.ordinal])}</h2>
      </div>
      {!disabled && <button type="button" disabled={quoting || busy} onClick={preview}>{t("预览视频费用")}</button>}
    </header>
    {needsKeyframeBanner && (
      <div className="comic-issue-banner" role="note">
        <strong>
          {t(keyframeGenerating
            ? "当前分镜首帧正在生成中，生成完成并确认首帧后，即可按首帧预估费用并生成视频。"
            : p?.keyframeCandidateAvailable
              ? "当前分镜已有生成好的首帧待确认。请先确认首帧，确认后即可预估费用并生成视频。"
              : p?.keyframeStale
                ? "分镜内容已修改，原有首帧已失效。请重新生成或沿用首帧后，再按首帧生成视频。"
                : "当前分镜尚未生成并确认首帧，暂无法按首帧预估费用或提交生成。")}
        </strong>
        {!disabled && (onReviewKeyframe || onSwitchToReferences) && (
          <div className="comic-actions">
            {onReviewKeyframe && (
              <button type="button" className={keyframeGenerating ? undefined : "primary"} onClick={onReviewKeyframe}>
                {t(keyframeGenerating ? "查看首帧进度"
                  : p?.keyframeCandidateAvailable ? "去确认首帧"
                  : p?.keyframeStale ? "去处理首帧"
                  : "去生成首帧")}
              </button>
            )}
            {onSwitchToReferences && (
              <button type="button" onClick={onSwitchToReferences}>{t("改用直接参考生成")}</button>
            )}
          </div>
        )}
      </div>
    )}
    {history.failed && <button type="button" onClick={history.refresh}>{t("重新读取")}</button>}
    {!history.current ? <p role="status">{t("加载中…")}</p> :
      !history.current.length ? <p className="comic-generation-note">{t("暂无视频版本")}</p> :
      <div className="comic-library-grid">{history.current.map(take => <VideoTakeCard key={take.id} take={take}
        previewOpen={previewId === take.id} togglePreview={() => setPreviewId(current => current === take.id ? null : take.id)}
        choose={() => choose(take.id)}
        onSwitchVideoModel={!disabled && (!videoModel || take.modelId === videoModel) ? onSwitchVideoModel : undefined}
        adopt={disabled || take.adopted ? undefined : async () => {
          await comicGenerationApi.adopt(seriesId, clip.id, take.id, clip.revision, selectionRevision);
          onSeriesChanged?.();
        }}
        refresh={() => { history.refresh(); onSeriesChanged?.(); }} />)}</div>}
  </section>;
}

export function VideoTakeActions({ take, refresh, allowReceipt = true }: { take: ComicTake; refresh: () => void; allowReceipt?: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [receiptOpen, openReceipt] = useState(false);
  const perform = async (action: "cancel" | "release" | "recover") => {
    if (pending.current) return;
    if (action === "release" && !window.confirm(t("原请求可能已扣费。释放后可重新报价，新请求可能再次扣费。确认释放？"))) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try { await comicGenerationApi.videoAction(take.id, action); refresh(); }
    catch (reason) { setError(comicGenerationError(reason)); }
    finally { pending.current = false; setBusy(false); }
  };
  return <>
    <div className="comic-actions">
      {(take.state === "pending" || take.state === "running" || take.creditCheck) && !take.cancelRequested &&
        <button type="button" disabled={busy} onClick={() => void perform("cancel")}>{t("停止此项")}</button>}
      {take.state === "recoverable" && !take.creditCheck && <button type="button" disabled={busy || !take.canRecover}
        onClick={() => void perform("recover")}>{t("恢复原任务")}</button>}
      {take.state === "unknown" && <button type="button" disabled={busy} onClick={() => void perform("release")}>{t("释放旧提交")}</button>}
      {allowReceipt && !["pending", "cancelled"].includes(take.state) &&
        <button type="button" disabled={busy} onClick={() => openReceipt(true)}>{t("查看回执")}</button>}
    </div>
    {error && <p className="comic-error" role="alert">{t(error)}</p>}
    {receiptOpen && <VideoReceipt takeId={take.id} close={() => openReceipt(false)} />}
  </>;
}

function VideoReceipt({ takeId, close }: { takeId: string; close: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const [receipt, setReceipt] = useState<ComicVideoReceipt | "error" | null>(null);
  useEffect(() => {
    ref.current?.showModal();
    const controller = new AbortController();
    void comicGenerationApi.receipt(takeId, controller.signal).then(row => {
      if (!controller.signal.aborted) setReceipt(row);
    }).catch(() => { if (!controller.signal.aborted) setReceipt("error"); });
    return () => controller.abort();
  }, [takeId]);
  return <dialog ref={ref} className="comic-dialog comic-quote" aria-label={t("视频提交回执")} onCancel={event => { event.preventDefault(); close(); }}>
    <h2>{t("视频提交回执")}</h2>
    {receipt === "error" ? <p role="alert">{t("操作失败，请重试")}</p> : !receipt ? <p role="status">{t("加载中…")}</p> :
      <dl className="comic-character-profile">
        <dt>{t("供应商任务 ID")}</dt><dd>{receipt.vendorId ?? "—"}</dd>
        <dt>{t("网关追踪 ID")}</dt><dd>{receipt.gatewayRequestId ?? "—"}</dd>
        <dt>{t("网关状态码")}</dt><dd>{receipt.httpStatus ?? "—"}</dd>
      </dl>}
    <div className="comic-actions comic-dialog-actions"><button type="button" onClick={close}>{t("关闭")}</button></div>
  </dialog>;
}

export function VideoTakePlayer({ mediaId, posterMediaId, version, player }: {
  mediaId: string; posterMediaId?: string | null; version?: number | null; player: React.RefObject<HTMLVideoElement | null>;
}) {
  const { t } = useI18n();
  const [links, setLinks] = useState<ComicMediaLinks | "error" | null>(null);
  const [posterUrl, setPosterUrl] = useState<string>();
  const [attempt, reload] = useState(0);
  const source = links && links !== "error" ? links.url : null;
  const attachPlayer = useCallback((element: HTMLVideoElement | null) => {
    if (!element || !source) return;
    player.current = element;
    element.src = source;
    return () => {
      player.current = null;
      element.pause();
      element.removeAttribute("src");
      element.load();
    };
  }, [player, source]);
  useEffect(() => {
    const controller = new AbortController();
    void comicLibraryApi.links(mediaId, controller.signal).then(result => {
      if (!controller.signal.aborted) setLinks(result);
    }).catch(() => { if (!controller.signal.aborted) setLinks("error"); });
    return () => controller.abort();
  }, [attempt, mediaId]);
  useEffect(() => {
    setPosterUrl(undefined);
    if (!posterMediaId) return;
    const controller = new AbortController();
    void comicLibraryApi.links(posterMediaId, controller.signal).then(result => {
      if (!controller.signal.aborted) setPosterUrl(result.thumbnailUrl ?? result.url);
    }).catch(() => {});
    return () => controller.abort();
  }, [posterMediaId]);
  const retry = () => { setLinks(null); reload(value => value + 1); };
  if (links === "error") return <button type="button" onClick={retry}>{t("重新获取预览")}</button>;
  if (!links) return <p role="status">{t("加载中…")}</p>;
  return <video ref={attachPlayer} controls playsInline poster={posterUrl} preload="metadata"
    aria-label={version == null ? t("视频预览") : t("视频预览 · 版本 {0}", [version])} onError={() => setLinks("error")} />;
}

export function VideoTakeCard({
  take, adopt, refresh, open, choose, addToEdit, selected = false, previewOpen, togglePreview, archivedView = false, onSwitchVideoModel,
}: {
  take: ComicVideoTake; adopt?: () => Promise<unknown>; refresh: () => void; open?: () => void;
  choose?: () => void; addToEdit?: () => void; selected?: boolean; previewOpen?: boolean; togglePreview?: () => void;
  archivedView?: boolean;
  onSwitchVideoModel?: () => void;
}) {
  const { t, locale } = useI18n();
  const [downloading, setDownloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<"archive" | "restore" | "delete" | null>(null);
  const [receiptOpen, openReceipt] = useState(false);
  const [error, setError] = useState("");
  const [selectionConflict, setSelectionConflict] = useState(false);
  const [frame, setFrame] = useState<number | null>(null);
  const [savedFrame, setSavedFrame] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const downloadRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => downloadRequest.current?.abort();
  }, []);
  const download = async () => {
    if (!take.mediaId || downloadRequest.current) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(true);
    setError("");
    try {
      const { url } = await comicLibraryApi.links(take.mediaId, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = `comic-v${take.version}.mp4`;
      link.click();
    } catch {
      if (!controller.signal.aborted) setError("操作失败，请重试");
    } finally {
      downloadRequest.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  };
  const performAdopt = async () => {
    if (!adopt || saving) return;
    setSaving(true);
    setError("");
    setSelectionConflict(false);
    try { await adopt(); refresh(); }
    catch (reason) {
      setError(comicGenerationError(reason));
      setSelectionConflict(reason instanceof ApiClientError && reason.code === "SELECTION_CONFLICT");
    }
    finally { setSaving(false); }
  };
  const performArchive = async () => {
    if (lifecycleBusy) return;
    if (take.adopted && !window.confirm(t("该版本当前为已采用版本，归档后将取消采用状态，可在历史成片的「已归档」中还原。确认归档？"))) {
      return;
    }
    setLifecycleBusy("archive");
    setError("");
    try { await comicGenerationApi.archiveVideoTake(take.id); refresh(); }
    catch (reason) { setError(comicGenerationError(reason)); }
    finally { setLifecycleBusy(null); }
  };
  const performRestore = async () => {
    if (lifecycleBusy) return;
    setLifecycleBusy("restore");
    setError("");
    try { await comicGenerationApi.restoreVideoTake(take.id); refresh(); }
    catch (reason) { setError(comicGenerationError(reason)); }
    finally { setLifecycleBusy(null); }
  };
  const performDelete = async () => {
    if (lifecycleBusy) return;
    if (!window.confirm(t("确定永久删除该视频版本吗？删除后无法恢复，对应视频文件将一并清理。"))) return;
    setLifecycleBusy("delete");
    setError("");
    try { await comicGenerationApi.deleteVideoTake(take.id); refresh(); }
    catch (reason) { setError(comicGenerationError(reason)); }
    finally { setLifecycleBusy(null); }
  };
  const canArchive = !archivedView && !selected && ["ready", "failed", "cancelled", "released"].includes(take.state);
  const canReceipt = !selected && !["pending", "cancelled"].includes(take.state);
  const rejected = take.state === "failed" && (take.error === "VIDEO_GENERATION_REJECTED" || take.error === "REAL_PERSON_REJECTED");
  const canOpenClip = open && take.ordinal !== null && (take.state === "ready" || rejected);
  return <article className="comic-library-card comic-video-card" data-adopted={take.adopted ? "true" : undefined}>
    {take.mediaId && (selected || previewOpen) && <VideoTakePlayer key={take.mediaId}
      mediaId={take.mediaId} posterMediaId={take.posterMediaId} version={take.version} player={player} />}
    {(open || selected) && take.dramaTitle && (
      <small className="comic-take-origin">
        {take.dramaTitle}{take.episodeNo ? ` · ${t("第 {0} 集", [take.episodeNo])}` : ""}
      </small>
    )}
    <div className="comic-video-card-head">
      <strong>
        {open || selected ? take.seriesTitle + " · " : ""}
        {take.ordinal !== null ? t("分镜 {0}", [take.ordinal]) + " · " : ""}
        {t("版本 {0}", [take.version])}{take.adopted && " · " + t("已采用")}
      </strong>
      {!selected && (archivedView
        ? <span className="comic-pill" data-tone="idle">{t("已归档")}</span>
        : <ComicTakeStatus take={take} />)}
    </div>
    {(open || selected) && take.scene && <small>{take.scene}</small>}
    <div className="comic-video-card-meta">
      <small>
        {take.modelId} · {t("{0} 秒视频", [+(take.durationMs / 1000).toFixed(2)])}
        {take.audioMode && ` · ${t(
          take.audioMode === "audio_driven" ? "音频驱动"
            : take.audioMode === "native_audio" ? "原生音画"
            : take.audioMode === "reference_audio" ? "参考音频"
            : "后期配音",
        )}`}
        {take.preTts && ` · ${t("实测台词 {0} 秒", [+(take.preTts.speechDurationMs / 1000).toFixed(1)])}`}
      </small>
      <small>{new Date(take.completedAt ?? take.createdAt).toLocaleString(locale)}</small>
      {archivedView && take.archivedAt && (
        <small>{t("归档于 {0}", [new Date(take.archivedAt).toLocaleString(locale)])}</small>
      )}
    </div>
    {!selected && (
      <div className="comic-video-card-footer">
        {!archivedView && take.state !== "ready" && (
          <VideoTakeActions take={take} refresh={refresh} allowReceipt={false} />
        )}
        {!archivedView && take.state === "ready" && (adopt || choose || addToEdit) && (
          <div className="comic-video-primary-actions">
            {adopt && (
              <button type="button" className="primary" onClick={() => void performAdopt()} disabled={saving || lifecycleBusy !== null}>
                {t("采用此版本")}
              </button>
            )}
            {choose && <button type="button" onClick={choose}>{t("选作剪辑片源")}</button>}
            {addToEdit && <button type="button" onClick={addToEdit}>{t("加入剪辑台")}</button>}
          </div>
        )}
        {archivedView && (
          <div className="comic-video-primary-actions">
            <button type="button" className="primary" disabled={lifecycleBusy !== null} onClick={() => void performRestore()}>
              {t("还原")}
            </button>
            <button type="button" className="comic-btn-danger" disabled={lifecycleBusy !== null} onClick={() => void performDelete()}>
              {t("永久删除")}
            </button>
          </div>
        )}
        {take.state === "ready" && take.mediaId && (
          <div className="comic-video-tool-bar">
            {togglePreview && <button type="button" aria-expanded={!!previewOpen} onClick={togglePreview}>
              {t(previewOpen ? "关闭预览" : "预览视频")}
            </button>}
            <button type="button" disabled={downloading} onClick={() => void download()}>{t("下载视频")}</button>
            {!archivedView && (
              <button type="button" onClick={() => {
                setSavedFrame(false);
                setFrame(Math.min(take.durationMs - 1, Math.round((player.current?.currentTime ?? 0) * 1000)));
              }}>{t("截帧另存")}</button>
            )}
          </div>
        )}
        {(canReceipt || canOpenClip || canArchive) && (
          <div className="comic-video-meta-actions">
            <div className="comic-video-meta-links">
              {canReceipt && (
                <button type="button" className="comic-video-link-btn" onClick={() => openReceipt(true)}>
                  {t("查看回执")}
                </button>
              )}
              {!archivedView && rejected && onSwitchVideoModel && (
                <button type="button" className="comic-video-link-btn" onClick={onSwitchVideoModel}>
                  {t("更换视频模型")}
                </button>
              )}
              {canOpenClip && (
                <button type="button" className="comic-video-link-btn" onClick={open}>
                  {t("打开对应分镜")}
                </button>
              )}
            </div>
            {canArchive && (
              <button type="button" className="comic-video-link-btn" disabled={lifecycleBusy !== null} onClick={() => void performArchive()}>
                {t("归档")}
              </button>
            )}
          </div>
        )}
      </div>
    )}
    {receiptOpen && <VideoReceipt takeId={take.id} close={() => openReceipt(false)} />}
    {savedFrame && <small role="status">{t("已保存截帧")}</small>}
    {error && <div className="comic-error" role="alert">
      <span>{t(error)}</span>
      {selectionConflict && <button type="button" onClick={() => { setError(""); setSelectionConflict(false); refresh(); }}>{t("重新读取")}</button>}
    </div>}
    {frame !== null && <SaveComicFrame take={take} initialTime={frame} close={() => setFrame(null)} saved={() => setSavedFrame(true)} />}
  </article>;
}
