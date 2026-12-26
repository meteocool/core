import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import { turnstileTokens } from "../../src/lib/studio/flight/board/turnstile.ts";

/** Turnstile's widget, stood in for: it does what the test has it do, and counts how often it was reset. */
function widget() {
  let options: Record<string, (value?: string) => void> = {};
  const seen = { resets: 0, runs: 0, removed: 0 };
  (globalThis as unknown as { window: object }).window = {
    turnstile: {
      render: (_: unknown, given: typeof options) => { options = given; return "w"; },
      execute: () => { seen.runs += 1; },
      reset: () => { seen.resets += 1; },
      remove: () => { seen.removed += 1; },
    },
  };
  return { seen, say: (what: string, value?: string) => options[what]?.(value) };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("a check that has to ask puts its card up where it may, and the answer is the token", async () => {
  const turnstile = widget();
  const tokens = turnstileTokens("key");
  tokens.place({} as HTMLElement);
  const token = tokens.token(true);
  await settled();
  turnstile.say("before-interactive-callback");
  assert.equal(get(tokens.asking), true);
  turnstile.say("after-interactive-callback");
  turnstile.say("callback", "answered");
  assert.equal(await token, "answered");
  assert.equal(get(tokens.asking), false);
  tokens.dispose();
});

test("asked for quietly, a check that has to ask gives no token and never puts its card up", async () => {
  const turnstile = widget();
  const tokens = turnstileTokens("key");
  tokens.place({} as HTMLElement);
  const shown: boolean[] = [];
  const stop = tokens.asking.subscribe((asking) => shown.push(asking));
  const token = tokens.token(false);
  const refused = assert.rejects(token);
  await settled();
  const before = turnstile.seen.resets;
  turnstile.say("before-interactive-callback");
  await refused;
  // Taken back, so nothing is left waiting for an answer out of sight.
  assert.equal(turnstile.seen.resets, before + 1);
  assert.ok(!shown.includes(true));
  stop();
  tokens.dispose();
});

test("asked for quietly, a check with nothing to ask still gives its token", async () => {
  const turnstile = widget();
  const tokens = turnstileTokens("key");
  tokens.place({} as HTMLElement);
  const token = tokens.token(false);
  await settled();
  turnstile.say("callback", "passed");
  assert.equal(await token, "passed");
  tokens.dispose();
});
