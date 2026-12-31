import { goToPage, chooseTable } from "./workspace-navigation.mjs";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export async function managedBrowser({
  base,
  owner,
  view,
  viewer,
  grant,
  formula = false,
}) {
  const evidence = "docs/evidence/p1-03";
  mkdirSync(evidence, { recursive: true });
  const vite = spawn(
    process.execPath,
    [
      resolve("node_modules/vite/bin/vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      "5176",
      "--strictPort",
    ],
    {
      cwd: resolve("apps/web"),
      env: { ...process.env, ARCAVIN_API_TARGET: base },
      stdio: "ignore",
    },
  );
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (vite.exitCode !== null) throw Error("Isolated Vite failed to start");
      try {
        if ((await fetch("http://127.0.0.1:5176")).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!ready) throw Error("Isolated Vite readiness timed out");
    browser = await chromium.launch(
      process.env.ARCAVIN_CHROMIUM_PATH
        ? { executablePath: process.env.ARCAVIN_CHROMIUM_PATH }
        : {},
    );
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: "America/Chicago",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const runtimeErrors = [];
    page.on("pageerror", (e) => runtimeErrors.push(e.message));
    async function signIn(secret) {
      await page.goto("http://127.0.0.1:5176");
      await page.getByText("Use an API token", { exact: true }).click();
      await page.getByLabel("Access token").fill(secret);
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(
        page.getByText("Access confirmed by the server."),
      ).toBeVisible();
      await goToPage(page, "Tables");
      await expect(
        page.getByRole("button", { name: "Reload table", exact: true }),
      ).toBeEnabled();
    }
    await signIn(owner);
    if (await page.getByRole("button", { name: "Table settings" }).isVisible())
      await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByRole("button", { name: "New table", exact: true }).click();
    await page
      .getByLabel("New table name", { exact: true })
      .fill("Studio projects");
    const createResponse = page.waitForResponse(
      (r) => r.url().endsWith("/tables") && r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Create table", exact: true })
      .click();
    const created = await (await createResponse).json();
    await expect(
      page.getByRole("heading", { name: "Studio projects", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: evidence + "/empty.png", fullPage: true });
    await page.locator(".column-name").first().click();
    await page.getByRole("button", { name: "Edit field", exact: true }).click();
    await page.getByLabel("Field name", { exact: true }).fill("Project");
    await page.getByRole("button", { name: "Save field", exact: true }).click();
    await expect(page.locator(".column-name").first()).toContainText("Project");
    for (const [name, kind] of [
      ["Monthly budget", "decimal"],
      ["Active", "checkbox"],
      ["Stage", "single_select"],
      ["External ID", "uuid"],
    ]) {
      await page.getByRole("button", { name: "Add field at end" }).click();
      await page.getByLabel("Field name", { exact: true }).fill(name);
      await page.locator(`.fd-picker [data-kind="${kind}"]`).click();
      if (kind === "single_select")
        await page.getByRole("button", { name: "Paste list" }).click();
      if (kind === "single_select")
        await page
          .getByLabel("Options · one per line")
          .fill("Planning\nIn progress\nComplete");
      await page
        .getByRole("button", { name: "Add field", exact: true })
        .click();
      await expect(
        page.getByText("Table structure saved.", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Reload table", exact: true }),
      ).toBeEnabled();
    }
    async function setCell(name, value) {
      const group = page
        .locator(".record-field")
        .filter({ has: page.locator("label").filter({ hasText: name }) });
      await group.getByLabel("No value", { exact: true }).uncheck();
      const input = group.locator("input:not([type=checkbox]),select");
      if (await input.evaluate((el) => el.tagName === "SELECT"))
        await input.selectOption(value);
      else await input.fill(value);
    }
    for (const [name, budget, stage] of [
      ["Archive restoration", "1250.375", "In progress"],
      ["Community atlas", "9007199254740993.123456789012345678", "Planning"],
      ["Field notes", "48.5", "Complete"],
    ]) {
      await page
        .getByRole("button", { name: "Add record", exact: true })
        .click();
      await setCell("Project", name);
      await setCell("Monthly budget", budget);
      await setCell("Active", "true");
      await setCell("Stage", stage);
      await page
        .getByRole("button", { name: "Create record", exact: true })
        .click();
      await expect(
        page.getByText("Record saved.", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Reload table", exact: true }),
      ).toBeEnabled();
    }
    await page
      .getByRole("row")
      .filter({ hasText: "Archive restoration" })
      .getByRole("button", { name: /Open record/ })
      .click();
    const drawer = page.locator(".record-drawer");
    await drawer
      .getByRole("button", { name: "Expand record", exact: true })
      .click();
    await drawer.getByRole("button", { name: "Comments", exact: true }).click();
    await drawer
      .getByLabel("Add a comment")
      .fill("Review the revised estimate.");
    await drawer.getByRole("button", { name: "Post comment" }).click();
    await expect(
      drawer.getByText("Review the revised estimate."),
    ).toBeVisible();
    await drawer.getByRole("button", { name: "Comments", exact: true }).click();
    await drawer.getByRole("button", { name: "Show side drawer" }).click();
    await page.getByLabel("Monthly budget").fill("1300.000000000000000001");
    await page
      .getByRole("button", { name: "Save record", exact: true })
      .click();
    await expect(
      page.getByText("Record saved.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Reload table", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("row")
      .filter({ hasText: "Community atlas" })
      .getByRole("button", { name: /Open record/ })
      .click();
    await expect(page.getByLabel("Monthly budget")).toHaveValue(
      "9007199254740993.123456789012345678",
    );
    mkdirSync("docs/evidence/p2.5-05", { recursive: true });
    await page.screenshot({ path: "docs/evidence/p2.5-05/drawer.png" });
    const scans = [];
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(scan.violations).toEqual([]);
      scans.push({
        viewport: `${viewport.width}x${viewport.height}`,
        violations: scan.violations.length,
      });
      await page.screenshot({
        path:
          evidence + `/${viewport.width === 1440 ? "desktop" : "mobile"}.png`,
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .getByRole("row")
      .filter({ hasText: "Field notes" })
      .getByRole("button", { name: /Open record/ })
      .click();
    await page
      .getByRole("button", { name: "Delete record", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm delete", exact: true })
      .click();
    await expect(
      page.getByText("Record deleted.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("row").filter({ hasText: "Field notes" }),
    ).toHaveCount(0);
    await (await import("./csv-browser.mjs")).csvBrowser(page);
    await (await import("./grid-browser.mjs")).checkGrid(page);
    await (await import("./field-browser.mjs")).checkFields(page, setCell);
    if (formula) {
      const { formulaBrowser } = await import("./formula-browser.mjs");
      await formulaBrowser({
        page,
        base,
        owner,
        table: created.id,
        ws: created.workspace_id,
      });
    }
    await (await import("./view-browser.mjs")).checkViews(page, setCell);
    await (
      await import("./organization-browser.mjs")
    ).organizationBrowser(page, formula);
    await (
      await import("./view-browser.mjs")
    ).checkViewOnly({ page, base, owner, viewer, view, signIn, created });
    await grant(created.id, viewer.id, ["table_read"]);
    await signIn(view.token);
    await chooseTable(page, created.id);
    await expect(
      page.getByRole("heading", { name: "Studio projects", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".readonly-badge")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add record", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("row")
      .filter({ hasText: "Community atlas" })
      .getByRole("button", { name: /Open record/ })
      .click();
    await expect(page.locator(".record-editor .file-download")).toBeEnabled();
    const budget = page
      .locator(".computed-field")
      .filter({ hasText: "Monthly budget" });
    await expect(budget.locator("output")).toHaveText(
      "9007199254740993.123456789012345678",
    );
    await expect(budget.locator("input")).toHaveCount(0);
    await expect(page.locator(".add-column")).toHaveCount(0);
    await page.screenshot({
      path: evidence + "/read-only.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Studio projects", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".catalog")).not.toContainText("Team schedule");
    await expect(page.getByRole("button", { name: "New dataset" })).toHaveCount(
      0,
    );
    expect(runtimeErrors).toEqual([]);
    writeFileSync(
      evidence + "/live-check.json",
      JSON.stringify(
        {
          database: "isolated disposable fixture",
          workflow: [
            "create table",
            "add five field types",
            "create three records",
            "edit exact decimal",
            "confirm delete",
            "read-only access",
          ],
          scans,
          runtimeErrors,
          persistentStorage: await page.evaluate(() => ({
            local: localStorage.length,
            session: sessionStorage.length,
          })),
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      "Real browser CRUD passed against isolated Rust/PostgreSQL; desktop/mobile evidence saved.",
    );
  } finally {
    await browser?.close();
    vite.kill("SIGTERM");
    await new Promise((resolve) => {
      if (vite.exitCode !== null) resolve();
      else vite.once("exit", resolve);
    });
  }
}
