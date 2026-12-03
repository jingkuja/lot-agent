import { useEffect, useRef, useState } from "react";
import {
  type ComicClipPreTts, type ComicLibraryVoice, type ComicLibraryVoiceChoices,
  type ComicSpeechLines, type ComicSpeechRequest, type ComicSpeechTake, type ComicTimeline, type ComicVideoAudioMode,
} from "@lot-agent/core/comic-drama";
import { ApiClientError } from "../../api/client.js";
import { useI18n } from "../../i18n/index.js";
import { comicEditApi, editError } from "./edit-api.js";
import { comicVoiceStatusLabels, CreateVoiceDialog, voiceError } from "./ComicVoiceLibrary.js";
import { comicLibraryApi } from "./library-api.js";
import { MediaPreview } from "./LibraryParts.js";

type Video = ComicTimeline["video"][number];
type Audio = ComicTimeline["voice"][number];
type Subtitle = ComicTimeline["subtitles"][number];

export type ComicDialogueClipContext = {
  index: number;
  total: number;
  clipOrdinal?: number | null;
  title: string;
  durationMs: number;
  onSelectPrev?: () => void;
  onSelectNext?: () => void;
  onLocatePreview?: () => void;
};

export function ComicDialogueAudio({
  projectId,
  revision,
  item,
  audioMode,
  preTts,
  onSwitchTrackSource,
  voice,
  subtitles,
  change,
  changeSubtitles,
  disabled,
  openVoiceLibrary,
  clipContext,
  collapsed,
  onToggleCollapse,
}: {
  projectId: string;
  revision: number;
  item: Video;
  audioMode?: ComicVideoAudioMode;
  preTts?: ComicClipPreTts | null;
  onSwitchTrackSource?: (mode: "tts_dry" | "model_sync") => void;
  voice: Audio[];
  change: (voice: Audio[], opts?: { muteVideo?: boolean }) => void;
  disabled: boolean;
  openVoiceLibrary?: () => void;
  subtitles: Subtitle[];
  changeSubtitles: (subtitles: Subtitle[]) => void;
  clipContext?: ComicDialogueClipContext;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<ComicSpeechLines | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const [choices, setChoices] = useState<ComicLibraryVoiceChoices | "error" | null>(null);
  const [choicesAttempt, setChoicesAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [generated, setGenerated] = useState<ComicLibraryVoice | null>(null);
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const [voiceFailure, setVoiceFailure] = useState("");
  const pendingId = generated?.status === "DEPLOYING" || generated?.status === "unknown" ? generated.id : null;
  const hasLines = !!(data && data !== "error" && data.lines.length);
  const voices = choices && choices !== "error" ? choices.entries : [];
  const reloadVoices = () => setChoicesAttempt(value => value + 1);
  const isCollapsed = collapsed ?? localCollapsed;
  const toggleCollapse = onToggleCollapse ?? (() => setLocalCollapsed(v => !v));
  const retry = () => { setAttempt(value => value + 1); reloadVoices(); };
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void comicEditApi.lines(projectId, item.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setData("error"); });
    return () => controller.abort();
  }, [projectId, item.id, item.takeId, revision, attempt]);
  useEffect(() => {
    if (!hasLines) return;
    const controller = new AbortController();
    void comicLibraryApi.voiceChoices(controller.signal).then(result => {
      if (!controller.signal.aborted) setChoices(result);
    }).catch(() => { if (!controller.signal.aborted) setChoices("error"); });
    return () => controller.abort();
  }, [hasLines, choicesAttempt]);
  useEffect(() => {
    if (!pendingId) return;
    const controller = new AbortController();
    let checks = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const voice = await comicLibraryApi.refreshVoice(pendingId, controller.signal);
        if (controller.signal.aborted) return;
        setVoiceFailure("");
        setGenerated(voice);
        if (voice.status === "OK") setChoicesAttempt(value => value + 1);
        if ((voice.status === "DEPLOYING" || voice.status === "unknown") && ++checks < 6) timer = setTimeout(refresh, 3000);
      } catch (reason) {
        if (!controller.signal.aborted) setVoiceFailure(voiceError(reason));
      }
    };
    timer = setTimeout(refresh, refreshAttempt ? 0 : 2000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [pendingId, refreshAttempt]);
  const local = voice.filter(entry => entry.anchor.kind === "clip" && entry.anchor.videoItemId === item.id);
  const hasNativeAudio = audioMode === "native_audio" || audioMode === "reference_audio";
  const hasPreTts = Boolean(preTts?.lines.length);
  const isAudioDrivenWithPreTts = audioMode === "audio_driven" && hasPreTts;
  const shouldMuteSourceOnAttach = (hasNativeAudio || audioMode === "audio_driven") && item.volume > 0;
  const isMutedEmptyWithPreTts = item.volume === 0 && local.length === 0 && hasPreTts;
  const clipDurationMs = item.outMs - item.inMs;
  const attachedCount = data && data !== "error"
    ? data.lines.filter(line => local.some(entry => entry.lineId === line.id)).length
    : local.length;
  const durationSec = String(+clipDurationMs / 1000);
  const voiceServiceEnabled = choices !== null && choices !== "error" ? choices.enabled : true;
  const createVoiceDisabled = disabled || !(choices && choices !== "error" && choices.enabled) || !!pendingId;
  return <section
    className={`comic-edit-card comic-dialogue-panel${isCollapsed ? " is-collapsed" : ""}`}
    aria-label={t("逐句配音")}
    onClick={isCollapsed ? toggleCollapse : undefined}
  >
    <header className="comic-stage-card-header">
      <div className="comic-stage-card-header-main">
        <h2>{t("逐句配音")}</h2>
        {!isCollapsed && <button type="button" onClick={retry}>{t("重新读取台词")}</button>}
      </div>
      <button
        type="button"
        className="comic-stage-collapse-btn"
        aria-expanded={!isCollapsed}
        aria-label={t(isCollapsed ? "展开逐句配音" : "收起逐句配音")}
        title={t(isCollapsed ? "展开逐句配音" : "收起逐句配音")}
        onClick={event => {
          event.stopPropagation();
          toggleCollapse();
        }}
      >
        <span className="comic-stage-collapse-icon" aria-hidden="true">{isCollapsed ? "«" : "»"}</span>
        <span className="comic-stage-collapse-label">{t(isCollapsed ? "展开" : "收起")}</span>
      </button>
    </header>
    <div className="comic-stage-card-body" role="group" aria-label={t("台词")} tabIndex={0} hidden={isCollapsed}>
      {clipContext && (
        <div className="comic-dialogue-context" key={item.id}>
          <div className="comic-dialogue-context-main">
            <span className="comic-clip-index is-active">{String(clipContext.index + 1).padStart(2, "0")}</span>
            <div className="comic-dialogue-context-meta">
              <strong>{clipContext.title}</strong>
              <small>
                {clipContext.clipOrdinal ? `${t("分镜 {0}", [clipContext.clipOrdinal])} · ` : ""}
                {t("{0} 秒", [durationSec])} · {clipContext.index + 1}/{clipContext.total}
              </small>
            </div>
            {data && data !== "error" && data.lines.length > 0 ? (
              <small className="comic-pill" data-tone={attachedCount === data.lines.length ? "done" : "frame"}>
                {t("已入轨 {0}/{1} 句", [attachedCount, data.lines.length])}
              </small>
            ) : local.length > 0 ? (
              <small className="comic-pill" data-tone="done">{t("已入轨 {0} 句", [local.length])}</small>
            ) : null}
          </div>
          {(clipContext.onLocatePreview || clipContext.onSelectPrev || clipContext.onSelectNext) && (
            <div className="comic-dialogue-context-actions">
              {clipContext.onLocatePreview && (
                <button type="button" onClick={clipContext.onLocatePreview}>{t("定位预览")}</button>
              )}
              <div className="comic-dialogue-nav">
                <button
                  type="button"
                  aria-label={t("切换到上一片段")}
                  disabled={!clipContext.onSelectPrev}
                  onClick={clipContext.onSelectPrev}
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label={t("切换到下一片段")}
                  disabled={!clipContext.onSelectNext}
                  onClick={clipContext.onSelectNext}
                >
                  ›
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {audioMode === "audio_driven" && (
        <div className="comic-track-isolation" role="region" aria-label={t("轨源隔离")}>
          <small>
            {isMutedEmptyWithPreTts
              ? t("轨源隔离 · 原视频人声已静音（当前无叠加配音，可恢复对齐清晰干声或切回模型同步音轨）")
              : item.volume === 0
                ? t("轨源隔离 · 当前使用对齐清晰干声（已静音原视频人声，避免双人声叠音）")
                : t("轨源隔离 · 当前保留模型同步音轨（已清空叠加配音以避免叠音）")}
            {preTts ? ` · ${t("实测语音 {0} 秒", [+(preTts.speechDurationMs / 1000).toFixed(1)])}` : ""}
          </small>
          {onSwitchTrackSource && !disabled && (
            <div className="comic-actions">
              {isMutedEmptyWithPreTts ? (
                <>
                  <button type="button" className="primary" onClick={() => onSwitchTrackSource("tts_dry")}>
                    {t("恢复对齐清晰干声")}
                  </button>
                  <button type="button" onClick={() => onSwitchTrackSource("model_sync")}>
                    {t("切回模型同步音轨")}
                  </button>
                </>
              ) : item.volume === 0 ? (
                <button type="button" onClick={() => onSwitchTrackSource("model_sync")}>
                  {t("切回模型同步音轨")}
                </button>
              ) : (
                <button type="button" className="primary" onClick={() => onSwitchTrackSource("tts_dry")}>
                  {t("复用对齐清晰干声（静音原声）")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {hasNativeAudio && (
        <p className="comic-generation-note" role="note">
          {item.volume > 0
            ? t("当前片段含模型原生或参考音频，默认仅需铺字幕；如手动加入后期配音，将自动把片源原声静音以避免双人声叠加。")
            : t("当前片段含模型原生或参考音频，片源原声已静音，可直接叠加后期配音。")}
        </p>
      )}
      {data === "error" ? <p role="alert">{t("操作失败，请重试")}</p> : data === null ? <p role="status">{t("加载中…")}</p> :
        !data.lines.length ? <p className="comic-dialogue-empty">{t("源分镜暂无台词")}</p> : <>
          {!isAudioDrivenWithPreTts && voices.length > 0 && <p className="comic-generation-note">
            {t("新配音由模型网关计费，复用已生成的配音免费。")}
          </p>}
          {!isAudioDrivenWithPreTts && (
            <VoiceChoicesStatus
              choices={choices}
              voices={voices}
              onReload={reloadVoices}
              openVoiceLibrary={openVoiceLibrary}
              onCreateVoice={() => setCreating(true)}
              createVoiceDisabled={createVoiceDisabled}
              voiceServiceEnabled={voiceServiceEnabled}
            />
          )}
          {generated && <div className="comic-actions comic-dialogue-voice-status">
            <small role="status">{generated.name} · {t(comicVoiceStatusLabels[generated.status])}</small>
            {pendingId && <button type="button" onClick={() => setRefreshAttempt(value => value + 1)}>{t("刷新音色状态")}</button>}
            {voiceFailure && <small className="comic-error" role="alert">{t(voiceFailure)}</small>}
          </div>}
          <div className="comic-dialogue-lines" key={item.id + ":" + item.takeId}>
            {data.lines.map((line, lineIndex) => {
              const attached = local.find(entry => entry.lineId === line.id);
              const preTtsLine = preTts?.lines.find(entry => entry.lineId === line.id);
              const preTtsOffset = preTtsLine && clipDurationMs > 0
                ? Math.min(Math.max(0, clipDurationMs - 1), Math.max(0, preTtsLine.startMs))
                : undefined;
              const offset = attached?.anchor.offsetMs
                ?? preTtsOffset
                ?? Math.max(0, ...local.map(entry => entry.anchor.offsetMs + entry.durationMs));
              const remaining = clipDurationMs - offset;
              const isLineCaption = (cue: Subtitle) =>
                cue.lineId === line.id && cue.anchor.kind === "clip" && cue.anchor.videoItemId === item.id;
              const captionExists = subtitles.some(isLineCaption);
              return <DialogueLine key={line.id} lineIndex={lineIndex} line={line} voices={voices} remaining={remaining}
                attached={attached} captionExists={captionExists} disabled={disabled}
                collapseSynthesis={isAudioDrivenWithPreTts}
                choicesState={choices}
                onReloadVoices={reloadVoices}
                openVoiceLibrary={openVoiceLibrary}
                onCreateVoice={() => setCreating(true)}
                createVoiceDisabled={createVoiceDisabled}
                voiceServiceEnabled={voiceServiceEnabled}
                toggleCaption={() => {
                  if (captionExists) {
                    changeSubtitles(subtitles.filter(cue => !isLineCaption(cue)));
                    return;
                  }
                  changeSubtitles([...subtitles, {
                    id: crypto.randomUUID(), lineId: line.id, text: line.text,
                    anchor: { kind: "clip", videoItemId: item.id, offsetMs: offset },
                    durationMs: Math.min(remaining, attached?.durationMs ?? preTtsLine?.durationMs ?? 2500),
                  }]);
                }}
                generate={(selection, signal) => comicEditApi.speak(projectId, item.id, line.id, {
                  expectedRevision: revision, expectedClipRevision: data.clipRevision!, voice: selection,
                }, signal)}
                release={(selection, signal) => comicEditApi.releaseSpeech(projectId, item.id, line.id, {
                  expectedRevision: revision, expectedClipRevision: data.clipRevision!, voice: selection, acknowledgePossibleCharge: true,
                }, signal)}
                attach={(take, durationMs) => {
                  const entry: Audio = { id: attached?.id ?? crypto.randomUUID(), mediaId: take.mediaId, lineId: line.id,
                    anchor: { kind: "clip", videoItemId: item.id, offsetMs: offset }, durationMs, sourceInMs: 0,
                    volume: 1, fadeInMs: 0, fadeOutMs: 0, loop: false };
                  change(
                    attached ? voice.map(value => value.id === attached.id ? entry : value) : [...voice, entry],
                    shouldMuteSourceOnAttach ? { muteVideo: true } : undefined,
                  );
                }} remove={() => change(voice.filter(value => value.id !== attached?.id))} />;
            })}
          </div>
        </>}
    </div>
    {creating && <CreateVoiceDialog designOnly close={() => setCreating(false)} created={voice => {
      setVoiceFailure("");
      setRefreshAttempt(0);
      setGenerated(voice);
      if (voice.status === "OK") reloadVoices();
    }} />}
  </section>;
}

function VoiceChoicesStatus({
  choices,
  voices,
  onReload,
  openVoiceLibrary,
  onCreateVoice,
  createVoiceDisabled,
  voiceServiceEnabled,
}: {
  choices: ComicLibraryVoiceChoices | "error" | null;
  voices: ComicLibraryVoiceChoices["entries"];
  onReload: () => void;
  openVoiceLibrary?: () => void;
  onCreateVoice: () => void;
  createVoiceDisabled: boolean;
  voiceServiceEnabled: boolean;
}) {
  const { t } = useI18n();
  if (choices === "error") {
    return (
      <div className="comic-actions">
        <small role="alert">{t("音色列表读取失败")}</small>
        <button type="button" onClick={onReload}>{t("重试")}</button>
      </div>
    );
  }
  if (choices === null) return <small role="status">{t("加载中…")}</small>;
  if (voices.length > 0) return null;
  return (
    <div className="comic-dialogue-voice-empty">
      <small role="status">{t("素材库暂无可用音色")}</small>
      <div className="comic-actions">
        {openVoiceLibrary && <button type="button" onClick={openVoiceLibrary}>{t("去素材库创建音色")}</button>}
        <button type="button" className="primary" disabled={createVoiceDisabled} onClick={onCreateVoice}>
          {t("AI 生成配音音色")}
        </button>
      </div>
      {!voiceServiceEnabled && <small>{t("漫剧音色服务尚未配置")}</small>}
    </div>
  );
}

function DialogueLine({
  lineIndex,
  line,
  voices,
  remaining,
  attached,
  captionExists,
  disabled,
  collapseSynthesis,
  choicesState,
  onReloadVoices,
  openVoiceLibrary,
  onCreateVoice,
  createVoiceDisabled,
  voiceServiceEnabled,
  generate,
  release,
  attach,
  remove,
  toggleCaption,
}: {
  lineIndex: number;
  line: ComicSpeechLines["lines"][number];
  voices: ComicLibraryVoiceChoices["entries"];
  remaining: number;
  attached?: Audio;
  captionExists: boolean;
  disabled: boolean;
  collapseSynthesis: boolean;
  choicesState: ComicLibraryVoiceChoices | "error" | null;
  onReloadVoices: () => void;
  openVoiceLibrary?: () => void;
  onCreateVoice: () => void;
  createVoiceDisabled: boolean;
  voiceServiceEnabled: boolean;
  generate: (choice: ComicSpeechRequest["voice"], signal: AbortSignal) => Promise<ComicSpeechTake>;
  release: (choice: ComicSpeechRequest["voice"], signal: AbortSignal) => Promise<{ ok: true }>;
  attach: (take: ComicSpeechTake, durationMs: number) => void;
  remove: () => void;
  toggleCaption: () => void;
}) {
  const { t } = useI18n();
  const [selection, setSelection] = useState("");
  const [take, setTake] = useState<ComicSpeechTake | null>(null);
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const choice = voices.find(voice => voice.id === selection);
  const showOverride = overrideOpen || busy;
  const synthesize = async () => {
    if (active.current || !choice) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setUnknown(false);
    try {
      const result = await generate({ kind: "library", voiceId: choice.id }, controller.signal);
      if (!controller.signal.aborted) setTake(result);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(editError(reason));
        setUnknown(reason instanceof ApiClientError && reason.code === "EDIT_SPEECH_UNKNOWN");
      }
    } finally { active.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  const releaseUnknown = async () => {
    if (active.current || !choice) return;
    if (!window.confirm(t("原配音请求可能已扣费。释放后可重新合成，新请求可能再次扣费。确认释放？"))) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      await release({ kind: "library", voiceId: choice.id }, controller.signal);
      if (!controller.signal.aborted) setUnknown(false);
    } catch (reason) {
      if (!controller.signal.aborted) setError(editError(reason));
    } finally { active.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  const voiceControls = voices.length > 0 && (
    <div className="comic-dialogue-controls">
      <select aria-label={t("配音音色")} value={choice?.id ?? ""} disabled={disabled || busy} onChange={event => {
        setSelection(event.target.value); setTake(null); setError(""); setUnknown(false);
      }}>
        <option value="">{t("从素材库选择音色")}</option>
        {voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
      </select>
      <button
        type="button"
        className={!collapseSynthesis && !attached ? "primary" : undefined}
        disabled={!choice || disabled || busy}
        onClick={() => void synthesize()}
      >
        {t(busy ? "正在合成…" : "合成此句")}
      </button>
      {unknown && (
        <button type="button" disabled={!choice || disabled || busy} onClick={() => void releaseUnknown()}>
          {t("释放旧提交")}
        </button>
      )}
    </div>
  );
  const renderAttachActions = (candidate: ComicSpeechTake) => (
    <>
      {candidate.cached && <small className="comic-pill" data-tone="done">{t("已复用缓存")}</small>}
      {candidate.durationMs > remaining && <small className="comic-pill" data-tone="idle">{t("配音超出片段剩余时长")}</small>}
      <button
        type="button"
        className="primary"
        disabled={disabled || remaining <= 0 || attached?.mediaId === candidate.mediaId}
        onClick={() => attach(candidate, Math.min(remaining, candidate.durationMs))}
      >
        {t(candidate.durationMs > remaining ? "裁切并加入配音轨" : "加入配音轨")}
      </button>
    </>
  );
  const captionButton = (
    <button type="button" disabled={disabled || (!captionExists && remaining <= 0)} onClick={toggleCaption}>
      {t(captionExists ? "移除字幕" : "这句加入字幕轨")}
    </button>
  );
  const removeButton = attached && (
    <button type="button" className="comic-dialogue-remove" disabled={disabled} onClick={remove}>
      {t("移除配音")}
    </button>
  );
  return <div className="comic-dialogue-line" data-attached={attached ? "true" : undefined}>
    <div className="comic-dialogue-line-head">
      <div className="comic-dialogue-line-who">
        <span className="comic-dialogue-line-num">#{lineIndex + 1}</span>
        {line.speaker && <strong className="comic-dialogue-speaker">{line.speaker}</strong>}
      </div>
      <div className="comic-dialogue-line-badges">
        {attached && <small className="comic-pill" data-tone="done">{t("已入轨")}</small>}
        {captionExists && <small className="comic-pill" data-tone="frame">{t("已加字幕")}</small>}
      </div>
    </div>
    <p className="comic-dialogue-text">{line.text}</p>
    {collapseSynthesis ? (
      <>
        {attached && (
          <div className="comic-dialogue-player">
            <MediaPreview
              key={attached.mediaId}
              media={{ id: attached.mediaId, hasThumbnail: false, durationMs: attached.durationMs }}
              title={t("配音试听")}
            />
          </div>
        )}
        <div className="comic-dialogue-footer">
          {captionButton}
          <button
            type="button"
            className="comic-dialogue-override-toggle"
            aria-expanded={showOverride}
            disabled={disabled || busy}
            onClick={() => setOverrideOpen(open => !open)}
          >
            {t(showOverride ? "收起改配" : "单句改配")}
          </button>
          {removeButton}
        </div>
        {showOverride && (
          <div className="comic-dialogue-override">
            <p className="comic-dialogue-override-note">
              {t("音频驱动片段建议直接复用上方对齐干声（免费且贴合口型）。单句重配将按模型网关另行计费、可能影响口型，并在加入配音轨时自动静音原声。")}
            </p>
            <VoiceChoicesStatus
              choices={choicesState}
              voices={voices}
              onReload={onReloadVoices}
              openVoiceLibrary={openVoiceLibrary}
              onCreateVoice={onCreateVoice}
              createVoiceDisabled={createVoiceDisabled}
              voiceServiceEnabled={voiceServiceEnabled}
            />
            {voiceControls}
            {error && <p role="alert" className="comic-error">{t(error)}</p>}
            {take && (
              <>
                {take.mediaId !== attached?.mediaId && (
                  <div className="comic-dialogue-player">
                    <MediaPreview
                      key={take.mediaId}
                      media={{ id: take.mediaId, hasThumbnail: false, durationMs: take.durationMs }}
                      title={t("配音试听")}
                    />
                  </div>
                )}
                <div className="comic-dialogue-override-actions">
                  {renderAttachActions(take)}
                </div>
              </>
            )}
          </div>
        )}
      </>
    ) : (
      <>
        {voiceControls}
        {error && <p role="alert" className="comic-error">{t(error)}</p>}
        {(take || attached) && (
          <div className="comic-dialogue-player">
            <MediaPreview
              key={(take ?? attached)?.mediaId}
              media={{ id: (take ?? attached)!.mediaId, hasThumbnail: false, durationMs: (take ?? attached)!.durationMs }}
              title={t("配音试听")}
            />
          </div>
        )}
        <div className="comic-dialogue-footer">
          {take && renderAttachActions(take)}
          {captionButton}
          {removeButton}
        </div>
      </>
    )}
  </div>;
}
