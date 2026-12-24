import assert from "node:assert/strict";
import test from "node:test";
import {
  linkToWatch, parseChaseLink, readKeptLink, teamOfHash, withoutKeys, withoutTeam,
} from "../../src/lib/chase/link.ts";
import { CHASE_PALETTE, chaseColour } from "../../src/lib/chase/palette.ts";

const TEAM = "0123456789abcdef";
const WATCH = "a".repeat(32);
const JOIN = "b".repeat(32);

test("a watch link and a join link are both read, and a watch key wins", () => {
  assert.deepEqual(parseChaseLink(`#team=${TEAM}&watch=${WATCH}`), { team: TEAM, key: WATCH, kind: "watch" });
  assert.deepEqual(parseChaseLink(`#team=${TEAM}&join=${JOIN}`), { team: TEAM, key: JOIN, kind: "join" });
  assert.deepEqual(parseChaseLink(`team=${TEAM}&join=${JOIN}&watch=${WATCH}`), { team: TEAM, key: WATCH, kind: "watch" });
});

test("anything that is not a team and a key is not a link", () => {
  for (const hash of [
    "", "#", "#meteoair", `#team=${TEAM}`, `#watch=${WATCH}`, `#team=${TEAM}&watch=abc`,
    `#team=${TEAM.toUpperCase()}&watch=${WATCH}`, `#team=${TEAM}0&watch=${WATCH}`, `#team=${TEAM}&watch=${WATCH}0`,
  ]) assert.equal(parseChaseLink(hash), null, hash);
});

test("the keys leave the fragment and the team stays", () => {
  assert.equal(withoutKeys(`#team=${TEAM}&watch=${WATCH}`), `#team=${TEAM}`);
  assert.equal(withoutKeys(`#team=${TEAM}&join=${JOIN}&x=1`), `#team=${TEAM}&x=1`);
  assert.equal(withoutTeam(`#team=${TEAM}&watch=${WATCH}`), "");
  assert.equal(withoutTeam(`#team=${TEAM}&x=1`), "#x=1");
  assert.equal(teamOfHash(`#team=${TEAM}`), TEAM);
  assert.equal(teamOfHash("#team=nope"), null);
});

test("a reload watches the kept link while the fragment still names its team", () => {
  const kept = JSON.stringify({ team: TEAM, key: WATCH, kind: "watch" });
  assert.deepEqual(linkToWatch(`#team=${TEAM}`, kept), { team: TEAM, key: WATCH, kind: "watch" });
  assert.equal(linkToWatch("", kept), null);
  assert.equal(linkToWatch("#team=fedcba9876543210", kept), null);
  assert.equal(linkToWatch(`#team=${TEAM}`, null), null);
  // A fresh link in the fragment wins over what was kept.
  assert.deepEqual(linkToWatch(`#team=fedcba9876543210&join=${JOIN}`, kept), { team: "fedcba9876543210", key: JOIN, kind: "join" });
});

test("what was kept is read with care", () => {
  assert.equal(readKeptLink("{"), null);
  assert.equal(readKeptLink("null"), null);
  assert.equal(readKeptLink(JSON.stringify({ team: TEAM, key: "short" })), null);
  assert.deepEqual(readKeptLink(JSON.stringify({ team: TEAM, key: JOIN, kind: "join" })), { team: TEAM, key: JOIN, kind: "join" });
});

test("the palette has eight different colours, and every index lands on one", () => {
  assert.equal(CHASE_PALETTE.length, 8);
  assert.equal(new Set(CHASE_PALETTE.map((colour) => colour.toLowerCase())).size, 8);
  for (const colour of CHASE_PALETTE) assert.match(colour, /^#[0-9A-F]{6}$/);
  assert.equal(chaseColour(0), CHASE_PALETTE[0]);
  assert.equal(chaseColour(7), CHASE_PALETTE[7]);
  assert.equal(chaseColour(8), CHASE_PALETTE[0]);
  assert.equal(chaseColour(-1), CHASE_PALETTE[7]);
  assert.equal(chaseColour(null), CHASE_PALETTE[0]);
  assert.equal(chaseColour(Number.NaN), CHASE_PALETTE[0]);
});
