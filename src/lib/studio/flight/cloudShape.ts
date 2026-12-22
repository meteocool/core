/**
 * How a cloud's shape follows from the radar's echo: the few lengths both
 * skies (cloudscape.ts and cloudscapeFine.ts) build on, in one place so that
 * the two cannot drift apart and another set can be tried by changing this
 * alone. `CLOUD_SHAPE` is the sky's as it is flown; `CLOUD_SHAPE_FINE` is
 * the finer trial's, where it has been set against simulated storms.
 */
export const CLOUD_SHAPE = {
  /** How far a puff pushes the cloud's top up, and a crease lets it down, km. */
  swellKm: 1.7,
  /** Where a tall storm's top stops rising and spreads, km. */
  anvilKm: 8.5,
  /** How far out an anvil spreads from its echo, km: the same every way. */
  anvilSpreadKm: 4.5,
  /** Where the sky puts a lid on a storm's top, km. */
  lidKm: 12.6,
  /** How far slow noise pushes the cloud to the side of its echo, km at most either way. */
  driftKm: 3.4,
  /**
   * How fast a storm's puffs well up, km a second: a puff takes some three
   * minutes to rise its own height, which is seen only by watching. Faster
   * and the cloud is smoke.
   */
  riseKmS: 0.014,
  /** The wind its puffs drift with, km a second east and south: the satellite's deck's (`DECK_DRIFT`, flight/deckShape.ts), so the two move as one sky. */
  windEastKmS: 0.008,
  windSouthKmS: -0.003,
} as const;

/** A sky's lengths: either set. */
export type CloudShape = Readonly<Record<keyof typeof CLOUD_SHAPE, number>>;

/**
 * The finer sky's: the same, with an anvil that begins higher and is blown
 * out one way instead of spreading the same all round.
 */
export const CLOUD_SHAPE_FINE = {
  ...CLOUD_SHAPE,
  anvilKm: 9.5,
  /**
   * How far an anvil stands out from the weakest echo that is drawn, km:
   * the way the wind up there blows, against it, and to either side.
   */
  anvil: { downwindKm: 20, upwindKm: 3, crosswindKm: 8 },
  /**
   * Where that wind blows to, degrees clockwise from north: the usual way
   * over central Europe, for as long as the storms have not been seen to
   * move (`anvilWindFrom`).
   */
  anvilTowardDeg: 70,
} as const;

/** A way the finer sky's anvils are blown: a unit east and north. */
export type AnvilWind = readonly [number, number];
/** How far an anvil stands out from its echo, km: downwind, upwind and to either side. */
export type AnvilOut = readonly [number, number, number];
/** That, where the wind up there is not known. */
export const ANVIL_OUT: AnvilOut = [CLOUD_SHAPE_FINE.anvil.downwindKm, CLOUD_SHAPE_FINE.anvil.upwindKm, CLOUD_SHAPE_FINE.anvil.crosswindKm];

/**
 * How far an anvil stands out where the air at its height passes its storm
 * at `pastMs`, metres a second: in simulated storms some 15 to 35 km
 * downwind for 18 to 45 m/s of wind up there, and hardly at all upwind. In
 * still air it spreads the same all round. Whole kilometres, so that a
 * breath of wind is not another anvil.
 */
export function anvilOutKm(pastMs: number): [number, number, number] {
  const speed = Math.max(pastMs, 0);
  return [
    Math.round(Math.min(9 + 0.7 * speed, 34)),
    Math.round(Math.max(8 - 0.3 * speed, CLOUD_SHAPE_FINE.anvil.upwindKm)),
    CLOUD_SHAPE_FINE.anvil.crosswindKm,
  ];
}

/** The wind at an anvil's height, metres a second east and north. */
export type WindAloft = readonly [number, number];

/**
 * The way the finer sky's anvils are blown and how far, from the wind at
 * their height and how far the storms went in `scanSeconds`, km east and
 * north (null where they were not seen to move): the wind as the storm
 * meets it, which is what draws its anvil out. Handed back as `was` where
 * it has turned less than `leastDeg` and is as long within two
 * kilometres, as `anvilWindFrom` does and for the same reason.
 */
export function anvilBlownBy(
  aloft: WindAloft, driftKm: readonly [number, number] | null, scanSeconds: number,
  was: { toward: AnvilWind; outKm: AnvilOut } | null,
): { toward: AnvilWind; outKm: AnvilOut } {
  const storm = driftKm ? [(driftKm[0] * 1000) / scanSeconds, (driftKm[1] * 1000) / scanSeconds] : [0, 0];
  const past: [number, number] = [aloft[0] - storm[0], aloft[1] - storm[1]];
  const speed = Math.hypot(past[0], past[1]);
  const outKm = anvilOutKm(speed);
  // Hardly any air passing: no way to speak of, and the anvil is nearly round, so the one it had will do.
  const toward: AnvilWind = speed < 2 ? was?.toward ?? anvilWind() : [past[0] / speed, past[1] / speed];
  if (was && was.outKm.every((km, at) => Math.abs(km - outKm[at]) <= 2)
    && was.toward[0] * toward[0] + was.toward[1] * toward[1] > Math.cos((WIND_READ.leastDeg * Math.PI) / 180)) return was;
  return { toward, outKm };
}

/** The way they are blown before anything is known of the storms' motion. */
export function anvilWind(): [number, number] {
  const toward = (CLOUD_SHAPE_FINE.anvilTowardDeg * Math.PI) / 180;
  return [Math.sin(toward), Math.cos(toward)];
}

/**
 * How the storms' motion over a scan is read as that wind: not at all
 * under `leastKm` of it (a direction read from less is noise), half from
 * what it was read as before, and left as it was where it has turned less
 * than `leastDeg`, since every cloud's anvil and light is worked out again
 * for a new one.
 */
const WIND_READ = { leastKm: 1, keep: 0.5, leastDeg: 5 } as const;

/**
 * The way the finer sky's anvils are blown, from how far the storms went
 * in a scan, km east and north: the way they go, all of them together. The
 * wind at an anvil's height is what blows it, and there is none to read;
 * the storms are carried by the wind lower down, which over Europe mostly
 * blows much the same way and slower, so an anvil runs ahead of its storm.
 * One way for every storm, so a storm that turns off from the rest keeps
 * the others' anvil.
 *
 * `was` is what it was read as last, null before any; the same is handed
 * back where nothing is to change, and null for no wind read yet.
 */
export function anvilWindFrom(driftKm: readonly [number, number] | null, was: AnvilWind | null): AnvilWind | null {
  const far = driftKm ? Math.hypot(driftKm[0], driftKm[1]) : 0;
  if (!driftKm || !(far >= WIND_READ.leastKm)) return was;
  let now: [number, number] = [driftKm[0] / far, driftKm[1] / far];
  if (was) {
    const mixed = [was[0] * WIND_READ.keep + now[0] * (1 - WIND_READ.keep), was[1] * WIND_READ.keep + now[1] * (1 - WIND_READ.keep)];
    const length = Math.hypot(mixed[0], mixed[1]);
    // Turned right round, there is no way between the two: the new one.
    if (length > 0.2) now = [mixed[0] / length, mixed[1] / length];
    if (was[0] * now[0] + was[1] * now[1] > Math.cos((WIND_READ.leastDeg * Math.PI) / 180)) return was;
  }
  return now;
}

/**
 * How far the finer sky's cloud stands out past its echo, km to the west,
 * east, south and north: its anvil the way it is blown, and as far as the
 * rest of the cloud does (`least`) every other way.
 */
export function anvilReachKm(least: number, wind: AnvilWind = anvilWind(), outKm: AnvilOut = ANVIL_OUT): [number, number, number, number] {
  const [east, north] = wind;
  const [downwindKm, upwindKm, crosswindKm] = outKm;
  const out = (along: number, across: number) =>
    Math.max(least, Math.hypot((along > 0 ? downwindKm : upwindKm) * along, crosswindKm * across));
  return [out(-east, north), out(east, north), out(-north, east), out(north, east)];
}

/** The same lengths as a sky's shader has them, with its cloud base. */
export const cloudShapeGlsl = (baseKm: number, shape: CloudShape = CLOUD_SHAPE): string => `
/** Where cloud begins, kilometres above the sea: below it is rain. */
const float BASE_KM = ${baseKm.toFixed(2)};
/** How far a puff pushes the cloud's top up, and a crease lets it down, km. */
const float SWELL_KM = ${shape.swellKm.toFixed(2)};
/** Where a tall storm's top stops rising and spreads, km, how far out it spreads, and where the sky puts a lid on it. */
const float ANVIL_KM = ${shape.anvilKm.toFixed(2)};
const float ANVIL_SPREAD_KM = ${shape.anvilSpreadKm.toFixed(2)};
const float LID_KM = ${shape.lidKm.toFixed(2)};
/** How far slow noise pushes the cloud to the side of its echo, km at most either way. */
const float DRIFT_KM = ${shape.driftKm.toFixed(2)};
/** How far into the flight it is, seconds (\`CloudsLayer.setDeckClock\`): 0 for a sky that stands still. */
uniform float uSkyClock;
/** How fast a storm's puffs well up, km a second. */
const float RISE_KM_S = ${shape.riseKmS.toFixed(4)};
/** The wind a storm's puffs drift with, km a second east and south: the satellite's deck's (flight/deckShape.ts), so the two move as one sky. */
const vec2 PUFF_WIND_KM_S = vec2(${shape.windEastKmS.toFixed(4)}, ${shape.windSouthKmS.toFixed(4)});
/**
 * A place in the world as the noise that shapes a cloud is read for it now:
 * lower as the flight goes on, \`pace\` times as fast as the puffs rise, so
 * that what is read there wells up, and upwind, so that it drifts as the
 * deck's shapes do. Only the made-up shape moves: the echo stays where the
 * radar saw it, and the noise in the world's frame, so two scans of a storm
 * still share theirs.
 */
vec3 welling(vec3 w, float pace) { return vec3(w.xy - PUFF_WIND_KM_S * uSkyClock, w.z - RISE_KM_S * pace * uSkyClock); }
/** How far the tops have heaved by now, in cells of the noise that says where they stand higher: one in some four minutes. */
float heaved() { return 0.2 * RISE_KM_S * uSkyClock; }
`;
