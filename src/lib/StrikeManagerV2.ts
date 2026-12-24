import Point from "ol/geom/Point";
import { Feature } from "ol";
import type StrikeSource from "../layers/strikeSource";

interface LightningMap {
  [time: string]: Feature;
}

export const TIME_KEY = "time_wall_ns";

export default class StrikeManagerV2 {
  /** Reference to associated VectorSource. */
  vs: StrikeSource;

  /** Map with locally managed lightning strikes (those not in a VectorTileLayer) */
  strikes: LightningMap;

  /** The lower bound of the locally managed strikes' times, in unix seconds as the API gives it. */
  baseline: number;

  constructor(vectorSource: StrikeSource, baseline = 0) {
    this.vs = vectorSource;
    this.strikes = {}; // key = time, value = OL object reference
    this.baseline = baseline;
  }

  /** Take out the strikes before `baseline`, unix seconds; the strikes' own times are ms. */
  setBaseline(baseline: number) {
    // Not .map(parseInt): map passes the index as the radix, so every key past
    // the first parsed to NaN and nothing was ever evicted.
    const keys = Object.keys(this.strikes).map((key) => Number.parseInt(key, 10));
    // One change for the lot; see layers/strikeSource.ts.
    this.vs.batch(() => keys.forEach((key) => {
      if (key < baseline * 1000) {
        this.vs.removeFeature(this.strikes[key]);
        delete this.strikes[key.toString()];
      }
    }));
    this.baseline = baseline;
  }

  // Already projected: /v3/lightning/baseline returns LightningStrike, which
  // the schema describes as "in projected metres, as the frontend expects".
  // See the note in StrikeManager.
  addStrike(lon: number, lat: number, timestamp: number) {
    // A backfill after a resync asks again for strikes already drawn; a
    // second feature under the same key would never be evicted.
    if (this.strikes[timestamp.toString()]) return;
    const strike = new Feature(new Point([lon, lat]));
    strike.set(TIME_KEY, timestamp);
    this.strikes[timestamp.toString()] = strike;
    this.vs.addFeature(strike);
  }

  /** Many strikes, one by one as `addStrike` adds them, for one change on the source. */
  addStrikes(strikes: { lon: number; lat: number; timestamp: number }[]) {
    this.vs.batch(() => {
      strikes.forEach(({ lon, lat, timestamp }) => this.addStrike(lon, lat, timestamp));
    });
  }

  /**
   * Strikes off the socket. Their `time` is ms like the API's `time_wall`, but
   * with a fraction, which the API cuts off: without cutting it here too, a
   * backfill would draw the same strike again under another key.
   */
  addLiveStrikes(strikes: { lon: number; lat: number; time: number }[]) {
    this.addStrikes(strikes.map(({ lon, lat, time }) => ({ lon, lat, timestamp: Math.floor(time) })));
  }
}
