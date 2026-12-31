import { chromium, expect } from "@playwright/test";
const b = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
try {
  const p = await b.newPage({ viewport: { width: 1300, height: 800 } });
  const errors = [];
  p.on("pageerror", (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  p.setDefaultTimeout(1700);
  const role = (role, name) => p.getByRole(role, { name, exact: true }),
    click = (name) => role("button", name).click(),
    open = () => p.locator(".selector").click(),
    tab = async (name) => {
      await open();
      await click("Open " + name);
    },
    snap = (name) =>
      p.screenshot({ path: "../../.local/ui-review/review-" + name + ".png" });
  await p.goto("http://127.0.0.1:5190");
  await expect(p.locator(".shortcuts")).toHaveCount(0);
  await open();
  const info = role("button", "Description for Covers");
  await info.hover();
  await expect(p.getByRole("tooltip")).toBeVisible();
  await snap("info");
  await p.mouse.move(5, 5);
  await expect(p.getByRole("tooltip")).toHaveCount(0);
  await click("Pin Unread");
  await click("Pin Covers");
  await snap("selector");
  await p.getByLabel("Find a view").fill("cover");
  await expect(p.locator(".choice")).toHaveCount(1);
  await click("Open Covers");
  await open();
  await click("Edit description");
  await p.locator("textarea").fill("Cover art for the reading list.");
  await click("Save description");
  await p.reload();
  await p.keyboard.press("Tab");
  await info.focus();
  await expect(p.getByRole("tooltip")).toHaveText(
    "Cover art for the reading list.",
  );
  await p.keyboard.press("Escape");
  await expect(p.getByRole("tooltip")).toHaveCount(0);

  await open();
  await click("Rename");
  await p.getByLabel("View name").fill("Jackets");
  await click("Rename");
  await click("Save changes");
  await p.reload();
  await expect(p.locator(".shortcut")).toHaveCount(2);
  await click("Jackets");
  await expect(p.locator(".gallery")).toBeVisible();
  await open();
  await click("Rename");
  await p.getByLabel("View name").fill("Covers");
  await click("Rename");
  await click("Save changes");
  await snap("pinned");
  await open();
  await click("New view");
  await snap("menu");
  await click("Calendar");
  await p.getByLabel("View name").fill("Due dates");
  await click("Create view");
  await expect(p.locator(".calendar")).toBeVisible();
  await click("Filter");
  await click("Add filter");
  await click("Done");
  await p.reload();
  await expect(p.locator(".calendar button")).toHaveCount(4);
  await tab("Covers");
  await snap("covers");
  await click("Customize");
  await p.getByLabel("Cover size").selectOption("Large");
  await click("Done");
  await click("Discard");
  await tab("Reading status");
  await click("Filter");
  await click("Add filter");
  await click("Done");
  await click("Save changes");
  await click("Owner preview");
  await p.getByText("Read-only table access").click();
  await expect(p.locator(".shortcuts")).toHaveCount(0);
  await open();
  await expect(role("button", "Open Due dates")).toHaveCount(0);
  await click("Pin Covers");
  await click("Close");
  await expect(p.locator(".board .card")).toHaveCount(4);
  await click("Make personal copy");
  await click("Create view");
  await p.setViewportSize({ width: 390, height: 844 });
  await open();
  await snap("phone");
  await click("Change view type");
  await p.getByLabel("Type", { exact: true }).selectOption("Timeline");
  await click("Apply");
  await expect(p.locator(".timeline")).toBeVisible();
  await open();
  await click("Delete view");
  await click("Delete view");
  await snap("mobile");
  await click("Filter");
  await click("Add filter");
  await click("Done");
  await click("Save as view");
  await p.getByLabel("View name").fill("Finished books");
  await click("Create view");
  await expect(p.locator("tbody tr")).toHaveCount(4);
  await open();
  await click("Rename");
  await p.getByLabel("View name").fill("Finished this month");
  await click("Rename");
  await p.reload();
  await expect(p.locator(".selector")).toHaveText("Finished this month");
  await p.setViewportSize({ width: 320, height: 740 });
  await snap("small");
  await open();
  await snap("directory");
  await click("Open All records");
  await click("Reader preview");
  await p.getByText("Manage shared views").click();
  await open();
  await expect(role("button", "Open Finished this month")).toHaveCount(0);
  await click("Close");
  await p.setViewportSize({ width: 1280, height: 820 });
  await tab("Unread");
  await click("Filter · 1");
  await snap("rules");
  await click("Done");
  await open();
  await click("Move right");
  await click("Close");
  await expect(
    p.locator(".shortcut").nth(1).locator("button").first(),
  ).toHaveText("Unread");
  await tab("Covers");
  await click("Customize");
  await p.getByLabel("Cover size").selectOption("Large");
  await click("Done");
  await tab("Unread");
  await click("Cancel");
  await click("Discard");
  await expect(p.locator(".gallery")).toBeVisible();
  await open();
  await click("Unpin Covers");
  await click("Unpin Unread");
  await click("Close");
  await expect(p.locator(".shortcuts")).toHaveCount(0);
  await snap("no-pins");
  await open();
  await click("Duplicate");
  await click("Create view");
  await click("Share");
  await click("Share view");
  await click("Share");
  await click("Make personal");
  await open();
  await snap("flat");
  await click("Delete view");
  await click("Delete view");
  await expect(p.locator(".selector")).toHaveText("All records");
  const phone = await b.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await phone.goto("http://127.0.0.1:5190");
  await phone.locator(".selector").tap();
  await phone.getByRole("button", { name: "Description for Unread" }).tap();
  await expect(phone.getByRole("tooltip")).toBeVisible();
  await phone.getByRole("button", { name: "Open Unread" }).tap();
  await phone.locator(".selector").tap();
  await phone.getByRole("button", { name: "Edit description" }).tap();
  await phone.locator("textarea").fill("");
  await phone.getByRole("button", { name: "Save description" }).tap();
  await phone.reload();
  await expect(phone.locator(".info")).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log("View checks passed");
} finally {
  await b.close();
}
