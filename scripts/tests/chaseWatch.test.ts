import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import {
  chaseField, chaseStatus, chaseTeam, chaseWatched, useChaseDeps, watchTeam, wishField,
} from "../../src/lib/chase/watch.ts";
import type { Watched } from "../../src/lib/chase/watch.ts";
import { teamFromApp } from "../../src/lib/chase/bridge.ts";
import { ANSWER_WITHIN_MS } from "../../src/lib/chase/live.ts";

const TEAM = "0123456789abcdef";
const KEY = "a".repeat(32);
const AUTH = `1a2b3c4d.${"c".repeat(32)}`;

/** A socket that records what it was sent and is driven by the test. */
class FakeSocket {
  static made: FakeSocket[] = [];
  url: string;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeSocket.made.push(this);
  }
  send(frame: string) { this.sent.push(frame); }
  close() { this.closed = true; }
  open() { this.onopen?.(); }
  say(frame: unknown) { this.onmessage?.({ data: typeof frame === "string" ? frame : JSON.stringify(frame) }); }
  end(code: number) { this.onclose?.({ code }); }
}

/** Timers the test runs by hand. */
let timers: Array<{ id: number; run: () => void; ms: number }> = [];
let nextTimer = 1;
const fire = (ms: number) => {
  const due = timers.filter((timer) => timer.ms === ms);
  timers = timers.filter((timer) => timer.ms !== ms);
  for (const timer of due) timer.run();
};

useChaseDeps({
  WebSocket: FakeSocket as unknown as new (url: string) => WebSocket,
  setTimeout: (run, ms) => {
    timers.push({ id: nextTimer, run, ms });
    nextTimer += 1;
    return nextTimer - 1;
  },
  clearTimeout: (id) => { timers = timers.filter((timer) => timer.id !== id); },
}, () => ({ protocol: "https:", host: "site.example" }));

const watched = (over: Partial<Watched> = {}): Watched => ({
  api: "https://api.example", team: TEAM, key: KEY, source: "link", kind: "watch", ...over,
});

const team = (over: Record<string, unknown> = {}) => ({
  type: "team",
  team: { id: TEAM, name: "Gewitterjäger", colour: 3, members: [{ id: "1a2b3c4d", name: "Nina", colour: 0 }], pin: null, ...over },
  you: null,
  limits: { state_every_ms: 1000, still_every_ms: 10000, gone_after_ms: 900000 },
  states: [],
  statuses: {},
});

const OFF = { api: "https://own.example", others: false, mode: false };

function fresh() {
  wishField(OFF);
  watchTeam(null);
  FakeSocket.made = [];
  timers = [];
}

test("watching says hello with the key and nothing more, ever", () => {
  fresh();
  watchTeam(watched());
  const [socket] = FakeSocket.made;
  assert.equal(socket.url, `wss://api.example/v3/chase/teams/${TEAM}/live`);
  assert.equal(get(chaseStatus)?.state, "connecting");
  socket.open();
  assert.deepEqual(socket.sent.map((frame) => JSON.parse(frame)), [{ type: "hello", watch: KEY }]);
  socket.say(team());
  assert.equal(get(chaseStatus)?.state, "live");
  assert.equal(get(chaseTeam)?.team.name, "Gewitterjäger");
  socket.say({ type: "state", member: "1a2b3c4d", lat: 48, lon: 11, heading: 10, speed: 3, t: 5 });
  socket.say({ type: "pin", pin: { lat: 48, lon: 11, label: "x", by: "1a2b3c4d", t: 6 } });
  assert.equal(get(chaseTeam)?.members[0].at?.lat, 48);
  assert.equal(socket.sent.length, 1);
  assert.equal(FakeSocket.made.length, 1, "with the other chasers switched off the public map is not opened");
});

test("a socket that fails is tried again after 5 s, then 10 s, and from 5 s again once it has answered", () => {
  fresh();
  watchTeam(watched());
  FakeSocket.made[0].end(1006);
  assert.equal(get(chaseStatus)?.state, "retrying");
  assert.deepEqual(timers.map((timer) => timer.ms), [5000]);
  fire(5000);
  FakeSocket.made[1].end(1006);
  assert.deepEqual(timers.map((timer) => timer.ms), [10000]);
  fire(10000);
  const third = FakeSocket.made[2];
  third.open();
  third.say(team());
  assert.equal(get(chaseStatus)?.state, "live");
  third.end(1001);
  assert.deepEqual(timers.map((timer) => timer.ms), [5000]);
  // What was heard stays on screen while the socket is away.
  assert.equal(get(chaseTeam)?.team.name, "Gewitterjäger");
});

test("a frame refused, a late hello and a crowded team are tried again", () => {
  for (const code of [4400, 4408, 4429]) {
    fresh();
    watchTeam(watched());
    FakeSocket.made[0].open();
    FakeSocket.made[0].end(code);
    assert.equal(get(chaseStatus)?.state, "retrying");
    assert.deepEqual(timers.map((timer) => timer.ms), [5000]);
  }
});

test("a socket that opens and says nothing is a failed one", () => {
  fresh();
  watchTeam(watched());
  FakeSocket.made[0].open();
  fire(ANSWER_WITHIN_MS);
  assert.equal(FakeSocket.made[0].closed, true);
  assert.equal(get(chaseStatus)?.state, "retrying");
});

test("a wrong key, a removed member, a missing team and a socket replaced end it for good", () => {
  for (const [code, why] of [[4401, "refused"], [4403, "forbidden"], [4404, "missing"], [4409, "replaced"]] as const) {
    fresh();
    watchTeam(watched());
    FakeSocket.made[0].open();
    FakeSocket.made[0].end(code);
    assert.deepEqual(get(chaseStatus), { state: "ended", why });
    assert.deepEqual(timers, []);
    assert.equal(FakeSocket.made.length, 1);
  }
});

test("watching another team, or none, lets the first go", () => {
  fresh();
  watchTeam(watched());
  FakeSocket.made[0].open();
  FakeSocket.made[0].say(team());
  watchTeam(null);
  assert.equal(FakeSocket.made[0].closed, true);
  assert.equal(get(chaseTeam), null);
  assert.equal(get(chaseStatus), null);
  assert.equal(get(chaseWatched), null);
  FakeSocket.made[0].end(1000);
  assert.deepEqual(timers, []);
});

const rough = { lat: 48.41, lon: 10.01, heading: 315, exact: false };
const exact = { lat: 48.4021, lon: 9.9873, heading: 310, exact: true };

test("the public map is listened to in chasing mode, without a key and without a team", () => {
  fresh();
  wishField({ ...OFF, others: true });
  assert.equal(FakeSocket.made.length, 0, "no chasing mode and no team: no reason to listen");
  wishField({ ...OFF, others: true, mode: true });
  const [field] = FakeSocket.made;
  assert.equal(field.url, "wss://own.example/v3/chase/field");
  field.open();
  assert.deepEqual(field.sent.map((frame) => JSON.parse(frame)), [{ type: "hello" }]);
  // Answered at once, with a frame that may be empty.
  field.say({ type: "field", teams: [] });
  assert.deepEqual(get(chaseField), []);
  field.say({ type: "field", teams: [{ tag: "9f3a81c2", name: "Blitzjäger Ulm", colour: 5, members: [rough, exact] }] });
  assert.deepEqual(get(chaseField)[0].members, [rough, exact]);
  assert.equal(field.sent.length, 1);
  // Asked again with nothing changed: the same socket.
  wishField({ ...OFF, others: true, mode: true });
  assert.equal(FakeSocket.made.length, 1);

  // The switch off: the socket is closed and the others are gone from the map.
  wishField({ ...OFF, others: false, mode: true });
  assert.equal(field.closed, true);
  assert.deepEqual(get(chaseField), []);
});

test("with a team drawn the hello names it, on the team's own API, chasing mode or not", () => {
  fresh();
  wishField({ ...OFF, others: true });
  watchTeam(watched({ source: "app" }));
  const field = FakeSocket.made.find((socket) => socket.url.endsWith("/field"))!;
  assert.equal(field.url, "wss://api.example/v3/chase/field");
  field.open();
  assert.deepEqual(field.sent.map((frame) => JSON.parse(frame)), [{ type: "hello", team: TEAM }]);
  field.say({ type: "field", teams: [{ tag: "9f3a81c2", name: "A", colour: 1, members: [exact] }] });
  assert.equal(get(chaseField).length, 1);

  // The team let go: nothing left to listen for.
  watchTeam(null);
  assert.equal(field.closed, true);
  assert.deepEqual(get(chaseField), []);
  assert.equal(FakeSocket.made.filter((socket) => socket.url.endsWith("/field")).length, 1);
});

test("going from chasing alone to a team opens the public map again, leaving that team out", () => {
  fresh();
  wishField({ ...OFF, others: true, mode: true });
  watchTeam(watched({ source: "link" }));
  const fields = FakeSocket.made.filter((socket) => socket.url.endsWith("/field"));
  assert.equal(fields.length, 2);
  assert.equal(fields[0].closed, true);
  fields[1].open();
  assert.deepEqual(JSON.parse(fields[1].sent[0]), { type: "hello", team: TEAM });
});

test("a public map that fails is tried again, and one ended for good is not", () => {
  fresh();
  wishField({ ...OFF, others: true, mode: true });
  FakeSocket.made[0].open();
  FakeSocket.made[0].say({ type: "field", teams: [{ tag: "9f3a81c2", name: "A", colour: 1, members: [exact] }] });
  FakeSocket.made[0].end(4429);
  assert.deepEqual(get(chaseField), [], "what was last heard is not where anyone is now");
  assert.deepEqual(timers.map((timer) => timer.ms), [5000]);
  fire(5000);
  assert.equal(FakeSocket.made.length, 2);
  FakeSocket.made[1].end(4403);
  assert.deepEqual(timers, []);
  wishField({ ...OFF, others: true, mode: true });
  assert.equal(FakeSocket.made.length, 2);
  // Switched off and on again by the reader: asked once more.
  wishField(OFF);
  wishField({ ...OFF, others: true, mode: true });
  assert.equal(FakeSocket.made.length, 3);
});

test("what the app hands over is a team to watch only when it names one and its watch key", () => {
  // An auth or a shared beside them, as older apps hand over, is taken and not used.
  assert.deepEqual(teamFromApp({ api: "https://api.example", team: TEAM, watch: KEY, auth: AUTH, shared: true }, ""), {
    api: "https://api.example", team: TEAM, key: KEY, source: "app", kind: "watch",
  });
  assert.equal(teamFromApp({ team: TEAM, watch: KEY }, "https://own.example")?.api, "https://own.example");
  for (const value of [null, undefined, "x", {}, { team: TEAM }, { team: "x", watch: KEY }]) assert.equal(teamFromApp(value, ""), null);
});
