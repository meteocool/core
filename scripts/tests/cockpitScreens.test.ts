import assert from "node:assert/strict";
import test from "node:test";
import { CockpitScreens } from "../../src/components/studio/flight/cockpitScreens.ts";
import type { CockpitInputs } from "../../src/components/studio/flight/cockpitScreens.ts";
import { chosenMap, FlightMap } from "../../src/components/studio/flight/flightMap.ts";
import { RANGES_NM } from "../../src/components/studio/flight/minimap.ts";
import { COCKPIT_SCREENS } from "../../src/lib/studio/flight/cockpit.ts";
import type { Telemetry } from "../../src/lib/studio/flight/pilot.ts";

/** A canvas that takes whatever is drawn on it, and says what its context was asked for as. */
const asked: Array<{ willReadFrequently?: boolean } | undefined> = [];
const context = (): unknown => new Proxy({}, {
  get: (kept: Record<PropertyKey, unknown>, name) => kept[name] ?? ((): unknown => (
    name === "measureText" ? { width: 10 } : { addColorStop: () => undefined })),
  set: (kept: Record<PropertyKey, unknown>, name, value) => { kept[name] = value; return true; },
});
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    createElement: () => ({
      width: 0, height: 0,
      getContext: (_: string, options?: { willReadFrequently?: boolean }) => { asked.push(options); return context(); },
    }),
  },
});

const telemetryAt = (time: number): Telemetry => ({
  time,
  state: {
    lon: 5, lat: 43, altitude: 4000, heading: 60, pitch: 2, roll: 0, throttle: 0.5, spool: 0.5, tas: 180, flightPath: 0,
    verticalSpeed: 0, onGround: false, autobrake: false, angleOfAttack: 2,
  },
  ias: 150, mach: 0.6, ground: 0, radarAltitude: 4000, target: null, airport: null, dbz: null, cloud: 0, rain: 0, turbulence: 0, severity: 0,
  wind: null, draft: 0, temperature: -10, storms: [], marks: [], rays: null, chart: { storms: [], target: null }, section: null, fade: 0, brake: 0,
} as unknown as Telemetry);

const inputs = {
  status: {
    warnings: [], alarms: [], silenced: false, autopilot: false, warp: false, recording: false, flaps: 0, spoilers: "in", reverse: false,
    alphaFloor: false, thrustLocked: false, clearSky: true,
  },
  scan: null, brakes: { autobrake: false, parking: false }, colormap: "classic", radarTiles: () => [],
} as unknown as CockpitInputs;

/** How many times each picture was redrawn, a frame each, over so many seconds at sixty a second; the first frame left out. */
function flown(screens: CockpitScreens, seconds: number): number[] {
  const versions = () => new Map(screens.screens.map(({ source, version }) => [source, version ?? 0]));
  screens.draw(telemetryAt(0), inputs);
  let before = versions();
  const frames: number[] = [];
  for (let frame = 1; frame <= seconds * 60; frame += 1) {
    screens.draw(telemetryAt(frame / 60), inputs);
    const after = versions();
    frames.push([...after].filter(([source, version]) => version !== before.get(source)).length);
    before = after;
  }
  return frames;
}

test("on a phone the flight deck's screens take turns: one is redrawn a frame, and all of them come up", () => {
  asked.length = 0;
  const screens = new CockpitScreens(true);
  assert.ok(asked.some((options) => options?.willReadFrequently));
  const frames = flown(screens, 4);
  assert.ok(frames.every((count) => count <= 1), String(Math.max(...frames)));
  // Not all of the time either: there are frames with nothing to send.
  assert.ok(frames.some((count) => count === 0));
  for (const { source, version, hidden } of screens.screens) if (!hidden && source.width !== 832) assert.ok((version ?? 0) >= 1);
  // The primary flight display is the one to fly by.
  assert.ok((screens.screens[0].version ?? 0) > 4 * 15);
});

test("anywhere else the two displays move with every frame", () => {
  const screens = new CockpitScreens(false);
  assert.ok(flown(screens, 1).every((count) => count >= 2));
  assert.equal(screens.screens[0].version, 61);
});

test("every screen covers what is behind it, and a light's picture has clear parts", () => {
  const { screens } = new CockpitScreens(false);
  assert.ok(screens.every(({ opaque, uv }) => (opaque === true) === (uv === undefined)));
});

test("the first officer's tablet has the map of the flight, and a tap on it steps the range the map outside has too", (t) => {
  const fetched: string[] = [];
  t.mock.method(globalThis, "fetch", (url: unknown) => {
    fetched.push(String(url));
    return Promise.resolve(new Response(null, { status: 404 }));
  });
  const map = new FlightMap({ flashing: () => [], radarTiles: () => [] });
  const screens = new CockpitScreens(false);
  const tablet = screens.screens.find(({ corners }) => corners === COCKPIT_SCREENS.foEfb)!;
  const draw = (time: number) => {
    map.follow(telemetryAt(time));
    screens.draw(telemetryAt(time), { ...inputs, map });
    return tablet.version ?? 0;
  };
  const first = draw(0);
  // The ground under it is asked for: it is the map that is drawn.
  assert.ok(fetched.length > 0 && fetched.every((url) => url.includes(".mvt")), fetched.join());
  // Tapped, it is drawn again on the next frame, not at its turn.
  const before = chosenMap.range;
  tablet.touch!.tap(0.5, 0.5);
  assert.equal(chosenMap.range, (before + 1) % RANGES_NM.length);
  assert.ok(draw(1 / 60) > first);
  for (let i = 1; i < RANGES_NM.length; i += 1) tablet.touch!.tap(0.5, 0.5);
  assert.equal(chosenMap.range, before);
  map.dispose();
  screens.dispose();
});
