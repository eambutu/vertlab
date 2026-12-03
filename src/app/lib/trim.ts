// Cuts a saved clip's video down to a time range. Encoded frames are copied,
// not re-encoded, so quality and frame timing are unchanged. The copy starts
// at the key frame before `start`, but the MP4 edit list hides those extra
// frames, so time 0 in the new file is exactly `start` in the old one.
import { logDiagnostic } from "./diagnostics";

export interface TrimRange {
  start: number;
  end: number;
}

/** The shortest video a trim may leave, in seconds. */
export const MIN_TRIM_SECONDS = 1;
/** How far outside the first and last keyframes a trim must stay, in seconds. */
export const KEYFRAME_MARGIN = 0.25;

/** Snaps a time to the nearest frame so keyframes keep landing on frames. */
export function snapToFrame(time: number, fps: number) {
  return Math.round(time * fps) / fps;
}

/** Keyframe times on the trimmed video. */
export function shiftKeyframes(keyframes: number[], start: number) {
  return keyframes.map((time) => Math.max(0, Math.round((time - start) * 1e6) / 1e6));
}

/** The range a trim may cover: it can never cut out a keyframe. */
export function trimLimits(keyframes: number[], duration: number) {
  if (!keyframes.length) return { latestStart: duration, earliestEnd: 0 };
  return {
    latestStart: Math.max(0, keyframes[0] - KEYFRAME_MARGIN),
    earliestEnd: Math.min(duration, keyframes[keyframes.length - 1] + KEYFRAME_MARGIN),
  };
}

export async function trimVideo(
  source: Blob | string,
  range: TrimRange,
  name: string,
  onProgress?: (fraction: number) => void,
): Promise<File> {
  const started = performance.now();
  const mb = await import("mediabunny");
  const input = new mb.Input({
    source: typeof source === "string" ? new mb.UrlSource(source) : new mb.BlobSource(source),
    formats: mb.ALL_FORMATS,
  });
  try {
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    // Copies where it can; a track that can't be copied into MP4 is re-encoded
    // with its timestamps kept.
    const conversion = await mb.Conversion.init({
      input, output, tracks: "primary", trim: range, showWarnings: false,
    });
    if (!conversion.isValid) {
      throw new Error(`Can't trim this video (${conversion.discardedTracks[0]?.reason ?? "unsupported"})`);
    }
    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    await conversion.execute();
    const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer;
    if (!buffer) throw new Error("Trimming produced no video");
    logDiagnostic("upload", "trimmed", {
      before: typeof source === "string" ? 0 : source.size, after: buffer.byteLength,
      duration: Math.round((range.end - range.start) * 1000) / 1000,
      elapsedMs: Math.round(performance.now() - started),
    });
    return new File([buffer], name.replace(/\.[^.]+$/, "") + ".mp4", { type: "video/mp4" });
  } catch (error) {
    logDiagnostic("upload", "trim failed", {
      name: (error as Error)?.name, elapsedMs: Math.round(performance.now() - started),
    }, "warn");
    throw error;
  } finally {
    input.dispose?.();
  }
}
