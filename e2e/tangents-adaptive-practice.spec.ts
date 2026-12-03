import { expect, test } from "./fixtures/test";

test("Tangents Practice offers an optional quick check and clear adaptive/manual controls", async ({ page, seriousBrowserErrors }) => {
  await page.goto("/practice?path=tangents-and-normals");
  await expect(page.getByRole("heading", { name: "Practice", exact: true })).toBeVisible();
  await expect(page.getByTestId("tangents-diagnostic-offer")).toBeVisible();
  await expect(page.getByRole("button", { name: /Start quick check/ })).toBeVisible();
  await page.getByRole("button", { name: /Skip and start practising/ }).click();
  await expect(page.getByTestId("tangents-diagnostic-offer")).toHaveCount(0);

  const modes = page.getByRole("group", { name: "Tangents practice type" });
  await expect(modes.getByRole("button", { name: "Recommended" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Foundations", "Applications", "Exam Questions", "Mixed"]) {
    await expect(modes.getByRole("button", { name })).toBeVisible();
  }
  await modes.getByRole("button", { name: "Exam Questions" }).click();
  await expect(page.getByTestId("tangents-selection-explanation")).toContainText("Orthic-original exam-style Tangents questions");
  await expect(page.getByText("Practice in progress")).toBeVisible();
  expect(seriousBrowserErrors).toEqual([]);
});

test("Tangents adaptive Practice has no horizontal overflow on mobile", async ({ page, seriousBrowserErrors }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/practice?path=tangents-and-normals");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: "Recommended" })).toBeVisible();
  expect(seriousBrowserErrors).toEqual([]);
});
