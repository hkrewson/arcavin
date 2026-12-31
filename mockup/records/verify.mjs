import { chromium, expect } from "@playwright/test";
const b = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
p.on("pageerror", (e) => {
  console.log(e.message);
  errors.push(e);
});
p.on("dialog", (d) => d.accept());
p.setDefaultTimeout(1900);
const button = (name) => p.getByRole("button", { name, exact: true }),
  click = (name) => button(name).click(),
  snap = (name) =>
    p.screenshot({ path: ".local/ui-review/rec-" + name + ".png" }),
  key = (k) => p.keyboard.press(k);
try {
  await p.goto("http://127.0.0.1:5192");
  await snap("home");
  await click("Quick add");
  await p.keyboard.type("Cancelled");
  await click("Cancel");
  await expect(p.locator(".rail")).toHaveCount(8);
  await click("New Author");
  await p.keyboard.type("Missing title");
  await p.locator("h1").click();
  await expect(p.getByRole("alert")).toHaveText("Enter a series name.");
  await click("Cancel");
  await click("Series name · A field guide to rivers");
  await p.locator("td input[data-key=title]").fill("Revised title");
  await p.locator("h1").click();
  await expect(button("Series name · Revised title")).toBeVisible();
  await click("New Series name");
  await key("Escape");
  await expect(p.locator(".rail")).toHaveCount(8);
  await click("Quick add");
  await p.keyboard.type("Field study");
  await key("Tab");
  await p.keyboard.type("Ada");
  await key("Enter");
  await expect(p.locator(".rail")).toHaveCount(9);
  await key("Escape");
  await click("Expand Field study");
  await snap("drawer");
  await click("Expand form");
  await click("Comments");
  await p.getByPlaceholder("Add a comment").fill("For next month.");
  await click("Add to draft");
  await snap("expanded");
  await click("Save");
  await click("Group");
  await click("Add row to Reading");
  await p.keyboard.type("New story");
  await snap("groups");
  await click("Expand draft");
  await expect(p.locator("dialog select").first()).toHaveValue("Reading");
  await click("Create record");
  await expect(p.locator(".rail")).toHaveCount(10);
  await click("Actions for New story");
  await click("Duplicate record");
  await click("Edit");
  await p.locator("dialog select").selectOption("Finished");
  await click("Apply changes");
  await click("Group");
  await p.locator(".rail input").first().check();
  await p.locator(".rail input").nth(1).check();
  await snap("bulk");
  await click("Delete");
  await click("Delete permanently");
  await expect(p.locator(".rail")).toHaveCount(9);
  await click("Add record");
  await click("Add multiple records");
  await p.getByLabel("Records", { exact: true }).fill("Test A\nTest B");
  await click("Add records");
  await expect(p.locator(".rail")).toHaveCount(11);
  await click("Add record");
  await click("Import CSV");
  await p
    .getByLabel("Records", { exact: true })
    .fill("Series name,Author\nSample,Charlie");
  await click("Add records");
  await expect(p.locator(".rail")).toHaveCount(12);
  await p.reload();
  await expect(p.locator(".rail")).toHaveCount(12);
  await click("Book series");
  await expect(button("Quick add")).toHaveCount(0);
  await p.locator(".rail button").first().click();
  await expect(p.getByLabel("Series name", { exact: true })).toBeDisabled();
  await expect(p.locator("dialog select").first()).toBeEnabled();
  await key("Escape");
  await click("Reading list");
  await p.setViewportSize({ width: 390, height: 844 });
  await snap("phone");
  await click("Quick add");
  await snap("mobileform");
  await p.locator("dialog input").first().fill("Phone entry");
  await click("Create record");
  await expect(p.locator(".rail")).toHaveCount(13);
  await p.goto(
    new URL("dist/preview.html", "file://" + process.cwd() + "/mockup/records/")
      .href,
  );
  await click("Quick add");
  await expect(p.getByRole("dialog")).toBeVisible();
  expect(errors).toHaveLength(0);
  console.log("Record workflows passed");
} finally {
  await b.close();
}
