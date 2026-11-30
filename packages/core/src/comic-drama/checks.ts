import { comicCastDefaultAppearance, type ComicClipCasting, type ComicSeriesCast } from "./cast.js";
import {
  COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS, comicPreTtsFitsDuration, comicVideoDurationSupported, comicVideoModel,
  comicVideoProfile, isComicPreTtsFresh, mapComicVideoResolution, resolveComicVideoAudioMode,
  type ComicVideoAudioMode, type ComicVideoOperation, type ComicVideoResolution,
} from "./models.js";
import type { ComicGenerationMode } from "./generation.js";
import type { ComicDramaClip, ComicDramaClipDraft, ComicDramaDetail, ComicDramaSeries } from "./index.js";

/** Matches MAX_IMAGE_EDIT_REFERENCES (5) without importing Node-only provider modules into browser bundles. */
export const COMIC_KEYFRAME_MAX_REFERENCES = 5;

export type ComicClipCheckIssue =
  | {
    code: "SPEAKER_NOT_IN_CAST";
    clipId: string;
    clipOrdinal: number;
    speaker: string;
    suggestedCharacterId?: string;
  }
  | {
    code: "REFERENCE_LIMIT_EXCEEDED";
    clipId: string;
    clipOrdinal: number;
    count: number;
    limit: number;
    modelId: string | null;
  }
  | {
    code: "DIALOGUE_TOO_LONG";
    clipId: string;
    clipOrdinal: number;
    estimatedMs: number;
    durationMs: number;
  }
  | {
    code: "CAST_UPDATED_IN_LIBRARY";
    clipId: string;
    clipOrdinal: number;
    characterId: string;
    characterName: string;
    reason: "library_updated" | "generated_outdated";
  }
  | {
    code: "INVALID_MATERIAL_REFERENCE";
    clipId: string;
    clipOrdinal: number;
    role: "scene" | "prop" | "sfx" | "image" | "audio" | "video" | "last_frame";
    materialId: string;
    mediaId: string;
    name?: string;
    reason: "MISSING" | "ARCHIVED" | "WRONG_KIND" | "OUTDATED_VERSION";
  }
  | {
    code: "DURATION_OUT_OF_RANGE";
    clipId: string;
    clipOrdinal: number;
    durationMs: number;
    minSeconds: number;
    maxSeconds: number;
    modelId: string | null;
  }
  | {
    code: "RESOLUTION_UNSUPPORTED";
    clipId: string;
    clipOrdinal: number;
    resolution: ComicVideoResolution;
    allowed: ComicVideoResolution[];
    suggestedResolution?: ComicVideoResolution;
    modelId: string | null;
  }
  | {
    code: "MEDIA_REFERENCE_LIMIT_EXCEEDED";
    clipId: string;
    clipOrdinal: number;
    field: "audio" | "videos" | "files";
    count: number;
    limit: number;
    modelId: string | null;
  }
  | {
    code: "VIDEO_MODE_UNSUPPORTED";
    clipId: string;
    clipOrdinal: number;
    operation: Extract<ComicVideoOperation, "edit" | "extend">;
    allowed: ComicVideoOperation[];
    modelId: string | null;
  }
  | {
    code: "AUDIO_ONLY_UNSUPPORTED";
    clipId: string;
    clipOrdinal: number;
    audioCount: number;
    modelId: string | null;
  }
  | {
    code: "AUDIO_REFERENCE_REQUIRED";
    clipId: string;
    clipOrdinal: number;
    modelId: string | null;
  }
  | {
    code: "AUDIO_MODE_CONFLICT";
    clipId: string;
    clipOrdinal: number;
    audioMode: Exclude<ComicVideoAudioMode, "reference_audio">;
    audioCount: number;
    modelId: string | null;
  }
  | {
    code: "PRE_TTS_NO_LINES";
    clipId: string;
    clipOrdinal: number;
    modelId: string | null;
  }
  | {
    code: "PRE_TTS_REQUIRED";
    clipId: string;
    clipOrdinal: number;
    modelId: string | null;
  }
  | {
    code: "PRE_TTS_STALE";
    clipId: string;
    clipOrdinal: number;
    speechDurationMs: number;
    recommendedDurationMs: number;
    modelId: string | null;
  }
  | {
    code: "DURATION_SHORTER_THAN_TTS";
    clipId: string;
    clipOrdinal: number;
    durationMs: number;
    speechDurationMs: number;
    minDurationMs: number;
    recommendedDurationMs: number;
    exceedsMaxSeconds: boolean;
    modelId: string | null;
  };

/** Loose normalization for character name / alias matching across CJK & Latin punctuation. */
export function normalizeComicName(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s·•・,，。、!！?？:：;；"'“”‘’()（）\[\]【】《》\-—_]/g, "");
}

/** Match a speaker or proposed character name against a list of candidates with exact + loose alias matching. */
export function matchComicCharacters<T extends { id: string; name: string; aliases?: readonly string[] }>(
  query: string,
  candidates: readonly T[],
): T[] {
  const exact = query.normalize("NFKC").trim().toLowerCase();
  const loose = normalizeComicName(query);
  if (!loose) return [];
  const strictMatches: T[] = [];
  const looseMatches: T[] = [];
  const partialMatches: T[] = [];
  for (const item of candidates) {
    const names = [item.name, ...(item.aliases ?? [])];
    if (names.some(n => n.normalize("NFKC").trim().toLowerCase() === exact)) {
      strictMatches.push(item);
      continue;
    }
    const normalized = names.map(normalizeComicName).filter(Boolean);
    if (normalized.some(n => n === loose)) {
      looseMatches.push(item);
      continue;
    }
    if (loose.length >= 2 && normalized.some(n => n.length >= 2 && (n.includes(loose) || loose.includes(n)))) {
      partialMatches.push(item);
    }
  }
  if (strictMatches.length) return strictMatches;
  if (looseMatches.length) return looseMatches;
  return partialMatches;
}

/** Resolve references without changing the saved cast or overriding a manually selected appearance. */
export function resolveComicReferenceCast(draft: ComicDramaClipDraft, cast: readonly ComicSeriesCast[]): ComicClipCasting {
  if (draft.cast) {
    return draft.cast.map(actor => {
      if (actor.slotKey || actor.descriptionOnly) return actor;
      const appearance = cast.find(member => member.snapshot.characterId === actor.characterId)?.availableAppearance;
      return appearance ? { ...actor, slotKey: appearance.key } : actor;
    });
  }

  // Include names of all selected characters when detecting ambiguity, even if their outfit has no picture yet.
  const owners = new Map<string, string | null>();
  for (const { snapshot } of cast) {
    for (const name of [snapshot.name, ...snapshot.aliases]) {
      const key = normalizeComicName(name);
      if (key && owners.get(key) !== snapshot.characterId) owners.set(key, owners.has(key) ? null : snapshot.characterId);
    }
  }
  const speakers = new Set(draft.lines.filter(line => line.text.trim() && line.speaker).map(line => normalizeComicName(line.speaker!)));
  const body = [draft.scene, ...draft.shots.map(shot => shot.description)].join("\n").normalize("NFKC").toLowerCase();
  return cast.flatMap(member => {
    const { snapshot, archived } = member;
    const appearance = archived ? undefined : comicCastDefaultAppearance(snapshot) ?? member.availableAppearance;
    if (!appearance) return [];
    const matched = [snapshot.name, ...snapshot.aliases].some(name => {
      const key = normalizeComicName(name);
      if (owners.get(key) !== snapshot.characterId) return false;
      if (speakers.has(key)) return true;
      const text = name.normalize("NFKC").trim().toLowerCase();
      if (text.length < 2) return false;
      if (/\p{Script=Han}/u.test(text)) return body.includes(text);
      const literal = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, "u").test(body);
    });
    return matched ? [{ characterId: snapshot.characterId, slotKey: appearance.key, expressionKey: null }] : [];
  }).slice(0, 32);
}

/** Estimate spoken duration in ms for a clip's dialogue lines (supports CJK + Latin languages and speed). */
export function estimateComicDialogueMs(lines: readonly ComicDramaClip["draft"]["lines"][number][]): number {
  let totalMs = 0;
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    const speed = line.speed > 0 ? line.speed : 1;
    const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
    const nonCjk = text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, " ").trim();
    const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
    const sec = cjk / 4.2 + latinWords / 2.6;
    const lineMs = Math.max(400, Math.round((sec * 1000) / speed));
    totalMs += lineMs + 200;
  }
  return totalMs > 0 ? totalMs - 200 : 0;
}

export function countComicClipFoldedReferences(draft: ComicDramaClipDraft, opts?: { hasStyleRef?: boolean; cast?: readonly ComicSeriesCast[] }): number {
  const adaptation = draft.videoInputs?.modelAdaptation;
  if (!adaptation) return 0;
  let folded = 0;
  const foldedCast = new Set((adaptation.foldedCastRefs ?? []).map(entry => `${entry.characterId}:${entry.kind}`));
  for (const actor of opts?.cast ? resolveComicReferenceCast(draft, opts.cast) : draft.cast ?? []) {
    if (actor.slotKey && foldedCast.has(`${actor.characterId}:slot`)) folded += 1;
    if (actor.expressionKey && foldedCast.has(`${actor.characterId}:expression`)) folded += 1;
  }
  if (draft.sceneRef && adaptation.foldedSceneRef) folded += 1;
  if (opts?.hasStyleRef && adaptation.foldedStyleRef) folded += 1;
  const foldedProps = new Set(adaptation.foldedPropMediaIds ?? []);
  for (const ref of draft.propRefs ?? []) {
    if (foldedProps.has(ref.mediaId)) folded += 1;
  }
  const foldedExtra = new Set(adaptation.foldedExtraImageMediaIds ?? []);
  for (const ref of draft.videoInputs?.references ?? []) {
    if (ref.kind === "image" && foldedExtra.has(ref.mediaId)) folded += 1;
  }
  return folded;
}

/** Count active image references that a clip will send to generation (respecting non-destructive model folding). */
export function countComicClipReferences(
  clip: ComicDramaClip,
  opts?: { hasStyleRef?: boolean; includeKeyframe?: boolean; ignoreModelFolding?: boolean; cast?: readonly ComicSeriesCast[] },
): number {
  const adaptation = opts?.ignoreModelFolding ? undefined : clip.draft.videoInputs?.modelAdaptation;
  const foldedCast = new Set((adaptation?.foldedCastRefs ?? []).map(entry => `${entry.characterId}:${entry.kind}`));
  const foldedProps = new Set(adaptation?.foldedPropMediaIds ?? []);
  const foldedExtra = new Set(adaptation?.foldedExtraImageMediaIds ?? []);
  let count = 0;
  for (const actor of opts?.cast ? resolveComicReferenceCast(clip.draft, opts.cast) : clip.draft.cast ?? []) {
    if (actor.slotKey && !foldedCast.has(`${actor.characterId}:slot`)) count += 1;
    if (actor.expressionKey && !foldedCast.has(`${actor.characterId}:expression`)) count += 1;
  }
  if (clip.draft.sceneRef && !adaptation?.foldedSceneRef) count += 1;
  for (const ref of clip.draft.propRefs ?? []) {
    if (!foldedProps.has(ref.mediaId)) count += 1;
  }
  for (const ref of clip.draft.videoInputs?.references ?? []) {
    if (ref.kind === "image" && !foldedExtra.has(ref.mediaId)) count += 1;
  }
  if (opts?.hasStyleRef && !adaptation?.foldedStyleRef) count += 1;
  if (opts?.includeKeyframe && clip.progress?.keyframeMediaId) count += 1;
  return count;
}

/** Run real-time quality and model compatibility checks on a single clip. */
export function checkComicClipIssues(
  series: Pick<ComicDramaSeries, "videoModel">,
  clip: ComicDramaClip,
  cast: readonly ComicSeriesCast[],
  opts?: { hasStyleRef?: boolean; generationMode?: ComicGenerationMode },
): ComicClipCheckIssue[] {
  const issues: ComicClipCheckIssue[] = [];
  const videoCast = series.videoModel && opts?.generationMode !== "from_keyframe" && opts?.generationMode !== "keyframe" ? cast : undefined;
  const actors = videoCast ? resolveComicReferenceCast(clip.draft, videoCast) : clip.draft.cast ?? [];
  const castInClip = new Set(actors.map(actor => actor.characterId));
  const castSearchList = cast.map(entry => ({
    id: entry.snapshot.characterId,
    name: entry.snapshot.name,
    aliases: entry.snapshot.aliases,
  }));

  // 1. Named speaker missing from clip cast
  const seenMissingSpeakers = new Set<string>();
  for (const line of clip.draft.lines) {
    const speaker = line.speaker?.trim();
    if (!speaker || !line.text.trim()) continue;
    const key = normalizeComicName(speaker);
    if (!key || seenMissingSpeakers.has(key)) continue;
    if (["旁白", "narrator", "narasi", "画外音", "voiceover"].includes(key)) continue;
    const matched = matchComicCharacters(speaker, castSearchList);
    const inClip = matched.some(item => castInClip.has(item.id));
    if (!inClip) {
      seenMissingSpeakers.add(key);
      issues.push({
        code: "SPEAKER_NOT_IN_CAST",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        speaker,
        ...(matched.length === 1 ? { suggestedCharacterId: matched[0].id } : {}),
      });
    }
  }

  // 2. Reference image count exceeds selected video model limit (or default image-edit limit)
  const profile = comicVideoProfile(series.videoModel);
  const limit = profile ? profile.referenceImages.total : COMIC_KEYFRAME_MAX_REFERENCES;
  const count = countComicClipReferences(clip, {
    hasStyleRef: opts?.hasStyleRef,
    cast: videoCast,
    includeKeyframe: !!profile && !comicVideoModel(series.videoModel) && !!clip.progress?.keyframeApproved,
  });
  if (count > limit) {
    issues.push({
      code: "REFERENCE_LIMIT_EXCEEDED",
      clipId: clip.id,
      clipOrdinal: clip.ordinal,
      count,
      limit,
      modelId: series.videoModel,
    });
  }

  // 3. Dialogue duration check (prefer exact pre-TTS measurement over heuristic estimate when fresh)
  const preTts = clip.draft.videoInputs?.preTts;
  const preTtsFresh = isComicPreTtsFresh(clip.draft.lines, preTts);
  const estimatedMs = estimateComicDialogueMs(clip.draft.lines);
  if (!preTtsFresh && estimatedMs > clip.draft.durationMs) {
    issues.push({
      code: "DIALOGUE_TOO_LONG",
      clipId: clip.id,
      clipOrdinal: clip.ordinal,
      estimatedMs,
      durationMs: clip.draft.durationMs,
    });
  }

  // 4. Cast member has library updates or generated output predates latest cast snapshot
  for (const actor of actors) {
    const member = cast.find(entry => entry.snapshot.characterId === actor.characterId);
    if (!member) continue;
    if (member.hasUpdates) {
      issues.push({
        code: "CAST_UPDATED_IN_LIBRARY",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        characterId: member.snapshot.characterId,
        characterName: member.snapshot.name,
        reason: "library_updated",
      });
    } else if (clip.progress?.castSnapshotStale) {
      issues.push({
        code: "CAST_UPDATED_IN_LIBRARY",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        characterId: member.snapshot.characterId,
        characterName: member.snapshot.name,
        reason: "generated_outdated",
      });
    }
  }

  // 5. Scene / prop / sound material reference missing, archived, wrong kind or outdated
  for (const invalid of clip.progress?.invalidMaterialRefs ?? []) {
    issues.push({
      code: "INVALID_MATERIAL_REFERENCE",
      clipId: clip.id,
      clipOrdinal: clip.ordinal,
      role: invalid.role,
      materialId: invalid.materialId,
      mediaId: invalid.mediaId,
      ...(invalid.name ? { name: invalid.name } : {}),
      reason: invalid.reason,
    });
  }

  // 6-10. Video model duration, resolution, multimodal counts, audio mode, and edit/extend checks
  if (profile) {
    const videoInputs = clip.draft.videoInputs;
    const manualRefs = videoInputs?.references ?? [];
    const manualAudioCount = manualRefs.filter(ref => ref.kind === "audio").length;
    const videoCount = manualRefs.filter(ref => ref.kind === "video").length;
    const hasSpokenLines = clip.draft.lines.some(entry => entry.text.trim().length > 0);
    const effectiveAudioMode = resolveComicVideoAudioMode(videoInputs?.audioMode, manualAudioCount > 0);
    const hasAutoPreTtsAudio = effectiveAudioMode === "audio_driven" && preTtsFresh;
    const audioCount = manualAudioCount + (hasAutoPreTtsAudio ? 1 : 0);
    const hasApprovedKeyframe = Boolean(clip.progress?.keyframeApproved && clip.progress?.keyframeMediaId);
    const effectiveImageCount = count + (effectiveAudioMode === "audio_driven" && hasApprovedKeyframe ? 1 : 0);
    const totalFiles = effectiveImageCount + audioCount + videoCount;

    if (!comicVideoDurationSupported(clip.draft.durationMs, profile)) {
      issues.push({
        code: "DURATION_OUT_OF_RANGE",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        durationMs: clip.draft.durationMs,
        minSeconds: 4,
        maxSeconds: profile.shotMaxSeconds,
        modelId: series.videoModel,
      });
    }

    if (videoInputs?.resolution && !profile.resolutions.includes(videoInputs.resolution)) {
      issues.push({
        code: "RESOLUTION_UNSUPPORTED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        resolution: videoInputs.resolution,
        allowed: [...profile.resolutions],
        suggestedResolution: mapComicVideoResolution(videoInputs.resolution, profile),
        modelId: series.videoModel,
      });
    }

    if (audioCount > profile.referenceMedia.count) {
      issues.push({
        code: "MEDIA_REFERENCE_LIMIT_EXCEEDED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        field: "audio",
        count: audioCount,
        limit: profile.referenceMedia.count,
        modelId: series.videoModel,
      });
    }
    if (videoCount > profile.referenceMedia.count) {
      issues.push({
        code: "MEDIA_REFERENCE_LIMIT_EXCEEDED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        field: "videos",
        count: videoCount,
        limit: profile.referenceMedia.count,
        modelId: series.videoModel,
      });
    }
    if (totalFiles > profile.referenceMedia.totalFiles) {
      issues.push({
        code: "MEDIA_REFERENCE_LIMIT_EXCEEDED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        field: "files",
        count: totalFiles,
        limit: profile.referenceMedia.totalFiles,
        modelId: series.videoModel,
      });
    }

    if (audioCount > 0 && !profile.referenceMedia.audioOnly && effectiveImageCount === 0 && videoCount === 0) {
      issues.push({
        code: "AUDIO_ONLY_UNSUPPORTED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        audioCount,
        modelId: series.videoModel,
      });
    }

    if (effectiveAudioMode === "reference_audio" && manualAudioCount === 0) {
      issues.push({
        code: "AUDIO_REFERENCE_REQUIRED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        modelId: series.videoModel,
      });
    } else if (effectiveAudioMode === "audio_driven") {
      if (!hasSpokenLines) {
        issues.push({
          code: "PRE_TTS_NO_LINES",
          clipId: clip.id,
          clipOrdinal: clip.ordinal,
          modelId: series.videoModel,
        });
      } else if (!preTts) {
        issues.push({
          code: "PRE_TTS_REQUIRED",
          clipId: clip.id,
          clipOrdinal: clip.ordinal,
          modelId: series.videoModel,
        });
      } else if (!preTtsFresh) {
        issues.push({
          code: "PRE_TTS_STALE",
          clipId: clip.id,
          clipOrdinal: clip.ordinal,
          speechDurationMs: preTts.speechDurationMs,
          recommendedDurationMs: preTts.recommendedDurationMs,
          modelId: series.videoModel,
        });
      }
    } else if ((videoInputs?.audioMode === "silent_tts" || videoInputs?.audioMode === "native_audio")
      && manualAudioCount > 0) {
      issues.push({
        code: "AUDIO_MODE_CONFLICT",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        audioMode: videoInputs.audioMode,
        audioCount: manualAudioCount,
        modelId: series.videoModel,
      });
    }

    if (preTts && preTtsFresh && !videoInputs?.sourceDuration
      && !comicPreTtsFitsDuration(clip.draft.durationMs, preTts)) {
      issues.push({
        code: "DURATION_SHORTER_THAN_TTS",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        durationMs: clip.draft.durationMs,
        speechDurationMs: preTts.speechDurationMs,
        minDurationMs: preTts.speechDurationMs + COMIC_PRE_TTS_MIN_DURATION_MARGIN_MS,
        recommendedDurationMs: preTts.recommendedDurationMs,
        exceedsMaxSeconds: preTts.exceedsMaxSeconds || preTts.recommendedDurationMs > profile.shotMaxSeconds * 1000,
        modelId: series.videoModel,
      });
    }

    const modeOp = opts?.generationMode === "edit" || opts?.generationMode === "extend" ? opts.generationMode : undefined;
    if (modeOp && !profile.operations.includes(modeOp)) {
      issues.push({
        code: "VIDEO_MODE_UNSUPPORTED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        operation: modeOp,
        allowed: [...profile.operations],
        modelId: series.videoModel,
      });
    } else if (videoInputs?.sourceDuration && !profile.operations.includes("extend")) {
      issues.push({
        code: "VIDEO_MODE_UNSUPPORTED",
        clipId: clip.id,
        clipOrdinal: clip.ordinal,
        operation: "extend",
        allowed: [...profile.operations],
        modelId: series.videoModel,
      });
    }
  }

  return issues;
}

/** Run all quality and model compatibility checks across every clip in an episode. */
export function checkComicSeriesIssues(
  detail: Pick<ComicDramaDetail, "series" | "clips" | "cast">,
  opts?: { hasStyleRef?: boolean; generationMode?: ComicGenerationMode },
): ComicClipCheckIssue[] {
  return detail.clips.flatMap(clip => checkComicClipIssues(detail.series, clip, detail.cast, opts));
}
