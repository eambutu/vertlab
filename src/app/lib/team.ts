import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "./supabase";
import { getAuth, subscribeAuth, takePendingInvite } from "./auth";
import type { ClipSummary } from "./metrics";
import type { SharedClip, ShowcaseKind } from "./store";

/* The team showcase: members see each other's showcase clips, read-only.
   Membership comes from an invite link (see the coach_showcase migration). */

export type Role = "athlete" | "coach";

export interface Profile {
  userId: string;
  displayName: string;
  role: Role;
  member: boolean;
}

export interface Teammate extends Profile {}

/** A showcase clip from anyone on the team, shaped for the read-only viewer. */
export interface TeamClip extends SharedClip {
  ownerId: string;
  owner: Teammate;
  mine: boolean;
  showcaseKind: ShowcaseKind;
  credit?: string;
  videoPath?: string;
}

const SIGNED_URL_SECONDS = 60 * 60;
const ROLE_KEY = "vertlab.role";

interface ProfileRow {
  user_id: string;
  display_name: string;
  role: Role;
  member: boolean;
}

function toProfile(r: ProfileRow): Profile {
  return { userId: r.user_id, displayName: r.display_name, role: r.role, member: r.member };
}

/** "Sam R." style label, falling back to the role. */
export function nameOf(p: Pick<Profile, "displayName" | "role"> | undefined): string {
  const name = p?.displayName.trim();
  if (name) return name;
  return p?.role === "coach" ? "Coach" : "Athlete";
}

/* ---------------------------------------------------------------- profile */

// undefined: loading. null: no backend, or signed out.
let profile: Profile | null | undefined = supabase ? undefined : null;
let loadedFor: string | undefined;
const listeners = new Set<() => void>();

function setProfile(next: Profile | null | undefined) {
  profile = next;
  if (next) {
    try { localStorage.setItem(ROLE_KEY, next.role); } catch { /* storage unavailable */ }
  }
  listeners.forEach((l) => l());
}

async function loadProfile(userId: string) {
  if (!supabase) return;
  let { data, error } = await supabase.from("profiles")
    .select("user_id, display_name, role, member").eq("user_id", userId).maybeSingle();
  if (!error && !data) {
    await supabase.rpc("ensure_profile");
    ({ data, error } = await supabase.from("profiles")
      .select("user_id, display_name, role, member").eq("user_id", userId).maybeSingle());
  }
  if (loadedFor !== userId) return;
  if (error || !data) {
    // Offline or not migrated yet: behave like a solo athlete.
    setProfile({ userId, displayName: "", role: cachedRole() ?? "athlete", member: false });
    return;
  }
  setProfile(toProfile(data as ProfileRow));
}

function syncProfile() {
  const auth = getAuth();
  const userId = auth.status === "signed-in" ? auth.userId : undefined;
  if (userId === loadedFor) return;
  loadedFor = userId;
  if (!supabase || !userId) {
    setProfile(supabase && auth.status === "loading" ? undefined : null);
    return;
  }
  setProfile(undefined);
  const invite = takePendingInvite();
  if (invite && supabase) {
    // Signed in with Google from an invite link: join, then load the profile.
    void supabase.rpc("accept_invite", { p_token: invite }).then(() => loadProfile(userId), () => loadProfile(userId));
  } else {
    void loadProfile(userId);
  }
}

if (supabase) {
  subscribeAuth(syncProfile);
  syncProfile();
}

export function refreshProfile() {
  if (loadedFor) void loadProfile(loadedFor);
}

/** The signed-in account's profile. Null without a backend. */
export function useProfile(): Profile | null | undefined {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => profile,
    () => profile,
  );
}

/** The role seen last on this device, so a coach's home doesn't flash the library. */
export function cachedRole(): Role | undefined {
  try {
    const r = localStorage.getItem(ROLE_KEY);
    return r === "coach" || r === "athlete" ? r : undefined;
  } catch {
    return undefined;
  }
}

export async function updateDisplayName(name: string) {
  if (!supabase || !loadedFor) throw new Error("Accounts aren't set up for this app.");
  const { error } = await supabase.from("profiles")
    .update({ display_name: name.trim().slice(0, 60) }).eq("user_id", loadedFor);
  if (error) throw error;
  if (profile) setProfile({ ...profile, displayName: name.trim().slice(0, 60) });
  teamChanged();
}

/* ------------------------------------------------------------ team feed */

const teamListeners = new Set<() => void>();
function teamChanged() { teamListeners.forEach((l) => l()); }

const TEAM_COLUMNS =
  "id, user_id, created_at, day, mode, keyframes, fps, duration, width, height, summary, poster, video_path, showcase_kind, credit";

interface TeamRow {
  id: string;
  user_id: string;
  created_at: string;
  day: string;
  mode: string;
  keyframes: number[] | null;
  fps: number | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  summary: ClipSummary | null;
  poster: string | null;
  video_path: string | null;
  showcase_kind: ShowcaseKind | null;
  credit: string | null;
}

function toTeamClip(r: TeamRow, people: Map<string, Teammate>, me?: string): TeamClip {
  return {
    id: r.id,
    createdAt: Date.parse(r.created_at),
    day: r.day,
    mode: r.mode,
    keyframes: r.keyframes ?? [],
    fps: r.fps ?? undefined,
    duration: r.duration ?? undefined,
    width: r.width ?? undefined,
    height: r.height ?? undefined,
    summary: r.summary,
    poster: r.poster ?? undefined,
    videoUrl: "",
    videoPath: r.video_path ?? undefined,
    ownerId: r.user_id,
    owner: people.get(r.user_id) ?? { userId: r.user_id, displayName: "", role: "athlete", member: true },
    mine: r.user_id === me,
    showcaseKind: r.showcase_kind ?? "mine",
    credit: r.credit ?? undefined,
  };
}

export interface TeamView {
  clips: TeamClip[];
  people: Teammate[];
}

async function teammates(): Promise<Map<string, Teammate>> {
  if (!supabase) return new Map();
  const { data, error } = await supabase.from("profiles")
    .select("user_id, display_name, role, member").eq("member", true);
  if (error) throw error;
  return new Map((data as ProfileRow[]).map((r) => [r.user_id, toProfile(r)]));
}

/** Coaches on your team, other than you. */
export async function loadCoaches(): Promise<Teammate[]> {
  if (!supabase) return [];
  const auth = getAuth();
  const me = auth.status === "signed-in" ? auth.userId : undefined;
  const { data, error } = await supabase.from("profiles")
    .select("user_id, display_name, role, member").eq("member", true).eq("role", "coach");
  if (error) throw error;
  return (data as ProfileRow[]).map(toProfile).filter((p) => p.userId !== me);
}

export async function loadTeam(): Promise<TeamView> {
  if (!supabase) return { clips: [], people: [] };
  const auth = getAuth();
  const me = auth.status === "signed-in" ? auth.userId : undefined;
  const [people, rows] = await Promise.all([
    teammates(),
    supabase.from("clips").select(TEAM_COLUMNS).eq("collection", "showcase")
      .order("created_at", { ascending: false }).limit(300),
  ]);
  if (rows.error) throw rows.error;
  return {
    clips: (rows.data as TeamRow[])
      .filter((r) => people.has(r.user_id))
      .map((r) => toTeamClip(r, people, me)),
    people: [...people.values()],
  };
}

/** The team showcase, reloaded when your name or invites change. */
export function useTeam(enabled: boolean, reloadKey?: unknown) {
  const [state, setState] = useState<{ view?: TeamView; error?: unknown }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    teamListeners.add(l);
    return () => { teamListeners.delete(l); };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadTeam().then(
      (view) => { if (alive) setState({ view }); },
      (error) => { if (alive) setState({ error }); },
    );
    return () => { alive = false; };
  }, [enabled, tick, reloadKey]);
  return state;
}

/** One team clip with a playable URL, for /team/:id. */
export async function openTeamClip(id: string): Promise<TeamClip | undefined> {
  if (!supabase) return undefined;
  const auth = getAuth();
  const me = auth.status === "signed-in" ? auth.userId : undefined;
  const [people, row] = await Promise.all([
    teammates(),
    supabase.from("clips").select(TEAM_COLUMNS).eq("id", id).eq("collection", "showcase").maybeSingle(),
  ]);
  if (row.error) throw row.error;
  if (!row.data) return undefined;
  const clip = toTeamClip(row.data as TeamRow, people, me);
  if (!clip.videoPath) return clip;
  const { data, error } = await supabase.storage.from("clips")
    .createSignedUrl(clip.videoPath, SIGNED_URL_SECONDS);
  if (error) throw error;
  return { ...clip, videoUrl: data.signedUrl };
}

/* -------------------------------------------------------------- invites */

export interface Invite {
  id: string;
  token: string;
  role: Role;
  createdAt: number;
  usedBy?: string;
  usedAt?: number;
}

export interface InviteInfo {
  inviter: string;
  role: Role;
  valid: boolean;
}

export function inviteUrl(token: string) {
  return `${window.location.origin}/join/${token}`;
}

export async function listInvites(): Promise<Invite[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from("invites")
    .select("id, token, role, created_at, used_by, used_at")
    .is("revoked_at", null).order("created_at", { ascending: false });
  if (error) throw error;
  return (data as { id: string; token: string; role: Role; created_at: string; used_by: string | null; used_at: string | null }[])
    .map((r) => ({
      id: r.id, token: r.token, role: r.role, createdAt: Date.parse(r.created_at),
      usedBy: r.used_by ?? undefined, usedAt: r.used_at ? Date.parse(r.used_at) : undefined,
    }));
}

export async function createInvite(role: Role): Promise<Invite> {
  if (!supabase) throw new Error("Accounts aren't set up for this app.");
  const { data, error } = await supabase.from("invites").insert({ role })
    .select("id, token, role, created_at").single();
  if (error) throw error;
  teamChanged();
  return { id: data.id, token: data.token, role: data.role, createdAt: Date.parse(data.created_at) };
}

export async function stopInvite(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("invites")
    .update({ revoked_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  teamChanged();
}

export async function inviteInfo(token: string): Promise<InviteInfo | undefined> {
  if (!supabase) return undefined;
  const { data, error } = await supabase.rpc("invite_info", { p_token: token });
  if (error) throw error;
  const row = (data as InviteInfo[] | null)?.[0];
  return row ? { inviter: row.inviter, role: row.role, valid: row.valid } : undefined;
}

export async function acceptInvite(token: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc("accept_invite", { p_token: token });
  if (error) throw error;
  refreshProfile();
  teamChanged();
  return data === true;
}

/* ----------------------------------------------------------------- teams */

export interface Team {
  id: string;
  name: string;
}

/** Your team, or null when you're not on one. */
export async function loadMyTeam(): Promise<Team | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("teams").select("id, name").maybeSingle();
  if (error) throw error;
  return data ? { id: data.id, name: data.name } : null;
}

/** Starts a team with you on it. Only for accounts that aren't on a team. */
export async function createTeam(name: string): Promise<void> {
  if (!supabase) throw new Error("Accounts aren't set up for this app.");
  const { error } = await supabase.rpc("create_team", { p_name: name.trim().slice(0, 60) });
  if (error) throw error;
  if (loadedFor) await loadProfile(loadedFor);
  teamChanged();
}

export async function renameTeam(id: string, name: string): Promise<void> {
  if (!supabase) throw new Error("Accounts aren't set up for this app.");
  const { error } = await supabase.from("teams").update({ name: name.trim().slice(0, 60) }).eq("id", id);
  if (error) throw error;
  teamChanged();
}

export function useTeammates(enabled: boolean): Teammate[] | undefined {
  const { view } = useTeam(enabled);
  return view?.people;
}
