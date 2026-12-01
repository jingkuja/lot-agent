import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { comicVideoModel, resolveComicClipAudioMode } from "@lot-agent/core/comic-drama";
import type {
  ComicDramaClip, ComicDramaDetail, ComicGenerationMode, ComicGenerationQuote, ComicImageRequest, ComicLibraryPage, ComicMaterial,
} from "@lot-agent/core/comic-drama";
import { ApiClientError } from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { COMIC_BATCH_LIMIT, computeComicBatchPlan } from "./batch-plan.js";
import { ComicClipOriginBadge } from "./ComicHierarchyBar.js";
import { ArrowDownIcon } from "./ComicStudioIcons.js";
import { comicGenerationApi } from "./generation-api.js";
import { comicGenerationError, GenerationQuoteDialog } from "./GenerationQuoteDialog.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { comicLibraryApi } from "./library-api.js";
import { MediaPreview } from "./LibraryParts.js";
import { ClipVideoVersions, LatestEpisodeVideo, VideoTakeActions, type ComicClipOrigin } from "./ComicVideoTakes.js";
import { ComicVideoReferences, type ChosenVideoReference } from "./ComicVideoReferences.js";
import { SaveMediaAsMaterialDialog } from "./SaveMediaAsMaterialDialog.js";

type Props = {
  detail: ComicDramaDetail;
  selected: string | null;
  select: (id: string) => void;
  getSaved: () => Promise<ComicDramaDetail | null>;
  disabled: boolean;
  initialMode?: ComicGenerationMode;
  quickAction?: { mode: ComicGenerationMode; token: number; autoPreview?: boolean } | null;
  onQuickActionHandled?: () => void;
  onSeriesChanged?: () => void;
  onSwitchVideoModel?: () => void;
  choose: (id: string) => void;
  editClip: (id: string) => void;
};

type KeyframeCount = 1 | 2 | 3;

function KeyframeCountPicker({ count, onChange, disabled }: {
  count: KeyframeCount;
  onChange: (count: KeyframeCount) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const label = t("每分镜生成张数");
  return <div className="comic-keyframe-count">
    <small>{label}</small>
    <div className="comic-keyframe-count-options" role="group" aria-label={label}>
      {([1, 2, 3] as const).map(value => (
        <button key={value} type="button" aria-pressed={count === value} disabled={disabled} onClick={() => onChange(value)}>
          {t("{0} 张", [value])}
        </button>
      ))}
    </div>
  </div>;
}

function videoModeFor(target?: ComicDramaClip): ComicGenerationMode {
  return target?.progress?.keyframeApproved
    && !target.progress.keyframeStale
    && resolveComicClipAudioMode(target.draft.videoInputs) !== "audio_driven"
    ? "from_keyframe" : "references";
}

function clipTargetBadge(clip: ComicDramaClip, mode: ComicGenerationMode): { label: string; tone: string } | null {
  const p = clip.progress;
  if (mode === "keyframe" || mode === "from_keyframe") {
    if (p?.keyframeApproved && !p?.keyframeStale) {
      return { label: "首帧已确认", tone: mode === "keyframe" ? "done" : "frame" };
    }
    if (p?.keyframeState === "pending" || p?.keyframeState === "running") {
      return { label: "首帧生成中", tone: "busy" };
    }
    if (p?.keyframeCandidateAvailable) return { label: "待确认首帧", tone: "warn" };
    if (p?.keyframeStale) return { label: "首帧已过期", tone: "warn" };
    return { label: "未生成首帧", tone: "idle" };
  }
  if (p?.adoptedVideoTakeId && !p?.adoptedStale) return { label: "已采用", tone: "done" };
  if (p?.videoState === "pending" || p?.videoState === "running") return { label: "生成中", tone: "busy" };
  if (p?.videoState === "ready") return { label: "待采用", tone: "ready" };
  return null;
}

export function ComicImageGeneration({
  detail, selected, select, getSaved, disabled, choose, editClip, initialMode, quickAction, onQuickActionHandled, onSeriesChanged,
  onSwitchVideoModel,
}: Props) {
  const { t } = useI18n();
  const clip = detail.clips.find(item => item.id === selected) ?? detail.clips[0];
  const [checked, setChecked] = useState<string[]>([]);
  const [lastPreviewIds, setLastPreviewIds] = useState<string[]>([]);
  const [quoting, setQuoting] = useState(false);
  const [quote, setQuote] = useState<ComicGenerationQuote | null>(null);
  const [error, setError] = useState("");
  const [batchNotice, setBatchNotice] = useState("");
  const [batch, setBatch] = useState<ComicImageRequest | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [mode, setMode] = useState<ComicGenerationMode>(() => initialMode ?? videoModeFor(clip));
  const [keyframeCount, setKeyframeCount] = useState<KeyframeCount>(1);
  const [replaceAdopted, setReplaceAdopted] = useState(false);
  const [visual, setVisual] = useState<ChosenVideoReference[]>([]);
  const [resultsHighlight, setResultsHighlight] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastQuickToken = useRef(0);
  useEffect(() => () => {
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
  }, []);
  const isVideo = mode !== "keyframe";
  const videoModel = comicVideoModel(detail.series.videoModel);
  useEffect(() => {
    if ((mode === "edit" || mode === "extend") && !videoModel?.profile.operations.some(operation => operation === mode)) {
      setMode("references");
    }
  }, [mode, videoModel]);
  const videoModes: ReadonlyArray<readonly [ComicGenerationMode, string]> = [
    ["references", "直接参考生成"], ["from_keyframe", "用已确认首帧"],
    ...(videoModel?.profile.operations.some(value => value === "edit") ? [["edit", "编辑源视频"]] as const : []),
    ...(videoModel?.profile.operations.some(value => value === "extend") ? [["extend", "延长源视频"]] as const : []),
  ];
  const pending = useRef(false);
  const usesAudioDrivenLipSync = !!clip && resolveComicClipAudioMode(clip.draft.videoInputs) === "audio_driven";
  const selection = detail.clips.filter(item => checked.includes(item.id)).map(item => item.id);
  const batchPlan = useMemo(() => computeComicBatchPlan(detail.clips, mode), [detail.clips, mode]);
  const scope = useMemo(() => ({ resource: "series" as const, id: detail.series.id }), [detail.series.id]);
  const label = (id: string) => {
    const target = detail.clips.find(item => item.id === id);
    return target ? `${t("分镜 {0}", [target.ordinal])}${target.draft.scene ? " · " + target.draft.scene : ""}` : t("分镜已被删除");
  };
  const preview = useCallback(async (
    ids: string[],
    overrideMode?: ComicGenerationMode,
    overrideCount?: KeyframeCount,
    overrideShotIndex?: number,
  ) => {
    const targetMode = overrideMode ?? mode;
    const targetIsVideo = targetMode !== "keyframe";
    const effectiveCount = targetIsVideo ? 1 : (overrideCount ?? keyframeCount);
    if (pending.current || !ids.length) return;
    setLastPreviewIds(ids);
    setQuote(null);
    pending.current = true;
    setQuoting(true);
    setError("");
    try {
      const saved = await getSaved();
      if (!saved || saved.series.id !== scope.id) return;
      const targets = saved.clips.filter(item => ids.includes(item.id)).map(item => ({
        clipId: item.id, expectedRevision: item.revision,
        ...(targetIsVideo && replaceAdopted ? { replaceAdopted: true } : {}),
        ...(!targetIsVideo && overrideShotIndex !== undefined ? { shotIndex: overrideShotIndex } : {}),
      }));
      if (targets.length !== ids.length) { setError("素材或分镜已更新，请重新询价"); return; }
      setQuote(await comicGenerationApi.preview(scope, {
        mode: targetMode, expectedSeriesRevision: saved.series.revision, targets,
        ...(!targetIsVideo && effectiveCount > 1 ? { keyframeCount: effectiveCount } : {}),
        ...(targetIsVideo && targetMode !== "from_keyframe" && visual.length
          ? { visualReferences: visual.map(({ kind, materialId, mediaId }) => ({ kind, materialId, mediaId })) } : {}),
      }));
    } catch (reason) { setError(comicGenerationError(reason)); }
    finally { setQuoting(false); pending.current = false; }
  }, [getSaved, keyframeCount, mode, replaceAdopted, scope, visual]);

  useEffect(() => {
    if (!quickAction || quickAction.token === lastQuickToken.current || disabled) return;
    lastQuickToken.current = quickAction.token;
    onQuickActionHandled?.();
    if (quickAction.autoPreview === false) {
      setMode(quickAction.mode === "from_keyframe" && usesAudioDrivenLipSync ? "references" : quickAction.mode);
      setBatchNotice("");
      return;
    }
    setMode(quickAction.mode);
    const plan = computeComicBatchPlan(detail.clips, quickAction.mode);
    if (plan.batchIds.length > 0) {
      setChecked(plan.batchIds);
      setBatchNotice(plan.remainingCount > 0
        ? t("待处理 {0} 个（单批上限 10，本批 {1} + 余 {2}）", [plan.pendingIds.length, plan.batchIds.length, plan.remainingCount])
        : "");
      void preview(plan.batchIds, quickAction.mode);
      return;
    }
    setChecked([]);
    if (plan.allCompleted) {
      setBatchNotice(t(quickAction.mode === "keyframe"
        ? "全部首帧已审核完成；如需重新生成，请手动勾选分镜后再预览费用。"
        : "全部视频已采用完成；如需重新生成，请手动勾选分镜后再预览费用。"));
    } else if (plan.blockedCount > 0 && quickAction.mode === "from_keyframe") {
      setBatchNotice(t("尚有 {0} 个分镜未确认首帧，请先审核首帧或切换到直接参考生成。", [plan.blockedCount]));
    } else if (plan.busyCount > 0) {
      setBatchNotice(t("当前有 {0} 个分镜正在生成中，请稍候查看进度。", [plan.busyCount]));
    }
  }, [detail.clips, disabled, onQuickActionHandled, preview, quickAction, t, usesAudioDrivenLipSync]);
  const focusResults = () => {
    const moveFocus = () => {
      const target = resultsRef.current;
      if (!target) return;
      target.scrollIntoView?.({ behavior: "smooth", block: "start" });
      target.focus?.({ preventScroll: true });
      setResultsHighlight(true);
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setResultsHighlight(false), 1200);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(moveFocus);
    else moveFocus();
  };
  const focusGenerationTasks = () => {
    if (batchPlan.busyIds.length && !batchPlan.busyIds.includes(clip?.id ?? "")) select(batchPlan.busyIds[0]!);
    focusResults();
  };
  const changeMode = (value: ComicGenerationMode) => { setMode(value); setBatchNotice(""); };
  const videoRevision = detail.clips.map(({ id, progress }) =>
    [id, progress?.videoTakeCount, progress?.latestVideoState ?? progress?.videoState, progress?.adoptedVideoTakeId].join("/")
  ).join(",");

  const dramaTitle = detail.drama?.title ?? detail.series.seriesGroup ?? detail.series.title;
  const episodeNo = detail.series.episodeNo ?? 1;
  const clipOrigin: ComicClipOrigin = {
    dramaTitle,
    episodeNo,
    episodeTitle: detail.series.title,
    totalClips: detail.clips.length,
  };
  const describeSkipped = (item: ComicGenerationQuote["skipped"][number]): string | null => {
    if (item.reason !== "KEYFRAME_NOT_CONFIRMED") return null;
    const p = detail.clips.find(entry => entry.id === item.clipId)?.progress;
    if (p?.keyframeState === "pending" || p?.keyframeState === "running") {
      return t("当前分镜首帧正在生成中，生成并确认后才可按首帧生成视频");
    }
    if (p?.keyframeCandidateAvailable) {
      return t("当前分镜已有生成好的首帧，请点击「去确认首帧」确认后再生成视频");
    }
    if (p?.keyframeStale) {
      return t("分镜内容已修改，原有首帧已失效，请重新生成或沿用首帧");
    }
    return null;
  };
  return <div className="comic-board">
    <LatestEpisodeVideo seriesId={scope.id} revision={videoRevision} openClip={id => {
      const target = detail.clips.find(item => item.id === id);
      if (!target) return;
      select(id);
      changeMode(videoModeFor(target));
      focusResults();
    }} />
    <section className="comic-edit-card comic-generation-picker">
      <header>
        <div>
          <small className="comic-take-origin">{dramaTitle} › {t("第 {0} 集", [episodeNo])} · {detail.series.title}</small>
          <h2>{t("制作当前分镜")}</h2>
        </div>
      </header>
      {clip && <label>{t("当前分镜")}
        <select aria-label={t("当前分镜")} value={clip.id} onChange={event => select(event.target.value)}>
          {detail.clips.map(item => <option key={item.id} value={item.id}>{label(item.id)}</option>)}
        </select>
      </label>}
      <div className="comic-actions comic-generation-modes" role="group" aria-label={t("生成模式")}>
        <button type="button" aria-pressed={isVideo} disabled={quoting}
          onClick={() => { if (!isVideo) changeMode(videoModeFor(clip)); }}>{t("制作视频")}</button>
        <button type="button" aria-pressed={!isVideo} disabled={quoting} onClick={() => changeMode("keyframe")}>{t("制作首帧")}</button>
      </div>
      {isVideo ? <label>{t("视频生成方式")}
        <select aria-label={t("视频生成方式")} value={mode} disabled={quoting} onChange={event => changeMode(event.target.value as ComicGenerationMode)}>
          {videoModes.map(([value, name]) => <option key={value} value={value}>{t(name)}</option>)}
        </select>
      </label> : clip && <p className="comic-generation-note">{t("先确定这个分镜的开场画面，确认首帧后即可用它生成视频。")}</p>}
      {mode === "from_keyframe" && usesAudioDrivenLipSync && (
        <div className="comic-issue-banner" role="note">
          <strong>{t("当前分镜开启了音频驱动口型，请改用「直接参考生成」。已确认的首帧仍会作为参考图。")}</strong>
          <div className="comic-actions">
            <button type="button" className="primary" onClick={() => changeMode("references")}>
              {t("改用直接参考生成")}
            </button>
          </div>
        </div>
      )}
      {detail.clips.length === 0 && <p>{t("先在分镜中添加镜头")}</p>}
      {detail.clips.length > 0 && !disabled && isVideo && <>
        <p className="comic-generation-note">{videoModel ? t(videoModel.label) : t("请先在剧集设置中选择支持的视频模型")}</p>
        {videoModel && mode !== "edit" && <p className="comic-generation-note">
          {t("视频时长须为 4 至 {0} 整秒", [videoModel.profile.shotMaxSeconds])}</p>}
        {(mode === "edit" || mode === "extend") && <p className="comic-generation-note">
          {t(mode === "edit" ? "在分镜中绑定一段 4 秒以上的源视频，输出时长和画幅跟随源视频。"
            : "在分镜中绑定一段源视频，输出画幅跟随源视频。")}</p>}
        {videoModel && (mode !== "from_keyframe"
          ? <ComicVideoReferences references={visual} change={setVisual} limit={videoModel.profile.referenceImages.total} />
          : <p className="comic-generation-note">{t("首帧模式使用已确认的首帧和在分镜中选定的尾帧。")}</p>)}
        <label className="comic-video-replace"><input type="checkbox" checked={replaceAdopted}
          onChange={event => setReplaceAdopted(event.target.checked)} />{t("为已采用的分镜生成新版")}</label>
      </>}
      {detail.clips.length > 0 && !disabled && <details className="comic-batch-controls">
        <summary>{t("批量制作分镜")}</summary>
        {!isVideo && <KeyframeCountPicker count={keyframeCount} onChange={setKeyframeCount} disabled={quoting} />}
        <div>
          <div className="comic-batch-banner" role="status">
            {batchPlan.allCompleted ? (
              <small>{t(isVideo
                ? "全部视频已采用完成；如需重新生成，请手动勾选分镜后再预览费用。"
                : "全部首帧已审核完成；如需重新生成，请手动勾选分镜后再预览费用。")}</small>
            ) : batchPlan.pendingIds.length > 0 ? (
              <>
                <div className="comic-batch-busy-row">
                  <small>
                    {batchPlan.remainingCount > 0
                      ? t("待处理 {0} 个（单批上限 10，本批 {1} + 余 {2}）",
                        [batchPlan.pendingIds.length, batchPlan.batchIds.length, batchPlan.remainingCount])
                      : t("待处理 {0} 个", [batchPlan.pendingIds.length])}
                    {batchPlan.busyCount > 0 ? ` · ${t("生成中 {0}", [batchPlan.busyCount])}` : ""}
                  </small>
                  {batchPlan.busyCount > 0 && (
                    <button
                      type="button"
                      className="comic-jump-task-btn"
                      onClick={focusGenerationTasks}
                      aria-label={t("定位到下方生成任务")}
                    >
                      <span>{t("查看任务")}</span>
                      <ArrowDownIcon size={13} />
                    </button>
                  )}
                </div>
                <div className="comic-actions">
                  <button type="button" disabled={quoting} onClick={() => {
                    setChecked(batchPlan.batchIds);
                    setBatchNotice("");
                  }}>
                    {batchPlan.remainingCount > 0
                      ? t("选中下一批（{0}，余 {1}）", [batchPlan.batchIds.length, batchPlan.remainingCount])
                      : t("选中全部待处理（{0}）", [batchPlan.batchIds.length])}
                  </button>
                  <button type="button" disabled={quoting} onClick={() => {
                    setChecked(batchPlan.batchIds);
                    void preview(batchPlan.batchIds, mode);
                  }}>
                    {batchPlan.remainingCount > 0
                      ? t("预览本批（{0} + 余 {1}）", [batchPlan.batchIds.length, batchPlan.remainingCount])
                      : t("预览待处理费用（{0}）", [batchPlan.batchIds.length])}
                  </button>
                </div>
              </>
            ) : (
              <div className="comic-batch-busy-row">
                <small>
                  {batchPlan.blockedCount > 0 && mode === "from_keyframe"
                    ? t("尚有 {0} 个分镜未确认首帧，请先审核首帧或切换到直接参考生成。", [batchPlan.blockedCount])
                    : t("当前有 {0} 个分镜正在生成中，请稍候查看进度。", [batchPlan.busyCount])}
                </small>
                {batchPlan.busyCount > 0 && !(batchPlan.blockedCount > 0 && mode === "from_keyframe") && (
                  <button
                    type="button"
                    className="comic-jump-task-btn"
                    onClick={focusGenerationTasks}
                    aria-label={t("定位到下方生成任务")}
                  >
                    <span>{t("查看任务")}</span>
                    <ArrowDownIcon size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
          <ul className="comic-generation-targets">
            {detail.clips.map(item => {
              const status = clipTargetBadge(item, mode);
              return <li key={item.id}>
                <input type="checkbox" aria-label={t("选择{0}", [label(item.id)])} checked={selection.includes(item.id)}
                  disabled={!selection.includes(item.id) && selection.length >= COMIC_BATCH_LIMIT} onChange={event => {
                    setChecked(event.target.checked ? [...selection, item.id] : selection.filter(id => id !== item.id));
                  }} />
                <button type="button" aria-pressed={item.id === clip?.id} onClick={() => select(item.id)}>
                  <span>{label(item.id)}</span>
                  {status && <small className="comic-pill" data-tone={status.tone}>{t(status.label)}</small>}
                </button>
              </li>;
            })}
          </ul>
          <p className="comic-generation-note">{t(isVideo ? "可勾选最多 10 个分镜批量生成视频。" : "可勾选最多 10 个分镜批量生成首帧。")}</p>
          <button className="primary" type="button" disabled={!selection.length || quoting} onClick={() => void preview(selection)}>
            {t("预览批量费用（{0}）", [selection.length])}
          </button>
        </div>
      </details>}
      {batchNotice && <p className="comic-generation-note" role="status">{batchNotice}</p>}
    </section>
    <div
      ref={resultsRef}
      tabIndex={-1}
      className={`comic-generation-results${resultsHighlight ? " is-focused-target" : ""}`}
    >
      {error && <p className="comic-error" role="alert">{t(error)}</p>}
      {clip && (isVideo ? <ClipVideoVersions key={clip.id} seriesId={scope.id} clip={clip} origin={clipOrigin} refresh={refresh} disabled={disabled}
        choose={choose} quoting={quoting} mode={mode} onReviewKeyframe={() => { setMode("keyframe"); setBatchNotice(""); }}
        videoModel={detail.series.videoModel} onSwitchVideoModel={onSwitchVideoModel}
        onSwitchToReferences={() => { setMode("references"); setBatchNotice(""); }}
        preview={() => void preview([clip.id])} onSeriesChanged={onSeriesChanged} /> :
        <KeyframeHistory key={clip.id} seriesId={scope.id} clip={clip} origin={clipOrigin} refresh={refresh} disabled={disabled}
          quoting={quoting} preview={() => void preview([clip.id])}
          count={keyframeCount} onCountChange={setKeyframeCount}
          previewExtra={shotIndex => void preview([clip.id], "keyframe", 1, shotIndex)}
          onUseForVideo={() => { setMode("from_keyframe"); setBatchNotice(""); }} onSeriesChanged={onSeriesChanged} />)}
      {batch && batch.takes.length > 1 && <BatchStatus key={batch.id} request={batch} label={label} select={select}
        refreshed={() => { setRefresh(value => value + 1); onSeriesChanged?.(); }} />}
    </div>
    {quote && <GenerationQuoteDialog quote={quote} label={label} close={() => setQuote(null)} editClip={editClip}
      describeSkipped={describeSkipped}
      reviewKeyframe={clipId => { select(clipId); setMode("keyframe"); setBatchNotice(""); }}
      onSwitchToReferences={() => {
        const targets = lastPreviewIds.length ? lastPreviewIds : (clip ? [clip.id] : []);
        setMode("references");
        setBatchNotice("");
        if (targets.length) void preview(targets, "references");
      }}
      confirm={id => comicGenerationApi.confirm(scope, id)} submitted={result => {
        setBatch(result);
        setRefresh(value => value + 1);
        setChecked([]);
        onSeriesChanged?.();
      }} />}
  </div>;
}

function KeyframeHistory({
  seriesId, clip, origin, refresh, disabled, quoting, count, onCountChange, preview, previewExtra, onUseForVideo, onSeriesChanged,
}: {
  seriesId: string; clip: ComicDramaClip; origin?: ComicClipOrigin; refresh: number; disabled: boolean; quoting: boolean;
  count: KeyframeCount; onCountChange: (count: KeyframeCount) => void;
  preview: () => void; previewExtra?: (shotIndex: number) => void; onUseForVideo?: () => void; onSeriesChanged?: () => void;
}) {
  const { t, locale } = useI18n();
  const load = useCallback((signal: AbortSignal) => comicGenerationApi.keyframes(seriesId, clip.id, signal), [seriesId, clip.id]);
  const onSeriesChangedRef = useRef(onSeriesChanged);
  onSeriesChangedRef.current = onSeriesChanged;
  const hadActiveRef = useRef(false);
  useEffect(() => { hadActiveRef.current = false; }, [clip.id]);
  const history = useGenerationHistory(load, 5_000, refresh, {
    shouldPoll: data => hasActiveComicTakes(data.takes),
    onData: data => {
      const active = hasActiveComicTakes(data.takes);
      if (hadActiveRef.current && !active) onSeriesChangedRef.current?.();
      hadActiveRef.current = active;
    },
  });
  const [busyTake, setBusyTake] = useState<string | null>(null);
  const [pickingMaterial, setPickingMaterial] = useState(false);
  const [saveMediaId, setSaveMediaId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const reviewing = useRef(false);
  const approved = history.current?.approvedTakeId;
  const approvedMediaId = history.current?.approvedMediaId;
  const selectionRevision = history.current?.selectionRevision ?? clip.selectionRevision ?? 1;
  const hasActive = history.current?.takes.some(take => ["pending", "running", "recoverable", "unknown"].includes(take.state)) ?? false;
  const currentRevReadyCount = history.current?.takes.filter(take => take.clipRevision === clip.revision && take.state === "ready").length ?? 0;
  const handleError = (reason: unknown) => {
    setError(comicGenerationError(reason));
    setConflict(reason instanceof ApiClientError && reason.code === "SELECTION_CONFLICT");
  };
  const review = async (id: string) => {
    if (reviewing.current) return;
    reviewing.current = true;
    setBusyTake(id);
    setError("");
    setConflict(false);
    try {
      await comicGenerationApi.approve(seriesId, clip.id, id, clip.revision, selectionRevision);
      history.refresh();
      onSeriesChanged?.();
    } catch (reason) { handleError(reason); }
    finally { reviewing.current = false; setBusyTake(null); }
  };
  const uploadManual = async (file: File) => {
    if (reviewing.current) return;
    reviewing.current = true;
    setBusyTake("upload");
    setError("");
    setConflict(false);
    try {
      await comicGenerationApi.uploadKeyframe(seriesId, clip.id, clip.revision, selectionRevision, file, AbortSignal.timeout(30_000));
      history.refresh();
      onSeriesChanged?.();
    } catch (reason) { handleError(reason); }
    finally { reviewing.current = false; setBusyTake(null); }
  };
  const selectManual = async (mediaId: string) => {
    if (reviewing.current) return;
    reviewing.current = true;
    setBusyTake("select");
    setError("");
    setConflict(false);
    try {
      await comicGenerationApi.selectKeyframe(seriesId, clip.id, mediaId, clip.revision, selectionRevision);
      setPickingMaterial(false);
      history.refresh();
      onSeriesChanged?.();
    } catch (reason) { handleError(reason); }
    finally { reviewing.current = false; setBusyTake(null); }
  };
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
        <h2>{t("首帧审核 · 分镜 {0}", [clip.ordinal])}</h2>
      </div>
      {!disabled && <div className="comic-actions">
        <label className="comic-file-button">
          {t("上传首帧")}
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busyTake !== null} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void uploadManual(file);
          }} />
        </label>
        <button type="button" disabled={busyTake !== null} onClick={() => setPickingMaterial(v => !v)}>{t("从素材库选择")}</button>
        {(approved || approvedMediaId) && onUseForVideo && (
          <button type="button" onClick={onUseForVideo}>{t("用此首帧生成视频")}</button>
        )}
      </div>}
      {!disabled && <div className="comic-actions comic-keyframe-generation">
        <KeyframeCountPicker count={count} onChange={onCountChange} disabled={quoting} />
        <button type="button" className="primary" onClick={preview} disabled={quoting || hasActive}>
          {t("预览首帧费用")}
        </button>
        {previewExtra && currentRevReadyCount > 0 && currentRevReadyCount < 3 && (
          <button type="button" onClick={() => previewExtra(currentRevReadyCount)} disabled={quoting || hasActive}>
            {t("再生成 1 张")}
          </button>
        )}
      </div>}
    </header>
    {error && <div className="comic-error" role="alert">
      <span>{t(error)}</span>
      {conflict && <button type="button" onClick={() => {
        setError(""); setConflict(false); history.refresh(); onSeriesChanged?.();
      }}>{t("重新读取")}</button>}
    </div>}
    {pickingMaterial && <KeyframeMaterialPicker choose={id => void selectManual(id)} close={() => setPickingMaterial(false)} />}
    {history.failed && <button onClick={history.refresh}>{t("重新读取")}</button>}
    {!approved && approvedMediaId && (
      <article className="comic-library-card comic-manual-keyframe">
        <MediaPreview openOriginal media={{ id: approvedMediaId, hasThumbnail: true, durationMs: null }} title={t("已确认首帧")} />
        <strong>{t("已确认首帧")} · {t("上传或素材库")}</strong>
      </article>
    )}
    {!history.current ? <p role="status">{t("加载中…")}</p> :
      !history.current.takes.length && !approvedMediaId ? <p className="comic-generation-note">{t("暂无生成的首帧")}</p> :
      <div className="comic-library-grid">
        {history.current.takes.map(take => {
          const stale = take.clipRevision !== clip.revision;
          return <article className="comic-library-card" key={take.id}>
            {take.mediaId && <MediaPreview openOriginal media={{ id: take.mediaId, hasThumbnail: true, durationMs: null }} title={t("首帧图片")} />}
            <strong>
              {take.id === approved && !stale ? t("已确认首帧") : <ComicTakeStatus take={take} />}
              {take.shotIndex != null && clip.draft.shots.length > 1 && (
                <small className="comic-pill" data-tone="idle">{t("镜头 {0}", [take.shotIndex + 1])}</small>
              )}
            </strong>
            <small>{new Date(take.createdAt).toLocaleString(locale)}</small>
            {take.state === "ready" && stale && <small>{t("生成后分镜已修改")}</small>}
            <div className="comic-actions">
              {!disabled && take.state === "ready" && take.id !== approved && !stale && (
                <button type="button" className={!approved && !approvedMediaId ? "primary" : undefined}
                  disabled={busyTake !== null} onClick={() => void review(take.id)}>{t("确认此首帧")}</button>
              )}
              {!disabled && take.state === "ready" && stale && take.mediaId && take.mediaId !== approvedMediaId && (
                <button type="button" disabled={busyTake !== null} onClick={() => void selectManual(take.mediaId!)}>
                  {t("沿用此图作首帧")}
                </button>
              )}
              {take.state === "ready" && take.mediaId && (
                <button type="button" onClick={() => setSaveMediaId(take.mediaId!)}>{t("另存为素材")}</button>
              )}
            </div>
            <ImageTakeActions take={take} refreshed={history.refresh} />
          </article>;
        })}
      </div>}
    {saveMediaId && <SaveMediaAsMaterialDialog mediaId={saveMediaId}
      defaultName={clip.draft.scene || t("分镜 {0}", [clip.ordinal])} close={() => setSaveMediaId(null)} />}
  </section>;
}

function KeyframeMaterialPicker({ choose, close }: { choose: (mediaId: string) => void; close: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"scene" | "prop" | "other">("scene");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<ComicLibraryPage<ComicMaterial> | "error" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void comicLibraryApi.materials({ kind, query, page: "1" }, controller.signal).then(res => {
      if (!controller.signal.aborted) setData({ ...res, entries: res.entries.filter(item => item.media.mime.startsWith("image/")) });
    }).catch(() => { if (!controller.signal.aborted) setData("error"); });
    return () => controller.abort();
  }, [kind, query]);
  return <div className="comic-track-picker">
    <div className="comic-actions">
      <select value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
        <option value="scene">{t("场景")}</option><option value="prop">{t("道具")}</option><option value="other">{t("其他")}</option>
      </select>
      <input value={query} placeholder={t("搜索素材")} maxLength={120} onChange={e => setQuery(e.target.value)} />
      <button type="button" onClick={close}>{t("取消")}</button>
    </div>
    {data === null ? <p role="status">{t("加载中…")}</p> : data === "error" ? <p role="alert">{t("操作失败，请重试")}</p> : (
      data.entries.length === 0 ? <p>{t("暂无匹配的素材")}</p> : (
        <div className="comic-library-grid">
          {data.entries.map(item => (
            <article key={item.id} className="comic-library-card">
              <MediaPreview media={item.media} title={item.name} thumbOnly />
              <strong>{item.name}</strong>
              <button type="button" onClick={() => choose(item.media.id)}>{t("选作首帧")}</button>
            </article>
          ))}
        </div>
      )
    )}
  </div>;
}

function BatchStatus({ request, label, select, refreshed }: {
  request: ComicImageRequest; label: (id: string) => string; select: (id: string) => void; refreshed: () => void;
}) {
  const { t } = useI18n();
  const load = useCallback((signal: AbortSignal) => comicGenerationApi.status(request.id, signal), [request.id]);
  const refreshedRef = useRef(refreshed);
  refreshedRef.current = refreshed;
  const hadActiveRef = useRef(request.active || hasActiveComicTakes(request.takes));
  const history = useGenerationHistory(load, 5_000, 0, {
    shouldPoll: data => data.active || hasActiveComicTakes(data.takes),
    onData: data => {
      const active = data.active || hasActiveComicTakes(data.takes);
      if (hadActiveRef.current && !active) refreshedRef.current();
      hadActiveRef.current = active;
    },
  });
  return <section className="comic-edit-card">
    <header><h2>{t("批量生成进度")}</h2></header>
    {history.failed && <button onClick={history.refresh}>{t("重新读取")}</button>}
    <ul className="comic-generation-status-list">{(history.current ?? request).takes.map(take => <li key={take.id}>
      <button type="button" onClick={() => select(take.targetId)}>{label(take.targetId)}</button>
      <ComicTakeStatus take={take} />
      {request.kind === "video" ? <VideoTakeActions take={take} refresh={() => { history.refresh(); refreshed(); }} /> :
        <ImageTakeActions take={take} refreshed={() => { history.refresh(); refreshed(); }} />}
    </li>)}</ul>
  </section>;
}
