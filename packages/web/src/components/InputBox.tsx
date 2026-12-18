import { useI18n } from "../i18n/index.js";
import { useState, useRef, useCallback, useEffect, useMemo, forwardRef, useImperativeHandle } from "react";
import { ImageSettingsPicker, VIDEO_DURATIONS, VideoSettingsPicker, type ImageSettings, type VideoSettings } from "./MediaSettings.js";
import {
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_IMAGE_RATIO,
  DEFAULT_IMAGE_RESOLUTION,
  IMAGE_AUTO_RATIO,
  imageSizeError,
  nearestImageRatio,
} from "../lib/image-settings.js";
import { ModelPicker } from "./ModelPicker.js";
import {
  isKlingModel,
  isSeedance25Model,
  isSeedanceModel,
  missingSeedanceMentions,
  seedanceAssetMention,
  visibleImageModels,
  visibleVideoModels,
  isGrokVideoModel,
  type CatalogModel,
} from "../lib/model-filter.js";
import type { PickedFile } from "../api/client.js";
import type { GenerationSettings } from "../hooks/chat-reducer.js";
import {
  MAX_VIDEO_REFERENCE_IMAGES,
  MAX_VIDEO_REFERENCE_AUDIOS,
  MAX_KLING_REFERENCE_VIDEOS,
  MAX_GROK_REFERENCE_VIDEOS,
  MAX_VIDEO_REFERENCE_VIDEOS,
  GROK_REFERENCE_VIDEO_MAX_SECONDS,
  durationsUpTo,
  grokReferencesIssue,
  checkKlingReferenceImage,
  klingReferenceImagesIssue,
  klingReferenceVideosIssue,
  validateReferenceMedia,
  readMediaDuration,
  cachedImageSize,
  readImageSize,
  readImageUrlSize,
} from "../lib/video-references.js";
import { shouldSubmitComposer } from "../lib/composer-keyboard.js";
import { randomId } from "../lib/uuid.js";

/** 输入框形态：通用对话 / 创建图片 / 创建视频。 */
export type InputMode = "default" | "image" | "video";

export interface InputBoxHandle {
  getFiles: () => PickedFile[];
  getSettings: () => ImageSettings | VideoSettings | undefined;
  getMissingMentions: () => string[];
  setPrompt?: (text: string) => void;
  /** Image settings for a send that bypasses the composer (editing a generated image). */
  prepareImageSend: (original?: GenerationSettings, imageUrl?: string) => Promise<{ settings?: ImageSettings; error?: string }>;
}

interface InputBoxProps {
  toolbarStart?: React.ReactNode;
  onDraftChange?: (hasDraft: boolean) => void;
  onSend?: (
    content: string,
    files: PickedFile[],
    settings?: ImageSettings | VideoSettings,
    requestId?: string,
    modelOverride?: string,
  ) => void | Promise<void | "accepted" | "rejected" | "unknown">;
  onStop?: () => void;
  disabled?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  mode?: InputMode;
  models?: CatalogModel[];
  selectedModel?: string | null;
  onModelChange?: (id: string) => void;
  embedded?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  videoDurations?: readonly string[];
  imageCount?: boolean;
  onExitMode?: () => void;
  onOpenModelSettings?: (category: "llm" | "image" | "video") => void;
}

const MAX_FILES = 5;
const ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,.txt,.md,.csv,.json,application/pdf,.docx,.xlsx,.xls,.pptx";

/** 上传按钮悬停提示中展示的受支持文件类型。 */
const SUPPORTED_TYPES: { label: string; exts: string }[] = [
  { label: "图片", exts: "JPG / PNG / WebP / GIF" },
  { label: "文档", exts: "PDF / Word(docx)" },
  { label: "表格", exts: "Excel(xlsx/xls) / CSV" },
  { label: "演示", exts: "PPT (.pptx)" },
  { label: "文本", exts: "TXT / Markdown / JSON" },
];

export const InputBox = forwardRef<InputBoxHandle, InputBoxProps>(function InputBox({
  toolbarStart,
  onDraftChange,
  onSend,
  onStop,
  disabled: streaming = false,
  placeholder,
  autoFocus,
  mode = "default",
  models = [],
  selectedModel = null,
  onModelChange,
  embedded = false,
  value,
  onChange,
  videoDurations,
  imageCount = true,
  onExitMode,
  onOpenModelSettings,
}: InputBoxProps, ref) {
  const { t } = useI18n();
  const [submittingImage, setSubmittingImage] = useState(false);
  const [pendingImage, setPendingImage] = useState(false);
  const imageSubmission = useRef<{ id: string; prompt: string; files: PickedFile[]; settings?: ImageSettings } | null>(null);
  const submittingImageRef = useRef(false);
  const disabled = streaming || submittingImage;
  const draftLocked = disabled || pendingImage || submittingImage;
  const [internalValue, setInternalValue] = useState("");
  const promptValue = value !== undefined ? value : internalValue;
  const setPromptValue = onChange ?? setInternalValue;

  const pickerModels = useMemo(
    () => models[0]?.modelId ? models : (mode === "image" ? visibleImageModels(models) : mode === "video" ? visibleVideoModels(models) : models),
    [mode, models]
  );
  const noModels = !!onModelChange && pickerModels.length === 0;
  const [noModelNotice, setNoModelNotice] = useState(false);
  const [uploadLimitNotice, setUploadLimitNotice] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [referenceVideoFiles, setReferenceVideoFiles] = useState<File[]>([]);
  const [referenceAudioFiles, setReferenceAudioFiles] = useState<File[]>([]);
  const [firstFrameFile, setFirstFrameFile] = useState<File | null>(null);
  const [lastFrameFile, setLastFrameFile] = useState<File | null>(null);

  const mediaMode = mode === "image" || mode === "video";
  const videoMode = mode === "video";
  const imageMode = mode === "image";
  const effectiveVideoModel = pickerModels.find(m => m.id === selectedModel)?.modelId ?? selectedModel ?? models[0]?.id ?? "";
  const seedanceVideo = videoMode && isSeedanceModel(effectiveVideoModel);
  const seedance25Video = videoMode && isSeedance25Model(effectiveVideoModel);
  const klingVideo = videoMode && isKlingModel(effectiveVideoModel);
  const grokVideo = videoMode && isGrokVideoModel(effectiveVideoModel);
  const maxReferenceVideos = klingVideo
    ? MAX_KLING_REFERENCE_VIDEOS
    : grokVideo
      ? MAX_GROK_REFERENCE_VIDEOS
      : MAX_VIDEO_REFERENCE_VIDEOS;
  const lockAdaptive = seedanceVideo && referenceVideoFiles.length > 0;
  const grokReferenceVideo = grokVideo && referenceVideoFiles.length > 0;
  const pickerDurations = useMemo(
    () => grokReferenceVideo ? durationsUpTo(videoDurations ?? VIDEO_DURATIONS, GROK_REFERENCE_VIDEO_MAX_SECONDS) : videoDurations,
    [grokReferenceVideo, videoDurations]
  );
  const missingMentions = seedance25Video
    ? missingSeedanceMentions(promptValue, {
        images: files.length,
        videos: referenceVideoFiles.length,
        audios: referenceAudioFiles.length,
      })
    : [];

  const maxFiles = videoMode ? MAX_VIDEO_REFERENCE_IMAGES : MAX_FILES;
  const overflow = imageMode && files.length > maxFiles;
  const inputVersion = useRef(0);
  useEffect(() => {
    inputVersion.current++;
    return () => {
      inputVersion.current++;
    };
  }, [files]);

  const hasDraft = !!(
    promptValue.trim() ||
    files.length ||
    referenceVideoFiles.length ||
    referenceAudioFiles.length ||
    firstFrameFile ||
    lastFrameFile
  );
  const updateDraftRef = useRef(!embedded && hasDraft);
  updateDraftRef.current = !embedded && hasDraft;
  useEffect(() => {
    const beforeUpdate = (event: Event) => {
      if (updateDraftRef.current) event.preventDefault();
    };
    window.addEventListener("lot:before-update", beforeUpdate);
    return () => window.removeEventListener("lot:before-update", beforeUpdate);
  }, []);
  useEffect(() => {
    onDraftChange?.(hasDraft);
  }, [hasDraft, onDraftChange]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const compositionActiveRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const referenceVideoInputRef = useRef<HTMLInputElement>(null);
  const referenceAudioInputRef = useRef<HTMLInputElement>(null);
  const firstFrameInputRef = useRef<HTMLInputElement>(null);
  const lastFrameInputRef = useRef<HTMLInputElement>(null);

  const settingsRef = useRef<ImageSettings | VideoSettings | undefined>(
    imageMode ? { resolution: DEFAULT_IMAGE_RESOLUTION, ratio: DEFAULT_IMAGE_RATIO, n: 1, quality: DEFAULT_IMAGE_QUALITY } : undefined
  );
  const handleSettingsChange = useCallback((s: ImageSettings | VideoSettings) => {
    settingsRef.current = s;
  }, []);

  const pickerSelected = selectedModel === "" || pickerModels.some((m) => m.id === selectedModel)
    ? selectedModel
    : pickerModels[0]?.id ?? (!onModelChange ? selectedModel : null) ?? null;
  const effectiveImageModel = imageMode ? pickerModels.find(m => m.id === pickerSelected)?.modelId ?? pickerSelected : (selectedModel ?? models[0]?.id ?? null);

  useEffect(() => {
    if (!imageMode || !onModelChange) return;
    if (!pickerSelected || pickerSelected === selectedModel) return;
    onModelChange(pickerSelected);
  }, [imageMode, onModelChange, pickerSelected, selectedModel]);

  useEffect(() => {
    if (!imageMode) return;
    for (const file of files) void readImageSize(file).catch(() => undefined);
  }, [imageMode, files]);

  const currentImageSettings = useCallback((): ImageSettings | undefined => {
    const current = settingsRef.current as ImageSettings | undefined;
    if (!imageMode || !current) return current;
    if (current.ratio !== IMAGE_AUTO_RATIO) return current;
    const size = files[0] ? cachedImageSize(files[0]) : undefined;
    return { ...current, ratio: size ? nearestImageRatio(size.width, size.height) : DEFAULT_IMAGE_RATIO };
  }, [imageMode, files]);

  const urlsRef = useRef<Map<File, string>>(new Map());
  const revokeAll = useCallback(() => {
    for (const url of urlsRef.current.values()) URL.revokeObjectURL(url);
    urlsRef.current.clear();
  }, []);
  useEffect(() => revokeAll, [revokeAll]);

  const addFiles = useCallback((picked: FileList | File[] | null) => {
    if (!picked || (imageMode && imageSubmission.current)) return;
    const incoming = Array.from(picked);
    setFiles((prev) => {
      const room = Math.max(0, maxFiles - prev.length);
      if (imageMode && incoming.length > room) setUploadLimitNotice(true);
      if (videoMode && incoming.length > room) setAttachmentError(`参考图最多 ${maxFiles} 张`);
      const next = [...prev];
      for (const f of incoming) {
        if (next.length >= maxFiles) break;
        next.push(f);
      }
      return next;
    });
    for (const f of incoming) {
      if (f.type.startsWith("image/") && !urlsRef.current.has(f)) {
        urlsRef.current.set(f, URL.createObjectURL(f));
      }
    }
  }, [maxFiles, imageMode, videoMode]);

  const [attachmentError, setAttachmentError] = useState("");
  const [checkingMedia, setCheckingMedia] = useState(false);
  const checkingMediaRef = useRef(false);

  const addReferenceMedia = useCallback(async (picked: File[], kind: "video" | "audio") => {
    if (!picked.length) return;
    if (checkingMediaRef.current) {
      setAttachmentError("正在检查附件时长，请稍后重试");
      return;
    }
    checkingMediaRef.current = true;
    setCheckingMedia(true);
    setAttachmentError("");
    try {
      const next = [...(kind === "video" ? referenceVideoFiles : referenceAudioFiles), ...picked];
      await validateReferenceMedia(next, kind === "video" ? "视频" : "音频", readMediaDuration);
      const klingIssue = kind === "video" && klingVideo ? klingReferenceVideosIssue(next) : undefined;
      if (klingIssue) throw new Error(klingIssue);
      if (kind === "video" && grokVideo && next.length > MAX_GROK_REFERENCE_VIDEOS) {
        throw new Error("spacebunny 模型最多添加 1 段参考视频");
      }
      if (kind === "video") setReferenceVideoFiles(next);
      else setReferenceAudioFiles(next);
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : "无法读取附件时长");
    } finally {
      checkingMediaRef.current = false;
      setCheckingMedia(false);
    }
  }, [referenceVideoFiles, referenceAudioFiles, klingVideo, grokVideo]);

  const addVideoImages = useCallback(async (picked: File[], add: (accepted: File[]) => void) => {
    if (!klingVideo) {
      add(picked);
      return;
    }
    if (!picked.length) return;
    if (checkingMediaRef.current) {
      setAttachmentError("正在检查附件时长，请稍后重试");
      return;
    }
    checkingMediaRef.current = true;
    setCheckingMedia(true);
    setAttachmentError("");
    try {
      const issues = await Promise.all(picked.map(checkKlingReferenceImage));
      const issue = issues.find(Boolean);
      if (issue) setAttachmentError(issue);
      const accepted = picked.filter((_, index) => !issues[index]);
      if (accepted.length) add(accepted);
    } finally {
      checkingMediaRef.current = false;
      setCheckingMedia(false);
    }
  }, [klingVideo]);

  useEffect(() => {
    if (!klingVideo) return;
    const images = [...files, firstFrameFile, lastFrameFile].filter((file): file is File => !!file);
    let active = true;
    void Promise.all(images.map(checkKlingReferenceImage)).then((issues) => {
      const issue = issues.find(Boolean);
      if (active && issue) setAttachmentError(issue);
    });
    return () => {
      active = false;
    };
  }, [klingVideo, files, firstFrameFile, lastFrameFile]);

  const removeFile = useCallback((idx: number) => {
    setFiles((prev) => {
      const f = prev[idx];
      const url = f && urlsRef.current.get(f);
      if (f && url) {
        URL.revokeObjectURL(url);
        urlsRef.current.delete(f);
      }
      return prev.filter((_, i) => i !== idx);
    });
    setUploadLimitNotice(false);
  }, []);

  const setFrameFile = useCallback(
    (setter: (file: File | null) => void, previous: File | null, file: File | null) => {
      if (previous) {
        const url = urlsRef.current.get(previous);
        if (url) URL.revokeObjectURL(url);
        urlsRef.current.delete(previous);
      }
      if (file && file.type.startsWith("image/") && !urlsRef.current.has(file)) {
        urlsRef.current.set(file, URL.createObjectURL(file));
      }
      setter(file);
    },
    []
  );

  const collectPickedFiles = useCallback((): PickedFile[] => {
    if (videoMode) {
      if (checkingMediaRef.current) throw new Error("正在检查附件时长，请稍后重试");
      if (klingVideo) {
        if (lastFrameFile && !firstFrameFile) throw new Error("Kling 不支持仅尾帧生成视频，请同时上传首帧图");
        const images = [...files, firstFrameFile, lastFrameFile].filter((file): file is File => !!file);
        const klingIssue = klingReferenceImagesIssue(images) ?? klingReferenceVideosIssue(referenceVideoFiles);
        if (klingIssue) throw new Error(klingIssue);
      }
      if (grokVideo) {
        const grokIssue = grokReferencesIssue({
          images: files.length,
          videos: referenceVideoFiles.length,
          audios: referenceAudioFiles.length,
          frames: Number(!!firstFrameFile) + Number(!!lastFrameFile),
          durationSec: (settingsRef.current as VideoSettings | undefined)?.durationSec,
        });
        if (grokIssue) throw new Error(grokIssue);
      }
      return [
        ...files.map((f) => ({ file: f, slot: "video_reference_image" as const })),
        ...referenceVideoFiles.map((f) => ({ file: f, slot: "video_reference_video" as const })),
        ...referenceAudioFiles.map((f) => ({ file: f, slot: "video_reference_audio" as const })),
        ...(firstFrameFile ? [{ file: firstFrameFile, slot: "video_first_frame" as const }] : []),
        ...(lastFrameFile ? [{ file: lastFrameFile, slot: "video_last_frame" as const }] : []),
      ];
    }
    return files.map((f) => ({ file: f }));
  }, [files, referenceVideoFiles, referenceAudioFiles, firstFrameFile, lastFrameFile, videoMode, klingVideo, grokVideo]);

  useImperativeHandle(ref, () => ({
    getFiles: collectPickedFiles,
    getSettings: () => imageMode ? currentImageSettings() : mediaMode ? settingsRef.current : undefined,
    getMissingMentions: () => missingMentions,
    setPrompt: (text: string) => {
      setPromptValue(text);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(text.length, text.length);
      });
    },
    prepareImageSend: async (original, imageUrl) => {
      if (noModels) return { error: "尚未配置可用模型，请先在「模型设置」中配置" };
      const n = original?.n ?? 1;
      const quality = original?.quality ?? DEFAULT_IMAGE_QUALITY;
      if (original?.resolution && original.ratio) return { settings: { ...original, n, quality } };
      if (original?.size) {
        const error = imageSizeError(original.size, effectiveImageModel);
        return error ? { error } : { settings: { size: original.size, n, quality } };
      }
      const current = settingsRef.current as ImageSettings | undefined;
      if (current?.ratio !== IMAGE_AUTO_RATIO) return { settings: current };
      try {
        const size = imageUrl ? await readImageUrlSize(imageUrl) : undefined;
        return { settings: { ...current, ratio: size ? nearestImageRatio(size.width, size.height) : DEFAULT_IMAGE_RATIO } };
      } catch {
        return { error: "无法读取图片尺寸，请更换图片" };
      }
    },
  }), [collectPickedFiles, imageMode, mediaMode, currentImageSettings, missingMentions, noModels, effectiveImageModel, setPromptValue]);

  const handleSend = useCallback(async () => {
    if (checkingMediaRef.current || submittingImageRef.current) return;
    const trimmed = promptValue.trim();
    if (noModels) {
      setNoModelNotice(true);
      return;
    }
    let picked: PickedFile[];
    try {
      picked = collectPickedFiles();
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : "无法读取附件时长");
      return;
    }
    const hasFiles = picked.length > 0;
    if ((!trimmed && !hasFiles) || disabled || !onSend) return;
    if (imageMode) {
      submittingImageRef.current = true;
      setSubmittingImage(true);
      let result: Awaited<ReturnType<NonNullable<InputBoxProps["onSend"]>>>;
      try {
        const version = inputVersion.current;
        if (!imageSubmission.current && (settingsRef.current as ImageSettings)?.ratio === IMAGE_AUTO_RATIO && files[0]) {
          await readImageSize(files[0]);
          if (version !== inputVersion.current) return;
        }
        const attempt = imageSubmission.current ?? {
          id: randomId(),
          prompt: trimmed,
          files: picked,
          settings: currentImageSettings(),
        };
        imageSubmission.current = attempt;
        result = await onSend(attempt.prompt, attempt.files, attempt.settings, attempt.id);
      } catch (error) {
        result = "rejected";
        setAttachmentError(
          error instanceof Error && error.message === "无法读取图片尺寸，请更换图片"
            ? error.message
            : "提交失败，草稿已保留，请稍后重试"
        );
      } finally {
        submittingImageRef.current = false;
        setSubmittingImage(false);
      }
      setPendingImage(result === "unknown");
      if (result !== "unknown") imageSubmission.current = null;
      if (result !== "accepted") return;
    } else {
      const result = await onSend(trimmed, picked, mediaMode ? settingsRef.current : undefined);
      if (result === "rejected") return;
    }
    setPromptValue("");
    setAttachmentError("");
    setUploadLimitNotice(false);
    setFiles([]);
    setReferenceVideoFiles([]);
    setReferenceAudioFiles([]);
    setFirstFrameFile(null);
    setLastFrameFile(null);
    revokeAll();
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }, [promptValue, collectPickedFiles, disabled, onSend, revokeAll, mediaMode, noModels, imageMode, currentImageSettings, setPromptValue, files]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (embedded) return;
      if (shouldSubmitComposer({
        key: e.key,
        shiftKey: e.shiftKey,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.nativeEvent.keyCode,
      }, compositionActiveRef.current)) {
        e.preventDefault();
        void handleSend();
      }
    },
    [handleSend, embedded]
  );

  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 320) + "px";
    }
  }, []);

  const settingsCategory: "llm" | "image" | "video" = imageMode ? "image" : videoMode ? "video" : "llm";
  const defaultPlaceholder = imageMode
    ? t("描述您想生成的画面，支持上传参考图…")
    : videoMode
      ? t("描述镜头画面、动作与氛围，支持上传参考素材…")
      : t(placeholder ?? "输入消息，Enter 发送，Shift+Enter 换行");

  const sendControl = !embedded && (submittingImage && !streaming ? (
    <button type="button" className="btn-send btn-send--grad" disabled aria-label={t("正在提交…")}>
      <span className="btn-send-dot" aria-hidden="true" />
    </button>
  ) : disabled ? (
    <button type="button" onClick={() => onStop?.()} className="btn-stop" title={t("停止")}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <rect x="6" y="6" width="12" height="12" rx="2" />
      </svg>
    </button>
  ) : (
    <button
      type="button"
      onClick={() => void handleSend()}
      className={`btn-send ${mediaMode ? "btn-send--grad" : ""}`}
      disabled={checkingMedia || overflow || (
        !promptValue.trim() && files.length === 0 &&
        (!videoMode || (referenceVideoFiles.length === 0 && referenceAudioFiles.length === 0 && !firstFrameFile && !lastFrameFile))
      )}
      title={t(imageMode ? (pendingImage ? "核对提交" : "生成图片") : videoMode ? "生成视频" : "发送")}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="12" y1="19" x2="12" y2="5" />
        <polyline points="5 12 12 5 19 12" />
      </svg>
    </button>
  ));

  return (
    <div className={[
      "input-box",
      `input-box--mode-${mode}`,
      embedded && "input-box--embedded",
      mediaMode && disabled && "input-box--busy",
    ].filter(Boolean).join(" ")}>
      {mediaMode && (
        <div className="input-mode-bar">
          <span className="input-mode-pill">
            {imageMode ? (
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <circle cx="8.5" cy="9.5" r="1.5" />
                <path d="m21 15-4.5-4.5L6 20" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="14" height="14" rx="3" />
                <path d="m17 10 4-2.5v9L17 14" />
              </svg>
            )}
            <span>{t(imageMode ? "创建图片" : "创建视频")}</span>
            {onExitMode && (
              <button
                type="button"
                className="input-mode-exit"
                onClick={onExitMode}
                aria-label={t("退出当前模式")}
                title={t("退出当前模式")}
              >
                ×
              </button>
            )}
          </span>
        </div>
      )}

      {pendingImage && <p className="input-modal-hint" role="status">{t("图片提交结果待确认，请稍后核对")}</p>}
      {attachmentError && <p className="input-modal-hint" role="alert">{t(attachmentError)}</p>}
      {!mediaMode && files.some((f) => f.type.startsWith("image/")) && (
        <div className="input-modal-hint" role="note">
          <span>{t("图片需所选模型支持多模态（视觉）能力才能识别")}</span>
        </div>
      )}
      {noModelNotice && (
        <div className="input-modal-hint" role="alert">
          <span>{t("尚未配置可用模型，请先在「模型设置」中配置")}</span>
          {onOpenModelSettings && (
            <button type="button" className="input-model-link" onClick={() => onOpenModelSettings(settingsCategory)}>
              {t("前往模型设置")}
            </button>
          )}
        </div>
      )}
      {imageMode && (uploadLimitNotice || overflow) && (
        <div className="input-modal-hint" role="alert">
          <span>{t("参考图最多")}{maxFiles} {t("张，不能再上传")}</span>
        </div>
      )}
      {videoMode && (
        <div className="input-modal-hint">
          {t("参考图最多 9 张；首帧、尾帧各 1 张；参考视频、参考音频各最多 3 段，各自总时长不超过 15 秒")}
          {checkingMedia ? t(" · 正在检查时长…") : ""}
        </div>
      )}
      {lockAdaptive && (
        <div className="input-modal-hint" role="alert">
          <span>{t("提供参考视频后视频时长和比例不能选择，自动适配参考视频")}</span>
        </div>
      )}
      {seedance25Video && missingMentions.length > 0 && (
        <div className="input-modal-hint" role="alert">
          <span>{t("当前提示词尚未写出")}</span>
          {missingMentions.map((tag) => (
            <code key={tag} className="input-seedance-mention">{tag}</code>
          ))}
        </div>
      )}

      {(files.length > 0 || referenceVideoFiles.length > 0 || referenceAudioFiles.length > 0 || firstFrameFile || lastFrameFile) && (
        <div className="input-attachments">
          {videoMode && referenceVideoFiles.map((f, i) => (
            <div className="attachment-chip" key={`__video${i}`}>
              <span className="attachment-slot-badge badge-video-reference">
                {seedance25Video ? t("参考视频 {0}", [seedanceAssetMention("Video", i)]) : t("参考视频")}
              </span>
              <span className="attachment-name" title={f.name}>{f.name}</span>
              <button type="button" className="attachment-remove" disabled={checkingMedia} onClick={() => setReferenceVideoFiles((p) => p.filter((_, j) => j !== i))} title={t("移除")}>✕</button>
            </div>
          ))}
          {videoMode && referenceAudioFiles.map((f, i) => (
            <div className="attachment-chip" key={`__audio${i}`}>
              <span className="attachment-slot-badge badge-audio-reference">
                {seedance25Video ? t("参考音频 {0}", [seedanceAssetMention("Audio", i)]) : t("参考音频")}
              </span>
              <span className="attachment-name" title={f.name}>{f.name}</span>
              <button type="button" className="attachment-remove" disabled={checkingMedia} onClick={() => setReferenceAudioFiles((p) => p.filter((_, j) => j !== i))} title={t("移除")}>✕</button>
            </div>
          ))}
          {videoMode && firstFrameFile && (
            <div className="attachment-chip" key="__first_frame">
              <span className="attachment-slot-badge badge-frame">{t("首帧")}</span>
              {urlsRef.current.get(firstFrameFile) && <img className="attachment-thumb" src={urlsRef.current.get(firstFrameFile)} alt={firstFrameFile.name} />}
              <span className="attachment-name" title={firstFrameFile.name}>{firstFrameFile.name}</span>
              <button type="button" className="attachment-remove" onClick={() => setFrameFile(setFirstFrameFile, firstFrameFile, null)} title={t("移除")}>✕</button>
            </div>
          )}
          {videoMode && lastFrameFile && (
            <div className="attachment-chip" key="__last_frame">
              <span className="attachment-slot-badge badge-frame">{t("尾帧")}</span>
              {urlsRef.current.get(lastFrameFile) && <img className="attachment-thumb" src={urlsRef.current.get(lastFrameFile)} alt={lastFrameFile.name} />}
              <span className="attachment-name" title={lastFrameFile.name}>{lastFrameFile.name}</span>
              <button type="button" className="attachment-remove" onClick={() => setFrameFile(setLastFrameFile, lastFrameFile, null)} title={t("移除")}>✕</button>
            </div>
          )}
          {files.map((f, i) => (
            <div className="attachment-chip" key={i} title={f.name}>
              {mediaMode && (
                <span className="attachment-slot-badge badge-image-reference">
                  {seedance25Video
                    ? t("参考图 {0}", [seedanceAssetMention("Image", i)])
                    : imageMode && files.length > 1
                      ? t("参考图{0}", [i + 1])
                      : t("参考图")}
                </span>
              )}
              {f.type.startsWith("image/") && urlsRef.current.get(f) ? (
                <img className="attachment-thumb" src={urlsRef.current.get(f)} alt={f.name} />
              ) : (
                <span className="attachment-doc-icon" aria-hidden>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6" />
                  </svg>
                </span>
              )}
              <span className="attachment-name" title={f.name}>{f.name}</span>
              <button
                className="attachment-remove"
                disabled={imageMode && draftLocked}
                onClick={() => removeFile(i)}
                title={t("移除")}
                type="button"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        value={promptValue}
        onChange={(e) => {
          setPromptValue(e.target.value);
          if (noModelNotice) setNoModelNotice(false);
        }}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => { compositionActiveRef.current = true; }}
        onCompositionEnd={() => { compositionActiveRef.current = false; }}
        onInput={handleInput}
        placeholder={disabled && !embedded ? t(imageMode ? "正在生成画面…" : "Agent 正在思考…") : defaultPlaceholder}
        disabled={draftLocked}
        rows={1}
        autoFocus={autoFocus}
      />

      <div className={`input-toolbar ${videoMode ? "input-toolbar--video" : ""}`}>
        <input
          ref={fileInputRef}
          type="file"
          multiple={maxFiles > 1}
          accept={mediaMode ? "image/*" : ACCEPT}
          style={{ display: "none" }}
          onChange={(e) => {
            void addVideoImages(Array.from(e.target.files ?? []), addFiles);
            e.target.value = "";
          }}
        />
        <input
          ref={referenceVideoInputRef}
          type="file"
          accept="video/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            void addReferenceMedia(picked, "video");
            e.target.value = "";
          }}
        />
        <input
          ref={referenceAudioInputRef}
          type="file"
          accept="audio/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            void addReferenceMedia(picked, "audio");
            e.target.value = "";
          }}
        />
        <input
          ref={firstFrameInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            if (f) void addVideoImages([f], ([file]) => setFrameFile(setFirstFrameFile, firstFrameFile, file));
            e.target.value = "";
          }}
        />
        <input
          ref={lastFrameInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            if (f) void addVideoImages([f], ([file]) => setFrameFile(setLastFrameFile, lastFrameFile, file));
            e.target.value = "";
          }}
        />

        <div className="input-toolbar-left">
          {!mediaMode && toolbarStart}
          {!mediaMode && (
            <div className="upload-wrap">
              <button
                type="button"
                className="btn-upload"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || files.length >= MAX_FILES}
                aria-label={t("上传文件")}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <div className="upload-tooltip" role="tooltip">
                <div className="upload-tooltip-title">{t("支持上传的文件")}</div>
                <ul className="upload-tooltip-list">
                  {SUPPORTED_TYPES.map((fileType) => (
                    <li key={fileType.label}>
                      <span className="upload-tooltip-tag">{t(fileType.label)}</span>
                      <span className="upload-tooltip-exts">{fileType.exts}</span>
                    </li>
                  ))}
                </ul>
                <div className="upload-tooltip-hint">{t("最多")}{MAX_FILES} {t("个文件")}</div>
              </div>
            </div>
          )}

          {imageMode && (
            <button
              type="button"
              className="btn-reference"
              onClick={() => {
                if (files.length >= maxFiles) {
                  setUploadLimitNotice(true);
                  return;
                }
                fileInputRef.current?.click();
              }}
              disabled={draftLocked}
              title={t("最多5张")}
              aria-label={t("参考图")}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="14" height="14" rx="2.5" />
                <circle cx="8" cy="8" r="1.4" />
                <path d="m17 13-4-4-7 7" />
                <path d="M18.5 16.5v5M16 19h5" />
              </svg>
              <span className="btn-reference-label">{t("参考图")}</span>
            </button>
          )}

          {videoMode && (
            <>
              <button
                type="button"
                className="btn-reference"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || files.length >= MAX_VIDEO_REFERENCE_IMAGES}
                title={klingVideo
                  ? t("最多9张，JPG/PNG，50MB 以内，宽高不小于 300px，宽高比 1:2.5–2.5:1")
                  : grokVideo
                    ? t("最多9张；使用参考图时最高 720p")
                    : seedance25Video
                      ? t("最多9张；提示词须按上传顺序写出 @Image1、@Image2…")
                      : t("最多9张")}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2.5" />
                  <circle cx="8.5" cy="9.5" r="1.5" />
                  <path d="m21 15-4.5-4.5L6 20" />
                </svg>
                <span>{t("参考图")}</span>
              </button>
              <button
                type="button"
                className="btn-reference"
                onClick={() => referenceVideoInputRef.current?.click()}
                disabled={disabled || checkingMedia || referenceVideoFiles.length >= maxReferenceVideos}
                title={klingVideo
                  ? t("最多1段，MP4/MOV，200MB 以内，3–15.5 秒，宽高 700–4553px，宽高比 0.4–2")
                  : grokVideo
                    ? t("最多1段；使用参考视频时不使用参考图、首尾帧和参考音频，最高 720p，单次最长 8 秒")
                    : seedance25Video
                      ? t("最多3段，总时长不超过15秒；提示词须按上传顺序写出 @Video1、@Video2…")
                      : t("最多3段，总时长不超过15秒")}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="14" height="14" rx="2.5" />
                  <path d="m17 10 4-2.5v9L17 14" />
                </svg>
                <span>{t("参考视频")}</span>
              </button>
              <button
                type="button"
                className="btn-reference"
                onClick={() => referenceAudioInputRef.current?.click()}
                disabled={disabled || checkingMedia || referenceAudioFiles.length >= MAX_VIDEO_REFERENCE_AUDIOS}
                title={seedance25Video
                  ? t("最多3段，总时长不超过15秒；提示词须按上传顺序写出 @Audio1、@Audio2…")
                  : t("最多3段，总时长不超过15秒")}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 4v16M8 8v8M4 11v2M16 7v10M20 10v4" />
                </svg>
                <span>{t("参考音频")}</span>
              </button>
              <button
                type="button"
                className="btn-reference"
                onClick={() => firstFrameInputRef.current?.click()}
                disabled={disabled}
                title={klingVideo
                  ? t("JPG/PNG，50MB 以内，宽高不小于 300px，宽高比 1:2.5–2.5:1")
                  : seedance25Video
                    ? t("首帧图比例需与生成视频比例一致")
                    : undefined}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2.5" />
                  <path d="M8 9v6M11 12l5-3v6l-5-3Z" />
                </svg>
                <span>{t("首帧图")}</span>
              </button>
              <button
                type="button"
                className="btn-reference"
                onClick={() => lastFrameInputRef.current?.click()}
                disabled={disabled}
                title={klingVideo
                  ? t("需同时上传首帧图；JPG/PNG，50MB 以内，宽高不小于 300px，宽高比 1:2.5–2.5:1")
                  : seedance25Video
                    ? t("尾帧图比例需与生成视频比例一致")
                    : undefined}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2.5" />
                  <path d="M16 9v6M13 12l-5-3v6l5-3Z" />
                </svg>
                <span>{t("尾帧图")}</span>
              </button>
            </>
          )}
        </div>

        <div className="input-toolbar-right">
          {noModels && onOpenModelSettings ? (
            <button
              type="button"
              className="model-setup-trigger"
              onClick={() => onOpenModelSettings(settingsCategory)}
              disabled={disabled}
            >
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="m10 2 8 4.5v7L10 18l-8-4.5v-7zM2 6.5l8 4.4 8-4.4M10 11v7" strokeLinejoin="round" />
              </svg>
              {t("配置模型")}
            </button>
          ) : onModelChange && !imageMode && (
            <ModelPicker models={pickerModels} value={pickerSelected} onChange={onModelChange} disabled={disabled} />
          )}
          {imageMode && (
            <ImageSettingsPicker
              disabled={draftLocked}
              models={pickerModels}
              selectedModel={pickerSelected}
              onModelChange={onModelChange}
              allowCount={imageCount}
              showSummary
              onChange={handleSettingsChange}
            />
          )}
          {videoMode && (
            <VideoSettingsPicker
              disabled={disabled}
              lockAdaptive={lockAdaptive}
              hasReferenceAudio={referenceAudioFiles.length > 0}
              hasReferenceMedia={files.length > 0 || referenceVideoFiles.length > 0}
              selectedModel={effectiveVideoModel}
              durations={pickerDurations}
              onChange={handleSettingsChange}
            />
          )}
          {sendControl}
        </div>
      </div>
    </div>
  );
});
