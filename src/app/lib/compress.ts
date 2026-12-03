// Re-encodes a phone video before upload so it takes a quarter of the space.
// Keeps the frame rate and timing (the analyzer steps frame by frame), caps
// the long side at 1920 px, and falls back to the original file whenever the
// browser can't do it, it fails, it's too slow, or it barely helps.
import { logDiagnostic } from "./diagnostics";
import { trimVideo, type TrimRange } from "./trim";

/** Bits per pixel per frame: about 8 Mbps at 1080p60 and 4 Mbps at 1080p30. */
const BITS_PER_PIXEL = 0.065;
const MAX_LONG_SIDE = 1920;
/** Videos already at or below this rate aren't worth re-encoding. */
const ALREADY_SMALL = 1.5;
/** The output must be at least this much smaller to be kept. */
const MIN_SAVING = 0.75;
const TIME_LIMIT_MS = 120_000;

export interface CompressResult {
  file: File;
  compressed: boolean;
}

function log(event: string, details: Record<string, unknown>, level: "info" | "warn" = "info") {
  logDiagnostic("upload", event, details, level);
}

export function canCompress() {
  return typeof window !== "undefined" && "VideoEncoder" in window && "VideoDecoder" in window;
}

/**
 * Gets a picked video ready to upload: cut to `trim` when given, and
 * compressed when that helps. Trimming happens in the same pass as
 * compression; when compression is skipped the video is cut on its own, and
 * if that fails too the whole video is used.
 */
export async function prepareVideo(
  file: File,
  options: { onProgress?: (fraction: number) => void; trim?: TrimRange } = {},
): Promise<File> {
  const { onProgress, trim } = options;
  const result = await compressVideo(file, onProgress, trim);
  if (!trim || result.compressed) return result.file;
  try {
    return await trimVideo(file, trim, file.name, onProgress);
  } catch {
    return file;
  }
}

export async function compressVideo(
  file: File,
  onProgress?: (fraction: number) => void,
  trim?: TrimRange,
): Promise<CompressResult> {
  const original = { file, compressed: false };
  if (!canCompress()) return original;
  const started = performance.now();
  let timer: number | undefined;
  try {
    const mb = await import("mediabunny");
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (!track) return original;
    const duration = await input.computeDuration();
    const stats = await track.computePacketStats();
    const fps = Math.min(120, Math.max(24, stats.averagePacketRate || 30));
    const width = track.displayWidth;
    const height = track.displayHeight;
    const scale = Math.min(1, MAX_LONG_SIDE / Math.max(width, height));
    const outW = Math.round((width * scale) / 2) * 2;
    const outH = Math.round((height * scale) / 2) * 2;
    const bitrate = Math.round(outW * outH * fps * BITS_PER_PIXEL);
    const sourceBitrate = duration > 0 ? (file.size * 8) / duration : Infinity;
    if (sourceBitrate < bitrate * ALREADY_SMALL) {
      log("compression skipped", { reason: "already small", sourceBitrate: Math.round(sourceBitrate), bitrate });
      return original;
    }
    if (!(await mb.canEncodeVideo("avc", { width: outW, height: outH, bitrate }))) {
      log("compression skipped", { reason: "no H.264 encoder", width: outW, height: outH }, "warn");
      return original;
    }

    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: "primary",
      ...(trim ? { trim } : {}),
      video: {
        codec: "avc",
        bitrate,
        keyFrameInterval: 1,
        // Encoders budget bits per frame from this rate; without it some
        // assume 30 fps and double the bitrate of 60 fps video.
        frameRate: Math.round(fps * 1000) / 1000,
        ...(scale < 1 ? { width: outW, height: outH, fit: "fill" as const } : {}),
        forceTranscode: true,
      },
    });
    if (!conversion.isValid) {
      log("compression skipped", { reason: `invalid ${conversion.discardedTracks[0]?.reason ?? ""}`.trim().slice(0, 40) }, "warn");
      return original;
    }
    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    // Count only time on screen: a phone pauses the page while the person is
    // in another app, and coming back shouldn't throw the work away.
    let visibleMs = 0;
    let last = performance.now();
    timer = window.setInterval(() => {
      const now = performance.now();
      if (document.visibilityState === "visible") visibleMs += Math.min(now - last, 2_000);
      last = now;
      if (visibleMs > TIME_LIMIT_MS) void conversion.cancel();
    }, 1_000);
    await conversion.execute();
    const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer;
    if (!buffer || buffer.byteLength > file.size * MIN_SAVING) {
      log("compression discarded", { before: file.size, after: buffer?.byteLength ?? 0 });
      return original;
    }
    const name = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    log("compressed", {
      before: file.size, after: buffer.byteLength, width: outW, height: outH, fps: Math.round(fps), bitrate,
      elapsedMs: Math.round(performance.now() - started),
    });
    return { file: new File([buffer], name, { type: "video/mp4", lastModified: file.lastModified }), compressed: true };
  } catch (error) {
    log("compression failed", {
      name: (error as Error)?.name,
      elapsedMs: Math.round(performance.now() - started),
    }, "warn");
    return original;
  } finally {
    window.clearInterval(timer);
  }
}
