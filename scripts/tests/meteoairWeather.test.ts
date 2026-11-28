import assert from "node:assert/strict";
import { test } from "node:test";
import { isFlightPage, weatherChoice } from "../../src/weatherSource.ts";
import { worthFlying, WORTHY_DBZ, WORTHY_STRIKES } from "../../src/lib/studio/flight/fallback.ts";
import { flightLinkUrl } from "../../src/lib/studio/flightLink.ts";

const at = (pathname: string, search = "", hash = "") => ({ pathname, search, hash });

test("only the flight's page takes the live weather from its address", () => {
  assert.ok(isFlightPage(at("/meteoair.html")) && isFlightPage(at("/meteoair")) && isFlightPage(at("/", "", "#meteoair")));
  assert.ok(!isFlightPage(at("/")) && !isFlightPage(at("/index.html", "", "#map")));
  assert.equal(weatherChoice(at("/meteoair.html", "?weather=LIVE")), "live");
  // A recorded storm no longer served: the live weather, as if nothing were asked.
  assert.equal(weatherChoice(at("/meteoair.html", "?weather=demo")), null);
  assert.equal(weatherChoice(at("/meteoair.html", "?weather=other")), null);
  // The radar map never: a link there with it is the live map.
  assert.equal(weatherChoice(at("/", "?weather=live")), null);
});

test("a storm is worth flying with a heavy core and lightning going on in it, not rain alone", () => {
  assert.ok(worthFlying([{ peakDbz: WORTHY_DBZ, strikes: WORTHY_STRIKES }]));
  // Sea clutter at 59 dBZ with no lightning, and a stray flash in a shower, are not.
  assert.ok(!worthFlying([{ peakDbz: 59, strikes: 0 }, { peakDbz: 38, strikes: 40 }, { peakDbz: 52, strikes: WORTHY_STRIKES - 1 }]));
  assert.ok(!worthFlying([]));
});

test("a flight's link carries no weather of its own", () => {
  const start = { lat: 45.3, lon: 9.3, heading: null, altitude: null, speed: null, view: "cockpit" as const };
  assert.ok(!flightLinkUrl("https://meteocool.com", start).includes("weather="));
});

test("a flight's link is made on app.meteocool.com on production, which the apps claim; elsewhere on its own site", async () => {
  const { flightLinkOrigin } = await import("../../src/lib/studio/flightLink.ts");
  assert.equal(flightLinkOrigin("https://meteocool.com", true), "https://app.meteocool.com");
  assert.equal(flightLinkOrigin("https://app.meteocool.com", true), "https://app.meteocool.com");
  assert.equal(flightLinkOrigin("https://next.meteocool.com", false), "https://next.meteocool.com");
});

test("a moment shared over the old recorded storm opens on the live weather, and its link still reads", async () => {
  const { writeSnapshot } = await import("../../src/lib/studio/snapshot.ts");
  const { readFlightLink } = await import("../../src/lib/studio/flightLink.ts");
  const demo = writeSnapshot({ weather: "demo" });
  assert.equal(weatherChoice(at("/meteoair.html", `?fly=45.3,9.3&s=${demo}`)), null);
  assert.equal(weatherChoice(at("/meteoair.html", `?fly=45.3,9.3&s=${demo}&weather=demo`)), null);
  assert.equal(readFlightLink(`?fly=45.3,9.3&s=${demo}&weather=demo`)?.lat, 45.3);
  assert.equal(weatherChoice(at("/meteoair.html", `?fly=45.3,9.3&s=${writeSnapshot({ weather: "live" })}`)), "live");
  assert.equal(weatherChoice(at("/meteoair.html", `?fly=45.3,9.3&s=${demo}&weather=live`)), "live");
  assert.equal(weatherChoice(at("/", `?s=${demo}`)), null);
});
