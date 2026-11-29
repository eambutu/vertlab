import { expect, test } from "@playwright/test";

const user = "04f0a970-c335-4b39-9839-d323a74ec0c2";
const original = "5b0e4f43-3a52-4a1b-9a4e-8a3c1c7d2f10";
const path = `${user}/${original}/video.webm`;

type Row = Record<string, unknown> & { id: string };

// Cloud store: copying to the showcase duplicates the video file and the row,
// and deleting the original afterwards leaves the copy alone.
test("someone else's jump moves to the showcase as an independent copy", async ({ page }) => {
  const day = new Date().toLocaleDateString("en-CA");
  const rows = new Map<string, Row>([[original, {
    id: original, user_id: user, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    day, title: "coach-dunk.mp4", mode: "approach-jump", keyframes: [0.7, 1, 1.18, 2.02], fps: 30,
    duration: 3, width: 360, height: 640, starred: false, poster: null, video_path: path,
    summary: { value: 34.1, kind: "height", sub: "GCT 180 ms", stats: [] },
    collection: "library", showcase_kind: null, credit: null, source_clip_id: null,
  }]]);
  const copies: unknown[] = [];
  const removed: unknown[] = [];
  const queries: string[] = [];

  await page.addInitScript(({ user }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "test", refresh_token: "test", expires_at: Date.now() / 1000 + 3600,
      user: { id: user, aud: "authenticated" },
    }));
  }, { user });
  await page.route("**/rest/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (!url.pathname.endsWith("/clips")) return route.fulfill({ json: [] });
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    if (req.method() === "POST") {
      const row = { ...req.postDataJSON(), created_at: new Date().toISOString() } as Row;
      rows.set(row.id, row);
      return route.fulfill({ status: 201, json: row });
    }
    if (req.method() === "DELETE") {
      rows.delete(id!);
      for (const row of rows.values()) if (row.source_clip_id === id) row.source_clip_id = null;
      return route.fulfill({ status: 204 });
    }
    queries.push(url.search);
    const collection = url.searchParams.get("collection")?.replace(/^eq\./, "");
    const list = [...rows.values()].filter((r) => (!id || r.id === id) && (!collection || r.collection === collection));
    if ((url.searchParams.get("day") ?? "").startsWith("lt.")) return route.fulfill({ json: [] });
    const single = req.headers()["accept"]?.includes("vnd.pgrst.object");
    return route.fulfill({ json: single ? list[0] ?? null : list });
  });
  await page.route("**/storage/v1/object/copy", (route) => {
    copies.push(route.request().postDataJSON());
    return route.fulfill({ json: { Key: "clips/copied" } });
  });
  await page.route("**/storage/v1/object/clips", (route) => {
    removed.push(route.request().postDataJSON());
    return route.fulfill({ json: [] });
  });
  await page.route("**/rpc/**", (route) => route.fulfill({ json: [] }));

  await page.goto("/");
  await page.getByLabel("More actions").first().click();
  await page.getByRole("menuitem", { name: "Add to showcase…" }).click();
  await page.getByRole("radio", { name: /Someone else/ }).click();
  await page.getByPlaceholder("e.g. Coach Sam, @jumper").fill("  Coach Sam ");
  await expect(page.getByRole("checkbox")).toBeChecked();
  await page.getByRole("button", { name: "Move to showcase" }).click();
  await expect(page.getByText("Moved to your showcase")).toBeVisible();

  const copy = [...rows.values()].find((r) => r.collection === "showcase")!;
  expect(copies).toEqual([{ bucketId: "clips", sourceKey: path, destinationKey: `${user}/${copy.id}/video.webm` }]);
  expect(copy).toMatchObject({
    showcase_kind: "reference", credit: "Coach Sam", video_path: `${user}/${copy.id}/video.webm`,
    mode: "approach-jump", keyframes: [0.7, 1, 1.18, 2.02], starred: false,
  });
  // The original is deleted with its own file only.
  await expect.poll(() => rows.has(original)).toBe(false);
  await expect.poll(() => removed).toEqual([{ prefixes: [path] }]);
  expect(copy.source_clip_id).toBeNull();
  // The library feed asks only for library clips.
  expect(queries.some((q) => q.includes("collection=eq.library"))).toBe(true);

  await page.getByRole("link", { name: /Showcase/ }).click();
  await expect(page.getByText("Coach Sam")).toBeVisible();
  await expect(page.getByText("References")).toBeVisible();
});
