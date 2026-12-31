import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
export async function checkGrid(page) {
  const evidence = "docs/evidence/p2-01";
  mkdirSync(evidence, { recursive: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const header = (name) =>
    page.locator(".column-name").filter({ hasText: name });
  const dialog = page.getByRole("dialog");
  const titles = page.locator(".column-name span:nth-child(2)");
  const add = async (anchor, side, name) => {
    await header(anchor).click();
    await button("Insert " + side).click();
    await dialog.getByLabel("Field name").fill(name);
    await button("Add field").click();
    await expect(header(name)).toBeVisible();
  };
  const dir = "docs/evidence/p2.5-04";
  mkdirSync(dir, { recursive: true });
  const density = page.getByLabel("Grid density");
  const first = page.locator(".studio-grid tbody td").first();
  await expect(first).toBeVisible();
  const height = () =>
    first.evaluate((el) => el.getBoundingClientRect().height);
  const compact = await height();
  await button("Table settings").click();
  await density.selectOption("comfortable");
  expect(await height()).toBeGreaterThan(compact + 12);
  await button("Revert").click();
  expect(await height()).toBe(compact);
  await first.press("Shift+Space");
  await expect(button("Clear selection")).toBeVisible();
  await first.press("Shift+Space");
  await expect(button("Clear selection")).toHaveCount(0);
  await first.press("PageDown");
  await expect(
    page.locator(".studio-grid tbody tr").last().locator("td").first(),
  ).toBeFocused();
  await page.keyboard.press("PageUp");
  await expect(first).toBeFocused();
  await first.press("End");
  await expect(
    page.locator(".studio-grid tbody tr").first().locator("td").nth(4),
  ).toBeFocused();
  await page.keyboard.press("Control+End");
  await expect(
    page.locator(".studio-grid tbody tr").last().locator("td").nth(4),
  ).toBeFocused();
  await page.keyboard.press("Control+Home");
  await expect(first).toBeFocused();
  await first.press("Alt+ArrowDown");
  await expect(button("Edit field")).toBeFocused();
  await page.keyboard.press("End");
  await expect(button("Delete field")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(button("Reset column width")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(button("Fit to visible values")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(first).toBeFocused();
  await header("Project").press("ArrowDown");
  await button("Reset column width").click();
  await button("Shortcuts").click();
  await expect(dialog).toContainText("Page Up");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: dir + "/grid.png" });
  await first.press("F2");
  await first.locator("input").press("Enter");
  await expect(
    page.locator(".studio-grid tbody tr").nth(1).locator("td").first(),
  ).toBeFocused();
  await page.keyboard.press("F2");
  await page.keyboard.press("Shift+Enter");
  await expect(first).toBeFocused();
  await first.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(first).toBeFocused();
  await add("Project", "left", "Sequence");
  await add("Sequence", "right", "Notes");
  await expect(titles).toHaveText([
    "Sequence",
    "Notes",
    "Project",
    "Monthly budget",
    "Active",
    "Stage",
    "External ID",
  ]);
  const row = page.getByRole("row").filter({ hasText: "Community atlas" });
  const cell = row.locator("td").first();
  await cell.dblclick();
  await cell.locator("input").fill("42");
  await cell.locator("input").press("Tab");
  await expect(cell).toHaveText("42");
  await expect(row.locator("td").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell).toBeFocused();
  await cell.press("Enter");
  await cell.locator("input").fill("999");
  await cell.locator("input").press("Escape");
  await expect(cell).toHaveText("42");
  await header("Sequence").click();
  await button("Edit field").click();
  await dialog.getByLabel("Field name").fill("Number");
  await button("Field type").click();
  await dialog.locator('.fd-picker [data-kind="decimal"]').click();
  await button("Check conversion").click();
  await expect(dialog.getByRole("status")).toContainText("passed");
  await button("Save field").click();
  await expect(header("Number")).toContainText("Decimal");
  await expect(cell).toHaveText("42");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await cell.focus();
  await page.evaluate(() => navigator.clipboard.writeText("17.25\tReview"));
  await page.keyboard.press("ControlOrMeta+v");
  await button("Apply changes").click();
  await expect(cell).toHaveText("17.25");
  await expect(row.locator("td").nth(1)).toHaveText("Review");
  await header("Notes").click();
  await button("Edit field").click();
  await dialog.getByText("Shared field order").click();
  await dialog.getByLabel("Table position").selectOption("2");
  await button("Save field").click();
  await expect(titles.nth(2)).toHaveText("Notes");
  await expect(button("Reload table")).toBeEnabled();
  const resize = page.getByRole("separator", { name: "Resize column 1" });
  await resize.press("ArrowRight");
  await expect(resize).toHaveAttribute("aria-valuenow", "200");
  await header("Project").click();
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: evidence + "/field-menu.png", fullPage: true });
  await page.screenshot({ path: dir + "/menu.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: dir + "/phone.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(scan.violations).toEqual([]);
  await page.keyboard.press("Escape");
  await button("Reload table").click();
  await expect(titles.nth(2)).toHaveText("Notes");
  await expect(cell).toHaveText("17.25");
  await expect(resize).toHaveAttribute("aria-valuenow", "200");
  const fields = () => page.locator(".field-host button").first().click();
  const capture = async (name) =>
    page.screenshot({ path: evidence + "/" + name + ".png" });
  await fields();
  await capture("fields");
  await dialog
    .getByRole("button", { name: "Manage fields", exact: true })
    .click();
  await capture("manager");
  await dialog.getByRole("button", { name: "New field", exact: true }).click();
  await dialog.getByLabel("Field name").fill("Urgency");
  await dialog.getByPlaceholder("Find a field type").fill("single");
  await button("Single select").click();
  await button("Add description").click();
  await dialog.getByLabel("Description", { exact: true }).fill("Review order");
  await dialog.getByLabel("Option 1", { exact: true }).fill("High");
  await button("Add option").click();
  await dialog.getByLabel("Option 2", { exact: true }).fill("Normal");
  await dialog.getByLabel("Default value").selectOption("Normal");
  await capture("field-create");
  await button("Add field").click();
  await expect(header("Urgency")).toBeVisible();
  await button("Edit description for Urgency").click();
  await expect(dialog.locator("textarea")).toHaveValue("Review order");
  await dialog.locator("textarea").fill("Review priority");
  await button("Save description").click();
  await expect(dialog).toHaveCount(0);
  await fields();
  await dialog.getByPlaceholder("Find a field").fill("Urgency");
  await button("Pin Urgency").click();
  await expect(button("Unpin Urgency")).toBeEnabled();
  await button("Unpin Urgency").click();
  await expect(button("Pin Urgency")).toBeEnabled();
  await dialog.getByRole("checkbox").uncheck();
  await expect(dialog.getByRole("checkbox")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(header("Urgency")).toHaveCount(0);
  await button("Reload table").click();
  await fields();
  await dialog.getByPlaceholder("Find a field").fill("Urgency");
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("checkbox").check();
  await expect(dialog.getByRole("checkbox")).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture("fields-mobile");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await header("Urgency").click();
  await button("Duplicate field").click();
  await button("Add field").click();
  await expect(header("Urgency copy")).toBeVisible();
  for (const name of ["Urgency copy", "Urgency"]) {
    await header(name).click();
    await button("Delete field").click();
    await button("Delete field").click();
    await expect(header(name)).toHaveCount(0);
  }
  console.log(
    "Field directory, editor, description, pinning, visibility, duplicate and removal passed.",
  );
  console.log(
    "Header insertion, editing, conversion, resizing, order, keyboard and clipboard checks passed.",
  );
}
