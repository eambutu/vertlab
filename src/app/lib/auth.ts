import { useSyncExternalStore } from "react";
import { isAuthRetryableFetchError, type Session } from "@supabase/supabase-js";
import { AUTH_STORAGE_KEY, SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "./supabase";

export type AuthState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "signed-in"; email?: string; userId?: string };

// Without a backend there are no accounts; the app behaves as signed in.
let state: AuthState = supabase ? { status: "loading" } : { status: "signed-in" };
const listeners = new Set<() => void>();

function fromSession(session: Session | null): AuthState {
  // Anonymous sessions came from an earlier build; they need a real account now.
  if (session?.user.is_anonymous) {
    supabase?.auth.signOut();
    return { status: "signed-out" };
  }
  return session?.user?.id
    ? { status: "signed-in", email: session.user.email ?? undefined, userId: session.user.id }
    : { status: "signed-out" };
}

function savedDeviceAccount(): AuthState {
  // The locally remembered identity only unlocks that account's on-device queue.
  // Supabase still verifies current credentials before every cloud operation.
  try {
    const session = AUTH_STORAGE_KEY && JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "null");
    if (session?.user && !session.user.is_anonymous) return fromSession(session);
  } catch {
    // Browser storage can be unavailable.
  }
  return { status: "signed-out" };
}

function set(next: AuthState) {
  if (
    next.status === state.status &&
    (next.status !== "signed-in" || (state.status === "signed-in" &&
      next.userId === state.userId && next.email === state.email))
  )
    return;
  state = next;
  listeners.forEach((l) => l());
}

// A confirmation link that failed (expired, already used) comes back with the
// reason in the URL hash. Surface it on the sign-in page and clean the URL.
export function takeLinkError(): string | null {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const description = hash.get("error_description");
  if (!description) return null;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return hash.get("error_code") === "otp_expired"
    ? "That confirmation link has expired or was already used. Sign in, or resend it below."
    : description.replace(/\+/g, " ");
}

if (supabase) {
  if (!navigator.onLine) set(savedDeviceAccount());
  let receivedAuthChange = false;
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION") return;
    receivedAuthChange = true;
    set(fromSession(session));
  });
  void supabase.auth.getSession().then(({ data, error }) => {
    if (receivedAuthChange) return;
    set(isAuthRetryableFetchError(error) ? savedDeviceAccount() : fromSession(data.session));
  });
}

export function getAuth() { return state; }

export function subscribeAuth(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribeAuth, getAuth, getAuth);
}

/** Turns Supabase auth errors into copy for the sign-in page. */
function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("captcha"))
    return "The robot check didn't go through. Reload the page and try again.";
  if (m.includes("invalid login credentials"))
    return "That email and password don't match an account.";
  if (m.includes("email not confirmed"))
    return "Confirm your email first. Check your inbox for the link.";
  if (m.includes("already registered"))
    return "There's already an account with that email. Sign in instead.";
  if (m.includes("password should be at least"))
    return "Use a password with at least 8 characters.";
  if (m.includes("error sending"))
    return "We couldn't send the confirmation email. Try again in a little while.";
  if (m.includes("rate limit"))
    return "Too many emails sent recently. Try again in a little while.";
  if (m.includes("invalid") && m.includes("email"))
    return "That doesn't look like a valid email address.";
  return message;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly code: "unconfirmed" | "other" = "other",
  ) {
    super(message);
  }
}

function client() {
  if (!supabase) throw new AuthError("Accounts aren't set up for this app.");
  return supabase;
}

export async function signIn(email: string, password: string, captchaToken?: string) {
  const { error } = await client().auth.signInWithPassword({ email, password, options: { captchaToken: captchaToken || undefined } });
  if (error)
    throw new AuthError(
      friendly(error.message),
      error.message.toLowerCase().includes("not confirmed") ? "unconfirmed" : "other",
    );
}

/** Creates the account and sends the confirmation email. */
export async function signUp(
  email: string,
  password: string,
  extra: { displayName?: string; inviteToken?: string; captchaToken?: string } = {},
) {
  const { data, error } = await client().auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: window.location.origin,
      captchaToken: extra.captchaToken || undefined,
      // The database reads these when it makes the profile (see coach_showcase).
      data: {
        ...(extra.displayName?.trim() ? { display_name: extra.displayName.trim() } : {}),
        ...(extra.inviteToken ? { invite_token: extra.inviteToken } : {}),
      },
    },
  });
  if (error) throw new AuthError(friendly(error.message));
  // Supabase hides whether an email is taken: an existing, confirmed address
  // comes back with no identities and no email is sent.
  if (data.user && data.user.identities?.length === 0)
    throw new AuthError(friendly("already registered"));
}

export async function resendConfirmation(email: string, captchaToken?: string) {
  const { error } = await client().auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: window.location.origin, captchaToken: captchaToken || undefined },
  });
  if (error) throw new AuthError(friendly(error.message));
}

const PENDING_INVITE_KEY = "vertlab.pendingInvite";

/** Sign in with Google. An invite is redeemed after the redirect back. */
export async function signInWithGoogle(inviteToken?: string) {
  try {
    if (inviteToken) sessionStorage.setItem(PENDING_INVITE_KEY, inviteToken);
  } catch { /* storage unavailable */ }
  const { error } = await client().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin },
  });
  if (error) throw new AuthError(friendly(error.message));
}

/** An invite saved before an OAuth redirect, removed once read. */
export function takePendingInvite(): string | undefined {
  try {
    const token = sessionStorage.getItem(PENDING_INVITE_KEY) ?? undefined;
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    return token;
  } catch {
    return undefined;
  }
}

/** Which OAuth providers are turned on in Supabase, read from its public settings. */
let providers: Promise<Record<string, boolean>> | undefined;
export function enabledProviders(): Promise<Record<string, boolean>> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return Promise.resolve({});
  providers ??= fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } })
    .then((r) => (r.ok ? r.json() : {}))
    .then((s: { external?: Record<string, boolean> }) => s.external ?? {})
    .catch(() => ({}));
  return providers;
}

export async function signOut() {
  await client().auth.signOut();
}
