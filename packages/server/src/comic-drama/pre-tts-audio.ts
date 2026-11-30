import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpeg, ffprobe, mediaProcess } from "../marketing-video/media.js";
import { ComicLibraryError } from "./library-db.js";

export async function assertPreTtsAudioTools(signal: AbortSignal) {
  try {
    await Promise.all([ffmpeg(), ffprobe()].map(binary => mediaProcess(binary, ["-version"], { signal, timeoutMs: 5000 })));
  } catch {
    signal.throwIfAborted();
    throw new ComicLibraryError("PRE_TTS_AUDIO_TOOLS_UNAVAILABLE", 503);
  }
}

export type PreTtsSegmentInput = {
  path: string;
  startMs: number;
  durationMs: number;
};

/**
 * Mixes per-line speech WAV files onto a silent 24 kHz mono PCM WAV bed with exact lead/tail padding.
 * Guarantees deterministic total duration matching pre-TTS target bounds for video reference_audio submission.
 */
export async function stitchComicPreTtsWav(params: {
  segments: readonly PreTtsSegmentInput[];
  targetDurationMs: number;
  signal: AbortSignal;
}): Promise<Buffer> {
  const { segments, targetDurationMs, signal } = params;
  if (!segments.length) throw new Error("PRE_TTS_NO_LINES");
  const totalSec = Math.max(0.1, targetDurationMs / 1000).toFixed(3);
  const workDir = await mkdtemp(join(tmpdir(), "comic-pre-tts-"));
  const outputPath = join(workDir, "master.wav");
  try {
    const args = ["-y", "-hide_banner", "-loglevel", "error"];
    for (const seg of segments) {
      args.push("-i", seg.path);
    }
    const filterParts: string[] = [
      `anullsrc=r=24000:cl=mono,atrim=0:${totalSec}[base]`,
    ];
    const mixInputs = ["[base]"];
    segments.forEach((seg, index) => {
      const delayMs = Math.max(0, Math.round(seg.startMs));
      const delayFilter = delayMs > 0 ? `,adelay=${delayMs}:all=1` : "";
      filterParts.push(
        `[${index}:a]aresample=24000,aformat=sample_fmts=s16:channel_layouts=mono${delayFilter}[s${index}]`,
      );
      mixInputs.push(`[s${index}]`);
    });
    filterParts.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:normalize=0,atrim=0:${totalSec}[out]`,
    );
    args.push(
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[out]",
      "-c:a",
      "pcm_s16le",
      "-ar",
      "24000",
      "-ac",
      "1",
      outputPath,
    );
    await mediaProcess(ffmpeg(), args, { signal, timeoutMs: 60_000 });
    return await readFile(outputPath);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
