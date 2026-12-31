import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const browser = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const dir = fileURLToPath(
  new URL("../../docs/evidence/p2.5-02/", import.meta.url),
);
mkdirSync(dir, { recursive: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => {
    console.log(e);
    errors.push(e);
  });
  page.on("request", (r) => {
    if (!r.url().startsWith("file:")) errors.push(r.url());
  });
  page.setDefaultTimeout(2000);
  const shot = async (name) => page.screenshot({ path: dir + name + ".png" });
  for (const [width, height] of [
    [1440, 960],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL("dist/gallery.html", import.meta.url).href);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Dark").waitFor();
    const contrast = async () =>
      page.evaluate(() => {
        const style = getComputedStyle(document.querySelector(".ry"));
        function luminance(key) {
          const hex = style.getPropertyValue("--" + key).trim();
          const channels = hex
            .slice(1)
            .match(hex.length === 4 ? /./g : /../g)
            .map((h) => parseInt(h.length === 1 ? h + h : h, 16) / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            );
          return (
            channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
          );
        }
        const pairs = [
          ["ink", "surface"],
          ["muted", "canvas"],
          ["accent", "on-accent"],
          ...["success", "info", "warn", "danger", "secondary"].map((k) => [
            k,
            k + "-bg",
          ]),
        ];
        return Math.min(
          ...pairs.map(([a, b]) => {
            const x = luminance(a),
              y = luminance(b);
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
          }),
        );
      });
    assert((await contrast()) >= 4.5);
    const picker = page.getByRole("combobox", { name: "Theme" });
    const root = page.locator(".ry");
    for (const id of [
      "arcavin-graphite",
      "arcavin-indigo",
      "arcavin-high-contrast",
      "arcavin-classic",
    ]) {
      await picker.selectOption(id);
      assert.equal(await root.getAttribute("data-palette"), id);
      for (const mode of ["Dark", "Light"]) {
        await button(mode).click();
        assert.equal(await root.getAttribute("data-theme"), mode.toLowerCase());
        assert((await contrast()) >= 4.5);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth === innerWidth,
          ),
        );
        assert.equal(
          await page.locator(".palette code").first().textContent(),
          await root.evaluate((el) =>
            getComputedStyle(el).getPropertyValue("--accent").trim(),
          ),
        );
        assert.equal(await page.locator("tr[data-selected=true]").count(), 1);
        if (width === 1440 && mode === "Light" && id !== "arcavin-classic")
          await shot(id);
      }
    }
    await button("System").click();
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      await page.locator('.ry[data-theme="' + colorScheme + '"]').waitFor();
    }
    await button("Light").click();
    await shot("light-" + width);
    await button("Dark").click();
    assert((await contrast()) >= 4.5);
    await shot("dark-" + width);
    for (const [label, height] of [
      ["Comfortable", 52],
      ["Standard", 44],
      ["Compact", width === 390 ? 42 : 36],
    ]) {
      await button(label).click();
      assert.equal(
        await page
          .locator("td")
          .first()
          .evaluate((el) => el.offsetHeight),
        height,
      );
    }
    await page.getByLabel("Select all").check();
    assert.equal(await page.locator("tr[data-selected=true]").count(), 5);
    await button("More").click();
    await button("Clear selection").click();
    assert.equal(await page.locator("tr[data-selected=true]").count(), 0);
    await button("New record").first().click();
    await button("Save project").click();
    assert.equal(
      await page.getByRole("alert").innerText(),
      "Enter a project name.",
    );
    await page.locator("input[name=name]").fill("Design sample");
    await page.locator("input[name=budget]").fill("100");
    await button("Save project").click();
    await button("Design sample").click();
    await page.keyboard.press("Escape");
    assert(
      await button("Design sample").evaluate(
        (el) => document.activeElement === el,
      ),
    );
    await button("Reset dialog").click();
    await button("Reset data").click();
    assert.equal(await page.locator("tbody tr").count(), 5);
    await page.getByLabel("Workspace name").fill("");
    assert(await button("Save").isDisabled());
    await page.getByLabel("Workspace name").fill("Sample");
    await button("Save").click();
    await page.getByText("Changes saved in this demo").waitFor();
    await button("Retry").click();
    await page.getByText("Up to date").waitFor();
    await button("Edit first project").focus();
    await page.getByRole("tooltip").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("tooltip").waitFor({ state: "hidden" });
    console.log("Gallery checks passed at", width);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth === innerWidth,
      ),
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
