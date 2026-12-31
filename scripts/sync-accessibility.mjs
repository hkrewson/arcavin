import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";

export async function tabTo(page, target, reverse = false) {
  await expect(target).toBeVisible();
  for (let n = 0; n < 80; n++) {
    if (await target.evaluate((el) => el === document.activeElement)) {
      await expect(target).toBeInViewport();
      return;
    }
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
  }
  throw Error("Tab did not reach " + target);
}

export async function auditSync(page, selector, name) {
  const audit = await new AxeBuilder({ page })
    .include(selector)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  assert.deepEqual(
    audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    [],
  );
  const region = page.locator(selector);
  const tree = await region.ariaSnapshot();
  assert.match(
    tree,
    name === "recovery" ? /button "Retry sync"/ : /region "Sync progress"/,
  );
  if (name !== "recovery") assert.match(tree, /button "Cancel sync"/);
  mkdirSync(".local/p8-10", { recursive: true });
  writeFileSync(
    ".local/p8-10/" + name + ".json",
    JSON.stringify(
      {
        browser: page.context().browser().version(),
        viewport: page.viewportSize(),
        axe: audit.testEngine,
        passed: audit.passes.map((v) => v.id),
        incomplete: audit.incomplete.map((v) => v.id),
        violations: [],
      },
      null,
      2,
    ) + "\n",
  );
  if (name === "touch" && process.env.ARCAVIN_PHONE_FIXTURE) {
    const html = await page.evaluate(() => {
      const controls = document
        .querySelector(".mirror-controls")
        .cloneNode(true);
      controls
        .querySelectorAll("script,iframe,link,img,svg")
        .forEach((el) => el.remove());
      controls
        .querySelectorAll("button")
        .forEach((button) => (button.type = "button"));
      const css = Array.from(document.styleSheets, (s) =>
        Array.from(s.cssRules, (r) => r.cssText).join("\n"),
      ).join("\n");
      return (
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sync sample</title><style>' +
        css +
        '</style><body><main style="padding:12px"><h1>Sync sample</h1>' +
        controls.outerHTML +
        "</main></body></html>"
      );
    });
    writeFileSync(process.env.ARCAVIN_PHONE_FIXTURE, html);
  }
}
