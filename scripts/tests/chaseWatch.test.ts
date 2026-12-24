import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import {
  chaseField, chaseStatus, chaseTeam, chaseWatched, useChaseDeps, watchTeam,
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
  api: "https://api.example", team: TEAM, key: KEY, auth: null, shared: null, source: "link", kind: "watch", ...over,
});

const team = (over: Record<string, unknown> = {}) => ({
  type: "team",
  team: { id: TEAM, name: "Gewitterjäger", colour: 3, members: [{ id: "1a2b3c4d", name: "Nina", colour: 0 }], pin: null, ...over },
  you: null,
  limits: { state_every_ms: 1000, still_every_ms: 10000, gone_after_ms: 900000 },
  states: [],
  statuses: {},
});

function fresh() {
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
  assert.equal(FakeSocket.made.length, 1, "a link's watcher never opens the shared map");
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

test("the shared map answers at once with a frame that may be empty", () => {
  fresh();
  watchTeam(watched({ source: "app", auth: AUTH, shared: true }));
  FakeSocket.made[0].open();
  FakeSocket.made[0].say(team());
  FakeSocket.made[1].open();
  FakeSocket.made[1].say({ type: "field", teams: [{ tag: "9f3a81c2", name: "A", colour: 1, members: [{ lat: 1, lon: 1, heading: null }] }] });
  assert.equal(get(chaseField).length, 1);
  FakeSocket.made[1].say({ type: "field", teams: [] });
  assert.deepEqual(get(chaseField), []);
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

test("the shared map is opened only with a member's auth and a team that is on it", () => {
  fresh();
  watchTeam(watched({ source: "app", auth: AUTH, shared: false }));
  FakeSocket.made[0].open();
  FakeSocket.made[0].say(team());
  assert.equal(FakeSocket.made.length, 1, "not shared: no shared map");

  fresh();
  watchTeam(watched({ source: "app", auth: AUTH, shared: true }));
  FakeSocket.made[0].open();
  FakeSocket.made[0].say(team());
  const field = FakeSocket.made[1];
  assert.equal(field.url, "wss://api.example/v3/chase/field");
  field.open();
  assert.deepEqual(field.sent.map((frame) => JSON.parse(frame)), [{ type: "hello", team: TEAM, auth: AUTH }]);
  field.say({ type: "field", teams: [{ tag: "9f3a81c2", name: "Blitzjäger Ulm", colour: 5, members: [{ lat: 48.4, lon: 10, heading: 310 }] }] });
  assert.equal(get(chaseField)[0].name, "Blitzjäger Ulm");
  assert.equal(field.sent.length, 1);

  // The team leaves the shared map: its socket is closed and the others are gone from the map.
  FakeSocket.made[0].say({ type: "team", team: team({ shared: false }).team });
  assert.equal(field.closed, true);
  assert.deepEqual(get(chaseField), []);
});

test("a shared map that turns the member away is not asked again until the team changes", () => {
  fresh();
  watchTeam(watched({ source: "app", auth: AUTH }));
  FakeSocket.made[0].open();
  FakeSocket.made[0].say(team());
  assert.equal(FakeSocket.made.length, 2, "nobody said: the API is asked");
  FakeSocket.made[1].end(4403);
  assert.deepEqual(timers, []);
  FakeSocket.made[0].say({ type: "state", member: "1a2b3c4d", lat: 48, lon: 11, heading: 1, speed: 1, t: 9 });
  assert.equal(FakeSocket.made.length, 2);
  FakeSocket.made[0].say({ type: "team", team: team().team });
  assert.equal(FakeSocket.made.length, 3);
});

test("what the app hands over is a team to watch only when it names one and its watch key", () => {
  assert.deepEqual(teamFromApp({ api: "https://api.example", team: TEAM, watch: KEY, auth: AUTH }, ""), {
    api: "https://api.example", team: TEAM, key: KEY, auth: AUTH, shared: null, source: "app", kind: "watch",
  });
  assert.equal(teamFromApp({ team: TEAM, watch: KEY }, "https://own.example")?.api, "https://own.example");
  assert.equal(teamFromApp({ team: TEAM, watch: KEY, auth: "nope" }, "")?.auth, null);
  assert.equal(teamFromApp({ team: TEAM, watch: KEY, auth: AUTH, shared: true }, "")?.shared, true);
  for (const value of [null, undefined, "x", {}, { team: TEAM }, { team: "x", watch: KEY }]) assert.equal(teamFromApp(value, ""), null);
});
