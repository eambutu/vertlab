// Android Chrome can keep an upload going after the person switches apps,
// with Background Fetch: the browser sends the request itself and shows a
// progress notification, even once the page is frozen. When the page is
// hidden mid-upload it hands the video over; the service worker records the
// result, and the page links the video to its clip when it is visible again.
// If the person comes back first, the page cancels the background request and
// resumes its own resumable upload.
//
// Two browser limits shape this:
// - Background Fetch can't send a request that needs a CORS preflight, and
//   every Supabase upload does (Authorization header), so the video goes
//   through a same-origin Vercel rewrite (vercel.json) to the storage host.
// - Only a page can start a Background Fetch, and the requests inside one run
//   in parallel, so the resumable upload's ordered pieces can't be used. The
//   whole video goes as one standard upload instead.

/** The hosted project that vercel.json proxies under /storage-object/. */
const PROXIED_PROJECT_HOST = "hetzjohsbssvkyqkvgxi.supabase.co";
const FETCH_PREFIX = "vertlab-upload:";

interface BackgroundFetchRegistrationLike {
  abort(): Promise<boolean>;
}

interface BackgroundFetchManagerLike {
  fetch(id: string, requests: Request[], options: { title: string; uploadTotal: number }): Promise<unknown>;
  getIds(): Promise<string[]>;
  get(id: string): Promise<BackgroundFetchRegistrationLike | undefined>;
}

async function manager() {
  if (!navigator.serviceWorker?.controller) return;
  const registration = await navigator.serviceWorker.ready;
  return (registration as ServiceWorkerRegistration & { backgroundFetch?: BackgroundFetchManagerLike }).backgroundFetch;
}

export function backgroundUploadAvailable(projectUrl: string) {
  try {
    return import.meta.env.PROD
      && new URL(projectUrl).hostname === PROXIED_PROJECT_HOST
      && /Android/i.test(navigator.userAgent)
      && "BackgroundFetchManager" in window
      && !!navigator.serviceWorker?.controller;
  } catch {
    return false;
  }
}

interface BackgroundVideo {
  scope: string;
  clipId: string;
  lease: string;
  bucket: string;
  path: string;
  file: Blob;
  contentType: string;
  anonKey: string;
  accessToken: string;
  title: string;
}

/** Starts sending the whole video in the background. */
export async function startBackgroundUpload(video: BackgroundVideo) {
  const fetches = await manager();
  if (!fetches) throw new Error("Background Fetch unavailable");
  const objectPath = `${video.bucket}/${video.path}`.split("/").map(encodeURIComponent).join("/");
  await fetches.fetch(FETCH_PREFIX + JSON.stringify([video.scope, video.clipId, video.lease]), [
    new Request(`/storage-object/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: video.anonKey,
        Authorization: `Bearer ${video.accessToken}`,
        "Content-Type": video.contentType,
        "x-upsert": "true",
        "cache-control": "max-age=3600",
      },
      body: video.file,
    }),
  ], { title: `Uploading ${video.title}`, uploadTotal: video.file.size });
}

/** Cancels background uploads still in flight, so the page can send the video itself. */
export async function stopBackgroundUploads() {
  const fetches = await manager();
  if (!fetches) return;
  for (const id of await fetches.getIds()) {
    if (!id.startsWith(FETCH_PREFIX)) continue;
    await (await fetches.get(id))?.abort().catch(() => false);
  }
}
