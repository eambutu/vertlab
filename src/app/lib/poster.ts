/* Library thumbnails ("posters") are a small JPEG of one video frame.
   Some browsers (Safari especially) hand back an all-black frame when a
   video is drawn before its first frame has actually been presented, so a
   grab is checked and retried rather than trusted. */

export const POSTER_WIDTH = 240;

/** True when every sampled pixel is near black. */
function blank(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const { data } = ctx.getImageData(0, 0, width, height);
  // Every 4th pixel is plenty for a 240px-wide frame.
  for (let i = 0; i < data.length; i += 16) {
    if (data[i] > 16 || data[i + 1] > 16 || data[i + 2] > 16) return false;
  }
  return true;
}

/** A JPEG data URL of the video's current frame, or undefined if it came out blank. */
export function grabPosterFrame(v: HTMLVideoElement): string | undefined {
  if (!v.videoWidth || !v.videoHeight || v.readyState < 2) return undefined;
  const c = document.createElement("canvas");
  c.width = POSTER_WIDTH;
  c.height = Math.round((POSTER_WIDTH * v.videoHeight) / v.videoWidth);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(v, 0, 0, c.width, c.height);
  if (blank(ctx, c.width, c.height)) return undefined;
  return c.toDataURL("image/jpeg", 0.75);
}

/** Whether a saved poster is an all-black frame from an earlier, failed grab. */
export function isBlankPoster(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx || !c.width || !c.height) return resolve(false);
        ctx.drawImage(img, 0, 0);
        resolve(blank(ctx, c.width, c.height));
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Calls `onPoster` with the first non-blank frame the video shows: right away
 * if possible, else on each newly presented frame, seek or time update
 * (opening a clip seeks to its first keyframe; playing or scrubbing also
 * works). Returns a cancel function.
 */
export function capturePoster(video: HTMLVideoElement, onPoster: (poster: string) => void, maxTries = 40) {
  const v = video as FrameCallbackVideo;
  let done = false;
  let tries = 0;
  let frameHandle: number | undefined;

  const stop = () => {
    done = true;
    v.removeEventListener("seeked", attempt);
    v.removeEventListener("timeupdate", attempt);
    if (frameHandle !== undefined) v.cancelVideoFrameCallback?.(frameHandle);
  };

  function attempt() {
    if (done) return;
    let poster: string | undefined;
    try {
      poster = grabPosterFrame(v);
    } catch {
      // A tainted or unavailable canvas: thumbnails are optional.
      stop();
      return;
    }
    if (poster) {
      stop();
      onPoster(poster);
      return;
    }
    if (++tries >= maxTries) {
      stop();
      return;
    }
    if (v.requestVideoFrameCallback) frameHandle = v.requestVideoFrameCallback(attempt);
  }

  v.addEventListener("seeked", attempt);
  v.addEventListener("timeupdate", attempt);
  attempt();
  return stop;
}
