import type { ClipSummary } from "../metrics";

/** A saved, analyzed video. Mirrors the `clips` table in the Supabase plan. */
export interface Clip {
  id: string;
  createdAt: number; // epoch ms
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  title: string;
  mode: string;
  /** Keyframe times in seconds, sorted. */
  keyframes: number[];
  fps?: number;
  duration?: number;
  width?: number;
  height?: number;
  summary: ClipSummary | null;
  starred: boolean;
  /** Small JPEG data URL used for list thumbnails. */
  poster?: string;
  /**
   * Whether the video is stored, waiting in the queue, in transit, or failed.
   */
  videoStatus: "ready" | "queued" | "uploading" | "retrying" | "failed";
  uploadPercent?: number;
  /** Set on clips in the showcase; library clips leave it out. */
  collection?: "showcase";
  /** Showcase only: your own jump, or someone else's kept as a reference. */
  showcaseKind?: ShowcaseKind;
  /** Showcase only: whose jump a reference is. */
  credit?: string;
  /** Showcase only: the library clip it was copied from, while that still exists. */
  sourceClipId?: string;
  /** Load lifted for this jump, in the unit it was entered in. Unset for bodyweight. */
  weight?: number;
  weightUnit?: WeightUnit;
}

export type WeightUnit = "lb" | "kg";

/** The load used on an earlier clip of the same exercise. */
export interface LastWeight {
  weight: number;
  unit: WeightUnit;
  createdAt: number;
}

export type ShowcaseKind = "mine" | "reference";

export interface ShowcaseOptions {
  kind: ShowcaseKind;
  credit?: string;
}

export type ClipPatch = {
  /** Null clears the weight (bodyweight). */
  weight?: number | null;
  weightUnit?: WeightUnit | null;
} & Partial<
  Pick<
    Clip,
    | "mode"
    | "keyframes"
    | "fps"
    | "duration"
    | "width"
    | "height"
    | "summary"
    | "starred"
    | "poster"
    | "showcaseKind"
    | "credit"
  >
>;

export interface CreateClipOptions {
  /** Progress of preparing the video (compression), from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Keep only this part of the video, in seconds. */
  trim?: { start: number; end: number };
}

export interface StorageUsage {
  bytes: number;
  videos: number;
  /** Bytes this account may store in the cloud, when there is a limit. */
  quota?: number;
}

export interface Share {
  id: string;
  token: string;
  kind: "clip" | "day";
  day?: string;
  clipIds: string[];
  createdAt: number;
}

/** What a share link resolves to for an anonymous viewer. */
export interface SharedClip
  extends Pick<
    Clip,
    | "id"
    | "createdAt"
    | "day"
    | "mode"
    | "keyframes"
    | "fps"
    | "duration"
    | "width"
    | "height"
    | "summary"
    | "poster"
  > {
  videoUrl: string;
}

export interface SharedView {
  kind: "clip" | "day";
  day?: string;
  clips: SharedClip[];
  /** Only present on a coach library link. Newest first. */
  sharedDays?: string[];
  /** For a single-jump link: an active day link from the same owner that includes it. */
  partOf?: { token: string; day: string; count: number };
}

export interface LibraryPage {
  clips: Clip[];
  olderDay?: string;
}

export interface ClipStore {
  libraryPage(from: string, before?: string): Promise<LibraryPage>;
  requestPoster?(id: string): void;
  cachedLibraryPage?(from: string): Promise<LibraryPage | undefined>;

  recentCustomModes(): Promise<string[]>;
  /** The weight on the newest other library clip of this exercise that has one. */
  lastWeight(mode: string, excludeId?: string): Promise<LastWeight | undefined>;
  listClips(): Promise<Clip[]>;
  getClip(id: string): Promise<Clip | undefined>;
  createClip(file: File, options?: CreateClipOptions): Promise<Clip>;
  updateClip(id: string, patch: ClipPatch): Promise<void>;
  deleteClip(id: string): Promise<void>;
  /**
   * Replaces the clip's video with the part from `start` to `end` (seconds)
   * and moves its keyframes to match. The cut parts are gone for good.
   */
  trimClip(id: string, range: { start: number; end: number }, options?: CreateClipOptions): Promise<void>;
  /**
   * Copies an analyzed clip, video included, into the showcase. The copy is
   * independent: deleting the original leaves it in place.
   */
  copyToShowcase(id: string, options: ShowcaseOptions): Promise<Clip>;
  /** Showcase clips, newest first. */
  listShowcase(): Promise<Clip[]>;
  /**
   * Re-sends a clip's video after a failed upload, using `file` or the copy
   * this device still holds. False when there's no copy and no `file`.
   */
  retryUpload(id: string, file?: File): Promise<boolean>;
  /** Whether this device still holds the clip's video (sync, so a file picker can open on tap). */
  hasLocalVideo(id: string): boolean;
  /** Space the account's videos take up, and how many. Null if it can't be read. */
  storageUsage(): Promise<StorageUsage | null>;
  /** A URL the analyzer can play. Caller revokes it when done if it's a blob: URL. */
  getVideoUrl(id: string): Promise<string | undefined>;

  listShares(): Promise<Share[]>;
  /** Returns the active link for a clip, creating one if needed. */
  shareClip(clipId: string): Promise<Share>;
  /** Returns the active link for a day, creating or updating its clip list. */
  shareDay(day: string, clipIds: string[]): Promise<Share>;
  stopSharing(shareId: string): Promise<void>;
  /** Anonymous lookup by token. Undefined if missing or stopped. */
  openShare(token: string, day?: string): Promise<SharedView | undefined>;

  /** Called after any change; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}
