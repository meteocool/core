import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { currentPress, pressAnswered, watchPresses } from "../../src/lib/mapPress.ts";
import { pointMenuAt } from "../../src/stores.ts";

/**
 * Which taps on the map ask about the place under them: not one that put
 * something away or stopped a gliding map, read as the press begins, before
 * what it closes has closed.
 */

const globals = globalThis as unknown as { window: unknown; document: unknown };
const before = { window: globals.window, document: globals.document };
/** What `document` finds open, by the selector it is asked. */
let open: (selector: string) => boolean;
let page: EventTarget;

const press = (isPrimary = true) => page.dispatchEvent(Object.assign(new Event("pointerdown"), { isPrimary }));

beforeEach(() => {
  open = () => false;
  page = new EventTarget();
  globals.window = page;
  globals.document = {
    querySelector: (selector: string) => (open(selector) ? {} : null),
    querySelectorAll: () => [],
  };
  pointMenuAt.set(null);
});
afterEach(() => { Object.assign(globals, before); });

test("a press on a still map with nothing open is a plain one", () => {
  const stop = watchPresses(() => false);
  press();
  assert.deepEqual(currentPress(), { plain: true, held: false });
  stop();
});

test("one that puts the point menu or a popup away is not", () => {
  const stop = watchPresses(() => false);
  pointMenuAt.set([50, 9]);
  press();
  // Closed by the same press, further down the line.
  pointMenuAt.set(null);
  assert.equal(currentPress().plain, false);
  open = (selector) => selector.includes("aria-expanded");
  press();
  assert.equal(currentPress().plain, false);
  open = () => false;
  press();
  assert.equal(currentPress().plain, true);
  stop();
});

test("nor is one that stops a gliding map", () => {
  let gliding = true;
  const stop = watchPresses(() => gliding);
  press();
  gliding = false;
  assert.equal(currentPress().plain, false);
  stop();
});

test("a hold stays one past the next press, and a second finger begins none", () => {
  const stop = watchPresses(() => false);
  press();
  pressAnswered();
  const held = currentPress();
  press(false);
  assert.equal(currentPress(), held);
  press();
  assert.equal(held.held, true);
  assert.equal(currentPress().held, false);
  stop();
});
