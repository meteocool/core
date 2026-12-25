import type { RadarFrames } from "../api";

/**
 * A timeseries answer made whole again: the parts it names in `unchanged` were
 * left out because they are the same as in `held`, the answer whose `version`
 * the request carried as `known`. A part neither sent nor named is gone. A
 * backend from before `known` names nothing and sends everything.
 */
export function wholeTimeline(answer: RadarFrames, held: RadarFrames | null): RadarFrames {
  if (!held || !answer.unchanged?.length) return answer;
  const whole = { ...answer, networks: { ...answer.networks }, products: { ...answer.products } };
  for (const part of answer.unchanged) {
    const [kind, name] = part.split(".");
    if (kind === "frames") whole.frames = held.frames;
    else if (kind === "networks" || kind === "products") whole[kind][name] = held[kind]![name];
  }
  return whole;
}
