import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2, Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "../ui/button";
import { cn } from "../ui/utils";
import { Page } from "../library/parts";
import { useFrameThumbs } from "../viewer/use-frame-thumbs";
import { store, useClip } from "../../lib/store";
import type { Clip } from "../../lib/store";
import { formatTimecode } from "../../lib/video-utils";
import { MIN_TRIM_SECONDS, snapToFrame, trimLimits } from "../../lib/trim";

type End = "start" | "end";

/** Width of each handle's grip, in px. The strip's frames sit between them. */
const GRIP = 14;
const STRIP_FRAMES = 10;

const seconds = (t: number) => `${t.toFixed(1)} s`;

/** /clip/:id/trim — cut a saved clip down to the part with the jump. */
export function TrimPage() {
  const { id } = useParams();
  const result = useClip(id ?? "");
  const [url, setUrl] = useState<string | null>();

  useEffect(() => {
    if (!id) return;
    let alive = true;
    let source: string | undefined;
    store.getVideoUrl(id).then((u) => {
      if (!alive) {
        if (u?.startsWith("blob:")) URL.revokeObjectURL(u);
        return;
      }
      source = u;
      setUrl(u ?? null);
    }).catch(() => alive && setUrl(null));
    return () => {
      alive = false;
      if (source?.startsWith("blob:")) URL.revokeObjectURL(source);
    };
  }, [id]);

  const clip = result?.status === "loaded" ? result.clip : undefined;
  if (result && (!clip || url === null)) {
    return (
      <Page className="flex min-h-screen flex-col items-center justify-center text-center">
        <h1 className="text-xl font-semibold">{clip ? "This clip's video isn't available" : "This clip isn't in your library"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {clip ? "Check your connection, then try again." : "It may have been deleted."}
        </p>
        <Button asChild variant="outline" className="mt-6 rounded-xl bg-white">
          <Link to={clip ? `/clip/${clip.id}` : "/"}>Back</Link>
        </Button>
      </Page>
    );
  }
  if (!clip || !url) {
    return (
      <Page className="flex min-h-screen flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
        <p role="status">Opening video…</p>
      </Page>
    );
  }
  return <Trimmer clip={clip} url={url} />;
}

function Trimmer({ clip, url }: { clip: Clip; url: string }) {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const fps = clip.fps ?? 30;
  const [duration, setDuration] = useState(0);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [current, setCurrent] = useState(0);
  const [active, setActive] = useState<End | null>(null);
  const [dragging, setDragging] = useState<End | null>(null);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const back = `/clip/${clip.id}`;

  const keyframes = clip.keyframes;
  const limits = trimLimits(keyframes, duration);
  const kept = range.end - range.start;
  const changed = duration > 0 && (range.start > 0.0005 || range.end < duration - 0.0005);

  /* ---- Live preview: chain seeks so a fast drag never queues a backlog. ---- */
  const target = useRef<number | null>(null);
  const seeking = useRef(false);
  const flushSeek = useCallback(() => {
    const v = videoRef.current;
    const t = target.current;
    if (!v || t === null) return;
    target.current = null;
    seeking.current = true;
    v.currentTime = t;
  }, []);
  const previewAt = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    if (!v.paused) v.pause();
    target.current = t;
    setCurrent(t);
    if (!seeking.current) flushSeek();
  }, [flushSeek]);

  const rangeRef = useRef(range);
  rangeRef.current = range;
  /** Moves one end, keeping at least MIN_TRIM_SECONDS and every keyframe inside. */
  const place = useCallback((which: End, time: number) => {
    const r = rangeRef.current;
    let t = snapToFrame(time, fps);
    if (which === "start") {
      const latest = Math.min(Math.floor(limits.latestStart * fps) / fps, r.end - MIN_TRIM_SECONDS);
      t = Math.max(0, Math.min(t, latest));
      rangeRef.current = { ...r, start: t };
      previewAt(t);
    } else {
      const earliest = Math.max(Math.ceil(limits.earliestEnd * fps) / fps, r.start + MIN_TRIM_SECONDS);
      t = Math.min(duration, Math.max(t, earliest));
      rangeRef.current = { ...r, end: t };
      // The last kept frame starts one frame before the end.
      previewAt(Math.max(0, t - 1 / fps));
    }
    setRange(rangeRef.current);
  }, [fps, duration, limits.latestStart, limits.earliestEnd, previewAt]);

  /* ---- Playback of the kept part only. ---- */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        setCurrent(v.currentTime);
        if (v.currentTime >= range.end) {
          v.pause();
          v.currentTime = range.end - 1 / fps;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, range.end, fps]);

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (!v.paused) {
      v.pause();
      return;
    }
    setActive(null);
    if (v.currentTime < range.start || v.currentTime >= range.end - 1.5 / fps) v.currentTime = range.start;
    void v.play().catch(() => {});
  }

  function step(frames: number) {
    if (active) {
      place(active, (active === "start" ? range.start : range.end) + frames / fps);
    } else {
      previewAt(Math.min(range.end, Math.max(range.start, snapToFrame(current + frames / fps, fps))));
    }
  }

  /* ---- Dragging on the strip. ---- */
  function timeAt(clientX: number) {
    const box = stripRef.current!.getBoundingClientRect();
    const inner = box.width - 2 * GRIP;
    return Math.min(1, Math.max(0, (clientX - box.left - GRIP) / inner)) * duration;
  }
  function onStripDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (!duration || saving) return;
    const t = timeAt(e.clientX);
    const handle = (e.target as HTMLElement).closest<HTMLElement>("[data-end]")?.dataset.end as End | undefined;
    // Grab the nearer end when the press lands on a handle; otherwise just look at that frame.
    if (handle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(handle);
      setActive(handle);
      place(handle, t);
    } else {
      setActive(null);
      previewAt(Math.min(range.end, Math.max(range.start, snapToFrame(t, fps))));
    }
  }
  function onStripMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (dragging) place(dragging, timeAt(e.clientX));
  }
  function onStripUp() {
    setDragging(null);
  }

  async function save() {
    setSaving(true);
    videoRef.current?.pause();
    const toastId = `trim-${clip.id}`;
    let shown = -1;
    try {
      await store.trimClip(clip.id, range, {
        onProgress: (fraction) => {
          const percent = Math.floor(fraction * 10) * 10;
          if (percent === shown) return;
          shown = percent;
          toast.loading(`Trimming video… ${percent}%`, { id: toastId });
        },
      });
      toast.success(`Trimmed to ${seconds(kept)}`, { id: toastId });
      navigate(back, { replace: true });
    } catch (error) {
      toast.error("Couldn't trim this video", {
        id: toastId,
        description: (error as Error)?.message || "Try again in a moment.",
      });
      setSaving(false);
    }
  }

  const thumbTimes = duration
    ? Array.from({ length: STRIP_FRAMES }, (_, i) => Math.round(((i + 0.5) * duration / STRIP_FRAMES) * 1000) / 1000)
    : [];
  const thumbs = useFrameThumbs(url, thumbTimes);
  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);
  const at = (t: number) => `calc(${GRIP}px + (100% - ${2 * GRIP}px) * ${pct(t) / 100})`;
  const aspect = clip.width && clip.height ? clip.width / clip.height : 9 / 16;
  const shown = active === "start" ? range.start : active === "end" ? range.end : current;

  return (
    <div className="min-h-screen bg-[#f4f3ef]">
      <div className="mx-auto w-full max-w-lg space-y-4 px-4 pb-10 pt-3">
        <header className="flex items-center gap-1">
          <Link
            to={back}
            aria-label="Cancel"
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-ml-2 size-11 shrink-0 rounded-full")}
          >
            <ChevronLeft className="size-5" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold">Trim video</h1>
            <p className="truncate text-sm text-muted-foreground">
              {duration ? `Keeping ${seconds(kept)} of ${seconds(duration)}` : clip.title}
            </p>
          </div>
        </header>

        <div className="relative flex justify-center overflow-hidden rounded-2xl border border-border bg-black">
          <video
            ref={videoRef}
            src={url}
            poster={clip.poster}
            crossOrigin="anonymous"
            playsInline
            preload="auto"
            style={{ aspectRatio: aspect }}
            className="max-h-[50vh] w-full bg-black object-contain"
            onClick={togglePlay}
            onLoadedMetadata={({ currentTarget: v }) => {
              const d = Number.isFinite(v.duration) ? v.duration : clip.duration ?? 0;
              setDuration(d);
              setRange({ start: 0, end: d });
            }}
            onSeeked={({ currentTarget: v }) => {
              seeking.current = false;
              if (target.current === null) setCurrent(v.currentTime);
              flushSeek();
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
          />
        </div>

        <div className="flex items-baseline justify-between rounded-xl border border-border bg-card px-4 py-3">
          <span className="flex items-baseline gap-2">
            {active && (
              <span className="text-xs font-medium uppercase tracking-wider text-orange-600">{active}</span>
            )}
            <span className="font-mono text-xl tabular-nums">{formatTimecode(shown)}</span>
          </span>
          <span className="font-mono text-sm text-muted-foreground tabular-nums">{seconds(kept)} kept</span>
        </div>

        {/* Filmstrip: drag either end; tap between them to look at a frame. */}
        <div
          ref={stripRef}
          role="group"
          aria-label="Trim range"
          className="relative h-[66px] touch-none select-none"
          onPointerDown={onStripDown}
          onPointerMove={onStripMove}
          onPointerUp={onStripUp}
          onPointerCancel={onStripUp}
        >
          <div className="absolute inset-y-[6px] flex overflow-hidden rounded-lg bg-zinc-300" style={{ left: GRIP, right: GRIP }}>
            {thumbTimes.map((t) => (
              <div key={t} className="h-full flex-1 bg-zinc-800 bg-cover bg-center"
                style={thumbs?.get(t) ? { backgroundImage: `url(${thumbs.get(t)})` } : undefined} />
            ))}
          </div>
          {/* Dimmed parts that will be cut. */}
          <div className="pointer-events-none absolute inset-y-[6px] rounded-l-lg bg-[#f4f3ef]/80"
            style={{ left: GRIP, width: `calc((100% - ${2 * GRIP}px) * ${pct(range.start) / 100})` }} />
          <div className="pointer-events-none absolute inset-y-[6px] rounded-r-lg bg-[#f4f3ef]/80"
            style={{ right: GRIP, width: `calc((100% - ${2 * GRIP}px) * ${(100 - pct(range.end)) / 100})` }} />
          {/* Keyframes the trim must keep. */}
          {duration > 0 && keyframes.map((k, i) => (
            <div key={i} className="pointer-events-none absolute -top-2 bottom-0 flex w-4 -translate-x-1/2 flex-col items-center" style={{ left: at(k) }}>
              <span className="flex size-4 items-center justify-center rounded-full bg-orange-500 text-[10px] font-bold text-white">{i + 1}</span>
              <span className="w-0.5 flex-1 bg-orange-500" />
            </div>
          ))}
          {/* Selection frame with a grip at each end. */}
          <div className="pointer-events-none absolute inset-y-0 rounded-[10px] border-y-[3px] border-zinc-900"
            style={{ left: `calc(${at(range.start)} - ${GRIP}px)`, width: `calc(${at(range.end)} - ${at(range.start)} + ${2 * GRIP}px)` }} />
          {(["start", "end"] as const).map((end) => (
            <div
              key={end}
              data-end={end}
              role="slider"
              aria-label={end === "start" ? "Start" : "End"}
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={range[end]}
              tabIndex={0}
              onFocus={() => setActive(end)}
              onKeyDown={(e) => {
                const frames = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                if (!frames) return;
                e.preventDefault();
                setActive(end);
                place(end, range[end] + (e.shiftKey ? 5 : 1) * frames / fps);
              }}
              className={cn(
                "absolute inset-y-0 flex cursor-ew-resize items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-orange-400",
                end === "start" ? "rounded-l-[10px]" : "rounded-r-[10px]",
                active === end ? "bg-orange-500" : "bg-zinc-900",
              )}
              style={{ width: GRIP, left: end === "start" ? `calc(${at(range.start)} - ${GRIP}px)` : at(range.end) }}
            >
              <span className="h-4 w-[3px] rounded-full bg-white" />
            </div>
          ))}
          {duration > 0 && !active && (
            <div className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[3px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,.35)]"
              style={{ left: at(current) }} />
          )}
        </div>
        <div className="-mt-2 flex justify-between text-xs">
          <span><span className="text-muted-foreground">Start </span><span className="font-mono">{formatTimecode(range.start)}</span></span>
          <span className="font-semibold">{seconds(kept)}</span>
          <span><span className="text-muted-foreground">End </span><span className="font-mono">{formatTimecode(range.end)}</span></span>
        </div>

        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="icon" onClick={() => step(-5)} title="Back 5 frames"><ChevronsLeft className="size-4" /></Button>
          <Button variant="outline" size="icon" onClick={() => step(-1)} title="Previous frame"><ChevronLeft className="size-4" /></Button>
          <Button size="lg" onClick={togglePlay} className="px-4 sm:px-6">
            {playing ? <><Pause className="size-4" /> Pause</> : <><Play className="size-4" /> Play selection</>}
          </Button>
          <Button variant="outline" size="icon" onClick={() => step(1)} title="Next frame"><ChevronRight className="size-4" /></Button>
          <Button variant="outline" size="icon" onClick={() => step(5)} title="Forward 5 frames"><ChevronsRight className="size-4" /></Button>
        </div>

        <p className="text-center text-xs text-muted-foreground">
          {active
            ? `The arrows nudge the ${active}. Tap the strip to look around.`
            : keyframes.length
              ? "Drag the ends to keep just the jump. Your keyframes stay inside and your results don't change."
              : "Drag the ends to keep just the jump. Leave about a second before and after."}
        </p>

        <Button className="h-12 w-full rounded-xl text-[15px]" disabled={!changed || saving} onClick={save}>
          {saving ? <><Loader2 className="size-4 animate-spin" /> Trimming…</> : changed ? `Save ${seconds(kept)} clip` : "Drag an end to trim"}
        </Button>
        <p className="text-center text-xs text-muted-foreground">The cut parts are deleted for good.</p>
      </div>
    </div>
  );
}
