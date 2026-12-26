import assert from "node:assert/strict";
import test from "node:test";
import { COCKPIT_CONTROLS, controlAlong, SEAT } from "../../src/lib/studio/flight/cockpit.ts";
import { CUES, cueOfAction, cueOfControl, cuePlaces, cuesOf, cuesOfInput } from "../../src/lib/studio/flight/cues.ts";
import { FLYER_CONTROLS } from "../../src/lib/studio/flight/flyer.ts";
import { NO_INPUT } from "../../src/lib/studio/flight/physics.ts";
import { lookedAlong } from "../../src/lib/studio/flight/view.ts";

test("every control of the airliner that has a key has a cue, its own or the one it shares; the Flyer's lever has one", () => {
  const cued = cuesOf(COCKPIT_CONTROLS);
  // The engines' master switches have no key, so no cue says one.
  const keyless = ["engine1", "engine2"];
  for (const name of Object.keys(COCKPIT_CONTROLS) as Array<keyof typeof COCKPIT_CONTROLS>) {
    if (keyless.includes(name)) continue;
    assert.ok(cued.includes(cueOfControl(name)), `${name} has no cue`);
  }
  assert.ok(!cued.includes("rudderTrim") && !cued.includes("masterCaution") && !cued.includes("elevatorLever"));
  assert.deepEqual(cuesOf(FLYER_CONTROLS), ["elevatorLever"]);
  for (const [name, cue] of Object.entries(CUES)) assert.ok(cue.keys.length > 0, `${name} names no key`);
});

test("a cue goes with the use of its control: a press, or what is held", () => {
  assert.equal(cueOfAction("flapsIn"), "flaps");
  assert.equal(cueOfAction("flapsOut"), "flaps");
  assert.equal(cueOfAction("silence"), "masterWarning");
  assert.equal(cueOfAction("pause"), null);
  assert.deepEqual(cuesOfInput(NO_INPUT), []);
  assert.deepEqual(cuesOfInput({ ...NO_INPUT, roll: 0.4 }), ["sidestick", "elevatorLever"]);
  assert.deepEqual(cuesOfInput({ ...NO_INPUT, yaw: -1, throttle: 1 }), ["pedals", "thrust"]);
});

test("a cue is placed where a click finds its control, and one out of the view is past the edge it is out by", () => {
  const [fov, aspect] = [70, 16 / 9];
  // Looking down at the pedestal: its levers are in the view, and a click on each cue's place is a click on its control.
  const down = { heading: 25, pitch: -55, roll: 0 };
  const places = cuePlaces(SEAT, down, fov, aspect, COCKPIT_CONTROLS, cuesOf(COCKPIT_CONTROLS));
  assert.equal(places.length, cuesOf(COCKPIT_CONTROLS).length);
  const inView = places.filter(({ x, y }) => x > 0 && x < 1 && y > 0 && y < 1);
  for (const name of ["thrust", "flaps", "speedBrake", "parkingBrake"]) assert.ok(inView.some((at) => at.name === name), `${name} is not in the view`);
  for (const at of inView) {
    assert.equal(controlAlong(SEAT, lookedAlong(down, at.x, at.y, fov, aspect), COCKPIT_CONTROLS)?.name, at.name);
  }
  // Looking ahead, the pedestal is below the view; and the sidestick, left of the seat, is not to the right.
  const ahead = cuePlaces(SEAT, { heading: 0, pitch: 0, roll: 0 }, fov, aspect, COCKPIT_CONTROLS, ["flaps", "sidestick"]);
  assert.ok(ahead[0].y > 1, `flaps at ${ahead[0].y}`);
  assert.ok(ahead[1].x < 0.5 && (ahead[1].x < 0 || ahead[1].y > 1), `sidestick at ${ahead[1].x}, ${ahead[1].y}`);
  // Behind the eye: far past an edge, not mirrored into the view.
  const behind = cuePlaces(SEAT, { heading: 180, pitch: 0, roll: 0 }, fov, aspect, COCKPIT_CONTROLS, ["autopilot"]);
  assert.ok(Math.abs(behind[0].x - 0.5) > 1 || Math.abs(behind[0].y - 0.5) > 1);
});
