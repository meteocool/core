/**
 * The satellite's cloud cover round a flight, asked of the backend: what the
 * map draws as a deck under the radar's clouds (lib/cloudDeck.ts).
 *
 * The listing is asked for every two minutes flown, at the moment the map
 * shows (a past window's step, or now), and the tiles round the aircraft
 * from it, made into one picture, whenever the listing or the aircraft has
 * moved on to others. A satellite's picture comes every ten minutes, so the
 * deck is at most that much older than the sky; a few kilometres of drift,
 * a texel or two.
 *
 * Where the backend has none, the sky is the radar's alone, as it always
 * was. A tile that would not come is clear until the listing is next asked.
 *
 * The deck is only ever of the moment flown: once the map moves to another
 * (a past window opened, closed or stepped), the deck and the listing of the
 * last go at once, and an answer or a picture that comes for a moment no
 * longer flown is let go. A past flight never shows today's clouds, nor
 * another day's: where the listing for its moment would not come, its sky
 * is the radar's alone until it is asked again.
 *
 * Only while the reader has it switched on (settings.ts `satelliteClouds`):
 * the flight asks through `near` then, and says `rest` when it is off.
 */
import { get } from "svelte/store";
import { fetchCloudCover, NothingPublished, quietly, type CloudCoverFrame } from "../../../api";
import { archiveStep } from "../../../stores";
import { tileBaseUrl } from "../../../urls";
import { decodeValuePng, type ValueRaster } from "../../valuePng";
import { timedFetch } from "../../timedFetch";
import {
  deckBlock, deckBounds, deckFrame, deckMosaic, deckTiles, deckZoom, type CloudDeck, type DeckBlock,
} from "../../cloudDeck";

/** How often the listing is asked for again, seconds flown. */
const ASK_AGAIN_S = 120;
/** How soon a listing that would not come is asked for again, seconds flown. */
const RETRY_S = 20;

/** What the deck is made from: the listing at a moment (unix seconds, null for now), and one tile's values, null where clear. */
export interface CloudCoverSources {
  list(at: number | null): Promise<CloudCoverFrame[]>;
  tile(tiles: string, z: number, x: number, tmsY: number): Promise<ValueRaster | null>;
}

/** The backend's: `list` throws NothingPublished where there is none for the moment, anything else where it would not come. */
const BACKEND: CloudCoverSources = {
  list: async (at) => (await fetchCloudCover(quietly, at ?? undefined)).frames,
  async tile(tiles, z, x, tmsY) {
    const response = await timedFetch(`${tileBaseUrl}/meteoradar/${tiles}/${z}/${x}/${tmsY}.png`);
    // Not drawn because nothing was there: clear sky.
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return decodeValuePng(await response.arrayBuffer());
  },
};

export class CloudCover {
  /** The listing's frames for `moment` (unix seconds, null for now; undefined before any), and when it was last asked, seconds flown. */
  private frames: CloudCoverFrame[] = [];
  private moment: number | null | undefined = undefined;
  private askedAt = -Infinity;
  /** How long after `askedAt` it is asked again: sooner where it would not come. */
  private askAgainS = ASK_AGAIN_S;
  /** Which frame's tiles of which block the deck is made of, and whether one of them would not come. */
  private drawn: string | null = null;
  private failed = false;
  private busy = false;
  private stopped = false;
  /** Switched off: nothing is asked, and a deck still being made is not shown. */
  private resting = false;
  private readonly show: (deck: CloudDeck | null) => void;
  private readonly sources: CloudCoverSources;

  /** `show` is handed each deck, and null for none; `sources` what it is made from, the backend's but under test. */
  constructor(show: (deck: CloudDeck | null) => void, sources: CloudCoverSources = BACKEND) {
    this.show = show;
    this.sources = sources;
  }

  /**
   * The aircraft is here, `time` seconds into the flight, at the moment the
   * map shows (`step`, unix seconds, null for now): ask for what is due.
   * Called often; does little most times.
   */
  near(lon: number, lat: number, time: number, step: number | null = get(archiveStep)): void {
    this.resting = false;
    if (this.stopped) return;
    // Another moment: what was up, and what was listed, is another moment's sky.
    if (step !== this.moment) {
      this.moment = step;
      this.frames = [];
      this.askedAt = -Infinity;
      this.hide();
    }
    if (this.busy) return;
    if (time - this.askedAt >= this.askAgainS) {
      this.askedAt = time;
      this.busy = true;
      void this.ask(step).finally(() => { this.busy = false; });
      return;
    }
    const frame = deckFrame(this.frames, lon, lat);
    if (!frame) {
      this.hide();
      return;
    }
    const block = deckBlock(lon, lat, deckZoom(frame.top.tiles));
    const tiles = frame.top.values?.tile_id ?? frame.top.tile_id;
    const key = `${tiles}/${block.z}/${block.x}/${block.y}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.busy = true;
    void this.build(frame, tiles, block, step).finally(() => { this.busy = false; });
  }

  /** Switched off: the deck goes, and the listing is asked afresh when `near` is next called. */
  rest(): void {
    if (this.resting) return;
    this.resting = true;
    this.frames = [];
    this.moment = undefined;
    this.askedAt = -Infinity;
    this.hide();
  }

  /** No more: the flight has landed. */
  stop(): void {
    this.stopped = true;
    this.hide();
  }

  private hide(): void {
    if (this.drawn === null) return;
    this.drawn = null;
    this.show(null);
  }

  /** The listing at `step`: none where nothing is published, and the last one of the same moment kept where it would not come. */
  private async ask(step: number | null): Promise<void> {
    let frames: CloudCoverFrame[] | null = null;
    try {
      frames = await this.sources.list(step);
    } catch (error) {
      if (error instanceof NothingPublished) frames = [];
    }
    // Switched off, or on to another moment, while it was asked: the answer is not kept.
    if (this.resting || step !== this.moment) return;
    this.askAgainS = frames ? ASK_AGAIN_S : RETRY_S;
    if (frames) this.frames = frames;
    // A tile that would not come is asked for again with it.
    if (this.failed) {
      this.failed = false;
      this.drawn = null;
    }
  }

  /** The block's tiles of a frame, as one deck, if `step` is still the moment flown once they are in. */
  private async build(frame: CloudCoverFrame, tiles: string, block: DeckBlock, step: number | null): Promise<void> {
    const pictures = await Promise.all(deckTiles(block, frame.top.tiles).map(async (tile) => {
      if (!tile) return null;
      try {
        return await this.sources.tile(tiles, tile.z, tile.x, tile.tmsY);
      } catch (error) {
        console.warn("A tile of the satellite's cloud cover would not come", error);
        this.failed = true;
        return null;
      }
    }));
    if (this.stopped || this.resting || step !== this.moment) return;
    const size = pictures.find((picture) => picture)?.width ?? 0;
    const mosaic = deckMosaic(pictures.map((picture) => (
      picture && picture.width === size && picture.height === size ? picture.values : null
    )), size);
    this.show(mosaic.highestM > 0 ? { ...mosaic, bounds: deckBounds(block), credit: frame.credit } : null);
  }
}
