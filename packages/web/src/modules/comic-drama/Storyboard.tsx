import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import {
  adaptComicClipDraftForModel, checkComicClipIssues, comicCastReferenceAsset, comicPreTtsFitsDuration,
  COMIC_VIDEO_SAFE_COMMON_LIMITS, comicVideoDurationSupported, comicVideoModel, comicVideoProfile,
  countComicClipFoldedReferences, isComicClipDraftBlank, isComicPreTtsFresh, rebalanceShotDurationShares,
  resolveComicClipAudioMode, type ComicClipCheckIssue, type ComicClipCasting, type ComicDirectorProposal,
  type ComicDramaClip, type ComicDramaClipDraft, type ComicDramaSeries, type ComicLibraryPage,
  type ComicMaterial, type ComicMaterialImageKind, type ComicMaterialKind, type ComicMaterialRef, type ComicMedia,
  type ComicSeriesCast, type ComicShotSfxPosition, type ComicShotSfxRef, type ComicStyleProfile,
  type ComicVideoAudioMode, type ComicVideoMaterialRef, type ComicVideoProfile,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { describeComicClipCheckIssue } from "./clip-check-copy.js";
import { useComicDramaOptions } from "./CharacterFormDialog.js";
import { ComicClipOriginBadge } from "./ComicHierarchyBar.js";
import {
  CheckCircleIcon, CopyIcon, GripDotsIcon, NewEpisodeIcon, SparklesIcon, StoryboardIcon, TrashIcon, VideoReelIcon,
} from "./ComicStudioIcons.js";
import { comicGenerationApi } from "./generation-api.js";
import { ComicTakeStatus, hasActiveComicTakes, ImageTakeActions, useGenerationHistory } from "./GenerationHistory.js";
import { comicLibraryApi } from "./library-api.js";
import { DictionaryOptions, libraryError, MediaPreview, useComicChoices } from "./LibraryParts.js";
import { MaterialImageGeneration } from "./MaterialImageGeneration.js";
import {
  StoryboardMonitor, StoryboardReferences, type MonitorPreviewKind, type QuickMaterialKind, type QuickReferenceKind,
} from "./StoryboardPreview.js";
import { formatTimelineSec } from "./timeline-ops.js";

const videoInputLabels = { image: "参考图", audio: "参考音频", video: "参考视频", last_frame: "尾帧" } as const;

function clipMaterialPatch(draft: ComicDramaClipDraft, kind: QuickMaterialKind, ref: ComicMaterialRef): Partial<ComicDramaClipDraft> | undefined {
  if (kind === "scene") return { sceneRef: ref };
  if (kind === "prop") {
    const current = draft.propRefs ?? [];
    const index = current.findIndex(item => item.materialId === ref.materialId);
    if (index >= 0) return { propRefs: current.map((item, i) => i === index ? ref : item) };
    if (current.length < 10) return { propRefs: [...current, ref] };
  } else {
    const current = draft.sfxRefs ?? [];
    if (!current.some(item => item.mediaId === ref.mediaId) && current.length < 10) return { sfxRefs: [...current, ref] };
  }
}

type Props = {
  dramaTitle?: string;
  series?: Pick<ComicDramaSeries, "videoModel"> & Partial<Pick<
    ComicDramaSeries,
    "dramaId" | "styleKey" | "styleProfile" | "styleReferenceMediaId" | "styleReferenceMedia" | "title" | "seriesGroup" | "episodeNo" | "aspectRatio"
  >>;
  clips: readonly ComicDramaClip[];
  cast: readonly ComicSeriesCast[];
  drafts: Readonly<Record<string, { draft: ComicDramaClipDraft }>>;
  disabled: boolean;
  locked: boolean;
  selected: string | null;
  select: (id: string) => void;
  edit: (id: string, draft: ComicDramaClipDraft) => void;
  add: (afterClipId?: string) => void;
  copy: (id: string) => void;
  remove: (id: string) => void;
  reorder: (ids: string[]) => void;
  onOpenGeneration?: (clipId: string, videoMode: boolean) => void;
  onOpenEditor?: () => void;
  previewKind?: MonitorPreviewKind;
  onPreviewKindChange?: (kind: "keyframe" | "video") => void;
  onEnhanceClip?: (id: string) => void;
  hasScript?: boolean;
  scriptCharCount?: number;
  breakdownBusy?: boolean;
  breakdownError?: string | null;
  breakdownNotice?: string | null;
  breakdownProposal?: ComicDirectorProposal | null;
  onGenerateFromScript?: () => void;
  onCancelBreakdown?: () => void;
  onDismissBreakdownError?: () => void;
  onDismissBreakdownNotice?: () => void;
  onApplyBreakdownPreview?: (decision: "append" | "replace") => void;
  onDismissBreakdownPreview?: () => void;
  onGoScript?: () => void;
  onPreTtsClip?: (clipId: string) => Promise<void>;
  onPreTtsSeries?: () => Promise<void>;
  preTtsBusyClipId?: string | null;
  preTtsSeriesBusy?: boolean;
  preTtsNotice?: string | null;
  preTtsError?: string | null;
  preTtsRetryClipId?: string;
  onRetryPreTts?: () => void;
  onDismissPreTtsFeedback?: () => void;
};

function clipProgressLabel(clip: ComicDramaClip): { stage: string; tone: string } {
  const p = clip.progress;
  if (!p) return { stage: "草稿", tone: "idle" };
  if (p.videoState === "running" || p.videoState === "pending" || p.keyframeState === "running" || p.keyframeState === "pending") {
    return { stage: "生成中", tone: "busy" };
  }
  if (p.adoptedVideoTakeId) return { stage: "已采用成片", tone: "done" };
  if (p.videoState === "ready") return { stage: "待采用视频", tone: "ready" };
  if (p.keyframeApproved) return { stage: "首帧已确认", tone: "frame" };
  if (p.keyframeState === "ready") return { stage: "待确认首帧", tone: "frame" };
  if (p.videoState === "failed" || p.keyframeState === "failed" || p.videoState === "unknown" || p.keyframeState === "unknown") {
    return { stage: "需处理", tone: "warn" };
  }
  return { stage: "草稿", tone: "idle" };
}

const audioModeSummaryLabels: Record<ComicVideoAudioMode, string> = {
  audio_driven: "音频驱动口型",
  silent_tts: "后期配音",
  native_audio: "原生音画",
  reference_audio: "外部参考音频",
};

function formatSlateTime(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(min).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function Storyboard({
  dramaTitle, series, clips, cast, drafts, disabled, locked, selected, select, edit, add, copy, remove, reorder,
  onOpenGeneration, onOpenEditor, previewKind = "auto", onPreviewKindChange, onEnhanceClip,
  hasScript = false, scriptCharCount = 0, breakdownBusy = false, breakdownError = null, breakdownNotice = null,
  breakdownProposal = null, onGenerateFromScript, onCancelBreakdown, onDismissBreakdownError,
  onDismissBreakdownNotice, onApplyBreakdownPreview, onDismissBreakdownPreview, onGoScript,
  onPreTtsClip, onPreTtsSeries, preTtsBusyClipId, preTtsSeriesBusy, preTtsNotice, preTtsError,
  preTtsRetryClipId, onRetryPreTts, onDismissPreTtsFeedback,
}: Props) {
  const { t } = useI18n();
  const dragging = useRef<string | null>(null);
  const editorPanel = useRef<HTMLElement>(null);
  const referenceTools = useRef<HTMLDivElement>(null);
  const filmstrip = useRef<HTMLUListElement>(null);
  const [quickRefAction, setQuickRefAction] = useState<{ clipId: string; kind: QuickReferenceKind; token: number } | null>(null);
  const [quickUpload, setQuickUpload] = useState<{ clipId: string; kind: QuickMaterialKind; error?: string }>();
  const uploadController = useRef<AbortController | null>(null);
  const latestClips = useRef({ clips, drafts, edit, locked });
  latestClips.current = { clips, drafts, edit, locked };
  const [materialsJumpToken, setMaterialsJumpToken] = useState(0);
  const [clipQuery, setClipQuery] = useState("");
  const resolvedDramaTitle = dramaTitle ?? series?.seriesGroup ?? series?.title ?? "";
  const resolvedEpisodeNo = series?.episodeNo ?? 1;
  const resolvedEpisodeTitle = series?.title ?? "";
  const clip = clips.find(entry => entry.id === selected) ?? clips[0];
  const activeDraft = clip ? (drafts[clip.id]?.draft ?? clip.draft) : null;
  const hasEpisodeDialogue = clips.some(item => (drafts[item.id]?.draft ?? item.draft).lines.some(line => line.text.trim()));
  const activeClipId = clip?.id;
  const videoModelLabel = comicVideoModel(series?.videoModel)?.label ?? series?.videoModel ?? undefined;
  const activeAudioMode = activeDraft ? resolveComicClipAudioMode(activeDraft.videoInputs) : undefined;
  useEffect(() => () => uploadController.current?.abort(), []);
  useEffect(() => {
    setQuickRefAction(action => action?.clipId === activeClipId ? action : null);
  }, [activeClipId]);
  useEffect(() => {
    const strip = filmstrip.current;
    const card = strip?.querySelector(".comic-cut.selected");
    if (!strip || !card) return;
    const viewport = strip.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    if (bounds.top < viewport.top) strip.scrollTop -= viewport.top - bounds.top;
    if (bounds.bottom > viewport.bottom) strip.scrollTop += bounds.bottom - viewport.bottom;
    if (bounds.left < viewport.left) strip.scrollLeft -= viewport.left - bounds.left;
    if (bounds.right > viewport.right) strip.scrollLeft += bounds.right - viewport.right;
  }, [activeClipId]);
  const focusReferences = () => {
    setMaterialsJumpToken(Date.now());
    referenceTools.current?.focus({ preventScroll: true });
  };
  const uploadMaterial = async (kind: QuickMaterialKind, file: File) => {
    if (!clip || disabled || locked || uploadController.current) return;
    const clipId = clip.id;
    const controller = new AbortController();
    uploadController.current = controller;
    setQuickUpload({ clipId, kind });
    const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120).trim() || t("分镜素材");
    let error: string | undefined;
    try {
      const { id, mediaId } = await comicLibraryApi.materialUpload({
        kind, name, categoryKey: null, tags: [],
        ...(series?.dramaId ? { dramaId: series.dramaId } : {}),
      }, file, controller.signal);
      if (controller.signal.aborted) return;
      const latest = latestClips.current;
      const current = latest.drafts[clipId]?.draft ?? latest.clips.find(item => item.id === clipId)?.draft;
      if (!current || latest.locked) return;
      const patch = clipMaterialPatch(current, kind, { materialId: id, mediaId, name });
      if (patch) latest.edit(clipId, { ...current, ...patch });
      else error = "素材已上传到素材库，当前分镜的引用数量已达上限";
    } catch (reason) {
      error = libraryError(reason);
    } finally {
      uploadController.current = null;
      if (!controller.signal.aborted) setQuickUpload(error ? { clipId, kind, error } : undefined);
    }
  };
  const normalizedQuery = clipQuery.trim().toLowerCase();
  const castNameById = new Map(cast.map(member => [member.snapshot.characterId, member.snapshot.name.toLowerCase()]));
  const filteredClips = normalizedQuery
    ? clips.filter(item => {
      const itemDraft = drafts[item.id]?.draft ?? item.draft;
      const ord = String(item.ordinal);
      const padded = ord.padStart(2, "0");
      const haystacks = [
        ord,
        padded,
        `#${ord}`,
        `#${padded}`,
        `分镜${ord}`,
        `分镜 ${ord}`,
        `分镜${padded}`,
        `分镜 ${padded}`,
        `clip ${ord}`,
        `clip ${padded}`,
        itemDraft.scene.toLowerCase(),
        ...itemDraft.shots.map(shot => shot.description.toLowerCase()),
        ...itemDraft.lines.flatMap(line => [line.speaker?.toLowerCase() ?? "", line.text.toLowerCase()]),
        ...(itemDraft.cast ?? []).map(actor => castNameById.get(actor.characterId) ?? ""),
      ];
      return haystacks.some(entry => entry.includes(normalizedQuery));
    })
    : clips;
  const allClipsBlank = clips.length > 0
    && clips.every(item => isComicClipDraftBlank(drafts[item.id]?.draft ?? item.draft));
  const previewClips = breakdownProposal?.proposal?.clips ?? null;
  const clipIssues = clip && activeDraft
    ? checkComicClipIssues({ videoModel: series?.videoModel ?? null }, { ...clip, draft: activeDraft }, cast)
    : [];
  const adaptedPreview = clip && activeDraft && series?.videoModel
    ? adaptComicClipDraftForModel(activeDraft, series.videoModel, { cast })
    : null;
  const move = (id: string, to: number) => {
    const from = clips.findIndex(item => item.id === id);
    if (disabled || from < 0 || to < 0 || to >= clips.length || from === to) return;
    const ids = clips.map(item => item.id);
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    reorder(ids);
  };
  return <div className="comic-storyboard" data-has-clip={Boolean(clip)}>
    <div className="comic-storyboard-overview">
      {clip && activeDraft && (
        <StoryboardMonitor
          clip={clip}
          scene={activeDraft.scene}
          durationMs={activeDraft.durationMs}
          audioModeLabel={activeAudioMode ? t(audioModeSummaryLabels[activeAudioMode]) : undefined}
          aspectRatio={series?.aspectRatio}
          videoModelLabel={videoModelLabel}
          previewKind={previewKind}
          onPreviewKindChange={onPreviewKindChange}
          onGenerateMode={!disabled && onOpenGeneration ? videoMode => onOpenGeneration(clip.id, videoMode) : undefined}
          locked={locked}
        />
      )}
      <section className="comic-filmstrip" aria-label={t("分镜列表")}>
        <header className="comic-filmstrip-bar">
          <div className="comic-filmstrip-heading">
            <div className="comic-filmstrip-title">
              <h2>{t("分镜列表")}</h2>
              <small>{t("共 {0} 个分镜", [clips.length])}</small>
            </div>
            <div className="comic-actions">
              {!locked && (
                <button type="button" className="comic-filmstrip-add" disabled={disabled} onClick={() => add()}>
                  <NewEpisodeIcon size={13} />{t("添加分镜")}
                </button>
              )}
              {clips.length === 0 && (
                <FilmstripActionsMenu
                  hasClip={Boolean(clip)}
                  locked={locked}
                  disabled={disabled}
                  hasScript={hasScript}
                  breakdownBusy={breakdownBusy}
                  onCopy={clip ? () => copy(clip.id) : undefined}
                  onRemove={clip ? () => remove(clip.id) : undefined}
                  onGenerateFromScript={onGenerateFromScript}
                  onOpenEditor={onOpenEditor}
                />
              )}
            </div>
          </div>
        </header>
        {clips.length > 0 && (
          <div className="comic-filmstrip-search">
            <input
              type="search"
              value={clipQuery}
              placeholder={t("搜索分镜编号、场景或台词…")}
              aria-label={t("搜索分镜")}
              onChange={event => setClipQuery(event.target.value)}
            />
            {normalizedQuery && (
              <>
                <small className="comic-filmstrip-search-count">{filteredClips.length}/{clips.length}</small>
                <button
                  type="button"
                  className="comic-filmstrip-search-clear"
                  aria-label={t("清空搜索")}
                  onClick={() => setClipQuery("")}
                >
                  ×
                </button>
              </>
            )}
            <FilmstripActionsMenu
              hasClip={Boolean(clip)}
              locked={locked}
              disabled={disabled}
              hasScript={hasScript}
              breakdownBusy={breakdownBusy}
              onCopy={clip ? () => copy(clip.id) : undefined}
              onRemove={clip ? () => remove(clip.id) : undefined}
              onGenerateFromScript={onGenerateFromScript}
              onOpenEditor={onOpenEditor}
            />
          </div>
        )}
        {clips.length > 0 && (
          filteredClips.length === 0 ? (
            <div className="comic-filmstrip-empty">
              <span>{t("没有匹配的分镜")}</span>
              <button type="button" onClick={() => setClipQuery("")}>{t("清空搜索")}</button>
            </div>
          ) : (
            <ul className="comic-filmstrip-track" ref={filmstrip}>
              {filteredClips.map(item => {
                const index = clips.findIndex(entry => entry.id === item.id);
                const itemDraft = drafts[item.id]?.draft ?? item.draft;
                const itemIssues = checkComicClipIssues(
                  { videoModel: series?.videoModel ?? null },
                  { ...item, draft: itemDraft },
                  cast,
                );
                return (
                  <ClipFlatRow
                    key={item.id}
                    item={item}
                    itemDraft={itemDraft}
                    issues={itemIssues}
                    selected={item.id === activeClipId}
                    draggable={!disabled && !normalizedQuery}
                    onSelect={() => select(item.id)}
                    onDragStart={event => {
                      dragging.current = item.id;
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                    }}
                    onDragEnd={() => { dragging.current = null; }}
                    onDragOver={event => {
                      if (!disabled && !normalizedQuery && dragging.current) event.preventDefault();
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      if (!normalizedQuery && dragging.current && index >= 0) move(dragging.current, index);
                      dragging.current = null;
                    }}
                  />
                );
              })}
            </ul>
          )
        )}
      </section>
    </div>
    <div className="comic-storyboard-main">
      {breakdownBusy && (
        <div className="comic-storyboard-ai-banner" role="status">
          <div className="comic-storyboard-ai-copy">
            <strong><SparklesIcon size={15} /> {t("AI 正在根据本集剧本与选角自动拆分分镜…")}</strong>
            <small>{t("正在解析场景、镜头景别运镜、人物对白与绑定出镜角色，请稍候。")}</small>
          </div>
          {onCancelBreakdown && (
            <button type="button" onClick={onCancelBreakdown}>{t("取消")}</button>
          )}
        </div>
      )}
      {breakdownError && (
        <div className="comic-error" role="alert">
          <span>{breakdownError}</span>
          <div className="comic-actions">
            {onGenerateFromScript && hasScript && !locked && (
              <button type="button" disabled={disabled || breakdownBusy} onClick={onGenerateFromScript}>{t("重试")}</button>
            )}
            {onDismissBreakdownError && (
              <button type="button" onClick={onDismissBreakdownError}>{t("关闭")}</button>
            )}
          </div>
        </div>
      )}
      {breakdownNotice && (
        <div className="comic-generation-note" role="status">
          <span>{breakdownNotice}</span>
          {onDismissBreakdownNotice && (
            <button type="button" onClick={onDismissBreakdownNotice}>{t("知道了")}</button>
          )}
        </div>
      )}
      {previewClips && previewClips.length > 0 && (
        <section className="comic-ai-preview comic-breakdown-preview" aria-label={t("AI 分镜拆分建议")}>
          <header>
            <strong>{t("AI 已生成 {0} 个分镜建议（当前已有分镜，请选择应用方式）", [previewClips.length])}</strong>
          </header>
          <ol className="comic-breakdown-preview-list">
            {previewClips.map((item, idx) => {
              const matchedNames = (item.cast ?? [])
                .map(c => cast.find(entry => entry.snapshot.characterId === c.characterId)?.snapshot.name)
                .filter(Boolean);
              return (
                <li key={idx}>
                  <strong>
                    {t("分镜 {0}", [idx + 1])} · {item.scene || t("未命名分镜")} · {t("{0} 秒", [item.durationMs / 1000])}
                  </strong>
                  {matchedNames.length > 0 && (
                    <small>{t("出镜角色")}：{matchedNames.join(" / ")}</small>
                  )}
                  <small>
                    {item.shots.map(s => s.description).join("；")}
                  </small>
                  {item.lines.length > 0 && (
                    <small>
                      {item.lines.map(l => (l.speaker ? `${l.speaker}：${l.text}` : l.text)).join(" / ")}
                    </small>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="comic-actions">
            {onApplyBreakdownPreview && (
              <>
                <button type="button" className="primary" disabled={disabled} onClick={() => onApplyBreakdownPreview("replace")}>
                  {t("替换现有分镜")}
                </button>
                <button type="button" disabled={disabled} onClick={() => onApplyBreakdownPreview("append")}>
                  {t("追加到末尾")}
                </button>
              </>
            )}
            {onDismissBreakdownPreview && (
              <button type="button" disabled={disabled} onClick={onDismissBreakdownPreview}>{t("放弃")}</button>
            )}
          </div>
        </section>
      )}
      {clips.length === 0 ? (
        <section className="comic-edit-card comic-storyboard-empty">
          {hasScript ? (
            <>
              <h2>{t("从本集剧本一键生成分镜")}</h2>
              <p>
                {t("本集已准备 {0} 字剧本与 {1} 名选角，可直接由 AI 自动拆分为含场景、镜头描述、对白与出镜角色的分镜表，生成后只需微调即可。", [
                  scriptCharCount,
                  cast.length,
                ])}
              </p>
              <div className="comic-actions">
                {onGenerateFromScript && !locked && (
                  <button
                    type="button"
                    className="primary comic-ai-button"
                    disabled={disabled || breakdownBusy}
                    onClick={onGenerateFromScript}
                  >
                    <SparklesIcon size={15} />
                    <span>{t("AI 从本集剧本生成分镜")}</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <h2>{t("还没有分镜")}</h2>
              <p>{t("先在「本集剧本」填写或代入剧本内容，即可由 AI 一键生成分镜；也可以手动添加空白分镜。")}</p>
              <div className="comic-actions">
                {onGoScript && (
                  <button type="button" className="primary" onClick={onGoScript}>{t("去填写本集剧本")}</button>
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        <>
          {allClipsBlank && hasScript && onGenerateFromScript && !locked && !breakdownBusy && !previewClips && (
            <div className="comic-storyboard-ai-banner" role="region" aria-label={t("AI 自动填充空白分镜")}>
              <div className="comic-storyboard-ai-copy">
                <strong><SparklesIcon size={15} /> {t("检测到本集已有剧本与选角，当前分镜尚未填写")}</strong>
                <small>{t("可由 AI 直接根据本集剧本拆出全部场景、镜头、台词并自动绑定出镜角色，省去逐格手动输入。")}</small>
              </div>
              <button
                type="button"
                className="primary comic-ai-button"
                disabled={disabled}
                onClick={onGenerateFromScript}
              >
                <SparklesIcon size={14} />
                <span>{t("AI 一键带入剧本生成分镜")}</span>
              </button>
            </div>
          )}
          {clip && activeDraft && (
            <section
              ref={editorPanel}
              tabIndex={-1}
              className="comic-edit-card comic-clip-editor"
              aria-label={t("分镜设置")}
            >
              <header>
                <div className="comic-editor-heading">
                  {resolvedDramaTitle && (
                    <ComicClipOriginBadge
                      dramaTitle={resolvedDramaTitle}
                      episodeNo={resolvedEpisodeNo}
                      episodeTitle={resolvedEpisodeTitle || resolvedDramaTitle}
                      clipOrdinal={clip.ordinal}
                      totalClips={clips.length}
                    />
                  )}
                  <div className="comic-editor-title-row">
                    <h2>{t("分镜 {0}", [clip.ordinal])}</h2>
                    <div className="comic-cut-badges">
                      <small className="comic-pill" data-tone={clipProgressLabel(clip).tone}>
                        {t("制作进度")} · {t(clipProgressLabel(clip).stage)}
                      </small>
                      <small className="comic-pill" data-tone={clip.progress?.adoptedVideoVersion ? "done" : "idle"}>
                        {t("当前采用版")} ·{" "}
                        {clip.progress?.adoptedVideoVersion != null
                          ? t("版本 {0}", [clip.progress.adoptedVideoVersion])
                          : t("未采用")}
                      </small>
                    </div>
                  </div>
                </div>
                <div className="comic-actions">
                  {onEnhanceClip && (
                    <button type="button" disabled={disabled} onClick={() => onEnhanceClip(clip.id)}>
                      <SparklesIcon size={13} />{t("AI 增强")}
                    </button>
                  )}
                  {onPreTtsSeries && !locked && (
                    <button
                      type="button"
                      disabled={disabled || preTtsSeriesBusy || !hasEpisodeDialogue}
                      onClick={() => void onPreTtsSeries()}
                    >
                      {t(preTtsSeriesBusy ? "全集预合成中…" : "全集预合成定轴")}
                    </button>
                  )}
                  <button type="button" disabled={disabled || clip.ordinal === 1} onClick={() => move(clip.id, clip.ordinal - 2)}>
                    {t("上移")}
                  </button>
                  <button
                    type="button"
                    disabled={disabled || clip.ordinal === clips.length}
                    onClick={() => move(clip.id, clip.ordinal)}
                  >
                    {t("下移")}
                  </button>
                  <button type="button" disabled={disabled} onClick={() => add(clip.id)}>{t("在后面插入")}</button>
                </div>
              </header>
              {(onPreTtsClip || onPreTtsSeries) && !locked && hasEpisodeDialogue && (
                <small>{t(
                  "已有角色未绑定配音时，AI 会按角色资料生成并绑定音色。匹配不到角色时，会根据填写的说话人、台词和分镜生成临时音色。",
                )}</small>
              )}
              {(preTtsNotice || preTtsError) && (
                <div className={preTtsError ? "comic-error" : "comic-compat-box"} role={preTtsError ? "alert" : "status"}>
                  <small>{preTtsError ? t(preTtsError) : preTtsNotice}</small>
                  {preTtsRetryClipId === clip.id && onRetryPreTts && (
                    <button type="button" disabled={disabled || !!preTtsBusyClipId || preTtsSeriesBusy} onClick={onRetryPreTts}>
                      {t("重试这句配音")}
                    </button>
                  )}
                  {onDismissPreTtsFeedback && (
                    <button type="button" onClick={onDismissPreTtsFeedback}>{t("关闭")}</button>
                  )}
                </div>
              )}
              {clipIssues.length > 0 && <ClipIssueBanner issues={clipIssues} cast={cast} disabled={locked}
                onAdapt={adaptedPreview?.changed ? () => edit(clip.id, adaptedPreview.draft) : undefined}
                addCast={characterId => {
                  const member = cast.find(entry => entry.snapshot.characterId === characterId);
                  if (!member || (activeDraft.cast ?? []).some(a => a.characterId === characterId)) return;
                  const slot = member.snapshot.assets.find(asset => asset.kind === "slot" && asset.key === "front")
                    ?? member.snapshot.assets.find(asset => asset.kind === "slot");
                  edit(clip.id, {
                    ...activeDraft,
                    cast: [...(activeDraft.cast ?? []), { characterId, slotKey: slot?.key ?? null, expressionKey: null }],
                  });
                }} />}
              <ClipFields key={clip.id} clipId={clip.id} draft={activeDraft} disabled={locked} cast={cast}
                dramaId={series?.dramaId} dramaTitle={resolvedDramaTitle}
                profile={comicVideoProfile(series?.videoModel ?? null)} generateDisabled={disabled}
                styleKey={series?.styleKey} styleProfile={series?.styleProfile}
                styleReferenceMediaId={series?.styleReferenceMediaId}
                styleReferenceMedia={series?.styleReferenceMedia}
                onPreTts={onPreTtsClip} preTtsBusy={preTtsBusyClipId === clip.id}
                referenceTools={referenceTools} quickAction={quickRefAction?.clipId === clip.id ? quickRefAction : null}
                materialsJumpToken={materialsJumpToken}
                change={draft => edit(clip.id, draft)} />
            </section>
          )}
        </>
      )}
    </div>
    {clip && activeDraft && (
      <div className="comic-storyboard-aside">
        <StoryboardReferences
          draft={activeDraft}
          cast={cast}
          styleMediaId={series?.styleReferenceMediaId}
          aspectRatio={series?.aspectRatio}
          videoModelLabel={videoModelLabel}
          audioModeLabel={activeAudioMode ? t(audioModeSummaryLabels[activeAudioMode]) : undefined}
          defaultVideoMode={Boolean(clip.progress?.keyframeApproved)}
          disabled={disabled}
          locked={locked}
          edit={focusReferences}
          onQuickAction={kind => setQuickRefAction(action => ({ clipId: clip.id, kind, token: (action?.token ?? 0) + 1 }))}
          onUpload={uploadMaterial}
          uploadBusy={!!quickUpload && !quickUpload.error}
          uploadStatus={quickUpload?.clipId === clip.id ? quickUpload : undefined}
          onGenerate={onOpenGeneration ? videoMode => onOpenGeneration(clip.id, videoMode) : undefined}
        />
      </div>
    )}
  </div>;
}

function FilmstripActionsMenu({
  hasClip, locked, disabled, hasScript, breakdownBusy, onCopy, onRemove, onGenerateFromScript, onOpenEditor,
}: {
  hasClip: boolean;
  locked: boolean;
  disabled: boolean;
  hasScript: boolean;
  breakdownBusy: boolean;
  onCopy?: () => void;
  onRemove?: () => void;
  onGenerateFromScript?: () => void;
  onOpenEditor?: () => void;
}) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 12, top: 12 });

  const canClipActions = hasClip && !locked && (onCopy || onRemove);
  const canGenerate = Boolean(onGenerateFromScript && !locked);
  const hasAny = Boolean(canClipActions || canGenerate || onOpenEditor);

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const menuW = 196;
    const left = Math.max(12, Math.min(rect.right - menuW, vw - menuW - 12));
    const placeAbove = vh - rect.bottom < 190 && rect.top > 190;
    setPos(placeAbove ? { left, bottom: Math.max(12, vh - rect.top + 6) } : { left, top: Math.max(12, rect.bottom + 6) });
  }, []);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const closeNow = () => setOpen(false);
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeNow();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closeNow(); };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", closeNow, true);
    window.addEventListener("resize", closeNow);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", closeNow, true);
      window.removeEventListener("resize", closeNow);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!hasAny) return null;

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    updatePos();
    setOpen(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="comic-filmstrip-more"
        aria-label={t("更多操作")}
        title={t("更多操作")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-busy={breakdownBusy || undefined}
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" width={15} height={15} fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("更多操作")}
          className="comic-filmstrip-menu"
          style={{
            left: `${pos.left}px`,
            ...(pos.top !== undefined ? { top: `${pos.top}px` } : { bottom: `${pos.bottom ?? 12}px` }),
          }}
        >
          {hasClip && !locked && onCopy && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => { setOpen(false); onCopy(); }}>
              <CopyIcon size={13} />
              <span>{t("复制分镜")}</span>
            </button>
          )}
          {onGenerateFromScript && !locked && (
            <button
              type="button"
              role="menuitem"
              className="comic-ai-button"
              disabled={disabled || breakdownBusy || !hasScript}
              onClick={() => { setOpen(false); onGenerateFromScript(); }}
            >
              <SparklesIcon size={13} />
              <span>{t(breakdownBusy ? "AI 拆分中…" : "AI 从剧本生成分镜")}</span>
            </button>
          )}
          {onOpenEditor && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onOpenEditor(); }}>
              <VideoReelIcon size={13} />
              <span>{t("成片预览")}</span>
            </button>
          )}
          {hasClip && !locked && onRemove && (
            <>
              <div className="comic-filmstrip-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="comic-filmstrip-delete"
                disabled={disabled}
                onClick={() => { setOpen(false); onRemove(); }}
              >
                <TrashIcon size={13} />
                <span>{t("删除分镜")}</span>
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function ClipFlatRow({
  item, itemDraft, issues, selected, draggable, onSelect, onDragStart, onDragEnd, onDragOver, onDrop,
}: {
  item: ComicDramaClip;
  itemDraft: ComicDramaClipDraft;
  issues: readonly ComicClipCheckIssue[];
  selected: boolean;
  draggable: boolean;
  onSelect: () => void;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  onDrop: (event: DragEvent<HTMLLIElement>) => void;
}) {
  const { t } = useI18n();
  const detailTooltipId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 12, top: 12 });

  const badge = clipProgressLabel(item);
  const frameId = item.progress?.keyframeMediaId;
  const hasVideo = Boolean(item.progress?.adoptedVideoMediaId);
  const adoptedVer = item.progress?.adoptedVideoVersion;
  const title = itemDraft.scene || t("未命名分镜");
  const paddedOrdinal = String(item.ordinal).padStart(2, "0");

  const clearClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };
  const closeDetailNow = useCallback(() => {
    clearClose();
    setDetailOpen(false);
  }, []);
  const updatePos = useCallback(() => {
    const el = rowRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const maxW = Math.min(268, Math.max(200, vw - 24));
    if (vw - rect.right >= 280) {
      const top = Math.max(12, Math.min(rect.top - 8, vh - 248));
      setPos({ left: rect.right + 8, top });
      return;
    }
    const left = Math.max(12, Math.min(rect.left, vw - maxW - 12));
    const placeAbove = vh - rect.bottom < 248 && rect.top > 248;
    setPos(placeAbove ? { left, bottom: Math.max(12, vh - rect.top + 6) } : { left, top: Math.max(12, rect.bottom + 6) });
  }, []);
  const openDetail = () => {
    clearClose();
    updatePos();
    setDetailOpen(true);
  };
  const scheduleClose = () => {
    clearClose();
    closeTimerRef.current = setTimeout(() => setDetailOpen(false), 100);
  };

  useEffect(() => () => clearClose(), []);
  useEffect(() => {
    if (!detailOpen || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closeDetailNow(); };
    window.addEventListener("scroll", closeDetailNow, true);
    window.addEventListener("resize", closeDetailNow);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", closeDetailNow, true);
      window.removeEventListener("resize", closeDetailNow);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [detailOpen, closeDetailNow]);

  return (
    <li
      className={selected ? "comic-cut selected" : "comic-cut"}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <button
        ref={rowRef}
        type="button"
        className="comic-cut-row"
        aria-pressed={selected}
        aria-describedby={detailOpen ? detailTooltipId : undefined}
        onClick={() => { closeDetailNow(); onSelect(); }}
        onMouseEnter={openDetail}
        onMouseLeave={scheduleClose}
      >
        <GripDotsIcon size={11} />
        <span className="comic-cut-number">{paddedOrdinal}</span>
        <span className="comic-cut-title">{title}</span>
      </button>
      {issues.length > 0 && (
        <ClipIssuePill
          ordinal={item.ordinal}
          issues={issues}
          selected={selected}
          onOpen={closeDetailNow}
          onSelect={onSelect}
        />
      )}
      {detailOpen && typeof document !== "undefined" && createPortal(
        <div
          id={detailTooltipId}
          role="tooltip"
          className="comic-cut-detail-popover"
          data-popover="detail"
          style={{
            left: `${pos.left}px`,
            ...(pos.top !== undefined ? { top: `${pos.top}px` } : { bottom: `${pos.bottom ?? 12}px` }),
          }}
          onMouseEnter={clearClose}
          onMouseLeave={scheduleClose}
        >
          <div className="comic-cut-detail-frame">
            {frameId ? (
              <MediaPreview
                key={frameId}
                decorative
                thumbOnly
                title={title}
                media={{ id: frameId, durationMs: null, hasThumbnail: true }}
              />
            ) : (
              <span className="comic-cut-empty">
                {hasVideo ? <VideoReelIcon size={18} /> : <StoryboardIcon size={18} />}
                <span>{t("暂无画面")}</span>
                {!hasVideo && <small>{t("生成或选择素材")}</small>}
              </span>
            )}
            <span className="comic-cut-slate">
              <span className="comic-cut-number">{paddedOrdinal}</span>
            </span>
            {adoptedVer != null && <span className="comic-cut-version">v{adoptedVer}</span>}
            {(hasVideo || selected) && (
              <span className="comic-cut-check" data-adopted={hasVideo || undefined} aria-hidden="true">
                <CheckCircleIcon size={13} />
              </span>
            )}
          </div>
          <div className="comic-cut-detail-body">
            <div className="comic-cut-detail-head">
              <strong>{title}</strong>
              <small className="comic-cut-time" title={formatTimelineSec(itemDraft.durationMs)}>
                {formatSlateTime(itemDraft.durationMs)}
              </small>
            </div>
            <div className="comic-cut-badges">
              <small className="comic-pill" data-tone={badge.tone}>{t(badge.stage)}</small>
              {adoptedVer != null && (
                <small className="comic-pill" data-tone="done">{t("采用 v{0}", [adoptedVer])}</small>
              )}
            </div>
            <small className="comic-cut-detail-meta">
              {t("镜头")} {itemDraft.shots.length} · {t("台词")} {itemDraft.lines.length}
            </small>
          </div>
        </div>,
        document.body,
      )}
    </li>
  );
}

function ClipIssuePill({ ordinal, issues, selected, onOpen, onSelect }: {
  ordinal: number;
  issues: readonly ComicClipCheckIssue[];
  selected: boolean;
  onOpen?: () => void;
  onSelect?: () => void;
}) {
  const { t } = useI18n();
  const tooltipId = useId();
  const triggerRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 12, top: 12 });

  const clearClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };
  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const maxW = Math.min(340, Math.max(200, vw - 24));
    const left = Math.max(12, Math.min(rect.left, vw - maxW - 12));
    const placeAbove = vh - rect.bottom < 220 && rect.top > 220;
    setPos(placeAbove ? { left, bottom: Math.max(12, vh - rect.top + 8) } : { left, top: Math.max(12, rect.bottom + 8) });
  }, []);
  const openPopover = () => {
    clearClose();
    onOpen?.();
    updatePos();
    setOpen(true);
  };
  const scheduleClose = () => {
    clearClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => () => clearClose(), []);
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const closeNow = () => setOpen(false);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closeNow(); };
    window.addEventListener("scroll", closeNow, true);
    window.addEventListener("resize", closeNow);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", closeNow, true);
      window.removeEventListener("resize", closeNow);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return <>
    <small
      ref={triggerRef}
      className="comic-pill comic-pill-trigger"
      data-tone="warn"
      aria-describedby={open ? tooltipId : undefined}
      onClick={onSelect}
      onMouseEnter={openPopover}
      onMouseLeave={scheduleClose}
    >
      {t("{0} 项提醒", [issues.length])}
    </small>
    {open && typeof document !== "undefined" && createPortal(
      <div
        id={tooltipId}
        role="tooltip"
        className="comic-issue-popover"
        style={{
          left: `${pos.left}px`,
          ...(pos.top !== undefined ? { top: `${pos.top}px` } : { bottom: `${pos.bottom ?? 12}px` }),
        }}
        onMouseEnter={clearClose}
        onMouseLeave={scheduleClose}
      >
        <strong>{t("分镜 {0} · {1} 项提醒", [ordinal, issues.length])}</strong>
        <ul>
          {issues.map((issue, idx) => <li key={idx}>{describeComicClipCheckIssue(issue, t)}</li>)}
        </ul>
        {!selected && <small className="comic-issue-popover-hint">{t("点击分镜卡查看并处理")}</small>}
      </div>,
      document.body,
    )}
  </>;
}

function ClipIssueBanner({ issues, cast, disabled, addCast, onAdapt }: {
  issues: ComicClipCheckIssue[]; cast: readonly ComicSeriesCast[]; disabled: boolean;
  addCast: (characterId: string) => void; onAdapt?: () => void;
}) {
  const { t } = useI18n();
  return <div className="comic-issue-banner" role="status">
    <div className="comic-actions">
      <strong>{t("分镜查漏提醒")}</strong>
      {!disabled && onAdapt && (
        <button type="button" onClick={onAdapt}>{t("一键兼容当前模型")}</button>
      )}
    </div>
    <ul>{issues.map((issue, idx) => (
      <li key={idx}>
        <span>{describeComicClipCheckIssue(issue, t)}</span>
        {issue.code === "SPEAKER_NOT_IN_CAST" && !disabled && issue.suggestedCharacterId
          && cast.some(c => c.snapshot.characterId === issue.suggestedCharacterId) && (
          <button type="button" onClick={() => addCast(issue.suggestedCharacterId!)}>{t("一键加入出镜")}</button>
        )}
      </li>
    ))}</ul>
  </div>;
}

type EditorSectionKey = "basics" | "shots" | "lines" | "cast" | "materials";

function scrollElementIntoView(element: HTMLElement | null | undefined) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const block = viewportHeight > 0 && rect.height > viewportHeight - 32 ? "start" : "center";
  element.scrollIntoView?.({ behavior: "smooth", block });
}

function ClipFields({
  clipId, draft, disabled, generateDisabled, cast, dramaId, dramaTitle, profile, styleKey, styleProfile,
  styleReferenceMediaId, styleReferenceMedia, onPreTts, preTtsBusy, referenceTools, quickAction,
  materialsJumpToken, change,
}: {
  clipId: string; draft: ComicDramaClipDraft; disabled: boolean; cast: readonly ComicSeriesCast[];
  dramaId?: string; dramaTitle?: string;
  change: (draft: ComicDramaClipDraft) => void; generateDisabled: boolean; profile?: ComicVideoProfile;
  styleKey?: string; styleProfile?: ComicStyleProfile | null;
  styleReferenceMediaId?: string | null; styleReferenceMedia?: ComicMedia | null;
  onPreTts?: (clipId: string) => Promise<void>; preTtsBusy?: boolean;
  referenceTools: Ref<HTMLDivElement>;
  quickAction?: { kind: QuickReferenceKind; token: number } | null;
  materialsJumpToken?: number;
}) {
  const { t } = useI18n();
  const framing = useComicChoices("framing");
  const movement = useComicChoices("movement");
  const emotions = useComicChoices("emotion");
  const [picker, setPicker] = useState<{ kind: QuickMaterialKind; shotIndex?: number; focusToken?: number } | null>(null);
  const [generating, setGenerating] = useState<ComicMaterialImageKind | null>(null);
  const [imageTask, setImageTask] = useState<{ kind: ComicMaterialImageKind; name: string; id: string } | null>(null);
  const [videoRefOpenToken, setVideoRefOpenToken] = useState(0);
  const [highlightedSection, setHighlightedSection] = useState<EditorSectionKey | null>(null);
  const basicsRef = useRef<HTMLDivElement>(null);
  const shotsRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const castRef = useRef<HTMLDivElement>(null);
  const materialsRef = useRef<HTMLDivElement>(null);
  const castSelectRef = useRef<HTMLSelectElement>(null);
  const videoInputsRef = useRef<HTMLDetailsElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastQuickToken = useRef(0);
  const lastMaterialsToken = useRef(0);

  const flashSection = useCallback((section: EditorSectionKey) => {
    setHighlightedSection(section);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedSection(current => (current === section ? null : current));
    }, 1100);
  }, []);

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
  }, []);

  const jumpToSection = useCallback((section: EditorSectionKey) => {
    const targetMap: Record<EditorSectionKey, HTMLElement | null> = {
      basics: basicsRef.current,
      shots: shotsRef.current,
      lines: linesRef.current,
      cast: castRef.current,
      materials: materialsRef.current,
    };
    scrollElementIntoView(targetMap[section]);
    flashSection(section);
  }, [flashSection]);

  useEffect(() => {
    if (!materialsJumpToken || materialsJumpToken === lastMaterialsToken.current) return;
    lastMaterialsToken.current = materialsJumpToken;
    jumpToSection("materials");
  }, [materialsJumpToken, jumpToSection]);

  useEffect(() => {
    if (!quickAction || quickAction.token === lastQuickToken.current) return;
    lastQuickToken.current = quickAction.token;
    if (quickAction.kind === "scene" || quickAction.kind === "prop" || quickAction.kind === "sound") {
      setPicker({ kind: quickAction.kind, focusToken: quickAction.token });
      flashSection("materials");
    } else if (quickAction.kind === "cast") {
      castSelectRef.current?.focus({ preventScroll: true });
      scrollElementIntoView(castRef.current ?? castSelectRef.current);
      flashSection("cast");
    } else if (quickAction.kind === "videoRef") {
      setVideoRefOpenToken(quickAction.token);
      scrollElementIntoView(videoInputsRef.current);
      flashSection("materials");
    }
  }, [quickAction, flashSection]);
  const firstFraming = framing.find(entry => !entry.inactive)?.key;
  const firstMovement = movement.find(entry => !entry.inactive)?.key;
  const update = (values: Partial<ComicDramaClipDraft>) => change({ ...draft, ...values });
  const updateShot = (index: number, values: Partial<ComicDramaClipDraft["shots"][number]>) =>
    update({ shots: draft.shots.map((shot, i) => i === index ? { ...shot, ...values } : shot) });
  const updateLine = (index: number, values: Partial<ComicDramaClipDraft["lines"][number]>) =>
    update({ lines: draft.lines.map((line, i) => i === index ? { ...line, ...values } : line) });
  const setShots = (shots: ComicDramaClipDraft["shots"]) => {
    if (!shots.length) return;
    const share = Math.floor(100 / shots.length);
    update({ shots: shots.map((shot, i) => ({ ...shot, durationShare: i === shots.length - 1 ? 100 - share * i : share })) });
  };
  const bindMaterial = (target: { kind: QuickMaterialKind; shotIndex?: number }, ref: ComicMaterialRef) => {
    if (target.kind === "sound" && typeof target.shotIndex === "number") {
      const shot = draft.shots[target.shotIndex];
      if (shot) {
        const current = shot.sfxRefs ?? [];
        if (current.length < 5) {
          const nextRef: ComicShotSfxRef = { ...ref, position: "start" };
          updateShot(target.shotIndex, { sfxRefs: [...current, nextRef] });
        }
      }
    } else {
      const patch = clipMaterialPatch(draft, target.kind, ref);
      if (patch) update(patch);
    }
    setPicker(null);
  };
  const pickMaterial = (target: { kind: QuickMaterialKind; shotIndex?: number }, material: ComicMaterial) =>
    bindMaterial(target, { materialId: material.id, mediaId: material.media.id, name: material.name });
  const castNames = cast.map(entry => entry.snapshot.name);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const input = draft.videoInputs;
  const refs = input?.references ?? [];
  const audioMode = resolveComicClipAudioMode(input);
  const preTts = input?.preTts;
  const preTtsFresh = isComicPreTtsFresh(draft.lines, preTts);
  const hasSpokenLines = draft.lines.some(entry => entry.text.trim().length > 0);
  useEffect(() => {
    setPreviewUrl(null);
  }, [preTts?.masterMediaId]);
  const togglePreview = async () => {
    if (!preTts?.masterMediaId) return;
    if (previewUrl) {
      setPreviewUrl(null);
      return;
    }
    setPreviewBusy(true);
    try {
      const { url } = await comicLibraryApi.links(preTts.masterMediaId);
      setPreviewUrl(url);
    } catch {
      setPreviewUrl(null);
    } finally {
      setPreviewBusy(false);
    }
  };
  const materialRefCount = (draft.sceneRef ? 1 : 0)
    + (draft.propRefs?.length ?? 0)
    + (draft.sfxRefs?.length ?? 0)
    + refs.length;
  return <fieldset disabled={disabled} className="comic-clip-fields">
    <nav className="comic-editor-jumpbar" aria-label={t("快速定位")}>
      <button type="button" onClick={() => jumpToSection("basics")}>{t("基础设置")}</button>
      <button type="button" onClick={() => jumpToSection("shots")}>
        {t("镜头")}<small>{draft.shots.length}</small>
      </button>
      <button type="button" onClick={() => jumpToSection("lines")}>
        {t("台词")}<small>{draft.lines.length}</small>
      </button>
      <button type="button" onClick={() => jumpToSection("cast")}>
        {t("出镜人物")}<small>{(draft.cast ?? []).length}</small>
      </button>
      <button type="button" onClick={() => jumpToSection("materials")}>
        {t("素材引用")}<small>{materialRefCount}</small>
      </button>
    </nav>

    <div ref={basicsRef} className="comic-editor-section" data-highlight={highlightedSection === "basics" || undefined}>
      <div className="comic-fields comic-clip-basics">
        <label>{t("场景")}<input maxLength={1000} value={draft.scene} onChange={event => update({ scene: event.target.value })} /></label>
        <label>{t("时长（秒）")}<input type="number" min={0.001} max={60} step="0.001" value={draft.durationMs / 1000}
          onChange={event => {
            const ms = Math.round(event.currentTarget.valueAsNumber * 1000);
            if (Number.isFinite(ms) && ms >= 1 && ms <= 60_000) update({ durationMs: ms });
          }} /></label>
        <label>{t("音频来源模式")}
          <select aria-label={t("音频来源模式")} value={audioMode} onChange={event => {
            const nextMode = event.target.value as ComicVideoAudioMode;
            update({ videoInputs: { ...input, references: refs, audioMode: nextMode } });
          }}>
            <option value="audio_driven">{t("音频驱动口型（先 TTS 定轴，再驱动生视频）")}</option>
            <option value="silent_tts">{t("无声生成 + 后期配音（可先预合成定轴锁时长）")}</option>
            <option value="native_audio">{t("模型原生音画对白（含人声，后期仅铺字幕）")}</option>
            <option value="reference_audio">{t("手动外部参考音频驱动口型")}</option>
          </select>
        </label>
      </div>
    </div>

    <div ref={shotsRef} className="comic-editor-section" data-highlight={highlightedSection === "shots" || undefined}>
      <div className="comic-section-heading">
        <h3><span>{t("镜头")}</span><small className="comic-section-count">{draft.shots.length}</small></h3>
        <button type="button" disabled={draft.shots.length >= 3 || !firstFraming || !firstMovement} onClick={() => {
          if (firstFraming && firstMovement) setShots([...draft.shots, {
            id: crypto.randomUUID(), framingKey: firstFraming, movementKey: firstMovement, description: "", durationShare: 100,
          }]);
        }}>＋ {t("添加镜头")}</button>
      </div>
      {draft.shots.map((shot, index) => <div className="comic-subcard comic-shot-card" key={shot.id}>
        <div className="comic-actions">
          <label>{t("景别")}<DictionaryOptions choices={framing} value={shot.framingKey} existing={shot.framingKey}
            onChange={event => updateShot(index, { framingKey: event.target.value })} /></label>
          <label>{t("运镜")}<DictionaryOptions choices={movement} value={shot.movementKey} existing={shot.movementKey}
            onChange={event => updateShot(index, { movementKey: event.target.value })} /></label>
          <label className="comic-share-field">{t("时长占比（%）")}
            <input type="number" min={1} max={100} value={shot.durationShare} disabled={draft.shots.length <= 1}
              onChange={event => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isFinite(value)) update({ shots: rebalanceShotDurationShares(draft.shots, index, value) });
              }} />
          </label>
          <button type="button" disabled={(shot.sfxRefs?.length ?? 0) >= 5} onClick={() => setPicker({ kind: "sound", shotIndex: index })}>
            ＋ {t("镜头音效")}
          </button>
          <button type="button" disabled={draft.shots.length <= 1} onClick={() => setShots(draft.shots.filter(item => item.id !== shot.id))}>
            {t("删除镜头")}
          </button>
        </div>
        <label>{t("镜头描述")}<textarea rows={2} maxLength={2000} value={shot.description}
          onChange={event => updateShot(index, { description: event.target.value })} /></label>
        {(shot.sfxRefs?.length ?? 0) > 0 && (
          <div className="comic-ref-chips comic-shot-sfx-list">
            {(shot.sfxRefs ?? []).map((sfx, sfxIndex) => (
              <span className="comic-ref-chip comic-shot-sfx-chip" key={`${sfx.mediaId}-${sfxIndex}`}>
                <span>{t("音效")} · {sfx.name ?? sfx.materialId.slice(0, 8)}</span>
                <select aria-label={t("音效入点位置")} value={sfx.position ?? "start"} onChange={event => {
                  const pos = event.target.value as ComicShotSfxPosition;
                  const nextSfx = (shot.sfxRefs ?? []).map((item, i) => i === sfxIndex ? { ...item, position: pos, offsetMs: undefined } : item);
                  updateShot(index, { sfxRefs: nextSfx });
                }}>
                  <option value="start">{t("镜头开始")}</option>
                  <option value="middle">{t("镜头中段")}</option>
                  <option value="end">{t("镜头结尾")}</option>
                </select>
                <button type="button" aria-label={t("移除")} onClick={() => {
                  const nextSfx = (shot.sfxRefs ?? []).filter((_, i) => i !== sfxIndex);
                  updateShot(index, { sfxRefs: nextSfx.length ? nextSfx : undefined });
                }}>×</button>
              </span>
            ))}
          </div>
        )}
        {picker && picker.shotIndex === index && (
          <MaterialRefPicker kind="sound" currentDramaId={dramaId} choose={mat => pickMaterial(picker, mat)} close={() => setPicker(null)} />
        )}
      </div>)}
    </div>

    <div ref={linesRef} className="comic-editor-section" data-highlight={highlightedSection === "lines" || undefined}>
      <div className="comic-section-heading">
        <h3><span>{t("台词")}</span><small className="comic-section-count">{draft.lines.length}</small></h3>
        <button type="button" disabled={draft.lines.length >= 30} onClick={() => update({
          lines: [...draft.lines, { id: crypto.randomUUID(), speaker: null, text: "", emotionKey: null, speed: 1 }],
        })}>＋ {t("添加台词")}</button>
      </div>
      {(hasSpokenLines || audioMode === "audio_driven" || preTts) && (
        <div className="comic-pre-tts-bar" role="region" aria-label={t("先 TTS 定轴状态")}>
          <div className="comic-pre-tts-meta">
            <div className="comic-actions">
              {onPreTts && !disabled && (
                <button
                  type="button"
                  className={audioMode === "audio_driven" && !preTtsFresh ? "primary" : undefined}
                  disabled={preTtsBusy || !hasSpokenLines}
                  onClick={() => void onPreTts(clipId)}
                >
                  {t(preTtsBusy ? "预合成中…" : preTts ? "重新预合成定轴" : "预合成配音并定轴")}
                </button>
              )}
              {preTts && (
                <button type="button" disabled={previewBusy} onClick={() => void togglePreview()}>
                  {t(previewUrl ? "收起试听" : "试听预合成干声")}
                </button>
              )}
              {preTts && preTtsFresh && (
                <>
                  <small className="comic-pill" data-tone={preTts.exceedsMaxSeconds ? "issue" : "done"}>
                    {t("实测语音 {0} 秒 · 建议分镜 {1} 秒", [
                      +(preTts.speechDurationMs / 1000).toFixed(1),
                      +(preTts.recommendedDurationMs / 1000).toFixed(0),
                    ])}
                  </small>
                  <small
                    className="comic-pill"
                    data-tone={comicPreTtsFitsDuration(draft.durationMs, preTts) ? "done" : "issue"}
                  >
                    {t("余量 {0} 秒", [+((draft.durationMs - preTts.speechDurationMs) / 1000).toFixed(1)])}
                  </small>
                </>
              )}
              {preTts && !preTtsFresh && (
                <small className="comic-pill" data-tone="issue">{t("台词已改，定轴已过期")}</small>
              )}
            </div>
            {audioMode === "silent_tts" && !preTtsFresh && hasSpokenLines && (
              <small>{t("后期配音也建议先预合成定轴，自动锁定分镜时长 ≥ 实测语音 + 0.5 秒，避免画面比配音短。")}</small>
            )}
            {audioMode === "audio_driven" && profile && !profile.referenceMedia.audioOnly && (
              <small>{t("当前模型不支持仅单传音频，生成时需保留角色/场景参考图或已确认首帧。")}</small>
            )}
          </div>
          {previewUrl && (
            <audio className="comic-pre-tts-audio" controls preload="metadata" src={previewUrl} />
          )}
        </div>
      )}
      {draft.lines.map((line, index) => {
        const isCastSpeaker = !!line.speaker && castNames.includes(line.speaker);
        const selectVal = !line.speaker ? "__narrator__" : isCastSpeaker ? line.speaker : "__custom__";
        return <div className="comic-subcard comic-line-card" key={line.id}>
          <div className="comic-actions">
            <label>{t("说话人")}
              <select aria-label={t("从选角选择说话人")} value={selectVal} onChange={event => {
                const val = event.target.value;
                if (val === "__narrator__") updateLine(index, { speaker: null });
                else if (val === "__custom__") updateLine(index, { speaker: isCastSpeaker || !line.speaker ? t("自定义角色") : line.speaker });
                else updateLine(index, { speaker: val });
              }}>
                <option value="__narrator__">{t("旁白")}</option>
                {cast.map(({ snapshot }) => <option key={snapshot.characterId} value={snapshot.name}>{snapshot.name}</option>)}
                <option value="__custom__">{t("自定义说话人")}</option>
              </select>
            </label>
            {selectVal === "__custom__" && (
              <label>{t("说话人名称")}<input maxLength={120} value={line.speaker ?? ""} placeholder={t("旁白")}
                onChange={event => updateLine(index, { speaker: event.target.value || null })} /></label>
            )}
            <label>{t("情绪")}<DictionaryOptions choices={emotions} value={line.emotionKey ?? ""} existing={line.emotionKey} empty="—"
              onChange={event => updateLine(index, { emotionKey: event.target.value || null })} /></label>
            <label>{t("语速")}<select value={line.speed} onChange={event => updateLine(index, { speed: Number(event.target.value) })}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
            </select></label>
            <button type="button" onClick={() => update({ lines: draft.lines.filter(item => item.id !== line.id) })}>{t("删除台词")}</button>
          </div>
          <label>{t("台词文本")}<textarea rows={2} maxLength={1000} value={line.text}
            onChange={event => updateLine(index, { text: event.target.value })} /></label>
        </div>;
      })}
    </div>

    <div ref={castRef} className="comic-editor-section" data-highlight={highlightedSection === "cast" || undefined}>
      <ClipCast cast={cast} current={draft.cast ?? []} selectRef={castSelectRef} change={actors => update({ cast: actors })} />
    </div>

    <div ref={materialsRef} className="comic-editor-section" data-highlight={highlightedSection === "materials" || undefined}>
      <div ref={referenceTools} tabIndex={-1} className="comic-section-heading">
        <h3><span>{t("场景 / 道具 / 音效素材引用")}</span></h3>
        <div className="comic-actions">
          <button type="button" onClick={() => setPicker({ kind: "scene" })}>{t(draft.sceneRef ? "更换场景图" : "绑定场景图")}</button>
          <button type="button" disabled={(draft.propRefs?.length ?? 0) >= 10} onClick={() => setPicker({ kind: "prop" })}>
            ＋ {t("绑定道具图")}
          </button>
          <button type="button" disabled={(draft.sfxRefs?.length ?? 0) >= 10} onClick={() => setPicker({ kind: "sound" })}>
            ＋ {t("绑定分镜音效")}
          </button>
          <button type="button" disabled={generateDisabled} onClick={() => setGenerating("scene")}>{t("生成场景图")}</button>
          <button type="button" disabled={generateDisabled || (draft.propRefs?.length ?? 0) >= 10}
            onClick={() => setGenerating("prop")}>{t("生成道具图")}</button>
        </div>
      </div>
      {(draft.sceneRef || (draft.propRefs?.length ?? 0) > 0 || (draft.sfxRefs?.length ?? 0) > 0) && (
        <div className="comic-ref-chips">
          {draft.sceneRef && <span className="comic-ref-chip">
            <span>{t("场景")} · {draft.sceneRef.name ?? draft.sceneRef.materialId.slice(0, 8)}</span>
            <button type="button" aria-label={t("移除")} onClick={() => update({ sceneRef: null })}>×</button>
          </span>}
          {(draft.propRefs ?? []).map(ref => <span className="comic-ref-chip" key={ref.mediaId}>
            <span>{t("道具")} · {ref.name ?? ref.materialId.slice(0, 8)}</span>
            <button type="button" aria-label={t("移除")}
              onClick={() => update({ propRefs: (draft.propRefs ?? []).filter(item => item.mediaId !== ref.mediaId) })}>×</button>
          </span>)}
          {(draft.sfxRefs ?? []).map(ref => <span className="comic-ref-chip" key={ref.mediaId}>
            <span>{t("音效")} · {ref.name ?? ref.materialId.slice(0, 8)}</span>
            <button type="button" aria-label={t("移除")}
              onClick={() => update({ sfxRefs: (draft.sfxRefs ?? []).filter(item => item.mediaId !== ref.mediaId) })}>×</button>
          </span>)}
        </div>
      )}
      {picker && picker.shotIndex === undefined && (
        <MaterialRefPicker key={picker.kind} kind={picker.kind} currentDramaId={dramaId} focusToken={picker.focusToken}
          choose={mat => pickMaterial(picker, mat)} close={() => setPicker(null)} />
      )}
      {generating && !generateDisabled && <MaterialImageGeneration kind={generating}
        dramaId={dramaId} dramaTitle={dramaTitle} lockDrama={Boolean(dramaId)}
        styleKey={styleKey}
        styleProfile={styleProfile} styleReferenceMediaId={styleReferenceMediaId} styleReferenceMedia={styleReferenceMedia}
        initialDescription={generating === "scene" ? draft.scene : undefined} close={() => setGenerating(null)}
        submitted={(result, name) => setImageTask({ kind: generating, name, id: result.id })} />}
      {imageTask && <StoryboardMaterialResult key={imageTask.id} task={imageTask}
        disabled={generateDisabled || imageTask.kind === "prop" && (draft.propRefs?.length ?? 0) >= 10}
        bind={ref => { bindMaterial(imageTask, ref); setImageTask(null); }} close={() => setImageTask(null)} />}
      <ClipVideoInputs
        draft={draft}
        cast={cast}
        dramaId={dramaId}
        profile={profile}
        detailsRef={videoInputsRef}
        openToken={videoRefOpenToken}
        change={videoInputs => update({ videoInputs })}
      />
    </div>
  </fieldset>;
}

function StoryboardMaterialResult({ task, disabled, bind, close }: {
  task: { id: string; name: string }; disabled: boolean; bind: (ref: ComicMaterialRef) => void; close: () => void;
}) {
  const { t } = useI18n();
  const load = useCallback((signal: AbortSignal) => comicGenerationApi.status(task.id, signal), [task.id]);
  const { current, failed, refresh } = useGenerationHistory(load, 5_000, 0, {
    shouldPoll: data => data.active || hasActiveComicTakes(data.takes),
  });
  const take = current?.takes[0];
  const mediaId = take?.state === "ready" ? take.mediaId : null;
  return <div className="comic-track-picker">
    <strong>{task.name}</strong>
    {failed && <button type="button" onClick={refresh}>{t("重新读取")}</button>}
    {take ? <ComicTakeStatus take={take} /> : !failed && <small role="status">{t("加载中…")}</small>}
    {take && <ImageTakeActions take={take} refreshed={refresh} />}
    {take && mediaId && <MediaPreview media={{ id: mediaId, hasThumbnail: true, durationMs: null }} title={task.name} thumbOnly />}
    <div className="comic-actions">
      {take && mediaId && <button type="button" disabled={disabled} onClick={() => bind({ materialId: take.targetId, mediaId, name: task.name })}>
        {t("绑定到此分镜")}
      </button>}
      <button type="button" onClick={close}>{t("关闭")}</button>
    </div>
  </div>;
}

function ClipVideoInputs({ draft, cast, dramaId, profile, detailsRef, openToken, change }: {
  draft: ComicDramaClipDraft; cast: readonly ComicSeriesCast[]; dramaId?: string; profile?: ComicVideoProfile;
  detailsRef?: Ref<HTMLDetailsElement>; openToken?: number;
  change: (value: ComicDramaClipDraft["videoInputs"]) => void;
}) {
  const { t } = useI18n();
  const input = draft.videoInputs;
  const refs = input?.references ?? [];
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openToken) setOpen(true);
  }, [openToken]);
  const [pick, setPick] = useState<ComicVideoMaterialRef["kind"] | null>(null);
  const [media, setMedia] = useState<Record<string, ComicMedia | undefined>>({});
  const savedRefs = useRef(refs);
  savedRefs.current = refs;
  const refKey = refs.map(ref => `${ref.materialId}:${ref.mediaId}`).join(",");
  useEffect(() => {
    if (!open || !refKey) return;
    const controller = new AbortController();
    void Promise.all(savedRefs.current.map(async ref => {
      const versions = await comicLibraryApi.materialVersions(ref.materialId, controller.signal).catch(() => []);
      return [ref.mediaId, versions.find(item => item.media.id === ref.mediaId)?.media] as const;
    })).then(values => { if (!controller.signal.aborted) setMedia(Object.fromEntries(values)); });
    return () => controller.abort();
  }, [open, refKey]);
  const seconds = (items: ComicVideoMaterialRef[]) => {
    if (!items.every(ref => media[ref.mediaId]?.durationMs)) return t("待核实");
    return `${items.reduce((sum, ref) => sum + (media[ref.mediaId]?.durationMs ?? 0), 0) / 1000} s`;
  };
  const pickMime = pick === "last_frame" ? "image" : pick;
  const update = (value: Partial<NonNullable<ComicDramaClipDraft["videoInputs"]>>) => change({ ...input, references: refs, ...value });
  const foldedCount = countComicClipFoldedReferences(draft, { cast });
  const hasAdaptation = foldedCount > 0 || Boolean(input?.modelAdaptation?.originalResolution) || Boolean(input?.modelAdaptation?.originalSourceDuration);
  return <details ref={detailsRef} open={open} className="comic-video-references" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("分镜视频输入（{0}）", [refs.length])}</summary>
    <div className="comic-clip-fields">
      <small className="comic-safe-hint">
        {t("跨模型安全范围：{0}–{1} 整秒 · ≤{2} 张图 · ≤{3} 个文件 · 音视频各 ≤{4} 秒 · 音频不单传", [
          COMIC_VIDEO_SAFE_COMMON_LIMITS.minSeconds,
          COMIC_VIDEO_SAFE_COMMON_LIMITS.maxSeconds,
          COMIC_VIDEO_SAFE_COMMON_LIMITS.maxImages,
          COMIC_VIDEO_SAFE_COMMON_LIMITS.maxTotalFiles,
          COMIC_VIDEO_SAFE_COMMON_LIMITS.maxAudioTotalSeconds,
        ])}
      </small>
      {hasAdaptation && (
        <div className="comic-compat-box" role="note">
          <small>
            {t("已启用模型兼容适配（折叠 {0} 张超限参考图{1}），原绑定已保留，切回高规格模型可自动恢复。", [
              foldedCount,
              input?.modelAdaptation?.originalResolution ? ` · ${t("原分辨率 {0}", [input.modelAdaptation.originalResolution])}` : "",
            ])}
          </small>
          <button type="button" onClick={() => update({
            resolution: input?.modelAdaptation?.originalResolution ?? input?.resolution,
            sourceDuration: input?.modelAdaptation?.originalSourceDuration ? true : input?.sourceDuration,
            modelAdaptation: undefined,
          })}>{t("恢复原绑定")}</button>
        </div>
      )}
      {profile && <>
        <small role={comicVideoDurationSupported(draft.durationMs, profile) ? undefined : "status"}>
          {t("目标时长 {0} 秒 · 允许 4–{1} 整秒", [draft.durationMs / 1000, profile.shotMaxSeconds])}
        </small>
        <label>{t("输出分辨率")}<select aria-label={t("输出分辨率")} value={input?.resolution ?? ""} onChange={event => {
          const resolution = profile.resolutions.find(value => value === event.target.value);
          update({ resolution });
        }}>
          <option value="">{t("默认")} · {profile.resolution}</option>
          {input?.resolution && !profile.resolutions.includes(input.resolution) && <option value={input.resolution}>
            {input.resolution} · {t("超出模型限制")}
          </option>}
          {profile.resolutions.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        {profile.operations.includes("extend") && <label className="comic-video-replace">
          <input type="checkbox" checked={!!input?.sourceDuration}
            onChange={event => update({ sourceDuration: event.target.checked ? true : undefined })} />
          {t("延长时使用自动时长")}
        </label>}
        <div className="comic-actions">
          {(["image", "audio", "video"] as const).map(kind => {
            const items = refs.filter(ref => ref.kind === kind);
            const max = kind === "image" ? profile.referenceImages.total : profile.referenceMedia.count;
            return <small key={kind}>{t(videoInputLabels[kind])} {items.length}/{max}
              {kind !== "image" && ` · ${seconds(items)} / ${profile.shotMaxSeconds} s`}</small>;
          })}
          <small>{t("已手动绑定 {0} / {1} 个参考文件", [refs.filter(ref => ref.kind !== "last_frame").length, profile.referenceMedia.totalFiles])}</small>
        </div>
      </>}
      <div className="comic-actions">
        {(Object.keys(videoInputLabels) as ComicVideoMaterialRef["kind"][]).map(kind =>
          <button type="button" key={kind} disabled={refs.length >= 51} onClick={() => setPick(kind)}>
            {t("绑定{0}", [t(videoInputLabels[kind])])}
          </button>)}
      </div>
      {refs.map(ref => <div className="comic-actions" key={`${ref.kind}:${ref.mediaId}`}>
        <small>{t(videoInputLabels[ref.kind])} · {ref.name ?? ref.mediaId.slice(0, 8)}
          {(ref.kind === "video" || ref.kind === "audio") && ` · ${seconds([ref])}`}</small>
        <button type="button" onClick={() => update({ references: refs.filter(item => item !== ref) })}>{t("移除")}</button>
      </div>)}
      {pick && pickMime && <MaterialRefPicker key={pick} kind={pick === "video" ? "other" : undefined} mime={pickMime} currentDramaId={dramaId}
        choose={item => {
          const ref = { kind: pick, materialId: item.id, mediaId: item.media.id, name: item.name };
          const kept = refs.filter(existing => existing.kind !== pick || (pick !== "last_frame" && existing.materialId !== item.id));
          setMedia(current => ({ ...current, [item.media.id]: item.media }));
          update({ references: [...kept, ref] });
          setPick(null);
        }} close={() => setPick(null)} />}
    </div>
  </details>;
}

function MaterialRefPicker({ kind, mime, currentDramaId, focusToken, choose, close }: {
  kind?: ComicMaterialKind;
  mime?: "image" | "audio" | "video";
  currentDramaId?: string;
  focusToken?: number;
  choose: (material: ComicMaterial) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  const dramas = useComicDramaOptions();
  const [dramaFilter, setDramaFilter] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ComicLibraryPage<ComicMaterial> | "error" | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const pendingScrollToken = useRef<number | null>(null);
  useEffect(() => {
    if (!focusToken) return;
    searchInput.current?.focus({ preventScroll: true });
    scrollElementIntoView(pickerRef.current);
    pendingScrollToken.current = dataRef.current === null ? focusToken : null;
  }, [focusToken]);
  useEffect(() => {
    if (data === null || !pendingScrollToken.current) return;
    pendingScrollToken.current = null;
    scrollElementIntoView(pickerRef.current);
  }, [data]);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void comicLibraryApi.materials({
      ...(kind ? { kind } : {}),
      ...(mime ? { mime } : {}),
      ...(dramaFilter ? { dramaId: dramaFilter } : {}),
      query,
      page: String(page),
    }, controller.signal).then(res => {
      if (!controller.signal.aborted) setData(res);
    }).catch(() => { if (!controller.signal.aborted) setData("error"); });
    return () => controller.abort();
  }, [kind, mime, dramaFilter, query, page]);
  return <div ref={pickerRef} className="comic-track-picker">
    <div className="comic-actions">
      <label>{t("搜索素材")}<input ref={searchInput} value={query} maxLength={120}
        onChange={e => { setQuery(e.target.value); setPage(1); }} /></label>
      <label>
        {t("按剧目筛选")}
        <select aria-label={t("按归属剧目筛选")} value={dramaFilter} onChange={e => { setDramaFilter(e.target.value); setPage(1); }}>
          <option value="">{t("全部剧目（含跨剧）")}</option>
          {currentDramaId && <option value={currentDramaId}>{t("仅本剧素材")}</option>}
          <option value="unassigned">{t("通用素材")}</option>
          {dramas.filter(item => item.id !== currentDramaId).map(item => (
            <option key={item.id} value={item.id}>{`《${item.title}》`}</option>
          ))}
        </select>
      </label>
      <button type="button" onClick={close}>{t("取消")}</button>
    </div>
    {data === null ? <p role="status">{t("加载中…")}</p> : data === "error" ? <p role="alert">{t("操作失败，请重试")}</p> : (
      data.entries.length === 0 ? <p>{t("暂无匹配的素材")}</p> : (
        <div className="comic-library-grid">
          {data.entries.map(item => (
            <article key={item.id} className="comic-library-card">
              <MediaPreview media={item.media} title={item.name} thumbOnly />
              <strong>{item.name}</strong>
              <small className="comic-drama-origin-tag" data-unassigned={!item.dramaTitle ? "true" : undefined}>
                {item.dramaTitle ? (item.dramaId === currentDramaId ? t("本剧") : `《${item.dramaTitle}》`) : t("通用素材")}
              </small>
              {mime && <small>{[item.media.width && item.media.height ? `${item.media.width}×${item.media.height}` : "",
                item.media.durationMs ? `${item.media.durationMs / 1000} s` : "", `${(item.media.sizeBytes / 1e6).toFixed(1)} MB`].filter(Boolean).join(" · ")}</small>}
              <button type="button" onClick={() => choose(item)}>{t("选择此素材")}</button>
            </article>
          ))}
        </div>
      )
    )}
    {data && data !== "error" && (page > 1 || data.more) && <div className="comic-actions">
      <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t("上一页")}</button>
      <button type="button" disabled={!data.more} onClick={() => setPage(p => p + 1)}>{t("下一页")}</button>
    </div>}
  </div>;
}


function ClipCast({ cast, current, selectRef, change }: {
  cast: readonly ComicSeriesCast[]; current: ComicClipCasting; selectRef?: Ref<HTMLSelectElement>; change: (value: ComicClipCasting) => void;
}) {
  const { t, locale } = useI18n();
  const slots = useComicChoices("slot");
  const expressions = useComicChoices("expression");
  const choices = cast.filter(entry => !current.some(actor => actor.characterId === entry.snapshot.characterId));
  const add = (id: string) => {
    const snapshot = choices.find(entry => entry.snapshot.characterId === id)?.snapshot;
    if (!snapshot) return;
    const slot = snapshot.assets.find(asset => asset.kind === "slot" && asset.key === "front") ??
      snapshot.assets.find(asset => asset.kind === "slot");
    change([...current, { characterId: id, slotKey: slot?.key ?? null, expressionKey: null }]);
  };
  return <>
    <div className="comic-section-heading comic-cast-heading">
      <h3><span>{t("出镜人物")}</span><small className="comic-section-count">{current.length}</small></h3>
      <label className="comic-actor-add">
        <span>{t("添加出镜角色")}</span>
        <select
          ref={selectRef}
          aria-label={t("添加出镜角色")}
          value=""
          disabled={!choices.length || current.length >= 32}
          onChange={event => add(event.target.value)}
        >
          <option value="">{t(cast.length === 0 ? "先在选角中添加角色" : "请选择")}</option>
          {choices.map(({ snapshot }) => <option value={snapshot.characterId} key={snapshot.characterId}>{snapshot.name}</option>)}
        </select>
      </label>
    </div>
    {current.map((actor, index) => {
      const member = cast.find(entry => entry.snapshot.characterId === actor.characterId);
      if (!member) return null;
      const { snapshot } = member;
      const appearanceSlots = snapshot.assets.filter(asset => asset.kind === "slot");
      const asset = (actor.slotKey ? comicCastReferenceAsset(member, "slot", actor.slotKey) : undefined)
        ?? (actor.expressionKey ? comicCastReferenceAsset(member, "expression", actor.expressionKey) : undefined);
      const monogram = Array.from(snapshot.name)[0] ?? "角";
      const update = (fields: Partial<typeof actor>) => change(current.map((entry, i) => i === index ? { ...entry, ...fields } : entry));
      return <div className="comic-subcard comic-cast-row" key={actor.characterId}>
        <div className="comic-cast-identity">
          <div className="comic-cast-avatar">
            <span className="comic-element-monogram">{monogram}</span>
            {asset?.media.id && (
              <MediaPreview
                key={asset.media.id}
                decorative
                thumbOnly
                title={snapshot.name}
                media={{ id: asset.media.id, hasThumbnail: true, durationMs: null }}
              />
            )}
          </div>
          <div className="comic-cast-name">
            <strong>{snapshot.name}</strong>
            <small>{snapshot.outfitName}</small>
          </div>
        </div>
        <div className="comic-cast-controls">
          <label>{t("造型槽位")}<select value={actor.slotKey ?? (!appearanceSlots.length && !actor.descriptionOnly ? ":auto" : "")}
            onChange={event => {
              const value = event.target.value;
              update({ slotKey: value === ":auto" ? null : value || null, descriptionOnly: value === "" ? true : undefined });
            }}>
            {!appearanceSlots.length && <option value=":auto">{t("自动使用定妆照")}</option>}
            <option value="">{t("仅用角色描述")}</option>
            {appearanceSlots.map(item =>
              <option value={item.key} key={item.key}>{slots.find(row => row.key === item.key)?.labels[locale] ?? item.key}</option>)}
          </select></label>
          <label>{t("表情")}<select value={actor.expressionKey ?? ""} onChange={event => update({ expressionKey: event.target.value || null })}>
            <option value="">—</option>
            {snapshot.assets.filter(item => item.kind === "expression").map(item =>
              <option value={item.key} key={item.key}>{expressions.find(row => row.key === item.key)?.labels[locale] ?? item.key}</option>)}
          </select></label>
        </div>
        <button type="button" className="comic-cast-remove" onClick={() => change(current.filter((_, i) => i !== index))}>
          {t("移除出镜")}
        </button>
      </div>;
    })}
  </>;
}
