import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const browser = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const dir = fileURLToPath(
  new URL("../../docs/evidence/p2.5-01/", import.meta.url),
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
  page.setDefaultTimeout(2500);
  const shot = async (name) => page.screenshot({ path: dir + name + ".png" });
  await page.goto(new URL("index.html", import.meta.url).href);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.reload();
    const by = (a) => page.locator('[data-do="' + a + '"]:visible').first();
    const click = (a) => by(a).click();
    const save = () =>
      page.getByRole("button", { name: "Save", exact: true }).click();
    const nav = async (a) => {
      if (width < 1000) await click("nav");
      await click(a);
    };
    assert.equal(await page.locator("tbody tr").count(), 18);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth === innerWidth,
      ),
    );
    await shot("projects-" + width);
    await click("views");
    await click("view:2");
    assert.equal(await page.locator("tbody tr").count(), 4);
    await click("new");
    assert.equal(
      await page.locator("dialog select[name=stage]").inputValue(),
      "In review",
    );
    await page.locator("dialog input[name=name]").fill("Paper samples");
    await page.locator("dialog input[name=money]").fill("7200");
    await shot("record-" + width);
    await save();
    assert.equal(await page.locator("tbody tr").count(), 5);
    await click("cell:18:client");
    assert(
      await page.locator("dialog").getByText("Spring collection").isVisible(),
    );
    await page.locator("dialog").getByText("Spring collection").click();
    assert.equal(
      await page.locator("dialog input[name=name]").inputValue(),
      "Spring collection",
    );
    await page.keyboard.press("Escape");
    await nav("view:0");
    await click("field:client");
    await click("insert:client:right");
    await page.locator("dialog input").fill("Notes");
    await save();
    assert.equal(
      await page
        .locator("th")
        .nth(width < 720 ? 4 : 3)
        .innerText(),
      "Notes",
    );
    await click("cell:0:custom7");
    await page.locator("dialog input").fill("Check proof");
    await save();
    await click("search");
    await page
      .getByRole("textbox", { name: "Search projects" })
      .fill("Check proof");
    assert.equal(await page.locator("tbody tr").count(), 1);
    await page.keyboard.press("Escape");
    await click("addfield");
    await click("formula");
    await page.locator("input[name=rate]").fill("15");
    assert.equal(await page.locator("#preview").innerText(), "$1,080");
    await save();
    assert.equal(await by("cell:0:custom8").innerText(), "$1,860");
    await click("field:money");
    await click("schema:money");
    await page.locator("input[name=label]").fill("Estimate");
    await save();
    await click("cell:0:custom8");
    assert.match(await page.locator("#expression").innerText(), /\{Estimate\}/);
    await shot("formula-" + width);
    assert.equal(await page.locator("#preview").innerText(), "$1,080");
    await page.locator("input[name=rate]").fill("10");
    await save();
    assert.equal(await by("cell:0:custom8").innerText(), "$1,240");
    assert.equal(await by("cell:18:custom8").innerText(), "$720");
    await nav("view:3");
    assert.equal(await page.locator(".group").count(), 5);
    await nav("tab:Relationships");
    await shot("map-" + width);
    await page.locator(".node").getByText("Clients", { exact: true }).click();
    assert(
      await page.getByRole("button", { name: "Paper samples" }).isVisible(),
    );
    await nav("tab:Projects");
    await click("filter");
    await click("status:1");
    assert.equal(await page.locator(".pill").count(), 4);
    await click("sort");
    await click("order:money");
    await click("fields");
    await click("toggle:client");
    assert.equal(await by("field:client").count(), 0);
    await nav("reset");
    await click("reload");
    await page.waitForSelector("tbody tr");
    assert.equal(await page.locator("tbody tr").count(), 18);
    console.log("Passed", width);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
