// Keeps the screen on while videos compress or upload. Phones suspend a web
// page soon after the screen locks, which stops the upload until the person
// comes back. Browsers drop the lock whenever the page is hidden, so it is
// requested again when the page becomes visible.

let holders = 0;
let sentinel: WakeLockSentinel | undefined;
let requesting = false;

async function acquire() {
  if (requesting || sentinel || !holders || document.visibilityState !== "visible") return;
  if (!("wakeLock" in navigator)) return;
  requesting = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (holders) {
      sentinel = lock;
      lock.addEventListener("release", () => {
        if (sentinel === lock) sentinel = undefined;
      });
    } else {
      void lock.release();
    }
  } catch {
    // Low battery mode, a missing permission policy, or an unsupported browser.
  } finally {
    requesting = false;
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => void acquire());
}

/** Holds the screen awake until the returned function is called. */
export function holdWakeLock() {
  holders++;
  void acquire();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders--;
    if (!holders && sentinel) {
      const lock = sentinel;
      sentinel = undefined;
      void lock.release().catch(() => {});
    }
  };
}
