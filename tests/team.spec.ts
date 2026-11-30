import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Team showcase and coach accounts, against a mocked Supabase backend.
// Set SHOTS=dir to also save phone screenshots of each screen.

const PHIL = "11111111-1111-4111-8111-111111111111";
const SAM = "33333333-3333-4333-8333-333333333333";
const MAYA = "44444444-4444-4444-8444-444444444444";
const video = readFileSync(new URL("./fixtures/clip-24fps.webm", import.meta.url));
const shots = process.env.SHOTS;

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });

function poster(shirt: string, bg: string, up: boolean) {
  const y = up ? 0 : 10;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 64"><rect width="48" height="64" fill="${bg}"/>${[8, 16, 32, 40].map((x) => `<line x1="${x}" y1="0" x2="${x}" y2="54" stroke="rgba(255,255,255,.35)"/>`).join("")}<rect y="54" width="48" height="10" fill="#76604a"/><g transform="translate(0 ${y})"><path d="${up ? "M24 16 L19 6 M24 16 L29 6" : "M24 17 L18 26 M24 17 L30 26"}" stroke="#c9a084" stroke-width="2"/><circle cx="24" cy="${up ? 4 : 13}" r="3.2" fill="#c9a084"/><rect x="20.5" y="${up ? 8 : 17}" width="7" height="12" rx="1.5" fill="${shirt}"/><path d="M22 ${up ? 20 : 29} v12 M26 ${up ? 20 : 29} v12" stroke="#222" stroke-width="2.2"/></g></svg>`;
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

const profiles = [
  { user_id: PHIL, display_name: "Phillip K.", role: "athlete", member: true },
  { user_id: SAM, display_name: "Sam Rivera", role: "coach", member: true },
  { user_id: MAYA, display_name: "Maya C.", role: "athlete", member: true },
];

let n = 0;
function clip(user: string, mode: string, value: number, sub: string, kind: "mine" | "reference", look: [string, string, boolean], credit: string | null = null) {
  n += 1;
  const id = `a0000000-0000-4000-8000-00000000000${n}`;
  return {
    id, user_id: user, created_at: new Date(Date.now() - n * 3_600_000).toISOString(), updated_at: new Date().toISOString(),
    day: "2026-11-29", title: `IMG_41${n}.MOV`, mode, keyframes: [0.7, 1, 1.18, 2.02], fps: 24, duration: 3,
    width: 360, height: 640, starred: false, poster: poster(...look), video_path: `${user}/${id}/video.webm`,
    summary: { value, kind: mode === "ten-five-rsi" ? "rsi" : "height", sub, stats: [] },
    collection: "showcase", showcase_kind: kind, credit, source_clip_id: null,
  };
}

const clips = [
  clip(SAM, "approach-jump", 36.0, "GCT 170 ms", "mine", ["#0f172a", "#cfd8cf", true]),
  clip(PHIL, "approach-jump", 34.1, "GCT 180 ms", "mine", ["#0284c7", "#c9d3db", true]),
  clip(MAYA, "depth-jump", 21.6, "GCT 205 ms · RSI 2.41", "mine", ["#16a34a", "#d9d2c5", false]),
  clip(SAM, "depth-jump", 19.4, "GCT 160 ms", "reference", ["#dc2626", "#d9d2c5", false], "Maya C."),
  clip(PHIL, "approach-jump", 23.7, "GCT 250 ms", "mine", ["#ea580c", "#d9d2c5", true]),
  clip(MAYA, "approach-jump", 38.2, "GCT 165 ms", "reference", ["#9333ea", "#d6d0e0", true], "Pro dunker"),
];

async function backend(page: Page, me: string | null, opts: { invites?: Record<string, unknown>[] } = {}) {
  const calls: { path: string; body: unknown }[] = [];
  const invites = opts.invites ?? [];
  if (me) {
    await page.addInitScript(({ me }) => {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({
        access_token: "test", refresh_token: "test", expires_at: Date.now() / 1000 + 3600,
        user: { id: me, aud: "authenticated", email: me.startsWith("3") ? "sam@example.com" : "phil@example.com" },
      }));
    }, { me });
  }
  await page.route("**/auth/v1/**", async (route) => {
    const req = route.request();
    calls.push({ path: new URL(req.url()).pathname, body: req.postDataJSON() });
    return route.fulfill({ json: { id: SAM, email: "sam@example.com", identities: [{ id: "x" }] } });
  });
  await page.route("**/rest/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const q = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, "");
    const single = req.headers()["accept"]?.includes("vnd.pgrst.object");
    const reply = (list: unknown[]) => route.fulfill({ json: single ? list[0] ?? null : list });
    const path = url.pathname.replace(/.*\/rest\/v1\//, "");
    if (req.method() !== "GET") calls.push({ path, body: req.postDataJSON() });
    if (path === "rpc/invite_info") return route.fulfill({ json: [{ inviter: "Phillip K.", role: "coach", valid: true }] });
    if (path === "rpc/accept_invite") return route.fulfill({ json: true });
    if (path.startsWith("rpc/")) return route.fulfill({ json: [] });
    if (path === "profiles") {
      return reply(profiles.filter((p) => (!q("user_id") || p.user_id === q("user_id")) && (!q("member") || p.member)
        && (!q("role") || p.role === q("role"))));
    }
    if (path === "invites") {
      if (req.method() === "POST") {
        const inv = { id: "i1", token: "Xk3pQ9aZ2b", role: req.postDataJSON().role, created_at: new Date().toISOString() };
        invites.push({ ...inv, used_by: null, used_at: null });
        return route.fulfill({ status: 201, json: inv });
      }
      return reply(invites);
    }
    if (path === "clips") {
      const rows = clips.filter((c) => (!q("id") || c.id === q("id")) && (!q("user_id") || c.user_id === q("user_id"))
        && (!q("collection") || c.collection === q("collection")));
      return reply(rows);
    }
    return route.fulfill({ json: [] });
  });
  await page.route("**/storage/v1/object/sign/**", (route) =>
    route.fulfill({ json: { signedURL: "/object/sign/clips/video.webm?token=t" } }));
  await page.route("**/storage/v1/object/sign/clips/video.webm*", (route) =>
    route.fulfill({ body: video, contentType: "video/webm" }));
  return calls;
}

async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

test("a coach signs up from an invite link", async ({ page }) => {
  const calls = await backend(page, null);
  await page.goto("/join/Xk3pQ9aZ2b");
  await expect(page.getByText("invited you to VertLab as a coach")).toBeVisible();
  await page.getByLabel("Your name").fill("Sam Rivera");
  await page.getByLabel("Email").fill("sam@example.com");
  await page.getByLabel("Password", { exact: true }).fill("hunter2hunter2");
  await shot(page, "live-1-join");
  await page.getByRole("button", { name: "Create coach account" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  const signup = calls.find((c) => c.path.endsWith("/signup"))?.body as { data: Record<string, string> };
  expect(signup.data).toEqual({ display_name: "Sam Rivera", invite_token: "Xk3pQ9aZ2b" });
});

test("a coach lands on the team showcase and opens an athlete's jump", async ({ page }) => {
  await backend(page, SAM);
  await page.goto("/");
  await expect(page.getByText("VertLab · Coach")).toBeVisible();
  await expect(page.getByText("Athletes' best")).toBeVisible();
  await expect(page.getByText("From coaches")).toBeVisible();
  await expect(page.getByText("Phillip K.").first()).toBeVisible();
  await shot(page, "live-2-coach-home");
  await page.getByRole("radio", { name: "Maya C." }).click();
  await expect(page.getByRole("link", { name: /Phillip K\./ })).toHaveCount(0);
  await page.getByRole("radio", { name: "All" }).click();
  await page.getByRole("link", { name: /34\.1/ }).click();
  await expect(page).toHaveURL(/\/team\/a0000000/);
  await expect(page.getByText(/Phillip K\. ·/)).toBeVisible();
  await expect(page.locator("video")).toHaveAttribute("src", /video\.webm/);
  await shot(page, "live-3-coach-viewer");
});

test("an athlete sees Everyone and Mine, and makes a coach invite", async ({ page }) => {
  const calls = await backend(page, PHIL);
  await page.goto("/showcase");
  await expect(page.getByRole("radio", { name: "Everyone" })).toHaveAttribute("data-state", "on");
  await expect(page.getByText(/Seen by 1 athlete and Coach Sam Rivera/)).toBeVisible();
  // Own clips open in the editor, teammates' in the viewer.
  await expect(page.getByRole("link", { name: /34\.1/ })).toHaveAttribute("href", /^\/clip\//);
  await expect(page.getByRole("link", { name: /21\.6/ })).toHaveAttribute("href", /^\/team\//);
  await shot(page, "live-4-athlete-everyone");
  await page.getByRole("radio", { name: "Mine" }).click();
  await expect(page).toHaveURL(/tab=mine/);
  await expect(page.getByText("My jumps")).toBeVisible();
  await expect(page.getByText("21.6")).toHaveCount(0);

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/settings/team");
  await page.getByRole("button", { name: "Make invite link" }).click();
  await expect(page.getByText("/join/Xk3pQ9aZ2b")).toBeVisible();
  expect(calls.find((c) => c.path === "invites")?.body).toEqual({ role: "coach" });
  await expect(page.getByText("Coach invite")).toBeVisible();
  await shot(page, "live-5-invite");
});

test("settings shows who you are, your coach, and grouped preferences", async ({ page }) => {
  await backend(page, PHIL);
  await page.goto("/settings");
  await expect(page.getByText("Phillip K.")).toBeVisible();
  await expect(page.getByText("phil@example.com · Coach Sam Rivera")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Inches" })).toHaveAttribute("data-state", "on");
  await page.getByRole("radio", { name: "Centimeters" }).click();
  await expect(page.getByRole("radio", { name: "Centimeters" })).toHaveAttribute("data-state", "on");
  await page.getByRole("radio", { name: "Inches" }).click();
  await expect(page.getByRole("button", { name: /Send error report/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await shot(page, "settings-athlete");
  await page.getByRole("link", { name: "Name, coach and team invites" }).click();
  await expect(page).toHaveURL(/\/settings\/team$/);
});
