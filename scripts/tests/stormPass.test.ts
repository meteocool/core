import assert from "node:assert/strict";
import test from "node:test";
import {
  PASS_ASK_EVERY_MS, apiPassText, makePassAsker, parsePassAnswer, staysPut,
} from "../../src/lib/stormPass.ts";
import type { Translate } from "../../src/locale/t.ts";

const WORDS: Record<string, string> = {
  "chase.pass.api.at": "around {time}",
  "chase.pass.api.over": "heading for you",
  "chase.pass.api.km": "about {km} km away",
  "chase.pass.api.km_side": "about {km} km away, to the {side}",
  "chase.pass.api.side": "passing to the {side}",
  "storm.compass.NW": "NW",
};
const t: Translate = (key, options) => Object.entries(options?.values ?? {})
  .reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), WORDS[key] ?? key);

/** 14:05 UTC. */
const AT = Date.UTC(2026, 11, 24, 14, 5) / 1000;
const ANSWER = { pass: { at: AT, over: false, away: 14, km: 3, side: "nw", observed: AT - 1200 } };

test("an answer is read a field at a time, and no pass is none", () => {
  assert.deepEqual(parsePassAnswer(ANSWER), { at: AT * 1000, over: false, awayKm: 14, km: 3, side: "nw" });
  assert.deepEqual(parsePassAnswer({ pass: { at: null, over: true, away: 2, km: null, side: null } }), {
    at: null, over: true, awayKm: 2, km: null, side: null,
  });
  assert.deepEqual(parsePassAnswer({ pass: { side: "up", km: -1 } }), { at: null, over: false, awayKm: null, km: null, side: null });
  for (const value of [null, undefined, "x", {}, { pass: null }, { pass: 3 }]) assert.equal(parsePassAnswer(value), null);
});

test("the pass is put into words: the time, how near and on which side", () => {
  const words = (pass: unknown) => apiPassText(parsePassAnswer({ pass })!, "en-GB", t, "UTC");
  assert.equal(words(ANSWER.pass), "around 14:05, about 3 km away, to the NW");
  assert.equal(words({ ...ANSWER.pass, side: null }), "around 14:05, about 3 km away");
  assert.equal(words({ ...ANSWER.pass, km: null }), "around 14:05, passing to the NW");
  assert.equal(words({ ...ANSWER.pass, at: null }), "about 3 km away, to the NW");
  // Headed straight for the reader: that, and when.
  assert.equal(words({ ...ANSWER.pass, over: true }), "heading for you, around 14:05");
  assert.equal(words({ at: null, over: true, away: 0, km: 0, side: null }), "heading for you");
  // Nothing to say: the panel keeps its own.
  assert.equal(words({ at: null, over: false, away: 30, km: null, side: null }), null);
});

test("a reader is taken to stay put when slow or when no speed is known", () => {
  assert.equal(staysPut(null), true);
  assert.equal(staysPut({ speedKmh: null }), true);
  assert.equal(staysPut({ speedKmh: 9.9 }), true);
  assert.equal(staysPut({ speedKmh: 10 }), false);
  assert.equal(staysPut({ speedKmh: 80 }), false);
});

interface Asked { url: string; init: RequestInit }

function fakeApi(answer: () => Response | Promise<Response>) {
  const asked: Asked[] = [];
  let now = 1_000_000;
  const asker = makePassAsker("/v4/storm-pass", {
    fetch: ((url: string, init: RequestInit) => {
      asked.push({ url, init });
      return Promise.resolve().then(answer);
    }) as unknown as typeof fetch,
    now: () => now,
  });
  return { asked, asker, later: (ms: number) => { now += ms; } };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("the position goes in the body and nowhere else", async () => {
  const api = fakeApi(() => json(ANSWER));
  const pass = await api.asker.ask("s-123", 48.1371234, 11.5753456);
  assert.equal(pass?.km, 3);
  const [{ url, init }] = api.asked;
  assert.equal(url, "/v4/storm-pass");
  assert.equal(init.method, "POST");
  assert.deepEqual(JSON.parse(String(init.body)), { storm: "s-123", lat: 48.13712, lon: 11.57535 });
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
});

test("the same storm is asked about at most every half minute; another at once", async () => {
  const api = fakeApi(() => json(ANSWER));
  await api.asker.ask("a", 48, 11);
  api.later(PASS_ASK_EVERY_MS - 1);
  assert.equal((await api.asker.ask("a", 48, 11))?.km, 3);
  assert.equal(api.asked.length, 1);
  await api.asker.ask("b", 48, 11);
  assert.equal(api.asked.length, 2);
  api.later(PASS_ASK_EVERY_MS);
  await api.asker.ask("b", 48, 11);
  assert.equal(api.asked.length, 3);
});

test("no pass, a failure and a broken answer are all no answer", async () => {
  assert.equal(await fakeApi(() => json({ pass: null })).asker.ask("a", 48, 11), null);
  assert.equal(await fakeApi(() => json({ error: "try_again" }, 503)).asker.ask("a", 48, 11), null);
  assert.equal(await fakeApi(() => new Response("<html>", { status: 200 })).asker.ask("a", 48, 11), null);
  assert.equal(await fakeApi(() => { throw new Error("offline"); }).asker.ask("a", 48, 11), null);
});

test("an API without the route is not asked again", async () => {
  const api = fakeApi(() => json({ error: "not_found" }, 404));
  assert.equal(await api.asker.ask("a", 48, 11), null);
  api.later(PASS_ASK_EVERY_MS * 4);
  assert.equal(await api.asker.ask("b", 48, 11), null);
  assert.equal(api.asked.length, 1);
});
