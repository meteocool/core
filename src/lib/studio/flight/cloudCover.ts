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
 * Only while the reader has it switched on (settings.ts `satelliteClouds`):
 * the flight asks through `near` then, and says `rest` when it is off.
 */
import { get } from "svelte/store";
import { fetchCloudCover, NothingPublished, quietly, type CloudCoverFrame } from "../../../api";
import { archiveStep } from "../../../stores";
import { tileBaseUrl } from "../../../urls";
import { decodeValuePng } from "../../valuePng";
import { timedFetch } from "../../timedFetch";
import {
  deckBlock, deckBounds, deckFrame, deckMosaic, deckTiles, deckZoom, type CloudDeck, type DeckBlock,
} from "../../cloudDeck";

/** How often the listing is asked for again, seconds flown. */
const ASK_AGAIN_S = 120;

export class CloudCover {
  /** The listing's frames as last asked, at which moment (unix seconds, null for now), and when, seconds flown. */
  private frames: CloudCoverFrame[] = [];
  private moment: number | null | undefined = undefined;
  private askedAt = -Infinity;
  /** Which frame's tiles of which block the deck is made of, and whether one of them would not come. */
  private drawn: string | null = null;
  private failed = false;
  private busy = false;
  private stopped = false;
  /** Switched off: nothing is asked, and a deck still being made is not shown. */
  private resting = false;

  /** `show` is handed each deck, and null for none. */
  constructor(private readonly show: (deck: CloudDeck | null) => void) {}

  /** The aircraft is here, `time` seconds into the flight: ask for what is due. Called often; does little most times. */
  near(lon: number, lat: number, time: number): void {
    this.resting = false;
    if (this.stopped || this.busy) return;
    const step = get(archiveStep);
    if (time - this.askedAt >= ASK_AGAIN_S || step !== this.moment) {
      this.askedAt = time;
      this.moment = step;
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
    void this.build(frame, tiles, block).finally(() => { this.busy = false; });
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

  /** The listing at `step`: none where nothing is published, and the last one kept where it would not come. */
  private async ask(step: number | null): Promise<void> {
    let frames: CloudCoverFrame[] | null = null;
    try {
      frames = (await fetchCloudCover(quietly, step ?? undefined)).frames;
    } catch (error) {
      if (error instanceof NothingPublished) frames = [];
    }
    // Switched off while it was asked: the answer is not kept, and it is asked again when switched on.
    if (this.resting) return;
    if (frames) this.frames = frames;
    // A tile that would not come is asked for again with it.
    if (this.failed) {
      this.failed = false;
      this.drawn = null;
    }
  }

  /** The block's tiles of a frame, as one deck. */
  private async build(frame: CloudCoverFrame, tiles: string, block: DeckBlock): Promise<void> {
    const pictures = await Promise.all(deckTiles(block, frame.top.tiles).map(async (tile) => {
      if (!tile) return null;
      try {
        const response = await timedFetch(`${tileBaseUrl}/meteoradar/${tiles}/${tile.z}/${tile.x}/${tile.tmsY}.png`);
        // Not drawn because nothing was there: clear sky.
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        return await decodeValuePng(await response.arrayBuffer());
      } catch (error) {
        console.warn("A tile of the satellite's cloud cover would not come", error);
        this.failed = true;
        return null;
      }
    }));
    if (this.stopped || this.resting) return;
    const size = pictures.find((picture) => picture)?.width ?? 0;
    const mosaic = deckMosaic(pictures.map((picture) => (
      picture && picture.width === size && picture.height === size ? picture.values : null
    )), size);
    this.show(mosaic.highestM > 0 ? { ...mosaic, bounds: deckBounds(block), credit: frame.credit } : null);
  }
}
