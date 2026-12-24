import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar, overlaps, settled, timeline } from "./app";
import en from "../../src/locale/en.json" with { type: "json" };

/** The geocoder's answers, by what was typed; anything else finds nothing. */
const HITS: Record<string, object[]> = {
  holzkirchen: [
    ["47.8772251", "11.7015710", "Landkreis Miesbach", "town"],
    ["48.5775485", "13.2352981", "Landkreis Passau", "village"],
    ["48.6600163", "11.0533941", "Landkreis Neuburg-Schrobenhausen", "village"],
    ["48.8770352", "10.6187164", "Landkreis Donau-Ries", "village"],
    ["49.7816986", "9.6796728", "Landkreis Würzburg", "village"],
  ].map(([lat, lon, county, addresstype]) => ({
    lat, lon, addresstype, name: "Holzkirchen", address: { county, state: "Bavaria", country: "Germany" },
  })),
};

async function geocoder(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route("**/geocoding/**", (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.endsWith("/search")) return route.fulfill({ json: { address: { village: "Dietramszell", country: "Germany" } } });
    const query = url.searchParams.get("q") ?? "";
    asked.push(query);
    return query === "Broken" ? route.fulfill({ status: 502, json: {} }) : route.fulfill({ json: HITS[query.toLowerCase()] ?? [] });
  });
  return asked;
}

const disc = (page: Page) => page.getByRole("button", { name: en.places.open });
const panel = (page: Page) => page.getByRole("dialog", { name: en.places.open });
const field = (page: Page) => page.getByRole("combobox", { name: en.places.field });
const point = (page: Page) => new URL(page.url()).searchParams.get("point");

/** Without a location, as a reader who has blocked it. */
const blocked = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(navigator, "permissions", { configurable: true, value: { query: async () => ({ state: "denied" }) } });
});

test("a town is found by keyboard, shown, and saved for the next visit", async ({ page }) => {
  const asked = await geocoder(page);
  await openRadar(page);
  await disc(page).click();
  await expect(field(page)).toBeFocused();
  await expect(panel(page)).toContainText(en.places.empty);

  await field(page).pressSequentially("Holzkirchen", { delay: 20 });
  await expect(page.getByRole("option")).toHaveCount(5);
  // One request for the word, not one a letter.
  expect(asked).toEqual(["Holzkirchen"]);
  await field(page).press("ArrowDown");
  await field(page).press("ArrowDown");
  await expect(page.getByRole("option", { selected: true })).toContainText("Landkreis Passau");
  await field(page).press("ArrowUp");
  await field(page).press("Enter");

  await expect(panel(page)).toBeHidden();
  await expect(disc(page)).toBeFocused();
  await expect.poll(() => point(page)).toBe("47.87723,11.70157");
  await expect.poll(() => page.evaluate(() => window.lm.maps[0].getView().getZoom())).toBeCloseTo(9, 2);

  await page.getByRole("button", { name: "Save Holzkirchen" }).click();
  await expect(page.getByText("Holzkirchen saved")).toBeVisible();
  // Nothing of the reader's list is in the address, which is what a link shares.
  expect(page.url()).not.toContain("Holzkirchen");

  await openRadar(page);
  await disc(page).click();
  await expect(page.getByRole("option", { name: "Holzkirchen" })).toBeVisible();
});

test("a saved place is renamed, gone to and removed", async ({ page }) => {
  await geocoder(page);
  await page.addInitScript(() => {
    if (localStorage.getItem("savedPlaces.v1") === null)
      localStorage.setItem("savedPlaces.v1", JSON.stringify([{ id: "a", name: "Holzkirchen", lat: 47.8772251, lon: 11.701571 }]));
  });
  await openRadar(page);
  await disc(page).click();
  await page.getByRole("button", { name: en.places.edit }).click();
  const name = page.getByRole("textbox", { name: "Name of Holzkirchen" });
  await name.fill("Home");
  await name.press("Enter");
  await page.getByRole("button", { name: en.places.done }).click();

  await openRadar(page);
  await disc(page).click();
  // Found as it is typed, without the geocoder; one tap goes there.
  await field(page).fill("ho");
  await page.getByRole("option", { name: "Home" }).click();
  await expect.poll(() => point(page)).toBe("47.87723,11.70157");
  expect(page.url()).not.toContain("Home");

  await disc(page).click();
  await page.getByRole("button", { name: en.places.edit }).click();
  await page.getByRole("button", { name: "Remove Home" }).click();
  await expect(field(page)).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("savedPlaces.v1"))).toBe("[]");
});

test("the inspected point is saved under its place name", async ({ page }) => {
  await geocoder(page);
  await openRadar(page, "/?layer=radar&latLonZ=47.90000,11.60000,9.00&point=47.85000,11.60000");
  await disc(page).click();
  await page.getByRole("button", { name: "Save Dietramszell" }).click();
  await expect(page.getByRole("option", { name: "Dietramszell" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Dietramszell" })).toBeHidden();
});

test("nothing found and a failed search say so, and Escape gives the focus back", async ({ page }) => {
  await geocoder(page);
  await openRadar(page);
  await disc(page).click();
  await field(page).fill("Hambu");
  await expect(page.locator(".places .hint")).toContainText("Nothing found for “Hambu”");
  await field(page).fill("Broken");
  await expect(page.locator(".places .hint")).toHaveText(en.places.failed);
  await field(page).press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(disc(page)).toBeFocused();
  expect(point(page)).toBeNull();
});

test("without a location the page points at the search, and the locate button opens it with the reason", async ({ page }) => {
  await geocoder(page);
  await blocked(page);
  await page.goto("/");
  await settled(timeline(page));
  const suggestion = page.getByRole("button", { name: en.places.suggest });
  await suggestion.click();
  await expect(field(page)).toBeFocused();
  await field(page).press("Escape");
  await expect(suggestion).toBeHidden();

  await page.getByRole("button", { name: "Locate me" }).click();
  await expect(panel(page)).toContainText(en.chrome.locate_error.permission_denied);
  await expect(field(page)).toBeFocused();
  await expect(page.locator("sl-alert")).toHaveCount(0);
});

test("on a narrow phone the disc stands clear of the top line, and the list fits over the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await geocoder(page);
  await openRadar(page);
  const own = (await disc(page).boundingBox())!;
  for (const other of [".settings-disc", ".lsToggle", ".live .pill", ".ol-zoom"]) {
    const box = await page.locator(other).first().boundingBox();
    expect(box, other).not.toBeNull();
    expect(overlaps(own, box!), other).toBe(false);
  }

  await disc(page).click();
  await field(page).fill("Holzkirchen");
  await expect(page.getByRole("option")).toHaveCount(5);
  // What a phone's keyboard leaves of that screen.
  await page.setViewportSize({ width: 375, height: 300 });
  await expect.poll(async () => {
    const box = (await panel(page).boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 300;
  }).toBe(true);
  await field(page).press("ArrowUp");
  await expect(page.getByRole("option", { selected: true })).toContainText("Landkreis Würzburg");
  await expect(page.getByRole("option", { selected: true })).toBeInViewport({ ratio: 0.99 });
});
