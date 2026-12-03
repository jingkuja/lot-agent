import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent, type WheelEvent,
} from "react";
import {
  comicOverlayTracks, comicTimelineOverflow, comicTimelineSchema, layoutComicTimeline,
  type ComicEditAudioSource, type ComicEditSource, type ComicLibraryPage, type ComicMaterial, type ComicTimeline,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { MediaPreview } from "./LibraryParts.js";
import { comicLibraryApi } from "./library-api.js";
import {
  collectSnapTargets, computeRulerTicks, countLinkedSubtitles, fixAllTimelineOverflows, fixOverlayOverflow,
  formatNleTimecode, formatTimelineSec, getOverlayItemTitle, getTrackShiftBounds, moveOverlayItem,
  resizeOverlayItem, shiftOverlayTrack, snapEdgeMs, snapTimelineMs, splitTimelineAtPlayhead, trimVideoClip,
  type OverlayTrack,
} from "./timeline-ops.js";

type Overlay = typeof comicOverlayTracks[number];
type Track = "video" | Overlay;
type Audio = ComicTimeline["voice"][number];
type Subtitle = ComicTimeline["subtitles"][number];
type Anchor = Audio["anchor"];
export type OverlaySelection = { track: Overlay; id: string };
type ShiftPanel = { track: Overlay; scope: "all" | "from_selected" };

type DragSession = {
  kind: "move" | "resize-start" | "resize-end";
  track: Track;
  itemId: string;
  pointerId: number;
  originX: number;
  laneWidth: number;
  initialTotalMs: number;
  initialStartMs: number;
  initialEndMs: number;
  currentStartMs: number;
  currentEndMs: number;
  deltaMs: number;
  snapLineMs: number | null;
  activated: boolean;
  cancelled?: true;
  sourceDurationMs?: number;
};

const tracks: Track[] = ["video", ...comicOverlayTracks];
const names: Record<Track, string> = {
  video: "视频轨", voice: "配音轨", sfx: "音效轨", music: "音乐轨", subtitles: "字幕轨",
};
const zoomLevels = [1, 1.5, 2, 3, 4, 6] as const;
const seconds = (value: number) => value / 1000;
const roundSec = (value: number) => Number((value / 1000).toFixed(2));
const ms = (form: FormData, field: string) => Math.round(Number(form.get(field)) * 1000);
const position = (form: FormData): Anchor => {
  const id = String(form.get("anchor"));
  const offsetMs = ms(form, "offset");
  return id === "timeline" ? { kind: "timeline", offsetMs } : { kind: "clip", videoItemId: id, offsetMs };
};

function stack(items: ReturnType<typeof layoutComicTimeline>[Track]) {
  const ends: number[] = [];
  const lanes = items.map((item, index) => ({ ...item, index })).sort((a, b) => a.startMs - b.startMs).map(item => {
    const vacant = ends.findIndex(end => end <= item.startMs);
    const lane = vacant === -1 ? ends.length : vacant;
    ends[lane] = item.endMs;
    return { ...item, lane };
  });
  // Keep the captured clip in the same DOM position as its time and lane change.
  return { lanes: lanes.sort((a, b) => a.index - b.index), rows: Math.max(1, ends.length) };
}

function tryCapture(target: HTMLElement, pointerId: number) {
  try { target.setPointerCapture?.(pointerId); } catch { /* ignore in non-browser test DOM */ }
}

function tryRelease(target: HTMLElement, pointerId: number) {
  try {
    if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
  } catch { /* ignore */ }
}

export function ComicTimelineTracks({
  id, timeline, videoSources, audioSources, audioNames = {}, selectedVideo, selectedOverlay, onSelectOverlay,
  positionMs, seek, selectVideo, update, disabled,
  canUndo = false, canRedo = false, onUndo, onRedo,
  onInteractingChange, onPreviewTimelineChange, onPreviewTemp, splitSignal = 0,
}: {
  id?: string;
  timeline: ComicTimeline;
  videoSources: ComicEditSource[];
  audioSources: ComicEditAudioSource[];
  audioNames?: Readonly<Record<string, string>>;
  selectedVideo?: string;
  selectedOverlay?: OverlaySelection;
  onSelectOverlay?: (selection: OverlaySelection | undefined) => void;
  positionMs: number;
  seek: (ms: number) => void;
  selectVideo: (id: string) => void;
  update: (timeline: ComicTimeline) => void;
  disabled: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onInteractingChange?: (interacting: boolean) => void;
  onPreviewTimelineChange?: (timeline: ComicTimeline | null) => void;
  onPreviewTemp?: () => void;
  splitSignal?: number;
}) {
  const { t } = useI18n();
  const [internalSelection, setInternalSelection] = useState<OverlaySelection>();
  const selection = onSelectOverlay ? selectedOverlay : internalSelection;
  const setSelection = useCallback((next: OverlaySelection | undefined) => {
    if (onSelectOverlay) onSelectOverlay(next);
    else setInternalSelection(next);
  }, [onSelectOverlay]);

  const [picker, setPicker] = useState<"music" | "sfx">();
  const [captionStyleOpen, setCaptionStyleOpen] = useState(false);
  const [added, setAdded] = useState<ComicEditAudioSource[]>([]);
  const [pickedNames, setPickedNames] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [trackNotice, setTrackNotice] = useState("");
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [linkSubtitles, setLinkSubtitles] = useState(true);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [shiftPanel, setShiftPanel] = useState<ShiftPanel | null>(null);
  const [shiftSeconds, setShiftSeconds] = useState("2");
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [liveDraftItem, setLiveDraftItem] = useState<{ track: Overlay; item: Audio | Subtitle } | null>(null);
  const scrubPointerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => {
    onInteractingChange?.(false);
    onPreviewTimelineChange?.(null);
  }, [onInteractingChange, onPreviewTimelineChange]);

  useEffect(() => {
    setLiveDraftItem(null);
  }, [selection?.id, selection?.track, timeline]);

  const zoom = zoomLevels[zoomIndex] ?? 1;
  const layout = useMemo(() => layoutComicTimeline(timeline), [timeline]);
  const total = Math.max(1, layout.durationMs);
  const playhead = Math.min(positionMs, layout.durationMs);
  const overflow = useMemo(() => new Set(comicTimelineOverflow(timeline)), [timeline]);
  const mergedAudioSources = useMemo(() => [...audioSources, ...added], [added, audioSources]);
  const mergedAudioNames = useMemo(() => ({ ...audioNames, ...pickedNames }), [audioNames, pickedNames]);
  const audioDurationsMap = useMemo(
    () => new Map(mergedAudioSources.map(src => [src.id, src.durationMs])),
    [mergedAudioSources],
  );

  const dragEdit = useMemo(() => {
    if (!drag?.activated || disabled) return null;
    if (drag.track === "video") {
      const edge = drag.kind === "resize-start" ? "start" : "end";
      const trimmed = trimVideoClip(timeline, drag.itemId, edge, drag.deltaMs);
      return {
        timeline: trimmed.timeline,
        appliedDeltaMs: drag.deltaMs,
        linkedCount: 0,
        previewMs: trimmed.previewMs,
        videoInMs: trimmed.inMs,
        videoOutMs: trimmed.outMs,
      };
    }
    if (drag.kind === "move") {
      const moved = moveOverlayItem(timeline, drag.track, drag.itemId, drag.currentStartMs, { linkSubtitles });
      return { ...moved, previewMs: moved.newStartMs };
    }
    const edge = drag.kind === "resize-start" ? "start" : "end";
    const target = edge === "start" ? drag.currentStartMs : drag.currentEndMs;
    return {
      timeline: resizeOverlayItem(timeline, drag.track, drag.itemId, edge, target, drag.sourceDurationMs),
      appliedDeltaMs: 0,
      linkedCount: 0,
      previewMs: edge === "start" ? drag.currentStartMs : Math.max(drag.currentStartMs, drag.currentEndMs - 1),
    };
  }, [disabled, drag, linkSubtitles, timeline]);

  const liveInspectorTimeline = useMemo(() => {
    if (!liveDraftItem || disabled) return null;
    const candidate: ComicTimeline = liveDraftItem.track === "subtitles"
      ? {
        ...timeline,
        subtitles: timeline.subtitles.map(entry => (
          entry.id === liveDraftItem.item.id ? (liveDraftItem.item as Subtitle) : entry
        )),
      }
      : {
        ...timeline,
        [liveDraftItem.track]: timeline[liveDraftItem.track].map(entry => (
          entry.id === liveDraftItem.item.id ? (liveDraftItem.item as Audio) : entry
        )),
      };
    const parsed = comicTimelineSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  }, [disabled, liveDraftItem, timeline]);

  const activePreviewTimeline = dragEdit?.timeline ?? liveInspectorTimeline ?? null;
  const displayTimeline = activePreviewTimeline ?? timeline;
  const displayLayout = useMemo(() => layoutComicTimeline(displayTimeline), [displayTimeline]);
  const displayTotal = Math.max(1, displayLayout.durationMs);

  useLayoutEffect(() => {
    onPreviewTimelineChange?.(activePreviewTimeline);
  }, [activePreviewTimeline, onPreviewTimelineChange]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || zoom <= 1 || !displayLayout.durationMs || drag || scrubPointerRef.current !== null) return;
    const innerWidth = vp.scrollWidth;
    const viewWidth = vp.clientWidth;
    if (innerWidth <= viewWidth || viewWidth <= 0) return;
    const ratio = Math.max(0, Math.min(1, playhead / displayLayout.durationMs));
    const headX = ratio * innerWidth;
    const margin = viewWidth * 0.15;
    if (headX < vp.scrollLeft + margin) {
      vp.scrollLeft = Math.max(0, headX - margin);
    } else if (headX > vp.scrollLeft + viewWidth - margin) {
      vp.scrollLeft = Math.min(innerWidth - viewWidth, headX - viewWidth + margin);
    }
  }, [displayLayout.durationMs, drag, playhead, zoom]);

  const selected = selection && timeline[selection.track].find(item => item.id === selection.id);
  const selectedIndex = selection && selected
    ? timeline[selection.track].findIndex(item => item.id === selected.id)
    : -1;
  const selectedPlacement = selection && selectedIndex >= 0 ? layout[selection.track][selectedIndex] : undefined;
  const selectedAudio = selected && "mediaId" in selected ? selected : undefined;
  const length = selectedAudio && mergedAudioSources.find(source => source.id === selectedAudio.mediaId)?.durationMs;
  const hasVoiceOrSub = timeline.voice.length > 0 || timeline.subtitles.length > 0;
  const rulerTicks = computeRulerTicks(displayLayout.durationMs, zoom);
  const cutMarkersMs = displayLayout.video.slice(1).map(clip => clip.startMs);

  const splitTarget = selected ? selection : undefined;
  const canSplit = useMemo(() => {
    if (!layout.durationMs || playhead <= 0 || playhead >= layout.durationMs) return false;
    const target = splitTarget ?? (selectedVideo ? { track: "video" as const, id: selectedVideo } : undefined);
    return splitTimelineAtPlayhead(timeline, playhead, target, {
      makeId: () => "00000000-0000-4000-8000-000000000000",
      audioDurations: audioDurationsMap,
    }) !== null;
  }, [audioDurationsMap, layout.durationMs, playhead, selectedVideo, splitTarget, timeline]);

  const handleSplitAtPlayhead = useCallback(() => {
    if (disabled || !layout.durationMs) return;
    const target = splitTarget ?? (selectedVideo ? { track: "video" as const, id: selectedVideo } : undefined);
    const result = splitTimelineAtPlayhead(timeline, playhead, target, { audioDurations: audioDurationsMap });
    if (!result) {
      setTrackNotice(t("请将播放头移至片段或轨道条目中间位置再分割"));
      return;
    }
    const valid = comicTimelineSchema.safeParse(result.timeline);
    if (!valid.success) {
      setTrackNotice(t("当前位置无法分割，请避开转场交叠区"));
      return;
    }
    update(valid.data);
    setFormError("");
    if (result.track === "video") {
      setSelection(undefined);
      selectVideo(result.rightId);
      setTrackNotice(t("已在 {0} 处将视频片段一分为二", [formatTimelineSec(playhead)]));
    } else {
      setSelection({ track: result.track, id: result.rightId });
      setTrackNotice(t("已在 {0} 处分割{1}", [formatTimelineSec(playhead), t(names[result.track])]));
    }
  }, [audioDurationsMap, disabled, layout.durationMs, playhead, selectVideo, setSelection, splitTarget, t, timeline, update]);

  const lastSplitSignalRef = useRef(splitSignal);
  useEffect(() => {
    if (splitSignal !== lastSplitSignalRef.current) {
      lastSplitSignalRef.current = splitSignal;
      handleSplitAtPlayhead();
    }
  }, [handleSplitAtPlayhead, splitSignal]);

  const deleteSelectedOverlay = useCallback(() => {
    if (disabled || !selection || !selected) return;
    update({
      ...timeline,
      [selection.track]: timeline[selection.track].filter(item => item.id !== selected.id),
    });
    setSelection(undefined);
    setLiveDraftItem(null);
    setTrackNotice(t("已从{0}移除所选条目", [t(names[selection.track])]));
  }, [disabled, selected, selection, setSelection, t, timeline, update]);

  const choose = (track: Track, id: string, seekTargetMs: number) => {
    setFormError("");
    setLiveDraftItem(null);
    if (track === "video") {
      setSelection(undefined);
      selectVideo(id);
    } else {
      setSelection({ track, id });
    }
    seek(seekTargetMs);
  };

  const resolveClickSeekMs = (
    laneEl: HTMLElement | null,
    clientX: number,
    startMs: number,
    endMs: number,
  ): number => {
    if (laneEl) {
      const rect = laneEl.getBoundingClientRect();
      if (rect.width > 0 && clientX > rect.left && clientX <= rect.right) {
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const raw = Math.round(ratio * total);
        return Math.max(startMs, Math.min(Math.max(startMs, endMs - 1), raw));
      }
    }
    return Math.min(startMs, layout.durationMs);
  };

  const replace = (edit: Audio | Subtitle) => {
    if (!selection) return;
    const track = selection.track;
    if ("mediaId" in edit && track !== "subtitles") {
      if ((length && (edit.sourceInMs >= length || (!edit.loop && edit.sourceInMs + edit.durationMs > length))) ||
        edit.fadeInMs + edit.fadeOutMs > edit.durationMs) {
        setFormError("请检查音频源范围及淡入淡出时长");
        return;
      }
      update({ ...timeline, [track]: timeline[track].map(item => item.id === edit.id ? edit : item) });
    } else if (!("mediaId" in edit) && track === "subtitles") {
      update({ ...timeline, subtitles: timeline.subtitles.map(item => item.id === edit.id ? edit : item) });
    }
    setLiveDraftItem(null);
    setFormError("");
  };

  const insertAudio = (track: "music" | "sfx", material: ComicMaterial) => {
    const durationMs = material.media.durationMs;
    if (!durationMs) return;
    const offsetMs = playhead < layout.durationMs ? playhead : 0;
    const id = crypto.randomUUID();
    const edit: Audio = {
      id, mediaId: material.media.id, anchor: { kind: "timeline", offsetMs },
      durationMs: Math.min(durationMs, layout.durationMs - offsetMs), sourceInMs: 0,
      volume: track === "music" ? 0.3 : 1, fadeInMs: 0, fadeOutMs: 0, loop: false,
    };
    setAdded(values => [...values, { id: material.media.id, durationMs }]);
    setPickedNames(prev => ({ ...prev, [material.media.id]: material.name }));
    update({ ...timeline, [track]: [...timeline[track], edit] });
    setSelection({ track, id });
    setFormError("");
    setPicker(undefined);
  };

  const addSubtitle = (form: FormData) => {
    const text = String(form.get("text") ?? "").trim();
    if (!text) return;
    const offsetMs = playhead < layout.durationMs ? playhead : 0;
    const id = crypto.randomUUID();
    update({
      ...timeline,
      subtitles: [...timeline.subtitles, {
        id, text, anchor: { kind: "timeline", offsetMs },
        durationMs: Math.min(2500, layout.durationMs - offsetMs),
      }],
    });
    setFormError("");
    setSelection({ track: "subtitles", id });
  };

  const itemTitle = (track: Track, index: number) =>
    getOverlayItemTitle(displayTimeline, track, index, videoSources, mergedAudioNames, t);

  const applyNudge = (track: Overlay, itemId: string, targetStartMs: number) => {
    const result = moveOverlayItem(timeline, track, itemId, targetStartMs, { linkSubtitles });
    update(result.timeline);
    setFormError("");
    if (result.appliedDeltaMs === 0) {
      setTrackNotice(t("已到达时间线边界，无法继续移动"));
      return;
    }
    seek(result.newStartMs);
    const dir = result.appliedDeltaMs > 0 ? "+" : "";
    const deltaText = `${dir}${roundSec(result.appliedDeltaMs)}s`;
    if (result.linkedCount > 0) {
      setTrackNotice(t("已移动 {0}（同步移动 {1} 条字幕）", [deltaText, result.linkedCount]));
    } else {
      setTrackNotice(t("已移动 {0}", [deltaText]));
    }
  };

  const applyTrackShift = (track: Overlay, deltaMs: number, scope: ShiftPanel["scope"]) => {
    if (!deltaMs || !Number.isFinite(deltaMs)) return;
    const fromItemId = scope === "from_selected" && selection?.track === track ? selection.id : undefined;
    const result = shiftOverlayTrack(timeline, track, deltaMs, { linkSubtitles, fromItemId });
    if (!result.movedCount) {
      setTrackNotice(t("该轨道已到达边界，无法继续平移"));
      return;
    }
    update(result.timeline);
    setFormError("");
    const appliedText = `${result.appliedDeltaMs > 0 ? "+" : ""}${roundSec(result.appliedDeltaMs)}s`;
    if (result.clamped && result.linkedCount > 0) {
      setTrackNotice(t("已平移 {0} 条（受总时长限制实际移动 {1}，同步 {2} 条字幕）", [
        result.movedCount, appliedText, result.linkedCount,
      ]));
    } else if (result.clamped) {
      setTrackNotice(t("已平移 {0} 条（受总时长限制实际移动 {1}）", [result.movedCount, appliedText]));
    } else if (result.linkedCount > 0) {
      setTrackNotice(t("已平移 {0} 条 {1}（同步移动 {2} 条字幕）", [
        result.movedCount, appliedText, result.linkedCount,
      ]));
    } else {
      setTrackNotice(t("已平移 {0} 条（{1}）", [result.movedCount, appliedText]));
    }
  };

  const seekAtPointer = (el: HTMLElement, clientX: number) => {
    if (!displayLayout.durationMs) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    seek(Math.round(ratio * displayLayout.durationMs));
  };

  const beginScrub = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag || scrubPointerRef.current !== null || !displayLayout.durationMs) return;
    tryCapture(event.currentTarget, event.pointerId);
    scrubPointerRef.current = event.pointerId;
    onInteractingChange?.(true);
    seekAtPointer(event.currentTarget, event.clientX);
  };

  const moveScrub = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current === event.pointerId) {
      seekAtPointer(event.currentTarget, event.clientX);
    }
  };

  const endScrub = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current !== event.pointerId) return;
    scrubPointerRef.current = null;
    tryRelease(event.currentTarget, event.pointerId);
    onInteractingChange?.(false);
  };

  const beginClipDrag = (
    event: PointerEvent<HTMLElement>,
    kind: DragSession["kind"],
    track: Track,
    itemId: string,
    startMs: number,
    endMs: number,
  ) => {
    if (disabled || drag || scrubPointerRef.current !== null || !layout.durationMs || event.button !== 0) return;
    if (kind !== "move") event.stopPropagation();
    const laneEl = event.currentTarget.closest(".comic-track-lane") as HTMLElement | null;
    const laneWidth = laneEl?.getBoundingClientRect().width ?? 0;
    if (laneWidth <= 0) return;
    const item = track === "video"
      ? undefined
      : timeline[track].find(entry => entry.id === itemId);
    const sourceDurationMs = item && "mediaId" in item
      ? mergedAudioSources.find(src => src.id === item.mediaId)?.durationMs
      : undefined;
    tryCapture(event.currentTarget, event.pointerId);
    setDrag({
      kind, track, itemId, pointerId: event.pointerId, originX: event.clientX, laneWidth,
      initialTotalMs: total, initialStartMs: startMs, initialEndMs: endMs,
      currentStartMs: startMs, currentEndMs: endMs,
      deltaMs: 0, snapLineMs: null, activated: false, sourceDurationMs,
    });
  };

  const moveClipDrag = (event: PointerEvent<HTMLElement>) => {
    if (disabled || !drag || drag.cancelled || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.originX;
    if (!drag.activated && Math.abs(dx) < 4) return;
    if (!drag.activated) onInteractingChange?.(true);
    const rawDeltaMs = Math.round((dx / drag.laneWidth) * drag.initialTotalMs);

    if (drag.track === "video") {
      const edge = drag.kind === "resize-start" ? "start" : "end";
      const trimmed = trimVideoClip(timeline, drag.itemId, edge, rawDeltaMs);
      const nextLayout = layoutComicTimeline(trimmed.timeline);
      const vIdx = timeline.video.findIndex(v => v.id === drag.itemId);
      const placed = vIdx >= 0 ? nextLayout.video[vIdx] : undefined;
      setDrag({
        ...drag,
        activated: true,
        currentStartMs: placed?.startMs ?? drag.initialStartMs,
        currentEndMs: placed?.endMs ?? drag.initialEndMs,
        deltaMs: rawDeltaMs,
        snapLineMs: null,
      });
      seek(trimmed.previewMs);
      return;
    }

    const snapThresholdMs = Math.max(80, Math.round((10 / drag.laneWidth) * drag.initialTotalMs));
    const targets = snapEnabled
      ? collectSnapTargets(timeline, layout, playhead, drag.track, new Set([drag.itemId]))
      : [];

    if (drag.kind === "move") {
      const dur = drag.initialEndMs - drag.initialStartMs;
      const rawStart = drag.initialStartMs + rawDeltaMs;
      const snapped = snapEnabled
        ? snapTimelineMs(rawStart, dur, targets, snapThresholdMs, layout.durationMs)
        : {
          startMs: Math.round(Math.max(0, Math.min(Math.max(0, layout.durationMs - dur), rawStart))),
          snapLineMs: null,
        };
      setDrag({
        ...drag,
        activated: true,
        currentStartMs: snapped.startMs,
        currentEndMs: snapped.startMs + dur,
        deltaMs: snapped.startMs - drag.initialStartMs,
        snapLineMs: snapped.snapLineMs,
      });
      seek(snapped.startMs);
      return;
    }

    const itemObj = timeline[drag.track].find(entry => entry.id === drag.itemId);
    const minDur = Math.max(1, Math.min(100, drag.initialEndMs - drag.initialStartMs));
    if (drag.kind === "resize-end") {
      const capBySource = itemObj && "mediaId" in itemObj && !itemObj.loop && drag.sourceDurationMs !== undefined
        ? drag.initialStartMs + Math.max(0, drag.sourceDurationMs - itemObj.sourceInMs)
        : layout.durationMs;
      const maxEnd = Math.min(layout.durationMs, capBySource);
      const minEnd = Math.min(maxEnd, drag.initialStartMs + minDur);
      const rawEnd = drag.initialEndMs + rawDeltaMs;
      const snapped = snapEnabled
        ? snapEdgeMs(rawEnd, targets, snapThresholdMs, minEnd, maxEnd)
        : { ms: Math.round(Math.max(minEnd, Math.min(maxEnd, rawEnd))), snapLineMs: null };
      setDrag({
        ...drag,
        activated: true,
        currentEndMs: snapped.ms,
        deltaMs: snapped.ms - drag.initialEndMs,
        snapLineMs: snapped.snapLineMs,
      });
      seek(Math.max(drag.initialStartMs, snapped.ms - 1));
      return;
    }

    const minStart = itemObj && "mediaId" in itemObj
      ? (itemObj.loop ? 0 : Math.max(0, drag.initialStartMs - itemObj.sourceInMs))
      : 0;
    const maxStart = Math.max(minStart, drag.initialEndMs - minDur);
    const rawStart = drag.initialStartMs + rawDeltaMs;
    const snapped = snapEnabled
      ? snapEdgeMs(rawStart, targets, snapThresholdMs, minStart, maxStart)
      : { ms: Math.round(Math.max(minStart, Math.min(maxStart, rawStart))), snapLineMs: null };
    setDrag({
      ...drag,
      activated: true,
      currentStartMs: snapped.ms,
      deltaMs: snapped.ms - drag.initialStartMs,
      snapLineMs: snapped.snapLineMs,
    });
    seek(snapped.ms);
  };

  const endClipDrag = (event: PointerEvent<HTMLElement>, commit: boolean) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    tryRelease(event.currentTarget, event.pointerId);
    const finished = drag;
    setDrag(null);
    if (finished.activated) onInteractingChange?.(false);
    if (!commit || (!dragEdit && !finished.cancelled)) return;

    suppressClickRef.current = true;
    setTimeout(() => { suppressClickRef.current = false; }, 0);
    if (!dragEdit) return;
    setFormError("");
    if (finished.track === "video") {
      setSelection(undefined);
      selectVideo(finished.itemId);
      if (dragEdit.timeline !== timeline) {
        update(dragEdit.timeline);
        const durMs = (dragEdit.videoOutMs ?? 0) - (dragEdit.videoInMs ?? 0);
        setTrackNotice(t("已调整片段裁切（时长 {0}）", [formatTimelineSec(durMs)]));
      }
      seek(dragEdit.previewMs);
      return;
    }

    setSelection({ track: finished.track, id: finished.itemId });
    if (dragEdit.timeline !== timeline) update(dragEdit.timeline);
    if (dragEdit.appliedDeltaMs !== 0) {
      const deltaText = `${dragEdit.appliedDeltaMs > 0 ? "+" : ""}${roundSec(dragEdit.appliedDeltaMs)}s`;
      setTrackNotice(dragEdit.linkedCount > 0
        ? t("已移动 {0}（同步移动 {1} 条字幕）", [deltaText, dragEdit.linkedCount])
        : t("已移动 {0}", [deltaText]));
    }
  };

  const handleViewportWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (event.deltaY < 0) {
      setZoomIndex(i => Math.min(zoomLevels.length - 1, i + 1));
    } else if (event.deltaY > 0) {
      setZoomIndex(i => Math.max(0, i - 1));
    }
  };

  const handleTrackKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      if (drag) {
        event.preventDefault();
        setDrag({ ...drag, activated: false, cancelled: true });
        onInteractingChange?.(false);
        return;
      }
      if (picker) { setPicker(undefined); return; }
      if (shiftPanel) { setShiftPanel(null); return; }
      if (captionStyleOpen) { setCaptionStyleOpen(false); return; }
      if (selection) { setSelection(undefined); return; }
    }
    const target = event.target as HTMLElement | null;
    if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
    if (!disabled && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "b") {
      event.preventDefault();
      handleSplitAtPlayhead();
      return;
    }
    if (!disabled && selection && selected && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      deleteSelectedOverlay();
      return;
    }
    if (disabled || !selection || !selectedPlacement) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = event.shiftKey ? 1000 : 100;
      const delta = event.key === "ArrowLeft" ? -step : step;
      applyNudge(selection.track, selection.id, selectedPlacement.startMs + delta);
    }
  };

  const activeShiftBounds = shiftPanel
    ? getTrackShiftBounds(
      timeline,
      shiftPanel.track,
      shiftPanel.scope === "from_selected" && selection?.track === shiftPanel.track ? selection.id : undefined,
    )
    : null;
  const activeShiftLinkedCount = shiftPanel?.track === "voice"
    ? countLinkedSubtitles(timeline)
    : 0;
  const customShiftMs = Math.max(50, Math.round(Number(shiftSeconds) * 1000) || 0);
  const hasSideDrawer = Boolean(
    (selection && selected && selectedPlacement) || picker || (shiftPanel && activeShiftBounds && activeShiftBounds.count > 0),
  );

  return <section
    id={id}
    className="comic-edit-card comic-multitrack"
    data-has-inspector={hasSideDrawer || undefined}
    onKeyDown={handleTrackKeyDown}
  >
    <header className="comic-multitrack-header">
      <div className="comic-timeline-readout">
        <div className="comic-multitrack-title">
          <h2>{t("工程时间线")}</h2>
          <output aria-label={t("当前时间码")}>
            <strong>{formatNleTimecode(playhead)}</strong>
            <span> / {formatNleTimecode(displayLayout.durationMs)}</span>
          </output>
        </div>
        <div className="comic-track-ruler">
          <input
            type="range"
            aria-label={t("定位播放位置")}
            title={t("定位播放位置")}
            min={0}
            max={displayTotal}
            step={1}
            value={Math.min(playhead, displayTotal)}
            disabled={!displayLayout.durationMs}
            onChange={event => seek(Number(event.target.value))}
          />
        </div>
      </div>
      <div className="comic-timeline-toolbar">
        <div className="comic-actions comic-timeline-edit-tools" role="group" aria-label={t("剪辑工具")}>
          {onUndo && (
            <button type="button" disabled={disabled || !canUndo} onClick={onUndo} title={t("撤销（Ctrl/⌘ + Z）")}
              aria-keyshortcuts="Control+Z Meta+Z">
              {t("撤销上一步")}
            </button>
          )}
          {onRedo && (
            <button type="button" disabled={disabled || !canRedo} onClick={onRedo} title={t("重做（Ctrl/⌘ + Shift + Z）")}
              aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y Meta+Y">
              {t("重做")}
            </button>
          )}
          <button
            type="button"
            className="comic-split-btn"
            disabled={disabled || !canSplit}
            onClick={handleSplitAtPlayhead}
            title={t("在播放头处分割（Ctrl/⌘ + B）")}
            aria-keyshortcuts="Control+B Meta+B"
          >
            <span aria-hidden="true">✂</span>
            {t("分割")}
          </button>
          {selection && selected && (
            <button type="button" className="comic-delete-overlay-btn" disabled={disabled} onClick={deleteSelectedOverlay}
              aria-keyshortcuts="Delete Backspace">
              {t("删除所选")}
            </button>
          )}
        </div>
        <div className="comic-actions comic-timeline-align-tools" role="group" aria-label={t("对齐选项")}>
          <button type="button" aria-pressed={snapEnabled} onClick={() => setSnapEnabled(v => !v)}>
            {t("吸附对齐")}
          </button>
          {hasVoiceOrSub && (
            <button type="button" aria-pressed={linkSubtitles} onClick={() => setLinkSubtitles(v => !v)}>
              {t("配音联动字幕")}
            </button>
          )}
        </div>
        <div className="comic-zoom-group" role="group" aria-label={t("时间线缩放")}>
          <button type="button" aria-label={t("缩小时间线")} disabled={zoomIndex <= 0}
            onClick={() => setZoomIndex(i => Math.max(0, i - 1))}>−</button>
          <input
            type="range"
            className="comic-zoom-slider"
            aria-label={t("时间线缩放档位")}
            min={0}
            max={zoomLevels.length - 1}
            step={1}
            value={zoomIndex}
            onChange={event => setZoomIndex(Number(event.target.value))}
          />
          <span>{zoom}×</span>
          <button type="button" aria-label={t("放大时间线")} disabled={zoomIndex >= zoomLevels.length - 1}
            onClick={() => setZoomIndex(i => Math.min(zoomLevels.length - 1, i + 1))}>+</button>
          {zoom > 1 && (
            <button type="button" onClick={() => {
              setZoomIndex(0);
              if (viewportRef.current) viewportRef.current.scrollLeft = 0;
            }}>{t("适应")}</button>
          )}
        </div>
        {onPreviewTemp && (
          <button type="button" disabled={!layout.durationMs} onClick={onPreviewTemp}>
            {t("试看临时成片")}
          </button>
        )}
      </div>
    </header>

    {!!layout.durationMs && (
      <fieldset className="comic-track-quickbar" disabled={disabled}>
        <div className="comic-actions comic-track-quick-actions">
          <button
            type="button"
            aria-pressed={picker === "music"}
            onClick={() => setPicker(prev => prev === "music" ? undefined : "music")}
          >
            {t("添加音乐")}
          </button>
          <button
            type="button"
            aria-pressed={picker === "sfx"}
            onClick={() => setPicker(prev => prev === "sfx" ? undefined : "sfx")}
          >
            {t("添加音效")}
          </button>
          <form className="comic-actions comic-quick-sub-form" onSubmit={event => {
            event.preventDefault();
            addSubtitle(new FormData(event.currentTarget));
            event.currentTarget.reset();
          }}>
            <input
              aria-label={t("字幕文字")}
              placeholder={t("输入字幕内容…")}
              name="text"
              maxLength={2000}
              required
            />
            <button type="submit">{t("在播放头添加字幕")}</button>
          </form>
          {!!timeline.subtitles.length && (
            <button
              type="button"
              aria-pressed={captionStyleOpen}
              onClick={() => setCaptionStyleOpen(v => !v)}
            >
              {t("字幕样式")}
            </button>
          )}
        </div>
        {!!timeline.subtitles.length && captionStyleOpen && (
          <CaptionStyleFields timeline={timeline} change={captionStyle => update({ ...timeline, captionStyle })} />
        )}
      </fieldset>
    )}

    {trackNotice && <div className="comic-track-notice-bar" role="status">{trackNotice}</div>}
    {!!overflow.size && (
      <div className="comic-error comic-overflow-banner" role="alert">
        <span>{t("有配音、音乐、音效或字幕超出可用时间，请调整后导出")}</span>
        <button type="button" disabled={disabled} onClick={() => {
          update(fixAllTimelineOverflows(timeline));
          setTrackNotice(t("已自动修复超出范围的轨道条目"));
        }}>{t("一键修复超出项")}</button>
      </div>
    )}

    <div className="comic-multitrack-body">
      <div ref={viewportRef} className="comic-tracks-viewport" onWheel={handleViewportWheel}>
        <div className="comic-tracks-inner" style={zoom > 1 ? { width: `${zoom * 100}%` } : undefined}>
          {!!displayLayout.durationMs && (
            <div className="comic-ruler-bar">
              <div className="comic-track-head comic-ruler-head">
                <span>{t("时间标尺")}</span>
              </div>
              <div
                className="comic-ruler-track"
                onPointerDown={beginScrub}
                onPointerMove={moveScrub}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
                onLostPointerCapture={endScrub}
              >
                {rulerTicks.map(tick => (
                  <span key={tick.ms} className="comic-ruler-tick" data-major={tick.major}
                    style={{ insetInlineStart: `${Math.min(98, (tick.ms / displayTotal) * 100)}%` }}>
                    {tick.label}
                  </span>
                ))}
                <i className="comic-ruler-head-marker" aria-hidden="true"
                  style={{ insetInlineStart: `${(Math.min(playhead, displayTotal) / displayTotal) * 100}%` }} />
              </div>
            </div>
          )}
          {tracks.map(track => {
            const { lanes, rows } = stack(displayLayout[track]);
            const count = displayTimeline[track].length;
            const shiftOpen = shiftPanel?.track === track;
            return <div key={track} className="comic-track-row">
              <div className="comic-track-head">
                <span>{t(names[track])}</span>
                {track !== "video" && count > 0 && (
                  <button type="button" className="comic-track-shift-btn" disabled={disabled}
                    aria-expanded={shiftOpen} aria-label={t("整轨平移 {0}", [t(names[track])])}
                    onClick={() => {
                      setTrackNotice("");
                      setShiftPanel(prev => prev?.track === track ? null : {
                        track,
                        scope: "all",
                      });
                    }}>
                    {t("平移")}
                  </button>
                )}
              </div>
              <div
                className="comic-track-lane"
                data-track={track}
                style={{ height: `calc(var(--comic-track-row, 2.25rem) * ${rows})` }}
                onPointerDown={event => {
                  if (event.target === event.currentTarget) beginScrub(event);
                }}
                onPointerMove={moveScrub}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
                onLostPointerCapture={endScrub}
                onClick={event => {
                  if (event.target === event.currentTarget) seekAtPointer(event.currentTarget, event.clientX);
                }}
              >
                {track !== "video" && cutMarkersMs.map(cutMs => (
                  <b key={cutMs} className="comic-cut-marker" aria-hidden="true"
                    style={{ insetInlineStart: `${(cutMs / displayTotal) * 100}%` }} />
                ))}
                {lanes.map(({ id, startMs, endMs, index, lane }) => {
                  const title = itemTitle(track, index);
                  const start = Math.min(99, (startMs / displayTotal) * 100);
                  const width = Math.min(100 - start, Math.max(0.5, ((endMs - startMs) / displayTotal) * 100));
                  const pressed = track === "video" ? selectedVideo === id && !selection : selection?.id === id;
                  const isDragging = Boolean(drag?.activated && drag.track === track && drag.itemId === id);
                  const durLabel = formatTimelineSec(endMs - startMs);
                  const tip = `${title} (${formatTimelineSec(startMs)} – ${formatTimelineSec(endMs)})`;
                  if (track === "video") {
                    const vEntry = displayTimeline.video[index];
                    const transitionKind = index > 0 && vEntry?.transitionIn.kind !== "cut"
                      ? vEntry?.transitionIn.kind
                      : undefined;
                    const clipBadge = String(index + 1).padStart(2, "0");
                    return <div
                      key={id}
                      className="comic-track-clip comic-video-clip"
                      data-dragging={isDragging}
                      data-transition={transitionKind}
                      style={{
                        insetInlineStart: `${start}%`,
                        width: `${width}%`,
                        top: `calc(var(--comic-track-row, 2.25rem) * ${lane} + 3px)`,
                      }}
                    >
                      <span
                        className="comic-track-handle comic-track-handle-start"
                        aria-hidden="true"
                        title={t("拖动裁切片段入点")}
                        onPointerDown={event => beginClipDrag(event, "resize-start", "video", id, startMs, endMs)}
                        onPointerMove={moveClipDrag}
                        onPointerUp={event => endClipDrag(event, true)}
                        onPointerCancel={event => endClipDrag(event, false)}
                        onLostPointerCapture={event => endClipDrag(event, false)}
                      />
                      <button
                        type="button"
                        className="comic-track-item"
                        title={tip}
                        aria-label={t("{0} · {1} 秒", [title, seconds(startMs)])}
                        aria-pressed={pressed}
                        data-overflow={overflow.has(id)}
                        data-clip-num={clipBadge}
                        data-clip-dur={durLabel}
                        data-muted={vEntry && vEntry.volume <= 0 ? "true" : undefined}
                        onClick={event => {
                          if (suppressClickRef.current) {
                            suppressClickRef.current = false;
                            return;
                          }
                          const laneEl = event.currentTarget.closest(".comic-track-lane") as HTMLElement | null;
                          choose("video", id, resolveClickSeekMs(laneEl, event.clientX, startMs, endMs));
                        }}
                      >
                        {title}
                      </button>
                      <span
                        className="comic-track-handle comic-track-handle-end"
                        aria-hidden="true"
                        title={t("拖动裁切片段出点")}
                        onPointerDown={event => beginClipDrag(event, "resize-end", "video", id, startMs, endMs)}
                        onPointerMove={moveClipDrag}
                        onPointerUp={event => endClipDrag(event, true)}
                        onPointerCancel={event => endClipDrag(event, false)}
                        onLostPointerCapture={event => endClipDrag(event, false)}
                      />
                      {isDragging && dragEdit && (
                        <span className="comic-drag-badge" role="status">
                          {`${t("时长")} ${formatTimelineSec((dragEdit.videoOutMs ?? endMs) - (dragEdit.videoInMs ?? startMs))}`}
                        </span>
                      )}
                    </div>;
                  }
                  return <div
                    key={id}
                    className="comic-track-clip"
                    data-dragging={isDragging}
                    style={{
                      insetInlineStart: `${start}%`,
                      width: `${width}%`,
                      top: `calc(var(--comic-track-row, 2.25rem) * ${lane} + 3px)`,
                    }}
                  >
                    <span
                      className="comic-track-handle comic-track-handle-start"
                      aria-hidden="true"
                      onPointerDown={event => beginClipDrag(event, "resize-start", track, id, startMs, endMs)}
                      onPointerMove={moveClipDrag}
                      onPointerUp={event => endClipDrag(event, true)}
                      onPointerCancel={event => endClipDrag(event, false)}
                      onLostPointerCapture={event => endClipDrag(event, false)}
                    />
                    <button
                      type="button"
                      className="comic-track-item"
                      title={tip}
                      aria-label={t("{0} · {1} 秒", [title, seconds(startMs)])}
                      aria-pressed={pressed}
                      data-overflow={overflow.has(id)}
                      data-clip-dur={durLabel}
                      onPointerDown={event => beginClipDrag(event, "move", track, id, startMs, endMs)}
                      onPointerMove={moveClipDrag}
                      onPointerUp={event => endClipDrag(event, true)}
                      onPointerCancel={event => endClipDrag(event, false)}
                      onLostPointerCapture={event => endClipDrag(event, false)}
                      onClick={event => {
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        const laneEl = event.currentTarget.closest(".comic-track-lane") as HTMLElement | null;
                        choose(track, id, resolveClickSeekMs(laneEl, event.clientX, startMs, endMs));
                      }}
                    >
                      {title}
                    </button>
                    <span
                      className="comic-track-handle comic-track-handle-end"
                      aria-hidden="true"
                      onPointerDown={event => beginClipDrag(event, "resize-end", track, id, startMs, endMs)}
                      onPointerMove={moveClipDrag}
                      onPointerUp={event => endClipDrag(event, true)}
                      onPointerCancel={event => endClipDrag(event, false)}
                      onLostPointerCapture={event => endClipDrag(event, false)}
                    />
                    {isDragging && drag && (
                      <span className="comic-drag-badge" role="status">
                        {drag.kind === "move"
                          ? t("{0} 至 {1}（移动 {2}）", [
                            formatTimelineSec(drag.currentStartMs),
                            formatTimelineSec(drag.currentEndMs),
                            `${drag.deltaMs >= 0 ? "+" : ""}${formatTimelineSec(drag.deltaMs)}`,
                          ])
                          : `${t("时长")} ${formatTimelineSec(drag.currentEndMs - drag.currentStartMs)}`}
                      </span>
                    )}
                  </div>;
                })}
                {drag?.activated && drag.snapLineMs !== null && (
                  <u className="comic-snap-guide" aria-hidden="true"
                    style={{ insetInlineStart: `${(drag.snapLineMs / displayTotal) * 100}%` }} />
                )}
                <i aria-hidden="true" style={{ insetInlineStart: `${(Math.min(playhead, displayTotal) / displayTotal) * 100}%` }} />
              </div>
            </div>;
          })}
        </div>
      </div>

      {hasSideDrawer && (
        <fieldset className="comic-track-editor comic-track-side-dock" disabled={disabled}>
          {shiftPanel && activeShiftBounds && activeShiftBounds.count > 0 && (
            <div className="comic-track-shift-panel" role="region" aria-label={t("整轨平移 {0}", [t(names[shiftPanel.track])])}>
              <div className="comic-shift-head">
                <div>
                  <strong>{t("整轨平移 · {0}", [t(names[shiftPanel.track])])}</strong>
                  <small>
                    {t("当前 {0} 条（{1} – {2}）· 最多可提前 {3} / 延后 {4}", [
                      activeShiftBounds.count,
                      formatTimelineSec(activeShiftBounds.minStartMs),
                      formatTimelineSec(activeShiftBounds.maxEndMs),
                      formatTimelineSec(activeShiftBounds.maxShiftEarlierMs),
                      formatTimelineSec(activeShiftBounds.maxShiftLaterMs),
                    ])}
                  </small>
                </div>
                <button type="button" onClick={() => setShiftPanel(null)}>{t("收起")}</button>
              </div>
              {selection?.track === shiftPanel.track && (
                <div className="comic-actions" role="group" aria-label={t("平移范围")}>
                  <button type="button" aria-pressed={shiftPanel.scope === "all"}
                    onClick={() => setShiftPanel({ ...shiftPanel, scope: "all" })}>{t("整轨全部")}</button>
                  <button type="button" aria-pressed={shiftPanel.scope === "from_selected"}
                    onClick={() => setShiftPanel({ ...shiftPanel, scope: "from_selected" })}>{t("当前条及后续")}</button>
                </div>
              )}
              <div className="comic-actions">
                {([-2000, -1000, -500, 500, 1000, 2000] as const).map(delta => {
                  const label = delta < 0 ? t("提前 {0} 秒", [-delta / 1000]) : t("延后 {0} 秒", [delta / 1000]);
                  const canMove = delta < 0
                    ? activeShiftBounds.maxShiftEarlierMs > 0
                    : activeShiftBounds.maxShiftLaterMs > 0;
                  return <button key={delta} type="button" disabled={disabled || !canMove}
                    onClick={() => applyTrackShift(shiftPanel.track, delta, shiftPanel.scope)}>{label}</button>;
                })}
              </div>
              <div className="comic-actions comic-shift-custom">
                <label>
                  {t("平移秒数")}
                  <input type="number" min={0.05} max={300} step={0.1} value={shiftSeconds}
                    onChange={event => setShiftSeconds(event.target.value)} />
                </label>
                <button type="button" disabled={disabled || !customShiftMs || activeShiftBounds.maxShiftEarlierMs <= 0}
                  onClick={() => applyTrackShift(shiftPanel.track, -customShiftMs, shiftPanel.scope)}>
                  {t("往前移（提前）")}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={disabled || !customShiftMs || activeShiftBounds.maxShiftLaterMs <= 0}
                  onClick={() => applyTrackShift(shiftPanel.track, customShiftMs, shiftPanel.scope)}
                >
                  {t("往后移（延后）")}
                </button>
              </div>
              {shiftPanel.track === "voice" && activeShiftLinkedCount > 0 && (
                <label className="comic-track-loop">
                  <input type="checkbox" checked={linkSubtitles} onChange={event => setLinkSubtitles(event.target.checked)} />
                  {t("同步移动对应字幕（{0} 条）", [activeShiftLinkedCount])}
                </label>
              )}
            </div>
          )}

          {picker && (
            <AudioPicker
              track={picker}
              choose={material => insertAudio(picker, material)}
              close={() => setPicker(undefined)}
            />
          )}

          {selection && selected && selectedPlacement && (
            <div className="comic-track-inspector">
              <div className="comic-inspector-head">
                <div>
                  <h3>{t(names[selection.track])}</h3>
                  <small>
                    {selectedIndex >= 0 ? itemTitle(selection.track, selectedIndex) : ""} ·{" "}
                    {formatTimelineSec(selectedPlacement.startMs)} – {formatTimelineSec(selectedPlacement.endMs)} ·{" "}
                    {t("时长")} {formatTimelineSec(selected.durationMs)}
                  </small>
                </div>
                <div className="comic-actions">
                  <span className="comic-pill" data-tone={selected.anchor.kind === "clip" ? "idle" : "done"}>
                    {(() => {
                      const clipId = selected.anchor.kind === "clip" ? selected.anchor.videoItemId : null;
                      return clipId
                        ? t("跟随片段 {0}", [Math.max(1, timeline.video.findIndex(v => v.id === clipId) + 1)])
                        : t("按工程时间");
                    })()}
                  </span>
                  <button
                    type="button"
                    className="comic-inspector-close"
                    aria-label={t("关闭轨道属性")}
                    onClick={() => setSelection(undefined)}
                  >
                    ×
                  </button>
                </div>
              </div>
              {overflow.has(selected.id) && (
                <div className="comic-error comic-overflow-banner">
                  <span>{t("此条目超出了锚点允许的时长")}</span>
                  <button type="button" onClick={() => {
                    update(fixOverlayOverflow(timeline, selection.track, selected.id));
                    setTrackNotice(t("已修复该条目的时间范围"));
                  }}>
                    {selectedPlacement.startMs + selected.durationMs <= layout.durationMs
                      ? t("改为跨片段定位")
                      : t("自动适配总时长")}
                  </button>
                </div>
              )}
              <div className="comic-quick-nudge" role="group" aria-label={t("快速微调位置")}>
                {([-2000, -1000, -500, -100, 100, 500, 1000, 2000] as const).map(delta => (
                  <button key={delta} type="button"
                    onClick={() => applyNudge(selection.track, selected.id, selectedPlacement.startMs + delta)}>
                    {delta > 0 ? `+${delta / 1000}s` : `${delta / 1000}s`}
                  </button>
                ))}
                <button type="button" onClick={() => applyNudge(selection.track, selected.id, playhead)}>
                  {t("对齐播放头")}
                </button>
                <button type="button" onClick={() => setShiftPanel({ track: selection.track, scope: "all" })}>
                  {t("平移此轨")}
                </button>
              </div>
              {formError && <p className="comic-error" role="alert">{t(formError)}</p>}
              <OverlayFields
                key={JSON.stringify(selected)}
                track={selection.track}
                item={selected}
                video={timeline.video}
                layoutVideo={layout.video}
                apply={replace}
                onLiveChange={draftItem => setLiveDraftItem({ track: selection.track, item: draftItem })}
                remove={() => {
                  update({
                    ...timeline,
                    [selection.track]: timeline[selection.track].filter(item => item.id !== selected.id),
                  });
                  setSelection(undefined);
                }}
              />
              {selectedAudio && length && (
                <MediaPreview
                  key={selectedAudio.mediaId}
                  media={{ id: selectedAudio.mediaId, hasThumbnail: false, durationMs: length }}
                  title={t("试听源音频")}
                />
              )}
            </div>
          )}
        </fieldset>
      )}
    </div>
  </section>;
}

function OverlayFields({ track, item, video, layoutVideo, apply, onLiveChange, remove }: {
  track: OverlayTrack;
  item: Audio | Subtitle;
  video: ComicTimeline["video"];
  layoutVideo: ReturnType<typeof layoutComicTimeline>["video"];
  apply: (item: Audio | Subtitle) => void;
  onLiveChange?: (item: Audio | Subtitle) => void;
  remove: () => void;
}) {
  const { t } = useI18n();
  const isAudio = "mediaId" in item;
  const [anchorVal, setAnchorVal] = useState<string>(item.anchor.kind === "clip" ? item.anchor.videoItemId : "timeline");
  const [offsetText, setOffsetText] = useState<string>(String(seconds(item.anchor.offsetMs)));

  const emitLiveFromForm = (formEl: HTMLFormElement) => {
    if (!onLiveChange) return;
    const form = new FormData(formEl);
    const dur = ms(form, "duration");
    const off = ms(form, "offset");
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(off) || off < 0) return;
    const common = { anchor: position(form), durationMs: dur };
    if (isAudio && track !== "subtitles") {
      const vol = Number(form.get("volume")) / 100;
      const srcIn = ms(form, "source");
      const fIn = ms(form, "fadeIn");
      const fOut = ms(form, "fadeOut");
      if ([vol, srcIn, fIn, fOut].some(v => !Number.isFinite(v) || v < 0) || vol > 2 || fIn + fOut > dur) return;
      onLiveChange({
        ...item,
        ...common,
        sourceInMs: srcIn,
        volume: vol,
        fadeInMs: fIn,
        fadeOutMs: fOut,
        loop: form.get("loop") === "on",
      });
    } else if (!isAudio) {
      const text = String(form.get("text") ?? "");
      if (!text.trim()) return;
      onLiveChange({ ...item, ...common, text });
    }
  };

  const handleAnchorChange = (nextAnchor: string, formEl: HTMLFormElement | null) => {
    const clipStart = (id: string) => layoutVideo.find(entry => entry.id === id)?.startMs ?? 0;
    const currentOffsetMs = Math.round((Number(offsetText) || 0) * 1000);
    const absStartMs = anchorVal === "timeline" ? currentOffsetMs : clipStart(anchorVal) + currentOffsetMs;
    const nextOffsetMs = nextAnchor === "timeline"
      ? Math.max(0, absStartMs)
      : Math.max(0, absStartMs - clipStart(nextAnchor));
    setAnchorVal(nextAnchor);
    setOffsetText(String(Number((nextOffsetMs / 1000).toFixed(3))));
    if (formEl) setTimeout(() => emitLiveFromForm(formEl), 0);
  };

  return <form
    className="comic-overlay-fields"
    onInput={event => emitLiveFromForm(event.currentTarget)}
    onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const common = { anchor: position(form), durationMs: ms(form, "duration") };
      apply(isAudio ? {
        ...item, ...common, sourceInMs: ms(form, "source"), volume: Number(form.get("volume")) / 100,
        fadeInMs: ms(form, "fadeIn"), fadeOutMs: ms(form, "fadeOut"), loop: form.get("loop") === "on",
      } : { ...item, ...common, text: String(form.get("text") ?? "") });
    }}
  >
    <label>{t("时间锚点")}<select name="anchor" aria-label={t("时间锚点")} value={anchorVal}
      onChange={event => handleAnchorChange(event.target.value, event.currentTarget.form)}>
      <option value="timeline">{t("工程起点")}</option>
      {video.map((clip, index) => <option key={clip.id} value={clip.id}>{t("片段 {0}", [index + 1])}</option>)}
    </select></label>
    <label>{t("偏移（秒）")}<input type="number" name="offset" min={0} max={300} step={0.001} required
      value={offsetText} onChange={event => setOffsetText(event.target.value)} /></label>
    <TimeField label={t("时长（秒）")} name="duration" value={item.durationMs} min={0.001} />
    {isAudio ? <>
      <TimeField label={t("音频入点（秒）")} name="source" value={item.sourceInMs} />
      <TimeField label={t("淡入（秒）")} name="fadeIn" value={item.fadeInMs} />
      <TimeField label={t("淡出（秒）")} name="fadeOut" value={item.fadeOutMs} />
      <label>
        {t("音量（%）")}
        <input name="volume" type="number" min={0} max={200} required defaultValue={Math.round(item.volume * 100)} />
      </label>
      <label className="comic-track-loop"><input type="checkbox" name="loop" defaultChecked={item.loop} />{t("循环")}</label>
    </> : (
      <label>
        {t("字幕文字")}
        <textarea aria-label={t("字幕文字")} name="text" required maxLength={2000} defaultValue={item.text} />
      </label>
    )}
    <div className="comic-actions">
      <button type="submit" className="primary">{t("应用轨道设置")}</button>
      <button type="button" onClick={remove}>{t("移除")}</button>
    </div>
  </form>;
}

function TimeField({ label, name, value, min = 0 }: { label: string; name: string; value: number; min?: number }) {
  return (
    <label>
      {label}
      <input type="number" name={name} min={min} max={300} step={0.001} required defaultValue={seconds(value)} />
    </label>
  );
}

function AudioPicker({ track, choose, close }: {
  track: "music" | "sfx";
  choose: (material: ComicMaterial) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [state, setState] = useState<ComicLibraryPage<ComicMaterial> | "error" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    const kind = track === "music" ? "music" : "sound";
    void comicLibraryApi.materials({ kind, query: search, page: String(page) }, controller.signal)
      .then(value => { if (!controller.signal.aborted) setState(value); })
      .catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [track, search, page]);
  return <div className="comic-track-picker">
    <div className="comic-actions">
      <label>
        {t("搜索音频素材")}
        <input value={search} maxLength={120} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      </label>
      <button type="button" onClick={close}>{t("取消")}</button>
    </div>
    {state === null ? <p role="status">{t("加载中…")}</p> : state === "error" ? <p role="alert">{t("操作失败，请重试")}</p> : <>
      {state.entries.length ? <ul>{state.entries.map(material => <li key={material.id}>
        <span>{material.name} · {t("{0} 秒", [seconds(material.media.durationMs ?? 0)])}</span>
        <button type="button" disabled={!material.media.durationMs} onClick={() => choose(material)}>
          {t("添加到轨道")}
        </button>
      </li>)}</ul> : <p>{t("素材库暂无此类音频")}</p>}
      <div className="comic-actions">
        <button type="button" disabled={page < 2} onClick={() => setPage(value => value - 1)}>{t("上一页")}</button>
        <button type="button" disabled={!state.more} onClick={() => setPage(value => value + 1)}>{t("下一页")}</button>
      </div>
    </>}
  </div>;
}

function CaptionStyleFields({ timeline, change }: {
  timeline: ComicTimeline;
  change: (style: NonNullable<ComicTimeline["captionStyle"]>) => void;
}) {
  const { t } = useI18n();
  const style = timeline.captionStyle ?? { size: "medium", position: "medium", color: "white" };
  return <div className="comic-caption-style">
    <label>{t("字幕字号")}<select value={style.size} onChange={e => change({ ...style, size: e.target.value as typeof style.size })}>
      <option value="small">{t("小")}</option><option value="medium">{t("中")}</option><option value="large">{t("大")}</option>
    </select></label>
    <label>{t("字幕位置")}<select value={style.position} onChange={e => change({ ...style, position: e.target.value as typeof style.position })}>
      <option value="low">{t("底部")}</option><option value="medium">{t("稍高")}</option><option value="high">{t("上移")}</option>
    </select></label>
    <label>{t("字幕颜色")}<select value={style.color} onChange={e => change({ ...style, color: e.target.value as typeof style.color })}>
      <option value="white">{t("白色")}</option><option value="yellow">{t("黄色")}</option><option value="black">{t("黑色")}</option>
      <option value="box">{t("白字底框")}</option><option value="yellow-box">{t("黄字底框")}</option>
    </select></label>
  </div>;
}
