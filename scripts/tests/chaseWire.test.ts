import assert from "node:assert/strict";
import test from "node:test";
import {
  fieldHello, fieldSocketUrl, parseFieldFrame, parseTeamFrame, socketBase, teamSocketUrl, watchHello,
} from "../../src/lib/chase/wire.ts";
import { applyFrame, placesOf, saidOf } from "../../src/lib/chase/team.ts";
import type { TeamView } from "../../src/lib/chase/team.ts";
import { finalClose, retryDelay } from "../../src/lib/chase/backoff.ts";

const TEAM = "0123456789abcdef";

/** The answer to a watcher's hello, as the API's description has it: no links, no `shared`. */
const HELLO = JSON.stringify({
  type: "team",
  team: {
    id: TEAM,
    name: "Gewitterjäger",
    colour: 3,
    members: [{ id: "1a2b3c4d", name: "Nina", colour: 0 }, { id: "5e6f7a8b", name: "Tom", colour: 1 }, { id: "0000aaaa", name: "Ida", colour: 2 }],
    pin: { lat: 48.137, lon: 11.575, label: "Parkplatz", by: "1a2b3c4d", t: 1798100000000 },
  },
  you: null,
  limits: { state_every_ms: 1000, still_every_ms: 10000, gone_after_ms: 900000 },
  states: [
    { type: "state", member: "1a2b3c4d", lat: 48.1, lon: 11.5, heading: 270, speed: 22.5, t: 1798100000000 },
    // One who had stopped before the watcher came: its last position, with when it stopped.
    { type: "state", member: "0000aaaa", lat: 48.3, lon: 11.7, heading: null, speed: null, t: 1798099990000, stopped: 1798099995000 },
  ],
  statuses: { "1a2b3c4d": "chasing" },
});

const state = (member: string, over: Record<string, unknown> = {}) => JSON.stringify({
  type: "state", member, lat: 48.2, lon: 11.6, heading: 90, speed: 10, t: 1798100005000, ...over,
});

function heard(...frames: string[]): TeamView | null {
  let view: TeamView | null = null;
  for (const frame of frames) {
    const parsed = parseTeamFrame(frame);
    assert.ok(parsed, frame);
    view = applyFrame(view, parsed);
  }
  return view;
}

test("the answer to hello is the team, its limits, its positions and its statuses", () => {
  const frame = parseTeamFrame(HELLO);
  assert.ok(frame && frame.type === "team");
  assert.equal(frame.team.name, "Gewitterjäger");
  assert.equal(frame.team.colour, 3);
  assert.equal(frame.team.shared, null);
  assert.deepEqual(frame.team.pin, { lat: 48.137, lon: 11.575, label: "Parkplatz", by: "1a2b3c4d", t: 1798100000000 });
  assert.deepEqual(frame.limits, { stateEveryMs: 1000, stillEveryMs: 10000, goneAfterMs: 900000 });
  assert.equal(frame.states?.length, 2);
  assert.deepEqual(frame.statuses, { "1a2b3c4d": "chasing" });

  const view = applyFrame(null, frame)!;
  assert.deepEqual(view.members.map((member) => member.name), ["Nina", "Tom", "Ida"]);
  // A member who had already stopped is drawn stale from the start.
  assert.equal(view.members[2].stale, true);
  assert.equal(view.members[2].at?.lat, 48.3);
  assert.equal(saidOf(view.members[2]), "stale");
  assert.equal(view.members[0].stale, false);
  assert.equal(view.members[0].at?.heading, 270);
  assert.equal(view.members[0].status, "chasing");
  assert.equal(view.members[1].at, null);
  assert.equal(view.pin?.label, "Parkplatz");
});

test("a member's team says whether it is on the shared map", () => {
  const frame = parseTeamFrame(JSON.stringify({ type: "team", team: { id: TEAM, name: "A", colour: 1, shared: true, members: [], pin: null } }));
  assert.ok(frame && frame.type === "team");
  assert.equal(frame.team.shared, true);
  assert.equal(frame.team.pin, null);
  assert.equal(frame.states, null);
});

test("a position moves a member, and one that arrives late does not move them back", () => {
  const view = heard(HELLO, state("5e6f7a8b"), state("5e6f7a8b", { lat: 40, t: 1798100001000 }))!;
  assert.equal(view.members[1].at?.lat, 48.2);
  assert.equal(view.members[1].stale, false);
});

test("a heading or a speed the phone does not know is none", () => {
  const frame = parseTeamFrame(state("5e6f7a8b", { heading: null, speed: null }));
  assert.ok(frame && frame.type === "state");
  assert.equal(frame.state.heading, null);
  assert.equal(frame.state.speed, null);
  const turned = parseTeamFrame(state("5e6f7a8b", { heading: -90 }));
  assert.ok(turned && turned.type === "state");
  assert.equal(turned.state.heading, 270);
});

test("stopped leaves the last position as a stale one, and a new position makes it live again", () => {
  const stopped = heard(HELLO, JSON.stringify({ type: "stopped", member: "1a2b3c4d", t: 1798100009000 }))!;
  assert.equal(stopped.members[0].stale, true);
  assert.equal(stopped.members[0].at?.lat, 48.1);
  assert.equal(saidOf(stopped.members[0]), "stale");
  const back = applyFrame(stopped, parseTeamFrame(state("1a2b3c4d", { t: 1798100010000 }))!)!;
  assert.equal(back.members[0].stale, false);
  assert.equal(saidOf(back.members[0]), "chasing");
});

test("gone forgets where a member was, and keeps them in the team", () => {
  const view = heard(HELLO, JSON.stringify({ type: "gone", member: "1a2b3c4d" }))!;
  assert.equal(view.members.length, 3);
  assert.equal(view.members[0].at, null);
  assert.equal(saidOf(view.members[0]), "quiet");
  assert.deepEqual(placesOf(view), [[11.7, 48.3], [11.575, 48.137]]);
});

test("a status is the member's own word, and an unknown one is dropped", () => {
  const view = heard(HELLO, JSON.stringify({ type: "status", member: "1a2b3c4d", status: "sheltering" }))!;
  assert.equal(view.members[0].status, "sheltering");
  assert.equal(saidOf(view.members[0]), "sheltering");
  assert.equal(parseTeamFrame(JSON.stringify({ type: "status", member: "1a2b3c4d", status: "flying" })), null);
});

test("the pin moves and goes", () => {
  const moved = heard(HELLO, JSON.stringify({ type: "pin", pin: { lat: 49, lon: 12, label: "Hügel", by: "5e6f7a8b", t: 1798100020000 } }))!;
  assert.deepEqual(moved.pin, { lat: 49, lon: 12, label: "Hügel", by: "5e6f7a8b", t: 1798100020000 });
  const bare = heard(HELLO, JSON.stringify({ type: "pin", pin: { lat: 50, lon: 13, label: null, by: "5e6f7a8b", t: 1798100020000 } }))!;
  assert.deepEqual(bare.pin, { lat: 50, lon: 13, label: null, by: "5e6f7a8b", t: 1798100020000 });
  const none = heard(HELLO, JSON.stringify({ type: "pin", pin: null }))!;
  assert.equal(none.pin, null);
});

test("a changed roster keeps what is known of those who stay and forgets those who left", () => {
  const view = heard(
    HELLO,
    JSON.stringify({ type: "status", member: "1a2b3c4d", status: "home" }),
    JSON.stringify({
      type: "team",
      team: { id: TEAM, name: "Neu", colour: 5, members: [{ id: "1a2b3c4d", name: "Nina K.", colour: 2 }, { id: "99990000", name: "Ada", colour: 4 }], pin: null },
    }),
  )!;
  assert.equal(view.team.name, "Neu");
  assert.deepEqual(view.members.map((member) => member.id), ["1a2b3c4d", "99990000"]);
  assert.equal(view.members[0].name, "Nina K.");
  assert.equal(view.members[0].colour, 2);
  assert.equal(view.members[0].status, "home");
  assert.equal(view.members[0].at?.lat, 48.1);
  assert.equal(view.members[1].at, null);
  assert.equal(view.pin, null);
  assert.equal(view.limits?.goneAfterMs, 900000);
});

test("nothing means anything before the team, and a stranger's frames change nothing", () => {
  assert.equal(applyFrame(null, parseTeamFrame(state("1a2b3c4d"))!), null);
  const view = heard(HELLO)!;
  assert.equal(applyFrame(view, parseTeamFrame(state("deadbeef"))!), view);
});

test("frames that are not the API's are dropped", () => {
  for (const frame of [
    "", "nope", "[]", "{}", JSON.stringify({ type: "hello" }), JSON.stringify({ type: "team" }),
    JSON.stringify({ type: "state", member: "1a2b3c4d", lat: 91, lon: 0, t: 1 }),
    JSON.stringify({ type: "state", member: "1a2b3c4d", lat: 1, lon: 1 }),
    JSON.stringify({ type: "gone" }), JSON.stringify({ type: "pin", pin: { lat: "x" } }), JSON.stringify({ type: "pin", lat: 49, lon: 12 }),
    `{"type":"gone","member":"${"x".repeat(20000)}"}`,
  ]) assert.equal(parseTeamFrame(frame), null, frame.slice(0, 60));
});

test("the shared map's frame is other teams, each with its members' positions and headings", () => {
  const teams = parseFieldFrame(JSON.stringify({
    type: "field",
    teams: [
      { tag: "9f3a81c2", name: "Blitzjäger Ulm", colour: 5, members: [{ lat: 48.4, lon: 10.0, heading: 310 }, { lat: 99, lon: 0 }] },
      { name: "no tag", members: [] },
    ],
  }));
  assert.deepEqual(teams, [{ tag: "9f3a81c2", name: "Blitzjäger Ulm", colour: 5, members: [{ lat: 48.4, lon: 10.0, heading: 310 }] }]);
  assert.equal(parseFieldFrame(HELLO), null);
  assert.deepEqual(parseFieldFrame(JSON.stringify({ type: "field", teams: [] })), []);
});

test("hello is the only thing ever said", () => {
  assert.deepEqual(JSON.parse(watchHello("k")), { type: "hello", watch: "k" });
  assert.deepEqual(JSON.parse(fieldHello(TEAM, "1a2b3c4d.cred")), { type: "hello", team: TEAM, auth: "1a2b3c4d.cred" });
});

test("a socket's address follows the API's origin", () => {
  assert.equal(socketBase("https://api.example", { protocol: "https:", host: "site.example" }), "wss://api.example");
  assert.equal(socketBase("http://127.0.0.1:8000/", { protocol: "https:", host: "x" }), "ws://127.0.0.1:8000");
  assert.equal(socketBase("api.example", { protocol: "https:", host: "x" }), "wss://api.example");
  assert.equal(socketBase("", { protocol: "http:", host: "127.0.0.1:8080" }), "ws://127.0.0.1:8080");
  assert.equal(socketBase("", { protocol: "https:", host: "site.example" }), "wss://site.example");
  assert.equal(teamSocketUrl("wss://api.example", TEAM), `wss://api.example/v3/chase/teams/${TEAM}/live`);
  assert.equal(fieldSocketUrl("wss://api.example"), "wss://api.example/v3/chase/field");
});

test("a failed socket is tried again after 5 s, doubling to two minutes", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 50].map(retryDelay), [5000, 10000, 20000, 40000, 80000, 120000, 120000, 120000]);
  assert.equal(retryDelay(0), 5000);
});

test("a wrong key, a removed member, a missing team and a socket replaced are final; everything else is tried again", () => {
  assert.equal(finalClose(4401), "refused");
  assert.equal(finalClose(4403), "forbidden");
  assert.equal(finalClose(4404), "missing");
  assert.equal(finalClose(4409), "replaced");
  for (const code of [1000, 1001, 1006, 4400, 4408, 4429, 0]) assert.equal(finalClose(code), null);
});
