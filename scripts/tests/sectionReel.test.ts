import assert from "node:assert/strict";
import test from "node:test";
import SectionReel, { StepBusy, StepGone } from "../../src/lib/sectionReel.ts";
import type { ReelState } from "../../src/lib/sectionReel.ts";

const TIMING = { frameMs: 5, lastMs: 10, retryMs: 5, settleMs: 3 };
const STEPS = [1, 2, 3, 4, 5];

/** A reel whose steps arrive when the test says so, and what it has said. */
function reel(fails: (step: number, tries: number) => Error | null = () => null, auto = true) {
  const asked: number[] = [];
  const aborted: number[] = [];
  const waiting = new Map<number, () => void>();
  const said: ReelState<string>[] = [];
  const made = new SectionReel<string>((step, signal) => {
    asked.push(step);
    signal.addEventListener("abort", () => aborted.push(step));
    const error = fails(step, asked.filter((one) => one === step).length);
    return new Promise((resolve, reject) => {
      const arrive = () => (error ? reject(error) : resolve(`#${step}`));
      if (auto) setTimeout(arrive, 1);
      else waiting.set(step, arrive);
    });
  }, (state) => said.push(state), TIMING);
  return { made, asked, aborted, said, arrive: (step: number) => waiting.get(step)!(), last: () => said.at(-1)! };
}

const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 400; i += 1) {
    if (done()) return;
    await new Promise((resolve) => { setTimeout(resolve, 2); });
  }
  assert.fail(`never ${what}`);
};

test("standing still, only the step on screen is asked for", async () => {
  const { made, asked, last } = reel();
  made.show(STEPS, 3);
  assert.equal(last().waiting, true);
  await until(() => last().frame === "#3", "arrived");
  assert.deepEqual(asked, [3]);
  assert.equal(last().waiting, false);
  made.clear();
});

test("it plays through, starts over, and asks for each step once", async () => {
  const { made, asked, said, last } = reel();
  made.show(STEPS, 5);
  made.play();
  assert.equal(last().playing, true);
  await until(() => last().loaded.size === 5, "all here");
  const from = said.length;
  const order = () => said.slice(from).map((state) => state.step).filter((step, i, all) => step !== all[i - 1]);
  await until(() => order().length >= 12, "came round twice");
  made.pause();
  assert.equal(last().playing, false);
  assert.deepEqual([...asked].sort(), STEPS);
  const start = order().indexOf(5);
  assert.deepEqual(order().slice(start, start + 6), [5, 1, 2, 3, 4, 5]);
  for (const state of said) if (state.loaded.has(state.step)) assert.equal(state.frame, `#${state.step}`);
  made.clear();
});

test("every fourth step comes first and is waited for, the ones between join as they arrive", async () => {
  const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const { made, asked, arrive, last } = reel(undefined, false);
  made.show(nine, 9);
  arrive(9);
  await until(() => last().frame === "#9", "arrived");
  made.play();
  assert.deepEqual(asked, [9, 1], "the one waited for alone");
  assert.deepEqual([last().step, last().waiting], [9, true]);
  arrive(1);
  await until(() => last().step === 1, "started");
  assert.deepEqual(asked, [9, 1, 5, 3], "then coarse to fine");
  arrive(3);
  await until(() => last().step === 3, "went on over the one between");
  await until(() => last().waiting, "waits for the coarse one");
  assert.equal(last().step, 3);
  arrive(5);
  await until(() => last().step === 5, "went on");
  made.clear();
});

test("a whole day plays at half hours and is scrubbed at every step", async () => {
  const day = Array.from({ length: 288 }, (_unused, i) => i + 1);
  const { made, asked, last } = reel();
  made.show(day, 288);
  made.play();
  await until(() => asked.length === 48, "asked for what it plays");
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal(asked.length, 48);
  assert.equal(asked.every((step) => (288 - step) % 6 === 0), true);
  made.seek(101);
  await until(() => last().frame === "#101", "any step");
  made.clear();
});

test("a step that failed is tried once more, and passed over if it fails again", async () => {
  const { made, asked, said, last } = reel((step, tries) => (step === 2 || (step === 3 && tries === 1) ? new Error("503") : null));
  made.show(STEPS, 1);
  made.play();
  await until(() => said.some((state) => state.step === 3) && asked.filter((step) => step === 2).length === 2, "played");
  await until(() => last().step === 5, "played to the end");
  made.pause();
  assert.equal(asked.filter((step) => step === 2).length, 2);
  assert.equal(said.some((state) => state.step === 2), false);
  assert.equal(said.some((state) => state.frame === "#3"), true);
  made.clear();
});

test("an answer of not just now is waited out, and playing goes on", async () => {
  const { made, asked, said, last } = reel((step, tries) => (step === 1 && tries < 6 ? new StepBusy("503") : null));
  made.show(STEPS, 5);
  made.play();
  await until(() => asked.filter((step) => step === 1).length === 3, "asked again");
  assert.deepEqual([last().playing, last().waiting, last().trouble], [true, true, null]);
  await until(() => said.some((state) => state.step === 1 && state.frame === "#1"), "went on");
  assert.equal(last().playing, true);
  made.clear();
});

test("two steps in a row that fail stop it, and say so", async () => {
  const { made, asked, last } = reel((step) => (step === 5 ? null : new Error("500")));
  made.show(STEPS, 5);
  await until(() => last().frame === "#5", "arrived");
  made.play();
  await until(() => !last().playing, "stopped");
  assert.equal(last().trouble, "failed");
  assert.equal(new Set(asked).size, 3, "the others are not asked for");
  made.clear();
});

test("a step with no picture says why, and shows none from before", async () => {
  const { made, asked, last } = reel((step) => (step === 2 ? new StepGone() : step === 3 ? new Error("500") : null));
  made.show(STEPS, 1);
  await until(() => last().frame === "#1", "arrived");
  made.seek(2);
  await until(() => last().trouble === "gone", "gone");
  assert.equal(last().frame, null);
  assert.equal(asked.filter((step) => step === 2).length, 1, "what is gone is not asked for again");
  made.seek(3);
  await until(() => last().trouble === "failed", "failed");
  made.retry();
  assert.equal(last().trouble, null);
  assert.equal(last().waiting, true);
  made.clear();
});

test("scrubbing stops it, and drops the steps scrubbed past", async () => {
  const { made, asked, aborted, last } = reel(undefined, false);
  made.show(STEPS, 1);
  made.play();
  made.seek(4);
  assert.deepEqual([last().playing, last().step], [false, 4]);
  assert.deepEqual(aborted, [1]);
  // A scrub across several asks only for the one it rests on.
  made.seek(3);
  made.seek(2);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual(asked, [1, 2]);
  made.clear();
});

test("once played, it loads the rest paused or scrubbed, one at a time", async () => {
  const { made, asked, arrive, last } = reel(undefined, false);
  made.show(STEPS, 5);
  arrive(5);
  await until(() => last().frame === "#5", "arrived");
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.deepEqual(asked, [5], "nothing more before it is played");
  made.play();
  arrive(1);
  await until(() => asked.length === 4, "two at once");
  made.pause();
  arrive(asked[2]);
  await until(() => last().loaded.size === 3, "one more");
  assert.equal(asked.length, 4, "no other beside the one on its way");
  // To a step that is here: what is on its way keeps coming.
  made.seek(1);
  arrive(asked[3]);
  await until(() => asked.length === 5, "the last");
  arrive(asked[4]);
  await until(() => last().loaded.size === 5, "all here");
  assert.deepEqual([...asked].sort(), STEPS);
  assert.deepEqual([last().step, last().playing], [1, false]);
  made.clear();
});

test("paused in an outage, it stops asking", async () => {
  const { made, asked, last } = reel((step) => (step === 5 || step === 1 ? null : new Error("500")));
  made.show(STEPS, 5);
  made.play();
  await until(() => last().step === 1, "started");
  made.pause();
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  assert.ok(new Set(asked).size <= 4, `${asked}`);
  assert.equal(last().trouble, null);
  made.clear();
});

test("with nothing left to play it stops", async () => {
  const { made, last } = reel((step) => (step === 1 ? null : new StepGone()));
  made.show(STEPS, 1);
  made.play();
  await until(() => !last().playing, "stopped");
  assert.equal(last().frame, "#1");
  made.clear();
});

test("at the newest step it goes along with the next one; anywhere else it stays", async () => {
  const { made, last } = reel();
  made.show(STEPS, 5);
  made.extend([2, 3, 4, 5, 6]);
  assert.equal(last().step, 6);
  made.seek(3);
  made.extend([3, 4, 5, 6, 7]);
  assert.equal(last().step, 3);
  made.extend([4, 5, 6, 7, 8]);
  assert.equal(last().step, 4, "its own step has gone off the start");
  made.clear();
});

test("going along with another player, it is at that one's step and asks ahead while that one runs", async () => {
  const { made, asked, last } = reel();
  made.show(STEPS, 5);
  await until(() => last().frame === "#5", "arrived");
  made.follow(2, true);
  assert.deepEqual([last().step, last().playing], [2, true]);
  await until(() => last().loaded.size === 5, "all here");
  assert.deepEqual([...asked].sort(), STEPS);
  // Past its newest step, as in a forecast, it stays there.
  made.follow(9, true);
  assert.deepEqual([last().step, last().frame], [5, "#5"]);
  made.follow(1, true);
  assert.equal(last().frame, "#1");
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal(last().step, 1, "it moves only when told");
  made.follow(1, false);
  assert.equal(last().playing, false);
  made.clear();
});
