/**
 * The satellite's cloud of water where its tops jump, as two layers one over
 * the other.
 *
 * The satellite says one top for each place, some kilometres across, and
 * drawn smoothed (lib/cloudDeck.ts) a sheet at 4 km beside one at 1.5 km was
 * one sheet with a slide of cloud kilometres high between the two, seen from
 * an aircraft among them as a huge wave. What is there is most often two
 * layers, the higher ending over the lower. So the tops are parted here into
 * two storeys, each smoothed among its own alone: where a jump is parted, the
 * upper one ends at its own height and the lower goes on a little way under
 * it.
 *
 * Parted at a height that changes slowly from place to place, the one most of
 * the jumps round there go across, the highest jumps counting most. A jump that is all above it or all below
 * stays a slope: some of a sky's are.
 *
 * Where cloud goes across that height with no jump, both storeys have it for
 * a few texels, the same in each, so that no edge of either shows.
 *
 * For the cloud near a flight (flight/deckShape.ts): from far off, a slope
 * kilometres across is no wave.
 */

/** From how many steps of the tops' encoding on two places beside each other are two layers, and not one going up: some 770 m. */
export const STOREY_JUMP = 12;
/** The square a parting height is found for, with those round it, texels: some 25 km. */
const BLOCK = 16;
/** What a place going gently across a height speaks against parting there, of what the least jump across it speaks for it. */
const GENTLE_COUNTS = 0.15;
/** Fewer jumps than this in a square and those round it part nothing. */
const FEWEST = 6;
/**
 * How far the lower storey goes on under the upper, texels: the least, and
 * how many more at the most, from place to place. And how far the upper
 * goes on over the lower where no jump parts them.
 */
const UNDER = { least: 2, more: 3 } as const;
const OVER = 2;

/** An even number from 0 to 1 for a place, the same every time. */
function chance(x: number, y: number): number {
  const mixed = Math.imul((x * 73856093) ^ (y * 19349663), 0x5bd1e995);
  return ((mixed ^ (mixed >>> 15)) >>> 0) / 0x100000000;
}

/**
 * The tops with what the satellite saw half of each layer in put to the
 * nearer of the two: smoothed between storeys, one in the middle would be
 * half the slope again. Null where nothing jumps.
 */
function settled(texels: Uint8Array, width: number): Uint8Array | null {
  let tops: Uint8Array | null = null;
  for (let y = 1; y < width - 1; y += 1) {
    for (let x = 1, at = y * width + 1; x < width - 1; x += 1, at += 1) {
      if (texels[at * 2 + 1] === 0) continue;
      let low = 255;
      let high = 0;
      for (let row = at - width; row <= at + width; row += width) {
        for (let next = row - 1; next <= row + 1; next += 1) {
          if (texels[next * 2 + 1] === 0) continue;
          const step = texels[next * 2];
          if (step < low) low = step;
          if (step > high) high = step;
        }
      }
      if (high - low < STOREY_JUMP) continue;
      if (!tops) {
        tops = new Uint8Array(width * width);
        for (let all = 0; all < tops.length; all += 1) tops[all] = texels[all * 2];
      }
      const own = texels[at * 2];
      tops[at] = own - low < high - own ? low : high;
    }
  }
  return tops;
}

/** The height each square is parted at, steps, 0 where nothing is; `across` squares each way. */
function partings(texels: Uint8Array, tops: Uint8Array, width: number): { heights: Float32Array; across: number } {
  const across = Math.ceil(width / BLOCK);
  // How many jumps go across each height, and how high, less the places going gently across it; as what changes from one height to the next.
  const changes = new Float32Array(across * across * 256);
  const jumps = new Float32Array(across * across);
  for (let y = 0; y < width - 1; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const at = y * width + x;
      if (texels[at * 2 + 1] === 0) continue;
      const block = Math.floor(y / BLOCK) * across + Math.floor(x / BLOCK);
      for (let next = at + 1; next <= at + width; next += width - 1) {
        if (texels[next * 2 + 1] === 0 || tops[next] === tops[at]) continue;
        const low = Math.min(tops[at], tops[next]);
        const high = Math.max(tops[at], tops[next]);
        const jump = high - low >= STOREY_JUMP;
        if (jump) jumps[block] += 1;
        const counts = jump ? (high - low) / STOREY_JUMP : -GENTLE_COUNTS;
        changes[block * 256 + low] += counts;
        changes[block * 256 + high] -= counts;
      }
    }
  }
  const heights = new Float32Array(across * across);
  const said = new Float32Array(256);
  for (let row = 0; row < across; row += 1) {
    for (let column = 0; column < across; column += 1) {
      said.fill(0);
      let count = 0;
      for (let r = Math.max(row - 1, 0); r <= Math.min(row + 1, across - 1); r += 1) {
        for (let c = Math.max(column - 1, 0); c <= Math.min(column + 1, across - 1); c += 1) {
          const block = r * across + c;
          const weight = r === row && c === column ? 2 : 1;
          count += weight * jumps[block];
          if (jumps[block]) for (let step = 0; step < 256; step += 1) said[step] += weight * changes[block * 256 + step];
        }
      }
      if (count < FEWEST) continue;
      let [sum, best, first, last] = [0, 0, 0, 0];
      for (let step = 0; step < 256; step += 1) {
        sum += said[step];
        if (sum > best) [best, first, last] = [sum, step, step];
        else if (sum === best && last === step - 1) last = step;
      }
      // In the middle of the heights as many go across: a texel is over it from the next step on.
      if (best > 0) heights[row * across + column] = (first + last) / 2 + 0.5;
    }
  }
  return { heights, across };
}

/**
 * The storeys of a deck's cloud of water (`CloudDeck.texels`, two bytes a
 * texel, `width` square): four bytes a texel, the lower one's two and the
 * upper one's, each as the deck's are. Null where nothing in it jumps.
 */
export function deckStoreys(texels: Uint8Array, width: number): Uint8Array | null {
  const tops = settled(texels, width);
  if (!tops) return null;
  const { heights, across } = partings(texels, tops, width);
  const storeys = new Uint8Array(width * width * 4);
  let any = false;
  const last = across - 1;
  for (let y = 0, at = 0; y < width; y += 1) {
    const down = Math.min(Math.max((y + 0.5) / BLOCK - 0.5, 0), last);
    const v = down - Math.floor(down);
    const upper = Math.floor(down) * across;
    const lower = Math.min(Math.floor(down) + 1, last) * across;
    for (let x = 0; x < width; x += 1, at += 1) {
      if (texels[at * 2 + 1] === 0) continue;
      const over = Math.min(Math.max((x + 0.5) / BLOCK - 0.5, 0), last);
      const c = Math.floor(over);
      const u = over - c;
      const next = Math.min(c + 1, last);
      // Between the squares that are parted, as near as each is; beyond them, not at all.
      const [a, b, d, e] = [heights[upper + c], heights[upper + next], heights[lower + c], heights[lower + next]];
      const [wa, wb, wd, we] = [a && (1 - u) * (1 - v), b && u * (1 - v), d && (1 - u) * v, e && u * v];
      const weights = wa + wb + wd + we;
      const high = weights >= 0.5 && tops[at] * weights > a * wa + b * wb + d * wd + e * we;
      if (high) any = true;
      storeys[at * 4 + (high ? 2 : 0)] = tops[at];
      storeys[at * 4 + (high ? 3 : 1)] = 255;
    }
  }
  if (!any) return null;
  goOn(storeys, tops, width, 0, UNDER.least + UNDER.more);
  goOn(storeys, tops, width, 2, OVER);
  return storeys;
}

/**
 * Let one storey (its bytes from `own` on) go on where only the other is,
 * `reach` texels: as high as the cloud there where that goes on with no
 * jump; else the lower as high as it is beside it, some places further
 * than others, and the upper not at all.
 */
function goOn(storeys: Uint8Array, tops: Uint8Array, width: number, own: 0 | 2, reach: number): void {
  const other = 2 - own;
  const has = (at: number) => storeys[at * 4 + own + 1] > 0;
  const open = (at: number) => storeys[at * 4 + other + 1] > 0 && !has(at);
  const beside = [-1, 1, -width, width];
  // The outermost texels stay as they are, so that each looked at has one on every side.
  const inner = (at: number) => at >= width && at < width * (width - 1) && at % width > 0 && at % width < width - 1;
  let edge: number[] = [];
  for (let at = width; at < width * (width - 1); at += 1) {
    if (open(at) && (has(at - 1) || has(at + 1) || has(at - width) || has(at + width)) && inner(at)) edge.push(at);
  }
  for (let deep = 0; deep < reach && edge.length; deep += 1) {
    const found: number[] = [];
    const heights: number[] = [];
    for (const at of edge) {
      let [sum, known] = [0, 0];
      for (const way of beside) if (has(at + way)) [sum, known] = [sum + storeys[(at + way) * 4 + own], known + 1];
      const goesOn = Math.abs(tops[at] - sum / known) < STOREY_JUMP;
      if (!goesOn) {
        if (own === 2) continue;
        // Its end in clumps of a few texels, not one by one.
        const further = UNDER.more * chance((at % width) >> 2, Math.floor(at / width) >> 2);
        if (deep >= UNDER.least + further) continue;
      }
      found.push(at);
      heights.push(goesOn ? tops[at] : Math.round(sum / known));
    }
    found.forEach((at, nth) => {
      storeys[at * 4 + own] = heights[nth];
      storeys[at * 4 + own + 1] = 255;
    });
    const next = new Set<number>();
    for (const at of found) for (const way of beside) if (open(at + way) && inner(at + way)) next.add(at + way);
    edge = [...next];
  }
}
