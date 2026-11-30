import { z } from "zod";
import { marketingReferenceImageIssue } from "../marketing-video/models.js";
import type { MarketingVideoProfile } from "../marketing-video/models.js";

const uuidLower = z.string().uuid().transform(value => value.toLowerCase());

export const comicClipPreTtsLineSchema = z.object({
  lineId: uuidLower,
  speaker: z.string().trim().min(1).max(120).nullable(),
  text: z.string().trim().min(1).max(1000),
  mediaId: uuidLower,
  durationMs: z.number().int().min(1).max(60_000),
  startMs: z.number().int().min(0).max(60_000),
  released: z.boolean().optional(),
}).strict();
export type ComicClipPreTtsLine = z.infer<typeof comicClipPreTtsLineSchema>;

export const comicClipPreTtsSchema = z.object({
  schemaVersion: z.literal(1),
  dialogueFingerprint: z.string().min(1).max(128),
  masterMediaId: uuidLower,
  masterDurationMs: z.number().int().min(1).max(60_000),
  speechDurationMs: z.number().int().min(1).max(60_000),
  leadMs: z.number().int().min(0).max(5_000),
  tailMs: z.number().int().min(0).max(5_000),
  recommendedDurationMs: z.number().int().min(4_000).max(60_000),
  exceedsMaxSeconds: z.boolean(),
  lines: z.array(comicClipPreTtsLineSchema).min(1).max(30),
  updatedAt: z.string().datetime(),
}).strict();
export type ComicClipPreTts = z.infer<typeof comicClipPreTtsSchema>;

const imageTiers = [
  { label: "默认", ids: ["gpt-image-2.5-flare"] },
  { label: "旗舰", ids: ["gpt-image-2.5-sunburst"] },
  { label: "无限制出图", ids: ["linqu-image", "lingqu-image"] },
] as const;

export function comicImageTier(id: string | null | undefined) {
  return imageTiers.find(tier => tier.ids.some(model => model === id));
}

export function comicImageOptions<T extends { id: string }>(models: readonly T[]) {
  return imageTiers.flatMap(tier => {
    const model = tier.ids.map(id => models.find(item => item.id === id)).find(Boolean);
    return model ? [{ ...model, label: tier.label }] : [];
  });
}

export function selectComicImageModel(models: readonly { id: string }[], preferred?: string | null) {
  const options = comicImageOptions(models);
  const tier = comicImageTier(preferred);
  return (options.find(model => model.label === tier?.label) ?? options[0])?.id ?? null;
}

type ReferenceImage = MarketingVideoProfile["referenceImage"] & { maxEdge?: number };
export const comicVideoResolutions = ["480p", "720p", "768P", "1080p", "2K", "4k"] as const;
export type ComicVideoResolution = typeof comicVideoResolutions[number];
export const comicVideoAudioModes = ["audio_driven", "silent_tts", "native_audio", "reference_audio"] as const;
export type ComicVideoAudioMode = typeof comicVideoAudioModes[number];
export type ComicVideoOperation = "reference" | "edit" | "extend";
export type ComicVideoProfile = {
  referenceImages: { total: number };
  referenceImage: ReferenceImage;
  imagePromptTag: MarketingVideoProfile["imagePromptTag"];
  shotMaxSeconds: number;
  promptMaxChars?: number;
  resolution: ComicVideoResolution;
  resolutions: readonly ComicVideoResolution[];
  adaptiveFrame?: boolean;
  referenceMedia: {
    count: number; totalFiles: number; audioOnly: boolean; videoBytes: number;
    minEdge: number; maxEdge: number; minFps: number; minPixels?: number; maxPixels?: number;
    movPcm: boolean;
  };
  operations: readonly ComicVideoOperation[];
  promptRecommendation?: { chineseChars: number; englishWords: number };
  promptLimitUnverified?: boolean;
};

const seedanceImage: ReferenceImage = {
  formats: ["image/jpeg", "image/png", "image/webp"], maxBytes: 30_000_000 - 1, minEdge: 300, maxEdge: 6000, minAspect: 0.4, maxAspect: 2.5,
};
const seedance = {
  referenceImage: seedanceImage, imagePromptTag: { prefix: "@Image", suffix: "", firstNumber: 1 }, resolution: "720p",
  resolutions: ["480p", "720p", "1080p", "4k"],
  promptRecommendation: { chineseChars: 500, englishWords: 1000 }, promptLimitUnverified: true,
} as const;
const seedanceMedia = { videoBytes: 200_000_000, minEdge: 300, maxEdge: 6000, minFps: 24, minPixels: 407696, maxPixels: 8847360, movPcm: true };
const videoModels = [
  {
    ids: ["doubao-seedance-2-5", "doubao-seedance-2.5", "doubao-seedance-2-5-260628"], label: "Seedance 2.5",
    profile: {
      ...seedance, adaptiveFrame: true, shotMaxSeconds: 30, referenceImages: { total: 30 }, operations: ["reference", "edit", "extend"],
      referenceMedia: { ...seedanceMedia, count: 10, totalFiles: 50, audioOnly: true },
    },
  },
  {
    ids: ["doubao-seedance-2-0", "doubao-seedance-2.0", "doubao-seedance-2-0-260128"], label: "Seedance 2.0",
    profile: {
      ...seedance, shotMaxSeconds: 15, referenceImages: { total: 9 }, operations: ["reference", "extend"],
      referenceMedia: { ...seedanceMedia, maxPixels: 8295044, count: 3, totalFiles: 15, audioOnly: false },
    },
  },
  {
    ids: ["minimax-video-h3", "MiniMax-H3", "MiniMax/MiniMax-H3"], label: "MiniMax H3",
    profile: {
      shotMaxSeconds: 15, adaptiveFrame: true, referenceImages: { total: 9 }, resolution: "768P", resolutions: ["768P", "2K"], operations: ["reference"],
      referenceMedia: { count: 3, totalFiles: 12, audioOnly: false, videoBytes: 50_000_000, minEdge: 256, maxEdge: 5760, minFps: 23.976, movPcm: false },
      imagePromptTag: { prefix: "", suffix: "", firstNumber: 1 },
      referenceImage: { ...seedanceImage, maxBytes: 30_000_000, minEdge: 256, maxEdge: 5760 },
    },
  },
] as const satisfies readonly { ids: readonly string[]; label: string; profile: ComicVideoProfile }[];

export function comicVideoModel(id: string | null | undefined) {
  return videoModels.find(model => model.ids.some(alias => alias.toLowerCase() === id?.toLowerCase()));
}

export function comicVideoOptions<T extends { id: string }>(models: readonly T[], preferred?: string | null) {
  return videoModels.flatMap(definition => {
    const matches = models.filter(model => comicVideoModel(model.id) === definition);
    const model = matches.find(item => item.id === preferred) ?? matches[0];
    return model ? [{ ...model, label: definition.label }] : [];
  });
}

/** Video model of a new episode: the preferred one if the account can use it, else Seedance 2.0, else the first listed. */
export function selectComicVideoModel(models: readonly { id: string }[], preferred?: string | null) {
  const options = comicVideoOptions(models, preferred);
  return (options.find(model => model.id === preferred) ?? options.find(model => model.label === "Seedance 2.0") ?? options[0])?.id ?? null;
}

export function comicVideoProfile(modelId: string | null): ComicVideoProfile | undefined {
  const profile = comicVideoModel(modelId)?.profile;
  if (!profile) return undefined;
  if (modelId?.toLowerCase() === "minimax/minimax-h3") return { ...profile, promptMaxChars: 7000 };
  return comicVideoModel(modelId)?.label === "MiniMax H3" ? { ...profile, promptLimitUnverified: true } : profile;
}

export function comicVideoDurationSupported(durationMs: number, profile: Pick<ComicVideoProfile, "shotMaxSeconds">) {
  return durationMs % 1000 === 0 && durationMs >= 4000 && durationMs <= profile.shotMaxSeconds * 1000;
}

export function comicReferenceImageInvalid(profile: ComicVideoProfile, image: { mime: string; size: number; width: number; height: number }) {
  const max = profile.referenceImage.maxEdge;
  return Boolean((max && Math.max(image.width, image.height) > max) || marketingReferenceImageIssue(profile, image));
}

export function resolveComicVideoAudioMode(
  audioMode: ComicVideoAudioMode | undefined,
  hasReferenceAudio: boolean,
): ComicVideoAudioMode {
  return audioMode ?? (hasReferenceAudio ? "reference_audio" : "silent_tts");
}

/** Defaults for editable clip drafts. Frozen generation requests keep their original fallback. */
export function resolveComicClipAudioMode(
  inputs?: { audioMode?: ComicVideoAudioMode; references: readonly { kind: string }[] },
  resolvedReferences: readonly { kind: string }[] = [],
): ComicVideoAudioMode {
  const hasReferenceAudio = inputs?.references.some(ref => ref.kind === "audio") || resolvedReferences.some(ref => ref.kind === "audio");
  return inputs?.audioMode ?? (hasReferenceAudio ? "reference_audio" : "audio_driven");
}

/** Cross-model safe common denominator across Seedance 2.5, Seedance 2.0, and MiniMax H3. */
export const COMIC_VIDEO_SAFE_COMMON_LIMITS = {
  minSeconds: 4,
  maxSeconds: 15,
  maxImages: 9,
  maxTotalFiles: 12,
  maxAudioCount: 3,
  maxVideoCount: 3,
  maxAudioTotalSeconds: 15,
  maxVideoTotalSeconds: 15,
  audioOnlyAllowed: false,
} as const;

const resolutionRank: Record<ComicVideoResolution, number> = {
  "480p": 480,
  "720p": 720,
  "768P": 768,
  "1080p": 1080,
  "2K": 1440,
  "4k": 2160,
};

/** Maps a resolution to the nearest option supported by the target video model. */
export function mapComicVideoResolution(
  resolution: ComicVideoResolution | undefined,
  targetProfile: Pick<ComicVideoProfile, "resolutions" | "resolution">,
): ComicVideoResolution | undefined {
  if (!resolution) return undefined;
  if (targetProfile.resolutions.includes(resolution)) return resolution;
  const preferred: Partial<Record<ComicVideoResolution, readonly ComicVideoResolution[]>> = {
    "480p": ["768P", "720p"],
    "720p": ["768P", "1080p", "480p"],
    "768P": ["720p", "1080p"],
    "1080p": ["2K", "768P", "720p"],
    "2K": ["1080p", "4k", "720p"],
    "4k": ["2K", "1080p"],
  };
  for (const candidate of preferred[resolution] ?? []) {
    if (targetProfile.resolutions.includes(candidate)) return candidate;
  }
  const sourceRank = resolutionRank[resolution];
  return [...targetProfile.resolutions].sort(
    (a, b) => Math.abs(resolutionRank[a] - sourceRank) - Math.abs(resolutionRank[b] - sourceRank),
  )[0] ?? targetProfile.resolution;
}

export const COMIC_PRE_TTS_MIN_LEAD_MS = 300;
export const COMIC_PRE_TTS_DEFAULT_LEAD_MS = 350;
export const COMIC_PRE_TTS_DEFAULT_TAIL_MS = 350;
export const COMIC_PRE_TTS_MAX_PAD_MS = 500;
export const COMIC_PRE_TTS_GAP_MS = 250;
export const COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS = 500;
export const COMIC_PRE_TTS_MODEL_MIN_AUDIO_MS = 2050;
export const COMIC_PRE_TTS_MODEL_DURATION_SAFETY_MS = 40;
export const COMIC_PRE_TTS_MIN_SHOT_SECONDS = 4;

export type ComicPreTtsTiming = {
  speechDurationMs: number;
  leadMs: number;
  tailMs: number;
  paddedDurationMs: number;
  recommendedDurationMs: number;
  audioDurationMs: number;
  exceedsMaxSeconds: boolean;
};

export function computeComicPreTtsTiming(params: {
  speechDurationMs: number;
  leadMs?: number;
  tailMs?: number;
  maxShotSeconds?: number;
}): ComicPreTtsTiming {
  const speechDurationMs = Math.max(0, Math.round(params.speechDurationMs));
  const leadMs = Math.max(0, Math.round(params.leadMs ?? COMIC_PRE_TTS_DEFAULT_LEAD_MS));
  const tailMs = Math.max(0, Math.round(params.tailMs ?? COMIC_PRE_TTS_DEFAULT_TAIL_MS));
  const maxShotSeconds = Math.max(
    COMIC_PRE_TTS_MIN_SHOT_SECONDS,
    Math.round(params.maxShotSeconds ?? COMIC_VIDEO_SAFE_COMMON_LIMITS.maxSeconds),
  );
  const minMarginMs = Math.max(COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS, leadMs + tailMs);
  const paddedDurationMs = speechDurationMs > 0 ? speechDurationMs + minMarginMs : 0;
  const rawSeconds = speechDurationMs > 0
    ? Math.max(COMIC_PRE_TTS_MIN_SHOT_SECONDS, Math.ceil(paddedDurationMs / 1000))
    : COMIC_PRE_TTS_MIN_SHOT_SECONDS;
  const maxMs = maxShotSeconds * 1000;
  const exceedsMaxSeconds = speechDurationMs > 0
    && (rawSeconds > maxShotSeconds || speechDurationMs + COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS > maxMs);
  const clampedSeconds = Math.min(rawSeconds, maxShotSeconds);
  const recommendedDurationMs = clampedSeconds * 1000;
  const rawAudioMs = Math.max(COMIC_PRE_TTS_MODEL_MIN_AUDIO_MS, speechDurationMs + leadMs + tailMs);
  const audioCapMs = Math.max(
    COMIC_PRE_TTS_MODEL_MIN_AUDIO_MS,
    recommendedDurationMs - COMIC_PRE_TTS_MODEL_DURATION_SAFETY_MS,
  );
  const audioDurationMs = speechDurationMs > 0 ? Math.min(rawAudioMs, audioCapMs) : 0;
  return {
    speechDurationMs,
    leadMs,
    tailMs,
    paddedDurationMs,
    recommendedDurationMs,
    audioDurationMs,
    exceedsMaxSeconds,
  };
}

export type ComicPreTtsDialogueLineInput = {
  id: string;
  speaker: string | null;
  text: string;
  emotionKey: string | null;
  speed: number;
};

function fnv1aHex(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Browser-safe fingerprint for clip dialogue lines so stale pre-TTS audio is detected without Node crypto. */
export function comicClipDialogueFingerprint(lines: readonly ComicPreTtsDialogueLineInput[]): string {
  const spoken = lines
    .map(entry => ({
      id: entry.id,
      speaker: entry.speaker ?? null,
      text: entry.text.trim(),
      emotionKey: entry.emotionKey ?? null,
      speed: entry.speed,
    }))
    .filter(entry => entry.text.length > 0);
  if (!spoken.length) return "";
  const serialized = JSON.stringify(spoken);
  return `${fnv1aHex(serialized, 0x811c9dc5)}${fnv1aHex(serialized, 0x9e3779b1)}`;
}

export function isComicPreTtsFresh(
  lines: readonly ComicPreTtsDialogueLineInput[],
  preTts: { dialogueFingerprint: string; speechDurationMs: number } | null | undefined,
): boolean {
  if (!preTts || preTts.speechDurationMs <= 0) return false;
  const current = comicClipDialogueFingerprint(lines);
  return Boolean(current && preTts.dialogueFingerprint === current);
}

export function comicPreTtsFitsDuration(
  durationMs: number,
  preTts: { speechDurationMs: number } | null | undefined,
): boolean {
  if (!preTts || preTts.speechDurationMs <= 0) return true;
  return durationMs >= preTts.speechDurationMs + COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS;
}
