import { chromium, expect } from "@playwright/test";
const b = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const p = await b.newPage({ viewport: { width: 1380, height: 880 } });
p.setDefaultTimeout(1800);
const errors = [];
p.on("pageerror", (e) => {
  console.log(e.message);
  errors.push(e.message);
});
const btn = (name) => p.getByRole("button", { name, exact: true }),
  click = (name) => btn(name).first().click(),
  fill = (name, value) => p.getByLabel(name, { exact: true }).fill(value),
  snap = (name) =>
    p.screenshot({ path: ".local/ui-review/table-" + name + ".png" });
try {
  await p.goto("http://127.0.0.1:5193");
  await p.locator("h1 button").click();
  await fill("Rename Reading list", "Reading queue");
  await p.keyboard.press("Enter");
  await click("Edit description for Reading queue");
  await p.locator("textarea").fill("Books to read");
  await click("Save");
  await click("Favorite table");
  await p
    .locator(".child")
    .filter({ hasText: "Authors" })
    .dragTo(btn("Personal projects"));
  await click("Move table");
  await expect(p.locator("h1")).toHaveText("Authors");
  await click("Add table in Library");
  await snap("home");
  await click("Blank table");
  await fill("Table name", "To read");
  await click("Create table");
  await click("Add record…");
  await fill("Name 1", "Field notes");
  await click("Add dataset");
  await fill("Dataset name", "New work");
  await p.keyboard.press("Enter");
  await click("Table options");
  await click("Move to dataset");
  await p
    .getByLabel("Dataset", { exact: true })
    .selectOption({ label: "New work" });
  await click("Move table");
  await click("Table options");
  await click("Duplicate table");
  await p.getByText("Include records").click();
  await click("Create table");
  await expect(p.getByLabel("Name 1")).toHaveValue("Field notes");
  await click("New work options");
  await click("Archive dataset");
  await p.getByText("Archive the tables with this dataset").click();
  await click("Archive");
  await click("Settings Archive");
  await click("Restore");
  await click("Add table in Library");
  await click("Import CSV");
  await fill("Table name", "Testing");
  await fill("Or paste CSV", "Name,Pages\nDemo,21");
  await snap("csv");
  await click("Create table");
  await expect(p.getByLabel("Pages 1")).toHaveValue("21");
  await click("Add table in Catalog");
  await click("Connect to a source");
  await p.getByLabel("Sample source").selectOption({ label: "Inventory" });
  await click("Create table");
  await click("Table options");
  await click("Sync settings");
  await click("Cancel");
  await click("Project costs options");
  await click("Move to dataset");
  await expect(btn("Move table")).toBeDisabled();
  await click("Cancel");
  await p.setViewportSize({ width: 390, height: 844 });
  await click("Open sidebar");
  await snap("mobile");
  await click("Add table in Library");
  await click("Blank table");
  await fill("Table name", "Phone");
  await click("Create table");
  await p.reload();
  await expect(p.getByRole("heading", { name: "Phone" })).toBeVisible();
  await p.goto(new URL("./dist/preview.html", import.meta.url).href);
  await expect(p.getByRole("heading", { name: "Reading list" })).toBeVisible();
  expect(errors).toEqual([]);
  console.log("Table prototype checks passed");
} finally {
  await b.close();
}
