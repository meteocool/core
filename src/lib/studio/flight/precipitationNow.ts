/**
 * The radar's precipitation class under a flight, from the real service: the
 * same classification tiles the map draws as its precipitation types, read
 * at the moment the map shows (the past window's step where one is open, else
 * now). The reading itself, and why it never waits, is in precipitationTiles.ts.
 */
import { get } from "svelte/store";
import { fetchPrecipitationTypes } from "../../../api";
import { tileSourceUrl } from "../../../layers/dwd";
import { archiveStep } from "../../../stores";
import { decodeValuePng } from "../../valuePng";
import { makeClassReader, momentOf } from "./precipitationTiles";

const reader = makeClassReader({
  frame: async (moment) => {
    const frame = await fetchPrecipitationTypes(undefined, moment ?? undefined);
    return frame ? tileSourceUrl("meteoradar", frame.values?.tile_id ?? frame.tile_id) : null;
  },
  tile: async (url) => {
    const response = await fetch(url);
    return response.ok ? decodeValuePng(await response.arrayBuffer()) : null;
  },
  now: () => Date.now(),
});

/** The class byte (2 drizzle, 3 rain, 4 snow, 5 sleet, 6 graupel, 7 hail) under a place now, or null where none is known. */
export const precipitationClassAt = (lon: number, lat: number): number | null => reader.classAt(lon, lat, momentOf(get(archiveStep)));
