import { goToPage } from "./goToPage";
import { mockAppearance } from "./appearance-fixture";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const ws = "11111111-1111-4111-8111-111111111111",
  tableId = "22222222-2222-4222-8222-222222222222",
  field = "33333333-3333-4333-8333-333333333333",
  recordId = "44444444-4444-4444-8444-444444444444",
  variable = "55555555-5555-4555-8555-555555555555";
const identity = {
  principal_id: recordId,
  display_name: "Local owner",
  kind: "human",
  workspace_id: ws,
  role: "owner",
  scopes: [
    "workspace_read",
    "workspace_manage",
    "table_read",
    "table_write",
    "table_schema",
  ],
  table_ids: null,
  expires_at: "2030-01-01T00:00:00Z",
};
const table = {
  id: tableId,
  workspace_id: ws,
  dataset_id: ws,
  name: "Services",
  version: 2,
  fields: [
    {
      id: field,
      name: "Monthly cost",
      kind: "decimal",
      version: 1,
      options: [],
    },
  ],
};
const row = { id: recordId, revision: 1, values: { [field]: "100" } };
const vars = [
  {
    id: variable,
    name: "Reserve rate",
    kind: "decimal",
    scope: "table",
    value: "0.15",
    version: 1,
    table_id: tableId,
    dataset_id: null,
  },
];
const path = `**/api/v1/workspaces/${ws}/tables/${tableId}`;
const calculated = "66666666-6666-4666-8666-666666666666";
test.beforeEach(async ({ page }, info) => {
  const source = info.title.startsWith("formula troubleshooting")
    ? {
        ...table,
        fields: [
          ...table.fields,
          {
            id: calculated,
            name: "Monthly share",
            version: 1,
            kind: "formula",
            options: [],
            read_only: true,
            formula: {
              version: 1,
              language_version: 1,
              expression: "{Monthly cost} / $table.{Reserve rate}",
              field_dependencies: [field],
              variable_dependencies: [variable],
            },
          },
        ],
      }
    : table;
  await mockAppearance(page);
  await page.route("**/relationships/graph", (r) =>
    r.fulfill({ json: { occurrences: [], relationships: [] } }),
  );
  await page.route("**/api/v1/system", (r) =>
    r.fulfill({
      json: {
        product: "Arcavin",
        version: "0.1.0",
        api_version: "v1",
        storage: "available",
        capabilities: [],
      },
    }),
  );
  await page.route("**/api/v1/me", (r) => r.fulfill({ json: identity }));
  await page.route(`**/api/v1/workspaces/${ws}`, (r) =>
    r.fulfill({ json: { id: ws, name: "Studio", version: 1 } }),
  );
  await page.route(`**/api/v1/workspaces/${ws}/tables`, (r) =>
    r.fulfill({ json: [source] }),
  );
  await page.route(path, (r) => r.fulfill({ json: source }));
  await page.route(path + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: tableId, read: true, write: true, schema: true },
    }),
  );
  await page.route(path + "/records?*", (r) =>
    r.fulfill({ json: { records: [row], next_cursor: null } }),
  );
  await page.route(path + "/variables", (r) => r.fulfill({ json: vars }));
  await page.route("**/calculation", (r) =>
    r.fulfill({
      json: {
        generation: 1,
        completed_generation: 1,
        state: "current",
        attempts: 0,
      },
    }),
  );
  await page.goto("/");
  await page.getByText("Use an API token", { exact: true }).click();
  await page.getByLabel("Access token").fill("avm_" + "c".repeat(64));
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Access confirmed by the server.")).toBeVisible();
  await goToPage(page, "Tables");
  await page
    .getByRole("button", { name: "Table settings", exact: true })
    .click();
  await page.locator(".formula-panel summary").click();
  await expect(page.getByLabel("Expression", { exact: true })).toBeVisible();
});
test("reference insertion is keyboard usable; only a current valid server preview enables saving", async ({
  page,
}) => {
  await page.getByLabel("Formula name", { exact: true }).fill("Budget");
  await page
    .getByRole("button", { name: "{Monthly cost}", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Expression", { exact: true })).toHaveValue(
    "{Monthly cost}",
  );
  await page
    .getByLabel("Expression", { exact: true })
    .fill("{Monthly cost} * (1 + $table.{Reserve rate})");
  await page.route(path + "/formulas/preview", async (r) => {
    expect(r.request().postDataJSON().record_id).toBe(recordId);
    await r.fulfill({
      json: {
        valid: true,
        diagnostic: null,
        sampled: true,
        value: "115",
        error: null,
        formula: {
          expression: "({Monthly cost} * (1 + $table.{Reserve rate}))",
          language_version: 1,
          version: 1,
          field_dependencies: [field],
          variable_dependencies: [variable],
        },
      },
    });
  });
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Preview formula", exact: true })
    .click();
  await expect(page.getByText("Preview: 115", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Expression", { exact: true }).fill("1 / 0");
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toBeDisabled();
});
test("invalid preview preserves draft and readonly identity cannot save configuration", async ({
  page,
}) => {
  await page.route(path + "/formulas/preview", (r) =>
    r.fulfill({
      json: {
        valid: false,
        diagnostic: {
          code: "cycle",
          message: "This definition creates a circular dependency.",
          offset: 0,
        },
        sampled: false,
        value: null,
        error: null,
        formula: null,
      },
    }),
  );
  await page.getByLabel("Expression", { exact: true }).fill("{Budget} + 1");
  await page
    .getByRole("button", { name: "Preview formula", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("circular dependency");
  await expect(page.getByLabel("Expression", { exact: true })).toHaveValue(
    "{Budget} + 1",
  );
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toBeDisabled();
  await page.route(path + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: tableId, read: true, write: false, schema: false },
    }),
  );
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await page.locator(".formula-panel summary").click();
  await expect(page.getByLabel("Expression", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save formula", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Create variable", exact: true }),
  ).toHaveCount(0);
});
for (const width of [1440, 390])
  test(`formula panel accessibility at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`formula-${width}.png`),
      fullPage: true,
    });
  });

test("completion preserves surrounding text and exposes active keyboard choices", async ({
  page,
}) => {
  const expression = page.getByLabel("Expression", { exact: true });
  await expression.fill("2 + ab");
  await expression.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expression.press("Control+Space");
  await expression.press("Enter");
  await expect(expression).toHaveValue("2 + ABS()");
  await expression.pressSequentially("{mo");
  await page
    .getByRole("option", { name: /Monthly cost/ })
    .filter({ hasText: "decimal" })
    .click();
  await expect(expression).toHaveValue("2 + ABS({Monthly cost})");
  await expression.fill("$ta");
  await expression.press("Tab");
  await expect(expression).toHaveValue("$table.{Reserve rate}");
  await expression.fill("m");
  await expression.press("ArrowDown");
  await expect(
    page.locator('.completions [aria-selected="true"]'),
  ).toContainText("MIN");
  await expression.press("Enter");
  await expect(expression).toHaveValue("MIN()");
});

test("scope filters and live preview ignore late responses and support manual preview", async ({
  page,
}) => {
  const input = page.getByLabel("Expression", { exact: true });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const scope = page.getByRole("group", { name: "Reference scope" });
  await scope.getByRole("button", { name: "Table", exact: true }).click();
  await expect(button("{Monthly cost}")).toHaveCount(0);
  await button("$table.{Reserve rate}").click();
  await expect(input).toHaveValue("$table.{Reserve rate}");
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requests: string[] = [];
  await page.route(path + "/formulas/preview", async (r) => {
    const expression = r.request().postDataJSON().expression;
    requests.push(expression);
    if (expression === "1") await pending;
    await r.fulfill({
      json: {
        valid: true,
        sampled: true,
        error: null,
        diagnostic: null,
        value: expression,
        formula: { field_dependencies: [], variable_dependencies: [] },
      },
    });
  });
  await page.getByLabel("Formula name", { exact: true }).fill("Rate");
  await input.fill("1");
  await page.getByLabel("Live preview").check();
  await expect.poll(() => requests.length).toBe(1);
  await input.fill("2");
  await expect(button("Save formula")).toBeDisabled();
  await expect(page.getByText("Preview: 2", { exact: true })).toBeVisible();
  const late = page.waitForResponse((r) =>
    r.url().endsWith("/formulas/preview"),
  );
  release();
  await late;
  await expect(page.getByText("Preview: 2", { exact: true })).toBeVisible();
  await page.getByLabel("Live preview").uncheck();
  await input.fill("3");
  await input.press("Control+Enter");
  await expect(page.getByText("Preview: 3", { exact: true })).toBeVisible();
  expect(requests).toEqual(["1", "2", "3"]);
});

test("formula troubleshooting shows saved inputs and clears revoked results", async ({
  page,
}, info) => {
  let revoked = false;
  await page.route(
    path + "/records/" + recordId + "/formulas/" + calculated + "/trace",
    (r) =>
      r.fulfill(
        revoked
          ? { status: 404, json: { code: "not_found", message: "Unavailable" } }
          : {
              json: {
                record_id: recordId,
                revision: 2,
                truncated: false,
                formulas: [
                  {
                    field_id: calculated,
                    name: "Monthly share",
                    version: 1,
                    value: null,
                    error: "division_by_zero",
                    steps: [
                      { expression: "{Monthly cost}", value: "100" },
                      {
                        expression: "$table.{Reserve rate}",
                        value: "0",
                        variable_version: 4,
                      },
                      {
                        expression: "{Monthly cost} / $table.{Reserve rate}",
                        error: "division_by_zero",
                      },
                    ],
                  },
                ],
              },
            },
      ),
  );
  await page.getByLabel("Definition", { exact: true }).selectOption(calculated);
  const trace = page.locator(".formula-panel .formula-trace");
  await trace.getByText("Inspect saved formula").click();
  await expect(trace.getByText("Variable revision 4")).toBeVisible();
  await expect(trace.getByText(/Check the divisor/)).toBeVisible();
  await expect(trace.getByText(/This record changed/)).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include(".formula-trace")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await trace.screenshot({ path: info.outputPath("trace.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await trace.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.getByLabel("Definition", { exact: true }).selectOption("");
  await expect(trace).toHaveCount(0);
  await page
    .getByRole("button", { name: "Open record 1", exact: true })
    .click();
  const drawer = page.locator(".record-drawer .formula-trace");
  await drawer.getByText("Inspect saved formula").click();
  await expect(drawer.getByText("Variable revision 4")).toBeVisible();
  revoked = true;
  await drawer.getByText("Refresh calculation").click();
  await expect(drawer.getByText("Variable revision 4")).toHaveCount(0);
  await expect(drawer.getByRole("alert")).toContainText("no longer available");
});
