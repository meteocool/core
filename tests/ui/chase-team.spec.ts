import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, test } from "./test";
import { RADAR_VIEW, flatPixel, noGeocoder, openRadar } from "./app";

/**
 * A chase team on the radar map, watched: from a link someone opened, when
 * the page says hello with the link's key and draws what it hears, and from
 * the app the page runs in, which names its team over `window.meteocoolChase`.
 * The chase API's sockets are stood in for here; the page only ever says hello.
 */

const TEAM = "0123456789abcdef";
const WATCH = "a".repeat(32);
const JOIN = "b".repeat(32);
const AUTH = `1a2b3c4d.${"c".repeat(32)}`;

const ANSWER = {
  type: "team",
  team: {
    id: TEAM,
    name: "Gewitterjäger",
    colour: 3,
    members: [{ id: "1a2b3c4d", name: "Nina", colour: 0 }, { id: "5e6f7a8b", name: "Tom", colour: 5 }],
    pin: null,
  },
  you: null,
  limits: { state_every_ms: 1000, still_every_ms: 10000, gone_after_ms: 900000 },
  states: [{ type: "state", member: "1a2b3c4d", lat: 50.6, lon: 9.4, heading: 90, speed: 20, t: 1798100000000 }],
  statuses: { "1a2b3c4d": "chasing" },
};

interface Line {
  /** Every socket opened, by its address, and every frame the page sent on any of them. */
  opened: string[];
  heard: unknown[];
  /** Say a frame to the page on the team's socket, or the shared map's. */
  team: (frame: unknown) => void;
  field: (frame: unknown) => void;
  /** End the team's socket with a close code. */
  end: (code: number) => void;
}

/** The chase API, stood in for: the team's socket answers hello with `answer`, or closes with `refuse`. */
async function chaseApi(page: Page, options: { answer?: unknown; refuse?: number } = {}): Promise<Line> {
  let team: WebSocketRoute | null = null;
  let field: WebSocketRoute | null = null;
  const line: Line = {
    opened: [],
    heard: [],
    team: (frame) => team?.send(JSON.stringify(frame)),
    field: (frame) => field?.send(JSON.stringify(frame)),
    end: (code) => { void team?.close({ code }); },
  };
  await page.routeWebSocket(/\/v3\/chase\/teams\/[0-9a-f]{16}\/live$/, (ws) => {
    team = ws;
    line.opened.push(new URL(ws.url()).pathname);
    ws.onMessage((message) => {
      line.heard.push(JSON.parse(String(message)));
      if (options.refuse) void ws.close({ code: options.refuse });
      else ws.send(JSON.stringify(options.answer ?? ANSWER));
    });
  });
  await page.routeWebSocket(/\/v3\/chase\/field$/, (ws) => {
    field = ws;
    line.opened.push(new URL(ws.url()).pathname);
    ws.onMessage((message) => { line.heard.push(JSON.parse(String(message))); });
  });
  return line;
}

/** What a chase layer draws: each mark's properties, without its geometry. */
const drawn = (page: Page, kind: "chaseTeam" | "chaseField") => page.evaluate((wanted) => {
  const map = (window as any).lm.maps[0];
  return map.getLayers().getArray()
    .filter((layer: any) => layer.get("kind") === wanted && layer.getVisible())
    .flatMap((layer: any) => layer.getSource().getFeatures())
    .map((feature: any) => {
      const { geometry: _geometry, ...properties } = feature.getProperties();
      return properties as Record<string, unknown>;
    });
}, kind);

const watchLink = `${RADAR_VIEW}#team=${TEAM}&watch=${WATCH}`;
const panel = (page: Page) => page.getByRole("region", { name: "Chase team" });

test("a watch link says hello with its key, draws the team and keeps the key out of the address", async ({ page }) => {
  // The page is loaded twice.
  test.slow();
  await noGeocoder(page);
  const api = await chaseApi(page);
  await openRadar(page, watchLink);

  await expect.poll(() => drawn(page, "chaseTeam")).toEqual([
    { kind: "member", member: "1a2b3c4d", colour: "#E69F00", heading: 90, stale: false, label: "Nina" },
  ]);
  expect(api.opened).toEqual([`/v3/chase/teams/${TEAM}/live`]);
  expect(api.heard).toEqual([{ type: "hello", watch: WATCH }]);

  // The card names the team and lists who is out; with the reader's position, how far and which way.
  const card = panel(page);
  await expect(card).toContainText("Gewitterjäger");
  await expect(card).toContainText("Watching live");
  if (!(await card.locator(".body").isVisible())) await card.getByRole("button", { name: /Gewitterjäger/ }).click();
  await expect(card.locator("[data-member='1a2b3c4d']")).toHaveAttribute("data-said", "chasing");
  await expect(card.locator("[data-member='5e6f7a8b']")).toHaveAttribute("data-said", "quiet");
  await page.evaluate(() => (window as any).lm.updateLocation(50.6, 8.4, 20, false, false));
  await expect(card.locator("[data-member='1a2b3c4d'] .where")).toHaveText("71 km E");

  // The key is out of the address and kept for the tab, so a reload still watches.
  expect(new URL(page.url()).hash).toBe(`#team=${TEAM}`);
  expect(page.url()).not.toContain(WATCH);
  await page.reload();
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  expect(api.heard).toEqual([{ type: "hello", watch: WATCH }, { type: "hello", watch: WATCH }]);
  // A watcher on a link never asks for the shared map, and its own chase mode stays off.
  expect(api.opened.filter((path) => path.endsWith("/field"))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("chaseMode"))).not.toBe("true");

  // Stop watching: the team goes from the map, the address and the tab.
  await card.getByRole("button", { name: "Stop watching" }).click();
  await expect(card).toHaveCount(0);
  expect(await drawn(page, "chaseTeam")).toEqual([]);
  expect(new URL(page.url()).hash).toBe("");
  expect(await page.evaluate(() => sessionStorage.getItem("chaseLink.v1"))).toBeNull();
});

test("the pin, a member who stops and one who is gone are drawn as they are heard", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page);
  await openRadar(page, watchLink);
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);

  api.team({ type: "state", member: "5e6f7a8b", lat: 50.4, lon: 9.7, heading: null, speed: null, t: 1798100001000 });
  api.team({ type: "pin", pin: { lat: 50.5, lon: 9.6, label: "Parkplatz", by: "1a2b3c4d", t: 1798100002000 } });
  await expect.poll(() => drawn(page, "chaseTeam")).toEqual([
    { kind: "pin", colour: "#F0E442", heading: null, label: "Parkplatz" },
    { kind: "member", member: "1a2b3c4d", colour: "#E69F00", heading: 90, stale: false, label: "Nina" },
    { kind: "member", member: "5e6f7a8b", colour: "#D55E00", heading: null, stale: false, label: "Tom" },
  ]);

  api.team({ type: "stopped", member: "1a2b3c4d", t: 1798100003000 });
  api.team({ type: "status", member: "5e6f7a8b", status: "sheltering" });
  await expect.poll(async () => (await drawn(page, "chaseTeam")).find((mark) => mark.member === "1a2b3c4d")?.stale).toBe(true);
  const card = panel(page);
  if (!(await card.locator(".body").isVisible())) await card.getByRole("button", { name: /Gewitterjäger/ }).click();
  await expect(card.locator("[data-member='1a2b3c4d']")).toHaveAttribute("data-said", "stale");
  await expect(card.locator("[data-member='5e6f7a8b']")).toContainText("Taking shelter");
  await expect(card.locator(".pin")).toContainText("Parkplatz");

  api.team({ type: "gone", member: "1a2b3c4d" });
  api.team({ type: "pin", pin: null });
  await expect.poll(() => drawn(page, "chaseTeam")).toEqual([
    { kind: "member", member: "5e6f7a8b", colour: "#D55E00", heading: null, stale: false, label: "Tom" },
  ]);
  await expect(card.locator("[data-member='1a2b3c4d']")).toHaveAttribute("data-said", "quiet");

  // The whole team on screen, on request.
  await card.getByRole("button", { name: "Show the whole team" }).click();
  await expect.poll(() => page.evaluate(() => {
    const [x, y] = (window as any).lm.maps[0].getView().getCenter();
    return [(x * 180) / (Math.PI * 6378137), ((2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180) / Math.PI].map((n) => Math.round(n * 10) / 10);
  })).toEqual([9.7, 50.4]);
  // Nothing was ever said but hello.
  expect(api.heard).toEqual([{ type: "hello", watch: WATCH }]);
});

test("a join link watches, and says that joining is the app's", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page);
  await openRadar(page, `${RADAR_VIEW}#team=${TEAM}&join=${JOIN}`);
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  expect(api.heard).toEqual([{ type: "hello", watch: JOIN }]);
  const card = panel(page);
  if (!(await card.locator(".body").isVisible())) await card.getByRole("button", { name: /Gewitterjäger/ }).click();
  await expect(card).toContainText("open the link in the meteocool app");
  expect(page.url()).not.toContain(JOIN);
});

test("a link that no longer works says so and is not tried again", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page, { refuse: 4401 });
  await openRadar(page, watchLink);
  await expect(panel(page)).toContainText("This link no longer works");
  await expect(panel(page)).toHaveAttribute("data-state", "refused");
  expect(await drawn(page, "chaseTeam")).toEqual([]);
  expect(api.opened).toHaveLength(1);
});

test("a team that is deleted while watched goes from the map's card", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page);
  await openRadar(page, watchLink);
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  api.end(4404);
  await expect(panel(page)).toContainText("This team no longer exists");
});

test("the app names its team, turns the mode on, is handed the saved places and the pin", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page);
  const place = { id: "home1", name: "Home", lat: 48.1, lon: 11.5 };
  await page.addInitScript((saved) => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("savedPlaces.v1", JSON.stringify([saved]));
    }
    const posted: Record<string, unknown[]> = { savedPlaces: [], chasePin: [] };
    Object.assign(window, {
      __posted: posted,
      // An iOS host with the chase handlers.
      webkit: {
        messageHandlers: {
          scriptHandler: { postMessage: () => undefined },
          savedPlaces: { postMessage: (places: unknown) => posted.savedPlaces.push(places) },
          chasePin: { postMessage: (at: unknown) => posted.chasePin.push(at) },
        },
      },
    });
  }, place);
  await openRadar(page);
  const posted = (name: string) => page.evaluate((key) => (window as any).__posted[key], name);

  // The saved places, whole, once loaded and on every change.
  await expect.poll(() => posted("savedPlaces")).toEqual([[place]]);
  const second = { id: "work1", name: "Work", lat: 48.2, lon: 11.6 };
  await page.evaluate((list) => {
    localStorage.setItem("savedPlaces.v1", JSON.stringify(list));
    window.dispatchEvent(new StorageEvent("storage", { key: "savedPlaces.v1" }));
  }, [place, second]);
  await expect.poll(() => posted("savedPlaces")).toEqual([[place], [place, second]]);

  // No team named: nothing drawn, no socket, and no pin on offer.
  expect(api.opened).toEqual([]);
  const openMenu = async () => {
    const at = await flatPixel(page, 10.5, 50.5);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.up();
  };
  await openMenu();
  await expect(page.getByRole("menuitem", { name: /Set team pin here/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The mode, for this page load, whatever the setting says; the setting is left alone.
  const rings = () => page.evaluate(() => (window as any).lm.maps[0].getLayers().getArray()
    .some((layer: any) => layer.get("kind") === "chaseRings" && layer.getVisible()));
  expect(await rings()).toBe(false);
  await page.evaluate(() => (window as any).meteocoolChase.setMode(true));
  await expect.poll(rings).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("chaseMode"))).not.toBe("true");
  await page.evaluate(() => (window as any).meteocoolChase.setMode(false));
  await expect.poll(rings).toBe(false);

  // The team: watched with its watch key, and the shared map asked for with the member's auth.
  await page.evaluate(({ team, watch, auth }) => (window as any).meteocoolChase.setTeam({ api: "", team, watch, auth, shared: true }), {
    team: TEAM, watch: WATCH, auth: AUTH,
  });
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  await expect.poll(() => api.heard).toEqual([{ type: "hello", watch: WATCH }, { type: "hello", team: TEAM, auth: AUTH }]);
  expect(api.opened).toEqual([`/v3/chase/teams/${TEAM}/live`, "/v3/chase/field"]);
  api.field({ type: "field", teams: [{ tag: "9f3a81c2", name: "Blitzjäger Ulm", colour: 5, members: [{ lat: 50.9, lon: 9.9, heading: 310 }] }] });
  await expect.poll(() => drawn(page, "chaseField")).toEqual([
    { kind: "other", team: "9f3a81c2", colour: "#D55E00", heading: 310, label: "Blitzjäger Ulm" },
  ]);
  // The app shows its team itself: the page's card is a link's.
  await expect(panel(page)).toHaveCount(0);
  expect(page.url()).not.toContain(WATCH);

  // The point menu hands the app a pin to set; the page sends nothing.
  await openMenu();
  await page.getByRole("menuitem", { name: /Set team pin here/ }).click();
  const [pin] = await posted("chasePin") as Array<{ lat: number; lon: number }>;
  expect(Object.keys(pin).sort()).toEqual(["lat", "lon"]);
  expect(pin.lat).toBeCloseTo(50.5, 1);
  expect(pin.lon).toBeCloseTo(10.5, 1);
  expect(api.heard).toHaveLength(2);

  // No team: everything of it goes.
  await page.evaluate(() => (window as any).meteocoolChase.setTeam(null));
  await expect.poll(() => drawn(page, "chaseTeam")).toEqual([]);
  expect(await drawn(page, "chaseField")).toEqual([]);
});

test("an app from before chase teams is handed nothing and offered no pin", async ({ page }) => {
  await noGeocoder(page);
  await chaseApi(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.assign(window, { webkit: { messageHandlers: { scriptHandler: { postMessage: () => undefined } } } });
  });
  await openRadar(page);
  await page.evaluate(({ team, watch }) => (window as any).meteocoolChase.setTeam({ api: "", team, watch }), { team: TEAM, watch: WATCH });
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  const at = await flatPixel(page, 10.5, 50.5);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole("menuitem", { name: /Set team pin here/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the path the links name, /chase, is the map, brought to where the team is", async ({ page }) => {
  await noGeocoder(page);
  const api = await chaseApi(page);
  await openRadar(page, `/chase#team=${TEAM}&watch=${WATCH}`);
  await expect.poll(() => drawn(page, "chaseTeam")).toHaveLength(1);
  expect(api.heard).toEqual([{ type: "hello", watch: WATCH }]);
  await expect(panel(page)).toContainText("Gewitterjäger");
  // No view in the link: the map goes to the team.
  await expect.poll(() => page.evaluate(() => {
    const [x, y] = (window as any).lm.maps[0].getView().getCenter();
    return [(x * 180) / (Math.PI * 6378137), ((2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180) / Math.PI].map((n) => Math.round(n));
  })).toEqual([9, 51]);
  const url = new URL(page.url());
  expect(url.pathname).toBe("/chase");
  expect(url.hash).toBe(`#team=${TEAM}`);
  expect(url.search).not.toContain(WATCH);
});
