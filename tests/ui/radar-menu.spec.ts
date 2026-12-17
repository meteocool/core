import { expect, test } from "./test";
import { openRadar, productControl, productMenu } from "./app";

/** The radar product menu, opened from the scan pill (phone) or the legend's caption (desktop). */

test.beforeEach(async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  await expect(productMenu(page)).toBeVisible();
});

test("its close disc closes it", async ({ page }) => {
  await productMenu(page).getByRole("button", { name: "Close" }).click();
  await expect(productMenu(page)).toBeHidden();
  await expect(productControl(page)).toBeFocused();
});

test("Escape closes it and restores focus to the trigger", async ({ page }) => {
  await page.keyboard.press("Escape");
  await expect(productMenu(page)).toBeHidden();
  await expect(productControl(page)).toBeFocused();
});

test("a tap outside closes it", async ({ page }) => {
  await page.mouse.click(10, 10);
  await expect(productMenu(page)).toBeHidden();
});

test("its \"?\" opens How the radar works, which stays open", async ({ page }) => {
  await productMenu(page).getByRole("button", { name: "How the radar works" }).click();
  const explainer = page.getByRole("dialog", { name: "How the radar works" });
  await expect(explainer).toBeVisible();
  // It broke by closing again a moment later, with the tray its sheet hides.
  await page.waitForTimeout(1_000);
  await expect(explainer).toBeVisible();
});

test("choosing a product closes it and names the product", async ({ page }) => {
  // DMAX, not an EU composite: a product with no scans in the recording is
  // drawn as the default instead, and staging does not always have them.
  const option = productMenu(page).getByRole("radio", { name: /DMAX/ });
  await option.click();
  await expect(productMenu(page)).toBeHidden();
  await productControl(page).click();
  await expect(productMenu(page).getByRole("group", { name: "Column maximum" }).getByRole("radio", { checked: true })).toContainText("DMAX");
});

test("arrow keys inside the CAPPI height control step through heights without leaving it", async ({ page }) => {
  const national = productMenu(page).getByRole("radio", { name: /National composites/ });
  const euComposite = productMenu(page).getByRole("group", { name: "Lowest scan" }).getByRole("radio", { name: /EU composite/ });
  await expect(national).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(euComposite).toBeFocused();

  const heights = productMenu(page).getByRole("radiogroup", { name: "Height above sea level" });
  const threeKm = heights.getByRole("radio", { name: "3 km" });
  const fiveKm = heights.getByRole("radio", { name: "5 km" });
  const eightKm = heights.getByRole("radio", { name: "8 km" });
  await threeKm.focus();
  await expect(threeKm).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(fiveKm).toBeFocused();
  await expect(fiveKm).toBeChecked();

  await page.keyboard.press("ArrowDown");
  await expect(eightKm).toBeFocused();
  await expect(eightKm).toBeChecked();

  await page.keyboard.press("ArrowUp");
  await expect(fiveKm).toBeFocused();
  await expect(national).not.toBeFocused();
});

test("uses dialog and radiogroup semantics, keeps controls as buttons, and includes visible text in trigger name", async ({ page }) => {
  const dialog = productMenu(page);
  await expect(dialog).toHaveRole("dialog");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "How the radar works" })).toBeVisible();

  await expect(dialog.getByRole("radiogroup", { name: "Radar product" }).getByRole("radio")).toHaveCount(9);
  await expect(dialog.getByRole("group", { name: "Lowest scan" }).getByRole("radio")).toHaveCount(2);
  await expect(dialog.getByRole("radiogroup", { name: "Height above sea level" }).getByRole("radio")).toHaveCount(4);

  // Tab containment stays inside the modal dialog.
  const helpButton = dialog.getByRole("button", { name: "How the radar works" });
  await helpButton.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("radiogroup", { name: "Height above sea level" }).getByRole("radio", { checked: true })).toBeFocused();

  // WCAG 2.5.3 Label in Name: the trigger's accessible name includes its visible text.
  await dialog.getByRole("button", { name: "Close" }).click();
  const trigger = productControl(page);
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  const visibleTokens = (await trigger.innerText()).trim().split(/\s+/).filter(Boolean);
  const pattern = visibleTokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  await expect(trigger).toHaveAccessibleName(new RegExp(pattern, "i"));
});

test("the GitHub link in the appendix has a non-empty accessible name", async ({ page, isMobile }) => {
  test.skip(isMobile, "appendix badges are hidden on narrow screens");
  await productMenu(page).getByRole("button", { name: "Close" }).click();
  const github = page.getByRole("link", { name: "meteocool on GitHub" });
  await expect(github).toBeVisible();
  await expect(github).toHaveAccessibleName("meteocool on GitHub");
});

test.describe("on a phone", () => {
  test.skip(({ isMobile }) => !isMobile, "the blur is a phone's");

  test("the map behind it is blurred, the scan pill drawn sharp in front", async ({ page }) => {
    const blur = page.locator("body > .blur");
    await expect(blur).toBeVisible();
    // The control's twin, over the blur where the control is, and the
    // control itself hidden, or its blurred copy ghosts through the twin.
    const twin = page.locator("body > button.twin");
    await expect(twin).toBeVisible();
    const control = page.locator("button[aria-haspopup='dialog'].twinned");
    await expect(control).toHaveCSS("visibility", "hidden");
    const [a, b] = [await twin.boundingBox(), await control.boundingBox()];
    expect(a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1).toBe(true);
    // Topmost where it is drawn.
    const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.className ?? "",
      { x: a!.x + a!.width / 2, y: a!.y + a!.height / 2 });
    expect(top).toContain("twin");
  });

  test("tapping the scan pill again closes it", async ({ page }) => {
    await page.locator("body > button.twin").click();
    await expect(productMenu(page)).toBeHidden();
    await expect(page.locator("body > .blur")).toHaveCount(0);
  });
});
