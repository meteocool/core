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
 * With the tops comes what kind of cloud they are of, where the satellite's
 * type is there, which is made some minutes after them: the newest tops have
 * the type of the picture before until their own comes, and the deck is made
 * again then. Without one, or with a tile of it that would not come, the
 * deck is drawn from the tops alone there; and where its tiles are slow, until
 * they are there.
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
  deckBlock, deckBounds, deckCredit, deckFrame, deckMosaic, deckTiles, deckType, deckZoom, type CloudDeck, type DeckBlock,
} from "../../cloudDeck";
import type { TileIndex } from "../../tileIndex";

/** How often the listing is asked for again, seconds flown. */
const ASK_AGAIN_S = 120;
/** How long tops that have come wait for their type before they are drawn without it, so that most decks are made once. */
const TYPE_WAIT_MS = 1000;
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
    const kind = deckType(frame);
    const types = kind?.type.values?.tile_id ?? null;
    const key = `${tiles}/${types}/${block.z}/${block.x}/${block.y}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.busy = true;
    const type = kind && types ? { id: types, tiles: kind.type.tiles, credit: kind.credit } : null;
    void this.build(key, frame, tiles, type, block, step).finally(() => { this.busy = false; });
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

  /**
   * The block's tiles of a frame, and of its type where it has one, as one
   * deck, if `step` is still the moment flown once they are in. A type slower than `TYPE_WAIT_MS` does not hold the tops back: the
   * deck is made again when it comes, if it is still the one drawn.
   */
  private async build(
    key: string, frame: CloudCoverFrame, tiles: string, type: { id: string; tiles?: TileIndex | null; credit: string } | null, block: DeckBlock,
    step: number | null,
  ): Promise<void> {
    const coming = type && this.fetchBlock(type.id, type.tiles, block);
    const pictures = await this.fetchBlock(tiles, frame.top.tiles, block);
    const types = coming && await Promise.race([coming, new Promise<null>((resolve) => { setTimeout(resolve, TYPE_WAIT_MS, null); })]);
    this.draw(key, step, frame, block, pictures, type, types);
    if (!coming || types) return;
    void coming.then((late) => {
      if (late.some((picture) => picture)) this.draw(key, step, frame, block, pictures, type, late);
    });
  }

  /** Show the deck these tiles make, unless it is no longer the one to draw. */
  private draw(
    key: string, step: number | null, frame: CloudCoverFrame, block: DeckBlock, pictures: Array<ValueRaster | null>,
    type: { credit: string } | null, types: Array<ValueRaster | null> | null,
  ): void {
    if (this.stopped || this.resting || step !== this.moment || this.drawn !== key) return;
    const size = pictures.find((picture) => picture)?.width ?? 0;
    const bytes = (of: Array<ValueRaster | null>) => of.map((picture) => (
      picture && picture.width === size && picture.height === size ? picture.values : null
    ));
    const mosaic = deckMosaic(bytes(pictures), size, types ? bytes(types) : undefined);
    const credit = deckCredit(frame.credit, type && mosaic.classes ? type.credit : null);
    this.show(mosaic.highestM > 0 ? { ...mosaic, bounds: deckBounds(block), credit, source: frame.source, seenAt: frame.upstream_time } : null);
  }

  /** The block's tiles of one tile set, in `deckTiles`' order; null for one that is not there or would not come. */
  private fetchBlock(id: string, index: TileIndex | null | undefined, block: DeckBlock): Promise<Array<ValueRaster | null>> {
    return Promise.all(deckTiles(block, index).map(async (tile) => {
      if (!tile) return null;
      try {
        return await this.sources.tile(id, tile.z, tile.x, tile.tmsY);
      } catch (error) {
        console.warn("A tile of the satellite's cloud cover would not come", error);
        this.failed = true;
        return null;
      }
    }));
  }
}
