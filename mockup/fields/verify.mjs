import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
try {
  const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  p.setDefaultTimeout(2000);
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e);
    console.log(e.message);
  });
  const role = (name) => p.getByRole("button", { name, exact: true }),
    click = (name) => role(name).click(),
    snap = (name) =>
      p.screenshot({ path: ".local/ui-review/fields-" + name + ".png" }),
    esc = () => p.keyboard.press("Escape"),
    fields = () => p.locator(".toolbar button").nth(1).click();
  await p.goto("http://127.0.0.1:5191");
  await snap("home");
  await fields();
  await snap("list");
  await click("Manage fields");
  await snap("manager");
  await p.locator(".manageRow").nth(2).locator(".columns").click();
  await snap("edit");
  await esc();
  await esc();
  await click("Reading status field menu");
  await snap("menu");
  await click("Delete field");
  await expect(role("Delete field")).toBeDisabled();
  await esc();
  await click("Series name field menu");
  await click("Rename field");
  await expect(p.locator(".typeChoice")).toBeDisabled();
  await esc();
  await click("Edit description for Series name");
  await p.locator("textarea").fill("Sample description");
  await click("Save description");
  await click("New field");
  await snap("new");
  await p.getByPlaceholder("Name your field").fill("Priority");
  await p.getByPlaceholder("Find a field type").fill("single");
  await p.locator(".types button").first().click();
  await p.getByLabel("Option 1", { exact: true }).fill("High");
  await click("Add option");
  await p.getByLabel("Option 2", { exact: true }).fill("Low");
  await p.getByLabel("Default value").selectOption("Low");
  await click("Create field");
  await click("Priority field menu");
  await click("Pin field");
  await fields();
  await click("Manage fields");
  await p.getByPlaceholder("Find a field").fill("Priority");
  await expect(p.locator(".manageRow")).toContainText("Low");
  await esc();
  await click("Priority field menu");
  await click("Hide field");
  await p.reload();
  await expect(role("Priority field menu")).toHaveCount(0);
  await fields();
  await p
    .locator(".row")
    .filter({ hasText: "Priority" })
    .locator("input")
    .check();
  await esc();
  await click("Priority field menu");
  await click("Delete field");
  await click("Delete field");
  await expect(role("Priority field menu")).toHaveCount(0);
  await click("Reading status field menu");
  await click("Edit field");
  await p.getByLabel("Option 2", { exact: true }).fill("In progress");
  await click("Save field");
  await expect(p.locator("tbody tr").first()).toContainText("In progress");
  await click("All records");
  await click("Reading list");
  await expect(p.locator("tbody tr")).toHaveCount(3);
  await click("Reading list");
  await click("All records");
  await fields();
  await role("Move Author").press("ArrowUp");
  await esc();
  await expect(p.locator("th").first()).toContainText("Author");
  await click("Author field menu");
  await click("Duplicate field");
  await p.getByText("Copy existing values").click();
  await click("Create field");
  await expect(p.locator("tbody tr").first().locator("td").nth(1)).toHaveText(
    "Mira Holt",
  );
  await click("Author copy field menu");
  await click("Edit field");
  await p.locator(".typeChoice").click();
  await role("Decimal").click();
  await expect(role("Save field")).toBeDisabled();
  await esc();
  await click("Author field menu");
  await click("Insert left");
  await p.getByPlaceholder("Name your field").fill("Comment");
  await p.locator(".types button").first().click();
  await click("Create field");
  await expect(p.locator("th").first()).toContainText("Comment");
  await click("Reset preview");
  await p.locator("dialog .primary").click();
  await p.setViewportSize({ width: 390, height: 844 });
  await fields();
  await snap("mobile");
  await click("Manage fields");
  await snap("mobilemanager");
  await p.locator(".manageRow .columns").first().click();
  await snap("mobileedit");
  await esc();
  await esc();
  await click("New field");
  await snap("mobilenew");
  await esc();
  await click("Series name field menu");
  await snap("mobilemenu");
  await esc();
  await p.goto(
    new URL("dist/preview.html", "file://" + process.cwd() + "/mockup/fields/")
      .href,
  );
  await fields();
  await expect(role("Manage fields")).toBeVisible();
  expect(errors).toHaveLength(0);
  console.log("Field workflows passed");
} finally {
  await browser.close();
}
