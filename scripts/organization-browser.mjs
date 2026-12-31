import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
export async function organizationBrowser(page, formula) {
  const dir = "docs/evidence/p2-06";
  mkdirSync(dir, { recursive: true });
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const group = (name) =>
    page.locator(".catalog-group").filter({
      has: page.getByRole("heading", { name: new RegExp("^" + name) }),
    });
  const submit = async (label, value, action) => {
    await dialog.getByLabel(label).fill(value);
    await button(action, dialog).click();
    await expect(dialog).toHaveCount(0);
  };
  await button("Add dataset").click();
  await submit("Dataset name", "Projects", "Create");
  await button("Projects options").click();
  await button("Rename dataset", page.locator(".tn-actions")).click();
  await submit("Dataset name", "Planning", "Save");
  await expect(button("Planning, dataset")).toBeVisible();
  await expect(button("Views · Upcoming projects")).toBeVisible();
  await button("Overview").click();
  if (formula) {
    const project = page
      .locator(".catalog-row")
      .filter({ hasText: "Studio projects" });
    await button("Move", project).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Budget with reserve",
    );
    await button("Cancel", dialog).click();
  }
  await button("New table", group("Planning")).click();
  await submit("Table name", "Schedule", "Create");
  await expect(
    page.getByRole("heading", { name: "Schedule", exact: true }),
  ).toBeVisible();
  await button("Overview").click();
  const navigation = "docs/evidence/p2.5-03";
  mkdirSync(navigation, { recursive: true });
  await button("Schedule", group("Planning")).click();
  const path = page.getByRole("navigation", { name: "Table path" });
  await button("Planning", path).click();
  await expect(page.locator(".catalog-group")).toHaveCount(1);
  await page.getByLabel("Show dataset").selectOption("");
  await button("Rename", group("Planning")).click();
  await submit("Table name", "Team schedule", "Save");
  await button("Favorite Team schedule").click();
  await expect(button("Favorite Team schedule")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Studio projects", group("Default dataset")).click();
  await expect(page.getByText("Live updates connected")).toBeVisible();
  await page.screenshot({ path: navigation + "/desktop.png" });
  await button("Overview").click();
  await page.getByLabel("Show tables").selectOption("favorites");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await button("Move", group("Planning")).click();
  await dialog
    .getByLabel("Destination dataset")
    .selectOption({ label: "Default dataset" });
  await button("Move table", dialog).click();
  await expect(button("Team schedule", group("Default dataset"))).toBeVisible();
  await page.getByRole("searchbox").fill("schedule");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await page.getByRole("searchbox").clear();
  await expect(button("Favorite Team schedule")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(scan.violations).toEqual([]);
    await page.screenshot({ path: dir + "/" + width + ".png", fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Team schedule").click();
  await expect(
    page.getByRole("heading", { name: "Team schedule", exact: true }),
  ).toBeVisible();
  await button("Open Studio projects").click();
  await expect(
    page.getByRole("heading", { name: "Studio projects", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Live updates connected")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: navigation + "/phone.png" });
  await button("Open navigation").click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeVisible();
  await page.screenshot({ path: navigation + "/drawer.png" });
  const audit = await new AxeBuilder({ page })
    .include(".nav-drawer")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  await drawer.locator(".nav-find").click();
  await button("Favorites only").click();
  await expect(button("Open Studio projects")).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "Go to" })
    .getByRole("button", { name: /Team schedule/ })
    .click();
  await expect(drawer).not.toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Team schedule", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Add table to Planning").click();
  await button("Import CSV", page.locator(".tn-actions")).click();
  await expect(
    dialog.locator("select").first().locator("option:checked"),
  ).toHaveText("Planning");
  await dialog.getByLabel("New table name").fill("Review list");
  await dialog.getByLabel("Paste CSV").fill("Title,Pages\nDaybreak,21");
  await expect(dialog.getByLabel("Pages type")).toHaveValue("decimal");
  await button("Import table", dialog).click();
  await button("Review list").click();
  await page
    .getByLabel("Rename Review list", { exact: true })
    .fill("Review queue");
  await button("Save", page.locator(".title-edit")).click();
  await expect(button("Review queue")).toBeVisible();
  await button("Edit table description").click();
  await dialog.locator("textarea").fill("For review");
  await button("Save", dialog).click();
  await expect(button("Edit table description")).toHaveAttribute(
    "title",
    "For review",
  );
  await button("Table options").click();
  await button("Duplicate table", page.locator(".header-menu")).click();
  await dialog.getByLabel(/Records .up to/).check();
  await button("Duplicate table", dialog).click();
  await expect(button("Review queue copy")).toBeVisible();
  await expect(page.getByText(/1 records? on this page/)).toBeVisible();
  await button("Planning options").click();
  await button("Archive dataset", page.locator(".tn-actions")).click();
  await button("Archive dataset", dialog).click();
  await expect(button("Planning, dataset")).toHaveCount(0);
  await button("Settings").click();
  await button("Archive").click();
  await button(
    "Restore",
    dialog.locator(".archive-row").filter({ hasText: "Planning" }),
  ).click();
  await expect(button("Open Review queue copy")).toBeVisible();
  await button("Open Review queue copy").dragTo(
    button("Default dataset, dataset"),
  );
  await expect(
    dialog.getByLabel("Destination dataset").locator("option:checked"),
  ).toHaveText("Default dataset");
  await button("Cancel", dialog).click();
  await button("Review queue copy options").click();
  await button("Archive table", page.locator(".tn-actions")).click();
  await button("Archive table", dialog).click();
  await expect(button("Open Review queue copy")).toHaveCount(0);
  await button("Settings").click();
  await button("Archive").click();
  await button(
    "Delete…",
    dialog.locator(".archive-row").filter({ hasText: "Review queue copy" }),
  ).click();
  await expect(button("Delete permanently", dialog)).toBeDisabled();
  await dialog
    .getByLabel("Type Review queue copy to confirm")
    .fill("Review queue copy");
  await button("Delete permanently", dialog).click();
  await expect(dialog).toHaveCount(0);
  await button("Open Team schedule, favorite").click();
  console.log(
    "Workspace catalog, search, favorites, dataset and table workflows passed.",
  );
}
