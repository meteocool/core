import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The blinking dot of the "Latest" pill. It blinks for as long as the map is
 * open, so what its fade costs is paid all day: a fade of its colour is
 * painted anew for every frame, one of its opacity is not.
 */

/** What the dot fades, and how strong it is at both ends, over a few blinks. */
const blinks = (page: Page) => page.evaluate(async () => {
  const dot = document.querySelector(".live-wrapper .circle-container")!;
  const fades = new Set<string>();
  dot.addEventListener("transitionrun", (event) => fades.add((event as TransitionEvent).propertyName));
  const ends = new Set<string>();
  for (let blink = 0; blink < 3; blink += 1) {
    await new Promise<void>((resolve) => {
      const toggled = new MutationObserver(() => { toggled.disconnect(); resolve(); });
      toggled.observe(dot, { attributeFilter: ["class"] });
    });
    // Not a set time: a busy machine is still fading after it.
    await Promise.allSettled(dot.getAnimations().map((fade) => fade.finished));
    ends.add(getComputedStyle(dot).opacity);
  }
  return { fades: [...fades], ends: [...ends].sort() };
});

test("the live dot fades by its opacity alone, between full and dimmed", async ({ page }) => {
  await openRadar(page);
  expect(await blinks(page)).toEqual({ fades: ["opacity"], ends: ["0.45", "1"] });
});

test("the live dot holds still with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openRadar(page);
  expect(await blinks(page)).toEqual({ fades: [], ends: ["1"] });
});
