import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, open3d, openRadar } from "./app";
import { liveEvent } from "./offline";

/**
 * Live lightning is the whole world's. A strike off screen has neither map
 * drawn again, but is kept: it is there when the reader gets to it. On the 3D
 * map that holds for a camera that is tilted and one that moves.
 */

const HERE = [1.1e6, 6.5e6];
/** Northern Australia. */
const AWAY = [1.45e7, -1.4e6];

test.beforeEach(({ page }) => page.route("**/lightning_cache", (route) => route.fulfill({ json: [] })));

/** Strikes now, at these places, in EPSG:3857 metres, a millisecond apart. */
async function strike(page: Page, ...places: number[][]): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  for (const [i, [lon, lat]] of places.entries()) await liveEvent(page, "lightning", { lon, lat, time: now + i + 0.25 });
}

const kept = (page: Page) => page.evaluate(() => (window as any).ll.getSource().getSource().getFeatures().length);

test("on the flat map a strike far away draws nothing, and is there after a pan", async ({ page }) => {
  await openRadar(page, "/?layer=radar&latLonZ=50.50000,10.00000,7.00");
  await curtainUp(page);
  await page.evaluate(() => {
    (window as any).draws = 0;
    (window as any).ll.on("change", () => { (window as any).draws += 1; });
  });
  const draws = () => page.evaluate(() => (window as any).draws);
  const marks = () => page.evaluate(() => (window as any).ll.getSource().getFeatures().length);

  await strike(page, AWAY, [AWAY[0] + 1e5, AWAY[1]]);
  await expect.poll(() => kept(page)).toBe(2);
  expect(await draws()).toBe(0);

  await strike(page, HERE);
  await expect.poll(marks).toBe(1);
  expect(await draws()).toBeGreaterThan(0);

  // Back from the background, the page asks for the newest strikes again, on top of those it has.
  const asked = page.waitForResponse("**/lightning_cache");
  await page.evaluate(() => window.enterForeground?.());
  await (await asked).finished();
  await strike(page, [AWAY[0] + 2e5, AWAY[1]]);
  await expect.poll(() => kept(page)).toBe(4);

  await page.evaluate((to) => (window as any).lm.getCurrentMap().getView().setCenter(to), AWAY);
  await expect.poll(marks).toBe(3);
});

test.describe("in three dimensions", () => {
  // A wide screen, small for the software renderers to draw in time; without storms, for the same.
  test.use({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });
  test.beforeEach(({ page }) => page.route(/\/cells\/volumes(\?|$)/, (route) => route.fulfill({ json: { volumes: [], reference_time: null } })));

  test("a strike far away draws nothing till the camera sets off, and one at the top of a tilted view is drawn", async ({ page }) => {
    test.slow();
    await open3d(page, "/?layer=cells3d&latLonZ=50.50000,10.00000,8.00&pitch=76&bearing=30");
    // Its first frames take software renderers seconds each.
    await expect.poll(() => page.evaluate(() => {
      const { gl } = (window as any).lm.getCapability("cells3d");
      return Boolean(gl?.getSource("strikes")) && gl.loaded() && !gl.isMoving();
    }), { timeout: 60_000 }).toBe(true);
    await page.evaluate(() => {
      const source = (window as any).lm.getCapability("cells3d").gl.getSource("strikes");
      const set = source.setData.bind(source);
      (window as any).drawn = [];
      source.setData = (data: any) => { (window as any).drawn.push(data.features.length); return set(data); };
    });
    const drawn = () => page.evaluate(() => (window as any).drawn);

    await strike(page, AWAY, [AWAY[0] + 1e5, AWAY[1]]);
    await expect.poll(() => kept(page)).toBe(2);
    // Longer than a burst of strikes is gathered for on this map.
    await page.waitForTimeout(1500);
    expect(await drawn()).toEqual([]);

    // There and back, as a link or a search moves it: they are on the map by the time it is there.
    expect(await page.evaluate(() => {
      const { gl } = (window as any).lm.getCapability("cells3d");
      const home = gl.getCenter();
      gl.jumpTo({ center: [130.3, -12.4] });
      const there = [...(window as any).drawn];
      gl.jumpTo({ center: home });
      return there;
    })).toEqual([2]);

    // The farthest ground in the corner of the screen: just under the horizon.
    const far = await page.evaluate(() => {
      const { gl } = (window as any).lm.getCapability("cells3d");
      const { clientWidth, clientHeight } = gl.getContainer();
      const half = (gl.getVerticalFieldOfView() * Math.PI) / 360;
      const horizon = clientHeight / 2 - (clientHeight / 2 / Math.tan(half)) * Math.tan(((90 - gl.getPitch()) * Math.PI) / 180) * 0.84;
      const { lng, lat } = gl.unproject([clientWidth - 1, Math.max(0, horizon)]);
      return [(lng * 20037508.34) / 180, (Math.asinh(Math.tan((lat * Math.PI) / 180)) * 20037508.34) / Math.PI];
    });
    expect(Math.hypot(far[0] - HERE[0], far[1] - HERE[1])).toBeGreaterThan(2e5);
    await strike(page, far);
    // A software renderer still draws the way back, seconds a frame, before it hears of the strike.
    await expect.poll(async () => (await drawn()).at(-1), { timeout: 30_000 }).toBe(3);
  });
});
