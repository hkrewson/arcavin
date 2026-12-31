import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
const b = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const c = await b.newContext(),
  p = await c.newPage();
p.setDefaultTimeout(2200);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
mkdirSync(".local/ui-review", { recursive: true });
await p.goto(new URL("./dist/preview.html", import.meta.url).href);
const click = (name) =>
  p.getByRole("button", { name, exact: true }).first().click();
const shot = (name) =>
  p.screenshot({
    animations: "disabled",
    path: ".local/ui-review/" + name + ".png",
  });
for (const width of [1440, 390, 320]) {
  await p.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
  await p.waitForSelector("td");
  await shot("new" + width);
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  assert.deepEqual(
    (await new AxeBuilder({ page: p }).analyze()).violations.map((v) => v.id),
    [],
  );
  if (width < 800) {
    await click("Open navigation");
    await shot("nav" + width);
    await p.keyboard.press("Escape");
  }
}
await click("Synced 10:15 AM");
await p.waitForSelector("details");
await click("Switch to dark");
await shot("syncdark");
await p.keyboard.press("Control+k");
assert(
  await p
    .getByRole("searchbox")
    .evaluate((el) => el === document.activeElement),
);
await p.keyboard.type("volumes");
await p.keyboard.press("Enter");
await p.waitForSelector("td");
await p.setViewportSize({ width: 1280, height: 800 });
await click("Collapse navigation");
await shot("dark");
await click("Open navigation");
await click("Favorite table");
await p.getByRole("searchbox").fill("atlas");
assert.equal(await p.locator("tbody tr").count(), 4);
await click("Atlas of small cities");
await click("Close");
await click("Fields");
await click("Relationships");
await click("Book catalog");
await p.getByRole("heading", { name: "Book catalog" }).waitFor();
const userMenu = () => p.getByRole("button", { name: /user menu$/i });
await userMenu().click();
await shot("user-menu");
await p.keyboard.press("Escape");
assert(await userMenu().evaluate((el) => document.activeElement === el));
await userMenu().click();
await click("Personal preferences");
await p.getByLabel("Dark appearance").uncheck();
await p.getByLabel("Compact rows").uncheck();
await click("Settings");

const check = async (name) => {
  await shot(name);
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  assert.deepEqual(
    (await new AxeBuilder({ page: p }).analyze()).violations.map((v) => v.id),
    [],
  );
};
await click("People");
await p.getByLabel("Role for Sam Reed").selectOption("Editor");
await p.getByText("Sam can view and edit records in shared tables.").waitFor();
await check("people");
await click("System");
await p.getByText("Browser memory").waitFor();
await userMenu().click();
await click("Profile");
await click("Edit name");
await p.getByLabel("Display name").fill("Alex Reed");
await click("Save name");
await p.getByRole("heading", { name: "Alex Reed" }).waitFor();
await p.getByLabel("Book series", { exact: true }).check();
await check("profile");
await click("Automations");
await click("Run now · Books in progress");
await p.getByText("2 matches").waitFor();
await check("rules");
await click("New rule");
await p.getByLabel("Rule name").fill("Completed books");
await p.getByLabel("Reading list progress").selectOption("Finished");
await click("Save rule");
await click("Run now · Completed books");
await p.getByText("1 match", { exact: true }).waitFor();
await click("Edit Completed books");
await p.getByLabel("Reading list progress").selectOption("Planned");
await click("Save rule");
await p.setViewportSize({ width: 320, height: 720 });
await check("rules-mobile");
for (const [term, heading] of [
  ["permissions", "People and permissions"],
  ["server", "Workspace connection"],
  ["account", "Alex Reed"],
]) {
  await p.keyboard.press("Control+k");
  await p.getByRole("searchbox").fill(term);
  await p.keyboard.press("Enter");
  await p.getByRole("heading", { name: heading }).waitFor();
  await check(term + "-mobile");
}
await click("Open navigation");
await userMenu().click();
await check("user-menu-mobile");
await p.keyboard.press("Escape");
assert(await p.getByRole("dialog").isVisible());
await userMenu().click();
await click("Sign out");
await p.getByRole("heading", { name: "Signed out of the preview" }).waitFor();
await click("Open a fresh preview");
await p.getByRole("heading", { name: "Overview" }).waitFor();
await click("Open navigation");
assert.equal(
  await userMenu().getAttribute("aria-label"),
  "Local owner, user menu",
);
await b.close();
assert.deepEqual(errors, []);
console.log("Navigation checks passed");
