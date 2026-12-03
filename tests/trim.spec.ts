import { expect, test, type BrowserContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const user = "04f0a970-c335-4b39-9839-d323a74ec0c2";
// 6 s at 30 fps, a key frame every second, a seconds counter on screen.
const video = readFileSync(new URL("./fixtures/counter-30fps.mp4", import.meta.url));

type Row = { id: string; title: string; video_path?: string; keyframes: number[]; fps?: number; duration?: number };

/** Mock REST and storage: rows in `clips`, uploaded files in `objects`, removals in `removed`. */
async function backend(context: BrowserContext) {
  const clips = new Map<string, Row>();
  const objects = new Map<string, Buffer>();
  const removed: string[] = [];
  await context.addInitScript(({ user }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "fixture", refresh_token: "test", expires_at: Date.now() / 1000 + 3600,
      user: { id: user, aud: "authenticated" },
    }));
  }, { user });
  await context.route("http://127.0.0.1:5398/rest/v1/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    if (!url.pathname.endsWith("/clips")) return route.fulfill({ json: [] });
    if (req.method() === "POST") {
      const row = req.postDataJSON();
      if (!clips.has(row.id)) clips.set(row.id, { keyframes: [], summary: null, mode: "compare", ...row });
      return route.fulfill({ status: 201, json: null });
    }
    if (req.method() === "PATCH" && clips.has(id!)) Object.assign(clips.get(id!)!, req.postDataJSON());
    const rows = [...clips.values()].filter(c => !id || id === c.id);
    return route.fulfill({ json: (url.searchParams.get("day") ?? "").startsWith("lt.") ? [] : rows });
  });
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] ?? "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS, DELETE");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const url = new URL(req.url!, "http://x");
    const chunks: Buffer[] = [];
    for await (const data of req) chunks.push(data);
    const body = Buffer.concat(chunks);
    const signed = url.pathname.match(/^\/storage\/v1\/object\/sign\/clips\/(.+)$/);
    if (signed && req.method === "POST") {
      return res.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ signedURL: `/object/sign/clips/${signed[1]}?token=t` }));
    }
    if (signed) {
      const file = objects.get(decodeURIComponent(signed[1]));
      if (!file) return res.writeHead(404).end();
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      if (!range) return res.writeHead(200, { "Content-Length": file.length, "Accept-Ranges": "bytes" }).end(req.method === "HEAD" ? undefined : file);
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
      return res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${file.length}`, "Content-Length": end - start + 1, "Accept-Ranges": "bytes",
      }).end(file.subarray(start, end + 1));
    }
    if (url.pathname === "/storage/v1/object/clips" && req.method === "DELETE") {
      removed.push(...JSON.parse(body.toString()).prefixes);
      return res.writeHead(200, { "Content-Type": "application/json" }).end("[]");
    }
    const upload = url.pathname.match(/^\/storage\/v1\/object\/clips\/(.+)$/);
    if (upload && req.method === "POST") {
      objects.set(decodeURIComponent(upload[1]), body);
      return res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    }
    return res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(5398, "127.0.0.1", resolve));
  return {
    clips, objects, removed,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

test("trimming a saved clip swaps its video and moves its keyframes with the cut", async ({ page, context }) => {
  const { clips, objects, removed, close } = await backend(context);
  try {
    await page.goto("/");
    await page.locator('input[multiple]').first().setInputFiles([{ name: "jump.mp4", mimeType: "video/mp4", buffer: video }]);
    // The trimmer opens first; one tap on Skip adds the whole video.
    await page.getByRole("button", { name: "Skip" }).click();
    await expect.poll(() => [...clips.values()][0]?.video_path).toBeTruthy();
    const clip = [...clips.values()][0];
    const original = clip.video_path!;
    Object.assign(clip, { keyframes: [2, 2.5, 2.6, 3.3], fps: 30, duration: 6 });

    await page.goto(`/clip/${clip.id}/trim`);
    const start = page.getByRole("slider", { name: "Start" });
    const end = page.getByRole("slider", { name: "End" });
    await expect(page.getByText("Keeping 6.0 s of 6.0 s")).toBeVisible();
    // Pulling the ends past the keyframes stops them 0.25 s outside, and the video follows the handle.
    for (const [handle, dx] of [[start, 400], [end, -400]] as const) {
      const box = (await handle.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + dx, box.y + box.height / 2, { steps: 10 });
      await page.mouse.up();
    }
    expect(Number(await start.getAttribute("aria-valuenow"))).toBeCloseTo(52 / 30, 6);
    expect(Number(await end.getAttribute("aria-valuenow"))).toBeCloseTo(107 / 30, 6);
    await expect.poll(() => page.evaluate(() => document.querySelector("video")!.currentTime)).toBeCloseTo(3.5333, 3);
    await page.getByRole("button", { name: "Save 1.8 s clip" }).click();
    await page.waitForURL(`**/clip/${clip.id}`);

    await expect.poll(() => clip.video_path).toMatch(new RegExp(`^${user}/${clip.id}/trim-.+\\.mp4$`));
    expect(clip.keyframes.map(k => Math.round(k * 1000) / 1000)).toEqual([0.267, 0.767, 0.867, 1.567]);
    expect(clip.duration).toBeGreaterThan(1.8);
    expect(clip.duration).toBeLessThan(1.9);
    expect(objects.get(clip.video_path!)!.length).toBeLessThan(objects.get(original)!.length);
    await expect.poll(() => removed).toEqual([original]);
  } finally { await close(); }
});

test("a picked video can be trimmed before it is uploaded", async ({ page, context }) => {
  const { clips, objects, close } = await backend(context);
  try {
    await page.goto("/");
    await page.locator('input[multiple]').first().setInputFiles([{ name: "jump.mp4", mimeType: "video/mp4", buffer: video }]);
    await expect(page.getByRole("button", { name: "Add full video" })).toBeEnabled();
    const end = page.getByRole("slider", { name: "End" });
    const box = (await end.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const kept = Number(await end.getAttribute("aria-valuenow"));
    expect(kept).toBeLessThan(5);
    // The video follows the end being dragged.
    await expect.poll(() => page.evaluate(() => document.querySelector("video")!.currentTime)).toBeCloseTo(kept - 1 / 30, 1);
    await page.getByRole("button", { name: `Add ${kept.toFixed(1)} s clip` }).click();
    await expect.poll(() => [...clips.values()][0]?.video_path).toBeTruthy();
    const uploaded = objects.get([...clips.values()][0].video_path!)!;
    const mb = await import("mediabunny");
    const input = new mb.Input({ source: new mb.BufferSource(uploaded), formats: mb.ALL_FORMATS });
    expect(await input.computeDuration()).toBeCloseTo(kept, 1);
  } finally { await close(); }
});
