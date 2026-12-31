import { chromium, expect } from "@playwright/test";
const b = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  p.setDefaultTimeout(2300);
  const by = (role, name) => p.getByRole(role, { name, exact: true }),
    btn = (n) => by("button", n),
    click = (n) => btn(n).first().click(),
    tab = (n) => by("tab", n).click();
  const snap = async (name) => {
    await p.screenshot({ path: "../../.local/ui-review/" + name + ".png" });
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  };
  await p.goto("http://127.0.0.1:5189/");
  await snap("folders");
  await tab("By category");
  await expect(p.locator(".grouphead").first()).toHaveText("Architecture");
  await tab("Recent releases");
  await expect(p.locator("tbody tr")).toHaveCount(4);
  await click("New view");
  await p.getByLabel("Name", { exact: true }).fill("Newest");
  await p.locator("dialog .primary").click();
  await expect(by("tab", "Newest")).toHaveAttribute("aria-selected", "true");
  await click("Fields");
  await p.getByLabel("Year", { exact: true }).uncheck();
  await click("Done");
  await tab("All records");
  await expect(p.locator("thead")).toContainText("Year");
  await click("Book volumes");
  await tab("First volumes");
  await expect(p.locator("tbody tr")).toHaveCount(12);
  await p.keyboard.press("Meta+k");
  await p.getByRole("searchbox", { name: "Search workspace" }).fill("Newest");
  await p.keyboard.press("Enter");
  await expect(by("tab", "Newest")).toHaveAttribute("aria-selected", "true");
  await expect(p.locator("thead")).not.toContainText("Year");
  await click("New dataset");
  await p.getByLabel("Name", { exact: true }).fill("Archive");
  await p.locator("dialog .primary").click();
  await click("Book series options");
  await click("Move to dataset");
  await p.locator("dialog").getByText("Archive").click();
  await expect(p.locator(".bar")).toContainText("Archive");
  await p.goto("http://127.0.0.1:5189/");
  await p.reload();
  await p.setViewportSize({ width: 390, height: 844 });
  await snap("folders-mobile");
  await p.getByLabel("All views").selectOption("3");
  await expect(by("tab", "Most pages")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await click("Open navigation");
  await snap("folders-menu");
  await p.locator("dialog").getByText("Reading list", { exact: true }).click();
  await tab("In progress");
  await expect(p.locator("tbody tr")).toHaveCount(2);
  expect(errors).toEqual([]);
  console.log("Passed");
} finally {
  await b.close();
}
