/**
 * What the 3D map needs of the flight's code for a view from the ground,
 * handed to it as the view comes up (`Stage.setFlying`): all of a flight's
 * sky, ground and light (flight/support.ts), and none of its aircraft. In
 * the aircraft's place, a layer that draws the weather round the eye and
 * loads no model (layers/weatherLayer.ts).
 */
import { makeScenicPass } from "../../../layers/scenicPass";
import { makeWeatherLayer } from "../../../layers/weatherLayer";
import type { FlightSupport } from "../director";
import { AIRCRAFT_FILES } from "../flight/assets";
import { blowsAnvils, cloudscape, skyWind } from "../flight/cloudscape";
import { farGround } from "../flight/farGround";
import { destination, distanceM } from "../flight/geo";
import { groundLight } from "../flight/groundLight";
import { flightLight } from "../flight/light";
import { trackSection } from "../flight/routeSection";
import { flightFine, flightWanted, nearEnoughForFine, withinHold } from "../flight/selection";
import { water } from "../flight/water";
import { reflectivityAt } from "../flight/weather";
import { anvilWindAloft } from "../flight/windAloft";
import { inWindReach } from "../flight/windView";

const NONE = { add: () => {}, remove: () => {} };

export const skywatchSupport = (): FlightSupport => ({
  flightWanted, flightFine, nearEnoughForFine, withinHold, reflectivityAt,
  makeAircraftLayer: (id) => makeWeatherLayer(id),
  // Asked of every flight, and never fetched by this one: its layer draws no aircraft.
  aircraftFiles: AIRCRAFT_FILES.a320,
  destination, distanceM, inWindReach, cloudscape, blowsAnvils, skyWind, anvilWindAloft, makeScenicPass, trackSection,
  // The names a flight reads off the ground from above are streaks along the horizon from on it: none charted.
  peaks: NONE,
  water,
  farGround,
  groundLight,
  light: () => flightLight.now,
  airports: NONE,
});
