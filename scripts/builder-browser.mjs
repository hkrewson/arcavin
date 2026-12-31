import { expect } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";

export async function builderBrowser(page) {
  const dir = "docs/evidence/p2.5-02d";
  mkdirSync(dir, { recursive: true });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  const press = (name) =>
    dialog.getByRole("button", { name, exact: true }).click();
  const file = page.locator('input[aria-label="Theme JSON"]');
  const upload = (data) =>
    file.setInputFiles({
      name: "theme.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await click("Create theme");
  await dialog.getByLabel("Theme name").fill("Blue hour");
  await dialog.getByLabel("Based on").selectOption("arcavin-indigo");
  const hex = dialog.getByLabel("Accent hex", { exact: true });
  await hex.fill("#ffffff");
  await expect(
    dialog.getByRole("button", { name: "Save theme" }),
  ).toBeDisabled();
  await press("Reset Accent");
  await hex.fill("#1857ac");
  await expect(dialog.locator(".tb-sample")).toHaveCSS("--accent", "#1857ac");
  await press("Layout");
  await dialog.getByLabel("Corner radius", { exact: true }).press("Home");
  await press("Colors");
  await page.screenshot({ path: dir + "/builder.png" });
  await press("Dark");
  await hex.fill("#8cceff");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: dir + "/phone.png" });
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
    true,
  );
  const audit = await new AxeBuilder({ page })
    .include(".theme-builder")
    .analyze();
  expect(
    audit.violations
      .filter((v) => ["critical", "serious"].includes(v.impact))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 980 });
  await press("Save theme");
  await expect(dialog).toHaveCount(0);
  const download = page.waitForEvent("download");
  await click("Export");
  const exported = JSON.parse(
    readFileSync(await (await download).path(), "utf8"),
  );
  expect(exported.light.accent).toBe("#1857ac");
  expect(exported.dark.accent).toBe("#8cceff");
  expect(exported.tokens.layout.radius).toBe(0);
  expect(exported.extends).toBeUndefined();
  await click("Save changes");
  await page.reload();
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  await expect(page.locator(".studio")).toHaveAttribute(
    "data-palette",
    exported.id,
  );
  await click("Edit theme");
  await dialog.getByLabel("Theme name").fill("Blue evening");
  await page.route(
    "**/api/v1/themes/" + exported.id,
    (r) => r.fulfill({ status: 409, json: {} }),
    { times: 1 },
  );
  await press("Update theme");
  await expect(dialog.getByRole("alert")).toContainText("changed elsewhere");
  await expect(dialog.getByLabel("Theme name")).toHaveValue("Blue evening");
  await press("Update theme");
  await expect(dialog).toHaveCount(0);
  await upload({ ...exported, css: "invalid" });
  await expect(page.locator(".appearance [role=alert]")).toContainText(
    "definition.css",
  );
  await upload(exported);
  await expect(dialog.getByLabel("Theme name")).toHaveValue("Blue hour");
  await press("Save theme");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".studio")).not.toHaveAttribute(
    "data-palette",
    exported.id,
  );
  await click("Revert");
  await click("Classic");
  await click("Save changes");
  await expect(page.getByText("Appearance saved.")).toBeVisible();
  await click("Settings");
  await click("Defaults");
  await click("Create shared theme");
  await dialog.getByLabel("Theme name").fill("Shared test");
  page.once("dialog", (d) => d.accept());
  await press("Publish theme");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".studio")).toHaveAttribute(
    "data-palette",
    /^shared-theme-|^shared-[a-f0-9]/,
  );
  await click("Revert");
  await page.getByRole("button", { name: /user menu$/ }).click();
  await click("Personal preferences");
  console.log("Theme editing, validation, export and import passed.");
}
