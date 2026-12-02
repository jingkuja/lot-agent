import { useEffect, useRef, useState } from "react";
import {
  comicCastReferenceAsset, type ComicDramaClip, type ComicDramaClipDraft, type ComicMaterialRef, type ComicSeriesCast,
} from "@lot-agent/core/comic-drama";
import { useI18n } from "../../i18n/index.js";
import {
  AudioWaveIcon, CharactersIcon, EditPencilIcon, ElementsGridIcon, MaterialsIcon, NewEpisodeIcon, PropCubeIcon,
  ReferenceFileIcon, SceneFrameIcon, SparklesIcon, StoryboardIcon, VideoReelIcon,
} from "./ComicStudioIcons.js";
import { VideoTakePlayer } from "./ComicVideoTakes.js";
import { MediaPreview } from "./LibraryParts.js";
import { comicMaterialUploadAccept } from "./library-api.js";

export type MonitorPreviewKind = "auto" | "keyframe" | "video";

export function StoryboardMonitor({
  clip, scene, durationMs, audioModeLabel, aspectRatio, videoModelLabel,
  previewKind = "auto", onPreviewKindChange, edit, generate, onGenerateMode,
  onEnhanceClip, onPreTtsClip, preTtsBusy = false, hasSpokenLines = false, onOpenEditor, locked = false,
}: {
  clip: ComicDramaClip;
  scene: string;
  durationMs: number;
  audioModeLabel?: string;
  aspectRatio?: string;
  videoModelLabel?: string;
  previewKind?: MonitorPreviewKind;
  onPreviewKindChange?: (kind: "keyframe" | "video") => void;
  edit?: () => void;
  generate?: () => void;
  onGenerateMode?: (videoMode: boolean) => void;
  onEnhanceClip?: () => void;
  onPreTtsClip?: () => void;
  preTtsBusy?: boolean;
  hasSpokenLines?: boolean;
  onOpenEditor?: () => void;
  locked?: boolean;
}) {
  const { t } = useI18n();
  const player = useRef<HTMLVideoElement>(null);
  const videoId = clip.progress?.adoptedVideoMediaId;
  const version = clip.progress?.adoptedVideoVersion;
  const frameId = clip.progress?.keyframeMediaId;
  const hasBoth = Boolean(videoId && frameId);
  const showVideo = Boolean(videoId) && (previewKind === "video" || (previewKind === "auto") || !frameId);
  const showFrame = Boolean(frameId) && !showVideo;
  const statusLabel = showVideo ? t("已采用成片") : showFrame ? t("首帧图片") : t("草稿");
  const durationSec = +(durationMs / 1000).toFixed(1);
  return <section className="comic-storyboard-monitor" aria-label={t("画面预览")}>
    <header className="comic-monitor-bar">
      <div className="comic-monitor-title">
        <div className="comic-monitor-heading">
          <h2>{t("画面预览")}</h2>
          <span className="comic-pill" data-tone={showVideo ? "done" : showFrame ? "frame" : "idle"}>{statusLabel}</span>
        </div>
        <p>{t("分镜 {0}", [String(clip.ordinal).padStart(2, "0")])}{scene ? ` / ${scene}` : ""}</p>
      </div>
      <div className="comic-monitor-tools">
        {hasBoth && onPreviewKindChange && (
          <div className="comic-monitor-switch" role="group" aria-label={t("画面预览")}>
            <button type="button" aria-pressed={showFrame} onClick={() => onPreviewKindChange("keyframe")}>
              {t("图片")}
            </button>
            <button type="button" aria-pressed={showVideo} onClick={() => onPreviewKindChange("video")}>
              {t("视频")}
            </button>
          </div>
        )}
        {edit && <button type="button" onClick={edit}><EditPencilIcon size={14} />{t("编辑分镜")}</button>}
        {onEnhanceClip && !locked && (
          <button type="button" onClick={onEnhanceClip}><SparklesIcon size={14} />{t("AI 增强")}</button>
        )}
        {onPreTtsClip && hasSpokenLines && !locked && (
          <button type="button" disabled={preTtsBusy} onClick={onPreTtsClip}>
            <AudioWaveIcon size={14} />{t(preTtsBusy ? "预合成中…" : "预合成定轴")}
          </button>
        )}
        {onOpenEditor && (
          <button type="button" onClick={onOpenEditor}><VideoReelIcon size={14} />{t("成片预览")}</button>
        )}
        {generate && <button type="button" className="primary" onClick={generate}>
          <SparklesIcon size={14} />{t("生成")}
        </button>}
      </div>
    </header>
    <div className="comic-monitor-stage">
      <div className="comic-monitor-screen">
        {showVideo && videoId ? (
          <VideoTakePlayer key={videoId} mediaId={videoId} posterMediaId={frameId} version={version} player={player} />
        ) : showFrame && frameId ? (
          <MediaPreview key={frameId} media={{ id: frameId, durationMs: null, hasThumbnail: true }}
            title={t("首帧图片")} openOriginal />
        ) : (
          <div className="comic-monitor-empty">
            <StoryboardIcon size={32} />
            <strong>{t("暂无画面")}</strong>
            <small>{t("生成或选择素材")}</small>
            {onGenerateMode && !locked && (
              <div className="comic-actions">
                <button type="button" onClick={() => onGenerateMode(false)}>{t("制作首帧")}</button>
                <button type="button" className="primary" onClick={() => onGenerateMode(true)}>{t("制作视频")}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
    <footer className="comic-monitor-footer">
      <span>{audioModeLabel || statusLabel}</span>
      <span>
        {[aspectRatio, t("{0} 秒", [durationSec]), videoModelLabel].filter(Boolean).join(" · ")}
      </span>
    </footer>
  </section>;
}

export type QuickMaterialKind = "scene" | "prop" | "sound";
export type QuickReferenceKind = "cast" | QuickMaterialKind | "videoRef";

type ElementTile = {
  id: string;
  name: string;
  imageId?: string;
  monogram?: string;
};

type NumberedRefTile = {
  id: string;
  name: string;
  imageId?: string;
  kindLabel: string;
};

const materialTile = (ref: ComicMaterialRef, label: string, image = true): ElementTile => ({
  id: ref.materialId,
  imageId: image ? ref.mediaId : undefined,
  name: ref.name ?? label,
});

export function StoryboardReferences({
  draft, cast, styleMediaId, aspectRatio, videoModelLabel, audioModeLabel,
  defaultVideoMode = true, disabled = false, locked = false, edit, onQuickAction, onUpload, uploadBusy, uploadStatus, onGenerate,
}: {
  draft: ComicDramaClipDraft;
  cast: readonly ComicSeriesCast[];
  styleMediaId?: string | null;
  aspectRatio?: string;
  videoModelLabel?: string;
  audioModeLabel?: string;
  defaultVideoMode?: boolean;
  disabled?: boolean;
  locked?: boolean;
  edit: () => void;
  onQuickAction?: (kind: QuickReferenceKind) => void;
  onUpload: (kind: QuickMaterialKind, file: File) => void;
  uploadBusy: boolean;
  uploadStatus?: { kind: QuickMaterialKind; error?: string };
  onGenerate?: (videoMode: boolean) => void;
}) {
  const { t } = useI18n();
  const uploadInputs = useRef<Partial<Record<QuickMaterialKind, HTMLInputElement | null>>>({});
  const [genMode, setGenMode] = useState<"video" | "keyframe">(defaultVideoMode ? "video" : "keyframe");
  useEffect(() => {
    setGenMode(defaultVideoMode ? "video" : "keyframe");
  }, [defaultVideoMode]);

  const actors: ElementTile[] = (draft.cast ?? []).flatMap(actor => {
    const member = cast.find(({ snapshot }) => snapshot.characterId === actor.characterId);
    if (!member) return [];
    const asset = (actor.slotKey ? comicCastReferenceAsset(member, "slot", actor.slotKey) : undefined)
      ?? (actor.expressionKey ? comicCastReferenceAsset(member, "expression", actor.expressionKey) : undefined);
    return [{
      id: actor.characterId,
      name: member.snapshot.name,
      imageId: asset?.media.id,
      monogram: Array.from(member.snapshot.name)[0] ?? "角",
    }];
  });
  const sceneEntries = draft.sceneRef ? [materialTile(draft.sceneRef, t("场景"))] : [];
  const propEntries = (draft.propRefs ?? []).map(ref => materialTile(ref, t("道具")));
  const soundEntries: ElementTile[] = [
    ...(draft.sfxRefs ?? []).map(ref => ({ id: `clip:${ref.mediaId}`, name: ref.name ?? t("音效") })),
    ...draft.shots.flatMap((shot, sIdx) =>
      (shot.sfxRefs ?? []).map((ref, idx) => ({ id: `shot:${sIdx}:${idx}:${ref.mediaId}`, name: ref.name ?? t("镜头音效") }))),
  ];

  const elementGroups = [
    { key: "cast" as const, label: t("出镜人物"), entries: actors, Icon: CharactersIcon, portrait: true, emptyText: t("未添加") },
    { key: "scene" as const, label: t("场景"), entries: sceneEntries, Icon: SceneFrameIcon, portrait: false, emptyText: t("未添加") },
    {
      key: "prop" as const, label: t("道具"), entries: propEntries, Icon: PropCubeIcon, portrait: false,
      emptyText: t("未添加"), uploadFull: propEntries.length >= 10,
    },
    {
      key: "sound" as const, label: t("音效"), entries: soundEntries, Icon: AudioWaveIcon, portrait: false,
      emptyText: t("未添加"), chips: true, uploadFull: (draft.sfxRefs?.length ?? 0) >= 10,
    },
  ];
  const totalElements = actors.length + sceneEntries.length + propEntries.length + soundEntries.length;

  const refLabels = { image: "参考图", audio: "参考音频", video: "参考视频", last_frame: "尾帧" } as const;
  const visualRefs: NumberedRefTile[] = [];
  if (styleMediaId) {
    visualRefs.push({ id: `style:${styleMediaId}`, name: t("风格参考图"), imageId: styleMediaId, kindLabel: t("风格参考图") });
  }
  if (draft.sceneRef) {
    visualRefs.push({
      id: `scene:${draft.sceneRef.mediaId}`,
      name: draft.sceneRef.name ?? t("场景"),
      imageId: draft.sceneRef.mediaId,
      kindLabel: t("场景"),
    });
  }
  for (const actor of actors) {
    if (actor.imageId) {
      visualRefs.push({ id: `actor:${actor.id}`, name: actor.name, imageId: actor.imageId, kindLabel: t("出镜人物") });
    }
  }
  for (const prop of draft.propRefs ?? []) {
    visualRefs.push({ id: `prop:${prop.mediaId}`, name: prop.name ?? t("道具"), imageId: prop.mediaId, kindLabel: t("道具") });
  }
  for (const ref of draft.videoInputs?.references ?? []) {
    const label = t(refLabels[ref.kind]);
    visualRefs.push({
      id: `ref:${ref.kind}:${ref.mediaId}`,
      name: ref.name ?? label,
      imageId: ref.kind === "image" || ref.kind === "last_frame" ? ref.mediaId : undefined,
      kindLabel: label,
    });
  }

  const captionSummary = visualRefs.length > 0
    ? visualRefs.slice(0, 4).map((item, idx) => `${t("图 {0}", [idx + 1])}：${item.name}`).join(" · ")
    : (draft.scene.trim() || t("点击添加或绑定参考图"));
  const durationSec = +(draft.durationMs / 1000).toFixed(1);

  return <section className="comic-storyboard-references" aria-label={t("分镜引用")}>
    <details className="comic-elements-card" open>
      <summary className="comic-panel-head">
        <span className="comic-panel-title">
          <ElementsGridIcon size={15} />
          <span>{t("基础元素")}</span>
        </span>
        <small className="comic-panel-count">{t("共 {0} 个", [totalElements])}</small>
      </summary>
      <div className="comic-element-groups">
        {elementGroups.map(({ key, label, entries, Icon, portrait, emptyText, chips, uploadFull }) => (
          <section key={key} className={entries.length === 0 ? "comic-element-group is-empty" : "comic-element-group"} data-kind={key}>
            <div className="comic-element-group-head">
              <h3><Icon size={14} /><span>{label}</span><small>{entries.length}</small></h3>
              {entries.length === 0 && <span className="comic-element-empty">{emptyText}</span>}
              {!locked && (
                <div className="comic-element-actions">
                  {key !== "cast" && (
                    <button
                      type="button"
                      className="comic-element-select"
                      aria-label={t("从素材库选择{0}", [label])}
                      title={t("从素材库选择{0}", [label])}
                      onClick={() => onQuickAction ? onQuickAction(key) : edit()}
                    >
                      <MaterialsIcon size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="comic-element-add"
                    aria-label={key === "cast" ? t("添加") + " " + label : t("上传{0}", [label])}
                    title={key === "cast" ? undefined : t("上传{0}", [label])}
                    disabled={key !== "cast" && (disabled || uploadBusy || uploadFull)}
                    onClick={() => {
                      if (key !== "cast") uploadInputs.current[key]?.click();
                      else if (onQuickAction) onQuickAction(key);
                      else edit();
                    }}
                  >
                    <NewEpisodeIcon size={13} />
                  </button>
                  {key !== "cast" && (
                    <input hidden type="file" accept={comicMaterialUploadAccept[key]}
                      ref={node => { uploadInputs.current[key] = node; }}
                      onChange={event => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) onUpload(key, file);
                      }}
                    />
                  )}
                </div>
              )}
            </div>
            {uploadStatus?.kind === key && (
              <small className="comic-element-upload-status" role={uploadStatus.error ? "alert" : "status"}>
                {t(uploadStatus.error ?? "正在上传素材")}
              </small>
            )}
            {entries.length === 0 ? null : chips ? (
              <div className="comic-element-chips">
                {entries.map(entry => (
                  <span key={entry.id} className="comic-element-chip" title={entry.name}>
                    <AudioWaveIcon size={12} />
                    <span>{entry.name}</span>
                  </span>
                ))}
              </div>
            ) : (
              <ul className={portrait ? "comic-element-strip is-portrait" : "comic-element-strip"}>
                {entries.map(entry => (
                  <li key={entry.id} title={entry.name}>
                    <div className="comic-element-thumb">
                      {entry.monogram ? <span className="comic-element-monogram">{entry.monogram}</span> : <Icon size={16} />}
                      {entry.imageId && (
                        <MediaPreview key={entry.imageId} decorative thumbOnly title={entry.name}
                          media={{ id: entry.imageId, hasThumbnail: true, durationMs: null }} />
                      )}
                    </div>
                    <span>{entry.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </details>

    <section className="comic-refs-card" aria-label={t("参考文件")}>
      <header className="comic-panel-head">
        <span className="comic-panel-title">
          <ReferenceFileIcon size={15} />
          <span>{t("参考文件")}</span>
        </span>
        <div className="comic-panel-actions">
          {!locked && (
            <button type="button" onClick={() => onQuickAction ? onQuickAction("videoRef") : edit()}>
              <NewEpisodeIcon size={12} />{t("添加")}
            </button>
          )}
          <button type="button" onClick={edit}>{t("编辑引用")}</button>
        </div>
      </header>
      <p className="comic-refs-caption" title={captionSummary}>{captionSummary}</p>
      {visualRefs.length === 0 ? (
        <p className="comic-element-empty">{t("未添加")}</p>
      ) : (
        <ul className="comic-refs-numbered-grid">
          {visualRefs.map((entry, index) => (
            <li key={entry.id} title={`${entry.kindLabel} · ${entry.name}`}>
              <div className="comic-reference-thumbnail">
                <VideoReelIcon size={16} />
                {entry.imageId && (
                  <MediaPreview key={entry.imageId} decorative thumbOnly title={entry.name}
                    media={{ id: entry.imageId, hasThumbnail: true, durationMs: null }} />
                )}
              </div>
              <span>{t("图 {0}", [index + 1])}</span>
            </li>
          ))}
        </ul>
      )}
    </section>

    {onGenerate && (
      <footer className="comic-refs-generate-bar">
        <div className="comic-refs-gen-row">
          <div className="comic-refs-gen-modes" role="group" aria-label={t("生成模式")}>
            <button type="button" aria-pressed={genMode === "video"} onClick={() => setGenMode("video")}>
              {t("视频生成")}
            </button>
            <button type="button" aria-pressed={genMode === "keyframe"} onClick={() => setGenMode("keyframe")}>
              {t("首帧生成")}
            </button>
          </div>
          <small className="comic-refs-gen-meta" title={videoModelLabel ?? audioModeLabel}>
            {[aspectRatio, t("{0} 秒", [durationSec])].filter(Boolean).join(" · ")}
          </small>
        </div>
        <button
          type="button"
          className="primary comic-refs-gen-submit"
          disabled={disabled || locked}
          onClick={() => onGenerate(genMode === "video")}
        >
          <SparklesIcon size={14} />
          <span>{t("生成")}</span>
        </button>
      </footer>
    )}
  </section>;
}
