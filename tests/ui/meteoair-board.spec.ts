import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, emptyAircraft, noGeocoder, openRadar } from "./app";
import { RECORDED_STEP, serveArchive } from "./archive";
import { airspaceHeard, boardAsked, scriptBoard, STAND_IN_CALLSIGN, STAND_IN_FLIGHT, STAND_IN_KEYS, STAND_IN_PILOT, TEST_TOKEN } from "./board";

/**
 * meteoair's board: a live flight goes on today's board, the cockpit shows
 * one score, the board's correction taken into it, where it stands and the
 * day's top twenty, and the board
 * failing never holds the flight up. And nothing of the board, Turnstile's
 * script included, is loaded or asked for before a flight goes on it.
 *
 * The board and Turnstile are stood in for (board.ts).
 */
const VIEW = "latLonZ=50.50000,9.50000,6.00";
const FLIGHT = `/meteoair.html?${VIEW}&fly=50.4000,9.6000&hdg=090&alt=FL120&spd=280kt&view=outside`;

const deck = (page: Page) => page.getByRole("region", { name: "Flight deck" });
const boardReadout = (page: Page) => deck(page).getByRole("button", { name: /^Where this flight stands on today's board/ });
const boardCard = (page: Page) => page.getByRole("region", { name: "Today's board" });
const asked = (page: Page) => boardAsked(page).map((request) => `${request.method} ${request.path.replace(/\/flights\/[0-9a-f]+\//, "/flights/{id}/")}`);
const flown = (page: Page) => page.evaluate(() => (window as any).flightPilot?.telemetry.time as number | undefined);

/** Every storage key the page reads, from before its first script. */
async function watchStorage(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const read: string[] = [];
    (window as any).storageRead = read;
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      read.push(key);
      return getItem.call(this, key);
    };
  });
  return () => page.evaluate(() => (window as any).storageRead as string[]);
}

/** Every request the page makes, by address. */
function watchRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  page.on("websocket", (socket) => urls.push(socket.url()));
  return urls;
}

const boardish = (url: string) => /\/v3\/air(\/|$)|challenges\.cloudflare\.com|\/flight\/board\/|\/flight\/airspace\/|meteoairBoard|trafficDraw|trafficPass|closeUp|a320-light/.test(url);
/** What draws other aircraft, and their model: fetched only once one has been heard. */
const trafficish = (url: string) => /trafficDraw|trafficPass|closeUp|a320-light/.test(url);
/** The close-up of the pilot picked, as the page reports it; null for none. */
const closeUp = (page: Page) => page.evaluate(() => (window as any).flightTraffic?.closeUp ?? null);
const flightTraffic = (page: Page) => page.evaluate(() => {
  const traffic = (window as any).flightTraffic;
  if (!traffic) return null;
  return { heard: traffic.heard as number, charted: traffic.charted as number, drawn: traffic.drawn as Record<string, number>, renderer: traffic.renderer as string };
});

test("the main map loads nothing of the board and asks nothing of it", async ({ page }) => {
  const keys = await watchStorage(page);
  const urls = watchRequests(page);
  await openRadar(page);
  // Long enough for the map's own first requests and anything lazy behind them.
  await page.waitForTimeout(4000);
  expect(urls.filter(boardish)).toEqual([]);
  expect(boardAsked(page)).toEqual([]);
  expect(await keys()).not.toContain("meteoair.pilot");
});

test("meteoair's page before a flight loads nothing of the board and asks nothing of it", async ({ page }) => {
  await serveArchive(page);
  const keys = await watchStorage(page);
  const urls = watchRequests(page);
  await page.goto(`/meteoair.html?${VIEW}`);
  await expect(page.locator(".landing")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(4000);
  expect(urls.filter(boardish)).toEqual([]);
  expect(boardAsked(page)).toEqual([]);
  expect(await keys()).not.toContain("meteoair.pilot");
});

test.describe("in flight, on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "the 3D map's first bring-up is tried on a desktop");
  // One flight at a time: each is drawn by a software renderer.
  test.describe.configure({ mode: "default" });
  test.use({ viewport: { width: 1024, height: 640 } });

  test.beforeEach(async ({ page }) => {
    test.setTimeout(240_000);
    await noGeocoder(page);
    await emptyAircraft(page);
    await serveArchive(page);
  });

  test("a live flight goes on the board: a pilot made, a flight started, its track sent, its rank beside the one score", async ({ page }) => {
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect.poll(() => asked(page), { timeout: 30_000 }).toContain("POST /flights");
    // The socket, for the day's board, opens on its own; of the rest:
    const requests = boardAsked(page).filter((request) => request.path !== "socket");
    // Turnstile's script first, then a pilot made with its token, then the flight started with another, as that pilot.
    expect(requests[0].path).toBe("turnstile");
    const made = requests.find((request) => request.path === "/pilots")!;
    expect(made.body).toEqual({ turnstile: TEST_TOKEN });
    expect(made.authorization).toBeNull();
    const started = requests.find((request) => request.path === "/flights")!;
    expect(started.body).toEqual({ turnstile: TEST_TOKEN });
    expect(started.authorization).toBe(`Bearer ${STAND_IN_PILOT}`);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("meteoair.pilot") ?? "null")?.callsign)).toBe(STAND_IN_CALLSIGN);

    // The track, on a timer: samples of [t, lon, lat, altitude], each later than the last.
    await expect.poll(() => asked(page), { timeout: 45_000 }).toContain("POST /flights/{id}/track");
    const batch = boardAsked(page).find((request) => request.path.endsWith("/track"))!;
    const samples = batch.body!.samples as number[][];
    expect(samples.length).toBeGreaterThan(0);
    for (const [index, sample] of samples.entries()) {
      expect(sample).toHaveLength(4);
      if (index) expect(sample[0]).toBeGreaterThan(samples[index - 1][0]);
    }
    expect(samples[0][1]).toBeGreaterThan(9);
    expect(samples[0][2]).toBeGreaterThan(50);
    expect(batch.authorization).toBe(`Bearer ${STAND_IN_PILOT}`);

    // Its rank beside the cockpit's score, which takes the board's in: pressed, the day's board, the pilot's own entry marked.
    await expect(boardReadout(page)).toHaveText("#2");
    // The one score takes the board's in: its 1,234, and whatever the cockpit has earned since.
    const score = deck(page).locator(".readouts span.score");
    await expect.poll(async () => Number((await score.textContent())?.split(" ")[0].replace(/,/g, "")), { timeout: 10_000 }).toBeGreaterThanOrEqual(1234);
    await boardReadout(page).click();
    await expect(boardCard(page)).toBeVisible();
    await expect(boardCard(page)).toContainText(STAND_IN_CALLSIGN);
    const top = boardCard(page).getByRole("list", { name: "Today's top twenty" }).getByRole("listitem");
    await expect(top).toHaveCount(3);
    await expect(top.nth(1)).toHaveAttribute("aria-current", "true");
    // Not the namesake: another pilot, by the board's key.
    await expect(top.nth(2)).toContainText(STAND_IN_CALLSIGN);
    await expect(top.nth(2)).not.toHaveAttribute("aria-current", "true");
    await expect(top.nth(0)).not.toHaveAttribute("aria-current", "true");
    await boardCard(page).getByRole("button", { name: "Close today's board" }).click();
    await expect(boardCard(page)).toHaveCount(0);

    // Ended in the cockpit, ended on the board.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog", { name: "End the flight?" })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(() => asked(page), { timeout: 30_000 }).toContain("POST /flights/{id}/end");
  });

  test("with the board out of reach the flight goes on, on the cockpit's score alone", async ({ page }) => {
    scriptBoard(page, { "POST /pilots": Array.from({ length: 20 }, () => "network" as const) });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect.poll(() => asked(page), { timeout: 30_000 }).toContain("POST /pilots");
    const before = (await flown(page)) ?? 0;
    await expect.poll(async () => (await flown(page)) ?? 0, { timeout: 30_000 }).toBeGreaterThan(before + 2);
    // No rank to say: the board, to be opened.
    await expect(boardReadout(page)).toHaveText("Board");
    await boardReadout(page).click();
    await expect(boardCard(page)).toContainText("Can't reach the board just now");
    expect(asked(page)).not.toContain("POST /flights");
  });

  test("a check Turnstile's side refuses twice leaves the flight off the board, and says so", async ({ page }) => {
    scriptBoard(page, { "POST /flights": [{ status: 403, body: { detail: "turnstile" } }, { status: 403, body: { detail: "turnstile" } }] });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect(deck(page).getByText("No board for this flight: the cockpit's score only")).toBeVisible({ timeout: 30_000 });
    await expect(boardReadout(page)).toHaveText("Off");
    expect(asked(page).filter((request) => request === "POST /flights")).toHaveLength(2);
    // And the flight flies on.
    const before = (await flown(page)) ?? 0;
    await expect.poll(async () => (await flown(page)) ?? 0, { timeout: 30_000 }).toBeGreaterThan(before + 1);
  });

  test("a check that has to ask the reader is an invitation on a card of the deck's; flown on alone, it does not come back", async ({ page }) => {
    await page.addInitScript(() => { (window as any).__turnstileAsks = true; });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    const check = page.getByRole("region", { name: "Join multiplayer" });
    // Asked for the pilot: the card is up, and nothing has gone to the board.
    await expect(check).toBeVisible({ timeout: 30_000 });
    await expect(check).toContainText("Confirm you're human");
    expect(asked(page)).not.toContain("POST /pilots");
    // Answered, Turnstile's "Success!" stays drawn until the next check, but folded away with the card once the deck
    // has heard (a few microtasks): measured then, before the pilot is made and the flight asked for.
    const left = await page.evaluate(async () => {
      (window as any).__turnstileAnswer();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const card = document.querySelector(".board-check")!;
      return { label: card.getAttribute("aria-label"), height: card.getBoundingClientRect().height, text: card.textContent?.trim() };
    });
    expect(left).toEqual({ label: null, height: 0, text: "Success!" });
    await expect.poll(() => asked(page), { timeout: 30_000 }).toContain("POST /pilots");
    // Asked again for the flight, and flown on alone this time: off the board, as a flight without multiplayer is.
    await expect(check).toBeVisible({ timeout: 30_000 });
    await expect(check).toContainText("We won't ask again until you plan a new flight.");
    await check.getByRole("button", { name: "Continue flying alone" }).click();
    await expect(check).toBeHidden();
    await expect(boardReadout(page)).toHaveCount(0);
    // Started again in the cockpit, nothing is asked: neither of the reader nor of the board.
    const flight = () => page.evaluate(() => (window as any).flightPilot.telemetry.flight as number);
    const first = await flight();
    await page.evaluate(() => (window as any).flightPilot.act("restart"));
    await expect.poll(flight, { timeout: 30_000 }).toBeGreaterThan(first);
    await curtainUp(page);
    await page.waitForTimeout(1500);
    await expect(check).toBeHidden();
    expect(asked(page)).not.toContain("POST /flights");
  });

  test("a flight the board stops counting says so, and why", async ({ page }) => {
    scriptBoard(page, {
      "POST /flights/{id}/track": [{
        status: 409,
        body: { flight: "0123456789abcdef01234567", points: 300, rank: null, feats: [], clock: 30, refused_total: 61, ended: { at: "x", reason: "refused" } },
      }],
    });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect(deck(page).getByText("The board stopped counting this flight: track refused"))
      .toBeVisible({ timeout: 45_000 });
    // Unranked, and the one score takes in the board's 300 for what it counted.
    await expect(boardReadout(page)).toHaveText("Board");
    const score = deck(page).locator(".readouts span.score");
    await expect.poll(async () => Number((await score.textContent())?.split(" ")[0].replace(/,/g, "")), { timeout: 10_000 }).toBeGreaterThanOrEqual(300);
  });

  test("a flight let go of while the page was away goes on the board again, without a word", async ({ page }) => {
    scriptBoard(page, {
      "POST /flights/{id}/track": [{
        status: 409,
        body: { flight: "0123456789abcdef01234567", points: 0, rank: null, feats: [], clock: 5, refused_total: 0, ended: { at: "x", reason: "idle" } },
      }],
    });
    await page.addInitScript(() => {
      const said: string[] = [];
      (window as any).boardSaid = said;
      new MutationObserver(() => {
        const note = document.querySelector(".board-note")?.textContent;
        if (note) said.push(note);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect.poll(() => asked(page).filter((request) => request === "POST /flights").length, { timeout: 45_000 }).toBe(2);
    await expect.poll(() => asked(page).filter((request) => request === "POST /flights/{id}/track").length, { timeout: 45_000 }).toBeGreaterThan(1);
    expect(await page.evaluate(() => (window as any).boardSaid)).toEqual([]);
    expect(asked(page).filter((request) => request === "POST /flights")).toHaveLength(2);
  });

  test("a flight on the board joins its airspace, and the aircraft heard there are drawn and charted", async ({ page }) => {
    const urls = watchRequests(page);
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    // Joined with the board's credential and flight, in the frame; the address carries neither.
    await expect.poll(() => airspaceHeard(page).texts, { timeout: 45_000 }).toContainEqual({ type: "join", pilot: STAND_IN_PILOT, flight: STAND_IN_FLIGHT });
    for (const url of airspaceHeard(page).urls) {
      expect(url).toMatch(/\/v3\/air\/airspace$/);
      expect(url).not.toContain(STAND_IN_PILOT);
    }
    await expect.poll(() => airspaceHeard(page).states, { timeout: 15_000 }).toBeGreaterThan(3);
    // No one else in the sky: nothing that draws them is fetched.
    await page.waitForTimeout(2000);
    expect(urls.filter(trafficish)).toEqual([]);
    expect((await flightTraffic(page))?.renderer).toBe("none");

    // Two aircraft near: heard, charted, drawn as models, and only now what draws them fetched.
    scriptBoard(page, {}, { aircraft: [{ id: 41, callsign: "F-BSKE", north: 1500, east: 0 }, { id: 42, callsign: "OE-KXR", key: STAND_IN_KEYS.ahead, north: 0, east: 3000 }] });
    await expect.poll(async () => (await flightTraffic(page))?.heard, { timeout: 20_000 }).toBe(2);
    await expect.poll(async () => (await flightTraffic(page))?.renderer, { timeout: 30_000 }).toBe("ready");
    expect(urls.filter(trafficish).length).toBeGreaterThan(0);
    await expect.poll(async () => (await flightTraffic(page))?.drawn.models, { timeout: 30_000 }).toBe(2);
    await expect(page.getByRole("group", { name: "Map around the aircraft" })).toBeVisible();
    await expect.poll(async () => (await flightTraffic(page))?.charted, { timeout: 30_000 }).toBe(2);
    // The one ahead has a pin, as a storm has its mark; picked, its pilot's card: whose aircraft it is, where they stand today,
    // and their aircraft close up, drawn in the room the card leaves for it.
    await expect.poll(() => page.evaluate(() => (window as any).flightTraffic?.labels as string[] | undefined), { timeout: 30_000 }).toContain("OE-KXR");
    const pin = deck(page).locator(".traffic-pins .pin").filter({ hasText: "OE-KXR" });
    const card = deck(page).getByRole("region", { name: "OE-KXR, followed" });
    await expect(card).toHaveCount(0);
    expect(await closeUp(page)).toBeNull();
    // It moves with its aircraft: picked where it is, not where it was.
    await pin.dispatchEvent("click");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Rank 1 today · 5,120 points");
    await expect(card.getByRole("img", { name: "OE-KXR's aircraft, live" })).toBeVisible();
    await expect.poll(async () => (await closeUp(page))?.frames ?? 0, { timeout: 30_000 }).toBeGreaterThan(3);
    const drawing = await closeUp(page);
    expect(drawing).toMatchObject({ id: 42, callsign: "OE-KXR" });
    // The full model where the flight has the room, the light one where not; served empty here, the full model draws nothing, so the light one.
    expect(["full", "light"]).toContain(drawing.model);
    expect(drawing.drawCalls).toBeGreaterThan(1);
    expect(drawing.rect.w).toBeGreaterThan(0);

    // Its aircraft goes behind: its pin leaves the view, its card stays, still drawing it.
    scriptBoard(page, {}, { aircraft: [{ id: 41, callsign: "F-BSKE", north: 1500, east: 0 }, { id: 42, callsign: "OE-KXR", key: STAND_IN_KEYS.ahead, north: 0, east: -4000 }] });
    await expect.poll(() => page.evaluate(() => (window as any).flightTraffic?.labels as string[]), { timeout: 30_000 }).not.toContain("OE-KXR");
    const before = (await closeUp(page))!.frames;
    await expect.poll(async () => (await closeUp(page))?.frames ?? 0, { timeout: 30_000 }).toBeGreaterThan(before + 3);
    await expect(card).toBeVisible();

    // Closed, it is drawn no more.
    await card.getByRole("button", { name: "Stop following this pilot" }).dispatchEvent("click");
    await expect(card).toHaveCount(0);
    expect(await closeUp(page)).toBeNull();

    // In the view with nothing of the aircraft or its instruments, the pins are there to be picked all the same.
    await page.keyboard.press("KeyV");
    await page.keyboard.press("KeyV");
    await expect(deck(page)).toHaveClass(/view-clean/);
    scriptBoard(page, {}, { aircraft: [{ id: 42, callsign: "OE-KXR", key: STAND_IN_KEYS.ahead, north: 0, east: 3000 }] });
    await expect.poll(() => page.evaluate(() => (window as any).flightTraffic?.labels as string[]), { timeout: 30_000 }).toContain("OE-KXR");
    await pin.dispatchEvent("click");
    await expect(card).toBeVisible();
  });

  test("an airspace that refuses the socket leaves the flight and the board as they were", async ({ page }) => {
    scriptBoard(page, {}, { airspace: "refuse" });
    await page.goto(FLIGHT);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect.poll(() => airspaceHeard(page).urls.length, { timeout: 45_000 }).toBeGreaterThan(0);
    await expect.poll(() => asked(page), { timeout: 45_000 }).toContain("POST /flights/{id}/track");
    await expect(boardReadout(page)).toHaveText("#2");
    const before = (await flown(page)) ?? 0;
    await expect.poll(async () => (await flown(page)) ?? 0, { timeout: 30_000 }).toBeGreaterThan(before + 2);
    // Tried again after thirty seconds, not at once and again and again.
    expect(airspaceHeard(page).urls.length).toBeLessThanOrEqual(2);
  });

  test("with multiplayer off in the plan, a live flight loads nothing of the board or of Turnstile", async ({ page }) => {
    const urls = watchRequests(page);
    await page.goto(`/meteoair.html?${VIEW}`);
    await page.getByRole("button", { name: "Plan a flight" }).click();
    const plan = page.getByRole("region", { name: "Flight plan" });
    await expect(plan).toBeVisible({ timeout: 120_000 });
    await curtainUp(page);
    const multiplayer = plan.getByRole("checkbox", { name: "Multiplayer" });
    await expect(multiplayer).toBeChecked();

    // Another day: off, and said; back on the live radar, as it was.
    const when = plan.getByRole("combobox", { name: "When" });
    await when.selectOption({ index: 3 });
    await expect(multiplayer).not.toBeChecked();
    await expect(multiplayer).toBeDisabled();
    await expect(plan.getByRole("status").filter({ hasText: "only live weather is multiplayer" })).toBeVisible();
    await when.selectOption("now");
    await expect(multiplayer).toBeChecked();
    await expect(multiplayer).toBeEnabled();

    // Turned off by the reader, and flown: remembered, and nothing asked of the board.
    await multiplayer.uncheck();
    await plan.getByRole("button", { name: "Take off" }).click();
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await page.waitForTimeout(5000);
    expect(boardAsked(page)).toEqual([]);
    // Studio and its deck ask these three whether there is a board and others at all: none of them is the board's own code.
    expect(urls.filter((url) => boardish(url) && !/\/flight\/(board\/(config|multiplayer)|airspace\/shared)\./.test(url))).toEqual([]);
    await expect(boardReadout(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("meteoair.alone"))).toBe("1");
  });

  test("a flight through a past moment starts no board flight", async ({ page }) => {
    await page.goto(`${FLIGHT}&at=${new Date((RECORDED_STEP - 3600) * 1000).toISOString().slice(0, 16)}Z`);
    await expect(deck(page)).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await page.waitForTimeout(5000);
    expect(boardAsked(page)).toEqual([]);
    await expect(boardReadout(page)).toHaveCount(0);
  });
});
