import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { noGeocoder, openRadar } from "./app";
import { expect, test } from "./test";

/**
 * A backend from before the newest networks: their own routes answer 404, as
 * recorded, their names in a request are refused, and its coverage gives
 * their ground to the neighbours.
 */
const RECENT = ["hu", "is", "mt", "at", "ro", "es"];
const NEIGHBOUR: Record<string, string> = { es: "fr", hu: "sk", at: "cz", ro: "hr" };

/** Put the page on such a backend; the networks its timeseries was asked about, as they come. */
async function olderBackend(page: Page): Promise<(string | null)[]> {
  const named: (string | null)[] = [];
  await page.route("**/v3/radar/coverage", (route) => {
    const document = JSON.parse(readFileSync("spec/coverage.json", "utf8"));
    for (const [gone, neighbour] of Object.entries(NEIGHBOUR)) {
      for (const part of ["exclusive", "dwd_hole"]) document.domains[neighbour][part].push(...document.domains[gone][part]);
    }
    for (const code of RECENT) delete document.domains[code];
    return route.fulfill({ json: document });
  });
  await page.route("**/v3/radar/timeseries*", (route) => {
    const network = new URL(route.request().url()).searchParams.get("network");
    named.push(network);
    return network && RECENT.includes(network) ? route.fulfill({ status: 422, json: { detail: [] } }) : route.fallback();
  });
  return named;
}

for (const [where, view, neighbour] of [
  ["Barcelona", "41.39000,2.17000,9.00", "fr"], ["Szeged", "46.25000,20.15000,9.00", "sk"], ["Linz", "48.31000,14.29000,9.00", "cz"],
] as const) {
  test(`over ${where}, a backend without its network is asked about the neighbour's`, async ({ page }) => {
    const named = await olderBackend(page);
    await noGeocoder(page);
    await openRadar(page, `/?layer=radar&latLonZ=${view}&point=${view.split(",").slice(0, 2).join()}`);
    await expect.poll(() => named.at(-1)).toBe(neighbour);
    expect(named.filter((network) => network && RECENT.includes(network))).toEqual([]);
    await expect(page.getByText("No radar here yet")).toHaveCount(0);
  });
}

test("where only a network the backend lacks would draw, the player says there is no radar", async ({ page }) => {
  await olderBackend(page);
  await openRadar(page, "/?layer=radar&latLonZ=37.39000,-5.98000,10.00");
  await expect(page.getByText("No radar here yet")).toBeVisible();
});

for (const [where, view, network] of [
  ["Barcelona", "41.39000,2.17000,9.00", "es"], ["Szeged", "46.25000,20.15000,9.00", "hu"], ["Budapest", "47.50000,19.04000,9.00", "sk"],
] as const) {
  test(`over ${where}, a backend with every network is asked about the one drawn there`, async ({ page }) => {
    await noGeocoder(page);
    const named: (string | null)[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/v3/radar/timeseries") named.push(url.searchParams.get("network"));
    });
    await openRadar(page, `/?layer=radar&latLonZ=${view}&point=${view.split(",").slice(0, 2).join()}`);
    await expect.poll(() => named.at(-1)).toBe(network);
  });
}
