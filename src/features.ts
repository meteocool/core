/**
 * Features a build offers, set per Vite mode: on in .env for every mode, and
 * in .env.production the ones meteocool.com offers, so next offers them all
 * but the ones off in .env too, which nothing offers until they are reworked.
 *
 * Each hides only the ways in: the menu entries, buttons and settings that
 * lead to the feature. The code ships in every build, and a link straight to
 * it (meteoair.html, `#meteoair`, a flight's `?fly=`, a Studio scene) still
 * opens it, so a feature can be shown to someone before it is offered to all.
 *
 * - `stormStyles`: choosing how the 3D map draws its storms (StylePicker).
 *   Without it the map draws the default style, whatever a setting or a link
 *   asks.
 * - `studio`: meteocool Studio's button on the 3D map, on a desktop.
 * - `konradCells`: the setting that draws KONRAD3D's cells on the 3D map, off
 *   by default. Without it they are not drawn, whatever the setting or a link
 *   says.
 * - `meteoair`: the flight, from the layer switcher's tile, the 3D map's Fly
 *   button and the point menu's "Fly from here".
 * - `placeSearch`: the search for a place and the saved places, on the radar
 *   map's top line. Without it a location that fails says so in a toast.
 * - `stormTour`: the guided tour of a storm's parts, from an opened storm's
 *   panel on the 3D map and from Studio's tools.
 * - `skywatch`: the sky seen from the ground, from the 3D map's Sky button and
 *   the point menu's "Sky from here".
 * - `stormApproach`: the player's line about a thunderstorm on its way to its
 *   point. Without it no storm is looked at for one, and the line has the
 *   rain only.
 * - `satelliteLightning`: the satellites' lightning flashes over the radar
 *   map, from the storm key's switch. Without it they are not drawn, whatever
 *   the setting says. A storm's panel has its flashes a minute with it.
 * - `chaseMode`: storm chasing mode on the radar map, from its switch in the
 *   settings: the storms' tracks ahead with times, range rings and a ruler
 *   from the reader, the locate button following them, and how an opened
 *   storm stands to them. Without it the mode is off, whatever the setting
 *   says.
 * - `tiltTour`: in the flight, a storm seen from one of its radars with the
 *   beam stepped up tilt by tilt: its key, the dish on the bar of a storm
 *   looked into and the touch strip's button. This one is more than its ways
 *   in: without it nothing starts the look, in any build.
 * - `stormScale`: in the flight, the scale of heights beside a storm cut
 *   open, with its echo tops flagged and the freezing level through the
 *   storm, and its switch in the flight's settings. Without it no scale
 *   stands, whatever the setting says, and nothing is asked for one.
 * - `outflowView`: in the flight, a storm's downburst and gust front drawn:
 *   its key, the touch strip's button and the bar that says what the colours
 *   are. Without it nothing switches the drawing on, in any build; the air
 *   itself is flown in as before.
 * - `stormWind`: in the flight, a storm looked into coloured by the wind the
 *   radars measured in it: its place among the ways of looking into one, and
 *   its turn of the key. Without it neither is there; a link shared from such
 *   a look still opens it.
 * - `radarTools`: the radar map's tools panel on a desktop and a tablet
 *   (ToolRail), with all that is only in it: measuring and a storm's arrival,
 *   reading values, the weakest echo and the radar's strength; and the speed
 *   button beside Play. Without it the map is the phone's at any size, with a
 *   phone's ways to a cross-section and a radar.
 * - `railProducts`: the radar's products in that panel (RailProducts).
 *   Without it a product is picked from the player's control, at any size.
 * - `sideBySide`: that panel's second map beside the first (BesideMap).
 * - `satelliteInfo`: the page about the weather satellites (SatelliteInfo),
 *   from the "i" in the clouds' legend.
 * - `rainTotals`: the map of rain totals and its heavy-rain notices. Unlike
 *   the others, without it the map is not in the build's layers at all, so
 *   no link opens it either.
 */
const offered = (value: string | undefined) => value === "1";

export const FEATURES = {
  stormStyles: offered(import.meta.env.VITE_FEATURE_STORM_STYLES),
  studio: offered(import.meta.env.VITE_FEATURE_STUDIO),
  konradCells: offered(import.meta.env.VITE_FEATURE_KONRAD_CELLS),
  meteoair: offered(import.meta.env.VITE_FEATURE_METEOAIR),
  placeSearch: offered(import.meta.env.VITE_FEATURE_PLACE_SEARCH),
  stormTour: offered(import.meta.env.VITE_FEATURE_STORM_TOUR),
  skywatch: offered(import.meta.env.VITE_FEATURE_SKYWATCH),
  stormApproach: offered(import.meta.env.VITE_FEATURE_STORM_APPROACH),
  satelliteLightning: offered(import.meta.env.VITE_FEATURE_SATELLITE_LIGHTNING),
  chaseMode: offered(import.meta.env.VITE_FEATURE_CHASE_MODE),
  tiltTour: offered(import.meta.env.VITE_FEATURE_TILT_TOUR),
  stormScale: offered(import.meta.env.VITE_FEATURE_STORM_SCALE),
  outflowView: offered(import.meta.env.VITE_FEATURE_OUTFLOW_VIEW),
  stormWind: offered(import.meta.env.VITE_FEATURE_STORM_WIND),
  radarTools: offered(import.meta.env.VITE_FEATURE_RADAR_TOOLS),
  railProducts: offered(import.meta.env.VITE_FEATURE_RAIL_PRODUCTS),
  sideBySide: offered(import.meta.env.VITE_FEATURE_SIDE_BY_SIDE),
  satelliteInfo: offered(import.meta.env.VITE_FEATURE_SATELLITE_INFO),
  rainTotals: offered(import.meta.env.VITE_FEATURE_RAIN_TOTALS),
} as const;
