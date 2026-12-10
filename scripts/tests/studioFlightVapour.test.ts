import assert from "node:assert/strict";
import test from "node:test";
import { NO_VAPOUR, seen, vapourOf } from "../../src/lib/studio/flight/vapour.ts";
import type { AirFlow } from "../../src/lib/studio/flight/vapour.ts";

const cruise: AirFlow = { load: 1, mach: 0.78, speed: 230, flaps: 0, thrust: 0.6, humidity: 0.3, rain: 0, height: 10000, onGround: false };

test("an aircraft in steady flight in clear air makes nothing visible", () => {
  assert.equal(seen(vapourOf({ ...cruise, mach: 0.6, speed: 200, thrust: 0 })), false);
  assert.deepEqual(NO_VAPOUR, { veil: 0, tips: 0, flaps: 0, cone: 0, mist: 0, haze: 0, spray: 0 });
});

test("a hard pull condenses a veil over the wing, more in moist air and none in dry", () => {
  const humid = vapourOf({ ...cruise, load: 2.8, humidity: 0.8 });
  const clear = vapourOf({ ...cruise, load: 2.8, humidity: 0 });
  const dry = vapourOf({ ...cruise, load: 2.8, humidity: 0 });
  assert.ok(humid.veil > 0.5);
  assert.ok(humid.veil > clear.veil);
  assert.equal(dry.veil, clear.veil);
  assert.ok(clear.veil < 0.3);
});

test("the veil grows with the pull", () => {
  const veils = [1, 1.8, 2.4, 3].map((load) => vapourOf({ ...cruise, load, humidity: 0.6 }).veil);
  for (let i = 1; i < veils.length; i++) assert.ok(veils[i]! >= veils[i - 1]!);
  assert.ok(veils[3]! > veils[0]!);
});

test("the cone round the rear is at its most near the speed of sound and gone well short of it", () => {
  const at = vapourOf({ ...cruise, mach: 0.98, humidity: 0.5 }).cone;
  assert.ok(at > 0.6);
  assert.ok(vapourOf({ ...cruise, mach: 0.7, humidity: 0.5 }).cone < 0.01);
  assert.ok(vapourOf({ ...cruise, mach: 1.3, humidity: 0.5 }).cone < 0.01);
});

test("vortices come off the wingtips slow and loaded, and off the flaps with the flaps out", () => {
  const slow = vapourOf({ ...cruise, load: 2, speed: 90, humidity: 0.7 });
  const fast = vapourOf({ ...cruise, load: 2, speed: 230, humidity: 0.7 });
  assert.ok(slow.tips > fast.tips);
  const flapped = vapourOf({ ...cruise, load: 1.2, speed: 75, flaps: 0.8, humidity: 0.7 });
  assert.ok(flapped.flaps > 0.2);
  assert.equal(vapourOf({ ...cruise, flaps: 0 }).flaps, 0);
});

test("a wing in cloud streams mist, and the more the denser the cloud", () => {
  const thin = vapourOf({ ...cruise, humidity: 0.3 }).mist;
  const thick = vapourOf({ ...cruise, humidity: 1 }).mist;
  assert.ok(thick > thin);
  assert.ok(thick > 0.8);
});

test("on the ground there is spray off the wheels only on a wet runway and at speed, and shimmer behind the engines at thrust", () => {
  const rolling = { ...cruise, onGround: true, height: 0, speed: 60, load: 1, mach: 0.18, thrust: 1 };
  assert.equal(vapourOf({ ...rolling, rain: 0 }).spray, 0);
  assert.ok(vapourOf({ ...rolling, rain: 0.8 }).spray > 0.9);
  assert.equal(vapourOf({ ...rolling, rain: 0.8, speed: 5 }).spray, 0);
  assert.ok(vapourOf(rolling).haze > 0.3);
  assert.equal(vapourOf({ ...rolling, thrust: 0, rain: 0 }).haze, 0);
});

test("nothing condenses on a wing that is on the ground", () => {
  const down = vapourOf({ ...cruise, onGround: true, load: 3, humidity: 1, mach: 0.9 });
  assert.equal(down.veil + down.cone + down.tips + down.flaps + down.mist, 0);
});

test("every amount stays within 0 to 1", () => {
  const extreme = vapourOf({ load: 9, mach: 1, speed: 400, flaps: 1, thrust: 1, humidity: 1, rain: 1, height: 0, onGround: false });
  for (const amount of Object.values(extreme)) assert.ok(amount >= 0 && amount <= 1, `${amount}`);
});
