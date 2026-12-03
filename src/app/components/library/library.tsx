import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router";
import {
  BarChart3,
  MoreHorizontal,
  Plus,
  Scissors,
  RotateCw,
  Settings,
  Share,
  Sparkles,
  Star,
  ChevronRight,
  Trash2,
  Tags,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { buttonVariants } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../ui/utils";
import { ExercisePicker } from "./exercise-picker";
import { useLibraryFeed } from "./use-library-feed";
import { Home } from "../home";
import { dayHeading, plural } from "../../lib/format";
import { isCloudBacked, localDay, store, useOnline, useShowcase, useUnit } from "../../lib/store";
import type { Clip } from "../../lib/store";
import { describeUploadError, logUpload } from "../../lib/store/upload";
import type { UploaderProps } from "../uploader";
import { ShareClipDrawer, ShareDayDrawer } from "../share/share-drawers";
import { DeleteClipDialog } from "./delete-clip-dialog";
import { ShowcaseDrawer } from "../showcase/showcase-drawer";
import { STANDARDS } from "../../lib/standards";
import { NewVideoTrimmer } from "../trim/trim-page";
import type { TrimRange } from "../../lib/trim";
import {
  ClipRowLink,
  ClipThumb,
  ListCard,
  Page,
} from "./parts";

/** Entry to the showcase, with a peek at what's in it. */
function ShowcaseLink({ clips }: { clips: Clip[] | undefined }) {
  if (!clips) return null;
  const mine = clips.filter((c) => c.showcaseKind !== "reference").length;
  const refs = clips.length - mine;
  const detail = clips.length
    ? [mine && plural(mine, "jump") + " of yours", refs && plural(refs, "reference")].filter(Boolean).join(" · ")
    : "Your best jumps and ones to learn from";
  return (
    <Link
      to="/showcase"
      className="mt-1 flex items-center gap-3 rounded-2xl border border-black/8 bg-white px-3.5 py-3 hover:bg-zinc-50"
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-300 to-orange-500 text-white">
        <Sparkles className="size-[22px]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-semibold">Showcase</span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      {clips.length > 0 && (
        <span className="flex -space-x-3">
          {clips.slice(0, 3).map((c) => (
            <ClipThumb key={c.id} clip={{ poster: c.poster }} size="sm" className="ring-2 ring-white rounded-md" />
          ))}
        </span>
      )}
      <ChevronRight className="size-4 text-zinc-400" />
    </Link>
  );
}

/** Entry to the jump standards ladder. */
function StandardsLink() {
  return (
    <Link
      to="/standards"
      className="mt-2 flex items-center gap-3 rounded-2xl border border-black/8 bg-white px-3.5 py-3 hover:bg-zinc-50"
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-orange-400">
        <BarChart3 className="size-[22px]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-semibold">Standards</span>
        <span className="truncate text-xs text-muted-foreground">Your jumps vs. {STANDARDS.athletes.toLocaleString()} athletes</span>
      </span>
      <ChevronRight className="size-4 text-zinc-400" />
    </Link>
  );
}

function useAddClips() {
  const navigate = useNavigate();
  const busy = useRef(false);
  const mounted = useRef(false);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<{ file: File; url: string; choose: (choice: TrimRange | undefined | null) => void }>();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Opens the trimmer for one picked video; Skip resolves undefined, Cancel null. */
  function askTrim(file: File) {
    return new Promise<TrimRange | undefined | null>((resolve) => {
      const url = URL.createObjectURL(file);
      setPicked({
        file, url,
        choose: (choice) => {
          URL.revokeObjectURL(url);
          setPicked(undefined);
          resolve(choice);
        },
      });
    });
  }

  async function onFiles(files: File[]) {
    if (!files.length || busy.current) return;
    busy.current = true;
    setAdding(true);
    const batchId = crypto.randomUUID();
    const context = { batchId, storage: isCloudBacked ? "cloud" : "browser" };
    let added = 0;
    let lastClip: Clip | undefined;
    logUpload("selection received", { ...context, files: files.length });
    try {
      // One video: offer to trim it first. Several: add them whole, trim later from the menu.
      let trim: TrimRange | undefined;
      if (files.length === 1) {
        const choice = await askTrim(files[0]);
        if (choice === null) {
          logUpload("selection cancelled", context);
          return;
        }
        trim = choice;
        logUpload(trim ? "trim chosen" : "trim skipped", {
          ...context, duration: trim ? Math.round((trim.end - trim.start) * 1000) / 1000 : undefined,
        });
      }
      for (const [index, file] of files.entries()) {
        const started = performance.now();
        const details = { ...context, fileNumber: index + 1, bytes: file.size, type: file.type };
        logUpload("adding clip", details);
        try {
          const toastId = `prepare-${batchId}-${index}`;
          let shown = -1;
          try {
            lastClip = await store.createClip(file, {
              trim,
              onProgress: (fraction) => {
                const percent = Math.floor(fraction * 10) * 10;
                if (percent === shown) return;
                shown = percent;
                const verb = trim ? "Trimming and compressing" : "Compressing";
                toast.loading(`${verb} ${files.length > 1 ? `video ${index + 1} of ${files.length}` : "video"}… ${percent}%`, {
                  id: toastId,
                  description: "This makes uploads faster and saves space.",
                });
              },
            });
          } finally {
            toast.dismiss(toastId);
          }
          added += 1;
          logUpload("clip added", {
            ...details, clipId: lastClip.id, videoStatus: lastClip.videoStatus,
            elapsedMs: Math.round(performance.now() - started),
          });
        } catch (error) {
          const failure = describeUploadError(error);
          logUpload("add failed", {
            ...details, ...failure, elapsedMs: Math.round(performance.now() - started),
          }, "error");
          toast.error(`Couldn't add ${file.name}`, {
            description: failure.reason ?? "Check your device storage and try again.",
        });
        }
      }
      const failed = files.length - added;
      logUpload("selection processed", { ...context, added, failed });
      if (files.length === 1 && lastClip && mounted.current) {
        navigate(`/clip/${lastClip.id}`);
      } else if (files.length > 1) {
        toast(`${added} of ${files.length} videos added`, {
          description: failed ? `${plural(failed, "video")} couldn't be added.` : undefined,
        });
      }
    } finally {
      busy.current = false;
      if (mounted.current) setAdding(false);
    }
  }

  const trimmer = picked
    ? <NewVideoTrimmer key={picked.url} file={picked.file} url={picked.url} onChoice={picked.choose} />
    : null;
  return { onFiles, adding, trimmer };
}

function groupByDay(clips: Clip[]) {
  const days = new Map<string, Clip[]>();
  for (const c of clips) {
    const list = days.get(c.day) ?? [];
    list.push(c);
    days.set(c.day, list);
  }
  return [...days.entries()].sort(([a], [b]) => (a < b ? 1 : -1));
}

// On touch screens the tap that picks a menu item can land on the row
// underneath once the menu closes. Ignore clicks briefly after any menu closes.
let lastMenuClose = -Infinity;
function noteMenu(open: boolean) {
  if (!open) lastMenuClose = performance.now();
}
function swallowGhostClick(e: MouseEvent) {
  // Never the file picker a menu item opened on purpose.
  if (e.target instanceof HTMLInputElement && e.target.type === "file") return;
  if (performance.now() - lastMenuClose < 450) {
    e.preventDefault();
    e.stopPropagation();
  }
}

const ICON_BTN = cn(
  buttonVariants({ variant: "ghost", size: "icon" }),
  "size-11 rounded-full text-zinc-700 data-[state=open]:bg-zinc-200",
);

function AddClipButton({ onFiles, adding }: UploaderProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={adding}
        onClick={() => input.current?.click()}
        className="flex w-full items-center gap-3 rounded-2xl border-[1.5px] border-dashed border-black/25 bg-white/60 px-3.5 py-3 text-left transition-colors hover:border-black/40 hover:bg-white"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-zinc-950 text-white">
          <Plus className="size-[22px]" strokeWidth={2.2} />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-[15px] font-semibold">
            {adding ? "Adding videos…" : "Add clips to today"}
          </span>
          <span className="text-xs text-muted-foreground">Record or pick videos</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="video/*,.mp4,.m4v,.mov,.webm"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          onFiles(files);
        }}
      />
    </>
  );
}

function ClipRow({
  clip,
  onShare,
  onExercise,
  onShowcase,
  onDelete,
}: {
  clip: Clip;
  onShare: () => void;
  onExercise: () => void;
  onShowcase: () => void;
  onDelete: () => void;
}) {
  const unit = useUnit();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const load = store.requestPoster;
    if (!load || clip.poster || !row.current || clip.videoStatus !== "ready") return;
    const request = () => load.call(store, clip.id);
    if (!("IntersectionObserver" in window)) { request(); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        request();
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [clip]);
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const openedByHold = useRef(false);
  function cancelHold() {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }
  useEffect(() => cancelHold, []);
  const picker = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const failed = clip.videoStatus === "failed";
  const hasLocalVideo = failed && store.hasLocalVideo(clip.id);

  async function retry(file?: File) {
    try {
      if (!(await store.retryUpload(clip.id, file))) picker.current?.click();
    } catch (error) {
      const details = describeUploadError(error);
      logUpload("retry could not start", { clipId: clip.id, ...details }, "error");
      toast.error("Couldn't retry the upload", {
        description: details.reason ?? "Check your connection and try again.",
      });
    }
  }

  return (
    <div ref={row}
      onPointerDown={e => {
        cancelHold();
        openedByHold.current = false;
        if (!e.isPrimary || e.button !== 0 || !(e.target as Element).closest("a")) return;
        hold.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
          hold.current = null;
          openedByHold.current = true;
          onExercise();
        }, 500) };
      }}
      onPointerMove={e => { if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 9) cancelHold(); }}
      onPointerUp={cancelHold} onPointerCancel={cancelHold} onPointerLeave={cancelHold}
      onContextMenu={e => {
        if (!(e.target as Element).closest("a")) return;
        e.preventDefault(); cancelHold(); openedByHold.current = true; onExercise();
      }}
      onClickCapture={e => { if (openedByHold.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); openedByHold.current = false; } }}
      className="select-none [-webkit-touch-callout:none] flex items-center gap-1.5 pr-1.5 has-[[data-state=open]]:bg-zinc-50">
      {failed && (
        <input
          ref={picker}
          type="file"
          accept="video/*,.mp4,.m4v,.mov,.webm"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) retry(f);
          }}
        />
      )}
      <ClipRowLink clip={clip} unit={unit} to={`/clip/${clip.id}`} />
      <DropdownMenu onOpenChange={noteMenu}>
        <DropdownMenuTrigger aria-label="More actions" className={ICON_BTN}>
          <MoreHorizontal className="size-[18px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
          {failed && (
            <>
              <DropdownMenuItem
                className="h-11 rounded-lg px-2.5 text-sm font-medium"
                onSelect={() =>
                  // Open the picker inside the tap when there's no copy here;
                  // phones block file pickers opened later.
                  hasLocalVideo ? retry() : picker.current?.click()
                }
              >
                <RotateCw className="size-[17px]" />
                {hasLocalVideo ? "Retry upload" : "Re-add video…"}
              </DropdownMenuItem>
              {hasLocalVideo && (
                <DropdownMenuItem
                  className="h-11 rounded-lg px-2.5 text-sm font-medium"
                  onSelect={() => picker.current?.click()}
                >
                  <Plus className="size-[17px]" />
                  Choose another video…
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator className="mx-1.5" />
            </>
          )}
          <DropdownMenuItem className="h-11 rounded-lg px-2.5 text-sm font-medium" onSelect={onExercise}>
            <Tags className="size-[17px]" /> Change exercise…
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            disabled={failed}
            onSelect={() => navigate(`/clip/${clip.id}/trim`)}
          >
            <Scissors className="size-[17px]" /> Trim video…
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            onSelect={() => {
              void store.updateClip(clip.id, { starred: !clip.starred })
                .catch(() => toast.error("Couldn't save your changes"));
            }}
          >
            <Star
              className={cn(
                "size-[17px]",
                clip.starred && "fill-orange-700 text-orange-700",
              )}
            />
            {clip.starred ? "Unstar" : "Star"}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            onSelect={onShare}
          >
            <Share className="size-[17px]" />
            Share…
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            disabled={clip.videoStatus !== "ready"}
            onSelect={onShowcase}
          >
            <Sparkles className="size-[17px]" />
            Add to showcase…
          </DropdownMenuItem>
          <DropdownMenuSeparator className="mx-1.5" />
          <DropdownMenuItem
            variant="destructive"
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            onSelect={onDelete}
          >
            <Trash2 className="size-[17px]" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function Library() {
  const { feed, failed, loading, loadOlder, retry } = useLibraryFeed();
  const clips = feed?.clips;
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    if (!button || !feed?.olderDay || loading || failed || !("IntersectionObserver" in window)) return;
    // Keep short libraries bounded until the user scrolls or chooses the button.
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && window.scrollY > 0) loadOlder();
    });
    const onScroll = () => {
      if (window.scrollY > 0 && button.getBoundingClientRect().top <= window.innerHeight + 100) loadOlder();
    };
    observer.observe(button);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", onScroll); };
  }, [feed?.olderDay, loading, failed, loadOlder]);
  const online = useOnline();
  const uploader = useAddClips();
  const [exerciseClip, setExerciseClip] = useState<Clip | null>(null);
  const [sharing, setSharing] = useState<Clip | null>(null);
  const [sharingDay, setSharingDay] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Clip | null>(null);
  const [showcasing, setShowcasing] = useState<Clip | null>(null);
  const showcase = useShowcase();
  const { trimmer, ...addClips } = uploader;

  if (trimmer) return trimmer;

  const retryButton = <button type="button" className="my-4 rounded-xl border bg-white px-4 py-3 text-sm" onClick={retry}>
    Couldn’t refresh your library · Retry
  </button>;
  if (clips === undefined && failed) return <Page className="pt-6"><AddClipButton {...addClips} />{retryButton}</Page>;
  if (clips === undefined) {
    return (
      <Page>
        <div className="space-y-4 pt-6">
          <Skeleton className="h-9 w-40 bg-black/5" />
          <Skeleton className="h-20 w-full rounded-2xl bg-black/5" />
          <Skeleton className="h-64 w-full rounded-2xl bg-black/5" />
        </div>
      </Page>
    );
  }

  // First run: keep the original landing page as the empty state.
  // A showcase alone still needs the library page, which links to it.
  if (clips.length === 0 && !feed?.olderDay && !failed && !showcase?.length) return <Home {...addClips} />;

  const today = localDay();
  const days = groupByDay(clips);
  if (!days.some(([d]) => d === today)) days.unshift([today, []]);

  return (
    <Page>
      <header className="flex items-end justify-between gap-3 pb-3 pt-5">
        <div className="flex flex-col gap-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.24em] text-muted-foreground">
            VertLab
          </p>
          <h1 className="text-[30px] font-semibold leading-none tracking-tight">
            Library
          </h1>
        </div>
        <Link to="/settings" aria-label="Settings" className={cn(ICON_BTN, "-mr-1.5")}>
          <Settings className="size-[21px]" />
        </Link>
      </header>

      <ShowcaseLink clips={showcase} />
      <StandardsLink />

      {isCloudBacked && !online && (
        <p role="status" className="px-1 pt-2 text-sm text-muted-foreground">
          You're offline. Videos saved on this device will sync when you're back online.
        </p>
      )}

      <div className="flex flex-col gap-[18px] pt-2" onClickCapture={swallowGhostClick}>
        {days.map(([day, dayClips]) => (
          <section key={day} className="flex flex-col gap-2">
            <div className="flex items-center justify-between pt-2.5">
              <h2 className="text-[13px] font-semibold">{dayHeading(day)}</h2>
              <div className="flex items-center gap-1">
                <span className="text-xs text-muted-foreground">
                  {plural(dayClips.length, "jump")}
                </span>
                {dayClips.length > 0 && !loading && !failed && (
                  <DropdownMenu onOpenChange={noteMenu}>
                    <DropdownMenuTrigger
                      aria-label="Day actions"
                      className={cn(ICON_BTN, "-mr-1.5 size-9")}
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
                      <DropdownMenuItem
                        className="h-11 rounded-lg px-2.5 text-sm font-medium"
                        onSelect={() => setSharingDay(day)}
                      >
                        <Share className="size-[17px]" />
                        Share day…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
            {day === today && <AddClipButton {...addClips} />}
            {dayClips.length > 0 && (
              <ListCard>
                {dayClips.map((c) => (
                  <ClipRow
                    key={c.id}
                    clip={c}
                    onShare={() => setSharing(c)}
                    onExercise={() => setExerciseClip(c)}
                    onShowcase={() => setShowcasing(c)}
                    onDelete={() => setDeleting(c)}
                  />
                ))}
              </ListCard>
            )}
          </section>
        ))}
      </div>

      {failed ? retryButton : feed?.olderDay && (
        <button ref={more} type="button" disabled={loading} onClick={loadOlder}
          className="mt-4 w-full rounded-xl border bg-white px-4 py-3 text-sm font-medium">
          {loading ? "Loading older sessions…" : "Load older sessions"}
        </button>
      )}

      {exerciseClip && <ExercisePicker clip={exerciseClip} clips={clips} close={() => setExerciseClip(null)} />}
      <ShareClipDrawer
        clip={clips.find((clip) => clip.id === sharing?.id) ?? null}
        open={!!sharing}
        onOpenChange={(o) => !o && setSharing(null)}
      />
      <ShareDayDrawer
        day={sharingDay}
        clips={clips.filter((c) => c.day === sharingDay)}
        open={!!sharingDay}
        onOpenChange={(o) => !o && setSharingDay(null)}
      />
      <ShowcaseDrawer
        clip={showcasing}
        open={!!showcasing}
        onOpenChange={(o) => !o && setShowcasing(null)}
      />
      <DeleteClipDialog
        clip={deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
      />
    </Page>
  );
}
