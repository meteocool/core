/**
 * A moment of a flight in as few bytes as a link needs (snapshot.ts writes
 * them as base64url): about 70, where the same as JSON is over 1200.
 *
 * What a flight always says is listed here (`FIELDS`), so a link carries
 * neither the names nor what is as it usually is: a bit for each field says
 * whether its value follows. Numbers go as whole steps of what can be told
 * apart (a metre over the ground, a hundredth of a degree), in as many bytes
 * as they take. Whatever is not listed, or is in a shape its field does not
 * know, goes along as JSON, so nothing put in a snapshot is lost for want of
 * a line here; a line only makes it shorter.
 *
 *   byte 0    2: a field left out is as usual. 3: it was not there.
 *   byte 1    how many fields the writer knew
 *   then      a bit for each of them, lowest first
 *   then      the length of the JSON, and it: { "path.to.it": value }
 *   then      the values, in the fields' order
 *
 * Links outlive the page that wrote them. So a field stays where it is in
 * the list, with its codec and its usual value; new ones go at the end.
 */

/** Whole numbers from 0 up, to write or as read. */
type Next = () => number;
interface Codec {
  /** The value as whole numbers; null for one this codec cannot write. */
  write(value: unknown): number[] | null;
  read(next: Next): unknown;
}

/** A number to `1 / steps`; its sign goes in the lowest bit, so a small one is short either side of 0. */
const num = (steps: number): Codec => ({
  write(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const whole = Math.round(value * steps);
    if (Math.abs(whole) > 2 ** 50) return null;
    return [whole < 0 ? -2 * whole - 1 : 2 * whole];
  },
  read(next) {
    const n = next();
    return (n % 2 ? -(n + 1) / 2 : n / 2) / steps;
  },
});

/** One of a few values. More go at the end. */
const oneOf = (...values: ReadonlyArray<string | boolean>): Codec => ({
  write(value) {
    const at = values.indexOf(value as string | boolean);
    return at < 0 ? null : [at];
  },
  read(next) {
    const at = next();
    if (at >= values.length) throw new RangeError("unknown value");
    return values[at];
  },
});
const flag = oneOf(false, true);

/** A time as ISO text, to the second, counted from 2026. */
const EPOCH_S = Date.UTC(2026, 0, 1) / 1000;
const seconds = num(1);
const moment: Codec = {
  write(value) {
    const ms = typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) ? Date.parse(value) : NaN;
    return seconds.write(Math.floor(ms / 1000) - EPOCH_S);
  },
  read: (next) => new Date(((seconds.read(next) as number) + EPOCH_S) * 1000).toISOString(),
};

/** That, or null. */
const maybe = (codec: Codec): Codec => ({
  write(value) {
    if (value === null) return [0];
    const written = codec.write(value);
    return written && [1, ...written];
  },
  read: (next) => (next() === 0 ? null : codec.read(next)),
});

/** An object with just these parts. */
const record = (parts: Record<string, Codec>): Codec => ({
  write(value) {
    if (value === null || typeof value !== "object" || Object.keys(value).length !== Object.keys(parts).length) return null;
    const out: number[] = [];
    for (const [key, codec] of Object.entries(parts)) {
      const written = codec.write((value as Record<string, unknown>)[key]);
      if (!written) return null;
      out.push(...written);
    }
    return out;
  },
  read: (next) => Object.fromEntries(Object.entries(parts).map(([key, codec]) => [key, codec.read(next)])),
});

/** Two of the same. */
const pair = (codec: Codec): Codec => ({
  write(value) {
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [one, other] = [codec.write(value[0]), codec.write(value[1])];
    return one && other && [...one, ...other];
  },
  read: (next) => [codec.read(next), codec.read(next)],
});

/** A place to a metre; heights, angles and speeds to a hundredth; shares, 0 to 1, to a thousandth; the rest to a tenth. */
const place = num(1e5);
const fine = num(100);
const share = num(1000);
const rough = num(10);

interface Field {
  path: string;
  codec: Codec;
  /** What it usually is; not there, where not said. */
  usual?: unknown;
  /** The field before it that it is usually the same as. */
  like?: string;
}
const field = (path: string, codec: Codec, usual?: unknown): Field => ({ path, codec, usual });
const like = (path: string, codec: Codec, other: string): Field => ({ path, codec, like: other });

const FIELDS: readonly Field[] = [
  field("v", num(1), 1),
  field("at", moment),
  field("scan", maybe(moment), null),
  field("weather", oneOf("live"), "live"),
  field("site", maybe(oneOf("meteocool.com", "app.meteocool.com", "next.meteocool.com")), "meteocool.com"),
  field("aircraft", oneOf("a320", "flyer"), "a320"),
  field("state.lon", place),
  field("state.lat", place),
  field("state.altitude", fine),
  field("state.heading", fine),
  field("state.pitch", fine, 0),
  field("state.roll", fine, 0),
  field("state.tas", fine),
  field("state.flightPath", fine, 0),
  like("state.track", fine, "state.heading"),
  field("state.throttle", share),
  like("state.spool", share, "state.throttle"),
  field("state.engines", pair(share)),
  field("state.reverse", share, 0),
  field("state.rollRate", fine, 0),
  field("state.pitchRate", fine, 0),
  field("state.flaps", fine, 0),
  field("state.spoilers", share, 0),
  field("state.airUp", fine, 0),
  field("state.alphaWanted", fine),
  field("state.onGround", flag, false),
  field("state.autobrake", flag, false),
  field("state.verticalSpeed", fine, 0),
  like("state.alpha", fine, "state.alphaWanted"),
  field("state.loadFactor", fine, 1),
  field("state.stalled", flag, false),
  field("state.alphaFloor", flag, false),
  field("state.slip", fine, 0),
  field("state.slipRate", fine, 0),
  field("state.outflow", pair(fine)),
  like("where.lon", place, "state.lon"),
  like("where.lat", place, "state.lat"),
  like("where.altitude", fine, "state.altitude"),
  field("where.ground", maybe(rough)),
  field("where.ias", rough),
  field("gearDown", flag, false),
  field("gear", share, 0),
  field("flapLever", num(1), 0),
  field("speedbrake", flag, false),
  field("autopilot", maybe(fine), null),
  field("autobrake", flag, true),
  field("parkingBrake", flag, false),
  field("engine1", flag, true),
  field("engine2", flag, true),
  field("marks", flag, true),
  field("frost", share, 0),
  field("glaze", share, 0),
  field("hailMet", fine, 0),
  field("damage.clock", rough),
  field("damage.seed", num(1), 1),
  field("damage.stress", share, 0),
  field("damage.flutter", share, 0),
  field("damage.airframe", share, 0),
  field("damage.fin", share, 0),
  field("damage.flapStrain", share, 0),
  field("damage.gearStrain", share, 0),
  field("damage.flapsStuck", flag, false),
  field("damage.gearStuck", flag, false),
  field("damage.lost", record({}), {}),
  field("damage.cause", maybe(oneOf("load", "flutter", "ground")), null),
  field("damage.buffet", share, 0),
  field("view", oneOf("cockpit", "outside", "clean"), "cockpit"),
  field("style", oneOf("cloud", "glow", "shells", "sky", "tinted", "points"), "sky"),
  field("head", record({ yaw: rough, pitch: rough }), { yaw: 0, pitch: 0 }),
  field("orbit", record({ yaw: rough, pitch: rough })),
  field("distance", rough),
  field("zoomed", rough),
  field("flown", num(1)),
  field("target", maybe(record({ lon: num(1000), lat: num(1000), peakDbz: rough })), null),
  field("inspect", maybe(record({
    lon: num(1000), lat: num(1000), mode: oneOf("cut", "peel", "wind", "xray"),
    cut: maybe(record({ facingDeg: rough, pushKm: rough })), peel: maybe(fine),
  })), null),
  field("section", flag, false),
];

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const PATHS = new Set(FIELDS.map(({ path }) => path));
/** The objects whose parts are fields of their own. */
const GROUPS = new Set([...PATHS].filter((path) => path.includes(".")).map((path) => path.slice(0, path.indexOf("."))));

/** What is in a snapshot by its path: a group's parts, everything else whole. */
function laidOut(snapshot: Record<string, unknown>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) continue;
    if (GROUPS.has(key) && isObject(value) && Object.keys(value).length) {
      for (const [part, inner] of Object.entries(value)) if (inner !== undefined) out.set(`${key}.${part}`, inner);
    } else out.set(key, value);
  }
  return out;
}

/** Bytes for a whole number from 0 up, seven bits each, lowest first. */
function push(bytes: number[], value: number): void {
  let left = value;
  while (left >= 128) {
    bytes.push((left % 128) + 128);
    left = Math.floor(left / 128);
  }
  bytes.push(left);
}

const same = (one: readonly number[] | null | undefined, other: readonly number[] | null | undefined) =>
  Boolean(one && other && one.length === other.length && one.every((n, i) => n === other[i]));

export function packSnapshot(snapshot: Record<string, unknown>): Uint8Array {
  const rest = laidOut(snapshot);
  const written = new Map<string, number[]>();
  for (const { path, codec } of FIELDS) {
    const numbers = rest.has(path) ? codec.write(rest.get(path)) : null;
    if (!numbers) continue;
    written.set(path, numbers);
    rest.delete(path);
  }
  // A field that is usually something, and is not here at all: then what is left out is what is not there, and the usual is written too.
  const whole = FIELDS.every(({ path, usual, like: other }) => (usual === undefined && other === undefined) || written.has(path) || rest.has(path));
  const mask = new Array<number>(Math.ceil(FIELDS.length / 8)).fill(0);
  const values: number[] = [];
  FIELDS.forEach(({ path, codec, usual, like: other }, i) => {
    const numbers = written.get(path);
    if (!numbers) return;
    if (whole && same(numbers, other !== undefined ? written.get(other) : usual !== undefined ? codec.write(usual) : null)) return;
    mask[i >> 3] |= 1 << (i & 7);
    for (const n of numbers) push(values, n);
  });
  const json = rest.size ? new TextEncoder().encode(JSON.stringify(Object.fromEntries(rest))) : new Uint8Array();
  const head = [whole ? 2 : 3, FIELDS.length, ...mask];
  push(head, json.length);
  return Uint8Array.from([...head, ...json, ...values]);
}

/** Whether these bytes are a packed snapshot: JSON starts with a brace. */
export const isPacked = (bytes: Uint8Array): boolean => bytes[0] === 2 || bytes[0] === 3;

/** The snapshot back; throws for bytes cut short, or that are none. */
export function unpackSnapshot(bytes: Uint8Array): Record<string, unknown> {
  let at = 0;
  const byte = () => {
    if (at >= bytes.length) throw new RangeError("cut short");
    return bytes[at++];
  };
  const next = () => {
    let value = 0;
    for (let scale = 1; scale < 2 ** 53; scale *= 128) {
      const b = byte();
      value += (b & 127) * scale;
      if (b < 128) return value;
    }
    throw new RangeError("too long");
  };
  const whole = byte() === 2;
  const known = byte();
  const mask = Array.from({ length: Math.ceil(known / 8) }, byte);
  const length = next();
  if (at + length > bytes.length) throw new RangeError("cut short");
  const rest: unknown = length ? JSON.parse(new TextDecoder().decode(bytes.subarray(at, at + length))) : {};
  if (!isObject(rest)) throw new TypeError("no object");
  at += length;

  const found = new Map<string, unknown>();
  // Fields a later page added are after all of these, and are left unread.
  FIELDS.slice(0, known).forEach(({ path, codec, usual, like: other }, i) => {
    if (mask[i >> 3] & (1 << (i & 7))) found.set(path, codec.read(next));
    else if (whole && !Object.hasOwn(rest, path)) {
      const value = other !== undefined ? found.get(other) : usual;
      if (value !== undefined) found.set(path, structuredClone(value));
    }
  });
  for (const [path, value] of Object.entries(rest)) found.set(path, value);

  const out: Record<string, unknown> = {};
  for (const [path, value] of found) {
    const dot = path.indexOf(".");
    const group = dot < 0 ? "" : path.slice(0, dot);
    if (!GROUPS.has(group)) out[path] = value;
    else {
      if (!isObject(out[group]) || !Object.hasOwn(out, group)) out[group] = {};
      (out[group] as Record<string, unknown>)[path.slice(dot + 1)] = value;
    }
  }
  return out;
}
