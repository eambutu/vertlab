// Cloudflare Turnstile for sign-in and sign-up. Off until VITE_TURNSTILE_SITE_KEY
// is set in the build; turn captcha on in Supabase only after that ships.
import { useEffect, useRef } from "react";

export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let script: Promise<TurnstileApi> | undefined;

function loadTurnstile() {
  script ??= new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const el = document.createElement("script");
    el.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    el.async = true;
    el.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Captcha unavailable"));
    el.onerror = () => { script = undefined; reject(new Error("Captcha unavailable")); };
    document.head.appendChild(el);
  });
  return script;
}

/**
 * The captcha widget. Calls onToken with a fresh token, or undefined when it
 * expires, or "" if the script can't load. Change resetKey after each use, since a token works only once.
 */
export function Captcha({ onToken, resetKey }: { onToken: (token: string | undefined) => void; resetKey: number }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string>();
  const callback = useRef(onToken);
  callback.current = onToken;

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let alive = true;
    loadTurnstile().then((api) => {
      if (!alive || !box.current) return;
      widget.current = api.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        appearance: "interaction-only",
        callback: (token: string) => callback.current(token),
        "expired-callback": () => callback.current(undefined),
        "error-callback": () => callback.current(undefined),
      });
    }, () => {
      // Don't lock people out if the script is blocked; Supabase will say why.
      if (alive) callback.current("");
    });
    return () => {
      alive = false;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (resetKey && widget.current) {
      callback.current(undefined);
      window.turnstile?.reset(widget.current);
    }
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} className="mt-4 flex justify-center empty:hidden" />;
}
