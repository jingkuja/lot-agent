import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type PointerEvent,
} from "react";
import {
  layoutComicTimeline, type ComicEditAudioSource, type ComicEditSource, type ComicTimeline,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import { comicLibraryApi } from "./library-api.js";
import {
  computeOverlayAudioStates, effectiveVideoAudioState, type PreviewTrackToggles,
} from "./preview-audio.js";
import { formatNleTimecode, type OverlayTrack } from "./timeline-ops.js";

const noAudioSources: readonly ComicEditAudioSource[] = [];
// Private links last ten minutes. Leave time for the browser to open a cached link.
const videoLinkCacheMs = 9 * 60_000;
const frameStepMs = 42;

function parseAspectRatio(ratio: string): {
  css: string;
  value: number;
  orientation: "landscape" | "portrait" | "square";
} {
  const parts = ratio.split(":").map(Number);
  const w = parts[0] && Number.isFinite(parts[0]) && parts[0] > 0 ? parts[0] : 9;
  const h = parts[1] && Number.isFinite(parts[1]) && parts[1] > 0 ? parts[1] : 16;
  const value = w / h;
  const orientation = value > 1.05 ? "landscape" : value < 0.95 ? "portrait" : "square";
  return { css: `${w} / ${h}`, value, orientation };
}

export function ComicTrimmedPreview({
  timeline,
  sources,
  audioSources = noAudioSources,
  seek,
  position,
  onPosition,
  onSeek,
  onSelectVideo,
  onSelectOverlay,
  selectedOverlay,
  livePreviewing = false,
  togglePlaySignal = 0,
  collapsed,
  onToggleCollapse,
}: {
  timeline: ComicTimeline;
  sources: ComicEditSource[];
  audioSources?: readonly ComicEditAudioSource[];
  seek: { ms: number };
  position: number;
  onPosition: (ms: number) => void;
  onSeek?: (ms: number) => void;
  onSelectVideo?: (videoItemId: string) => void;
  onSelectOverlay?: (track: OverlayTrack, itemId: string) => void;
  selectedOverlay?: { track: OverlayTrack; id: string };
  livePreviewing?: boolean;
  togglePlaySignal?: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { t } = useI18n();
  const items = timeline.video;
  const layout = useMemo(() => layoutComicTimeline(timeline), [timeline]);
  const playhead = Math.min(position, layout.durationMs);
  const index = layout.video.reduce((active, clip, i) => clip.startMs <= playhead ? i : active, 0);
  const item = items[index];
  const activeSource = sources.find(source => source.takeId === item?.takeId);
  const mediaId = activeSource?.mediaId;
  const clipStart = layout.video[index]?.startMs;
  const clipEnd = layout.video[index + 1]?.startMs ?? layout.durationMs;
  const sourceIn = item?.inMs;
  const playerRef = useRef<HTMLVideoElement>(null);
  const scrubPointerRef = useRef<number | null>(null);
  const videoLinks = useRef(new Map<string, { url: string; expiresAt: number }>());
  const [videoLink, setVideoLink] = useState<{ mediaId: string; url: string } | null>(null);
  const [failedMediaId, setFailedMediaId] = useState<string>();
  const url = videoLink && videoLink.mediaId === mediaId ? videoLink.url : undefined;
  const failed = !!item && (!mediaId || failedMediaId === mediaId);
  const [retry, setRetry] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playingUrl, setPlayingUrl] = useState<string>();
  const [trackEnabled, setTrackEnabled] = useState<PreviewTrackToggles>({
    video: true, voice: true, sfx: true, music: true,
  });
  const [expanded, setExpanded] = useState(false);
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const isCollapsed = collapsed ?? localCollapsed;
  const toggleCollapse = onToggleCollapse ?? (() => setLocalCollapsed(v => !v));
  const aspect = useMemo(() => parseAspectRatio(timeline.aspectRatio), [timeline.aspectRatio]);
  const emitSeek = useCallback((ms: number) => {
    const clamped = Math.max(0, Math.min(layout.durationMs, Math.round(ms)));
    if (onSeek) onSeek(clamped);
    else onPosition(clamped);
  }, [layout.durationMs, onPosition, onSeek]);

  useEffect(() => {
    if (!isCollapsed) return;
    setExpanded(false);
  }, [isCollapsed]);
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);
  useEffect(() => {
    if (!items.length && expanded) setExpanded(false);
  }, [expanded, items.length]);

  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const audioLinks = useRef<Record<string, string>>({});
  const audioPoolRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const videoGainRef = useRef<{ element: HTMLVideoElement; gain: GainNode } | null>(null);
  const audioMediaKey = useMemo(() => [...new Set([
    ...timeline.voice.map(entry => entry.mediaId),
    ...timeline.sfx.map(entry => entry.mediaId),
    ...timeline.music.map(entry => entry.mediaId),
  ])].sort().join(","), [timeline.music, timeline.sfx, timeline.voice]);

  useEffect(() => {
    const missing = audioMediaKey.split(",").filter(id => id && !audioLinks.current[id]);
    if (!missing.length) return;
    const controller = new AbortController();
    void Promise.allSettled(missing.map(async id => {
      const links = await comicLibraryApi.links(id, controller.signal);
      return [id, links.url] as const;
    })).then(results => {
      if (controller.signal.aborted) return;
      const patch: Record<string, string> = {};
      for (const res of results) {
        if (res.status === "fulfilled") patch[res.value[0]] = res.value[1];
      }
      if (Object.keys(patch).length) {
        audioLinks.current = { ...audioLinks.current, ...patch };
        setAudioUrls(audioLinks.current);
      }
    });
    return () => controller.abort();
  }, [audioMediaKey]);

  useEffect(() => {
    const pool = audioPoolRef.current;
    return () => {
      for (const el of pool.values()) {
        el.pause();
        el.src = "";
      }
      pool.clear();
      void audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      videoGainRef.current = null;
    };
  }, []);

  const applyVideoVolume = useCallback((player: HTMLVideoElement | null) => {
    if (!player || !item) return;
    const state = effectiveVideoAudioState(item.volume, trackEnabled.video);
    player.muted = state.muted;
    if (state.gain > 1 && typeof window !== "undefined" && typeof window.AudioContext === "function") {
      try {
        if (!audioCtxRef.current) audioCtxRef.current = new window.AudioContext();
        const ctx = audioCtxRef.current;
        if (videoGainRef.current?.element !== player) {
          const mediaSource = ctx.createMediaElementSource(player);
          const gainNode = ctx.createGain();
          mediaSource.connect(gainNode);
          gainNode.connect(ctx.destination);
          videoGainRef.current = { element: player, gain: gainNode };
        }
        videoGainRef.current.gain.gain.value = state.gain;
        player.volume = 1;
        if (ctx.state === "suspended") void ctx.resume().catch(() => {});
        return;
      } catch {
        // Fallback to standard element volume when Web Audio API is unavailable
      }
    }
    if (videoGainRef.current?.element === player) {
      videoGainRef.current.gain.gain.value = 1;
    }
    player.volume = state.elementVolume;
  }, [item, trackEnabled.video]);

  useEffect(() => {
    applyVideoVolume(playerRef.current);
  }, [applyVideoVolume, url]);

  const activeAudio = useMemo(
    () => computeOverlayAudioStates(timeline, layout, audioSources, playhead, trackEnabled),
    [audioSources, layout, playhead, timeline, trackEnabled],
  );
  const playbackActive = playing && !isCollapsed && url !== undefined && playingUrl === url;
  useEffect(() => {
    const pool = audioPoolRef.current;
    const activeKeys = new Set<string>();
    for (const entry of activeAudio) {
      const src = audioUrls[entry.mediaId];
      if (!src) continue;
      activeKeys.add(entry.key);
      let el = pool.get(entry.key);
      if (!el) {
        el = new Audio(src);
        el.preload = "auto";
        pool.set(entry.key, el);
      } else if (el.src !== src && !el.src.endsWith(src)) {
        el.src = src;
      }
      el.muted = entry.elementVolume <= 0;
      el.volume = entry.elementVolume;
      const targetSec = entry.sourceTimeMs / 1000;
      if (Number.isFinite(targetSec) && Math.abs(el.currentTime - targetSec) > 0.18) {
        try { el.currentTime = targetSec; } catch { /* wait for metadata */ }
      }
      if (playbackActive) {
        if (el.paused) void el.play().catch(() => {});
      } else if (!el.paused) {
        el.pause();
      }
    }
    for (const [key, el] of pool.entries()) {
      if (!activeKeys.has(key) && !el.paused) el.pause();
    }
  }, [activeAudio, audioUrls, playbackActive]);

  useEffect(() => {
    if (!mediaId) return;
    setFailedMediaId(undefined);
    const cached = videoLinks.current.get(mediaId);
    if (cached && cached.expiresAt > Date.now()) {
      setVideoLink({ mediaId, url: cached.url });
      return;
    }
    const controller = new AbortController();
    setVideoLink(null);
    const expiresAt = Date.now() + videoLinkCacheMs;
    void comicLibraryApi.links(mediaId, controller.signal).then(({ url }) => {
      if (controller.signal.aborted) return;
      videoLinks.current.set(mediaId, { url, expiresAt });
      setVideoLink({ mediaId, url });
    }).catch(() => { if (!controller.signal.aborted) setFailedMediaId(mediaId); });
    return () => controller.abort();
  }, [mediaId, retry]);

  const startPlayer = useCallback((player: HTMLVideoElement) => {
    if (player.paused) void player.play().catch(() => {
      if (playerRef.current === player && player.paused) setPlaying(false);
    });
  }, []);

  const pause = useCallback(() => {
    if (playerRef.current && !playerRef.current.paused) playerRef.current.pause();
    setPlaying(false);
    setPlayingUrl(undefined);
  }, []);

  useLayoutEffect(pause, [pause, seek]);
  useLayoutEffect(() => {
    const player = playerRef.current;
    return () => { if (player && !player.paused) player.pause(); };
  }, [failed, url]);
  useLayoutEffect(() => {
    if (position > layout.durationMs) onPosition(layout.durationMs);
  }, [layout.durationMs, onPosition, position]);
  useEffect(() => {
    if (isCollapsed || !items.length || failed) pause();
  }, [failed, isCollapsed, items.length, pause]);
  useEffect(() => {
    const player = playerRef.current;
    if (playing && !isCollapsed && player) startPlayer(player);
  }, [isCollapsed, item?.id, playing, startPlayer, url]);

  const sourceTime = item && clipStart !== undefined
    ? Math.max(item.inMs, Math.min(item.outMs - 1, item.inMs + playhead - clipStart)) / 1000
    : 0;
  useLayoutEffect(() => {
    const player = playerRef.current;
    if (player && player.readyState >= 1 && Math.abs(player.currentTime - sourceTime) > 0.001) {
      player.currentTime = sourceTime;
    }
    // The position drives the player on explicit seeks and clip edits. During playback the player drives the position.
  }, [clipStart, item?.id, item?.inMs, item?.outMs, seek, url]);
  useLayoutEffect(() => {
    const player = playerRef.current;
    if (!playing && player && player.readyState >= 1 && Math.abs(player.currentTime - sourceTime) > 0.001) {
      player.currentTime = sourceTime;
    }
  }, [playing, sourceTime]);

  const advance = useCallback((player: HTMLVideoElement, time: number) => {
    if (!playing || player !== playerRef.current || player.seeking || clipStart === undefined || sourceIn === undefined) return;
    const next = Math.max(clipStart, Math.round(clipStart + time * 1000 - sourceIn));
    if (player.ended || next >= clipEnd) {
      if (clipEnd === layout.durationMs) {
        pause();
        if (!player.ended) player.currentTime = Math.max(sourceIn, sourceIn + clipEnd - clipStart - 1) / 1000;
      }
      onPosition(clipEnd);
      return;
    }
    onPosition(next);
  }, [clipEnd, clipStart, layout.durationMs, onPosition, pause, playing, sourceIn]);

  useEffect(() => {
    const player = playerRef.current;
    if (!playbackActive || !player?.requestVideoFrameCallback) return;
    let handle: number;
    const frame = () => {
      advance(player, player.currentTime);
      handle = player.requestVideoFrameCallback(frame);
    };
    handle = player.requestVideoFrameCallback(frame);
    return () => player.cancelVideoFrameCallback(handle);
  }, [advance, playbackActive, url]);

  const stepClip = (next: number) => {
    pause();
    emitSeek(layout.video[next]!.startMs);
    onSelectVideo?.(items[next]!.id);
  };
  const stepFrame = (deltaMs: number) => {
    pause();
    emitSeek(playhead + deltaMs);
  };
  const togglePlayback = useCallback(() => {
    if (playing) { pause(); return; }
    if (!url || isCollapsed) return;
    const player = playerRef.current;
    setPlaying(true);
    if (playhead >= layout.durationMs) {
      onPosition(0);
      if (index !== 0) return;
      if (player && item) player.currentTime = item.inMs / 1000;
    }
    if (player) startPlayer(player);
  }, [index, isCollapsed, item, layout.durationMs, onPosition, pause, playhead, playing, startPlayer, url]);

  const lastToggleSignalRef = useRef(togglePlaySignal);
  useEffect(() => {
    if (togglePlaySignal !== lastToggleSignalRef.current) {
      lastToggleSignalRef.current = togglePlaySignal;
      togglePlayback();
    }
  }, [togglePlaySignal, togglePlayback]);

  const scrubBarAtPointer = (el: HTMLElement, clientX: number) => {
    if (!layout.durationMs) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    pause();
    emitSeek(ratio * layout.durationMs);
  };
  const endScrubBar = (event: PointerEvent<HTMLDivElement>) => {
    if (scrubPointerRef.current !== event.pointerId) return;
    scrubPointerRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch { /* ignore */ }
  };

  const activeCaption = playhead < layout.durationMs
    ? layout.subtitles.findIndex(cue => cue.startMs <= playhead && cue.endMs > playhead)
    : -1;
  const activeSubtitle = activeCaption >= 0 ? timeline.subtitles[activeCaption] : undefined;
  const Caption = onSelectOverlay ? "button" : "span";
  const activeTransition = useMemo(() => {
    if (!item || index === 0 || item.transitionIn.kind === "cut" || clipStart === undefined) return null;
    const dur = item.transitionIn.durationMs;
    const elapsed = playhead - clipStart;
    if (dur <= 0 || elapsed < 0 || elapsed >= dur) return null;
    const progress = Math.max(0, Math.min(1, elapsed / dur));
    return { kind: item.transitionIn.kind, progress };
  }, [clipStart, index, item, playhead]);

  const toggleTrack = (key: keyof PreviewTrackToggles) => setTrackEnabled(prev => ({ ...prev, [key]: !prev[key] }));
  const totalSafe = Math.max(1, layout.durationMs);
  const activeShotLabel = activeSource?.scene || activeSource?.seriesTitle;

  return <section
    className={`comic-edit-card comic-timeline-preview${isCollapsed ? " is-collapsed" : ""}`}
    data-live-preview={livePreviewing || undefined}
    onClick={isCollapsed ? toggleCollapse : undefined}
  >
    {expanded && (
      <div className="comic-preview-placeholder">
        <span>{t("正在放大预览中…")}</span>
        <button type="button" onClick={() => setExpanded(false)}>{t("退出放大")}</button>
      </div>
    )}
    <div
      className={`comic-preview-shell${expanded ? " is-expanded" : ""}`}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded ? true : undefined}
      aria-label={expanded ? t("放大预览") : undefined}
      onClick={expanded ? event => { if (event.target === event.currentTarget) setExpanded(false); } : undefined}
    >
      <div className="comic-preview-panel" data-orientation={aspect.orientation}>
        <header className="comic-stage-card-header">
          <div className="comic-stage-card-header-main">
            <div className="comic-preview-title-group">
              <h2>{t("剪辑预览")}</h2>
              <small className="comic-pill" data-tone="idle">{timeline.aspectRatio}</small>
              {!isCollapsed && items.length > 0 && (
                <output className="comic-preview-timecode" aria-label={t("当前时间码")}>
                  {formatNleTimecode(playhead)} / {formatNleTimecode(layout.durationMs)}
                </output>
              )}
              {!isCollapsed && livePreviewing && (
                <small className="comic-pill comic-live-sync-pill" data-tone="done">{t("实时联动")}</small>
              )}
            </div>
            {!isCollapsed && items.length > 0 && !failed && (
              <button type="button" className="comic-preview-expand-btn" onClick={() => setExpanded(v => !v)}>
                {t(expanded ? "收起预览" : "放大预览")}
              </button>
            )}
          </div>
          {!expanded && (
            <button
              type="button"
              className="comic-stage-collapse-btn"
              aria-expanded={!isCollapsed}
              aria-label={t(isCollapsed ? "展开剪辑预览" : "收起剪辑预览")}
              title={t(isCollapsed ? "展开剪辑预览" : "收起剪辑预览")}
              onClick={event => {
                event.stopPropagation();
                toggleCollapse();
              }}
            >
              <span className="comic-stage-collapse-icon" aria-hidden="true">{isCollapsed ? "»" : "«"}</span>
              <span className="comic-stage-collapse-label">{t(isCollapsed ? "展开" : "收起")}</span>
            </button>
          )}
        </header>
        <div className="comic-stage-card-body" hidden={isCollapsed}>
          {items.length === 0 ? <p className="comic-generation-note">{t("添加片源后即可预览")}</p> :
            !mediaId ? <p className="comic-generation-note">{t("片源不可用，请重新选择")}</p> :
            failed ? <button type="button" onClick={() => setRetry(value => value + 1)}>{t("重新获取预览")}</button> : <>
              <div
                className="comic-timeline-stage"
                data-orientation={aspect.orientation}
                data-playing={playing || undefined}
              >
                {activeShotLabel && (
                  <span className="comic-preview-shot-hud" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")} · {activeShotLabel}
                  </span>
                )}
                {activeTransition && (
                  <span className="comic-preview-transition-hud" aria-hidden="true">
                    {t(activeTransition.kind === "black" ? "黑场过渡" : "交叠淡入淡出")}
                  </span>
                )}
                <div
                  className="comic-timeline-player"
                  style={{
                    aspectRatio: aspect.css,
                    "--preview-aspect": aspect.value,
                  } as CSSProperties}
                >
                  {url && item ? <video
                    ref={playerRef}
                    key={url}
                    src={url}
                    playsInline
                    preload="auto"
                    aria-label={t("剪辑预览")}
                    style={activeTransition?.kind === "crossfade"
                      ? { opacity: Number((0.45 + 0.55 * activeTransition.progress).toFixed(3)) }
                      : undefined}
                    onClick={togglePlayback}
                    onLoadedMetadata={event => {
                      const player = event.currentTarget;
                      applyVideoVolume(player);
                      if (player.currentTime !== sourceTime) player.currentTime = sourceTime;
                    }}
                    onPlaying={() => setPlayingUrl(url)}
                    onWaiting={() => setPlayingUrl(undefined)}
                    onPause={() => setPlayingUrl(undefined)}
                    onTimeUpdate={event => advance(event.currentTarget, event.currentTarget.currentTime)}
                    onEnded={event => advance(event.currentTarget, event.currentTarget.currentTime)}
                    onError={() => {
                      if (!mediaId) return;
                      videoLinks.current.delete(mediaId);
                      setVideoLink(null);
                      setFailedMediaId(mediaId);
                    }} /> : <span role="status">{t("加载中…")}</span>}
                  {activeTransition?.kind === "black" && (
                    <span
                      className="comic-preview-black-fade"
                      aria-hidden="true"
                      style={{ opacity: Number((1 - activeTransition.progress).toFixed(3)) }}
                    />
                  )}
                  {item && activeSubtitle && (
                    <Caption
                      className="comic-preview-caption"
                      type={onSelectOverlay ? "button" : undefined}
                      data-position={timeline.captionStyle?.position}
                      data-size={timeline.captionStyle?.size}
                      data-color={timeline.captionStyle?.color}
                      data-interactive={onSelectOverlay ? "true" : undefined}
                      data-selected={
                        selectedOverlay?.track === "subtitles" && selectedOverlay.id === activeSubtitle.id
                          ? "true"
                          : undefined
                      }
                      aria-label={onSelectOverlay ? t("编辑字幕：{0}", [activeSubtitle.text]) : undefined}
                      title={onSelectOverlay ? t("编辑字幕：{0}", [activeSubtitle.text]) : undefined}
                      onClick={onSelectOverlay ? event => {
                        event.stopPropagation();
                        onSelectOverlay("subtitles", activeSubtitle.id);
                      } : undefined}
                    >
                      {activeSubtitle.text}
                    </Caption>
                  )}
                </div>
                {!expanded && (
                  <button
                    type="button"
                    className="comic-preview-zoom-fab"
                    aria-label={t("放大视频画面")}
                    title={t("点击放大预览")}
                    onClick={() => setExpanded(true)}
                  >
                    ⤢
                  </button>
                )}
              </div>
              <div
                className="comic-preview-scrubber"
                role="slider"
                tabIndex={0}
                aria-label={t("预览播放位置")}
                aria-valuemin={0}
                aria-valuemax={layout.durationMs}
                aria-valuenow={playhead}
                aria-valuetext={formatNleTimecode(playhead)}
                onKeyDown={event => {
                  if (event.ctrlKey || event.metaKey || event.altKey) return;
                  switch (event.key) {
                    case "ArrowLeft":
                    case "ArrowDown": stepFrame(-frameStepMs); break;
                    case "ArrowRight":
                    case "ArrowUp": stepFrame(frameStepMs); break;
                    case "Home": stepFrame(-playhead); break;
                    case "End": stepFrame(layout.durationMs - playhead); break;
                    default: return;
                  }
                  event.preventDefault();
                }}
                onPointerDown={event => {
                  if (event.button !== 0 || !layout.durationMs) return;
                  try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* ignore */ }
                  scrubPointerRef.current = event.pointerId;
                  scrubBarAtPointer(event.currentTarget, event.clientX);
                }}
                onPointerMove={event => {
                  if (scrubPointerRef.current === event.pointerId) {
                    scrubBarAtPointer(event.currentTarget, event.clientX);
                  }
                }}
                onPointerUp={endScrubBar}
                onPointerCancel={endScrubBar}
                onLostPointerCapture={endScrubBar}
              >
                <span className="comic-preview-scrubber-fill" style={{ width: `${(playhead / totalSafe) * 100}%` }} />
                {layout.video.slice(1).map(clip => (
                  <b
                    key={clip.id}
                    className="comic-preview-scrubber-cut"
                    style={{ insetInlineStart: `${(clip.startMs / totalSafe) * 100}%` }}
                  />
                ))}
                <i
                  className="comic-preview-scrubber-thumb"
                  style={{ insetInlineStart: `${(playhead / totalSafe) * 100}%` }}
                />
              </div>
              <div className="comic-preview-controls-bar">
                <div className="comic-actions comic-preview-transport">
                  <button type="button" className="comic-clip-step-btn" aria-label={t("上一片段")} title={t("上一片段")}
                    disabled={!index} onClick={() => stepClip(index - 1)}>
                    <span className="comic-clip-step-icon" aria-hidden="true">⏮</span>
                    <span className="comic-clip-step-label">{t("上一片段")}</span>
                  </button>
                  <button
                    type="button"
                    className="comic-frame-step-btn"
                    aria-label={t("上一帧")}
                    title={t("上一帧")}
                    disabled={playhead <= 0}
                    onClick={() => stepFrame(-frameStepMs)}
                  >
                    ‹
                  </button>
                  <button type="button" className="primary" disabled={!url} onClick={togglePlayback} aria-keyshortcuts="Space"
                    title={t(playing ? "暂停（空格键）" : "播放工程（空格键）")}>
                    <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
                    {t(playing ? "暂停" : "播放工程")}
                  </button>
                  <button
                    type="button"
                    className="comic-frame-step-btn"
                    aria-label={t("下一帧")}
                    title={t("下一帧")}
                    disabled={playhead >= layout.durationMs}
                    onClick={() => stepFrame(frameStepMs)}
                  >
                    ›
                  </button>
                  <button type="button" className="comic-clip-step-btn" aria-label={t("下一片段")} title={t("下一片段")}
                    disabled={index + 1 >= items.length} onClick={() => stepClip(index + 1)}>
                    <span className="comic-clip-step-icon" aria-hidden="true">⏭</span>
                    <span className="comic-clip-step-label">{t("下一片段")}</span>
                  </button>
                  <small>{t("片段 {0} / {1}", [index + 1, items.length])}</small>
                </div>
                <div className="comic-actions comic-preview-tracks" role="group" aria-label={t("试听轨道")}>
                  <button type="button" aria-pressed={trackEnabled.video} onClick={() => toggleTrack("video")}>
                    {t("原声")}{item ? ` (${Math.round(item.volume * 100)}%)` : ""}
                  </button>
                  <button type="button" aria-pressed={trackEnabled.voice} onClick={() => toggleTrack("voice")}
                    data-active={activeAudio.some(entry => entry.track === "voice")}>
                    {t("对白")} ({timeline.voice.length})
                  </button>
                  <button type="button" aria-pressed={trackEnabled.sfx} onClick={() => toggleTrack("sfx")}
                    data-active={activeAudio.some(entry => entry.track === "sfx")}>
                    {t("音效")} ({timeline.sfx.length})
                  </button>
                  <button type="button" aria-pressed={trackEnabled.music} onClick={() => toggleTrack("music")}
                    data-active={activeAudio.some(entry => entry.track === "music")}>
                    {t("配乐")} ({timeline.music.length})
                  </button>
                </div>
              </div>
            </>}
        </div>
      </div>
    </div>
  </section>;
}
