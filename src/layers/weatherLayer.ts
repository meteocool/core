/**
 * The weather going past the eye as a layer of the 3D map, with no aircraft
 * round it: rain, and lightning's bolts (weatherPass.ts), for the view from
 * the ground (lib/studio/skywatch).
 *
 * The flight draws the same from its aircraft's layer (aircraftLayer.ts),
 * which this stands in for where there is no aircraft: it loads no model,
 * and whatever it is told of one it lets go.
 */
import type { AircraftLayer } from "./aircraftLayer";
import { layCoresLate } from "./scenicPass";
import { makeWeatherPass } from "./weatherPass";
import type { WeatherPass, WeatherView } from "./weatherPass";

/** The near and far of what is drawn round the eye after everything else: with no aircraft, only what a flash leaves on the eye, which has no depth. */
const NEAR_RANGE: [number, number] = [2, 4000];

export function makeWeatherLayer(id: string): AircraftLayer {
  let pass: WeatherPass | null = null;
  let weather: WeatherView | null = null;
  return {
    id,
    type: "custom",
    renderingMode: "3d",
    setView() {},
    setScreens() {},
    setTraffic() {},
    setWeather(next) {
      weather = next;
    },
    onAdd(_map, gl) {
      pass = makeWeatherPass(gl as WebGL2RenderingContext);
    },
    onRemove() {
      pass?.dispose();
      pass = null;
    },
    render() {
      if (weather) pass?.draw(weather);
      // What a sky lays over the cloud round the eye is laid here, as the aircraft's layer does.
      layCoresLate();
      if (weather) pass?.drawNear(weather, NEAR_RANGE, false);
    },
  };
}
