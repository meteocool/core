<script lang="ts">
/**
 * "More", beside the marker of the point the tray is about: the way from a
 * tapped place to everything else the point menu offers for it (the forecast,
 * a cross-section, a link, a flight), which otherwise takes a long press that
 * nothing on the map hints at.
 *
 * On the map rather than in the tray, so it stands with the place it is about
 * and moves with it. To the marker's right where there is room, else on the
 * first side that covers nothing a tap opens; gone while the menu it opens is
 * up, and while the next tap places an end of a cross-section or of a
 * measured line, and for good with the point, which a tap elsewhere or the
 * menu's "Close" lets go.
 */
import { onMount } from "svelte";
import { _ } from "svelte-i18n";
import Overlay, { type Positioning } from "ol/Overlay";
import VectorLayer from "ol/layer/Vector";
import { fromLonLat } from "ol/proj";
import { unByKey } from "ol/Observable";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons/faEllipsis";
import Icon from "./Icon.svelte";
import { inspectLatLon, measuring, pointMenuAt, sectionAiming, sectionPlacing } from "../stores";
import { railBox } from "../lib/toolRail";
import { INSPECT_MARK_PX, type LayerManager } from "../lib/LayerManager";

export let layerManager: LayerManager;

/** From the point to the pill's near edge, in px. */
const OFFSET = INSPECT_MARK_PX + 6;
/** The pill's box, near enough before it is laid out: its height, and its width with a longer word than "More". */
const HEIGHT = 28;
const WIDTH = 80;
/** Kept clear of the screen's edge, and on the right of the buttons down it. */
const EDGE = 8;
const EDGE_RIGHT = 56;

/** The sides it can stand on, the preferred first: the overlay's anchor, and the way it goes from the point. */
const SIDES: { positioning: Positioning; way: [number, number] }[] = [
  { positioning: "center-left", way: [1, 0] },
  { positioning: "center-right", way: [-1, 0] },
  { positioning: "top-center", way: [0, 1] },
  { positioning: "bottom-center", way: [0, -1] },
];

let element: HTMLElement;
let overlay: Overlay | null = null;

const map = () => layerManager.getCapability("radar")?.getMap();

/** Whether a mark on the map is under a pill whose middle is at `x`, `y`: a storm's, a radar's, a station's, a tag. */
function covers(radar: NonNullable<ReturnType<typeof map>>, x: number, y: number): boolean {
  return [-WIDTH / 2, 0, WIDTH / 2].some((dx) => radar.forEachFeatureAtPixel(
    [x + dx, y],
    // The marks stand at points; an area or a line lies under everything.
    (feature) => feature.getGeometry()?.getType() === "Point" || undefined,
    {
      // Not the basemap, whose tiles are features too, nor the point's own marker.
      layerFilter: (layer) => layer instanceof VectorLayer && layer.get("kind") !== "geolocationPositionLayer",
      hitTolerance: HEIGHT / 2,
    },
  ) === true);
}

/** Whether a pill whose middle is at `x`, `y` would be under the tool rail. */
function underRail(radar: NonNullable<ReturnType<typeof map>>, x: number, y: number): boolean {
  const rail = railBox();
  if (!rail) return false;
  const box = radar.getViewport().getBoundingClientRect();
  return x - WIDTH / 2 < rail.right - box.left && x + WIDTH / 2 > rail.left - box.left
    && y - HEIGHT / 2 < rail.bottom - box.top && y + HEIGHT / 2 > rail.top - box.top;
}

function sideFor(radar: NonNullable<ReturnType<typeof map>>, pixel: number[] | null) {
  const width = radar.getSize()?.[0] ?? 0;
  if (!pixel) return SIDES[0];
  const middle = ({ way }: (typeof SIDES)[number]): [number, number] => [
    pixel[0] + way[0] * (OFFSET + WIDTH / 2),
    pixel[1] + way[1] * (OFFSET + HEIGHT / 2),
  ];
  const fitting = SIDES.filter((side) => {
    const [x, y] = middle(side);
    return x - WIDTH / 2 >= EDGE && x + WIDTH / 2 <= width - EDGE_RIGHT && !underRail(radar, x, y);
  });
  return fitting.find((side) => !covers(radar, ...middle(side))) ?? fitting[0] ?? SIDES[1];
}

function place(point: [number, number] | null) {
  const radar = map();
  if (!overlay || !radar) return;
  if (!point) {
    overlay.setPosition(undefined);
    return;
  }
  const coordinate = fromLonLat([point[1], point[0]]);
  const { positioning, way } = sideFor(radar, radar.getPixelFromCoordinate(coordinate));
  overlay.setPositioning(positioning);
  overlay.setOffset([way[0] * OFFSET, way[1] * OFFSET]);
  overlay.setPosition(coordinate);
}
$: shown = $pointMenuAt || $sectionAiming || $sectionPlacing || $measuring ? null : $inspectLatLon;
$: place(shown);

onMount(() => {
  const radar = map();
  if (!radar) return undefined;
  overlay = new Overlay({ element, stopEvent: true });
  radar.addOverlay(overlay);
  place(shown);
  // A pan or a turned phone brings the point to the other edge.
  const key = radar.on("moveend", () => place(shown));
  return () => {
    unByKey(key);
    if (overlay) radar.removeOverlay(overlay);
  };
});

function open() {
  if ($inspectLatLon) pointMenuAt.set($inspectLatLon);
}
</script>

<div class="anchor">
  <div bind:this={element} class="more">
    <button type="button" class="glass glass-pill" aria-haspopup="menu"
      aria-label={$_("point_more.aria")} title={$_("point_more.title")} on:click={open}>
      <Icon icon={faEllipsis} />
      <span>{$_("point_more.label")}</span>
    </button>
  </div>
</div>

<style>
  /* Where the element waits until OpenLayers moves it into the map. */
  .anchor { display: none; }

  /* The layer switcher draws this map in a tile, where there is nothing to press. */
  .more { display: none; }
  :global(#map) .more { display: block; }

  button {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--mc-pill-h);
    padding: 0 11px;
    font: 600 12px/1 var(--mc-font);
    letter-spacing: -0.01em;
    white-space: nowrap;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast),
                transform var(--mc-motion-fast) var(--mc-ease);
  }
  /* A thumb's reach around it, short of the marker and of what stands beside it. */
  button::after {
    content: "";
    position: absolute;
    inset: -5px;
  }
  button:hover { background: var(--mc-glass-fill-strong); color: var(--mc-accent); }
  button:active { transform: scale(var(--mc-press)); }
  button:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  button :global(svg) { width: 12px; height: 12px; color: var(--mc-accent); }
</style>
