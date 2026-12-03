import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Camera,
  ChevronLeft,
  Loader2,
  MoreHorizontal,
  Settings,
  Pencil,
  Scissors,
  Share,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "./ui/button";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { cn } from "./ui/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { KeyframeStrip } from "./keyframe-strip";
import { DiffPanel } from "./diff-panel";
import { MODES } from "./modes";
import { ModeResults } from "./modes/mode-results";
import { PlayerControls } from "./player-controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { ShareClipDrawer } from "./share/share-drawers";
import { DeleteClipDialog } from "./library/delete-clip-dialog";
import { ShowcaseDrawer, showcaseLabel } from "./showcase/showcase-drawer";
import { store, useShowErrors } from "../lib/store";
import { VideoFrame } from "./video-frame";
import { useVideoDiagnostics } from "./use-video-diagnostics";
import { useFrameThumbs } from "./viewer/use-frame-thumbs";
import { savePreview } from "../lib/frame-preview-cache";
import type { Clip, ClipPatch } from "../lib/store";
import {
  CUSTOM_LABEL_MAX,
  CUSTOM_MODE,
  MAX_DEPTH_REPS,
  composeMode,
  keyframeLabel,
  parseMode,
  summarize,
} from "../lib/metrics";
import { whenRecorded } from "../lib/format";
import {
  SUGGEST_MODES,
  useSuggestKeyframes,
} from "../features/keyframe-suggest/flag";
import SuggestKeyframes, { type CaptureHook } from "../features/keyframe-suggest/suggest-keyframes";
import { logDiagnostic } from "../lib/diagnostics";

import { ANALYSIS_OPTIONS, COMPARE_MODE, MODE_STORAGE_KEY } from "../lib/exercise-types";

/** Compare and Custom both work by picking two frames to compare. */
const isCompareLike = (id: string) => id === COMPARE_MODE || id === CUSTOM_MODE;

import { detectFps } from "../lib/video-utils";
import { capturePoster, isBlankPoster } from "../lib/poster";
import type { Keyframe } from "./types";

interface AnalyzerProps {
  clip: Clip;
  videoUrl: string;
  loadId: string;
}

const SAVE_DEBOUNCE_MS = 400;

const THUMB_MAX_EDGE = 480;

export function Analyzer({ clip, videoUrl: url, loadId }: AnalyzerProps) {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const diagnostics = useVideoDiagnostics(videoRef, url, clip.id, loadId, "library");
  const { play } = diagnostics;
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [keyframes, setKeyframes] = useState<Keyframe[]>(() =>
    clip.keyframes.map((time, i) => ({ id: String(i), time })));
  const [selected, setSelected] = useState<string[]>([]);
  const [initialMode] = useState(() => parseMode(clip.mode));
  const [analysisMode, setAnalysisMode] = useState<string>(initialMode.id);
  // The label lives on the clip, never in the remembered mode, so a fresh
  // clip doesn't inherit the last one's.
  const [customLabel, setCustomLabel] = useState(initialMode.label ?? "");
  const [depthReps, setDepthReps] = useState(initialMode.reps);
  const fullMode = composeMode(analysisMode, { label: customLabel, reps: depthReps });
  const [fps, setFps] = useState(clip.fps ?? 30);
  const showErrors = useShowErrors();
  const [detecting, setDetecting] = useState(false);
  const probing = useRef(false);
  const [frameReady, setFrameReady] = useState(false);
  const stopPoster = useRef<() => void>();
  useEffect(() => () => stopPoster.current?.(), []);
  const [aspect, setAspect] = useState(
    clip.width && clip.height ? clip.width / clip.height : 16 / 9,
  );
  const thumbs = useFrameThumbs(url, keyframes.filter(k => !k.thumbUrl).map(k => k.time), clip.id, frameReady && !detecting);
  const displayFrames = keyframes.map(k => k.thumbUrl ? k : { ...k, thumbUrl: thumbs?.get(k.time) });
  const save = useCallback((patch: ClipPatch) => {
    void store.updateClip(clip.id, patch).catch(() => toast.error("Couldn't save your changes"));
  }, [clip.id]);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const inShowcase = clip.collection === "showcase";
  const home = inShowcase ? "/showcase" : "/";
  const suggestOn = useSuggestKeyframes();
  /** Lets "Find keyframes" claim the next hand capture while picking by hand. */
  const captureHook: CaptureHook = useRef(null);

  // Remember the chosen analysis mode across uploads.
  useEffect(() => {
    try {
      localStorage.setItem(
        MODE_STORAGE_KEY,
        composeMode(analysisMode, { reps: depthReps }),
      );
    } catch {
      /* localStorage unavailable */
    }
  }, [analysisMode, depthReps]);

  // Keep the time readout updated continuously while playing.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) setCurrent(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const thumbnailCanvas = useRef<HTMLCanvasElement | null>(null);

  /** Reuse one drawing surface, especially for long portrait RSI sequences. */
  const grabFrame = useCallback((): Keyframe | null => {
    const v = videoRef.current;
    if (!v || !v.videoWidth || !v.videoHeight) return null;
    const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(v.videoWidth, v.videoHeight));
    const width = Math.max(1, Math.round(v.videoWidth * scale));
    const height = Math.max(1, Math.round(v.videoHeight * scale));
    const canvas = thumbnailCanvas.current ??= document.createElement("canvas");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Frame capture unavailable");
    ctx.drawImage(v, 0, 0, width, height);
    return {
      id: `${v.currentTime.toFixed(4)}-${Math.random().toString(36).slice(2, 7)}`,
      time: v.currentTime,
      thumbUrl: canvas.toDataURL("image/jpeg", 0.85),
    };
  }, []);


  const applyKeyframeTimes = useCallback((times: number[]) => {
    const sorted = [...times].sort((a, b) => a - b);
    setSelected([]);
    setKeyframes(sorted.map((time, i) => ({ id: String(i), time })));
    const v = videoRef.current;
    if (v && sorted.length) {
      v.pause();
      v.currentTime = sorted[0];
    }
  }, []);

  // Opening a clip or filling in a preview is read-only. Save only edits.
  const previousEdit = useRef({ fullMode, keyframes });
  useEffect(() => {
    if (previousEdit.current.fullMode === fullMode && previousEdit.current.keyframes === keyframes) return;
    const timer = setTimeout(() => {
      const times = keyframes.map(k => k.time);
      save({ mode: fullMode, keyframes: times, summary: summarize(fullMode, times) });
      previousEdit.current = { fullMode, keyframes };
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [keyframes, fullMode, save]);

  const captureCurrent = useCallback(() => {
    const v = videoRef.current;
    if (v && captureHook.current?.(v.currentTime)) return;
    const kf = grabFrame();
    if (!kf) return;
    // Same frame twice would skew every mode's maths; keep one.
    const halfFrame = 0.5 / fps;
    if (keyframes.some((k) => Math.abs(k.time - kf.time) < halfFrame)) {
      toast("This frame is already a keyframe", { id: "dup-keyframe" });
      return;
    }
    if (kf.thumbUrl) void savePreview(clip.id, kf.time, kf.thumbUrl).catch(() => {});
    // Keyframes stay in time order wherever you capture from.
    setKeyframes((prev) =>
      [...prev, kf].sort((a, b) => a.time - b.time),
    );
  }, [grabFrame, fps, keyframes, clip.id]);

  const seekTo = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    // Pause first: seeking during an in-flight play() promise aborts playback
    // and can leave the video stuck. Stepping/scrubbing are paused actions.
    v.pause();
    v.currentTime = Math.max(0, Math.min(v.duration || 0, t));
  }, []);

  /** Step by N frames, snapping to frame boundaries to avoid drift. */
  const stepFrame = useCallback(
    (frames: number) => {
      const v = videoRef.current;
      if (!v) return;
      const f = 1 / fps;
      const frameIndex = Math.round(v.currentTime * fps);
      seekTo((frameIndex + frames) * f + f * 0.001);
    },
    [fps, seekTo],
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      play(v);
    } else {
      v.pause();
    }
  }, [play]);

  const toggleSelect = useCallback((id: string) => {
    // Selecting frames is a compare action; Custom compares too, so it stays.
    setAnalysisMode((m) => (isCompareLike(m) ? m : COMPARE_MODE));
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      const next = [...prev, id];
      return next.slice(-2); // keep at most two for comparison
    });
  }, []);

  // Clicking a keyframe jumps the video to it; in compare mode it also
  // toggles the frame in or out of the comparison.
  const clickKeyframe = useCallback(
    (id: string) => {
      const kf = keyframes.find((k) => k.id === id);
      if (kf) seekTo(kf.time);
      if (isCompareLike(analysisMode)) toggleSelect(id);
    },
    [keyframes, seekTo, analysisMode, toggleSelect],
  );

  const changeMode = useCallback((id: string) => {
    logDiagnostic("app", "analysis mode changed", { clipId: clip.id, mode: id, frames: keyframes.length });
    setSelected([]); // switching analysis type resets the comparison selection
    setAnalysisMode(id);
  }, [clip.id, keyframes.length]);

  const removeKeyframe = useCallback((id: string) => {
    setKeyframes((prev) => prev.filter((k) => k.id !== id));
    setSelected((prev) => prev.filter((x) => x !== id));
  }, []);

  const selectedFrames = selected
    .map((id) => displayFrames.find((k) => k.id === id))
    .filter(Boolean) as Keyframe[];

  // Label keyframes according to the active mode (e.g. Approach jump, 10-5 RSI).
  const frameLabels: Record<string, string> = {};
  if (MODES.some((m) => m.id === analysisMode)) {
    keyframes.forEach((kf, i) => {
      const label = keyframeLabel(fullMode, i);
      if (label) frameLabels[kf.id] = label;
    });
  }

  return (
    <div className="min-h-screen bg-[#f4f3ef]">
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-10 pt-3">
      <header className="flex items-center gap-1">
        <Link
          to={home}
          aria-label={inShowcase ? "Back to showcase" : "Back to library"}
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "-ml-2 size-11 shrink-0 rounded-full",
          )}
        >
          <ChevronLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">
            {whenRecorded(clip.createdAt)}
          </h1>
          <p className="truncate text-sm text-muted-foreground">
            {inShowcase ? <>
              <Sparkles className="mr-1 inline size-3.5 -translate-y-px text-orange-600" />
              Showcase · {showcaseLabel(clip)}
            </> : clip.title}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={clip.starred ? "Unstar" : "Star"}
          aria-pressed={clip.starred}
          className="size-11 rounded-full"
          onClick={() => store.updateClip(clip.id, { starred: !clip.starred })}
        >
          <Star
            className={cn(
              "size-[19px]",
              clip.starred && "fill-orange-700 text-orange-700",
            )}
          />
        </Button>
        <Button
          variant="ghost"
          aria-label="Share"
          className="size-11 rounded-full p-0 sm:h-9 sm:w-auto sm:border sm:bg-white sm:px-3.5"
          onClick={() => setShareOpen(true)}
        >
          <Share className="size-[18px] sm:size-4" />
          <span className="hidden sm:inline">Share</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More actions"
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon" }),
              "-mr-2 size-11 rounded-full",
            )}
          >
            <MoreHorizontal className="size-[18px]" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 rounded-xl p-1.5">
            <DropdownMenuItem
              className="h-11 rounded-lg px-2.5 text-sm font-medium"
              onSelect={() => navigate(`/clip/${clip.id}/trim`)}
            >
              <Scissors className="size-[17px]" /> Trim video…
            </DropdownMenuItem>
            <DropdownMenuItem
              className="h-11 rounded-lg px-2.5 text-sm font-medium"
              disabled={!inShowcase && clip.videoStatus !== "ready"}
              onSelect={() => setShowcaseOpen(true)}
            >
              {inShowcase
                ? <><Pencil className="size-[17px]" /> Showcase details…</>
                : <><Sparkles className="size-[17px]" /> Add to showcase…</>}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="mx-1.5" />
            <DropdownMenuItem
              variant="destructive"
              className="h-11 rounded-lg px-2.5 text-sm font-medium"
              onSelect={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-[17px]" /> {inShowcase ? "Remove from showcase" : "Delete clip"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* Player */}
      <VideoFrame
        videoRef={videoRef}
        src={url}
        aspect={aspect}
        poster={clip.poster}
        diagnostics={diagnostics}
        onTogglePlay={togglePlay}
        onPlayingChange={setPlaying}
        onError={() => setDetecting(false)}
        onMetadata={(v) => {
          setDuration(v.duration);
          if (v.videoWidth && v.videoHeight) {
            setAspect(v.videoWidth / v.videoHeight);
          }
          const patch: ClipPatch = {};
          // Postgres stores duration as a real, so allow for rounding.
          if (Number.isFinite(v.duration) && Math.abs((clip.duration ?? -1) - v.duration) > 0.001) patch.duration = v.duration;
          if (v.videoWidth && clip.width !== v.videoWidth) patch.width = v.videoWidth;
          if (v.videoHeight && clip.height !== v.videoHeight) patch.height = v.videoHeight;
          if (Object.keys(patch).length) save(patch);
          if (!clip.fps && !probing.current) {
            probing.current = true;
            setDetecting(true);
            void detectFps(v).then(measured => {
              if (videoRef.current !== v) return;
              setFps(measured);
              save({ fps: measured });
            }).finally(() => { if (videoRef.current === v) setDetecting(false); });
          }
        }}
        onFirstFrame={(v) => {
          setFrameReady(true);
          // Make a library thumbnail if there isn't one, or replace a black one.
          stopPoster.current?.();
          const start = () => {
            if (videoRef.current !== v) return;
            stopPoster.current = capturePoster(v, (poster) => save({ poster }));
          };
          if (!clip.poster) start();
          else void isBlankPoster(clip.poster).then((isBlank) => { if (isBlank) start(); });
        }}
      >
        {detecting && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black text-sm text-white/80">
            <Loader2 className="size-4 animate-spin" />
            Measuring frame rate…
          </div>
        )}
      </VideoFrame>

      <PlayerControls
        current={current}
        duration={duration}
        playing={playing}
        fps={fps}
        onSeek={seekTo}
        onStep={stepFrame}
        onTogglePlay={togglePlay}
        extra={
        // Frame rate settings
        <Popover>
          <PopoverTrigger
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            title="Frame rate"
          >
            <Settings className="size-4" />
          </PopoverTrigger>
          <PopoverContent
            align="end"
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="w-60 rounded-xl shadow-xl ring-1 ring-black/5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm" htmlFor="fps-input">
                  Frame rate
                </label>
                <span className="text-xs text-muted-foreground">
                  {detecting ? "DETECTING…" : "AUTO"}
                </span>
              </div>
              <div className="flex items-baseline gap-2 rounded-lg border border-border bg-input-background px-3 py-2">
                <Input
                  id="fps-input"
                  disabled={detecting}
                  type="number"
                  min={1}
                  max={240}
                  step={0.001}
                  value={Number(fps.toFixed(3))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (isFinite(v) && v > 0) { setFps(v); save({ fps: v }); }
                  }}
                  className="h-8 w-24 border-0 bg-transparent px-0 font-mono tabular-nums shadow-none focus-visible:ring-0"
                />
                <span className="text-sm text-muted-foreground">fps</span>
              </div>
              <p className="font-mono text-xs text-muted-foreground tabular-nums">
                {detecting
                  ? "detecting…"
                  : `${(1000 / fps).toFixed(1)} ms/frame`}
              </p>
              {showErrors && !detecting && (
                <p className="text-xs text-muted-foreground">
                  Times can be off by ±1 frame (±{(1000 / fps).toFixed(1)} ms).
                  {analysisMode === "approach-jump" && fps < 120 &&
                    " Use 120 fps or higher to judge the penultimate step."}
                </p>
              )}
            </div>
          </PopoverContent>
        </Popover>
        }
      />

      {/* Capture action */}
      <Button
        className="h-11 w-full transition-transform active:scale-95"
        disabled={!frameReady || detecting}
        onClick={captureCurrent}
      >
        <Camera className="size-4" /> Capture this frame
      </Button>

      {suggestOn && frameReady && SUGGEST_MODES.includes(analysisMode) && !detecting && (
        <SuggestKeyframes
          videoUrl={url}
          mode={analysisMode}
          fps={fps}
          keyframeCount={keyframes.length}
          seekTo={seekTo}
          captureHook={captureHook}
          onApply={applyKeyframeTimes}
        />
      )}

      {/* Keyframes */}
      <section className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <h2>Keyframes</h2>
            <div className="flex items-center gap-1.5">
            {analysisMode === "depth-jump" && (
              <Select
                value={String(depthReps)}
                onValueChange={(v) => setDepthReps(Number(v))}
              >
                <SelectTrigger
                  aria-label="Reps in this video"
                  className="h-7! w-auto gap-1 rounded-full px-2.5 py-0 text-sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: MAX_DEPTH_REPS }, (_, i) => i + 1).map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n} rep{n === 1 ? "" : "s"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={analysisMode} onValueChange={changeMode}>
              <SelectTrigger className="h-7! w-auto gap-1 rounded-full px-2.5 py-0 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ANALYSIS_OPTIONS.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            </div>
          </div>
          {analysisMode === CUSTOM_MODE && (
            <Input
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              maxLength={CUSTOM_LABEL_MAX}
              placeholder="What is this? e.g. Box jump"
              aria-label="Custom label, shown as this clip's title"
              className="h-10 rounded-xl bg-white"
            />
          )}
          <p className="text-sm text-muted-foreground">
            {isCompareLike(analysisMode)
              ? analysisMode === CUSTOM_MODE && !customLabel.trim()
                ? "The label becomes this clip's title in your library and share links"
                : selected.length < 2
                  ? "Select two to compare"
                  : "Comparing 2 frames"
              : analysisMode === "depth-jump" && depthReps > 1
                ? `Contact, takeoff, landing for each rep (${depthReps * 3} frames)`
                : MODES.find((m) => m.id === analysisMode)?.hint}
          </p>
        </div>
        <KeyframeStrip
          keyframes={displayFrames}
          selected={selected}
          onSelect={clickKeyframe}
          onRemove={removeKeyframe}
          labels={frameLabels}
        />
      </section>

      {/* Mode results (Approach jump, etc.) — the share viewer shows the same. */}
      {!isCompareLike(analysisMode) && (
        <ModeResults mode={fullMode} times={keyframes.map((k) => k.time)} fps={fps} />
      )}

      {/* Comparison */}
      {isCompareLike(analysisMode) && selectedFrames.length === 2 && (
        <section className="space-y-3">
          <h2>Comparison</h2>
          <DiffPanel a={selectedFrames[0]} b={selectedFrames[1]} />
        </section>
      )}

      <ShareClipDrawer
        clip={clip}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
      <DeleteClipDialog
        clip={deleteOpen ? clip : null}
        onOpenChange={setDeleteOpen}
        onDeleted={() => navigate(home)}
      />
      <ShowcaseDrawer
        clip={showcaseOpen ? clip : null}
        open={showcaseOpen}
        onOpenChange={setShowcaseOpen}
        onRemovedOriginal={() => navigate("/showcase")}
      />
    </div>
    </div>
  );
}
