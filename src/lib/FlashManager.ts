import { derived } from "svelte/store";
import { NothingPublished, fetchFlashLayer, quietly } from "../api";
import type { FlashLayer, Progress } from "../api";
import type { FlashMapLayer } from "../layers/flashes";
import { archiveWindow, flashLayerVisible, sharedActiveCap } from "../stores";
import { shownIn } from "./archive";
import { whenVisible } from "./wakeup";

/** How often the flashes are asked for while they are drawn. */
export const FLASH_POLL_MS = 30_000;

/**
 * The satellites' lightning flashes over the radar map: asked for when they
 * come on, on a wake, and every half minute while they are on and the page is
 * looked at. Nothing announces them. An answer that fails leaves what is
 * drawn, which goes on fading; a backend with no flashes is none.
 */
export default class FlashManager {
  private shown = false;

  private timer: ReturnType<typeof setInterval> | undefined;

  /** Bumped by every fetch, so an answer that lands after a newer one is dropped. */
  private generation = 0;

  private readonly unsubscribe: () => void;

  constructor(private readonly flashes: FlashMapLayer, private readonly bar: Progress) {
    // The newest flashes alone are drawn: a past window has none (lib/archive.ts).
    this.unsubscribe = derived([flashLayerVisible, sharedActiveCap, archiveWindow],
      ([on, cap, past]) => on && cap === "radar" && shownIn(past, "flashes"))
      .subscribe((shown) => this.showChanged(shown));
  }

  /** Coming back to the page: the newest flashes, if they are on. */
  resync() {
    if (this.shown) void this.fetch(quietly);
  }

  private showChanged(shown: boolean) {
    if (shown === this.shown) return;
    this.shown = shown;
    this.flashes.setVisible(shown);
    clearInterval(this.timer);
    if (!shown) return;
    void this.fetch(this.bar);
    this.timer = setInterval(() => whenVisible("flashes", () => this.resync()), FLASH_POLL_MS);
  }

  private async fetch(bar: Progress) {
    const generation = ++this.generation;
    let layer: FlashLayer | null;
    try {
      layer = await fetchFlashLayer(bar);
    } catch (error) {
      if (!(error instanceof NothingPublished)) return;
      layer = null;
    }
    if (generation === this.generation) this.flashes.show(layer);
  }

  destroy() {
    clearInterval(this.timer);
    this.unsubscribe();
  }
}
