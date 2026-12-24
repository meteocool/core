import Control from "ol/control/Control";
import type { IControl } from "maplibre-gl";
import { derived } from "svelte/store";
import { chaseMode, followState } from "../stores";
import { t } from "../locale/t";
import type { FollowState } from "./follow";

/**
 * The system's location glyph: an arrow, not a crosshair.
 *
 * A reticle reads as "aim at something"; this button does not aim, it answers
 * "where am I". Every maps app on the platform uses the same north-east arrow
 * for it, so it is the one shape people already know here, and a control that
 * looks like everything else on the map while behaving differently is worse
 * than one that borrows a familiar shape.
 *
 * Outlined because this is a one-shot recentre, not a tracking toggle: filled
 * is what the system uses for "following you".
 *
 * Drawn inline rather than pulled from the icon set: this control builds plain
 * DOM for OpenLayers, outside Svelte, so it has no component to render one in.
 */
/**
 * Nudged down and left so it looks centred.
 *
 * The path is already centred as a box: it runs 3 to 21 on both axes inside
 * a 24 viewBox, and the button centres that box exactly. It still read as
 * sitting high and to one side, because a dart is not its bounding box: most
 * of its area is in the head, and the tail that reaches the opposite corner
 * has almost none. Its area centroid is at (13.58, 10.42) rather than at
 * (12, 12), so the eye puts the shape up and to the right of where the box
 * says it is.
 *
 * The translate is exactly that difference, which puts the centroid on the
 * button's centre. Applied to the path rather than to the glyph's coordinates
 * so the shape stays the round numbers it was drawn as, and the correction
 * stays legible as a correction.
 */
const LOCATION_ARROW = `<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"
  fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linejoin="round" stroke-linecap="round">
  <path transform="translate(-1.58 1.58)" d="M21 3 L3 10.1 L11.3 12.7 L13.9 21 Z" />
</svg>`;

type LocateHandler = () => void | Promise<unknown>;

/** What the button is called while it is the follow button, by what a press does next. */
const FOLLOW_TITLES: Record<FollowState, string> = {
  off: "chase.follow",
  following: "chase.follow_stop",
  paused: "chase.follow_resume",
};

export interface GeolocateControlOptions {
  onLocate: LocateHandler;
  /**
   * In storm chasing mode the button follows the reader instead of centring
   * on them once: this starts, stops or resumes that (lib/FollowController.ts).
   */
  onFollow?: () => void;
  className?: string;
  title?: string;
}

/**
 * The locate button itself, for either map's control stack.
 *
 * With `onFollow`, and only in storm chasing mode, it is the follow button:
 * filled while the map follows the reader, as the system draws it, and
 * outlined again once a pan has paused that. Out of the mode it is the
 * one-shot it always was.
 */
function locateButton(title: string, onLocate: LocateHandler, onFollow?: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.innerHTML = LOCATION_ARROW;
  // A <button> already fires click on Enter and Space, so there is no
  // separate key handler here. Keep the button enabled even when geolocation
  // is missing so clicking it surfaces localized recovery guidance, and ignore
  // re-entrant clicks while an explicit locate request is in flight.
  let follows = false;
  if (onFollow) {
    derived([chaseMode, followState], (pair) => pair).subscribe(([chasing, state]) => {
      follows = chasing;
      const name = chasing ? t(FOLLOW_TITLES[state]) : title;
      button.title = name;
      button.setAttribute("aria-label", name);
      if (chasing) button.setAttribute("aria-pressed", String(state === "following"));
      else button.removeAttribute("aria-pressed");
      button.classList.toggle("following", chasing && state === "following");
      button.classList.toggle("follow-paused", chasing && state === "paused");
    });
  }
  button.addEventListener("click", () => {
    if (follows && onFollow) {
      onFollow();
      return;
    }
    if (button.disabled || button.getAttribute("aria-busy") === "true") return;
    const pending = onLocate();
    if (pending && typeof (pending as Promise<unknown>).finally === "function") {
      button.setAttribute("aria-busy", "true");
      void (pending as Promise<unknown>).catch(() => undefined).finally(() => {
        button.removeAttribute("aria-busy");
      });
    }
  });
  return button;
}

/**
 * A "locate me" button in the map's own control stack.
 *
 * The app has always been able to centre on the user (the entrypoints ask for
 * a position once at startup), but there was no way to ask again after panning
 * away. In the native wrappers this stays unused: they have their own control.
 */
export default class GeolocateControl extends Control {
  constructor(options: GeolocateControlOptions) {
    const element = document.createElement("div");
    element.className = `ol-unselectable ol-control ${options.className ?? "ol-geolocate"}`;
    element.appendChild(locateButton(options.title ?? t("chrome.locate_me"), options.onLocate, options.onFollow));
    super({ element });
  }
}

/**
 * The same button on the 3D map, as a MapLibre control: a one-button group,
 * which glass.css draws as the disc the compass is.
 */
export function maplibreLocateControl(onLocate: LocateHandler): IControl {
  const element = document.createElement("div");
  element.className = "maplibregl-ctrl maplibregl-ctrl-group mc-locate";
  element.appendChild(locateButton(t("chrome.locate_me"), onLocate));
  return {
    onAdd: () => element,
    onRemove: () => element.remove(),
  };
}
