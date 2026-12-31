import { goToPage } from "./workspace-navigation.mjs";
import { expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";

export async function appearanceBrowser(page) {
  const dir = "docs/evidence/p2.5-02c";
  mkdirSync(dir, { recursive: true });
  const root = page.locator(".studio");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const writes = [];
  const observe = (req) => {
    if (req.method() === "PUT" && req.url().includes("appearance"))
      writes.push(req.url());
  };
  page.on("request", observe);
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await expect(root).toHaveAttribute("data-palette", "shared-forest");
  await click("Indigo");
  await click("Light");
  await click("Standard");
  await expect(root).toHaveAttribute("data-palette", "arcavin-indigo");
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(page.getByText("Review changes")).toBeVisible();
  await page.screenshot({ path: dir + "/preview.png" });
  await click("Compare saved");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await click("Show preview");
  await goToPage(page, "Tables");
  await expect(page.locator(".studio-grid")).toBeVisible();
  await expect(root).toHaveAttribute("data-density", "standard");
  await click("Revert");
  await expect(root).toHaveAttribute("data-palette", "shared-forest");
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await click("Classic");
  await click("System");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await click("Compact");
  await click("Save changes");
  await expect(page.getByText("Appearance saved.")).toBeVisible();
  expect(writes).toHaveLength(1);
  await page.reload();
  await expect(root).toHaveAttribute("data-palette", "arcavin-classic");
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await expect(
    page.getByRole("button", { name: "System", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveAttribute("data-density", "compact");
  await page.screenshot({ path: dir + "/appearance.png" });
  page.off("request", observe);
  await goToPage(page, "Tables");
  for (const density of ["comfortable", "compact"]) {
    await click("Table settings");
    await page.getByLabel("Grid density").selectOption(density);
    await click("Save changes");
    await expect(page.locator(".ap-bar")).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Grid density")).toHaveValue(density);
    await expect(root).toHaveAttribute("data-density", density);
  }
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await (await import("./builder-browser.mjs")).builderBrowser(page);
  page.on("request", observe);
  await click("Settings");
  await click("Defaults");
  await expect(page.getByLabel("Editing preferences for")).toHaveValue(
    "workspace",
  );
  await expect(page.locator(".ap-table")).toHaveAttribute(
    "data-palette",
    "shared-forest",
  );
  await click("Graphite");
  await click("Save changes");
  await click("Cancel");
  await click("Revert");
  expect(writes).toHaveLength(1);
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await click("Indigo");
  await click("Dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: dir + "/phone.png", fullPage: true });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const audit = await new AxeBuilder({ page }).include(".appearance").analyze();
  expect(
    audit.violations
      .filter((v) => ["critical", "serious"].includes(v.impact))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  await click("Reset to defaults");
  await click("Save changes");
  await expect(root).toHaveAttribute("data-palette", "shared-forest");
  await expect(page.getByText("Appearance saved.")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await click("High Contrast");
  await page.route(
    "**/api/v1/me/appearance",
    (r) => r.fulfill({ status: 409, json: {} }),
    { times: 1 },
  );
  await click("Save changes");
  await expect(page.getByRole("alert")).toContainText("changed elsewhere");
  await click("Discard and reload");
  await expect(root).toHaveAttribute("data-palette", "shared-forest");
  await click("Settings");
  await click("Defaults");
  await expect(page.getByLabel("Editing preferences for")).toHaveValue(
    "workspace",
  );
  await click("Graphite");
  await click("Save changes");
  await click("Save defaults");
  await expect(page.getByText(/Workspace defaults saved/)).toBeVisible();
  await page.reload();
  await expect(root).toHaveAttribute("data-palette", "arcavin-graphite");
  page.off("request", observe);
  console.log(
    "Appearance preview, comparison, navigation, revert, persistence, system mode and inheritance passed.",
  );
}
