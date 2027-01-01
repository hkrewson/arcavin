import { fixtureFetch } from "./fixture-io.mjs";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
export async function formulaBrowser({ page, base, owner, table, ws }) {
  const evidence = "docs/evidence/p1-04";
  mkdirSync(evidence, { recursive: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const records = await (
    await fixtureFetch(`${base}/api/v1/workspaces/${ws}/tables/${table}/records`, {
      headers: { Authorization: `Bearer ${owner}` },
    })
  ).json();
  const schema = await (
    await fixtureFetch(`${base}/api/v1/workspaces/${ws}/tables/${table}`, {
      headers: { Authorization: `Bearer ${owner}` },
    })
  ).json();
  const nameField = schema.fields.find((f) => f.name === "Project").id;
  const archive = records.records.find(
    (r) => r.values[nameField] === "Archive restoration",
  );
  async function open() {
    const options = page.getByRole("button", {
      name: "Table settings",
      exact: true,
    });
    if ((await options.getAttribute("aria-expanded")) === "false")
      await options.click();
    const panel = page.locator(".formula-panel");
    if (!(await panel.evaluate((e) => e.open)))
      await panel.locator("summary").click();
    await expect(page.getByLabel("Expression", { exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Variable name", { exact: true }),
    ).toBeEnabled();
  }
  await open();
  await page.screenshot({ path: evidence + "/empty.png", fullPage: true });
  for (const [scope, name, value] of [
    ["table", "Reserve rate", "0.15"],
    ["dataset", "Exchange rate", "1"],
    ["global", "Default rate", "1"],
  ]) {
    await open();
    await page.getByLabel("Variable name", { exact: true }).fill(name);
    await page.getByLabel("Scope", { exact: true }).selectOption(scope);
    await page.getByLabel("Variable value", { exact: true }).fill(value);
    await page
      .getByRole("button", { name: "Create variable", exact: true })
      .click();
    await expect(
      page.getByText("Table structure saved.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Reload table", exact: true }),
    ).toBeEnabled();
  }
  await open();
  await page
    .getByLabel("Formula name", { exact: true })
    .fill("Budget with reserve");
  await page
    .getByRole("button", { name: "{Monthly budget}", exact: true })
    .click();
  await expect(page.getByLabel("Expression", { exact: true })).toHaveValue(
    "{Monthly budget}",
  );
  const expression =
    "ROUND({Monthly budget} * (1 + $table.{Reserve rate}) * $dataset.{Exchange rate} * $global.{Default rate}, 2)";
  await page.getByLabel("Expression", { exact: true }).fill(expression);
  await page
    .getByLabel("Preview record", { exact: true })
    .selectOption(archive.id);
  await page
    .getByRole("button", { name: "Preview formula", exact: true })
    .click();
  await expect(page.getByText("Preview: 1495", { exact: true })).toBeVisible();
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
      violations: 0,
    });
    await page.screenshot({
      path: evidence + `/${viewport.width === 1440 ? "desktop" : "mobile"}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Save formula", exact: true }).click();
  await expect(
    page.getByText("Table structure saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Archive restoration" }),
  ).toContainText("1495");
  await open();
  await page
    .getByLabel("Definition", { exact: true })
    .selectOption({ label: "Budget with reserve" });
  await page
    .getByLabel("Expression", { exact: true })
    .fill("{Budget with reserve} + 1");
  await page
    .getByRole("button", { name: "Preview formula", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("circular dependency");
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: evidence + "/invalid-draft.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Reset draft", exact: true }).click();
  await page
    .getByLabel("Edit variable", { exact: true })
    .selectOption({ label: "$table.{Reserve rate}" });
  await page.getByLabel("Variable name", { exact: true }).fill("Contingency");
  await page.getByLabel("Variable value", { exact: true }).fill("0.2");
  await page
    .getByRole("button", { name: "Save variable", exact: true })
    .click();
  await expect(
    page.getByText("Table structure saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Archive restoration" }),
  ).toContainText("1560");
  await open();
  await page
    .getByLabel("Definition", { exact: true })
    .selectOption({ label: "Budget with reserve" });
  expect(
    await page.getByLabel("Expression", { exact: true }).inputValue(),
  ).toContain("$table.{Contingency}");
  await page.locator(".formula-panel summary").click();
  await page
    .getByRole("row")
    .filter({ hasText: "Archive restoration" })
    .getByRole("button", { name: /Open record/ })
    .click();
  await expect(page.locator(".computed-field output")).toHaveText("1560");
  await page.getByLabel("Monthly budget").fill("100");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByText("Record saved.", { exact: true })).toBeVisible();
  await expect(page.locator(".computed-field output")).toHaveText("120");
  await page.screenshot({
    path: evidence + "/computed-record.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Close drawer", exact: true }).click();
  await open();
  const folder = "docs/evidence/p2-05";
  mkdirSync(folder, { recursive: true });
  const input = page.getByLabel("Expression", { exact: true });
  await page.getByLabel("Definition", { exact: true }).selectOption("");
  await page
    .getByLabel("Formula name", { exact: true })
    .fill("Adjusted budget");
  await input.fill("if");
  await input.press("Enter");
  await expect(input).toHaveValue("IF()");
  await input.pressSequentially("{Budget");
  await expect(
    page.getByRole("option", { name: /Budget with reserve}/ }),
  ).toBeVisible();
  await page
    .locator(".formula-panel")
    .screenshot({ path: folder + "/autocomplete.png" });
  await input.press("Tab");
  await expect(input).toHaveValue("IF({Budget with reserve})");
  await input.pressSequentially(" > 0, $tab");
  await input.press("Enter");
  await expect(input).toHaveValue(
    "IF({Budget with reserve} > 0, $table.{Contingency})",
  );
  await input.pressSequentially(" * {Budget");
  await input.press("Enter");
  await input.pressSequentially(", 0");
  await page
    .getByLabel("Preview record", { exact: true })
    .selectOption(archive.id);
  await page
    .getByRole("button", { name: "Preview formula", exact: true })
    .click();
  await expect(page.getByText("Preview: 24", { exact: true })).toBeVisible();
  mkdirSync("docs/evidence/p2.5-06", { recursive: true });
  await page
    .locator(".formula-columns")
    .screenshot({ path: "docs/evidence/p2.5-06/formula.png" });
  await page.getByRole("button", { name: "Save formula", exact: true }).click();
  await expect(
    page.getByRole("row").filter({ hasText: "Archive restoration" }),
  ).toContainText("24");
  await open();
  const explorer = page.locator(".dependency-explorer");
  await explorer
    .getByLabel("Explore saved definitions")
    .selectOption({ label: "Monthly budget" });
  await expect(
    explorer.getByRole("button", { name: /Adjusted budget/ }),
  ).toContainText("2 steps via Budget with reserve");
  await explorer.getByRole("button", { name: /Adjusted budget/ }).click();
  await expect(
    explorer.getByRole("button", { name: /Monthly budget/ }),
  ).toContainText("2 steps");
  await page
    .getByLabel("Definition", { exact: true })
    .selectOption({ label: "Adjusted budget" });
  await page
    .locator(".formula-panel")
    .screenshot({ path: folder + "/dependencies.png" });
  expect(errors).toEqual([]);
  writeFileSync(
    evidence + "/live-check.json",
    JSON.stringify(
      {
        workflow: [
          "create table/dataset/global variables",
          "insert field reference",
          "server preview",
          "save formula",
          "reject self-cycle",
          "rename and change variable",
          "edit record and recompute read-only output",
        ],
        scans,
        runtimeErrors: errors,
        persistentStorage: await page.evaluate(() => ({
          local: localStorage.length,
          session: sessionStorage.length,
        })),
        evaluation:
          "Rust server; on read/write, no background notifications yet",
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "Real browser formulas passed: scope variables, preview/save, cycle rejection, rename and record recalculation.",
  );
}
