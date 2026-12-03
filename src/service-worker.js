const CACHE_PREFIX = "vertlab-app-";
const cacheName = CACHE_PREFIX + self.APP_VERSION;
const appAssets = new Set(self.APP_ASSETS);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll(self.APP_ASSETS.map((url) => new Request(url, { cache: "reload" }))),
  ));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== cacheName)
      .map((key) => caches.delete(key)),
  )));
});

async function appDocument(request) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match("/index.html");
  if (saved && !self.navigator.onLine) return saved;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2_500);
  try {
    // Use the current deployment online, including while a new worker is waiting.
    const response = await fetch(request, { signal: controller.signal });
    if (response.status < 500 || !saved) return response;
  } catch (error) {
    if (!saved) throw error;
  } finally {
    clearTimeout(timeout);
  }
  return saved;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(appDocument(request));
  } else if (appAssets.has(url.pathname)) {
    event.respondWith(caches.open(cacheName).then(async (cache) =>
      (await cache.match(url.pathname)) ?? fetch(request),
    ));
  }
});

// ---------------------------------------------------------------------------
// Background uploads (Android Chrome). When the person leaves the app mid-
// upload, the page hands the video to Background Fetch, which the browser
// sends itself with a progress notification; see
// src/app/lib/store/background-upload.ts. This worker only records the result
// in the outbox, so the page links the video to its clip when it comes back.

const FETCH_PREFIX = "vertlab-upload:";

function parseFetchId(id) {
  if (!id.startsWith(FETCH_PREFIX)) return;
  try {
    const [scope, clipId, lease] = JSON.parse(id.slice(FETCH_PREFIX.length));
    return { scope, clipId, lease };
  } catch {
    return undefined;
  }
}

function settle(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Marks the video as sent, while the page hasn't taken the upload back. */
async function markTransferred({ scope, clipId, lease }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("vertlab-cloud-outbox");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    // The page creates the database; never create an empty one here.
    request.onupgradeneeded = () => request.transaction.abort();
  });
  try {
    const tx = db.transaction("jobs", "readwrite");
    const jobs = tx.objectStore("jobs");
    const job = await settle(jobs.get([scope, clipId]));
    if (job?.video?.background?.lease !== lease) return false;
    jobs.put({ ...job, video: {
      ...job.video, transferred: true, uploadUrl: undefined, confirmedBytes: job.video.size,
    } });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    new BroadcastChannel("vertlab-cloud-outbox").postMessage({ scope, progress: true });
    return true;
  } finally {
    db.close();
  }
}

self.addEventListener("backgroundfetchsuccess", (event) => {
  const key = parseFetchId(event.registration.id);
  if (!key) return;
  event.waitUntil((async () => {
    const [record] = await event.registration.matchAll();
    const response = await record?.responseReady;
    const sent = !!response?.ok && await markTransferred(key);
    await event.updateUI({
      title: sent ? "Video uploaded. Open VertLab to finish." : "Upload paused. Open VertLab to finish.",
    }).catch(() => {});
  })());
});

self.addEventListener("backgroundfetchfail", (event) => {
  if (!parseFetchId(event.registration.id)) return;
  event.waitUntil(event.updateUI({ title: "Upload paused. Open VertLab to finish." }).catch(() => {}));
});

self.addEventListener("backgroundfetchclick", (event) => {
  if (!parseFetchId(event.registration.id)) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (windows[0]) return windows[0].focus();
    return self.clients.openWindow("/");
  })());
});
