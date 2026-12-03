// Supabase implementation of ClipStore. Schema, RLS and the share-view
// function live in supabase/; see plans/2-clip-library-and-sharing.md.
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";
import type { ClipSummary } from "../metrics";
import type {
  Clip,
  ClipPatch,
  LibraryPage,
  ClipStore,
  CreateClipOptions,
  Share,
  SharedView,
  ShowcaseOptions,
  StorageUsage,
  LastWeight,
} from "./types";
import { getAuth, subscribeAuth } from "../auth";
import { changeJob, getJob, getJobVideo, listJobs, type ClipJob, type PendingVideo } from "./clip-outbox";
import { clearPreviews } from "../frame-preview-cache";
import { prepareVideo } from "../compress";
import { holdWakeLock } from "../wake-lock";
import { backgroundUploadAvailable, startBackgroundUpload, stopBackgroundUploads } from "./background-upload";
import { shiftKeyframes, trimVideo, type TrimRange } from "../trim";
import { readRecent, saveRecent } from "./library-cache";
import { recentLibraryStart } from "./library-dates";
import { newLocalClip } from "./local-store";
import {
  describeUploadError,
  logUpload,
  STORAGE_LIMIT_MESSAGE,
  validateVideo,
  videoExtension,
  VideoUploadError,
} from "./upload";

const BUCKET = "clips";
const SIGNED_URL_SECONDS = 60 * 60;
const RESUMABLE_THRESHOLD_BYTES = 6 * 1024 * 1024;
const MAX_UPLOAD_FAILURES = 5;

function afterSyncFailure(current: ClipJob, attempted: ClipJob, transient: boolean, counts: boolean): ClipJob {
  const advanced = (current.video?.confirmedBytes ?? 0) > (attempted.video?.confirmedBytes ?? 0);
  const previous = advanced ? 0 : current.consecutiveFailures ?? 0;
  // Being offline or switching apps mid-upload isn't a reason to give up on a video.
  const failures = navigator.onLine && counts ? previous + 1 : previous;
  const failed = !transient || (!!current.video && failures >= MAX_UPLOAD_FAILURES);
  const delay = Math.min(60_000, 5_000 * 2 ** Math.max(0, Math.min(4, failures - 1)));
  return {
    ...current, failed, consecutiveFailures: failures,
    retryAt: failed ? undefined : Date.now() + delay,
    video: current.video && { ...current.video, uploading: false },
  };
}

function checkCloudError(result: { error: object | null; status: number }) {
  if (result.error) throw Object.assign(result.error, { status: result.status });
}

function shouldRetry(error: unknown, status?: number) {
  return status === undefined
    ? !(error instanceof VideoUploadError)
    : status >= 500 || [0, 401, 408, 409, 423, 429].includes(status);
}

interface ClipRow {
  id: string;
  user_id: string;
  created_at: string;
  day: string;
  title: string;
  mode: string;
  keyframes: number[];
  fps: number | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  summary: ClipSummary | null;
  starred: boolean;
  poster: string | null;
  video_path: string | null;
  collection?: "library" | "showcase";
  showcase_kind?: "mine" | "reference" | null;
  credit?: string | null;
  source_clip_id?: string | null;
  weight?: number | null;
  weight_unit?: "lb" | "kg" | null;
}

interface ShareRow {
  id: string;
  token: string;
  kind: "clip" | "day";
  day: string | null;
  created_at: string;
  share_clips?: { clip_id: string; position: number }[];
}

const CLIP_COLUMNS =
  "id, user_id, created_at, day, title, mode, keyframes, fps, duration, width, height, summary, starred, poster, video_path, collection, showcase_kind, credit, source_clip_id, weight, weight_unit";

const LIST_COLUMNS = "id, created_at, updated_at, day, title, mode, keyframes, fps, duration, width, height, summary, starred, video_path, collection, showcase_kind, credit, source_clip_id, weight, weight_unit";

/** Clip fields whose column name differs. */
const COLUMN_NAMES: Record<string, string> = { showcaseKind: "showcase_kind", weightUnit: "weight_unit" };

function toColumns(patch: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(patch).map(([key, value]) =>
    [COLUMN_NAMES[key] ?? key, key === "credit" ? (value as string)?.trim() || null : value]));
}

function inLibrary(clip: Clip) {
  return clip.collection !== "showcase";
}

function videoPath(userId: string, clipId: string, file: File) {
  return `${userId}/${clipId}/video.${videoExtension(file) ?? "mp4"}`;
}

export class SupabaseClipStore implements ClipStore {
  private listeners = new Set<() => void>();
  private userId: string | undefined;
  private localVideoIds = new Set<string>();
  private cloudClips = new Map<string, Clip>();
  private pages = new Map<string, Promise<LibraryPage>>();
  private posterCache = new Map<string, string | null>();
  private posterVersions = new Map<string, string>();
  private posterQueue = new Set<string>();
  private posterTimer?: number;
  private libraryLoaded = false;
  private libraryRequest?: Promise<void>;
  private libraryRevision = 0;
  private activeUpload?: { id: string; scope: string; controller: AbortController; videoId?: string };
  /** Set on returning to the app, so waiting retries start right away. */
  private retryNow = false;
  private hiddenAt = -Infinity;
  private syncController?: AbortController;
  private syncTimer?: number;
  private syncRequested = false;
  private syncDue = Infinity;
  private signedUrls = new Map<string, { url: string; expires: number }>();
  private channel = typeof BroadcastChannel === "undefined"
    ? undefined
    : new BroadcastChannel("vertlab-cloud-outbox");

  constructor(
    private sb: SupabaseClient,
    private url: string,
    private anonKey: string,
  ) {
    const resume = () => {
      this.scheduleSync();
      this.invalidateLibrary();
      this.emit();
    };
    const accountChanged = () => {
      const auth = getAuth();
      const userId = auth.status === "signed-in" ? auth.userId : undefined;
      if (userId === this.userId) return;
      this.syncController?.abort();
      this.userId = userId;
      this.localVideoIds.clear();
      this.cloudClips.clear();
      this.posterCache.clear();
      this.posterQueue.clear();
      this.posterVersions.clear();
      this.libraryLoaded = false;
      this.libraryRevision++;
      this.libraryRequest = undefined;
      this.signedUrls.clear();
      resume();
      if (userId) {
        window.setTimeout(() => {
          if (this.userId === userId) void this.sweepOrphanVideos().catch(() => {});
        }, 30_000);
      }
    };
    subscribeAuth(accountChanged);
    this.channel?.addEventListener("message", ({ data }) => {
      if (!this.userId || data?.scope !== this.scope(this.userId)) return;
      if (data.deletedId) this.cancelUpload(data.scope, data.deletedId);
      if (data.runSync) this.scheduleSync();
      else if (!data.progress) this.invalidateLibrary();
      this.emit();
    });
    window.addEventListener("online", resume);
    window.addEventListener("offline", () => this.emit());
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        this.retryNow = true;
        resume();
      } else {
        this.hiddenAt = performance.now();
        void this.handOffUpload().catch((error) =>
          logUpload("background upload unavailable", describeUploadError(error), "warn"));
      }
    });
    accountChanged();
  }

  /** Device account for the outbox. Supabase verifies the session for cloud I/O. */
  private localUser() {
    if (!this.userId) throw new Error("Not signed in");
    return this.userId;
  }

  private scope(userId: string) {
    return `${this.url}|${userId}`;
  }

  private async accessToken(userId: string) {
    const { data, error } = await this.sb.auth.getSession();
    if (error) throw error;
    if (this.userId !== userId || data.session?.user.id !== userId) {
      throw Object.assign(new Error("Sign in to sync"), { status: 401 });
    }
    return data.session.access_token;
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  private changed(scope: string, runSync = false, deletedId?: string) {
    this.emit();
    this.channel?.postMessage({ scope, runSync, deletedId });
    if (runSync) this.scheduleSync();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private toClip(r: ClipRow): Clip {
    return {
      id: r.id,
      createdAt: Date.parse(r.created_at),
      day: r.day,
      title: r.title,
      mode: r.mode,
      keyframes: r.keyframes ?? [],
      fps: r.fps ?? undefined,
      duration: r.duration ?? undefined,
      width: r.width ?? undefined,
      height: r.height ?? undefined,
      summary: r.summary,
      starred: r.starred,
      poster: r.poster ?? undefined,
      videoStatus: r.video_path ? "ready" : "failed",
      ...(r.weight != null && r.weight_unit ? { weight: Number(r.weight), weightUnit: r.weight_unit } : {}),
      ...(r.collection === "showcase" ? {
        collection: "showcase" as const,
        showcaseKind: r.showcase_kind ?? "mine",
        credit: r.credit ?? undefined,
        sourceClipId: r.source_clip_id ?? undefined,
      } : {}),
    };
  }

  private invalidateLibrary() {
    this.pages.clear();
    this.libraryLoaded = false;
    this.libraryRevision++;
    this.libraryRequest = undefined;
  }

  private refreshLibrary() {
    const userId = this.userId;
    if (!userId || !navigator.onLine) return;
    if (this.libraryRequest) return this.libraryRequest;
    const revision = this.libraryRevision;
    const request = (async () => {
      const { data, error } = await this.sb.from("clips").select(CLIP_COLUMNS)
        .eq("user_id", userId).order("created_at", { ascending: false });
      if (error) throw error;
      if (this.userId !== userId || revision !== this.libraryRevision) return;
      this.cloudClips = new Map((data as ClipRow[]).map((row) => [row.id, this.toClip(row)]));
      this.libraryLoaded = true;
    })().catch((error) => {
      logUpload("cloud library unavailable", describeUploadError(error), "warn");
    }).finally(() => {
      if (this.libraryRequest === request) this.libraryRequest = undefined;
    });
    this.libraryRequest = request;
    return request;
  }

  private localClip(job: ClipJob): Clip | undefined {
    if (job.deletePaths || !job.clip) return undefined;
    let videoStatus = job.clip.videoStatus;
    if (job.video) {
      videoStatus = job.video.uploading && navigator.onLine ? "uploading" : job.retryAt ? "retrying" : "queued";
      if (job.failed) videoStatus = "failed";
    }
    const clip = job.create ? job.clip : this.cloudClips.get(job.id) ?? job.clip;
    const bytes = job.video?.confirmedBytes;
    const uploadPercent = bytes !== undefined && job.video?.size
      ? Math.floor(100 * bytes / job.video.size) : undefined;
    return { ...clip, ...job.patch, videoStatus, uploadPercent };
  }

  private async fetchPage(userId: string, from: string, before?: string): Promise<LibraryPage> {
    const revision = this.libraryRevision;
    const rows: Clip[] = [];
    // A day can exceed the API row cap; finish the range before exposing it.
    const batch = 250;
    for (let offset = 0; ; offset += batch) {
      let query = this.sb.from("clips").select(LIST_COLUMNS)
        .eq("user_id", userId).eq("collection", "library").gte("day", from);
      if (before) query = query.lt("day", before);
      const { data, error } = await query.order("day", { ascending: false })
        .order("created_at", { ascending: false }).order("id").range(offset, offset + batch - 1);
      if (error) throw error;
      for (const row of data) {
        if (revision === this.libraryRevision && this.userId === userId) {
          if (this.posterVersions.get(row.id) !== row.updated_at) this.posterCache.delete(row.id);
          this.posterVersions.set(row.id, row.updated_at);
        }
        rows.push(this.toClip(row as unknown as ClipRow));
      }
      if (data.length < batch) break;
    }
    const { data, error } = await this.sb.from("clips").select("day")
      .eq("user_id", userId).eq("collection", "library").lt("day", from).order("day", { ascending: false }).limit(1);
    if (error) throw error;
    return { clips: rows, olderDay: data[0]?.day };
  }

  private async withPending(userId: string, page: LibraryPage, from: string, before?: string) {
    const clips = new Map(page.clips.map(c => [c.id, c]));
    let olderDay = page.olderDay;
    const jobs = await listJobs(this.scope(userId));
    if (this.userId !== userId) return { clips: [] };
    this.localVideoIds = new Set(jobs.filter(j => j.video && !j.video.missing).map(j => j.id));
    for (const job of jobs) {
      const clip = this.localClip(job);
      if (!clip || !inLibrary(clip)) clips.delete(job.id);
      else if (clip.day >= from && (!before || clip.day < before)) clips.set(job.id, clip);
      else if (clip.day < from && (!olderDay || clip.day > olderDay)) olderDay = clip.day;
    }
    return { clips: [...clips.values()].map(c => c.poster || !this.posterCache.get(c.id)
      ? c : { ...c, poster: this.posterCache.get(c.id)! }), olderDay };
  }

  async cachedLibraryPage(from: string) {
    const userId = this.localUser();
    const saved = await readRecent(this.scope(userId), from).catch(() => undefined);
    const page = await this.withPending(userId, saved ?? { clips: [] }, from);
    return saved || page.clips.length || page.olderDay ? page : undefined;
  }

  async libraryPage(from: string, before?: string) {
    const userId = this.localUser();
    const key = from + "/" + (before ?? "");
    let request = this.pages.get(key);
    if (!request) {
      const revision = this.libraryRevision;
      request = this.fetchPage(userId, from, before).then(page => {
        if (!before && this.userId === userId && revision === this.libraryRevision) {
          void saveRecent(this.scope(userId), from, page).catch(() => {});
        }
        return page;
      });
      this.pages.set(key, request);
    }
    try {
      return await this.withPending(userId, await request, from, before);
    } catch (error) {
      if (this.pages.get(key) === request) this.pages.delete(key);
      throw error;
    }
  }

  requestPoster(id: string) {
    if (!this.userId || this.posterCache.has(id) || !navigator.onLine) return;
    this.posterQueue.add(id);
    if (this.posterTimer !== undefined) return;
    this.posterTimer = window.setTimeout(async () => {
      this.posterTimer = undefined;
      const userId = this.userId;
      const revision = this.libraryRevision;
      const ids = [...this.posterQueue];
      this.posterQueue.clear();
      if (!userId) return;
      for (let i = 0; i < ids.length; i += 30) {
        const { data, error } = await this.sb.from("clips").select("id,poster")
          .eq("user_id", userId).in("id", ids.slice(i, i + 30));
        if (error || this.userId !== userId || revision !== this.libraryRevision) return;
        for (const id of ids.slice(i, i + 30)) this.posterCache.set(id, null);
        for (const row of data) this.posterCache.set(row.id, row.poster);
      }
      this.emit();
    }, 20);
  }

  async listClips() {
    // Settings and the accuracy tool explicitly request the full library.
    if (!this.libraryLoaded) await this.refreshLibrary();
    const userId = this.localUser();
    const jobs = await listJobs(this.scope(userId)).catch((error) => {
      logUpload("local library unavailable", describeUploadError(error), "warn");
      return [] as ClipJob[];
    });
    if (this.userId !== userId) return [];
    this.localVideoIds = new Set(jobs.filter((job) => job.video && !job.video.missing).map((job) => job.id));
    const clips = new Map(this.cloudClips);
    for (const job of jobs) {
      const clip = this.localClip(job);
      if (clip) clips.set(job.id, clip);
      else if (job.deletePaths) clips.delete(job.id);
    }
    return [...clips.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  async getClip(id: string) {
    const userId = this.localUser();
    const job = await getJob(this.scope(userId), id).catch(() => undefined);
    if (this.userId !== userId) return undefined;
    if (job) {
      if (job.video && !job.video.missing) this.localVideoIds.add(id);
      return this.localClip(job);
    }
    const cached = this.cloudClips.get(id);
    if (cached && this.libraryLoaded) return cached;
    if (!navigator.onLine) {
      const recent = await this.cachedLibraryPage(recentLibraryStart());
      return cached ?? recent?.clips.find(clip => clip.id === id);
    }
    const { data, error } = await this.sb.from("clips").select(CLIP_COLUMNS)
      .eq("user_id", userId).eq("id", id).maybeSingle();
    if (error) throw error;
    return this.userId === userId && data ? this.toClip(data as ClipRow) : undefined;
  }

  private videoFor(userId: string, clipId: string, file: File, contentType: string, path?: string): PendingVideo {
    return {
      id: crypto.randomUUID(),
      size: file.size,
      contentType,
      path: path ?? videoPath(userId, clipId, file),
    };
  }

  /** Refuses a video that would take the account past its quota. Skipped offline. */
  private async checkQuota(file: File) {
    const usage = await this.storageUsage();
    if (!usage?.quota) return;
    const pending = await this.pendingStorageUsage().catch(() => ({ bytes: 0 }));
    if (usage.bytes + pending.bytes + file.size > usage.quota) {
      throw new VideoUploadError("storage limit", STORAGE_LIMIT_MESSAGE);
    }
  }

  async createClip(original: File, options?: CreateClipOptions): Promise<Clip> {
    validateVideo(original);
    // Compressing first also lets a video over the upload limit fit under it.
    const release = holdWakeLock();
    const file = await prepareVideo(original, options).finally(release);
    const contentType = validateVideo(file, true);
    await this.checkQuota(file);
    const userId = this.localUser();
    const scope = this.scope(userId);
    const clip = newLocalClip(file, "queued");
    await changeJob(scope, clip.id, () => ({
      id: clip.id, scope, clip, create: true, revision: crypto.randomUUID(),
      queuedAt: clip.createdAt, video: this.videoFor(userId, clip.id, file, contentType),
    }), file);
    if (this.userId === userId) this.localVideoIds.add(clip.id);
    logUpload("saved on device", { clipId: clip.id, bytes: file.size });
    this.changed(scope, true);
    return clip;
  }

  async storageUsage(): Promise<StorageUsage | null> {
    if (!navigator.onLine) return null;
    const [{ data, error }, quota] = await Promise.all([
      this.sb.rpc("storage_usage"),
      this.sb.rpc("storage_quota"),
    ]);
    if (error) {
      console.warn("[vertlab] storage usage unavailable", error);
      return null;
    }
    const row = (data as { bytes: number | string; videos: number | string }[])[0];
    return {
      bytes: Number(row?.bytes ?? 0),
      videos: Number(row?.videos ?? 0),
      // Older databases have no quota function; treat that as no limit.
      ...(quota.error || quota.data == null ? {} : { quota: Number(quota.data) }),
    };
  }

  /**
   * Removes this account's video files that no clip uses, at most once a week
   * per device. Files still queued on this device are never touched.
   */
  async sweepOrphanVideos() {
    const userId = this.userId;
    if (!userId || !navigator.onLine) return;
    const key = `vertlab.orphanSweep.${userId}`;
    try {
      if (Date.now() - Number(localStorage.getItem(key) ?? 0) < 7 * 24 * 3600_000) return;
      localStorage.setItem(key, String(Date.now()));
    } catch {
      return;
    }
    const { data, error } = await this.sb.rpc("orphan_videos");
    if (error || this.userId !== userId) return;
    const queued = new Set((await listJobs(this.scope(userId))).flatMap((job) =>
      [job.video?.path, ...(job.deletePaths ?? [])].filter(Boolean) as string[]));
    const paths = (data as { name: string }[]).map((row) => row.name).filter((p) => !queued.has(p));
    if (!paths.length) return;
    const removed = await this.sb.storage.from(BUCKET).remove(paths);
    logUpload("orphan videos removed", { count: paths.length, failed: !!removed.error });
  }

  /** Deletes the account, its videos and everything queued on this device, then signs out. */
  async deleteAccount() {
    const userId = this.localUser();
    const scope = this.scope(userId);
    this.syncController?.abort();
    const { error } = await this.sb.functions.invoke("delete-account", { method: "POST" });
    if (error) throw error;
    for (const job of await listJobs(scope).catch(() => [] as ClipJob[])) {
      await changeJob(scope, job.id, () => undefined).catch(() => {});
      void clearPreviews(job.id).catch(() => {});
    }
    await this.sb.auth.signOut({ scope: "local" });
  }

  async pendingStorageUsage(): Promise<StorageUsage> {
    const userId = this.localUser();
    const jobs = await listJobs(this.scope(userId));
    if (this.userId !== userId) return { bytes: 0, videos: 0 };
    const videos = jobs.flatMap((job) => job.video && !job.video.missing ? [job.video] : []);
    return { bytes: videos.reduce((total, video) => total + video.size, 0), videos: videos.length };
  }

  hasLocalVideo(clipId: string) {
    return this.localVideoIds.has(clipId);
  }

  async retryUpload(clipId: string, file?: File) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    const clip = await this.getClip(clipId);
    if (!clip) return false;
    const contentType = file ? validateVideo(file, true) : undefined;
    const job = await changeJob(scope, clipId, (current) => {
      if (current?.deletePaths || (!file && (!current?.video || current.video.missing))) return current;
      return {
        id: clipId, scope, clip, queuedAt: Date.now(), ...current,
        revision: crypto.randomUUID(), failed: false, retryAt: undefined, consecutiveFailures: 0,
        video: file && contentType
          ? this.videoFor(userId, clipId, file, contentType, current?.video?.path)
          : current?.video,
      };
    }, file);
    if (!job?.video || job.video.missing) return false;
    if (file) await clearPreviews(clipId).catch(() => {});
    this.localVideoIds.add(clipId);
    this.changed(scope, true);
    return true;
  }

  private scheduleSync(delay = 0) {
    if (!this.userId || !navigator.onLine) return;
    const due = Date.now() + delay;
    if (this.syncDue <= due) return;
    window.clearTimeout(this.syncTimer);
    this.syncDue = due;
    this.syncTimer = window.setTimeout(() => {
      this.syncDue = Infinity;
      this.startSync();
    }, delay);
  }

  private startSync() {
    if (!this.userId || !navigator.onLine) return;
    if (this.syncController) {
      this.syncRequested = true;
      return;
    }
    const userId = this.userId;
    const controller = new AbortController();
    this.syncController = controller;
    const run = () => this.drain(userId, controller.signal);
    // Serialise cloud writes for the same account across open tabs.
    const work = navigator.locks
      ? navigator.locks.request(`vertlab-sync:${this.scope(userId)}`, { signal: controller.signal }, run)
      : run();
    void work.catch((error) => {
      if (!controller.signal.aborted) logUpload("sync unavailable", describeUploadError(error), "warn");
    }).finally(() => {
      this.syncController = undefined;
      if (this.syncRequested) {
        this.syncRequested = false;
        this.scheduleSync();
      }
    });
  }

  private async drain(userId: string, signal: AbortSignal) {
    const scope = this.scope(userId);
    const retryNow = this.retryNow;
    this.retryNow = false;
    if (document.visibilityState === "visible") await this.reclaimBackgroundUploads(scope);
    // Give new work a turn before retrying a previously stalled file.
    const jobs = (await listJobs(scope)).sort((a, b) =>
      Number(!!a.retryAt) - Number(!!b.retryAt) || a.queuedAt - b.queuedAt);
    let nextRetry = Infinity;
    const release = jobs.some(job => job.video && !job.failed) ? holdWakeLock() : undefined;
    try {
      for (const queued of jobs) {
        if (signal.aborted || !navigator.onLine) break;
        const job = await getJob(scope, queued.id);
        if (!job || job.failed) continue;
        if (job.video?.background) continue; // The browser is sending it in the background.
        if (job.retryAt && job.retryAt > Date.now() && !retryNow) {
          nextRetry = Math.min(nextRetry, job.retryAt);
          continue;
        }
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener("abort", abort, { once: true });
        const attemptStarted = performance.now();
        try {
          signal.throwIfAborted();
          const videoId = job.video?.id;
          if (videoId) {
            this.activeUpload = { id: job.id, scope, controller, videoId };
            const started = await changeJob(scope, job.id, current => current?.video?.id === videoId
              ? { ...current, video: { ...current.video, uploading: true } } : current);
            if (!started?.video || started.video.id !== videoId) continue;
            this.notifyProgress(scope);
          }
          await this.accessToken(userId);
          controller.signal.throwIfAborted();
          await this.syncJob(job, userId, controller.signal);
        } catch (error) {
          if (signal.aborted) return;
          if (controller.signal.aborted) continue; // Deleted, or handed to a background upload.
          const details = describeUploadError(error);
          const transient = !navigator.onLine || shouldRetry(error, details.status);
          const counts = document.visibilityState === "visible" && this.hiddenAt < attemptStarted;
          const updated = await changeJob(scope, job.id, current => {
            if (!current || current.video?.id !== job.video?.id ||
                !!current.deletePaths !== !!job.deletePaths) return current;
            if (!job.video && current.revision !== job.revision) return current;
            return afterSyncFailure(current, job, transient, counts);
          });
          if (updated?.retryAt) nextRetry = Math.min(nextRetry, updated.retryAt);
          logUpload("sync failed", { clipId: job.id, retry: !!updated?.retryAt, ...details },
            updated?.failed ? "error" : "warn");
          if (updated?.failed) {
            toast.error(job.video ? `Couldn't upload ${job.clip?.title ?? "video"}` : "Couldn't sync a clip", {
              description: details.reason ?? "Your changes are still saved on this device.",
            });
          }
          this.notifyProgress(scope);
        } finally {
          signal.removeEventListener("abort", abort);
          this.activeUpload = undefined;
        }
      }
    } finally {
      release?.();
    }
    if (Number.isFinite(nextRetry) && !signal.aborted) this.scheduleSync(Math.max(0, nextRetry - Date.now()));
  }

  /**
   * On Android, hands the upload in progress to the service worker when the
   * person leaves the app, so it keeps going in the background.
   */
  private async handOffUpload() {
    const active = this.activeUpload;
    const userId = this.userId;
    if (!active?.videoId || !userId || !backgroundUploadAvailable(this.url)) return;
    const job = await getJob(active.scope, active.id);
    const video = job?.video;
    if (!video || video.id !== active.videoId || video.transferred || video.missing || job.deletePaths) return;
    const [file, accessToken] = await Promise.all([
      getJobVideo(active.scope, active.id, video.id), this.accessToken(userId),
    ]);
    if (!file || document.visibilityState === "visible" || this.activeUpload !== active) return;
    const lease = crypto.randomUUID();
    const handed = await changeJob(active.scope, active.id, current =>
      current?.video?.id === video.id && !current.video.transferred && !current.deletePaths
        ? { ...current, video: { ...current.video, uploading: true, background: { lease } } }
        : current);
    if (handed?.video?.background?.lease !== lease) return;
    active.controller.abort();
    try {
      await startBackgroundUpload({
        scope: active.scope, clipId: active.id, lease, bucket: BUCKET, path: video.path, file,
        contentType: video.contentType, anonKey: this.anonKey, accessToken,
        title: handed.clip?.title ?? "video",
      });
      logUpload("background upload started", { clipId: active.id, bytes: file.size });
    } catch (error) {
      // Give the upload back to the page; it resumes from its last checkpoint.
      await changeJob(active.scope, active.id, current => current?.video?.background?.lease === lease
        ? { ...current, video: { ...current.video, background: undefined, uploading: false } } : current);
      this.scheduleSync();
      throw error;
    }
  }

  /** Takes uploads back from the browser; tus resumes any unfinished one from the server's offset. */
  private async reclaimBackgroundUploads(scope: string) {
    const handed = (await listJobs(scope)).filter(job => job.video?.background);
    if (!handed.length) return;
    // Clear the leases first so a late success can't mark a video the page is sending again.
    for (const job of handed) {
      const latest = await changeJob(scope, job.id, current => current?.video?.background
        ? { ...current, video: { ...current.video, background: undefined, uploading: false } } : current);
      logUpload("background upload returned", {
        clipId: job.id, bytes: latest?.video?.confirmedBytes ?? 0, transferred: !!latest?.video?.transferred,
      });
    }
    await stopBackgroundUploads().catch(() => {});
  }

  private notifyProgress(scope: string) {
    this.emit();
    this.channel?.postMessage({ scope, progress: true });
  }

  private cancelUpload(scope: string, id: string) {
    if (this.activeUpload?.scope === scope && this.activeUpload.id === id) {
      this.activeUpload.controller.abort();
    }
  }

  private async syncJob(job: ClipJob, userId: string, signal: AbortSignal) {
    const { scope, id, video } = job;
    if (job.deletePaths) {
      await this.syncDeletion(job, userId, signal);
      if (!await this.finishJob(job)) return;
      if (this.userId === userId) {
        this.cloudClips.delete(id);
        this.invalidateLibrary();
      }
      this.changed(scope);
      return;
    }
    // A different device can delete a clip while this device is waiting to resume.
    if (video && !job.create && (job.retryAt || video.uploadUrl)) {
      const record = await this.sb.from("clips").select("id")
        .eq("id", id).eq("user_id", userId).abortSignal(signal).maybeSingle();
      checkCloudError(record);
      if (!record.data) {
        await this.removeVideos([video.path]);
        if (!await this.finishJob(job)) return;
        this.cloudClips.delete(id);
        this.invalidateLibrary();
        this.changed(scope);
        return;
      }
    }
    if (job.create && job.clip) {
      const { createdAt, day, title } = job.clip;
      const result = await this.sb.from("clips").upsert({
        id, user_id: userId, created_at: new Date(createdAt).toISOString(), day, title, mode: job.clip.mode,
      }, { onConflict: "id", ignoreDuplicates: true }).abortSignal(signal);
      checkCloudError(result);
      await changeJob(scope, id, (current) => current?.create && !current.deletePaths
        ? { ...current, create: false } : current);
    }
    if (video && !video.transferred) {
      const current = await getJob(scope, id);
      if (!current || current.deletePaths || current.video?.id !== video.id) return;
      const file = await getJobVideo(scope, id, video.id);
      if (!file) {
        const latest = await changeJob(scope, id, (entry) => entry?.video?.id === video.id
          ? { ...entry, video: { ...entry.video, missing: true } } : entry);
        if (latest?.video?.id !== video.id) return;
        this.localVideoIds.delete(id);
        throw new VideoUploadError("missing video", "The browser removed the saved video. Select it again to retry.");
      }
      await this.transfer(job, video, file, userId, signal);
      await changeJob(scope, id, (entry) => entry?.video?.id === video.id
        ? { ...entry, video: { ...entry.video, transferred: true, uploadUrl: undefined } } : entry);
    }
    signal.throwIfAborted();
    const current = await getJob(scope, id);
    if (!current || current.deletePaths || current.video?.id !== video?.id) return;

    // A trimmed video goes to a new path; note the old one to remove once replaced.
    let replaced: string | undefined;
    if (video && !job.create) {
      const before = await this.sb.from("clips").select("video_path")
        .eq("id", id).eq("user_id", userId).abortSignal(signal).maybeSingle();
      checkCloudError(before);
      const old = before.data?.video_path as string | undefined;
      if (old && old !== video.path) replaced = old;
    }
    const patch = toColumns({ ...current.patch, ...(video ? { video_path: video.path } : {}) });
    const query = Object.keys(patch).length
      ? this.sb.from("clips").update(patch).eq("id", id).eq("user_id", userId).select(CLIP_COLUMNS)
      : this.sb.from("clips").select(CLIP_COLUMNS).eq("id", id).eq("user_id", userId);
    const result = await query.abortSignal(signal).maybeSingle();
    checkCloudError(result);
    if (!result.data && video) await this.removeVideos([video.path]);
    // Left behind if this fails; the weekly orphan sweep removes it.
    if (result.data && replaced) await this.removeVideos([replaced]).catch((error) =>
      logUpload("old video not removed", describeUploadError(error), "warn"));
    signal.throwIfAborted();
    if (!await this.finishJob(current)) return; // A newer edit or deletion is pending.
    if (this.userId === userId) {
      if (result.data) this.cloudClips.set(id, this.toClip(result.data as ClipRow));
      else this.cloudClips.delete(id);
      this.invalidateLibrary();
      this.signedUrls.delete(id);
    }
    if (result.data) logUpload("clip synced", { clipId: id });
    this.changed(scope);
  }

  private async finishJob(job: ClipJob) {
    let removed = false;
    await changeJob(job.scope, job.id, current => {
      if (current?.revision !== job.revision) return current;
      removed = true;
      return undefined;
    });
    return removed;
  }

  private async transfer(job: ClipJob, video: PendingVideo, file: Blob, userId: string, signal: AbortSignal) {
    const { id: clipId, scope } = job;
    const { path, contentType } = video;
    const resumable = file.size >= RESUMABLE_THRESHOLD_BYTES;
    logUpload("transfer started", { clipId, bytes: file.size, resumable });
    if (resumable) {
      const { uploadResumableVideo } = await import("./resumable-upload");
      await uploadResumableVideo({
        projectUrl: this.url, anonKey: this.anonKey, bucket: BUCKET,
        clipId, path, file, contentType, signal, uploadUrl: video.uploadUrl,
        getAccessToken: () => this.accessToken(userId),
        saveCheckpoint: async (uploadUrl, confirmedBytes) => {
          const saved = await changeJob(scope, clipId, current => current?.video?.id === video.id
            ? { ...current, video: { ...current.video, uploadUrl, confirmedBytes } } : current);
          if (saved?.video?.id !== video.id) {
            this.cancelUpload(scope, clipId);
            signal.throwIfAborted();
          }
          this.notifyProgress(scope);
        },
      });
    } else {
      signal.throwIfAborted();
      // The storage SDK's upload method does not forward an AbortSignal.
      const token = await this.accessToken(userId);
      const response = await fetch(`${this.url}/storage/v1/object/${BUCKET}/${path}`, {
        method: "POST", body: file,
        headers: { apikey: this.anonKey, Authorization: `Bearer ${token}`,
          "Content-Type": contentType, "x-upsert": "true", "cache-control": "max-age=3600" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw Object.assign(new Error(details.message || "Video upload failed"), {
          status: Number(details.statusCode) || response.status,
        });
      }
    }
  }

  async updateClip(id: string, patch: ClipPatch) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    const clip = await this.getClip(id);
    if (!clip) return;
    const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    await changeJob(scope, id, (current) => current?.deletePaths ? current : ({
      scope, id, clip, queuedAt: Date.now(), ...current, revision: crypto.randomUUID(),
      patch: { ...current?.patch, ...changes },
      failed: current?.video ? current.failed : false,
    }));
    this.changed(scope, true);
  }

  async trimClip(id: string, range: TrimRange, options?: CreateClipOptions) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    const [clip, job] = await Promise.all([this.getClip(id), getJob(scope, id).catch(() => undefined)]);
    if (!clip || job?.deletePaths) throw new Error("This clip isn't in your library.");
    // Cut from the copy on this device when there is one, else stream the cloud copy.
    const local = job?.video ? await getJobVideo(scope, id, job.video.id) : undefined;
    let source: Blob | string | undefined = local;
    if (!source) {
      if (!navigator.onLine) throw new Error("Connect to the internet to trim this clip.");
      const lookup = await this.sb.from("clips").select("video_path")
        .eq("id", id).eq("user_id", userId).maybeSingle();
      checkCloudError(lookup);
      const path = lookup.data?.video_path as string | undefined;
      if (!path) throw new Error("Wait for the video to finish uploading, then try again.");
      const signed = await this.sb.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
      if (signed.error) throw signed.error;
      source = signed.data.signedUrl;
    }
    const file = await trimVideo(source, range, clip.title, options?.onProgress);
    const contentType = validateVideo(file, true);
    // A new path, so the old video keeps playing everywhere until the row points
    // at the new one. The sync removes the old file after that.
    const path = `${userId}/${id}/trim-${crypto.randomUUID().slice(0, 8)}.mp4`;
    const changes = { keyframes: shiftKeyframes(clip.keyframes, range.start), duration: range.end - range.start };
    const saved = await changeJob(scope, id, (current) => current?.deletePaths ? current : {
      id, scope, clip, queuedAt: Date.now(), ...current,
      revision: crypto.randomUUID(), failed: false, retryAt: undefined, consecutiveFailures: 0,
      patch: { ...current?.patch, ...changes },
      video: this.videoFor(userId, id, file, contentType, path),
    }, file);
    if (!saved || saved.deletePaths) throw new Error("This clip isn't in your library.");
    this.cancelUpload(scope, id);
    await clearPreviews(id).catch(() => {});
    if (this.userId === userId) this.localVideoIds.add(id);
    this.signedUrls.delete(id);
    logUpload("trim saved on device", { clipId: id, bytes: file.size });
    this.changed(scope, true);
  }

  async deleteClip(id: string) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    await changeJob(scope, id, (current) => ({
      id, scope, queuedAt: Date.now(), revision: crypto.randomUUID(),
      deletePaths: current?.deletePaths ?? (current?.video ? [current.video.path] : []),
    }));
    this.cancelUpload(scope, id);
    void clearPreviews(id).catch(() => {});
    this.localVideoIds.delete(id);
    this.signedUrls.delete(id);
    this.changed(scope, true, id);
  }

  async listShowcase() {
    const userId = this.localUser();
    const scope = this.scope(userId);
    const [result, jobs] = await Promise.all([
      navigator.onLine
        ? this.sb.from("clips").select(CLIP_COLUMNS).eq("user_id", userId)
          .eq("collection", "showcase").order("created_at", { ascending: false })
        : undefined,
      listJobs(scope).catch(() => [] as ClipJob[]),
    ]);
    if (result?.error) throw result.error;
    if (this.userId !== userId) return [];
    const clips = new Map<string, Clip>();
    for (const row of (result?.data ?? []) as ClipRow[]) {
      const clip = this.toClip(row);
      this.cloudClips.set(clip.id, clip);
      clips.set(clip.id, clip);
    }
    if (!result) {
      for (const clip of this.cloudClips.values()) if (!inLibrary(clip)) clips.set(clip.id, clip);
    }
    // Apply edits and deletions still waiting to sync.
    for (const job of jobs) {
      if (!clips.has(job.id)) continue;
      const clip = this.localClip(job);
      if (clip) clips.set(job.id, clip);
      else clips.delete(job.id);
    }
    return [...clips.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  async copyToShowcase(id: string, { kind, credit }: ShowcaseOptions) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    if (!navigator.onLine) throw new Error("Connect to the internet to add clips to your showcase.");
    // The copy takes the latest edits, including ones still waiting to sync.
    const [source, job] = await Promise.all([this.getClip(id), getJob(scope, id).catch(() => undefined)]);
    if (!source || job?.deletePaths) throw new Error("This clip isn't in your library.");
    if (source.videoStatus !== "ready" || (job?.video && !job.video.transferred)) {
      throw new Error("Wait for the video to finish uploading, then try again.");
    }
    const lookup = await this.sb.from("clips").select("video_path, poster")
      .eq("id", id).eq("user_id", userId).maybeSingle();
    checkCloudError(lookup);
    const from = lookup.data?.video_path as string | undefined;
    if (!from) throw new Error("Wait for the video to finish uploading, then try again.");
    const copyId = crypto.randomUUID();
    const to = `${userId}/${copyId}/${from.split("/").pop()}`;
    const copied = await this.sb.storage.from(BUCKET).copy(from, to);
    if (copied.error) throw copied.error;
    const inserted = await this.sb.from("clips").insert({
      id: copyId, user_id: userId, day: source.day, title: source.title, mode: source.mode,
      keyframes: source.keyframes, fps: source.fps ?? null, duration: source.duration ?? null,
      width: source.width ?? null, height: source.height ?? null, summary: source.summary,
      starred: false, poster: source.poster ?? lookup.data?.poster ?? null, video_path: to,
      collection: "showcase", showcase_kind: kind,
      credit: kind === "reference" ? credit?.trim() || null : null,
      source_clip_id: id,
      weight: source.weight ?? null, weight_unit: source.weight != null ? source.weightUnit ?? null : null,
    }).select(CLIP_COLUMNS).single();
    if (inserted.error) {
      await this.removeVideos([to]).catch(() => {});
      throw inserted.error;
    }
    const clip = this.toClip(inserted.data as ClipRow);
    if (this.userId === userId) {
      this.cloudClips.set(clip.id, clip);
      this.invalidateLibrary();
    }
    logUpload("copied to showcase", { clipId: id, copyId, kind });
    this.changed(scope);
    return clip;
  }

  private async syncDeletion(job: ClipJob, userId: string, signal: AbortSignal) {
    const { id, scope } = job;
    const result = await this.sb.from("clips").select("video_path")
      .eq("id", id).eq("user_id", userId).abortSignal(signal).maybeSingle();
    checkCloudError(result);
    const paths = new Set(job.deletePaths);
    if (result.data?.video_path) paths.add(result.data.video_path);
    if (paths.size !== job.deletePaths?.length) {
      await changeJob(scope, id, (entry) => entry?.deletePaths
        ? { ...entry, deletePaths: [...paths] } : entry);
    }
    const deletion = await this.sb.from("clips").delete()
      .eq("id", id).eq("user_id", userId).abortSignal(signal);
    checkCloudError(deletion);
    if (paths.size) await this.removeVideos([...paths]);
    const empty = await this.emptyShareIds();
    if (empty.length) await this.sb.from("shares").update({ revoked_at: new Date().toISOString() })
      .in("id", empty).abortSignal(signal);
  }

  private async removeVideos(paths: string[]) {
    const { error } = await this.sb.storage.from(BUCKET).remove(paths);
    if (error) throw error;
  }

  private async emptyShareIds(): Promise<string[]> {
    const { data } = await this.sb
      .from("shares")
      .select("id, share_clips(count)")
      .is("revoked_at", null);
    return ((data ?? []) as { id: string; share_clips: { count: number }[] }[])
      .filter((s) => (s.share_clips[0]?.count ?? 0) === 0)
      .map((s) => s.id);
  }

  async getVideoUrl(id: string) {
    const userId = this.localUser();
    const scope = this.scope(userId);
    const job = await getJob(scope, id).catch(() => undefined);
    if (this.userId !== userId || job?.deletePaths) return undefined;
    if (job?.video) {
      const local = await getJobVideo(scope, id, job.video.id);
      if (this.userId !== userId) return undefined;
      if (local) {
        const type = job.video.contentType;
        const playable = type === local.type ? local : local.slice(0, local.size, type);
        return URL.createObjectURL(playable);
      }
    }

    if (!navigator.onLine) return undefined;
    const cached = this.signedUrls.get(id);
    if (cached && cached.expires > Date.now() + 60_000) return cached.url;

    const { data, error: lookupError } = await this.sb.from("clips").select("video_path")
      .eq("id", id).eq("user_id", userId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!data?.video_path || this.userId !== userId) return undefined;
    const { data: signed, error } = await this.sb.storage
      .from(BUCKET)
      .createSignedUrl(data.video_path, SIGNED_URL_SECONDS);
    if (error) throw error;
    if (!signed || this.userId !== userId) return undefined;
    this.signedUrls.set(id, {
      url: signed.signedUrl,
      expires: Date.now() + SIGNED_URL_SECONDS * 1000,
    });
    return signed.signedUrl;
  }

  private toShare(r: ShareRow, clipIds?: string[]): Share {
    return {
      id: r.id,
      token: r.token,
      kind: r.kind,
      day: r.day ?? undefined,
      clipIds:
        clipIds ??
        [...(r.share_clips ?? [])]
          .sort((a, b) => a.position - b.position)
          .map((c) => c.clip_id),
      createdAt: Date.parse(r.created_at),
    };
  }

  async recentCustomModes(): Promise<string[]> {
    const userId = this.localUser();
    const { data, error } = await this.sb.from("clips").select("mode")
      .eq("user_id", userId).like("mode", "custom:%")
      .order("updated_at", { ascending: false }).limit(100);
    if (error) throw error;
    return this.userId === userId ? data.map(row => row.mode) : [];
  }

  async lastWeight(mode: string, excludeId?: string): Promise<LastWeight | undefined> {
    const userId = this.localUser();
    let query = this.sb.from("clips").select("id, created_at, weight, weight_unit")
      .eq("user_id", userId).eq("mode", mode).eq("collection", "library").not("weight", "is", null)
      .order("created_at", { ascending: false }).limit(2);
    if (excludeId) query = query.neq("id", excludeId);
    const { data, error } = await query;
    if (error) throw error;
    if (this.userId !== userId) return undefined;
    const row = data.find(r => r.weight != null && r.weight_unit);
    return row ? { weight: Number(row.weight), unit: row.weight_unit, createdAt: Date.parse(row.created_at) } : undefined;
  }

  async listShares(): Promise<Share[]> {
    await this.accessToken(this.localUser());
    const { data, error } = await this.sb
      .from("shares")
      .select("id, token, kind, day, created_at, share_clips(clip_id, position)")
      .is("revoked_at", null)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data as ShareRow[])
      .map((r) => this.toShare(r))
      .filter((s) => s.clipIds.length > 0);
  }

  async shareClip(clipId: string) {
    await this.accessToken(this.localUser());
    const { data, error } = await this.sb.rpc("share_clip", { p_clip_id: clipId });
    if (error) throw error;
    this.emit();
    return this.toShare(data as ShareRow, [clipId]);
  }

  async shareDay(day: string, clipIds: string[]) {
    await this.accessToken(this.localUser());
    const { data, error } = await this.sb.rpc("share_day", {
      p_day: day,
      p_clip_ids: clipIds,
    });
    if (error) throw error;
    this.emit();
    return this.toShare(data as ShareRow, clipIds);
  }

  async stopSharing(shareId: string) {
    await this.accessToken(this.localUser());
    const { error } = await this.sb
      .from("shares")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", shareId);
    if (error) throw error;
    this.emit();
  }

  /** Works without an account: goes through the public share-view function. */
  async openShare(token: string, day?: string): Promise<SharedView | undefined> {
    const res = await fetch(
      `${this.url}/functions/v1/share-view?${new URLSearchParams(day ? { token, day } : { token })}`,
      { headers: { apikey: this.anonKey, Authorization: `Bearer ${this.anonKey}` } },
    );
    if (!res.ok) return undefined;
    return (await res.json()) as SharedView;
  }
}
