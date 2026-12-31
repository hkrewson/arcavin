import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";

export async function agentBrowser(page) {
  const dir = "docs/evidence/p2-07";
  mkdirSync(dir, { recursive: true });
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const card = (name) => page.getByRole("article", { name, exact: true });
  const modal = page.getByRole("dialog");
  async function evidence(name, output = dir) {
    mkdirSync(output, { recursive: true });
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
      await page.screenshot({
        path: output + "/" + name + "-" + width + ".png",
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await button("Agents").click();
  await expect(card("Fixture remote")).toBeVisible();
  await page.getByLabel("Agent status").selectOption("Revoked");
  await expect(card("Fixture remote")).toHaveCount(0);
  await page.getByLabel("Agent status").selectOption("");
  await evidence("agents");
  await button("Register agent").click();
  await modal.getByLabel("Agent name").fill("Temporary host");
  await modal.getByLabel("Certificate SHA-256").fill("abc");
  await expect(button("Register agent", modal)).toBeDisabled();
  await modal
    .getByLabel("Certificate SHA-256")
    .fill(randomBytes(32).toString("hex").toUpperCase());
  await button("Register agent", modal).click();
  await expect(button("Reveal token", modal)).toBeVisible();
  const masked = () =>
    page.evaluate(
      () =>
        !document.body.textContent.includes("ave_") &&
        ![
          ...Object.values(localStorage),
          ...Object.values(sessionStorage),
        ].some((v) => v.includes("ave_")),
    );
  expect(await masked()).toBe(true);
  await button("Done", modal).click();
  const temp = card("Temporary host");
  await expect(temp).toContainText("Awaiting enrollment");
  await button("Rotate enrollment", temp).click();
  await button("Use current fingerprint", modal).click();
  await expect(button("Rotate enrollment", modal)).toBeDisabled();
  await modal.getByLabel(/Type Temporary host/).fill("Temporary host");
  await button("Rotate enrollment", modal).click();
  await button("Done", modal).click();
  await button("Revoke agent", temp).click();
  await modal.getByLabel(/Type Temporary host/).fill("Temporary host");
  await button("Revoke agent", modal).click();
  await expect(temp).toContainText("Revoked");
  await expect(button("Rotate enrollment", temp)).toHaveCount(0);
  expect(await masked()).toBe(true);
  await button("Add connection", card("Fixture remote")).click();
  const driver = modal.getByLabel("Database type");
  await expect(driver).toHaveValue("postgresql");
  await driver.selectOption("mysql");
  await expect(modal).toContainText("InnoDB");
  await evidence("mysql", "docs/evidence/p2-08");
  await driver.selectOption("sqlite");
  await evidence("sqlite", "docs/evidence/p2-08");
  await expect(modal).toContainText("Mount the database file");
  await modal.getByLabel("Connection name").fill("Trial connection");
  await modal
    .getByLabel("Local source alias")
    .fill("postgresql://example.invalid");
  await button("Add connection", modal).click();
  await expect(modal.getByRole("alert")).toContainText("Keep credentials");
  await modal.getByLabel("Local source alias").fill("trial-unconfigured");
  await button("Add connection", modal).click();
  await expect(card("Trial connection")).toContainText("SQLite");
  await button("Rename", card("Trial connection")).click();
  await modal.getByLabel("Connection name").fill("Trial inventory");
  await button("Rename connection", modal).click();
  const trial = card("Trial inventory");
  await button("Disable", trial).click();
  await button("Disable connection", modal).click();
  await expect(button("Test connection", trial)).toBeDisabled();
  await button("Enable", trial).click();
  await button("Enable connection", modal).click();
  await button("Test connection", trial).click();
  await expect(page.getByRole("alert")).toContainText("Source access denied", {
    timeout: 18000,
  });
  await button("Connections").click();
  await expect(card("Fixture PostgreSQL")).toBeVisible();
  await expect(card("Weekly reports")).toContainText("Agent configured");
  await page.getByLabel("Connection filter").selectOption("disabled");
  await expect(card("Fixture PostgreSQL")).toHaveCount(0);
  await page.getByLabel("Connection filter").selectOption("postgresql");
  await expect(card("Fixture PostgreSQL")).toBeVisible();
  await evidence("connections", "docs/evidence/p2.5-07");
  await evidence("connections");
  await button("Test connection", card("Fixture PostgreSQL")).click();
  console.log(
    "Agent registration, rotation, revocation, connection settings and denied alias passed.",
  );
}
