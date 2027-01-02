import { goToPage } from "./goToPage";
import { mockAppearance } from "./appearance-fixture";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const ws = "11111111-1111-4111-8111-111111111111",
  id = "22222222-2222-4222-8222-222222222222",
  field = "33333333-3333-4333-8333-333333333333",
  recordId = "44444444-4444-4444-8444-444444444444";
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
  id,
  dataset_id: ws,
  dataset_name: "Planning",
  workspace_id: ws,
  name: "Studio projects with a deliberately long descriptive name",
  version: 2,
  fields: [
    {
      id: field,
      name: "Exact monthly budget",
      kind: "decimal",
      version: 1,
      options: [],
    },
  ],
};
const record = {
  id: recordId,
  revision: 1,
  values: { [field]: "9007199254740993.123456789012345678" },
};
const path = `**/api/v1/workspaces/${ws}/tables`;
test.beforeEach(async ({ page }) => {
  await page.route(`**/api/v1/workspaces/${ws}/views/*/published`, (r) =>
    r.fulfill({ json: [] }),
  );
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
  await page.route(path, (r) => r.fulfill({ json: [table] }));
  await page.route(path + "/" + id, (r) => r.fulfill({ json: table }));
  await page.route(path + "/" + id + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: id, read: true, write: true, schema: true },
    }),
  );
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ json: { records: [record], next_cursor: null } }),
  );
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
  await page.getByLabel("Access token").fill("avm_" + "b".repeat(64));
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome, Local owner." }),
  ).toBeVisible();
  await goToPage(page, "Tables");
});
test("decimal edit preserves its exact string and revision; conflict retains draft", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Open record 1" }).click();
  await expect(page.getByLabel("Exact monthly budget")).toHaveValue(
    record.values[field],
  );
  await page.route(path + "/" + id + "/records/" + recordId, async (r) => {
    const body = r.request().postDataJSON();
    expect(body.expected_revision).toBe(1);
    expect(body.values[field]).toBe("0.000000000000000001");
    expect(body.request_id).toMatch(/^[0-9a-f-]{36}$/);
    await r.fulfill({ status: 409, json: {} });
  });
  await page.getByLabel("Exact monthly budget").fill("0.000000000000000001");
  await page.getByRole("button", { name: "Save record", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Reload");
  await expect(page.getByLabel("Exact monthly budget")).toHaveValue(
    "0.000000000000000001",
  );
});
test("uncertain create retries reuse the request ID; null is distinct from zero", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Add record", exact: true }).click();
  await expect(page.getByLabel("Exact monthly budget")).toBeDisabled();
  await page.getByLabel("No value", { exact: true }).uncheck();
  await page.getByLabel("Exact monthly budget").fill("0");
  let first: string | undefined;
  await page.route(path + "/" + id + "/records", async (r) => {
    const body = r.request().postDataJSON();
    expect(body.values[field]).toBe("0");
    if (!first) {
      first = body.request_id;
      await r.abort("connectionreset");
    } else {
      expect(body.request_id).toBe(first);
      await r.fulfill({
        status: 201,
        json: { ...record, values: { [field]: "0" } },
      });
    }
  });
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Retry the same action");
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  await expect(page.getByText("Record saved.", { exact: true })).toBeVisible();
});
test("read-only table hides writes and delete requires an explicit confirmation", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Open record 1" }).click();
  await page
    .getByRole("button", { name: "Delete record", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Confirm delete" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep record" }).click();
  await expect(
    page.getByRole("button", { name: "Confirm delete" }),
  ).toHaveCount(0);
  await page.route(path + "/" + id + "/permissions", (r) =>
    r.fulfill({
      json: {
        table_id: id,
        read: true,
        write: false,
        schema: false,
        write_restriction: "table_grant",
      },
    }),
  );
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await expect(
    page.getByText("Read only · Table access is limited to reading", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add record", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Open record 1" }).click();
  const budget = page
    .locator(".computed-field")
    .filter({ hasText: "Exact monthly budget" });
  await expect(budget.locator("output")).toHaveText(record.values[field]);
  await expect(
    page.locator(".record-editor input, .record-editor select"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Delete record", exact: true }),
  ).toHaveCount(0);
});
test("loading, failed record load and empty table have truthful recovery states", async ({
  page,
}) => {
  await expect(
    page.getByRole("button", { name: "Open record 1" }),
  ).toBeVisible();
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ status: 503, json: {} }),
  );
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "storage is not available",
  );
  await expect(page.getByRole("button", { name: "Open record 1" })).toHaveCount(
    0,
  );
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ json: { records: [], next_cursor: null } }),
  );
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No records yet." }),
  ).toBeVisible();
  await page.route(path + "/" + id + "/records?*", () => {});
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await expect(page.getByText("Loading table data…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add record", exact: true }),
  ).toBeDisabled();
});
test("revoked credentials clear the shared session and table data", async ({
  page,
}) => {
  await expect(
    page.getByRole("button", { name: "Open record 1" }),
  ).toBeVisible();
  await page.route(path, (r) => r.fulfill({ status: 401, json: {} }));
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Arcavin Studio" }),
  ).toBeVisible();
  await page.getByText("Use an API token").click();
  await expect(page.getByLabel("Access token")).toHaveValue("");
});
for (const width of [1440, 390])
  test(`grid and editor are accessible at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.getByRole("button", { name: "Open record 1" }).click();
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
    await page.getByLabel("Exact monthly budget").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("No value", { exact: true })).toBeFocused();
    await page.screenshot({
      path: info.outputPath(`tables-${width}.png`),
      fullPage: true,
    });
  });

test("live refresh updates the grid without overwriting an open record draft", async ({
  page,
}) => {
  let generation = 1;
  let current = { ...record, values: { [field]: "100" } };
  await page.route("**/calculation", (r) =>
    r.fulfill({
      json: {
        generation,
        completed_generation: generation,
        state: "current",
        attempts: 0,
      },
    }),
  );
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ json: { records: [current], next_cursor: null } }),
  );
  await expect(
    page.getByText("Live updates connected", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".record-grid")).toContainText("100");
  await page
    .getByRole("button", { name: "Open record 1", exact: true })
    .click();
  await page.getByLabel("Exact monthly budget").fill("777");
  current = { ...current, revision: 2, values: { [field]: "250" } };
  generation = 2;
  await expect(page.locator(".record-grid")).toContainText("250", {
    timeout: 8000,
  });
  await expect(page.getByLabel("Exact monthly budget")).toHaveValue("777");
  await expect(page.getByText(/Open editors keep their drafts/)).toBeVisible();
});
test("live reconnect catches missed changes and distinguishes background retry", async ({
  page,
}) => {
  let online = false;
  await page.route("**/calculation", (r) =>
    online
      ? r.fulfill({
          json: {
            generation: 7,
            completed_generation: 6,
            state: "retrying",
            attempts: 2,
          },
        })
      : r.abort(),
  );
  await expect(page.getByText(/Live updates interrupted/)).toBeVisible({
    timeout: 8000,
  });
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({
      json: {
        records: [{ ...record, values: { [field]: "999" } }],
        next_cursor: null,
      },
    }),
  );
  online = true;
  await expect(page.locator(".record-grid")).toContainText("999", {
    timeout: 8000,
  });
  await expect(page.getByText(/Background calculation retrying/)).toBeVisible();
});
test("live permission revocation removes table data and closes drafts", async ({
  page,
}) => {
  await page
    .getByRole("button", { name: "Open record 1", exact: true })
    .click();
  await page.route("**/calculation", (r) =>
    r.fulfill({
      status: 404,
      json: {
        error: { code: "not_found", message: "Unavailable", retryable: false },
      },
    }),
  );
  await expect(
    page.getByText("Table access is no longer available."),
  ).toBeVisible({ timeout: 8000 });
  await expect(page.locator(".record-grid")).toHaveCount(0);
  await expect(page.getByLabel("Exact monthly budget")).toHaveCount(0);
});

test("dataset navigation, search, return and mobile drawer", async ({
  page,
}) => {
  const second = "55555555-5555-4555-8555-555555555555";
  const a = {
    ...table,
    name: "Projects",
    dataset_id: ws,
    dataset_name: "Planning",
    favorite: false,
  };
  const b = {
    ...table,
    name: "Contacts",
    id: second,
    dataset_id: second,
    dataset_name: "Directory",
    favorite: true,
  };
  await page.route(path, (r) => r.fulfill({ json: [a, b] }));
  await page.route(path + "/" + id, (r) => r.fulfill({ json: a }));
  await page.route(path + "/" + second, (r) => r.fulfill({ json: b }));
  await page.route(path + "/" + second + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: second, read: true, write: true, schema: true },
    }),
  );
  await page.route(path + "/" + second + "/records?*", (r) =>
    r.fulfill({ json: { records: [], next_cursor: null } }),
  );
  await page.route("**/datasets", (r) =>
    r.fulfill({
      json: [
        { id: ws, name: "Planning" },
        { id: second, name: "Directory" },
      ],
    }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Reload table").click();
  await page.keyboard.press("Control+k");
  const finder = page.getByRole("dialog", { name: "Go to" });
  const search = finder.getByLabel("Find a table or page");
  await expect(search).toBeFocused();
  await search.fill("direc");
  await expect(finder.getByText("Projects")).toHaveCount(0);
  await expect(finder.getByText("Contacts")).toBeVisible();
  await search.clear();
  await button("Favorites only").click();
  await expect(finder.getByText("Projects")).toHaveCount(0);
  await finder.getByText("Contacts").click();
  await expect(page.locator(".data-path")).toHaveAttribute(
    "data-table-id",
    second,
  );
  await button("Directory").click();
  await expect(page.getByLabel("Show dataset")).toHaveValue(second);
  await expect(page.locator(".catalog-group")).toHaveCount(1);
  await goToPage(page, "Tables");
  await expect(page.locator(".data-path")).toHaveAttribute(
    "data-table-id",
    second,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Open navigation").click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("Open navigation")).toBeFocused();
  await button("Open navigation").click();
  await drawer.getByRole("button", { name: "Planning, dataset" }).click();
  await expect(button("Open Projects")).toHaveCount(0);
  await drawer.locator(".nav-find").click();
  await search.fill("proj");
  await search.press("Enter");
  await expect(drawer).not.toBeVisible();
  await expect(page.locator(".data-path")).toHaveAttribute("data-table-id", id);
});

test("a denied table cannot strand the user or open another grid silently", async ({
  page,
}) => {
  const key = "55555555-5555-4555-8555-555555555555";
  const other = { ...table, id: key, name: "Other projects" };
  await page.route(path, (r) =>
    r.fulfill({
      json: [
        table,
        other,
        { ...table, id: ws, name: "Unassigned", dataset_id: null },
      ],
    }),
  );
  await page.route(path + "/" + key + "**", (r) =>
    r.fulfill({ status: 403, json: {} }),
  );
  await page.getByRole("button", { name: "Reload table" }).click();
  const otherButton = page.getByRole("button", { name: "Open Other projects" });
  await otherButton.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(otherButton).toHaveCount(0);
  await expect(page.locator(".table-nav")).not.toContainText("Unassigned");
  await expect(page.locator(".record-grid")).toHaveCount(0);
  await page.getByRole("button", { name: /^Open Studio projects/ }).click();
  await expect(
    page.getByRole("button", { name: "Open record 1" }),
  ).toBeVisible();
});

test("inline validation and revision conflicts keep the original draft and focus", async ({
  page,
}) => {
  const cell = page.locator(".studio-grid tbody td").first();
  const input = cell.locator("input");
  let writes = 0;
  await page.route(path + "/" + id + "/records/" + recordId, async (r) => {
    writes++;
    expect(r.request().postDataJSON().expected_revision).toBe(1);
    await expect(input).toBeDisabled();
    await r.fulfill({ status: 409, json: {} });
  });
  await cell.press("F2");
  await input.fill("12oops");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("decimal");
  await expect(input).toBeFocused();
  expect(writes).toBe(0);
  await input.fill("14.001");
  await input.press("Tab");
  await expect(page.getByRole("alert")).toContainText("conflicts");
  await expect(input).toHaveValue("14.001");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(cell).toBeFocused();
  await expect(cell).toContainText(record.values[field]!);
  expect(writes).toBe(1);
});
test("read-only grid keeps navigation and sizing but blocks input and schema actions", async ({
  page,
}) => {
  await page.route(path + "/" + id + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: id, read: true, write: false, schema: false },
    }),
  );
  await page.getByRole("button", { name: "Reload table" }).click();
  await expect(page.locator(".readonly-badge")).toBeVisible();
  const cell = page.locator(".studio-grid tbody td").first();
  await cell.press("F2");
  await cell.press("1");
  await expect(cell.locator("input")).toHaveCount(0);
  await cell.press("Alt+ArrowDown");
  await expect(
    page.getByRole("button", { name: "Fit to visible values" }),
  ).toBeFocused();
  await expect(page.getByRole("button", { name: "Edit field" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await expect(page.getByRole("button", { name: "Import CSV" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
});

test.describe("touch grid", () => {
  test.use({ hasTouch: true });
  test("tap opens one editor and Escape leaves the value unchanged", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const cell = page.locator(".studio-grid tbody td").first();
    await cell.tap();
    const input = cell.locator("input");
    await expect(input).toBeFocused();
    await input.fill("400");
    await input.press("Escape");
    await expect(cell).toContainText(record.values[field]!);
    await expect(cell).toBeFocused();
  });
});

test("the drawer protects unsaved values and returns keyboard focus to the grid", async ({
  page,
}) => {
  const next = {
    ...record,
    id: "55555555-5555-4555-8555-555555555555",
    values: { [field]: "2" },
  };
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ json: { records: [record, next], next_cursor: null } }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Reload table").click();
  await expect(button("Open record 2")).toBeVisible();
  await button("Open record 1").click();
  const drawer = page.locator(".record-drawer");
  await expect(drawer.locator(".drawer-title")).toBeFocused();
  await button("Next record").click();
  const value = drawer.getByLabel("Exact monthly budget");
  await expect(value).toHaveValue("2");
  await value.fill("37");
  for (const action of ["Overview", "Reload latest record", "Reload table"]) {
    page.once("dialog", async (d) => {
      await d.dismiss();
    });
    await button(action).click();
    await expect(value).toHaveValue("37");
  }
  page.once("dialog", async (d) => {
    await d.dismiss();
  });
  await button("Previous record").click();
  await expect(value).toHaveValue("37");
  page.once("dialog", async (d) => {
    await d.accept();
  });
  await button("Previous record").click();
  await expect(value).toHaveValue(record.values[field]!);
  await value.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(button("Open record 1")).toBeFocused();
});

test("sync settings protect active runs and reject a stale schedule", async ({
  page,
}) => {
  const mirror = {
    source_id: ws,
    source_table: { schema: "public", table: "inventory" },
    enabled: true,
    version: 1,
    state: "extracting",
    incremental: true,
    interval_minutes: 15,
  };
  const endpoint = path + "/" + id;
  let writes = 0;
  await page.route(endpoint, (r) => r.fulfill({ json: { ...table, mirror } }));
  await page.route(endpoint + "/sync/runs", (r) => r.fulfill({ json: [] }));
  await page.route(endpoint + "/sync", (r) => {
    writes++;
    return r.fulfill({ json: mirror });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Reload table").click();
  await page
    .getByText("Sync settings and run history", { exact: true })
    .click();
  const minutes = page.getByLabel("Scheduled interval in minutes");
  await expect(minutes).toHaveValue("15");
  await minutes.fill("20");
  let prompt = "";
  page.once("dialog", async (dialog) => {
    prompt = dialog.message();
    await dialog.dismiss();
  });
  await button("Save sync settings").click();
  await expect.poll(() => prompt).toContain("Cancel the active sync");
  await expect(button("Save sync settings")).toBeEnabled();
  expect(writes).toBe(0);
  mirror.version = 2;
  mirror.interval_minutes = 45;
  await button("Save sync settings").click();
  await expect(button("Save sync settings")).toBeDisabled();
  await expect(page.getByText(/Sync settings changed/).first()).toBeVisible();
  await expect(minutes).toHaveValue("20");
  await button("Reload sync settings").click();
  await expect(minutes).toHaveValue("45");
  expect(writes).toBe(0);
});

for (const [width, height] of [
  [320, 640],
  [768, 1024],
  [932, 430],
  [1024, 768],
  [1440, 900],
] as const) {
  test(
    "grid stays navigable through horizontal scrolling at " + width + "px",
    async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      const fields = Array.from({ length: 10 }, (_, i) => ({
        ...table.fields[0]!,
        id: "80000000-0000-4000-8000-" + String(i).padStart(12, "0"),
        name: [
          "Project",
          "Status",
          "Budget",
          "Reserve",
          "Estimate",
          "Labor",
          "Materials",
          "Supplies",
          "Balance",
          "Total",
        ][i],
        kind: i < 2 ? "text" : "decimal",
      }));
      const rows = [
        "Archive restoration",
        "Community atlas",
        "Survey maps",
        "Field notes",
        "Regional index",
        "Annual report",
      ].map((title, i) => ({
        id: "90000000-0000-4000-8000-" + String(i).padStart(12, "0"),
        revision: 1,
        values: Object.fromEntries(
          fields.map((f, x) => [
            f.id,
            x === 0
              ? title
              : x === 1
                ? ["Planning", "In progress", "Complete"][i % 3]
                : String((7 - i) * 1250 + x * 100),
          ]),
        ),
      }));
      await page.route(path, (r) =>
        r.fulfill({ json: [{ ...table, name: "Projects" }] }),
      );
      await page.route(path + "/" + id, (r) =>
        r.fulfill({ json: { ...table, fields, name: "Projects" } }),
      );
      await page.route(path + "/" + id + "/records?*", (r) =>
        r.fulfill({ json: { records: rows, next_cursor: null } }),
      );
      await page
        .getByRole("button", { name: "Reload table", exact: true })
        .click();
      const grid = page.locator(".studio-scroll");
      const first = grid.locator("tbody tr").first().locator("td").first();
      await expect(first).toHaveText("Archive restoration");
      await expect(
        page.getByRole("button", { name: "Open navigation" }),
      ).toHaveCount(width <= 800 ? 1 : 0);
      const check = async () =>
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      await check();
      const skip = page.getByRole("button", { name: "Skip record grid" });
      await skip.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".grid-end")).toBeFocused();
      const x = (await first.boundingBox())!.x;
      await first.press("End");
      const last = grid
        .locator("tbody tr")
        .first()
        .locator("td")
        .nth(fields.length - 1);
      await expect(last).toBeFocused();
      expect(
        await last.evaluate((cell) => {
          const b = cell.getBoundingClientRect();
          return cell.contains(
            document.elementFromPoint(
              b.left + b.width / 2,
              b.top + b.height / 2,
            ),
          );
        }),
      ).toBe(true);
      if (await grid.evaluate((n) => n.clientWidth >= 640))
        expect(Math.abs((await first.boundingBox())!.x - x)).toBeLessThan(2);
      await last.press("Home");
      await expect(first).toBeFocused();
      await first.press("Enter");
      const input = first.locator("input");
      await input.fill("Draft title");
      await input.press("Escape");
      await expect(first).toHaveText("Archive restoration");
      await grid.evaluate((n) => (n.scrollLeft = 0));
      await page
        .getByRole("button", { name: "Open record 1", exact: true })
        .click();
      const drawer = page.locator(".record-drawer");
      await expect(drawer).toBeVisible();
      await check();
      expect(await drawer.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(
        true,
      );
      expect(await drawer.evaluate((n) => n.matches(":modal"))).toBe(
        width <= 1100,
      );
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(
        scan.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
      await page.screenshot({
        path: info.outputPath("drawer-" + width + ".png"),
      });
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Open record 1", exact: true }),
      ).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: info.outputPath("grid-" + width + ".png"),
      });
    },
  );
}

test("forced colors preserve keyboard focus after section changes", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await goToPage(page, "Tables");
  const cell = page.locator(".studio-grid td").first();
  await cell.focus();
  await expect(cell).toHaveCSS("outline-style", "solid");
  await expect(page).toHaveTitle("Tables · Arcavin");
});

test("drawer retains field focus and draft when resizing across layout boundaries", async ({
  page,
}) => {
  const open = page.getByRole("button", { name: "Open record 1", exact: true });
  await open.press("Enter");
  const input = page.getByLabel("Exact monthly budget");
  await input.fill("256");
  for (const width of [768, 320, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await expect
      .poll(() =>
        page
          .locator(".record-drawer")
          .evaluate((node) => node.matches(":modal")),
      )
      .toBe(width <= 1100);
    await expect(input).toHaveValue("256");
    await expect(input).toBeFocused();
  }
  page.once("dialog", async (d) => {
    await d.accept();
  });
  await input.press("Escape");
  await expect(open).toBeFocused();
});

test("interface builder respects view projection, saves references and clears revoked data", async ({
  page,
}, testInfo) => {
  const base = `**/api/v1/workspaces/${ws}/views`;
  const name = "55555555-5555-4555-8555-555555555555";
  const privateId = "66666666-6666-4666-8666-666666666666";
  let title = "Project";
  let allowed = true;
  const requests: string[] = [];
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Active projects" }] }),
  );
  await page.route(base + "/" + id + "*", (r) => {
    requests.push(r.request().method());
    if (!allowed) return r.fulfill({ status: 403, json: {} });
    const after = new URL(r.request().url()).searchParams.has("after");
    return r.fulfill({
      json: {
        fields: [
          { id: name, name: title, kind: "text" },
          { ...table.fields[0], name: "Budget" },
          { id: privateId, name: "Restricted", kind: "text" },
        ],
        layout: { hidden: [privateId], filters: [], sorts: [], group: null },
        needs_repair: false,
        version: 1,
        table_id: id,
        page: {
          records: (after
            ? ["Archive"]
            : ["Garden plan", "Lighting", "Workshop"]
          ).map((label, i) => ({
            id: String(i),
            values: {
              [name]: label,
              [field]: String(250 + i * 75),
              [privateId]: "Never display",
            },
          })),
          next_cursor: after ? null : "more",
        },
      },
    });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.route(base + "/" + id + "/interfaces", (r) =>
    r.fulfill({ json: [] }),
  );
  await button("Interfaces").click();
  const records = page.getByRole("list", { name: "Interface records" });
  await expect(records).toContainText("Garden plan");
  await button("Customize").click();
  await expect(page.getByText("Restricted")).toHaveCount(0);
  await expect(records).not.toContainText("Never display");
  await expect(page.getByLabel("Record title").locator("option")).toHaveCount(
    2,
  );
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.screenshot({
      path: testInfo.outputPath("interfaces-" + width + ".png"),
      fullPage: false,
    });
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(result.violations.map((v) => v.id)).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("List").click();
  await page.getByLabel("Record title").selectOption(field);
  await page.getByRole("checkbox", { name: "Project" }).uncheck();
  await expect(records).not.toContainText("Garden plan");
  expect(
    await page.evaluate(
      (k) => JSON.parse(localStorage.getItem(k)!),
      `arcavin.interface.v1.${ws}.${recordId}.${id}`,
    ),
  ).toEqual({ mode: "list", title: field, details: [] });
  await button("Done").click();
  await goToPage(page, "Views");
  title = "Renamed project";
  await button("Interfaces").click();
  await expect(records).toHaveAttribute("data-mode", "list");
  await expect(records.getByRole("heading").first()).toHaveText("250");
  await button("Customize").click();
  await page.getByRole("checkbox", { name: title }).check();
  await button("Next page").click();
  await expect(records).toContainText("Archive");
  await button("First page").click();
  await expect(records).toContainText("Garden plan");
  allowed = false;
  await expect(page.getByRole("alert")).toContainText("Unable to open", {
    timeout: 11000,
  });
  await expect(records).toHaveCount(0);
  expect(new Set(requests)).toEqual(new Set(["GET"]));
});

test("interface builder loads private history without changing the browser layout", async ({
  page,
}, testInfo) => {
  const base = `**/api/v1/workspaces/${ws}/views`;
  const layout = { mode: "list", title: field, details: [] };
  const latest = {
    id,
    name: "Current estimates",
    layout,
    version: 3,
    saved_at: "2026-01-21T12:00:00Z",
  };
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Planning" }] }),
  );
  await page.route(base + "/" + id, (r) =>
    r.fulfill({
      json: {
        fields: table.fields,
        layout: { hidden: [] },
        page: { records: [record] },
      },
    }),
  );
  const path = base + "/" + id + "/interfaces";
  await page.route(path, (r) => r.fulfill({ json: [latest] }));
  await page.route(path + "/" + id, (r) =>
    r.fulfill({
      json: [
        latest,
        { ...latest, version: 2, layout: null },
        {
          ...latest,
          version: 1,
          name: "Original estimates",
          layout: { ...layout, mode: "cards" },
        },
      ],
    }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Interfaces").click();
  await page
    .getByRole("combobox", { name: "Layout", exact: true })
    .selectOption(id);
  await button("History").click();
  await expect(button("Load v2")).toHaveCount(0);
  await expect(page.getByText("Fields unavailable")).toBeVisible();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(button("Load v1")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath("drafts-" + width + ".png"),
    });
  }
  await button("Load v1").click();
  await expect(page.getByLabel("Draft name")).toHaveValue("Original estimates");
  await expect(button("Save version")).toBeEnabled();
  await expect(
    page.getByRole("list", { name: "Interface records" }),
  ).toHaveAttribute("data-mode", "cards");
  expect(
    await page.evaluate(
      (k) => localStorage.getItem(k),
      `arcavin.interface.v1.${ws}.${recordId}.${id}`,
    ),
  ).toBeNull();
  await page.route(
    base + "/" + id,
    (r) => r.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await expect(page.getByRole("alert")).toContainText(
    "Connection interrupted",
    { timeout: 11000 },
  );
  await expect(
    page.getByRole("list", { name: "Interface records" }),
  ).toHaveCount(0);
  await button("Retry from start").click();
  await expect(page.getByLabel("Draft name")).toBeVisible();
  page.once("dialog", (d) => d.dismiss());
  await button("Go to Views").click();
  await expect(page.getByLabel("Draft name")).toHaveValue("Original estimates");
});

test("interface builder previews summaries across pages and drops failed results", async ({
  page,
}, info) => {
  const base = `**/api/v1/workspaces/${ws}/views`;
  const endpoint = base + "/" + id;
  const fields = [
    { name: "Stage", id: "stage", kind: "text" },
    { name: "Estimate", id: "estimate", kind: "formula" },
  ];
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Active projects" }] }),
  );
  await page.route(endpoint + "*", (r) =>
    r.fulfill({
      json: {
        version: 2,
        fields,
        layout: { hidden: [], filters: [], sorts: [], group: null },
        page: {
          records: [
            { id: recordId, values: { stage: "Planning", estimate: "120" } },
          ],
          next_cursor: "next",
        },
      },
    }),
  );
  await page.route(endpoint + "/interfaces", (r) => r.fulfill({ json: [] }));
  let fail = false;
  await page.route(endpoint + "/dashboard/export", (r) => {
    const body = r.request().postDataJSON();
    expect(body.dashboard.expected_version).toBe(2);
    if (fail) return r.fulfill({ status: 403, json: {} });
    return r.fulfill({
      json: {
        charts: [],
        summaries: body.blocks.map((block: any) => ({
          records: 156,
          included: 156,
          errors: 0,
          other: 0,
          value: block.kind === "sum" ? "24980.75" : "156",
          bars: [
            { label: "Planning", count: 94 },
            { label: "In progress", count: 62 },
          ],
        })),
      },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Interfaces");
  await click("Customize");
  await click("Add summary");
  await click("Add summary");
  await page.getByLabel("Block 2 type").selectOption("sum");
  await click("Add summary");
  await page.getByLabel("Block 3 type").selectOption("bars");
  const grid = page.locator(".summary-grid");
  await expect(grid).toContainText("24980.75");
  await expect(grid).toContainText("94");
  await click("Done");
  await grid.screenshot({ path: info.outputPath("summaries.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(grid).toBeVisible();
  expect(
    await grid.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await goToPage(page, "Views");
  await click("Interfaces");
  await expect(grid).toContainText("24980.75");
  fail = true;
  await click("Customize");
  await click("Move block 2 up");
  await expect(page.getByText(/Dashboard unavailable/)).toBeVisible();
  await expect(grid).toHaveCount(0);
});

test("interface builder visual page supports placement, ordering and responsive previews", async ({
  page,
}, testInfo) => {
  // Two full accessibility scans can exceed the default WebKit test budget.
  test.slow(
    testInfo.project.name === "webkit",
    "Audit desktop and phone layouts",
  );
  const base = `**/api/v1/workspaces/${ws}/views`;
  const schema = ["Project", "Stage", "Coordinator", "Budget", "Location"].map(
    (name, i) => ({ id: "field-" + i, name, kind: "text" }),
  );
  const data = [
    [
      "Courtyard renovation",
      "In progress",
      "Leah Rivera",
      "$4,500",
      "East garden",
    ],
    ["Reading room", "Planning", "Eli Chen", "$2,750", "Main floor"],
    ["Workshop benches", "In review", "Ari Park", "$1,800", "North wing"],
    ["Community atlas", "Planning", "Leah Rivera", "$1,200", "Library"],
  ];
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Active projects" }] }),
  );
  await page.route(base + "/" + id, (r) =>
    r.fulfill({
      json: {
        fields: schema,
        layout: { hidden: [], filters: [], sorts: [], group: null },
        page: {
          records: data.map((values, i) => ({
            id: String(i),
            values: Object.fromEntries(values.map((v, k) => ["field-" + k, v])),
          })),
        },
      },
    }),
  );
  await page.route(base + "/" + id + "/interfaces", (r) =>
    r.fulfill({ json: [] }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const detail = page.locator(".pb-detail");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await button("Interfaces").click();
  await button("Customize").click();
  for (const name of ["Coordinator", "Budget", "Location"])
    await page.getByRole("checkbox", { name }).uncheck();
  await button("Add record details").click();
  await page.getByLabel("Section heading").fill("Overview");
  await page
    .getByRole("combobox", { name: "Columns", exact: true })
    .selectOption("2");
  await button("Move Location up").click();
  await expect(detail.locator("dt")).toHaveText([
    "Project",
    "Stage",
    "Coordinator",
    "Location",
    "Budget",
  ]);
  await button("+ Add section").click();
  await page.getByLabel("Section heading").fill("Resources");
  await button("Edit section 1").click();
  await expect(page.getByLabel("Section heading")).toBeFocused();
  await expect(page.getByLabel("Section heading")).toHaveValue("Overview");
  if (testInfo.project.name === "chromium") {
    await button("Resources (0)").evaluate((el) =>
      el.scrollIntoView({ block: "start" }),
    );
    await page
      .locator(".pb-field")
      .filter({ hasText: "Budget" })
      .dragTo(button("Resources (0)"), {
        sourcePosition: { x: 10, y: 10 },
        timeout: 8000,
      });
    await expect(detail.locator("section").last()).toContainText("$4,500");
    await page.getByLabel("Place Budget").selectOption("0");
  }
  await page.getByLabel("Place Budget").selectOption("1");
  await expect(detail.locator("section").last()).toContainText("$4,500");
  await button("Move Resources up").click();
  await expect(detail.locator("h4")).toContainText(["Resources", "Overview"]);
  await button("Reading room").click();
  await expect(detail).toContainText("Eli Chen");
  await expect(detail).toContainText("$2,750");
  await page.getByLabel("Panel position").selectOption("left");
  const collection = page.locator(".pb-collection");
  expect((await detail.boundingBox())!.x).toBeLessThan(
    (await collection.boundingBox())!.x,
  );
  await page.getByLabel("Panel position").selectOption("right");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("page-desktop.png") });
  await button("Phone").click();
  expect((await detail.boundingBox())!.y).toBeGreaterThan(
    (await collection.boundingBox())!.y,
  );
  expect((await detail.boundingBox())!.width).toBeLessThanOrEqual(375);
  await button("Tablet").click();
  await expect(page.locator(".pb-viewport")).toHaveAttribute(
    "data-size",
    "tablet",
  );
  await button("Fit").click();
  await page.getByLabel("Panel position").selectOption("below");
  expect((await detail.boundingBox())!.y).toBeGreaterThan(
    (await collection.boundingBox())!.y,
  );
  await page.getByLabel("Panel position").selectOption("right");
  await button("Done").click();
  await goToPage(page, "Views");
  await button("Interfaces").click();
  await expect(detail.locator("h4")).toHaveText(["Resources", "Overview"]);
  await button("Customize").click();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  }
  await button("Done").click();
  await button("Reading room").click();
  await expect(detail).toContainText("Eli Chen");
  await detail.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await page.screenshot({ path: testInfo.outputPath("page-phone.png") });
  await button("Back to records").click();
  await expect(button("Reading room")).toBeFocused();
});

test("interface builder scopes linked collections to selected records and self relationship roles", async ({
  page,
}, testInfo) => {
  const root = `**/api/v1/workspaces/${ws}`;
  const uuid = (n: number) =>
    "aaaaaaaa-aaaa-4aaa-8aaa-" + String(n).padStart(12, "0");
  const name = {
    id: field,
    name: "Name",
    version: 1,
    kind: "text",
    options: [],
  };
  const hidden = { ...name, id: uuid(10), name: "Restricted" };
  const row = (n: number, label: string) => ({
    id: uuid(n),
    revision: 1,
    values: { [field]: label, [hidden.id]: "Private field" },
  });
  const rows = [row(1, "Main office"), row(2, "Workshop")];
  const view = uuid(3),
    relation = uuid(4);
  let revoked = false;
  await page.route(root + "/views", (r) =>
    r.fulfill({ json: [{ id: view, name: "Facilities" }] }),
  );
  await page.route(root + "/views/" + view, (r) =>
    r.fulfill({
      json: {
        table_id: id,
        fields: [name, hidden],
        layout: { hidden: [hidden.id], filters: [], sorts: [] },
        page: { records: rows, next_cursor: null },
      },
    }),
  );
  await page.route(root + "/views/" + view + "/interfaces", (r) =>
    r.fulfill({ json: [] }),
  );
  await page.route(root + "/tables/" + id, (r) =>
    r.fulfill({ json: { ...table, fields: [name, hidden] } }),
  );
  await page.route(root + "/relationships/graph", (r) =>
    r.fulfill({
      json: {
        occurrences: ["Building", "Room"].map((name, n) => ({
          id: uuid(5 + n),
          name,
          table_id: id,
          version: 1,
          x: 0,
          y: 0,
        })),
        relationships: revoked
          ? []
          : [
              {
                id: relation,
                name: "Contains",
                parent_occurrence: uuid(5),
                child_occurrence: uuid(6),
                parent_table: id,
                child_table: id,
                version: 1,
                kind: "platform",
                cardinality: "one_to_many",
                parent_key: "record_id",
                delete_behavior: "restrict",
                child_field: null,
              },
            ],
      },
    }),
  );
  await page.route(root + "/relationships/" + relation + "/query", (r) => {
    const q = r.request().postDataJSON();
    const records =
      q.direction === "parent"
        ? q.record_id === uuid(7)
          ? [rows[0]]
          : []
        : q.record_id === uuid(1)
          ? q.after
            ? [row(9, "Kitchen")]
            : [row(7, "Library"), row(8, "Studio")]
          : [];
    return r.fulfill({
      json: {
        records,
        next_cursor: !q.after && records.length === 2 ? uuid(8) : null,
      },
    });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 1440, height: 950 });
  await button("Interfaces").click();
  await button("Customize").click();
  await button("Add record details").click();
  const choose = page.getByLabel("Add collection");
  await choose.selectOption(relation + ":children");
  await choose.selectOption(relation + ":parent");
  await button("Done").click();
  const children = page.getByRole("region", { name: /Building → Room/ });
  await expect(children).toContainText("Library");
  await expect(
    page.getByRole("region", { name: /Room → Building/ }),
  ).toContainText("No linked records");
  await children.getByLabel("Filter this page").fill("lib");
  await expect(children.locator(".linked-entry")).toHaveCount(1);
  await children.locator(".linked-entry").click();
  await expect(children).not.toContainText("Private field");
  await children
    .getByLabel("Explore from Room")
    .selectOption(relation + ":parent");
  await expect(children.locator(".linked-entry")).toContainText("Main office");
  await button("Return to details").click();
  await button("← Back to Room").click();
  await expect(children.locator(".linked-entry")).toBeFocused();
  await button("Next linked page").click();
  await expect(children).toContainText("Kitchen");
  await button("Workshop").click();
  await expect(children).toContainText("No linked records");
  await expect(children).not.toContainText("Kitchen");
  await button("Main office").click();
  await expect(children).toContainText("Library");
  await button("Customize").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("linked-collections.png"),
  });
  await button("Done").click();
  await goToPage(page, "Views");
  await button("Interfaces").click();
  await expect(children).toContainText("Library");
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations.map((v) => v.id)).toEqual([]);
  revoked = true;
  await expect(children).toHaveCount(0, { timeout: 13000 });
  await expect(page.locator(".linked-list").first()).toContainText(
    "unavailable",
  );
});

test("interface builder creates in context and reviews conflicts without losing edits", async ({
  page,
}, testInfo) => {
  const endpoint = `**/api/v1/workspaces/${ws}/views`;
  const view = "55555555-5555-4555-8555-555555555555";
  const name = {
    id: field,
    kind: "text",
    name: "Project",
    options: [],
    version: 1,
  };
  const fields = [
    name,
    { ...name, id: id, name: "Status" },
    { ...name, id: ws, name: "Team" },
    { ...name, id: view, name: "Hidden" },
    { ...name, id: recordId, name: "Restricted", read_only: true },
  ];
  const row = {
    id: recordId,
    revision: 1,
    values: { [field]: "Library", [id]: "Active", [ws]: "North" },
  };
  await page.route(endpoint, (r) =>
    r.fulfill({ json: [{ id: view, name: "Active projects" }] }),
  );
  await page.route(endpoint + "/" + view + "/interfaces", (r) =>
    r.fulfill({ json: [] }),
  );
  await page.route(endpoint + "/" + view, (r) =>
    r.fulfill({
      json: {
        table_id: id,
        version: 4,
        layout: { hidden: [view], group: ws, filters: [], sorts: [] },
        fields,
        defaults: { [id]: "Active", [view]: "Never display" },
        can_create: true,
        page: { records: [row], next_cursor: null },
      },
    }),
  );
  let attempts = 0,
    receipt = "";
  await page.route(endpoint + "/" + view + "/records", async (r) => {
    const body = r.request().postDataJSON();
    expect(body.expected_version).toBe(4);
    expect(body.values).toEqual({
      [field]: "Park",
      [id]: "Active",
      [ws]: "North",
    });
    if (!receipt) {
      receipt = body.request_id;
      await r.abort("connectionreset");
      return;
    }
    expect(body.request_id).toBe(receipt);
    await r.fulfill({ json: row, status: 201 });
  });
  await page.route(
    endpoint + "/" + view + "/records/" + recordId,
    async (r) => {
      const body = r.request().postDataJSON();
      expect(body.values).toEqual({ [field]: "City library" });
      expect(body.expected_revision).toBe(row.revision);
      if (!attempts++) {
        row.revision = 2;
        row.values[ws] = "South";
        await r.fulfill({ status: 409, json: {} });
      } else {
        row.revision = 3;
        row.values[field] = "City library";
        await r.fulfill({ json: row });
      }
    },
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Interfaces").click();
  await button("Customize").click();
  await button("Add record details").click();
  await button("Done").click();
  await button("Add to group").click();
  const modal = page.getByRole("dialog");
  const input = (label: string) =>
    modal.getByRole("textbox", { name: new RegExp("^" + label) });
  await expect(input("Team")).toHaveValue("North");
  await expect(input("Status")).toHaveValue("Active");
  await expect(input("Restricted")).toHaveCount(0);
  await expect(input("Hidden")).toHaveCount(0);
  await input("Project").fill("Park");
  await page.screenshot({ path: testInfo.outputPath("context-form.png") });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  await button("Create record").click();
  await expect(modal).toContainText("Retry unchanged");
  await button("Create record").click();
  await expect(modal).toHaveCount(0);
  await button("Edit record").click();
  await input("Project").fill("City library");
  await button("Save record").click();
  await expect(modal).toContainText("Review revision 2");
  await expect(input("Project")).toHaveValue("City library");
  await expect(button("Save record")).toBeDisabled();
  await button("Keep my edits on revision 2").click();
  await expect(input("Team")).toHaveValue("South");
  await expect(input("Project")).toHaveValue("City library");
  await button("Save record").click();
  await expect(modal).toHaveCount(0);
  await expect(
    page.getByRole("list", { name: "Interface records" }),
  ).toContainText("City library");
  expect(attempts).toBe(2);
});

async function mockSource(page: import("@playwright/test").Page) {
  // Wait for the dataset list to finish positioning the navigation buttons.
  await expect(
    page.getByRole("button", { name: "Open record 1" }),
  ).toBeVisible();
  await page.route("**/datasets", (r) =>
    r.fulfill({ json: [{ id: ws, name: "Planning" }] }),
  );
  const now = new Date().toISOString();
  await page.route("**/agents", (r) =>
    r.fulfill({
      json: [
        {
          id: field,
          name: "Warehouse",
          certificate_sha256: "a".repeat(64),
          version: 1,
          enrolled_at: now,
          last_seen_at: now,
        },
      ],
    }),
  );
  await page.route("**/sources", (r) =>
    r.fulfill({
      json: [
        {
          id,
          agent_id: field,
          name: "Stock",
          local_name: "stock",
          connector: "postgresql",
          registration: "manual",
          version: 1,
          enabled: true,
          capabilities: [],
        },
      ],
    }),
  );
}
test("source catalog filters by agent and schema, pages and only imports compatible selections", async ({
  page,
}, testInfo) => {
  await mockSource(page);
  let after: unknown;
  const job = { id: recordId, source_id: id };
  await page.route("**/sources/*/requests", (r) => {
    after = r.request().postDataJSON().operation;
    return r.fulfill({ json: { ...job, status: "queued" } });
  });
  const first = { schema: "public", table: "items" };
  await page.route("**/source-jobs/*", (r) => {
    const more = (after as { operation: string }).operation === "discover_more";
    return r.fulfill({
      json: {
        ...job,
        status: "complete",
        output: {
          kind: "discovery",
          next_table: more ? undefined : first,
          tables: [
            {
              table: more ? { schema: "reports", table: "stock" } : first,
              readable: more,
              columns: [
                {
                  name: more ? "stock_id" : "id",
                  primary_key: true,
                  data_type: more ? "int4" : "text",
                  nullable: false,
                },
              ],
            },
          ],
        },
      },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sources");
  await click("Agents");
  await click("View connections");
  await expect(page.getByLabel("Filter by agent")).toHaveValue(field);
  await click("Test connection");
  await click("public.items");
  await expect(
    page.getByText(/Requires a single UUID or integer/),
  ).toBeVisible();
  const create = page.getByRole("button", {
    name: "Create mirror",
    exact: true,
  });
  await expect(create).toBeDisabled();
  await click("Load more tables");
  await expect(page.getByText("2 of 2 loaded tables")).toBeVisible();
  expect(after).toEqual({ operation: "discover_more", after: first });
  await page.getByLabel("Filter by schema").selectOption("reports");
  await page.getByLabel("Search loaded tables").fill("STOCK_ID");
  await expect(page.getByRole("button", { name: "public.items" })).toHaveCount(
    0,
  );
  await click("reports.stock");
  await expect(create).toBeEnabled();
  await expect(page.getByLabel("Mirror name")).toHaveValue("stock");
  await page.getByLabel("Ready only").check();
  await page.getByLabel("Filter by schema").selectOption("");
  await page.getByLabel("Search loaded tables").fill("");
  await expect(page.getByText("1 of 2 loaded tables")).toBeVisible();
  await page.getByLabel("Ready only").uncheck();
  await page.setViewportSize({ width: 1400, height: 1200 });
  await page
    .getByRole("button", { name: "Connections", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("catalog.png") });
  await page.setViewportSize({ width: 375, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);

  await page.getByLabel("Configured source").selectOption("");
  await expect(create).toBeDisabled();
  await expect(page.getByLabel("Mirror name")).toHaveValue("");
});

test("source preview reads on demand, preserves exact values and clears rejected pages", async ({
  page,
}, testInfo) => {
  await mockSource(page);
  const job = { id: recordId, source_id: id },
    table = { schema: "public", table: "stock" };
  const columns = ["id", "amount", "notes", "category"].map((name, i) => ({
    name,
    primary_key: i === 0,
    nullable: i !== 0,
    data_type: ["uuid", "numeric", "text", "text"][i],
  }));
  const readOps: unknown[] = [];
  let mode = "discovery";
  const row = {
    id: field,
    amount: "9007199254740993.123456789012345678",
    notes: null,
    category: "",
  };
  await page.route("**/sources/*/requests", (r) => {
    const op = r.request().postDataJSON().operation;
    if (op.operation === "read") readOps.push(op);
    return r.fulfill({ json: { ...job, status: "queued" } });
  });
  await page.route("**/source-jobs/*", (r) => {
    if (mode === "denied")
      return r.fulfill({ status: 403, json: { message: "Denied" } });
    const output =
      mode === "discovery"
        ? { kind: "discovery", tables: [{ table, readable: true, columns }] }
        : mode === "error"
          ? { kind: "error", code: "result_too_large" }
          : {
              kind: "records",
              table: mode === "other" ? { ...table, table: "other" } : table,
              primary_key: "id",
              rows:
                mode === "empty"
                  ? []
                  : mode === "next"
                    ? [
                        {
                          ...row,
                          id: recordId,
                          amount: "52.00",
                          notes: "Last delivery",
                          category: "Stock",
                        },
                      ]
                    : [
                        ...Array.from({ length: 9 }, (_, i) => ({
                          id: `00000000-0000-4000-8000-00000000000${i + 1}`,
                          amount: `${(i + 1) * 35}.00`,
                          notes: ["Awaiting receipt", "Checked", "In transit"][
                            i % 3
                          ],
                          category: ["Tools", "Samples", "Supplies"][i % 3],
                        })),
                        row,
                      ],
              next_cursor: mode === "next" ? null : field,
            };
    return r.fulfill({ json: { ...job, status: "complete", output } });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sources");
  await click("Test connection");
  await click("public.stock");
  await page.getByLabel("Mirror name").fill("Draft name");
  expect(readOps).toHaveLength(0);
  mode = "rows";
  await click("Preview rows");
  const preview = page.getByRole("dialog", { name: "public.stock" });
  await expect(preview.getByRole("cell", { name: row.amount })).toBeVisible();
  expect(readOps).toEqual([
    { operation: "read", table, after: null, limit: 10, columns },
  ]);
  await expect(preview.getByText("NULL", { exact: true })).toBeVisible();
  await expect(preview.getByText("Empty string")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("preview.png") });
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  mode = "next";
  await click("Next page");
  await expect(preview.getByText("Last delivery")).toBeVisible();
  await expect(preview.getByText(/Row 11/)).toBeVisible();
  await expect(preview.getByText(row.amount)).toHaveCount(0);
  mode = "rows";
  await click("First page");
  await expect(preview.getByText(row.amount)).toBeVisible();
  mode = "other";
  await click("Next page");
  await expect(preview.getByRole("alert")).toContainText("differs");
  expect(readOps[1]).toMatchObject({ after: field });
  await expect(page.getByText(row.amount)).toHaveCount(0);
  mode = "error";
  await click("Retry preview");
  await expect(preview.getByRole("alert")).toContainText("size limits");
  mode = "empty";
  await click("First page");
  await expect(preview).toContainText("This table is empty.");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(page.getByLabel("Mirror name")).toHaveValue("Draft name");
  mode = "denied";
  await click("Preview rows");
  await expect(page.getByText(/Source access changed/)).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(page.getByText(row.amount)).toHaveCount(0);
});

test("source catalog maps selected columns and sends only those fields to preview and sync", async ({
  page,
}, testInfo) => {
  await mockSource(page);
  const table = { schema: "public", table: "inventory" };
  const columns = [
    "id",
    "item_name",
    "unit_price",
    "supplier_notes",
    "image_data",
  ].map((name, i) => ({
    name,
    data_type: ["int8", "text", "numeric", "text", "bytea"][i],
    primary_key: i === 0,
    nullable: i > 0,
  }));
  const job = { id: recordId, source_id: id };
  let op: { operation: string; columns?: unknown[] };
  await page.route("**/datasets", (r) =>
    r.fulfill({
      json: [
        { id: ws, name: "Planning" },
        { id: field, name: "Reporting" },
      ],
    }),
  );
  await page.route("**/sources/*/requests", (r) => {
    op = r.request().postDataJSON().operation;
    return r.fulfill({ json: { ...job, status: "queued" } });
  });
  await page.route("**/source-jobs/*", (r) =>
    r.fulfill({
      json: {
        ...job,
        status: "complete",
        output:
          op.operation === "discover"
            ? {
                kind: "discovery",
                tables: [
                  {
                    table,
                    columns,
                    readable: false,
                    unsupported_columns: ["image_data"],
                  },
                ],
              }
            : {
                kind: "records",
                primary_key: "id",
                table,
                rows: [{ id: "1", item_name: "Desk", unit_price: "21.50" }],
              },
      },
    }),
  );
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sources");
  await click("Test connection");
  await click("public.inventory");
  await expect(page.getByLabel("Include id", { exact: true })).toBeDisabled();
  await click("Key only");
  await expect(page.getByText("1 of 5 selected")).toBeVisible();
  await click("Select all");
  await expect(page.getByLabel("Include image_data")).toBeDisabled();
  await expect(page.getByLabel("Include image_data")).not.toBeChecked();
  await page.getByLabel("Include supplier_notes").uncheck();
  await expect(page.getByLabel("Field name for supplier_notes")).toBeDisabled();
  const name = page.getByLabel("Field name for item_name");
  await name.fill(" ID ");
  await expect(page.getByRole("alert")).toContainText("unique");
  await expect(
    page.getByRole("button", { name: "Create mirror", exact: true }),
  ).toBeDisabled();
  await name.fill("Item");
  await page.getByLabel("Field name for unit_price").fill("Unit price");
  await page.getByLabel("Field name for id").fill("Stock ID");
  await page.getByLabel("Mirror name").fill("Inventory");
  await page.getByLabel("Destination dataset").selectOption(field);
  await page.setViewportSize({ width: 1440, height: 1480 });
  await page.screenshot({ path: testInfo.outputPath("mapping.png") });
  await click("Preview rows");
  await expect(page.getByRole("cell", { name: "Desk" })).toBeVisible();
  expect(op!.columns).toEqual(columns.slice(0, 3));
  await click("Close preview");
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  await page.route("**/mirrors", (r) =>
    r.fulfill({ status: 409, json: { message: "Conflict" } }),
  );
  const post = page.waitForRequest("**/mirrors");
  await click("Create mirror");
  expect((await post).postDataJSON()).toMatchObject({
    source_id: id,
    dataset_id: field,
    source_table: table,
    incremental: true,
    interval_minutes: null,
    columns: columns.slice(0, 3).map((source, i) => ({
      source,
      name: ["Stock ID", "Item", "Unit price"][i],
    })),
  });
  await expect(name).toHaveValue("Item");
});

test("source catalog reviews multi-table relationships and honors excluded keys", async ({
  page,
}, testInfo) => {
  await mockSource(page);
  const parent = { schema: "public", table: "products" },
    child = { schema: "public", table: "orders" };
  const column = (name: string) => ({
    name,
    data_type: name === "name" ? "text" : "int8",
    nullable: name !== "id",
    primary_key: name === "id",
  });
  const tables = [
    { table: parent, readable: true, columns: ["id", "name"].map(column) },
    {
      table: child,
      readable: true,
      columns: ["id", "product_id", "quantity"].map(column),
    },
  ];
  const edge = {
    parent,
    child,
    parent_column: "id",
    child_column: "product_id",
  };
  let action = "";
  const job = { id: recordId, source_id: id };
  await page.route("**/sources/*/requests", (r) => {
    const op = r.request().postDataJSON().operation;
    action = op.operation;
    if (action === "relationships") expect(op.tables).toEqual([parent, child]);
    return r.fulfill({ json: { ...job, status: "pending" } });
  });
  await page.route("**/source-jobs/*", (r) =>
    r.fulfill({
      json: {
        ...job,
        status: "complete",
        output:
          action === "discover"
            ? { kind: "discovery", tables }
            : { kind: "relationships", tables, foreign_keys: [edge] },
      },
    }),
  );
  let submission: any;
  await page.route("**/mirrors/batch", (r) => {
    submission = r.request().postDataJSON();
    return r.fulfill({
      json: { table_ids: [field, recordId], relationship_ids: [ws] },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sources");
  await click("Test connection");
  await click("Multiple tables");
  const picker = page.locator(".catalog-list");
  const select = (name: string) =>
    picker.getByRole("button", { name, exact: true }).click();
  await select("public.products");
  await expect(
    page.getByRole("button", { name: "Discover relationships" }),
  ).toBeDisabled();
  await select("public.orders");
  await page.getByLabel("Mirror name").fill("Products");
  await page
    .getByRole("group", { name: "Configure tables" })
    .getByRole("button", { name: "public.orders" })
    .click();
  await page.getByLabel("Mirror name").fill("Orders");
  await page.getByLabel("Field name for product_id").fill("Product");
  await click("Discover relationships");
  const key = page.getByRole("checkbox", { name: /public.orders.product_id/ });
  await expect(key).toBeChecked();
  await page.getByLabel("Include product_id").uncheck();
  await expect(key).toBeDisabled();
  await expect(key).not.toBeChecked();
  await page.getByLabel("Include product_id").check();
  await key.uncheck();
  await expect(page.getByText(/0 of 1 selected/)).toBeVisible();
  await click("Refresh relationships");
  await expect(key).toBeVisible();
  await expect(key).not.toBeChecked();
  await key.check();
  await page.setViewportSize({ width: 1440, height: 1650 });
  await page.screenshot({ path: testInfo.outputPath("batch.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  await click("Import 2 tables");
  await expect(page.getByText(/2 mirrors created/)).toBeVisible();
  expect(submission).toMatchObject({
    source_id: id,
    discovery_id: recordId,
    relationships: [edge],
    tables: [{ name: "Products" }, { name: "Orders" }],
  });
  expect(submission.tables[1].columns[1].name).toBe("Product");
});

test("mirror schema blocks drift and reviews new columns with an existing peer", async ({
  page,
}, info) => {
  const root = path + "/" + id;
  const ref = { schema: "public", table: "inventory" },
    child = { schema: "public", table: "orders" };
  const mirror = {
    source_id: ws,
    source_table: ref,
    enabled: true,
    version: 2,
    state: "published",
    incremental: true,
  };
  const pk = {
    name: "id",
    data_type: "int8",
    primary_key: true,
    nullable: false,
  };
  const label = { ...pk, name: "label", data_type: "text", primary_key: false };
  const category = { ...label, name: "category", nullable: true };
  const schema = { table: ref, columns: [pk, label], readable: true };
  const peer = {
    table: child,
    columns: [pk, { ...pk, name: "item_id", primary_key: false }],
    readable: true,
  };
  const fields = [
    { ...table.fields[0], name: "Item ID", source_column: "id" },
    {
      ...table.fields[0],
      id: recordId,
      name: "Item",
      source_column: "label",
      kind: "text",
    },
  ];
  const edge = {
    child,
    parent: ref,
    child_column: "item_id",
    parent_column: "id",
  };
  let posted: any,
    drift = true,
    pair = false;
  await page.route(root, (r) =>
    r.fulfill({ json: { ...table, name: "Inventory", fields, mirror } }),
  );
  await page.route(root + "/sync/runs", (r) => r.fulfill({ json: [] }));
  await page.route(root + "/sync/schema", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: {
          schema,
          links: [],
          peers: [{ name: "Orders", id: recordId, schema: peer }],
        },
      });
    posted = r.request().postDataJSON();
    return r.fulfill({ json: { ...mirror, version: 3, state: "queued" } });
  });
  await page.route("**/sources/*/requests", (r) => {
    pair = r.request().postDataJSON().operation.tables.length === 2;
    const current = {
      ...schema,
      columns: drift ? [pk] : [pk, label, category],
    };
    return r.fulfill({
      json: {
        id: field,
        source_id: ws,
        status: "complete",
        output: {
          kind: "relationships",
          tables: pair ? [current, peer] : [current],
          foreign_keys: pair ? [edge] : [],
        },
      },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Reload table");
  await page
    .getByText("Sync settings and run history", { exact: true })
    .click();
  await click("Review source schema");
  await expect(page.getByText("inventory.label is missing.")).toBeVisible();
  await expect(page.getByLabel("Include category")).toHaveCount(0);
  drift = false;
  await click("Refresh review");
  await expect(page.getByLabel("Include label")).toBeDisabled();
  await expect(page.getByLabel("Include category")).not.toBeChecked();
  await page.getByLabel("Include category").check();
  await page.getByLabel("Field name for category").fill("Category");
  await page.getByLabel("Check relationships with").selectOption(recordId);
  await page.getByRole("checkbox", { name: /orders.item_id/ }).check();
  await expect(page.getByLabel("Field name for category")).toHaveValue(
    "Category",
  );
  await page.setViewportSize({ width: 1200, height: 1200 });
  await page
    .locator(".mirror-evolution")
    .screenshot({ path: info.outputPath("schema.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  expect(
    (
      await new AxeBuilder({ page })
        .include(".mirror-evolution")
        .withTags(["wcag2a", "wcag2aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  await click("Apply mapping and sync");
  await expect(
    page.getByText("Mapping saved. Full sync queued."),
  ).toBeVisible();
  expect(posted).toMatchObject({
    peer_id: recordId,
    relationships: [edge],
    expected_table_version: 2,
    expected_version: 2,
    columns: [{ name: "Item ID" }, { name: "Item" }, { name: "Category" }],
  });
});

test("sync health separates blocked and skipped intervals from a failed run", async ({
  page,
}) => {
  await mockSource(page);
  const at = "2026-12-29T08:12:00Z";
  const mirror = {
    source_id: id,
    source_table: { schema: "public", table: "items" },
    version: 3,
    enabled: true,
    incremental: true,
    interval_minutes: 15,
    schedule_transfer: "large",
    published_at: at,
    state: "published",
    next_run_at: new Date(Date.now() + 900000).toISOString(),
  };
  const base = {
    agent_name: "Local agent",
    agent_status: "recent",
    source_name: "Warehouse",
    source_enabled: true,
    latest_run_id: recordId,
    latest_run_at: at,
    schedule_authorization: "durable",
    source_freshness: "unmonitored",
  };
  const blocked = {
    ...mirror,
    last_error: "schedule_baseline_required",
    schedule_check: {
      due_at: at,
      blocked_reason: "schedule_baseline_required",
      missed_intervals: 3,
    },
  };
  await page.route("**/sync/health", (r) =>
    r.fulfill({
      json: [
        { ...base, table_id: id, name: "Parts", mirror: blocked },
        {
          ...base,
          table_id: field,
          name: "Orders",
          latest_error: "query_timeout",
          mirror: { ...blocked, state: "failed" },
        },
        {
          ...base,
          table_id: ws,
          name: "Stock",
          mirror: {
            ...mirror,
            schedule_check: { due_at: at, missed_intervals: 1 },
          },
        },
        {
          ...base,
          table_id: recordId,
          name: "Pending",
          overdue: true,
          mirror: { ...mirror, next_run_at: at },
        },
      ],
    }),
  );
  await page
    .getByRole("button", { name: "Synchronization", exact: true })
    .click();
  const card = (name: string) => page.getByRole("article", { name });
  await expect(card("Parts")).toContainText(
    "Schedule blocked · 3 intervals missed",
  );
  await expect(card("Parts")).toContainText("publish a large full snapshot");
  await expect(card("Parts")).toContainText("Next check");
  await expect(card("Parts")).toContainText("Last publication");
  await expect(card("Parts")).not.toContainText(/failed/i);
  await expect(
    card("Parts").getByRole("button", { name: /Retry/ }),
  ).toHaveCount(0);
  await expect(card("Orders")).toContainText("Schedule blocked");
  await expect(card("Orders")).toContainText(
    "Last run failed · Source query timed out",
  );
  await expect(
    card("Orders").getByRole("button", { name: "Retry sync" }),
  ).toBeVisible();
  await expect(card("Stock")).toContainText("1 interval missed");
  await expect(card("Stock")).not.toContainText(/blocked|failed/i);
  await expect(card("Pending")).toContainText("Schedule overdue");
  await expect(card("Pending")).not.toContainText(/missed|failed/i);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Needs attention · 3" }).click();
  await expect(card("Stock")).toHaveCount(0);
});

test("sync health separates contact, publication and failed runs with guarded recovery", async ({
  page,
}, info) => {
  await mockSource(page);
  const at = "2026-12-29T08:12:00Z";
  const mirror = {
    source_id: id,
    source_table: { schema: "public", table: "inventory" },
    enabled: true,
    incremental: true,
    version: 4,
    state: "failed",
    last_error: "warehouse_conflict",
    published_at: at,
    interval_minutes: 15,
  };
  const failed = {
    table_id: id,
    name: "Inventory",
    dataset_name: "Planning",
    agent_name: "Warehouse",
    agent_status: "recent",
    source_name: "Stock",
    source_enabled: true,
    last_seen_at: at,
    latest_run_at: at,
    schedule_authorization: "durable",
    source_freshness: "fresh",
    max_age_minutes: 35,
    file_modified_at: at,
    latest_run_id: recordId,
    latest_error: mirror.last_error,
    mirror,
  };
  const silent = {
    ...failed,
    table_id: field,
    name: "Orders",
    agent_status: "silent",
    source_freshness: "unknown",
    mirror: {
      ...mirror,
      source_table: { schema: "public", table: "orders" },
      last_error: null,
      state: "published",
    },
  };
  let retry: any;
  await page.route("**/sync/health", (r) =>
    r.fulfill({
      json: [
        retry ? { ...failed, mirror: { ...mirror, state: "queued" } } : failed,
        silent,
        {
          ...silent,
          table_id: ws,
          name: "Catalog",
          agent_status: "recent",
          source_freshness: "stale",
          file_modified_at: "2026-12-29T07:12:00Z",
          mirror: {
            ...silent.mirror,
            source_table: { schema: "main", table: "catalog" },
            next_run_at: new Date(Date.now() + 900000).toISOString(),
          },
        },
        {
          ...silent,
          table_id: recordId,
          name: "Archive",
          mirror: { ...silent.mirror, enabled: false },
        },
      ],
    }),
  );
  await page.route(path + "/" + id + "/sync/runs", (r) =>
    r.fulfill({
      json: [
        {
          id: recordId,
          table_id: id,
          state: "failed",
          created_at: at,
          finished_at: at,
          conflict_record_id: field,
          error: "warehouse_conflict",
          incremental: true,
        },
      ],
    }),
  );
  await page.route(path + "/" + id + "/sync", (r) => {
    retry = r.request().postDataJSON();
    return r.fulfill({ json: { id: ws, table_id: id, state: "queued" } });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Synchronization");
  await click("Needs attention · 3");
  const catalog = page.getByRole("article", { name: "Catalog" });
  await expect(catalog.getByText("Stale reporting file")).toBeVisible();
  await expect(
    catalog.getByText(/Schedule access · Owner grant/),
  ).toBeVisible();
  await expect(catalog.getByText(/Limit 35 min/)).toBeVisible();
  await expect(page.getByRole("article", { name: "Archive" })).toHaveCount(0);
  const orders = page.getByRole("article", { name: "Orders" });
  await expect(orders.getByText("No recent agent poll")).toBeVisible();
  await expect(orders.getByRole("button", { name: "Retry sync" })).toHaveCount(
    0,
  );
  const item = page.getByRole("article", { name: "Inventory" });
  await item.getByRole("button", { name: "Run history" }).click();
  await expect(item.getByText(field, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1360, height: 1150 });
  await page
    .locator(".sync-overview")
    .screenshot({ path: info.outputPath("health.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  expect(
    (
      await new AxeBuilder({ page })
        .include(".sync-overview")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations.map((v) => v.id),
  ).toEqual([]);
  await click("Retry full snapshot");
  await expect(page.getByText(/Retry queued/)).toBeVisible();
  expect(retry.retry).toEqual({
    run_id: recordId,
    expected_version: 4,
    full_snapshot: true,
  });
  await click("In progress · 1");
  await expect(item.getByRole("button", { name: "Retry sync" })).toHaveCount(0);
});

async function checkPhaseAccessibility(page: import("@playwright/test").Page) {
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(
    scan.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
}
test("interface builder publishes saved versions and rolls back for the current audience", async ({
  page,
}, info) => {
  const base = `**/api/v1/workspaces/${ws}/views`,
    endpoint = base + "/" + id;
  const layout = { mode: "list", title: field, details: [] };
  const latest = {
    id,
    name: "Monthly plan",
    layout,
    version: 2,
    saved_at: "2026-12-28T12:00:00Z",
  };
  const published = {
    ...latest,
    version: 1,
    name: "Original plan",
    layout: { ...layout, mode: "cards" },
  };
  const stamp = "2026-12-29T09:00:00Z";
  const state = {
    latest: 2,
    people: [{ id: recordId, name: "Sam Rivera", selected: false }],
    groups: [{ id: field, name: "Operations", selected: true }],
    history: [
      {
        revision: 1,
        version: 1 as number | null,
        operation: "publish",
        released_at: stamp,
      },
    ],
  };
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Planning" }] }),
  );
  await page.route(endpoint + "*", (r) =>
    r.fulfill({
      json: {
        fields: table.fields,
        layout: { hidden: [], filters: [], sorts: [] },
        page: { records: [record] },
      },
    }),
  );
  await page.route(endpoint + "/interfaces", (r) =>
    r.fulfill({ json: [latest] }),
  );
  await page.route(endpoint + "/published", (r) =>
    r.fulfill({
      json: state.history[0]?.version
        ? [state.history[0]?.version === 2 ? latest : published]
        : [],
    }),
  );
  await page.route(endpoint + "/interfaces/" + id + "/publication", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: state });
    const body = r.request().postDataJSON();
    expect(body.expected_revision).toBe(state.history.length);
    const change = body.change;
    if (change.action === "publish") {
      expect(change.people).toEqual([recordId]);
      expect(change.groups).toEqual([field]);
      state.people[0]!.selected = true;
    } else expect(change.people).toBeUndefined();
    const entry = {
      revision: state.history.length + 1,
      version: change.version ?? null,
      operation: change.action,
      released_at: stamp,
    };
    state.history.unshift(entry);
    return r.fulfill({ json: entry });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Interfaces");
  const shared = page.getByRole("combobox", {
    name: "Published interface",
    exact: true,
  });
  await shared.selectOption(id);
  await expect(page.getByRole("button", { name: "Customize" })).toBeDisabled();
  await expect(page.locator(".if-records")).toHaveAttribute(
    "data-mode",
    "cards",
  );
  await shared.selectOption("");
  await page.getByLabel("Layout", { exact: true }).selectOption(id);
  await click("Manage publication");
  await page.getByRole("checkbox", { name: /Sam Rivera/ }).check();
  await click("Publish version 2");
  await expect(page.getByText("Live · v2")).toBeVisible();
  await page
    .locator(".publication")
    .screenshot({ path: info.outputPath("publication.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  page.once("dialog", (d) => d.accept());
  await checkPhaseAccessibility(page);
  await click("Roll back to v1");
  await expect(page.getByText("Live · v1")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /Sam Rivera/ }),
  ).toBeChecked();
  page.once("dialog", (d) => d.accept());
  await click("Unpublish");
  await expect(shared).toHaveCount(0);
  await expect(page.getByText("Interface unpublished.")).toBeVisible();
});

test("automation schedule, condition, manual history and pause", async ({
  page,
}, info) => {
  const base = `**/api/v1/workspaces/${ws}/automations`;
  const sample = { ...table, name: "Projects" };
  await page.route(path, (r) => r.fulfill({ json: [sample] }));
  let rules: unknown[] = [],
    runs: unknown[] = [];
  await page.route(base, async (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: rules });
    const { definition, expected_version } = r.request().postDataJSON();
    expect(definition).toMatchObject({
      trigger: "interval",
      interval_minutes: 15,
      conditions: [{ field, op: "gte", value: "500" }],
    });
    const rule = {
      id: ws,
      version: expected_version + 1,
      definition,
      credential: "token",
      next_run_at: definition.enabled ? "2027-01-05T15:30:00Z" : null,
      latest_state: runs.length ? "matched" : null,
    };
    rules = [rule];
    await r.fulfill({ json: rule });
  });
  await page.route(base + "/" + ws + "/runs", async (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: runs });
    runs = [
      {
        id: recordId,
        version: 1,
        state: "matched",
        matches: 3,
        origin: "manual",
        created_at: "2027-01-05T15:15:00Z",
      },
    ];
    await r.fulfill({ json: { id: recordId, version: 1 } });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  // The dataset list mounts above Administration and moves its buttons.
  await expect(
    page.getByRole("group", { name: "Dataset navigation" }),
  ).toBeVisible();
  await click("Automations");
  await click("New automation");
  await page.getByLabel("Name", { exact: true }).fill("Budget review");
  await page
    .getByRole("combobox", { name: "Trigger", exact: true })
    .selectOption("interval");
  await page.getByLabel("Every (minutes)").fill("15");
  await click("Add condition");
  await page.getByLabel("Condition 1").selectOption("gte");
  await page.getByLabel("Filter value 1").fill("500");
  await page.setViewportSize({ width: 320, height: 730 });
  const fits = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  expect(await fits()).toBe(true);
  await click("Save automation");
  await click("Run now");
  await expect(page.getByText(/3 matches/)).toBeVisible();
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await checkPhaseAccessibility(page);
  await page.screenshot({ path: info.outputPath("automations.png") });
  await click("Edit");
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("webhook");
  await page.getByLabel("Destination alias").fill("https://receiver.test");
  await page.getByLabel("Signing key reference").fill("budget-key");
  await checkPhaseAccessibility(page);
  await click("Save automation");
  await expect(page.getByLabel("Destination alias")).toBeVisible();
  await page.getByLabel("Destination alias").fill("budget-review");
  await page
    .getByRole("combobox", { name: "Maximum attempts" })
    .selectOption("2");
  await page.setViewportSize({ width: 320, height: 760 });
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 1280, height: 920 });
  await page.screenshot({
    path: info.outputPath("webhook.png"),
    fullPage: true,
  });
  await click("Save automation");
  await expect(page.getByText(/Webhook · budget-review/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Run and send on match" }),
  ).toBeVisible();
  await click("Edit");
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("script");
  const write = page.getByLabel("Write Exact monthly budget");
  await expect(write).toBeDisabled();
  await page.getByLabel("Read Exact monthly budget").check();
  await write.check();
  await page.getByLabel("Dry run").uncheck();
  await page
    .getByRole("textbox", { name: "JavaScript" })
    .fill(
      'const table = ctx.tables.byId(ctx.tableId);\nreturn "Budgets to review " + table.query().length;',
    );
  await expect(page.getByLabel("Dry run")).toBeChecked();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await fits()).toBe(true);
  await checkPhaseAccessibility(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.screenshot({
    path: info.outputPath("script.png"),
    fullPage: true,
  });
  await click("Save automation");
  await expect(page.getByText(/JavaScript · Dry run/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run preview" })).toBeVisible();
  await click("Pause");
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run now" })).toHaveCount(0);
});

test("automation editor clears private code after owner access is withdrawn", async ({
  page,
}) => {
  const base = `**/api/v1/workspaces/${ws}/automations`;
  let revoked = false;
  const script = {
    source: 'return "Private review";',
    read_fields: [field],
    write_fields: [],
    dry_run: true,
  };
  const rule = {
    id: ws,
    version: 1,
    credential: "owner",
    definition: {
      name: "Private rule",
      table_id: id,
      trigger: "manual",
      enabled: true,
      conditions: [],
      script,
    },
  };
  await page.route(base, (r) =>
    revoked
      ? r.fulfill({ status: 403, json: {} })
      : r.fulfill({ json: [rule] }),
  );
  await page.route(base + "/" + ws + "/runs", (r) => r.fulfill({ json: [] }));
  await expect(
    page.getByRole("group", { name: "Dataset navigation" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Automations", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const source = page.getByRole("textbox", { name: "JavaScript" });
  await expect(source).toHaveValue(script.source);
  await source.fill('return "Unsaved private change";');
  revoked = true;
  await expect(page.locator(".login-shell")).toBeVisible({ timeout: 12000 });
  await expect(page.locator(".automations")).toHaveCount(0);
  await expect(page.getByText("Private rule")).toHaveCount(0);
});

test("warehouse review traces saved mappings and clears inaccessible metadata", async ({
  page,
}, info) => {
  await mockSource(page);
  const source = { schema: "main", table: "Volumes" };
  const mirror = {
    source_id: id,
    source_table: source,
    version: 4,
    state: "published",
    enabled: true,
    incremental: false,
    published_run_id: recordId,
    published_at: "2026-12-29T08:12:00Z",
  };
  await page.route("**/sync/health", (r) =>
    r.fulfill({
      json: [
        {
          table_id: id,
          name: "Volumes",
          dataset_name: "Library",
          source_name: "Catalog",
          agent_name: "Warehouse",
          source_enabled: true,
          agent_status: "recent",
          mirror,
        },
      ],
    }),
  );
  const fields = [
    {
      id: field,
      name: "Volume number",
      kind: "decimal",
      source_column: "VolumeId",
    },
    {
      id: ws,
      name: "Series reference",
      kind: "decimal",
      source_column: "SeriesId",
    },
    { id: recordId, name: "Notes", kind: "text" },
    { id, name: "Reading time", kind: "formula" },
  ].map((f) => ({ ...f, options: [], version: 1 }));
  await page.route(path + "/" + id, (r) =>
    r.fulfill({ json: { ...table, name: "Volumes", fields, mirror } }),
  );
  let mode = "ok";
  await page.route(path + "/" + id + "/sync/schema", (r) =>
    mode === "denied"
      ? r.fulfill({ status: 403, json: {} })
      : r.fulfill({
          json: {
            schema: {
              table: source,
              columns: [
                { name: "VolumeId", primary_key: true, data_type: "integer" },
                {
                  name: mode === "ok" ? "SeriesId" : "Renamed",
                  primary_key: false,
                  data_type: "integer",
                },
              ],
            },
            peers: [{ id: field, name: "Series" }],
            links: [{ child: id, parent: field, child_column: "SeriesId" }],
          },
        }),
  );
  let checks = 0;
  await page.route(path + "/" + id + "/sync/quality", (r) => {
    checks++;
    expect(r.request().method()).toBe("GET");
    if (checks === 3) return r.fulfill({ status: 403, json: {} });
    return r.fulfill({
      json: {
        checked_at: "2026-12-29T08:15:00Z",
        table_version: table.version,
        published_run_id: checks === 2 ? field : recordId,
        present: 55,
        retained: 3,
        retained_with_local_values: 1,
        missing_keys: 0,
        duplicate_keys: 0,
        links: [
          {
            parent: field,
            parent_run_id: ws,
            child_column: "SeriesId",
            empty: 2,
            unmatched: 1,
          },
        ],
      },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Synchronization");
  await click("Warehouse review");
  const review = page.getByRole("region", { name: "Warehouse review" });
  await expect(review.getByText("Parent · Series via SeriesId")).toBeVisible();
  await expect(review.getByText("Volume number")).toBeVisible();
  await expect(review.getByText("integer · Primary key")).toBeVisible();
  await expect(review.getByText("May recalculate")).toBeVisible();
  expect(checks).toBe(0);
  await click("Check data quality");
  await expect(review.getByText(/55 present · 3 retained/)).toBeVisible();
  await expect(review.getByText(/1 of 3 retained/)).toBeVisible();
  await expect(review.getByText("1 unmatched · 2 empty")).toBeVisible();
  await review.screenshot({ path: info.outputPath("warehouse.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await review.evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBeTruthy();
  await review.getByRole("searchbox").fill("volumeid");
  await expect(review.getByRole("listitem")).toHaveCount(1);
  await review.getByRole("searchbox").clear();
  await review.getByRole("combobox").selectOption("Local");
  await expect(review.getByText("Preserved on refresh")).toBeVisible();
  await expect(review.getByText("Volume number")).toHaveCount(0);
  await click("Check again");
  await expect(review.getByRole("alert")).toContainText(
    "publication or table changed",
  );
  await expect(review.getByText(/55 present/)).toHaveCount(0);
  await click("Check data quality");
  await expect(review.getByRole("alert")).toContainText("Access to the review");
  await expect(review.getByText("Notes")).toHaveCount(0);
  mode = "changed";
  await click("Refresh review");
  await expect(review.getByRole("alert")).toContainText("do not match");
  await expect(review.getByText("Notes")).toHaveCount(0);
  mode = "denied";
  await click("Refresh review");
  await expect(review.getByRole("alert")).toContainText(
    "no longer have access",
  );
  await expect(review.getByRole("listitem")).toHaveCount(0);
});

test("automation editor saves a reusable preparation and compares a preview", async ({
  page,
}, info) => {
  const base = `**/api/v1/workspaces/${ws}/automations`;
  const sample = {
    ...table,
    name: "Volumes",
    mirrored: true,
    fields: [
      {
        ...table.fields[0],
        kind: "text",
        name: "Title",
        source_column: "title",
      },
      { ...table.fields[0], kind: "text", name: "Display title", id: ws },
    ],
  };
  await page.route(path, (r) => r.fulfill({ json: [sample] }));
  await page.route(path + "/" + id, (r) => r.fulfill({ json: sample }));
  let rules: unknown[] = [];
  let runs: unknown[] = [];
  await page.route(base, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: rules });
    const { definition } = r.request().postDataJSON();
    expect(definition).toMatchObject({
      trigger: "manual",
      script: {
        dry_run: true,
        preparation: true,
        read_fields: [field, ws],
        write_fields: [ws],
      },
    });
    expect(definition.script.source).toContain("value.trim()");
    rules = [{ id: ws, version: 1, definition, credential: "owner" }];
    return r.fulfill({ json: { id: ws, version: 1 } });
  });
  await page.route(base + "/" + ws + "/runs", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: runs });
    runs = [
      {
        id: recordId,
        version: 1,
        state: "matched",
        origin: "manual",
        matches: 1,
        created_at: new Date().toISOString(),
        script_updates: 1,
        script_dry_run: true,
        preview_expires_at: new Date(Date.now() + 900000).toISOString(),
        preview: [
          {
            record_id: recordId,
            revision: 2,
            field_id: ws,
            field_name: "Display title",
            before: "  North  ",
            after: "North",
          },
        ],
      },
    ];
    return r.fulfill({ json: { id: recordId, version: 1 } });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(
    page.getByRole("group", { name: "Dataset navigation" }),
  ).toBeVisible();
  await click("Automations");
  await click("New automation");
  await page.getByLabel("Name", { exact: true }).fill("Clean volume titles");
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("prepare");
  await expect(
    page.getByRole("combobox", { name: "Trigger", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Dry run", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Preview Title", { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("combobox", { name: "Input text", exact: true })
    .selectOption(field);
  await page
    .getByRole("combobox", { name: "Preview in", exact: true })
    .selectOption(ws);
  await click("Replace code and field access");
  await click("Save automation");
  await click("Run preview");
  await page.locator("summary").filter({ hasText: "matched" }).click();
  const region = page.getByRole("region", { name: "Proposed field changes" });
  await expect(region.locator("code")).toHaveText(['"  North  "', '"North"']);
  await checkPhaseAccessibility(page);
  await page
    .locator(".automations")
    .screenshot({ path: info.outputPath("preparation.png") });
  await page.setViewportSize({ width: 340, height: 740 });
  expect(await region.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
    true,
  );
  await click("Edit");
  await expect(
    page.getByRole("textbox", { name: "JavaScript", exact: true }),
  ).toHaveValue(/value.trim/);
});

test("destination permissions stay inside the local grant and allow revocation", async ({
  page,
}, info) => {
  await mockSource(page);
  const target = {
    id,
    agent_id: field,
    agent_name: "Warehouse",
    advertised: true,
    online: true,
    version: 1,
    allow_insert: false,
    allow_update: false,
    offer: {
      alias: "catalog",
      table: { schema: "reporting", table: "volumes" },
      insert: true,
      update: false,
      verified: true,
      target_digest: "e".repeat(64),
    },
  };
  let denied = false;
  await page.route("**/destinations", (r) =>
    denied
      ? r.fulfill({ status: 403, json: {} })
      : r.fulfill({
          json: [
            target,
            {
              ...target,
              allow_insert: false,
              id: recordId,
              offer: { ...target.offer, alias: "archive", verified: false },
            },
          ],
        }),
  );
  await page.route("**/destinations/" + id, (r) => {
    expect(r.request().method()).toBe("PATCH");
    const body = r.request().postDataJSON();
    expect(body).toEqual({
      expected_version: target.version,
      allow_insert: !target.allow_insert,
      allow_update: false,
    });
    target.allow_insert = body.allow_insert;
    target.version++;
    return r.fulfill({ json: null });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Sources");
  await click("Destinations");
  const item = page.getByRole("article", { name: "catalog" });
  await expect(item.getByText("Awaiting approval")).toBeVisible();
  await expect(item.getByRole("checkbox", { name: /Update/ })).toBeDisabled();
  await expect(
    page
      .getByRole("article", { name: "archive" })
      .getByRole("checkbox", { name: "Insert" }),
  ).toBeDisabled();
  await item.getByRole("checkbox", { name: "Insert" }).check();
  await item.getByRole("button", { name: "Save permissions" }).click();
  await expect(item.getByText("Approved")).toBeVisible();
  await checkPhaseAccessibility(page);
  await page
    .getByRole("region", { name: "Destination permissions" })
    .screenshot({ path: info.outputPath("destinations.png") });
  await page.setViewportSize({ width: 350, height: 740 });
  await item.locator("summary").click();
  expect(await item.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await click("Revoke all");
  await expect(item.getByText("Saved permissions · None")).toBeVisible();
  denied = true;
  await click("Refresh");
  await expect(page.getByText("Full owner access is required.")).toBeVisible();
  await expect(item).toHaveCount(0);
});

for (const [pilot, connector, engine] of [
  [false, undefined, "PostgreSQL"],
  [true, undefined, "PostgreSQL"],
  [true, "mysql", "MySQL"],
  [true, "sqlite", "SQLite"],
] as const)
  test(
    "destination permissions and outbound mapping preserve explicit ownership" +
      (pilot ? " in publishing pilot " + engine : ""),
    async ({ page }, info) => {
      await mockSource(page);
      const offer = {
        alias: "catalog",
        pilot,
        connector,
        schema_digest: connector ? "c".repeat(64) : undefined,
        table: {
          schema: connector === "sqlite" ? "main" : "reporting",
          table: "volumes",
        },
        insert: true,
        update: true,
        verified: true,
        target_digest: "a".repeat(64),
        relation_digest: "b".repeat(64),
        columns: [
          {
            name: "id",
            data_type: connector ? "text" : "uuid",
            primary_key: true,
            nullable: false,
            generated: false,
            has_default: false,
          },
          {
            name: "pages",
            data_type: connector === "sqlite" ? "int8" : "int4",
            primary_key: false,
            nullable: true,
            generated: false,
            has_default: false,
          },
          {
            name: "label",
            data_type: "text",
            primary_key: false,
            nullable: true,
            generated: false,
            has_default: false,
          },
          {
            name: "total",
            data_type: connector === "sqlite" ? "int8" : "int4",
            primary_key: false,
            nullable: true,
            generated: true,
            has_default: true,
          },
        ],
      };
      const target = {
        id,
        agent_id: field,
        agent_name: "Warehouse",
        advertised: true,
        online: true,
        version: 3,
        allow_insert: true,
        allow_update: true,
        offer,
      };
      const sample = {
        ...table,
        name: "Book volumes",
        fields: [
          { ...table.fields[0], name: "Page count" },
          { ...table.fields[0], name: "Title", kind: "text", id: recordId },
        ],
      };
      await page.route(path, (r) => r.fulfill({ json: [sample] }));
      await page.route(path + "/" + id, (r) => r.fulfill({ json: sample }));
      await page.route("**/destinations", (r) => r.fulfill({ json: [target] }));
      let saved: any = { version: 0, definition: null, checked_rows: 0 };
      await page.route("**/destinations/" + id + "/mapping", (r) => {
        if (r.request().method() === "POST") {
          const { expected_version, definition, remove } = r
            .request()
            .postDataJSON();
          expect(expected_version).toBe(saved.version);
          if (!remove) {
            expect(definition).toMatchObject({
              table_id: id,
              destination_version: 3,
              table_version: table.version,
              insert: true,
              update: true,
              fields: [
                {
                  column: "id",
                  field_id: null,
                  owner: "match",
                  nulls: "reject",
                },
                {
                  column: "pages",
                  field_id: field,
                  target_type: connector === "sqlite" ? "int8" : "int4",
                  owner: "warehouse",
                  nulls: "preserve",
                },
                {
                  column: "label",
                  field_id: recordId,
                  owner: "insert_only",
                  nulls: "reject",
                },
              ],
            });
          }
          saved = {
            definition,
            version: saved.version + 1,
            checked_rows: remove ? 0 : 55,
          };
        }
        return r.fulfill({ json: saved });
      });
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      const select = (name: string) =>
        page.getByRole("combobox", { name, exact: true });
      await click("Sources");
      await click("Destinations");
      const digest = "e2bc7a91".repeat(8);
      let published = false;
      let paused = false;
      let revision = 0;
      let interrupted = false;
      let resolution: string | null = null;
      await page.route("**/destinations/" + id + "/mapping/recovery", (r) => {
        if (r.request().method() === "POST") {
          const input = r.request().postDataJSON();
          expect(input.expected_revision).toBe(revision);
          if (input.action === "reconcile") {
            expect(input.preview_id).toBe(id);
            resolution = resolution ? "matched" : "different";
          } else paused = input.action === "pause";
          revision++;
        }
        return r.fulfill({ json: { paused, revision } });
      });
      await page.route("**/destinations/" + id + "/mapping/deliveries", (r) => {
        const job = { preview_id: id, created_at: new Date().toISOString() };
        if (r.request().method() === "POST") {
          expect(pilot).toBe(true);
          expect(r.request().postDataJSON()).toMatchObject({
            digest,
            preview_id: id,
          });
          published = true;
          return r.fulfill({ json: { ...job, state: "queued" } });
        }
        return r.fulfill({
          json: published
            ? [
                {
                  ...job,
                  state: interrupted ? "unknown" : "verified",
                  deadline: new Date(0).toISOString(),
                  resolution,
                  recoverable: interrupted && resolution !== "matched",
                },
              ]
            : [],
        });
      });
      const entries: Record<string, unknown>[] = [];
      await page.route("**/destinations/" + id + "/mapping/reviews", (r) => {
        if (r.request().method() === "POST") {
          const input = r.request().postDataJSON();
          expect(input.digest).toBe(digest);
          expect(input.preview_id).toBe(id);
          entries.unshift({
            preview_id: id,
            digest,
            mapping_version: 1,
            principal_id: recordId,
            actor_name: "Alex Reed",
            decided_at: new Date().toISOString(),
            counts: { inserts: 0, updates: 1, skips: 1, conflicts: 0 },
            decision: input.action === "approve" ? "approved" : "revoked",
          });
          return r.fulfill({ json: entries[0] });
        }
        return r.fulfill({
          json: { entries, preview_id: entries.length ? id : null },
        });
      });
      await click("Field mapping");
      await select("Warehouse table").selectOption(id);
      await select("Warehouse field for id").selectOption("record");
      await select("Warehouse field for pages").selectOption(field);
      await select("Null policy for pages").selectOption("preserve");
      await select("Warehouse field for label").selectOption(recordId);
      await select("Ownership for label").selectOption("insert_only");
      await expect(select("Warehouse field for total")).toHaveCount(0);
      await click("Validate and save");
      await expect(page.getByText(/55 warehouse rows checked/)).toBeVisible();
      const area = page.getByRole("region", { name: "Field mapping" });
      await checkPhaseAccessibility(page);
      await area.screenshot({ path: info.outputPath("mapping.png") });
      const previewUrl = "**/destinations/" + id + "/mapping/previews";
      await page.route(previewUrl, (r) => r.fulfill({ json: { id } }));
      await page.route(previewUrl + "/" + id, (r) =>
        r.fulfill({
          json: {
            id,
            version: 1,
            digest,
            decision: entries[0]?.decision,
            compared_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 600000).toISOString(),
            rows: [
              {
                key: recordId,
                action: "update",
                reason: "Warehouse-owned changes",
                changes: [{ column: "pages", before: "228", after: "264" }],
              },
              {
                key: id,
                action: "skip",
                reason: "No owned changes",
                changes: [],
              },
            ],
          },
        }),
      );
      await click("Preview changes");
      const panel = page.getByRole("region", { name: "Change preview" });
      await panel.locator("summary").first().click();
      await expect(panel.getByText('Before "228"')).toBeVisible();
      await expect(panel.getByText('Proposed "264"')).toBeVisible();
      await checkPhaseAccessibility(page);
      await panel.screenshot({ path: info.outputPath("plan.png") });
      await click("Skip (1)");
      await expect(panel.locator("summary")).toHaveCount(1);
      await click("Approve plan");
      await expect(
        panel.getByText(/Entire plan · 0 inserts · 1 update/),
      ).toBeVisible();
      expect(entries).toHaveLength(0);
      await click("Confirm approval");
      await expect(panel.getByText(/Approved for this snapshot/)).toBeVisible();
      await area.getByText("Decision history").click();
      await expect(area.getByText("Alex Reed · approved")).toBeVisible();
      await click("Open latest preview");
      await expect(panel.getByText(/Approved for this snapshot/)).toBeVisible();
      await checkPhaseAccessibility(page);
      await area.screenshot({ path: info.outputPath("review.png") });
      if (pilot) {
        await click("Publish changes");
        await expect(panel.getByRole("alert")).toContainText(
          engine + " · catalog · " + offer.table.schema + ".volumes",
        );
        expect(published).toBe(false);
        await panel.screenshot({ path: info.outputPath("pilot.png") });
        await click("Confirm publication");
        await expect(panel.getByText("Published and verified.")).toBeVisible();
        await expect(panel.getByText(/No data written/)).toHaveCount(0);
        interrupted = true;
        await click("Pause publishing");
        await expect(area.getByText(/Paused. Resuming/)).toBeVisible();
        await click("Check destination");
        await expect(area.getByText(/Values differ from both/)).toBeVisible();
        const recovery = area.getByRole("region", {
          name: "Delivery controls",
        });
        await recovery.screenshot({ path: info.outputPath("recovery.png") });
        await checkPhaseAccessibility(page);
        await click("Check destination");
        await expect(
          recovery.getByText(/Destination matches the approved changes/),
        ).toBeVisible();
        await click("Resume publishing");
        await expect(recovery.getByText("Pause publishing")).toBeVisible();
        await expect(panel.getByText("Publish changes")).toHaveCount(0);
        return;
      }
      await expect(panel.getByText("Publish changes")).toHaveCount(0);
      await click("Revoke approval");
      await click("Confirm revocation");
      await expect(area.getByText("Alex Reed · revoked")).toBeVisible();
      await expect(panel.getByText(/Approval revoked/)).toBeVisible();
      await page.setViewportSize({ width: 350, height: 790 });
      await click("All (2)");
      expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
        true,
      );
      await click("Close mapping");
      sample.version++;
      await click("Field mapping");
      await expect(select("Ownership for label")).toHaveValue("insert_only");
      await expect(area.getByRole("alert")).toContainText("changed");
      await page.setViewportSize({ width: 350, height: 790 });
      expect(await area.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
        true,
      );
      await click("Release mapping");
      await click("Confirm release");
      await expect(area.getByText("No mapping saved")).toBeVisible();
    },
  );

test("grid find navigates matching cells without editing or filtering", async ({
  page,
}, info) => {
  const fields = ["Project", "Owner", "Status"].map((name, i) => ({
    ...table.fields[0],
    name,
    kind: "text",
    id: [field, recordId, ws][i]!,
  }));
  const rows = ["Garden plan", "Lighting plan", "Workshop"].map((title, i) => ({
    id: [id, field, recordId][i],
    revision: 1,
    values: {
      [field]: title,
      [recordId]: "Alix",
      [ws]: i === 2 ? "Planning" : "Active",
    },
  }));
  await page.route(path + "/" + id, (r) =>
    r.fulfill({ json: { ...table, name: "Projects", fields } }),
  );
  await page.route(path + "/" + id + "/records?*", (r) =>
    r.fulfill({ json: { records: rows, next_cursor: null } }),
  );
  await page.getByRole("button", { name: "Reload table", exact: true }).click();
  const first = page.getByRole("cell", { name: "Garden plan" });
  await first.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find on this page" });
  await expect(input).toBeFocused();
  await input.fill("PLAN");
  const bar = page.getByRole("search", { name: "Find on this page" });
  const status = bar.getByRole("status");
  await expect(status).toHaveText("1 of 3");
  await input.press("Shift+Enter");
  await expect(page.locator("[data-find=current]")).toHaveText("Planning");
  await input.press("Enter");
  await expect(first).toHaveAttribute("data-find", "current");
  await bar.getByLabel("Search column").selectOption(field);
  await expect(status).toHaveText("1 of 2");
  await bar.getByLabel("Next match").click();
  await expect(status).toHaveText("2 of 2");
  await checkPhaseAccessibility(page);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(page.locator("tbody tr:has([data-find])")).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page
      .locator(".grid-area")
      .screenshot({ path: info.outputPath("find-" + width + ".png") });
  }
  await bar.getByText("Go to cell").click();
  await expect(page.getByRole("cell", { name: "Lighting plan" })).toBeFocused();
  await expect(bar).toHaveCount(0);
  await first.press("Meta+f");
  await expect(input).toHaveValue("");
  await input.fill("Not present");
  await expect(status).toHaveText("No matches");
  await expect(bar.getByText("Go to cell")).toBeDisabled();
  await input.press("Escape");
  await expect(first).toBeFocused();
  await expect(page.locator("[data-find]")).toHaveCount(0);
});

test("grid find respects hidden fields and collapsed groups in a saved view", async ({
  page,
}) => {
  const base = `**/api/v1/workspaces/${ws}/views`;
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Projects" }] }),
  );
  await page.route(base + "/" + id + "*", (r) =>
    r.fulfill({
      json: {
        fields: [
          { ...table.fields[0], name: "Stage", kind: "text" },
          { ...table.fields[0], id: recordId, name: "Private", kind: "text" },
        ],
        layout: { hidden: [recordId], filters: [], sorts: [], group: field },
        version: 1,
        table_id: id,
        needs_repair: false,
        page: {
          records: [
            {
              ...record,
              values: { [field]: "Planning", [recordId]: "Restricted" },
            },
          ],
          next_cursor: null,
        },
      },
    }),
  );
  await goToPage(page, "Views");
  await page.getByRole("button", { name: "Find", exact: true }).click();
  const bar = page.getByRole("search", { name: "Find on this page" });
  await expect(bar.getByRole("option")).toHaveCount(2);
  await bar.getByRole("textbox").fill("Restricted");
  await expect(bar.getByRole("status")).toHaveText("No matches");
  await bar.getByRole("textbox").fill("Plan");
  await expect(bar.getByRole("status")).toHaveText("1 of 1");
  await page.locator(".view-fold").click();
  await expect(bar.getByRole("status")).toHaveText("No matches");
  await page.locator(".view-fold").click();
  await expect(bar.getByRole("status")).toHaveText("1 of 1");
});

for (const view of [false, true])
  test(
    "grid find searches all pages of a " + (view ? "saved view" : "table"),
    async ({ page }, info) => {
      const root = `**/api/v1/workspaces/${ws}`;
      const fieldDef = { ...table.fields[0], name: "Project", kind: "text" };
      const last = "77777777-7777-4777-8777-777777777777";
      const first = "66666666-6666-4666-8666-666666666666";
      const records = (url: string) => ({
        records: [
          {
            ...record,
            id: url.includes("after=" + first) ? last : recordId,
            values: {
              [field]: url.includes("after=" + first)
                ? "Garden restoration"
                : "Community atlas",
            },
          },
        ],
        next_cursor: null,
      });
      if (view) {
        await page.route(root + "/views", (r) =>
          r.fulfill({ json: [{ id, name: "Active projects" }] }),
        );
        await page.route(root + "/views/" + id + "*", (r) =>
          r.fulfill({
            json: {
              fields: [fieldDef],
              layout: { filters: [], sorts: [], hidden: [] },
              version: 2,
              table_id: id,
              needs_repair: false,
              page: records(r.request().url()),
            },
          }),
        );
        await goToPage(page, "Views");
      } else {
        await page.route(path + "/" + id, (r) =>
          r.fulfill({
            json: { ...table, fields: [fieldDef], name: "Projects" },
          }),
        );
        await page.route(path + "/" + id + "/records?*", (r) =>
          r.fulfill({ json: records(r.request().url()) }),
        );
        await page
          .getByRole("button", { name: "Reload table", exact: true })
          .click();
      }
      await expect(
        page.getByRole("cell", { name: "Community atlas" }),
      ).toBeVisible();
      const calls: string[] = [];
      await page.route(root + "/search", (r) => {
        const body = r.request().postDataJSON();
        expect(body).toEqual({
          [view ? "view_id" : "table_id"]: id,
          field_id: field,
          query: "Garden",
          version: 2,
          ...(body.after ? { after: body.after } : {}),
        });
        calls.push(body.after ?? "start");
        if (body.after === last) return r.fulfill({ status: 403, json: {} });
        return r.fulfill({
          json: body.after
            ? {
                hits: [
                  {
                    record_id: last,
                    field_id: field,
                    excerpt: "Garden restoration",
                    after: first,
                  },
                ],
                next_cursor: last,
              }
            : { hits: [], next_cursor: first },
        });
      });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await button("Find").click();
      await page
        .getByRole("textbox", { name: "Find on this page" })
        .fill("Garden");
      await page.getByLabel("Search column").selectOption(field);
      await button("Search all pages").click();
      const panel = page.getByRole("region", { name: "All pages" });
      await expect(panel).toContainText("Garden restoration");
      expect(calls).toEqual(["start", first]);
      await checkPhaseAccessibility(page);
      await page.setViewportSize({ width: 320, height: 800 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.setViewportSize({ width: 1280, height: 860 });
      await page
        .locator(".grid-area")
        .screenshot({ path: info.outputPath("all-pages.png") });
      await button("Next results").click();
      await expect(panel).toContainText("Search interrupted");
      await expect(panel).not.toContainText("Garden restoration");
      await button("Start over").click();
      await panel.getByText("Garden restoration").click();
      await expect(
        page.getByRole("cell", { name: "Garden restoration" }),
      ).toBeFocused();
      await expect(panel).toHaveCount(0);
    },
  );

async function copiedCells(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const data = new DataTransfer();
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.activeElement!.dispatchEvent(event);
    return data.getData("text/plain");
  });
}

for (const saved of [false, true])
  test(
    "grid range selects and copies a rectangle in " +
      (saved ? "a grouped view" : "a table"),
    async ({ page }, info) => {
      const fields = ["Project", "Stage", "Budget", "Note"].map((name, i) => ({
        ...table.fields[0],
        name,
        id: [field, ws, recordId, id][i]!,
        kind: i === 2 ? "decimal" : "text",
      }));
      const records = ["Garden plan", "Library", "Field notes"].map(
        (title, i) => ({
          id: [recordId, field, id][i],
          revision: 1,
          values: {
            [field]: title,
            [ws]: i === 1 ? "Review" : "Active",
            [recordId]: ["-9007199254740993.25", "0", "125"][i],
            [id]: ['a\tb"c\nsecond', "=1+2", null][i],
          },
        }),
      );
      let writes = 0;
      page.on("request", (r) => {
        if (r.method() !== "GET" && r.url().includes("/records")) writes++;
      });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      if (saved) {
        const base = `**/api/v1/workspaces/${ws}/views`;
        await page.route(base, (r) =>
          r.fulfill({ json: [{ id, name: "Projects" }] }),
        );
        await page.route(base + "/" + id + "*", (r) =>
          r.fulfill({
            json: {
              fields,
              layout: { hidden: [ws], group: ws, filters: [], sorts: [] },
              table_id: id,
              version: 1,
              page: { records, next_cursor: null },
            },
          }),
        );
        await goToPage(page, "Views");
      } else {
        await page.route(path + "/" + id, (r) =>
          r.fulfill({ json: { ...table, fields, name: "Projects" } }),
        );
        await page.route(path + "/" + id + "/records?*", (r) =>
          r.fulfill({ json: { records, next_cursor: null } }),
        );
        await button("Reload table").click();
      }
      const cell = (y: number, x: number) =>
        page
          .locator(".studio-grid tbody tr:not(.view-group)")
          .nth(y)
          .locator("td")
          .nth(x);
      const selected = page.locator(".studio-grid [data-range]");
      await expect(cell(0, 0)).toHaveText("Garden plan");
      await cell(0, 0).click();
      await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press("Shift+ArrowDown");
      await expect(selected).toHaveCount(4);
      await expect(cell(1, 1)).toBeFocused();
      await expect(page.getByText("2 × 2 · 4 cells")).toBeVisible();
      await page.keyboard.press("Delete");
      expect(writes).toBe(0);
      await page.keyboard.press("Shift+ArrowUp");
      await expect(selected).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(selected).toHaveCount(0);
      const last = saved ? 2 : 3;
      await cell(2, last).click();
      await cell(0, 0).click({ modifiers: ["Shift"] });
      await expect(selected).toHaveCount(3 * (last + 1));
      const expected = saved
        ? 'Garden plan\t-9007199254740993.25\t"a\tb""c\nsecond"\nField notes\t125\t\nLibrary\t0\t\'=1+2'
        : 'Garden plan\tActive\t-9007199254740993.25\t"a\tb""c\nsecond"\nLibrary\tReview\t0\t\'=1+2\nField notes\tActive\t125\t';
      expect(await copiedCells(page)).toEqual(expected);
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value: string) => {
              document.body.dataset.copied = value;
            },
          },
        });
      });
      await button("Copy range").click();
      await expect(page.locator("body")).toHaveAttribute(
        "data-copied",
        expected,
      );
      await checkPhaseAccessibility(page);
      await page
        .locator(".grid-area")
        .screenshot({ path: info.outputPath("range.png") });
      if (saved) {
        await page.locator(".view-fold").first().click();
        await expect(selected).toHaveCount(0);
        await cell(0, 0).click();
        await page.keyboard.press("Shift+End");
        expect(await copiedCells(page)).toEqual("Library\t0\t'=1+2");
      } else {
        await cell(0, 0).evaluate((el) => {
          const data = new DataTransfer();
          data.setData("text/plain", "changed");
          const e = new Event("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(e, "clipboardData", { value: data });
          el.dispatchEvent(e);
        });
        await page.keyboard.press("Escape");
        await cell(2, 1).hover();
        await page.mouse.down();
        await cell(0, 0).hover();
        await page.mouse.up();
        await expect(selected).toHaveCount(6);
        expect(await copiedCells(page)).toEqual(
          "Garden plan\tActive\nLibrary\tReview\nField notes\tActive",
        );
        await expect(
          page.locator(".studio-grid input[type=checkbox]:checked"),
        ).toHaveCount(0);
        await button("Clear range").click();
        await cell(0, 0).dblclick();
        await expect(cell(0, 0).locator("input")).toBeFocused();
        await page.keyboard.press("Escape");
      }
      await page.setViewportSize({ width: 320, height: 800 });
      await button("Select cells").click();
      await cell(0, 0).click();
      await cell(0, 1).click();
      await expect(selected).toHaveCount(2);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(writes).toBe(0);
    },
  );

test.describe("grid range touch", () => {
  test.use({ hasTouch: true });
  test("selects two corners without opening the editor", async ({ page }) => {
    await page.route(path + "/" + id + "/records?*", (r) =>
      r.fulfill({
        json: {
          records: [record, { ...record, id: ws, values: { [field]: "24" } }],
          next_cursor: null,
        },
      }),
    );
    await page.getByRole("button", { name: "Reload table" }).click();
    const cells = page.locator(".studio-grid td[data-search-cell]");
    await expect(cells).toHaveCount(2);
    await page.getByRole("button", { name: "Select cells" }).tap();
    await cells.first().tap();
    await cells.last().tap();
    await expect(page.locator("[data-range]")).toHaveCount(2);
    await expect(page.locator(".editing")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear range" }).tap();
    await cells.last().tap();
    await expect(page.locator(".editing")).toHaveCount(1);
  });
});

for (const saved of [false, true])
  test(
    "grid range validates paste and fill in " +
      (saved ? "a saved view" : "a table"),
    async ({ page }, info) => {
      const fields = [
        { ...table.fields[0], name: "Project", kind: "text" },
        { ...table.fields[0], name: "Owner", id: ws, kind: "text" },
        { ...table.fields[0], id: id, name: "Budget" },
      ];
      const records = [recordId, field].map((key, i) => ({
        id: key,
        revision: i + 1,
        values: {
          [field]: i ? "Garden" : "Library",
          [ws]: i ? "Jo" : "Lee",
          [id]: "15",
        },
      }));
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const base = saved ? "**/api/v1/workspaces/" + ws + "/views" : path;
      if (saved) {
        await page.route(base, (r) =>
          r.fulfill({ json: [{ id, name: "Projects" }] }),
        );
        await page.route(base + "/" + id + "*", (r) =>
          r.fulfill({
            json: {
              fields,
              layout: { hidden: [], filters: [], sorts: [] },
              table_id: id,
              version: 4,
              table_version: 2,
              page: { records, next_cursor: null },
            },
          }),
        );
        await goToPage(page, "Views");
      } else {
        await page.route(path + "/" + id, (r) =>
          r.fulfill({ json: { ...table, fields } }),
        );
        await page.route(path + "/" + id + "/records?*", (r) =>
          r.fulfill({ json: { records, next_cursor: null } }),
        );
        await button("Reload table").click();
      }
      const writes: unknown[] = [];
      await page.route(base + "/" + id + "/records/batch", (r) => {
        writes.push(r.request().postDataJSON());
        return r.fulfill(
          writes.length === 1
            ? { status: 409, json: { code: "conflict", message: "Changed" } }
            : writes.length === 2
              ? { status: 503, json: {} }
              : { json: { ids: [recordId, field] } },
        );
      });
      const cell = page.locator(".studio-grid tbody td").first();
      await expect(cell).toHaveText("Library");
      await cell.click();
      const paste = (text: string) =>
        cell.evaluate((el, text) => {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          const e = new Event("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(e, "clipboardData", { value: data });
          el.dispatchEvent(e);
        }, text);
      const apply = button("Apply changes"),
        modal = page.locator(".range-preview");
      await paste("a\nb\nc");
      await expect(modal).toContainText("extends beyond");
      await expect(apply).toBeDisabled();
      await button("Cancel").click();
      await paste("A\tB\tbad\nC\tD\t42");
      await expect(apply).toBeDisabled();
      await expect(modal).toContainText("1 invalid");
      await modal.screenshot({ path: info.outputPath("invalid.png") });
      await button("Cancel").click();
      await cell.click();
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+ArrowRight");
      await paste("A\tB");
      await expect(modal).toContainText("Match the selected dimensions");
      await button("Cancel").click();
      await paste("Same");
      await expect(modal).toContainText("4 changes");
      await button("Cancel").click();
      await button("Fill right").click();
      await expect(modal).toContainText("2 changes");
      await expect(modal).toContainText("→ Garden");
      await button("Cancel").click();
      await button("Fill down").click();
      await expect(modal).toContainText("→ Library");
      expect(writes).toHaveLength(0);
      await apply.click();
      await expect(modal).toContainText("Refresh and preview again");
      await expect(apply).toBeDisabled();
      const rows = [
        { id: recordId, expected_revision: 1, values: {} },
        {
          id: field,
          expected_revision: 2,
          values: { [field]: "Library", [ws]: "Lee" },
        },
      ];
      const body = (rows: unknown) =>
        saved
          ? { table_version: 2, expected_version: 4, rows }
          : { expected_version: 2, change: { operation: "patch", rows } };
      expect(writes[0]).toMatchObject(body(rows));
      await button("Cancel").click();
      await button("Clear range").click();
      await cell.click();
      await paste(
        '"World\tmap"\tSam\t9007199254740993.25\r\n"Local\nmap"\tKim\t25\r\n',
      );
      await expect(modal).toContainText("6 changes");
      await checkPhaseAccessibility(page);
      await modal.screenshot({ path: info.outputPath("paste.png") });
      await apply.click();
      await expect(modal).toContainText("Save unconfirmed");
      await apply.click();
      await expect(modal).toHaveCount(0);
      expect(writes[1]).toEqual(writes[2]);
      expect(writes[1]).toMatchObject(
        body([
          {
            id: recordId,
            expected_revision: 1,
            values: {
              [field]: "World\tmap",
              [ws]: "Sam",
              [id]: "9007199254740993.25",
            },
          },
          {
            id: field,
            expected_revision: 2,
            values: { [field]: "Local\nmap", [ws]: "Kim", [id]: "25" },
          },
        ]),
      );
    },
  );

test("grid history confirms one grouped undo and handles conflicting edits", async ({
  page,
}, info) => {
  const writes: unknown[] = [];
  const change = {
    id,
    actor: "Local editor",
    changed_at: "2026-12-29T12:00:00Z",
    field_ids: [field],
    record_ids: [recordId, ws],
    state: "available",
  };
  await page.route(path + "/" + id + "/records/history", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: [
          change,
          { ...change, id: field, state: "stale" },
          { ...change, id: ws, state: "undone", undone_at: change.changed_at },
        ],
      });
    writes.push(r.request().postDataJSON());
    if (writes.length === 1)
      return r.fulfill({
        status: 409,
        json: { code: "conflict", message: "Changed" },
      });
    if (writes.length === 2) return r.fulfill({ status: 503, json: {} });
    return r.fulfill({ json: { ids: change.record_ids } });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Change history").click();
  const modal = page.locator(".history-dialog");
  await expect(modal).toContainText("Local editor");
  await expect(modal).toContainText("Exact monthly budget");
  await expect(modal).toContainText("Record or schema changed");
  await expect(modal).toContainText("Undone");
  await expect(button("Undo")).toHaveCount(1);
  await checkPhaseAccessibility(page);
  await modal.screenshot({ path: info.outputPath("history.png") });
  await button("Undo").click();
  await button("Cancel").click();
  await button("Undo").click();
  expect(writes).toHaveLength(0);
  await button("Confirm undo").click();
  await expect(modal).toContainText("No values were restored");
  await expect(modal).not.toContainText("Local editor");
  await button("Refresh history").click();
  await page.setViewportSize({ width: 320, height: 740 });
  await button("Undo").click();
  await expect(modal).toContainText("2 records");
  expect(
    await modal.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
  await button("Confirm undo").click();
  await expect(modal).toContainText("Undo unconfirmed");
  await button("Confirm undo").click();
  await expect(modal).toHaveCount(0);
  expect(writes[1]).toEqual(writes[2]);
  expect(writes[1]).toMatchObject({
    change_id: id,
    request_id: expect.any(String),
  });
  await expect(page.getByText(/Previous values restored/)).toBeVisible();
});

test("field validation checks all records before enabling rules", async ({
  page,
}, info) => {
  const endpoint = path + "/" + id + "/fields/" + field + "/validation";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const writes: unknown[] = [];
  await page.route(endpoint, (r) => {
    const body = r.request().postDataJSON();
    if (r.request().method() === "POST") {
      const invalid = body.rules.minimum === "100";
      return r.fulfill({
        json: {
          total: 140,
          invalid: invalid ? 3 : 0,
          missing: 0,
          duplicates: 0,
          outside: invalid ? 3 : 0,
          examples: invalid ? [recordId] : [],
        },
      });
    }
    writes.push(body);
    return r.fulfill({
      json: {
        ...table,
        version: 3,
        fields: [{ ...table.fields[0], validation: body.rules }],
      },
    });
  });
  await page.locator(".column-name").first().click();
  await button("Edit field").click();
  await button("Field validation").click();
  const dialog = page.getByRole("dialog", { name: "Field validation" });
  await dialog.getByLabel("Required").check();
  await dialog.getByLabel("Unique values").check();
  const lower = dialog.getByLabel("Minimum (inclusive)");
  await lower.fill("100");
  const apply = button("Apply rules");
  await expect(apply).toBeDisabled();
  await button("Check records").click();
  await expect(dialog).toContainText("3 of 140 records");
  await expect(apply).toBeDisabled();
  await checkPhaseAccessibility(page);
  await dialog.screenshot({ path: info.outputPath("rules.png") });
  await lower.fill("0");
  await button("Check records").click();
  await expect(apply).toBeEnabled();
  await page.setViewportSize({ width: 320, height: 700 });
  await lower.fill("-1");
  await expect(apply).toBeDisabled();
  await button("Check records").click();
  await expect(apply).toBeEnabled();
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
  expect(writes).toHaveLength(0);
  await apply.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([
    {
      expected_version: 2,
      request_id: expect.any(String),
      rules: { minimum: "-1", required: true, unique: true },
    },
  ]);
});
test("field validation guides record entry and rejects invalid pastes", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.route(path + "/" + id, (r) =>
    r.fulfill({
      json: {
        ...table,
        fields: [
          {
            ...table.fields[0],
            validation: {
              required: true,
              unique: true,
              minimum: "0",
              maximum: "9007199254740993.01",
            },
          },
        ],
      },
    }),
  );
  await button("Reload table").click();
  await expect(page.locator(".column-name").first()).toContainText("required");
  const cell = page.locator(".studio-grid tbody td").first();
  await cell.click();
  await cell.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "9007199254740993.02");
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: data });
    el.dispatchEvent(e);
  });
  await expect(page.locator(".range-preview")).toContainText("Maximum allowed");
  await expect(button("Apply changes")).toBeDisabled();
  await button("Cancel").click();
  await button("Add record").click();
  await expect(button("Create record")).toBeDisabled();
  const input = page.locator(".record-editor input[type=text]").first();
  await input.fill("-1");
  await expect(page.locator(".record-editor")).toContainText("Minimum allowed");
  await input.fill("0");
  await expect(button("Create record")).toBeEnabled();
});

test("contextual defaults are stored exactly and can be restored after edits", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const writes: unknown[] = [];
  const exact = "9007199254740993.125";
  const updated = {
    ...table,
    version: 3,
    fields: [{ ...table.fields[0], default_value: exact }],
  };
  await page.route(path + "/" + id + "/fields/" + field + "/default", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: updated });
  });
  await page.route(path + "/" + id, (r) =>
    r.fulfill({ json: writes.length ? updated : table }),
  );
  await page.locator(".column-name").first().click();
  await button("Edit field").click();
  await button("Field default").click();
  await page.getByLabel("Default value", { exact: true }).fill(exact);
  await button("Save default").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toEqual([
    { value: exact, expected_version: 2, request_id: expect.any(String) },
  ]);
  await button("Add record").click();
  const input = page.locator(".record-editor input[type=text]").first();
  await expect(input).toHaveValue(exact);
  await input.fill("12");
  await button("Restore Exact monthly budget").click();
  await expect(input).toHaveValue(exact);
});
test("contextual defaults explain view and group overrides before creation", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const fields = ["Status", "Team", "Project"].map((name, i) => ({
    ...table.fields[0],
    id: [field, id, ws][i],
    kind: "text",
    name,
    default_value: ["Pending", "Central", "Garden"][i],
  }));
  const row = {
    ...record,
    values: { [field]: "Ready", [id]: "North", [ws]: "Library" },
  };
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Projects" }] }),
  );
  await page.route(base + "/" + id + "*", (r) =>
    r.fulfill({
      json: {
        table_id: id,
        version: 2,
        table_version: 3,
        layout: {
          hidden: [],
          group: id,
          filters: [{ field, op: "eq", value: "Ready" }],
          sorts: [],
        },
        fields,
        defaults: { [field]: "Ready" },
        can_create: true,
        page: { records: [row], next_cursor: null },
      },
    }),
  );
  const writes: unknown[] = [];
  await page.route(base + "/" + id + "/records", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: row, status: 201 });
  });
  await goToPage(page, "Views");
  await button("+ Add to group").click();
  const editor = page.locator(".record-editor");
  await expect(editor).toContainText("View filter overrides field default");
  await expect(editor).toContainText("Selected group overrides field default");
  const input = (name: string) =>
    editor.getByRole("textbox", { name: new RegExp("^" + name) });
  await expect(input("Project")).toHaveValue("Garden");
  await expect(input("Status")).toHaveValue("Ready");
  await expect(input("Team")).toHaveValue("North");
  await input("Status").fill("Pending");
  await expect(button("Create record")).toBeDisabled();
  await expect(editor).toContainText("To match this view");
  await editor.screenshot({ path: info.outputPath("defaults.png") });
  await button("Restore Status").click();
  expect(writes).toHaveLength(0);
  await button("Create record").click();
  await expect(editor).toHaveCount(0);
  expect(writes).toEqual([
    {
      expected_version: 2,
      request_id: expect.any(String),
      values: { [field]: "Ready", [id]: "North", [ws]: "Garden" },
    },
  ]);

  await button("Add row").click();
  await expect(page.getByLabel("New record · Team")).toHaveValue("North");
  await expect(page.getByLabel("New record · Status")).toHaveValue("Ready");
  const project = page.getByLabel("New record · Project");
  await project.fill("Reading room");
  await project.press("Enter");
  await expect(project).toHaveValue("Garden");
  expect(writes[1]).toMatchObject({
    values: { [field]: "Ready", [id]: "North", [ws]: "Reading room" },
  });
});

test("linked record picker searches across pages and confirms a batch", async ({
  page,
}, info) => {
  const a = { id: ws, label: "Garden", revision: 2 },
    b = { id: field, label: "Walkway", revision: 3 };
  const writes: any[] = [];
  await page.route("**/relationships/graph", (r) =>
    r.fulfill({
      json: {
        occurrences: [],
        relationships: [
          {
            id: ws,
            parent_table: id,
            child_table: field,
            parent_occurrence: id,
            child_occurrence: field,
            name: "Tasks",
            version: 1,
            kind: "platform",
            cardinality: "one_to_many",
            parent_key: "record_id",
            delete_behavior: "restrict",
            child_field: null,
          },
        ],
      },
    }),
  );
  await page.route(path + "/" + id + "/records/" + recordId, (r) =>
    r.fulfill({ json: record }),
  );
  await page.route(path + "/" + field, (r) =>
    r.fulfill({
      json: {
        ...table,
        id: field,
        name: "Tasks",
        fields: [
          { ...table.fields[0], kind: "text", id: recordId, name: "Title" },
        ],
      },
    }),
  );
  await page.route(path + "/" + field + "/permissions", (r) =>
    r.fulfill({
      json: { table_id: field, read: true, write: true, schema: true },
    }),
  );
  const root = "**/relationships/" + ws;
  await page.route(root + "/query", (r) =>
    r.fulfill({
      json: {
        records: (writes.length === 1 ? [a, b] : writes.length ? [b] : []).map(
          (row) => ({
            id: row.id,
            revision: row.revision,
            values: { [recordId]: row.label },
          }),
        ),
        next_cursor: null,
      },
    }),
  );
  await page.route(root + "/candidates", (r) => {
    const { query, after } = r.request().postDataJSON();
    return r.fulfill({
      json: {
        records: after ? [b] : query ? [] : [a],
        next_cursor: after ? null : a.id,
      },
    });
  });
  await page.route(root + "/links/batch", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ids: [a.id, b.id] } });
  });
  await page
    .getByRole("button", { name: "Open record 1", exact: true })
    .click();
  await page.getByLabel("Relationship path").selectOption(ws + ":children");
  await page.getByText("Link existing record", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Garden/ }).check();
  await page.getByText("Next matches").click();
  await expect(page.getByRole("checkbox", { name: /Walkway/ })).toBeVisible();
  await page.getByLabel("Search available children").fill("walk");
  await page.getByRole("checkbox", { name: /Walkway/ }).check();
  expect(writes).toHaveLength(0);
  await page
    .locator(".link-picker")
    .screenshot({ path: info.outputPath("links.png") });
  await page.getByText("Link 2 records").click();
  await page
    .getByRole("button", { name: /Remove association with Garden/ })
    .click();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    parent: { id: recordId, expected_revision: 1 },
    children: [
      { id: ws, expected_revision: 2 },
      { id: field, expected_revision: 3 },
    ],
    linked: true,
  });
  await page.getByText("Confirm removal").click();
  await expect(
    page.getByRole("button", { name: /Remove association with Garden/ }),
  ).toHaveCount(0);
  expect(writes[1]).toMatchObject({
    linked: false,
    children: [{ id: ws, expected_revision: 2 }],
  });

  let created: unknown;
  await page.route(root + "/records", (r) => {
    created = r.request().postDataJSON();
    return r.fulfill({
      json: { id, revision: 1, values: { [recordId]: "Path" } },
    });
  });
  await page.getByRole("button", { name: "Create related record" }).click();
  const form = page.locator(".related-create");
  await form.getByLabel("No value").uncheck();
  await form.getByRole("textbox", { name: /Title/ }).fill("Path");
  await form.getByRole("button", { name: "Create record" }).click();
  await expect(page.getByText("Related record created.")).toBeVisible();
  expect(created).toMatchObject({
    parent_record: recordId,
    values: { [recordId]: "Path" },
  });
});

for (const saved of [false, true])
  test(
    "personal grid layout persists for " + (saved ? "a view" : "a table"),
    async ({ page }, info) => {
      const fields = ["Project", "Stage", "Budget", "Notes"].map((name, i) => ({
        ...table.fields[0],
        name,
        id: [field, ws, recordId, id][i]!,
        kind: "text",
      }));
      const records = [
        {
          ...record,
          values: {
            [field]: "Greenhouse",
            [ws]: "Active",
            [recordId]: "15",
            [id]: "Planting",
          },
        },
      ];
      const endpoint =
        "**/grid-layouts/" + (saved ? "view" : "table") + "/" + id;
      let columns: any[] = [];
      let version = 0;
      await page.route(endpoint, (r) => {
        if (r.request().method() === "GET")
          return r.fulfill({ json: { version, columns } });
        const body = r.request().postDataJSON();
        if (body.expected_version !== version)
          return r.fulfill({
            status: 409,
            json: { code: "conflict", message: "Conflict" },
          });
        columns = body.columns;
        return r.fulfill({ json: ++version });
      });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      if (saved) {
        const base = "**/api/v1/workspaces/" + ws + "/views";
        await page.route(base, (r) =>
          r.fulfill({ json: [{ id, name: "Projects" }] }),
        );
        await page.route(base + "/" + id + "*", (r) =>
          r.fulfill({
            json: {
              fields,
              layout: { hidden: [ws], filters: [], sorts: [] },
              table_id: id,
              version: 1,
              page: { records, next_cursor: null },
            },
          }),
        );
        await goToPage(page, "Views");
      } else {
        await page.route(path + "/" + id, (r) =>
          r.fulfill({ json: { ...table, fields, name: "Projects" } }),
        );
        await page.route(path + "/" + id + "/records?*", (r) =>
          r.fulfill({ json: { records, next_cursor: null } }),
        );
        await button("Reload table").click();
      }
      await expect(page.locator(".studio-grid tbody td").first()).toContainText(
        "Greenhouse",
      );
      await button("My layout").click();
      const dialog = page.getByRole("dialog", { name: "My layout" });
      if (saved) await expect(dialog.getByText("Stage")).toHaveCount(0);
      await dialog.getByLabel("Pin Budget").check();
      await button("Move Budget left").click();
      await dialog.getByLabel("Width of Budget").fill("215");
      expect(
        (
          await new AxeBuilder({ page })
            .include(".personal-layout")
            .withTags(["wcag2a", "wcag2aa"])
            .analyze()
        ).violations,
      ).toEqual([]);
      await dialog.screenshot({ path: info.outputPath("layout.png") });
      await button("Save layout").click();
      await expect(dialog).toHaveCount(0);
      expect(columns[0]).toEqual({
        field_id: recordId,
        width: 215,
        pinned: true,
      });
      if (saved) expect(columns.map((c) => c.field_id)).not.toContain(ws);
      await goToPage(page, saved ? "Tables" : "Views");
      await goToPage(page, saved ? "Views" : "Tables");
      const first = page.locator(".studio-grid tbody td").first();
      await expect(first).toContainText("15");
      await expect(
        page.locator(".studio-grid thead [data-frozen]"),
      ).toHaveCount(2);
      if (!saved) {
        await page
          .getByRole("separator", { name: "Resize column 1" })
          .press("ArrowRight");
        await expect.poll(() => columns[0]?.width).toBe(231);
        await page.locator(".column-name").first().click();
        await button("Edit field").click();
        await expect(
          page.getByLabel("Field name", { exact: true }),
        ).toHaveValue("Budget");
        await page.keyboard.press("Escape");
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(
        page.locator(".studio-grid thead [data-frozen]"),
      ).toHaveCount(0);
      await button("My layout").click();
      await expect(dialog.getByLabel("Width of Budget")).toHaveValue(
        saved ? "215" : "231",
      );
      await button("Reset layout").click();
      await expect(first).toContainText("Greenhouse");
      await expect(dialog).toHaveCount(0);
      expect(columns).toEqual([]);
      version++;
      await button("My layout").click();
      await button("Save layout").click();
      await expect(
        page.getByText(/Another session changed this layout/),
      ).toBeVisible();
      await button("Retry layout").click();
      await expect(button("My layout")).toBeEnabled();
    },
  );

test("saved view board moves, creates and respects lane permissions", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views";
  const url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const project = (
    key: string,
    name: string,
    stage: string | null,
    cost: string,
  ) => ({
    id: key,
    revision: 2,
    values: {
      [field]: name,
      [ws]: stage,
      [id]: cost,
      [recordId]: false,
      ["55555555-5555-4555-8555-555555555555"]: "Hidden note",
    },
  });
  const records = [
    project(recordId, "Native garden", "Planning", "450"),
    project(field, "Reading room", "In progress", "820"),
    project(ws, "Courtyard lights", "Planning", "320"),
    project(id, "Seed library", "Complete", "210"),
  ];
  let restricted = false,
    conflict = false;
  const writes: unknown[] = [];
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Community projects" }] }),
  );
  await page.route(url + "*", (r) =>
    r.fulfill({
      json: {
        table_id: id,
        table_version: 4,
        version: 2,
        can_create: !restricted,
        defaults: {},
        layout: {
          filters: [],
          sorts: [],
          hidden: ["55555555-5555-4555-8555-555555555555"],
        },
        fields: [
          {
            id: field,
            name: "Project",
            kind: "text",
            default_value: "Walkway",
          },
          {
            id: ws,
            name: "Stage",
            kind: "single_select",
            options: ["Planning", "In progress", "Complete"],
            read_only: restricted,
          },
          { id, name: "Budget", kind: "currency", options: ["USD"] },
          { id: recordId, name: "Approved", kind: "checkbox", read_only: true },
          {
            id: "55555555-5555-4555-8555-555555555555",
            name: "Internal",
            kind: "single_select",
            options: ["Hidden note"],
          },
        ].map((f) => ({ version: 1, options: [], ...f })),
        page: { records, next_cursor: null },
      },
    }),
  );
  await page.route(url + "/records/batch", (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    if (conflict)
      return r.fulfill({
        status: 409,
        json: { code: "conflict", message: "Changed" },
      });
    Object.assign(records[0]!.values, body.rows[0].values);
    records[0]!.revision++;
    return r.fulfill({ json: { ids: [recordId] } });
  });
  await page.route(url + "/records", (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: records[0] });
  });
  await goToPage(page, "Views");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Board").click();
  const board = page.locator(".view-board");
  await expect(board.locator(".board-card")).toHaveCount(4);
  await expect(board).not.toContainText("Hidden note");
  await expect(page.getByLabel("Lanes by").locator("option")).toHaveCount(2);
  await expect(
    page
      .getByRole("region", { name: "Planning", exact: true })
      .locator("article"),
  ).toHaveCount(2);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("board.png") });
  await checkPhaseAccessibility(page);
  await button("Open Native garden").click();
  await expect(page.locator(".record-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button("Open Native garden")).toBeFocused();
  await button("Move Native garden").press("Enter");
  await page
    .getByRole("combobox", { name: "Move to", exact: true })
    .selectOption({ label: "Complete" });
  await button("Confirm move").click();
  await expect(
    page.getByRole("region", { name: "Complete", exact: true }),
  ).toContainText("Native garden");
  expect(writes[0]).toMatchObject({
    expected_version: 2,
    table_version: 4,
    rows: [
      { id: recordId, expected_revision: 2, values: { [ws]: "Complete" } },
    ],
  });
  conflict = true;
  await button("Move Native garden").click();
  await page
    .getByRole("combobox", { name: "Move to", exact: true })
    .selectOption({ label: "Planning" });
  await button("Confirm move").click();
  await expect(page.getByRole("alert")).toContainText("record or view changed");
  await expect(
    page.getByRole("region", { name: "Complete", exact: true }),
  ).toContainText("Native garden");
  await button("Add record to In progress").click();
  await expect(page.getByLabel("Starting values")).toContainText("Board lane");
  await button("Create record").click();
  await expect(page.getByText("Record created.")).toBeVisible();
  expect(writes[2]).toMatchObject({
    expected_version: 2,
    values: { [ws]: "In progress" },
  });
  await page.getByLabel("Lanes by").selectOption(recordId);
  await expect(board.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await expect(board).toContainText("Unchecked");
  await page.getByLabel("Lanes by").selectOption(ws);
  restricted = true;
  await button("Refresh").click();
  await expect(board).toContainText("read only");
  await expect(
    board.getByRole("button", { name: /^Move |^Add record/ }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("phone.png") });
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(page.locator(".studio-grid")).toBeVisible();
});

test.describe("saved view board touch", () => {
  test.use({ hasTouch: true });
  test("checkbox lanes keep false distinct from blank and enforce filters", async ({
    page,
  }) => {
    const base = "**/api/v1/workspaces/" + ws + "/views",
      url = base + "/" + id;
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const row = { ...record, values: { [field]: "Garden", [ws]: false } };
    const fields = [
      { ...table.fields[0], name: "Name", kind: "text" },
      { ...table.fields[0], id: ws, name: "Done", kind: "checkbox" },
    ];
    let filtered = false;
    await page.route(base, (r) =>
      r.fulfill({ json: [{ id, name: "Schedule" }] }),
    );
    await page.route(url + "*", (r) =>
      r.fulfill({
        json: {
          fields,
          table_id: id,
          table_version: 2,
          version: filtered ? 2 : 1,
          can_create: true,
          defaults: filtered ? { [ws]: true } : {},
          layout: {
            hidden: [],
            sorts: [],
            filters: filtered ? [{ field: ws, op: "eq", value: "true" }] : [],
          },
          page: { records: [row], next_cursor: null },
        },
      }),
    );
    await page.route(url + "/records/batch", (r) => {
      const request = r.request().postDataJSON();
      expect(request.rows[0].values).toEqual({ [ws]: true });
      row.values[ws] = true;
      row.revision++;
      return r.fulfill({ json: { ids: [recordId] } });
    });
    await goToPage(page, "Views");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Board").tap();
    await expect(
      page.getByRole("region", { name: "Unchecked", exact: true }),
    ).toContainText("Garden");
    await expect(button("Add record to Unassigned")).toHaveCount(1);
    await button("Move Garden").tap();
    await page
      .getByRole("combobox", { name: "Move to" })
      .selectOption({ label: "Checked" });
    await button("Confirm move").tap();
    await expect(
      page.getByRole("region", { name: "Checked", exact: true }),
    ).toContainText("Garden");
    filtered = true;
    await button("Refresh").tap();
    await expect(button("Add record to Checked")).toBeVisible();
    await expect(page.locator(".board-lane")).toHaveCount(1);
    await expect(button("Move Garden")).toHaveCount(0);
  });
});

test("saved view board pages each lane independently of the grid", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Planting schedule" }] }),
  );
  await page.route(url + "*", (r) => {
    const q = new URL(r.request().url()).searchParams;
    const board = q.get("board");
    const pages = (q.get("pages") ?? "0,0,0").split(",").map(Number);
    const records = ["Planning", "Growing"].flatMap((stage, index) =>
      Array.from({ length: 3 }, (_, i) => {
        const n = pages[index]! * 3 + i + 1;
        return {
          ...record,
          id: stage + n,
          values: { [field]: stage + " plot " + n, [ws]: stage },
        };
      }),
    );
    return r.fulfill({
      json: {
        fields: [
          { ...table.fields[0], name: "Name", kind: "text" },
          {
            ...table.fields[0],
            id: ws,
            name: "Stage",
            kind: "single_select",
            options: ["Planning", "Growing"],
          },
        ],
        table_id: id,
        table_version: 2,
        version: 1,
        can_create: true,
        defaults: {},
        layout: { hidden: [], sorts: [], filters: [] },
        summaries: q.has("summaries")
          ? {
              records: 18,
              fields: [
                { field, filled: 18 },
                { field: ws, filled: 18 },
              ],
            }
          : undefined,
        board: board
          ? { field: board, counts: [12, 6, 0], pages, size: 3 }
          : undefined,
        page: { records, next_cursor: null },
      },
    });
  });
  await goToPage(page, "Views");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Board").click();
  await expect(page.locator(".board-note")).toContainText("18 records");
  await expect(button("Next page")).toHaveCount(0);
  await button("Next page in Planning").press("Enter");
  await expect(button("Open Planning plot 4")).toBeVisible();
  await button("Next page in Growing").click();
  await expect(button("Open Growing plot 4")).toBeVisible();
  await expect(button("Open Planning plot 4")).toBeVisible();
  await expect(button("Next page in Growing")).toBeDisabled();
  await checkPhaseAccessibility(page);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("lanes.png") });
  await button("Summaries").click();
  await button("Chart").click();
  await page.getByLabel("Chart measure").selectOption(ws);
  const chart = page.getByRole("region", { name: "Records by Stage" });
  await expect(chart.locator("strong")).toHaveText(["12", "6", "0"]);
  await expect(chart).toContainText("66.7%");
  await button("Previous page in Planning").click();
  await expect(button("Open Planning plot 1")).toBeVisible();
  await expect(button("Open Growing plot 4")).toBeVisible();
  await expect(chart.locator("strong")).toHaveText(["12", "6", "0"]);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(button("Next page")).toBeVisible();
});

test("saved view board personal cards support ordering, titles and empty details", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const hidden = "55555555-5555-4555-8555-555555555555";
  const fields = [
    { id: field, name: "Project", kind: "text" },
    {
      id: ws,
      name: "Stage",
      kind: "single_select",
      options: ["Planned", "In progress"],
    },
    { id, name: "Coordinator", kind: "text" },
    { id: recordId, name: "Review date", kind: "date" },
    { id: hidden, name: "Internal notes", kind: "text" },
  ].map((f) => ({ version: 1, options: [], ...f }));
  let personal = { version: 0, layout: null };
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Community projects" }] }),
  );
  await page.route(url + "*", (r) =>
    r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        can_create: true,
        defaults: {},
        board_layouts: { shared: { version: 0, layout: null }, personal },
        layout: { hidden: [hidden], filters: [], sorts: [] },
        page: {
          records: [
            {
              ...record,
              values: {
                [field]: "Native garden",
                [ws]: "Planned",
                [id]: "Morgan",
                [recordId]: null,
              },
            },
          ],
          next_cursor: null,
        },
      },
    }),
  );
  await page.route(url + "/board-layout", (r) => {
    const input = r.request().postDataJSON();
    expect(input.shared).toBe(false);
    expect(input.layout.details).toEqual([recordId, field]);
    personal = { version: 1, layout: input.layout };
    return r.fulfill({ json: 1 });
  });
  await goToPage(page, "Views");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Board").click();
  await button("My layout").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toContainText("Internal notes");
  await dialog.getByRole("combobox", { name: "Card title" }).selectOption(id);
  await button("Remove Review date").click();
  await page.getByLabel("Add card detail").selectOption(field);
  await page.getByLabel("Add card detail").selectOption(recordId);
  await button("Move Review date up").click();
  await page.getByLabel("Hide empty details").check();
  await checkPhaseAccessibility(page);
  await page.screenshot({ path: info.outputPath("settings.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy();
  await button("Save my layout").click();
  await expect(button("Open Morgan")).toContainText("Native garden");
  await expect(button("Open Morgan")).not.toContainText("Review date");
});

test("saved view calendar supports date selection, keyboard, phone and unscheduled records", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const fields = [
    { id: field, name: "Project", kind: "text" },
    { id: ws, name: "Review date", kind: "date" },
    { id, name: "Due", kind: "date" },
    { id: recordId, name: "Internal date", kind: "date" },
  ].map((f) => ({ version: 1, options: [], read_only: true, ...f }));
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Community projects" }] }),
  );
  await page.route(url + "*", (r) => {
    const q = new URL(r.request().url()).searchParams;
    const axis = q.get("calendar"),
      start = q.get("start"),
      days = Number(q.get("days")),
      day = Number(q.get("day"));
    const counts = Array(days + 1).fill(0);
    const records =
      axis && start
        ? [
            "Greenhouse",
            "Reading room",
            "Garden paths",
            "Seed library",
            "Community lunch",
            "Courtyard lights",
            "New benches",
            "Spring planting",
            "Volunteer training",
            "Repair day",
            "Open house",
            "Tool shed",
            "Wood workshop",
            "Orchard",
            "Rain garden",
            "Library mural",
            "School visit",
            "Welcome desk",
          ].map((name, index) => {
            const offset =
              [
                1,
                4,
                8,
                8,
                10,
                13,
                15,
                16,
                17,
                20,
                21,
                24,
                26,
                29,
                29,
                32,
                33,
                days,
              ][index]! %
              (days + 1);
            counts[offset]++;
            return {
              ...record,
              id: String(index),
              values: {
                [field]: name,
                [axis]:
                  offset === days
                    ? null
                    : new Date(Date.parse(start) + 86400000 * offset)
                        .toISOString()
                        .slice(0, 10),
              },
            };
          })
        : [];
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        can_create: false,
        defaults: {},
        layout: { hidden: [recordId], filters: [], sorts: [] },
        calendar: axis
          ? { field: axis, start, day, counts, agenda: 0, size: 25 }
          : null,
        page: { records, next_cursor: null },
      },
    });
  });
  await goToPage(page, "Views");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Calendar").click();
  await expect(page.getByLabel("Date field").locator("option")).toHaveCount(2);
  await page.getByLabel("Go to date").fill("2028-02-29");
  await expect(page.locator(".cal-agenda")).toContainText("Rain garden");
  await expect(page.locator(".cal-day")).toHaveCount(35);
  await checkPhaseAccessibility(page);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("month.png") });
  const selected = page.locator(".cal-day[aria-pressed=true]");
  await selected.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Go to date")).toHaveValue("2028-02-28");
  await button("Next month").click();
  await expect(page.getByLabel("Go to date")).toHaveValue("2028-03-28");
  await page.getByLabel("Date field").selectOption(id);
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Week").click();
  await expect(page.locator(".cal-day")).toHaveCount(7);
  await page.locator(".cal-agenda>button").click();
  await expect(page.locator(".cal-agenda h3")).toHaveText("Unscheduled");
  await expect(button("Welcome desk")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("week.png") });
  await button("Welcome desk").click();
  await expect(page.locator(".record-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(page.locator(".studio-grid")).toBeVisible();
});

test.describe("saved view calendar scheduling", () => {
  test.use({ hasTouch: true, timezoneId: "America/Chicago" });
  test("date limits, touch confirmation, stale changes and read-only calendars", async ({
    page,
  }, info) => {
    const base = "**/api/v1/workspaces/" + ws + "/views",
      url = base + "/" + id;
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const writes: unknown[] = [];
    let restricted = false;
    await page.route(base, (r) =>
      r.fulfill({ json: [{ id, name: "Garden reviews" }] }),
    );
    await page.route(url + "*", (r) => {
      const q = new URL(r.request().url()).searchParams;
      const start = q.get("start"),
        days = Number(q.get("days")),
        day = Number(q.get("day"));
      const counts = Array(days + 1).fill(0);
      const date = "2028-03-12";
      const index = (Date.parse(date) - Date.parse(start ?? "")) / 86400000;
      const present = index >= 0 && index < days;
      if (present) counts[index] = 1;
      return r.fulfill({
        json: {
          table_id: id,
          table_version: 8,
          version: 3,
          fields: [
            { id: field, name: "Project", kind: "text", options: [] },
            {
              id: ws,
              name: "Review date",
              kind: "date",
              options: [],
              validation: {
                required: true,
                minimum: "2028-03-01",
                maximum: "2028-03-31",
              },
              read_only: restricted,
            },
          ],
          can_create: !restricted,
          defaults: {},
          layout: {
            hidden: [],
            filters: [{ field: ws, op: "gte", value: "2028-03-10" }],
            sorts: [],
          },
          calendar: start
            ? { field: ws, start, day, counts, agenda: 0, size: 25 }
            : null,
          page: {
            records: present
              ? [
                  {
                    id: recordId,
                    revision: 5,
                    values: { [field]: "Greenhouse", [ws]: date },
                  },
                ]
              : [],
            next_cursor: null,
          },
        },
      });
    });
    await page.route(url + "/records/batch", (r) => {
      writes.push(r.request().postDataJSON());
      restricted = true;
      return r.fulfill({
        status: 409,
        json: { code: "conflict", message: "Changed" },
      });
    });
    await goToPage(page, "Views");
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Calendar").click();
    await page.getByLabel("Go to date").fill("2028-03-12");
    await expect(button("Reschedule Greenhouse")).toBeVisible();
    await button("Reschedule Greenhouse").press("Enter");
    const dialog = page.getByRole("dialog");
    const next = dialog.getByLabel("New date");
    await expect(dialog.getByLabel("Move to Unscheduled")).toHaveCount(0);
    await expect(button("Confirm change")).toBeDisabled();
    await next.fill("2028-04-01");
    await expect(dialog.getByRole("alert")).toContainText("Maximum");
    await expect(button("Confirm change")).toBeDisabled();
    await next.fill("2028-03-09");
    await expect(dialog.getByRole("alert")).toContainText("match this view");
    await expect(button("Confirm change")).toBeDisabled();
    await next.fill("2028-03-14");
    await expect(button("Confirm change")).toBeEnabled();
    await checkPhaseAccessibility(page);
    await page.screenshot({ path: info.outputPath("reschedule.png") });
    await button("Cancel").click();
    expect(writes).toHaveLength(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Reschedule Greenhouse").tap();
    await next.fill("2028-03-14");
    await expect(dialog).toContainText("2028-03-12");
    await expect(dialog).toContainText("2028-03-14");
    await button("Confirm change").tap();
    await expect(page.getByRole("alert")).toContainText(
      "record or view changed",
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      expected_version: 3,
      table_version: 8,
      rows: [
        { id: recordId, expected_revision: 5, values: { [ws]: "2028-03-14" } },
      ],
    });
    await expect(button("Greenhouse")).toBeVisible();
    await expect(button("Reschedule Greenhouse")).toHaveCount(0);
    await expect(button("+ Add on this date")).toHaveCount(0);
    await expect(page.locator(".calendar-view [draggable=true]")).toHaveCount(
      0,
    );
  });
});

test.describe("saved view timeline", () => {
  test.use({ hasTouch: true, timezoneId: "America/Los_Angeles" });
  test("overlap, milestones, zoom, hidden fields, keyboard and narrow screens", async ({
    page,
  }, info) => {
    const base = "**/api/v1/workspaces/" + ws + "/views",
      url = base + "/" + id;
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const hidden = "55555555-5555-4555-8555-555555555555";
    const fields = [
      { id: field, name: "Project", kind: "text" },
      { id: ws, name: "Start", kind: "date" },
      { id, name: "Finish", kind: "date" },
      {
        id: recordId,
        name: "Team",
        kind: "single_select",
        options: ["Garden", "Library"],
      },
      { id: hidden, name: "Private deadline", kind: "date" },
    ].map((f) => ({ version: 1, options: [], read_only: true, ...f }));
    await page.route(base, (r) =>
      r.fulfill({ json: [{ id, name: "Community projects" }] }),
    );
    await page.route(url + "*", (r) => {
      const q = new URL(r.request().url()).searchParams;
      const start = q.get("start"),
        days = Number(q.get("days")),
        issues = q.get("issues") === "true";
      function date(n: number) {
        return new Date(Date.parse(start!) + n * 86400000)
          .toISOString()
          .slice(0, 10);
      }
      function project(
        name: string,
        a: number | null,
        b: number | null,
        team = "Garden",
      ) {
        return {
          ...record,
          id: name,
          values: {
            [field]: name,
            [ws]: a == null ? null : date(a),
            [id]: b == null ? null : date(b),
            [recordId]: team,
          },
        };
      }
      const rows = !start
        ? []
        : issues
          ? [project("East entrance", null, 2), project("Courtyard", 4, 2)]
          : [
              project("Greenhouse repairs", -4, 3),
              project("Prepare beds", 3, 9),
              project("Seed delivery", 10, 10),
              project("Spring planting", 11, days + 3),
              project("Reading room", 1, 15, "Library"),
              project("Install shelves", 16, 20, "Library"),
              project("Open house", 22, 22, "Library"),
            ];
      const selected = q.get("dependency");
      const node = (id: string, start: string | null, finish = start) => ({
        id,
        label: id,
        start,
        finish,
      });
      const repairs = node("Greenhouse repairs", "2028-03-02", "2028-03-09"),
        beds = node("Prepare beds", "2028-03-09", "2028-03-15"),
        seed = node("Seed delivery", "2028-03-16"),
        opening = node("Open house", "2028-03-28");
      const dependencies = {
        choices: [
          {
            id,
            name: "Planting sequence",
            parent: "Prerequisite",
            child: "Following task",
          },
        ],
        selected,
        over_limit: false,
        links: selected
          ? [
              { parent: repairs, child: beds },
              { parent: beds, child: seed },
              { parent: seed, child: repairs },
              { parent: seed, child: opening },
              { parent: opening, child: node("East entrance", null) },
            ]
          : [],
      };
      return r.fulfill({
        json: {
          table_id: id,
          table_version: 1,
          version: 1,
          fields,
          can_create: false,
          defaults: {},
          layout: { hidden: [hidden], filters: [], sorts: [], group: recordId },
          timeline: start
            ? {
                dependencies,
                matches: 7,
                missing: 1,
                reversed: 1,
                size: 50,
                page: 0,
              }
            : null,
          page: { records: rows, next_cursor: null },
        },
      });
    });
    await goToPage(page, "Views");
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Timeline").click();
    await expect(page.getByLabel("Start field")).not.toContainText(
      "Private deadline",
    );
    await page.getByLabel("Go to date").fill("2028-03-06");
    await expect(page.locator(".tl-summary")).toContainText("Apr 2, 2028");
    await expect(page.locator(".tl-group")).toHaveText(["Garden", "Library"]);
    await expect(page.locator(".tl-point")).toHaveCount(2);
    await expect(page.locator(".tl-bar[data-before=true]")).toHaveCount(1);
    await expect(page.locator(".tl-bar[data-after=true]")).toHaveCount(1);
    await expect(page.locator(".tl-row").nth(1)).toContainText("7 days");
    await checkPhaseAccessibility(page);
    await page
      .locator(".saved-views")
      .screenshot({ path: info.outputPath("timeline.png") });
    const dependency = page.getByRole("combobox", {
      name: "Dependency",
      exact: true,
    });
    await dependency.selectOption(id);
    await expect(button("Conflicts · 2")).toBeVisible();
    await expect(button("Circular links · 3")).toBeVisible();
    await expect(button("Unchecked dates · 1")).toBeVisible();
    await page.getByLabel("Trace record").selectOption("Prepare beds");
    await expect(page.locator(".tl-row[data-traced=true]")).toContainText(
      "Prepare beds",
    );
    const successors = page.getByRole("region", { name: "Successors" });
    await successors.getByRole("button").click();
    await expect(page.locator(".dep-selected")).toContainText("Seed delivery");
    await expect(successors.getByRole("button")).toHaveCount(2);
    await checkPhaseAccessibility(page);
    await page
      .locator(".saved-views")
      .screenshot({ path: info.outputPath("dependencies.png") });
    await page.getByLabel("Predecessor role").selectOption("child");
    await expect(button("Conflicts · 3")).toBeVisible();
    await expect(successors).toContainText("Prepare beds");
    await dependency.selectOption("");
    await expect(page.locator(".dep-panel")).toHaveCount(0);
    await page.locator(".tl-row").first().press("Enter");
    await expect(page.locator(".record-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByLabel("Zoom").selectOption("84");
    await expect(page.locator(".tl-ticks span")).toHaveCount(12);
    await button("Next period").click();
    await expect(page.getByLabel("Go to date")).toHaveValue("2028-05-29");
    await button("Previous period").click();
    await expect(page.getByLabel("Go to date")).toHaveValue("2028-03-06");
    await page.setViewportSize({ width: 390, height: 844 });
    await dependency.selectOption(id);
    await expect(button("Circular links · 3")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBeTruthy();
    await button("Check dates · 2").tap();
    await expect(page.locator(".tl-problem")).toHaveText([
      "Missing start",
      "End before start",
    ]);
    await page
      .locator(".saved-views")
      .screenshot({ path: info.outputPath("issues.png") });
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Calendar").tap();
    await expect(page.getByLabel("Date field")).toBeVisible();
    await page.locator(".vm-custom, .vm-temporary summary").first().click();
    await button("Grid").tap();
    await expect(page.locator(".studio-grid")).toBeVisible();
  });
});

test("saved view gallery previews, settings, pagination and revocation", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const hidden = "55555555-5555-4555-8555-555555555555";
  const photos = await page.evaluate(() =>
    ["#0d5754", "#b45539", "#1e4060", "#784758"].map((color, i) => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 300;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = ["#e0ebd4", "#ffe4b1", "#c6e0ee", "#f4d6bc"][i]!;
      ctx.fillRect(0, 0, 480, 300);
      ctx.fillStyle = i % 2 ? "#ee7546" : "#efb24f";
      ctx.beginPath();
      ctx.arc(325 - i * 60, 96, 55, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = color;
      for (let j = 0; j < 3; j++) {
        ctx.globalAlpha = 0.38 + j * 0.29;
        ctx.beginPath();
        ctx.moveTo(0, 300);
        for (let x = 0; x <= 480; x++) {
          ctx.lineTo(x, 155 + 38 * j + 48 * Math.sin(x / 93 + i + j * 1.5));
        }
        ctx.lineTo(480, 300);
        ctx.fill();
      }
      return c.toDataURL(i % 2 ? "image/jpeg" : "image/png").split(",")[1];
    }),
  );
  let revoked = false;
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Landscape studies" }] }),
  );
  await page.route(url + "*", (r) => {
    const next = new URL(r.request().url()).searchParams.has("after");
    const fields = [
      { id: field, name: "Study", kind: "text" },
      { id: ws, name: "Location", kind: "text" },
      { id, name: "Cover art", kind: "attachment" },
      { id: recordId, name: "Edition", kind: "text" },
      { id: hidden, name: "Private image", kind: "attachment" },
    ]
      .filter((f) => !revoked || f.id !== id)
      .map((f) => ({ ...f, version: 1, read_only: true, options: [] }));
    const data = [
      ...photos,
      null,
      btoa("<svg></svg>"),
      photos[0]!.slice(0, 40),
    ];
    const records = (
      next
        ? ["Winter light"]
        : [
            "Juniper ridge",
            "Red canyon",
            "Blue hour",
            "Evening fog",
            "Sunrise",
            "Valley trail",
            "Study in green",
          ]
    ).map((title, i) => ({
      ...record,
      id: title,
      values: {
        [field]: title,
        [ws]: [
          "North forest",
          "Mesa",
          "Harbor",
          "Southern hills",
          "Orchard",
          "Dunes",
          "Plateau",
        ][i],
        [recordId]: "0" + (i + 1),
        [hidden]: { name: "secret.png", data: photos[0] },
        ...(!revoked && data[i]
          ? { [id]: { name: "study-" + i + ".png", data: data[i] } }
          : {}),
      },
    }));
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        defaults: {},
        layout: {
          hidden: [hidden],
          filters: [],
          sorts: [],
          group: revoked ? ws : null,
        },
        can_create: false,
        page: { records, next_cursor: next ? null : recordId },
      },
    });
  });
  await goToPage(page, "Views");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Gallery").click();
  const gallery = page.getByRole("region", { name: "Record gallery" }),
    cards = gallery.locator(".gallery-card");
  await expect(cards).toHaveCount(7);
  await expect(gallery.locator("canvas")).toHaveCount(4);
  await expect(gallery.getByText("Preview unavailable")).toHaveCount(2);
  await expect(gallery.getByText("No image")).toHaveCount(1);
  await expect(gallery).not.toContainText(/secret|Private image/);
  await checkPhaseAccessibility(page);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("gallery.png") });
  await cards.first().press("Enter");
  await expect(page.locator(".record-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cards.first()).toBeFocused();
  await gallery.getByText("Card details", { exact: false }).click();
  await gallery.getByRole("checkbox", { name: "Edition" }).uncheck();
  await expect(cards.first()).not.toContainText("Edition");
  await gallery.getByLabel("Fit image").check();
  await gallery.getByLabel("Card size").selectOption("large");
  await gallery.getByLabel("Card title").selectOption(ws);
  await expect(cards.first().locator("strong")).toHaveText("North forest");
  await button("Next page").click();
  await expect(cards).toHaveCount(1);
  await expect(gallery.getByLabel("Card title")).toHaveValue(ws);
  await button("First page").click();
  await expect(cards).toHaveCount(7);
  await button("Reset cards").click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await expect(cards.first().locator("canvas")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("phone.png") });
  revoked = true;
  await button("Refresh").click();
  await expect(cards).toHaveCount(7);
  await expect(gallery.locator(".gallery-cover")).toHaveCount(0);
  await expect(gallery).not.toContainText("Cover art");
  await expect(gallery.getByRole("heading").first()).toHaveText("North forest");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(page.locator(".studio-grid")).toBeVisible();
});

test("saved view summaries follow access changes, keyboard and phone layout", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const hidden = "55555555-5555-4555-8555-555555555555";
  let revoked = false;
  const items = [
    ["Greenhouse repairs", "1500", "8", true],
    ["Spring planting", "125", "3", false],
    ["Community workshop", null, "5", null],
    ["Reading room", "750", "9", true],
  ];
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Community projects" }] }),
  );
  await page.route(url + "*", (r) => {
    const query = new URL(r.request().url()).searchParams;
    const fields = [
      { id: field, name: "Project", kind: "text" },
      { id: ws, name: "Budget", kind: "currency" },
      { id, name: "Hours", kind: "decimal" },
      { id: recordId, name: "Approved", kind: "checkbox" },
      { id: hidden, name: "Internal estimate", kind: "decimal" },
    ]
      .filter((f) => !revoked || f.id !== ws)
      .map((f) => ({
        ...f,
        version: 1,
        options: f.id === ws ? ["USD"] : [],
        read_only: true,
      }));
    const stats = [
      { field, filled: 124 },
      {
        field: ws,
        filled: 100,
        sum: "18250.5",
        average: "182.505",
        minimum: "0",
        maximum: "1500",
      },
      {
        field: id,
        filled: 120,
        sum: "840",
        average: "7",
        minimum: "1",
        maximum: "14",
      },
      { field: recordId, filled: 117, checked: 91 },
    ].filter((s) => !revoked || s.field !== ws);
    const records = items.map(([label, cost, hours, approved], i) => ({
      ...record,
      id: "project" + i,
      values: {
        [field]: label,
        ...(!revoked ? { [ws]: cost } : {}),
        [id]: hours,
        [recordId]: approved,
      },
    }));
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        defaults: {},
        layout: { hidden: [hidden], filters: [], sorts: [] },
        can_create: false,
        page: { records, next_cursor: recordId },
        ...(query.get("summaries") === "true"
          ? { summaries: { records: 124, fields: stats } }
          : {}),
      },
    });
  });
  await goToPage(page, "Views");
  const totals = page.getByRole("region", { name: "View summaries" });
  await expect(totals).toHaveCount(0);
  await button("Summaries").press("Enter");
  await expect(totals).toContainText("124 matching records");
  await expect(totals).not.toContainText("Internal estimate");
  await expect(
    totals.locator(".summary-field").last().locator("dd"),
  ).toHaveText(["117", "7", "91", "26"]);
  await checkPhaseAccessibility(page);
  await page
    .locator(".saved-views")
    .screenshot({ path: info.outputPath("summaries.png") });
  const picker = totals.getByRole("combobox", { name: "Summary field" });
  await picker.selectOption(ws);
  await expect(totals.locator("dd")).toHaveText([
    "100",
    "24",
    "USD 18250.5",
    "USD 182.505",
    "USD 0",
    "USD 1500",
  ]);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Gallery").click();
  await expect(picker).toHaveValue(ws);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await button("Chart").press("Enter");
  const chart = totals.locator(".summary-chart");
  await expect(chart).not.toContainText("Internal estimate");
  await chart.getByLabel("Chart measure").selectOption(recordId);
  await expect(chart.locator("strong")).toHaveText(["91", "26", "7"]);
  await chart.getByLabel("Chart measure").selectOption("empty");
  await chart.getByLabel("Bar order").selectOption("high");
  await expect(chart.locator("strong")).toHaveText(["24", "7", "4", "0"]);
  await checkPhaseAccessibility(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await page.screenshot({ path: info.outputPath("chart-phone.png") });
  await button("Chart").click();
  await page.screenshot({ path: info.outputPath("phone.png") });
  await button("Chart").click();
  revoked = true;
  await button("Refresh").click();
  await expect(chart).not.toContainText("Budget");
  await expect(chart.locator("li")).toHaveCount(3);
  await button("Chart").click();
  await expect(picker).toHaveValue("");
  await expect(totals).not.toContainText(/Budget|18250/);
  await expect(totals.locator(".summary-field")).toHaveCount(3);
  await button("Summaries").click();
  await expect(totals).toHaveCount(0);
});

test("interface builder embeds a published board and clears withdrawn access", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    url = base + "/" + id;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const labels = ["Planning", "Active", "Complete"];
  const fields = [
    { id: field, name: "Project", kind: "text" },
    { id: ws, name: "Stage", kind: "single_select" },
    { id, name: "Coordinator", kind: "text" },
    { id: recordId, name: "Site", kind: "text" },
  ].map((f) => ({
    ...f,
    options: f.id === ws ? labels : [],
    read_only: true,
    version: 1,
  }));
  const records = [
    ["Greenhouse repairs", "Active", "Dana Reed", "North garden"],
    ["Spring planting", "Planning", "Sam Rivera", "Courtyard"],
    ["Reading room", "Complete", "Jamie Chen", "Library"],
    ["Tool exchange", "Planning", "Robin Ellis", "East hall"],
    ["Path lighting", "Active", "Kim Gray", "Orchard"],
  ].map(([project, stage, coordinator, site], i) => ({
    ...record,
    id: "project-" + i,
    values: {
      [field]: project,
      [ws]: stage,
      [id]: coordinator,
      [recordId]: site,
    },
  }));
  const layout = {
    mode: "cards",
    title: field,
    details: [id, recordId],
    visual: { kind: "board", lane: ws },
    page: {
      position: "below",
      sections: [
        { heading: "Project details", fields: [id, recordId], columns: 2 },
      ],
    },
  };
  let allowed = true;
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Community projects" }] }),
  );
  await page.route(url + "*", (r) => {
    const board = new URL(r.request().url()).searchParams.get("board");
    if (board) expect(board).toBe(ws);
    return r.fulfill({
      json: {
        fields,
        table_id: id,
        table_version: 1,
        version: 1,
        can_create: false,
        defaults: {},
        layout: { hidden: [], sorts: [], filters: [] },
        page: { records, next_cursor: null },
        ...(board
          ? { board: { counts: [2, 2, 1, 0], pages: [0, 0, 0, 0], size: 10 } }
          : {}),
      },
    });
  });
  await page.route(url + "/interfaces", (r) => r.fulfill({ json: [] }));
  await page.route(url + "/published", (r) =>
    r.fulfill({
      json: allowed ? [{ id, version: 1, name: "Project review", layout }] : [],
    }),
  );
  await button("Interfaces").click();
  const choose = page.getByRole("combobox", { name: "Published interface" });
  await choose.selectOption(id);
  const board = page.getByRole("region", { name: "Record board" });
  await expect(board).toContainText("5 records in this view");
  await expect(button("Customize")).toBeDisabled();
  await expect(button("Edit record")).toHaveCount(0);
  await expect(button("Add record")).toHaveCount(0);
  await expect(board.locator('[draggable="true"],.board-move')).toHaveCount(0);
  await button("Open Spring planting").press("Enter");
  await expect(button("Open Spring planting")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".pb-detail")).toContainText("Sam Rivera");
  await button("Back to records").click();
  await expect(button("Open Spring planting")).toBeFocused();
  await checkPhaseAccessibility(page);
  await page
    .locator(".interfaces")
    .screenshot({ path: info.outputPath("published-board.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  allowed = false;
  await expect(board).toHaveCount(0, { timeout: 11000 });
  await expect(page.locator(".pb-detail")).toHaveCount(0);
  await expect(page.getByText(/This publication is unavailable/)).toBeVisible();
});

test("saved view grouped measures preserve nulls, fit phones and clear revoked data", async ({
  page,
}, info) => {
  const root = "**/api/v1/workspaces/" + ws + "/views";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  let revoked = false;
  await page.route(root, (r) =>
    r.fulfill({ json: [{ id, name: "Project budget" }] }),
  );
  await page.route(root + "/" + id + "*", (r) => {
    const params = new URL(r.request().url()).searchParams;
    const group_by = params.get("group_by");
    const measure = params.get("measure");
    const parent_relationship = params.get("parent_relationship");
    if (revoked && measure) return r.fulfill({ status: 403, json: {} });
    const fields = [
      { id: field, name: "Team", kind: "text", options: [], version: 1 },
      ...(revoked
        ? []
        : [
            {
              id: ws,
              name: "Cost",
              kind: "currency",
              options: ["EUR"],
              version: 1,
            },
          ]),
    ];
    const groups = ["Garden", null, ""].map((key, i) => ({
      key,
      records: i === 0 ? 2 : 1,
      values: measure
        ? {
            field: measure,
            filled: i === 0 ? 2 : 0,
            sum: i === 0 ? "12.5" : null,
            average: i === 0 ? "6.25" : null,
            minimum: i === 0 ? "-1" : null,
            maximum: i === 0 ? "13.5" : null,
          }
        : null,
      range: measure && i === 0 ? "14.5" : null,
    }));
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        defaults: {},
        can_create: false,
        layout: { hidden: [], filters: [], sorts: [] },
        page: { records: [], next_cursor: null },
        summaries: params.has("summaries")
          ? {
              records: 4,
              fields: fields.map((f) => ({ field: f.id, filled: 2 })),
            }
          : undefined,
        report_parents: revoked
          ? []
          : [
              {
                relationship: recordId,
                parent: "Departments",
                name: "Assigned department",
                fields: [
                  { id, kind: "text", name: "Department name", options: [] },
                ],
              },
            ],
        grouped: group_by
          ? {
              group_by,
              measure,
              parent_relationship,
              groups: parent_relationship
                ? groups.map((g, i) => ({
                    ...g,
                    key: i === 2 ? null : "Design",
                    parent_record: [field, ws][i],
                  }))
                : groups,
              truncated: false,
            }
          : undefined,
      },
    });
  });
  await goToPage(page, "Views");
  await button("Summaries").click();
  await expect(button("Grouped measures")).toBeEnabled();
  await button("Grouped measures").press("Enter");
  const report = page.getByRole("region", { name: "Grouped results" });
  await expect(report.getByRole("rowheader")).toHaveText([
    "Garden",
    "Blank",
    "Empty text",
  ]);
  await page.getByLabel("Numeric measure").selectOption(ws);
  await expect(report.locator("tbody tr").first().locator("td")).toHaveText([
    "2",
    "2",
    "12.5",
    "6.25",
    "-1",
    "13.5",
    "14.5",
  ]);
  await expect(report.locator("tbody tr").last().locator("td")).toHaveText([
    "1",
    "0",
    "—",
    "—",
    "—",
    "—",
    "—",
  ]);
  await page.setViewportSize({ width: 360, height: 820 });
  await checkPhaseAccessibility(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("groups-phone.png") });
  await page.getByLabel("Group source").selectOption(recordId);
  await expect(page.getByLabel("Parent label")).toHaveValue(id);
  await expect(report.getByRole("rowheader", { name: /Design/ })).toHaveCount(
    2,
  );
  await expect(report).toContainText("Unmatched");
  await expect(report).toContainText("14.5");
  await checkPhaseAccessibility(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await button("Build chart").press("Enter");
  const preview = page.getByRole("figure", { name: "Chart preview" });
  await expect(preview).toContainText("12.5 EUR");
  await expect(preview.getByRole("listitem")).toHaveCount(3);
  await page.getByLabel("Chart title").fill("Department spending");
  await page.getByLabel("Calculation").selectOption("minimum");
  await expect(preview.locator("strong")).toHaveText(["-1 EUR", "—", "—"]);
  await page.getByLabel("Chart style").selectOption("donut");
  await expect(preview).toContainText("additive sum");
  await page.getByLabel("Calculation").selectOption("records");
  await expect(preview.locator(".plot-ring")).toBeVisible();
  await page.getByLabel("Show values").uncheck();
  await expect(preview.getByRole("listitem").first()).toContainText("50.0%");
  await page.getByLabel("Chart style").selectOption("columns");
  await checkPhaseAccessibility(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBeTruthy();
  await button("Reset chart").click();
  await expect(page.getByLabel("Chart title")).toHaveValue("");
  await expect(page.getByLabel("Chart style")).toHaveValue("bars");
  await expect(page.getByLabel("Show values")).toBeChecked();
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("chart-builder-phone.png") });
  await page.setViewportSize({ width: 1360, height: 900 });
  await page
    .getByRole("region", { name: "View summaries" })
    .screenshot({ path: info.outputPath("chart-builder.png") });
  revoked = true;
  await button("Refresh").click();
  await expect(report).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "View summaries" }),
  ).toContainText("Team");
  await expect(
    page.getByRole("region", { name: "View summaries" }),
  ).not.toContainText(/Cost|14\.5|Design|Departments/);
});

test("saved view chart builder compares precise values and explains invalid donuts", async ({
  page,
}, info) => {
  const root = "**/api/v1/workspaces/" + ws + "/views";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  let revision = 1;
  const names = [
    "Local history",
    "Natural science",
    "Architecture",
    "Illustration",
    "Travel",
    "Poetry",
  ];
  const fields = [
    { id: field, name: "Collection", kind: "text", options: [], version: 1 },
    { id: ws, name: "Pages", kind: "decimal", options: [], version: 1 },
  ];
  await page.route(root, (r) =>
    r.fulfill({ json: [{ id, name: "Reading list" }] }),
  );
  await page.route(root + "/" + id + "*", (r) => {
    const params = new URL(r.request().url()).searchParams;
    const group_by = params.get("group_by"),
      measure = params.get("measure");
    const groups = names.map((key, i) => ({
      key,
      records: 8 - i,
      values: measure
        ? {
            field: ws,
            filled: 8 - i,
            sum: String([1320, 2410, 910, 1620, 740, 395][i]),
            average: "0",
            minimum: "0",
            maximum: i < 2 ? "900719925474099" + (2 + i) + ".01" : "0",
          }
        : null,
      range: "0",
    }));
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        defaults: {},
        can_create: false,
        layout: { hidden: [], filters: [], sorts: [] },
        page: { records: [], next_cursor: null },
        reports: {
          preferred: null,
          version: 0,
          items: [
            {
              id,
              version: revision,
              shared: false,
              name: "Collection totals",
              config: {
                group_by: field,
                measure: ws,
                chart: {
                  style: "bars",
                  metric: "sum",
                  title: "Library totals",
                  order: "low",
                  showValues: true,
                },
              },
            },
          ],
        },
        summaries: params.has("summaries")
          ? {
              records: 33,
              fields: fields.map((f) => ({ field: f.id, filled: 33 })),
            }
          : undefined,
        grouped: group_by
          ? { group_by, measure, groups, truncated: false }
          : undefined,
      },
    });
  });
  await goToPage(page, "Views");
  await button("Summaries").click();
  await button("Build chart").click();
  const preview = page.getByRole("figure", { name: "Chart preview" });
  await expect(preview.getByRole("listitem")).toHaveCount(6);
  await page.getByLabel("Numeric measure").selectOption(ws);
  await expect(preview.locator("strong").first()).toHaveText("2410");
  await page.getByLabel("Chart title").fill("Pages by collection");
  const panel = page.getByRole("region", { name: "View summaries" });
  await page.getByLabel("Chart style").selectOption("donut");
  await expect(preview.locator(".plot-ring")).toBeVisible();
  await panel.screenshot({ path: info.outputPath("collections.png") });
  await page.getByLabel("Chart style").selectOption("columns");
  await panel.screenshot({ path: info.outputPath("columns.png") });
  await page.getByLabel("Calculation").selectOption("maximum");
  await expect(preview.locator("strong").first()).toHaveText(
    "9007199254740993.01",
  );
  await page.getByLabel("Chart order").selectOption("label");
  await expect(preview.getByRole("listitem").first()).toContainText(
    "Architecture",
  );
  await page.getByLabel("Calculation").selectOption("minimum");
  await page.getByLabel("Chart style").selectOption("donut");
  await expect(preview).toContainText("additive sum");
  await page.getByLabel("Chart style").selectOption("bars");
  await expect(preview.locator("strong")).toHaveText(names.map(() => "0"));
  await page.getByLabel("Saved reports").selectOption(id);
  await expect(page.getByLabel("Chart title")).toHaveValue("Library totals");
  await expect(preview.locator("strong").first()).toHaveText("395");
  await expect(button("Update report")).toBeVisible();
  await page.getByLabel("Chart title").fill("Edited title");
  revision++;
  await button("Refresh").click();
  await expect(page.getByText(/This report changed/)).toBeVisible();
  await expect(page.getByLabel("Chart title")).toHaveValue("Edited title");
  await expect(button("Update report")).toHaveCount(0);
  await button("Reload report").click();
  await expect(page.getByLabel("Chart title")).toHaveValue("Library totals");
  const library = page.getByRole("group", { name: "Report library" });
  await expect(library).toBeVisible();
  expect(
    await library.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test("saved view summaries keep calendar gaps distinct from zero at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const root = "**/api/v1/workspaces/" + ws + "/views";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const fields = [
    { id: field, name: "Day", kind: "date", options: [], version: 1 },
    { id: ws, name: "Units", kind: "decimal", options: [], version: 1 },
  ];
  await page.route(root, (r) =>
    r.fulfill({ json: [{ id, name: "Daily totals" }] }),
  );
  let changed = false;
  await page.route(root + "/" + id + "*", (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.has("drill")) {
      if (changed)
        return r.fulfill({ status: 409, json: { code: "conflict" } });
      expect(q.get("measured")).toBe("true");
      expect(q.get("drill")).toBe("period-0");
      expect(q.get("time_zone")).toBe("America/Chicago");
      return r.fulfill({
        json: {
          layout: { hidden: [] },
          fields,
          page: {
            records: [
              {
                id: recordId,
                revision: 1,
                values: { [field]: "2028-01-12", [ws]: "0" },
              },
            ],
            next_cursor: null,
          },
        },
      });
    }
    const period = q.get("period");
    const measure = q.get("measure");
    const groups = ["2028-01-01", "2028-02-01", "2028-03-01"].map((key, i) => ({
      key,
      drill: i === 1 ? undefined : "period-" + i,
      records: i === 1 ? 0 : 1,
      values: measure && i !== 1 ? { sum: i ? "-4" : "0", filled: 1 } : null,
    }));
    return r.fulfill({
      json: {
        table_id: id,
        table_version: 1,
        version: 1,
        fields,
        defaults: {},
        can_create: false,
        layout: { hidden: [], filters: [], sorts: [] },
        page: { records: [], next_cursor: null },
        summaries: q.has("summaries")
          ? {
              records: 2,
              fields: fields.map((f) => ({ field: f.id, filled: 2 })),
            }
          : undefined,
        grouped: period
          ? {
              group_by: field,
              measure,
              groups,
              truncated: false,
              series: {
                period,
                periods: Number(q.get("periods")),
                time_zone: q.get("time_zone"),
              },
            }
          : undefined,
      },
    });
  });
  await button("Open navigation").click();
  await goToPage(page, "Views");
  await button("Summaries").click();
  await button("Time series").click();
  await page
    .getByRole("combobox", { name: "Periods", exact: true })
    .selectOption("3");
  await page.getByLabel("Numeric measure").selectOption(ws);
  const plot = page.getByRole("region", { name: "Chart values" });
  await expect(plot.locator("strong")).toHaveText(["0", "No records", "-4"]);
  await expect(page.getByLabel("Chart order")).toBeDisabled();
  await page
    .getByRole("combobox", { name: "End at", exact: true })
    .selectOption("today");
  await page
    .getByRole("combobox", { name: "Time zone", exact: true })
    .selectOption("America/Chicago");
  await expect(plot.locator("strong")).toHaveText(["0", "No records", "-4"]);
  const january = plot.getByRole("button", { name: "2028-01" });
  await expect(plot.getByRole("button", { name: "2028-02" })).toHaveCount(0);
  await january.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Contributing records" });
  await expect(dialog.locator("tbody tr")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(january).toBeFocused();
  changed = true;
  await january.click();
  await expect(dialog.getByRole("alert")).toContainText("result changed");
  await expect(dialog.locator("tbody tr")).toHaveCount(0);
  await button("Back to report").click();
  await expect(
    page.getByRole("combobox", { name: "Time zone", exact: true }),
  ).toHaveValue("America/Chicago");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

test("interface builder composes responsive dashboard charts and clears denied values", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views";
  const root = base + "/" + id;
  const fields = [
    { name: "Stage", id: field, kind: "text", options: [], version: 1 },
    { name: "Team", id: ws, kind: "text", options: [], version: 1 },
  ];
  const view = {
    version: 1,
    table_version: 1,
    table_id: id,
    fields,
    layout: { hidden: [], filters: [], sorts: [] },
    page: {
      records: [
        { id: recordId, values: { [field]: "Planning", [ws]: "West" } },
      ],
      next_cursor: null,
    },
  };
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Projects" }] }),
  );
  let received;
  await page.route(root, (r) => {
    received = r.request().postDataJSON();
    return r.fulfill({ json: view });
  });
  await page.route(root + "?summaries=true", (r) =>
    r.fulfill({ json: { ...view, reports: { items: [], version: 0 } } }),
  );
  for (const path of ["/interfaces", "/published"])
    await page.route(root + path, (r) => r.fulfill({ json: [] }));
  let deny = false;
  await page.route(root + "/dashboard/export", (r) => {
    if (deny) return r.fulfill({ status: 403, json: {} });
    const {
      dashboard: { panels, filters },
      blocks,
    } = r.request().postDataJSON();
    const count = filters?.length ? 41 : 120;
    return r.fulfill({
      json: {
        summaries: blocks.map(() => ({
          records: count,
          included: count,
          errors: 0,
          value: String(count),
          bars: [],
          other: 0,
        })),
        charts: panels.map((panel: { config: { group_by: string } }) => {
          const group_by = panel.config.group_by;
          return {
            category: fields.find((f) => f.id === group_by),
            grouped: {
              group_by,
              truncated: false,
              groups: (filters?.length
                ? [group_by === field ? "Planning" : "West"]
                : group_by === field
                  ? ["In progress", "Planning", "Completed"]
                  : ["West", "Central", "East"]
              ).map((key, i) => ({
                key,
                records: filters?.length ? 41 : [58, 41, 21][i],
                drill: "sample-" + i,
              })),
            },
          };
        }),
      },
    });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Interfaces");
  await click("Customize");
  const source = page.getByRole("combobox", { name: "Chart source" });
  for (const key of [field, ws]) {
    await source.selectOption("field-" + key);
    await click("Add chart");
  }
  await page.getByLabel("Chart 2 style").selectOption("columns");
  await page.getByLabel("Chart 1 title").fill("Project progress");
  await click("Add summary");
  const grid = page.getByRole("region", { name: "Dashboard charts" });
  await expect(grid.locator("figure")).toHaveCount(2);
  await expect(grid).toContainText("Project progress");
  await expect(page.locator(".summary-grid")).toContainText("120");
  const preview = page.locator(".pb-viewport");
  await expect(preview.locator(".pb-collection")).toContainText("Planning");
  const wide = page.getByLabel("Full width chart 1");
  await wide.check();
  await click("Done");
  const firstTile = grid.locator(".dashboard-tile").first();
  await expect(firstTile).toHaveAttribute("data-wide", "true");
  await expect
    .poll(() =>
      firstTile.evaluate((tile) =>
        Math.abs(tile.offsetWidth - tile.parentElement!.clientWidth),
      ),
    )
    .toBeLessThanOrEqual(1);
  await click("Customize");
  await wide.uncheck();
  await click("Phone");
  const columns = async () => {
    const tiles = page.locator(".dashboard-grid > .dashboard-tile");
    const a = await tiles.nth(0).boundingBox({ timeout: 2000 });
    const b = await tiles.nth(1).boundingBox({ timeout: 2000 });
    return !a || !b ? 0 : Math.abs(a.y - b.y) < 1 ? 2 : 1;
  };
  await expect.poll(columns).toBe(1);
  await click("Done");
  await expect.poll(columns).toBe(2);
  await checkPhaseAccessibility(page);
  await grid.screenshot({ path: info.outputPath("dashboard.png") });
  await preview.screenshot({ path: info.outputPath("dashboard-page.png") });
  await page.setViewportSize({ width: 360, height: 800 });
  await expect.poll(columns).toBe(1);
  await preview.screenshot({ path: info.outputPath("dashboard-phone.png") });
  expect(
    await grid.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await click("Filter by chart");
  await grid.getByRole("button", { name: "Planning", exact: true }).click();
  await expect(page.locator(".summary-grid")).toContainText("41");
  expect(received).toEqual([{ field, value: "Planning" }]);
  await expect(grid.locator("figure")).toHaveCount(2);
  await expect(grid).not.toContainText("Completed");
  await expect(grid).toContainText("West");
  await expect(preview.locator(".pb-collection")).toContainText("Planning");
  expect(
    await preview.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await preview.screenshot({ path: info.outputPath("linked-phone.png") });
  await page.setViewportSize({ width: 1280, height: 900 });
  await preview.screenshot({ path: info.outputPath("linked.png") });
  await click("Reset filters");
  await expect(grid).toContainText("Completed");
  await expect(page.locator(".summary-grid")).toContainText("120");
  await goToPage(page, "Views");
  await click("Interfaces");
  await expect(grid).toContainText("Project progress");
  deny = true;
  await click("Customize");
  await click("Move chart 2 up");
  await expect(page.getByText(/Dashboard unavailable/)).toBeVisible();
  await expect(grid).toHaveCount(0);
});

test("interface builder verifies published dashboard exports and clears withdrawn results", async ({
  page,
}, info) => {
  const base = "**/api/v1/workspaces/" + ws + "/views",
    root = base + "/" + id;
  const category = {
    id: field,
    name: "Stage",
    kind: "text",
    version: 1,
    options: [],
  };
  const freshness = {
    checked_at: "2026-12-30T15:00:00Z",
    mirrored: true,
    paused: true,
    captured_at: "2026-12-30T14:00:00Z",
    published_at: "2026-12-30T14:05:00Z",
  };
  const publication = { id: recordId, version: 2 };
  const panels = [
    {
      wide: true,
      config: {
        group_by: field,
        chart: {
          title: "Project progress",
          metric: "records",
          style: "bars",
          order: "high",
          showValues: true,
        },
      },
    },
  ];
  const release = {
    ...publication,
    name: "Progress",
    layout: { panels, title: field, details: [], mode: "cards" },
  };
  const charts = [
    {
      category,
      grouped: {
        group_by: field,
        truncated: false,
        groups: [
          { key: "Planning", records: 7 },
          { key: "Completed", records: 3 },
        ],
      },
    },
  ];
  let available = true;
  await page.route(base, (r) =>
    r.fulfill({ json: [{ id, name: "Projects" }] }),
  );
  await page.route(root + "*", (r) =>
    r.fulfill({
      json: {
        version: 1,
        table_version: 1,
        table_id: id,
        fields: [category],
        freshness,
        layout: { hidden: [], filters: [], sorts: [] },
        page: {
          records: [{ id: recordId, values: { [field]: "Planning" } }],
          next_cursor: null,
        },
      },
    }),
  );
  await page.route(root + "/interfaces", (r) => r.fulfill({ json: [] }));
  await page.route(root + "/published", (r) =>
    r.fulfill({ json: available ? [release] : [] }),
  );
  let exportRequested = false;
  await page.route(root + "/dashboard/export", (r) => {
    expect(r.request().postDataJSON().dashboard.publication).toEqual(
      publication,
    );
    if (!available) return r.fulfill({ status: 403, json: {} });
    if (!exportRequested)
      return r.fulfill({ json: { freshness, charts, summaries: [] } });
    return r.fulfill({
      json: {
        freshness,
        summaries: [],
        charts: [
          {
            category,
            grouped: {
              ...charts[0]!.grouped,
              groups: [{ key: '=Example, "quoted"', records: 8 }],
            },
          },
        ],
      },
    });
  });
  await page.getByRole("button", { name: "Interfaces", exact: true }).click();
  const scoped = page.waitForRequest((r) =>
    r.url().includes("publication=" + recordId + "&publication_version=2"),
  );
  await page
    .getByRole("combobox", { name: "Published interface" })
    .selectOption(recordId);
  await scoped;
  const grid = page.getByRole("region", { name: "Dashboard charts" });
  await expect(grid).toContainText("Planning");
  await expect(page.getByText(/Source captured/)).toContainText("Sync paused");
  const download = page.getByRole("button", { name: "Export dashboard CSV" });
  await checkPhaseAccessibility(page);
  await page
    .locator(".pb-viewport")
    .screenshot({ path: info.outputPath("published-dashboard.png") });
  await page.setViewportSize({ width: 360, height: 800 });
  const preview = page.locator(".pb-viewport");
  expect(
    await preview.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const file = page.waitForEvent("download");
  exportRequested = true;
  await download.click();
  const completed = await file;
  expect(completed.suggestedFilename()).toBe("Dashboard.csv");
  const stream = await completed.createReadStream();
  let csv = "";
  for await (const chunk of stream) csv += chunk.toString();
  expect(csv).toContain(`"'=Example, ""quoted"""`);
  expect(csv).toContain(freshness.captured_at);
  expect(csv).not.toContain("Planning");
  await expect(page.getByText("CSV ready.")).toBeVisible();
  available = false;
  await download.click();
  await expect(page.getByText(/This publication is unavailable/)).toBeVisible();
  await expect(grid).toHaveCount(0);
  await expect(download).toHaveCount(0);
  await expect(page.locator(".pb-collection")).toHaveCount(0);
});

test("workspace search and the user menu work across pages and mobile widths", async ({
  page,
}, info) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const menu = button("Local owner, user menu");
  await button("Collapse navigation").click();
  await page.keyboard.press("Meta+k");
  const search = page.getByRole("searchbox", { name: "Find a table or page" });
  await expect(search).toBeFocused();
  await search.fill("server");
  await search.press("ArrowDown");
  await expect(button("System")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Studio server and storage" }),
  ).toBeVisible();
  await button("Open navigation").click();
  await menu.click();
  await expect(button("Profile")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.click();
  await button("Personal preferences").click();
  await expect(
    page.getByRole("heading", { name: "Personal preferences" }),
  ).toBeVisible();
  await expect(page.getByLabel("Editing preferences for")).toHaveCount(0);
  await button("Settings").click();
  await button("Defaults").click();
  await expect(page.getByLabel("Editing preferences for")).toHaveValue(
    "workspace",
  );
  await page.keyboard.press("Control+k");
  await search.fill("planning");
  await expect(page.locator(".nav-results")).toContainText(table.name);
  await checkPhaseAccessibility(page);
  await page.screenshot({ path: info.outputPath("search.png") });
  await search.press("Enter");
  await expect(page.locator(".studio-scroll")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Open navigation").click();
  await menu.click();
  await checkPhaseAccessibility(page);
  await page.screenshot({ path: info.outputPath("menu-phone.png") });
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.click();
  await button("Profile").click();
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await page.route(path + "/" + id + "/favorite", async (r) => {
    expect(r.request().postDataJSON().favorite).toBe(true);
    await r.fulfill({ json: true });
  });
  const favorite = page.getByRole("checkbox", { name: /Studio projects/ });
  await favorite.click();
  await expect(favorite).toBeEnabled();
  await expect(favorite).toBeChecked();
  await button("Open navigation").click();
  await expect(
    page.getByRole("button", { name: /Favorite table Studio projects/ }),
  ).toBeVisible();
  await menu.click();
  await button("Disconnect").click();
  await expect(
    page.getByRole("heading", { name: "Welcome to Arcavin Studio" }),
  ).toBeVisible();
  await expect(page.locator(".nav-account")).toHaveCount(0);
});

test("dataset folders, pinned views and the saved view directory share one table context", async ({
  page,
}, info) => {
  const base = `**/api/v1/workspaces/${ws}`;
  const views = [
    { id: field, name: "By budget", table_id: id },
    { id: recordId, name: "Large projects", table_id: id },
    { id: ws, name: "Other table view", table_id: ws },
  ];
  await page.route(base + "/views", (r) => r.fulfill({ json: views }));
  await page.route(base + "/views/*", (r) =>
    r.fulfill({
      json: {
        fields: table.fields,
        layout: { hidden: [], filters: [], sorts: [] },
        table_id: id,
        version: 1,
        page: { records: [record], next_cursor: null },
      },
    }),
  );
  await page.route(base + "/datasets", (r) =>
    r.fulfill({
      json: [
        { id: ws, name: "Planning", version: 1 },
        { id: field, name: "Archive", version: 1 },
      ],
    }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const switcher = page.locator(".vm-switch");
  await button("Overview").click();
  await expect(page.locator(".view-directory")).toContainText("By budget");
  await expect(page.locator(".work-nav")).not.toContainText("Views");
  await button("Archive options").click();
  await page.locator(".tn-actions").getByText("New table").click();
  await expect(page.getByRole("dialog", { name: "New table" })).toBeVisible();
  await button("Cancel").click();
  await page.getByRole("button", { name: /^Open Studio projects/ }).click();
  await switcher.click();
  await expect(button("Open By budget")).toBeVisible();
  await expect(button("Open Other table view")).toHaveCount(0);
  await button("Pin Large projects").click();
  await page.getByRole("searchbox", { name: "Find a view" }).fill("budget");
  await page.keyboard.press("Enter");
  await expect(switcher).toHaveAccessibleName("Views · By budget");
  await expect(
    page.getByRole("region", { name: "View records" }),
  ).toBeVisible();
  await button("Large projects").click();
  await expect(switcher).toHaveAccessibleName("Views · Large projects");
  await expect(switcher).toBeEnabled();
  await page.screenshot({ path: info.outputPath("saved-tab.png") });
  await checkPhaseAccessibility(page);
  await switcher.click();
  await button("Open All records").click();
  await expect(page.locator(".studio-scroll")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await switcher.click();
  await button("Open Large projects").click();
  await expect(switcher).toHaveAccessibleName("Views · Large projects");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("searchbox", { name: "Find a table or page" });
  await search.fill("by budget");
  await search.press("Enter");
  await expect(switcher).toHaveAccessibleName("Views · By budget");
  await expect(page.locator(".data-path")).toHaveAttribute("data-table-id", id);
});
test("folder actions stay on the table and paired publication stays compact", async ({
  page,
}, info) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const folders = [{ id: ws, name: "Planning", version: 1 }];
  await page.route("**/datasets", async (r) => {
    if (r.request().method() === "POST") {
      const { name } = r.request().postDataJSON();
      folders.push({ id: field, name, version: 1 });
      return r.fulfill({ json: folders[1] });
    }
    await r.fulfill({ json: folders });
  });
  await button("Add dataset").click();
  const dialog = page.getByRole("dialog", { name: "New dataset" });
  await dialog.getByLabel("Dataset name").fill("Reading");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(button("Reading, dataset")).toBeVisible();
  await expect(page.locator(".studio-scroll")).toBeVisible();
  await button("Planning options").click();
  await page.locator(".tn-actions").getByText("Rename dataset").click();
  await expect(page.getByLabel("Dataset name")).toHaveValue("Planning");
  await page.keyboard.press("Escape");
  await expect(page.locator(".studio-scroll")).toBeVisible();
  await page.route(path + "/" + id, (r) =>
    r.fulfill({
      json: {
        ...table,
        mirror: {
          source_id: ws,
          source_table: { schema: "public", table: "inventory" },
          paired: true,
          enabled: false,
          version: 1,
          state: "published",
          published_at: "2026-12-30T12:00:00Z",
          incremental: true,
        },
      },
    }),
  );
  await button("Reload table").click();
  await expect(page.getByText("Paired sync", { exact: true })).toBeVisible();
  await expect(page.getByText("Individual sync paused")).toHaveCount(0);
  await expect(button("Sync now")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("paired-table.png") });
  await button("Filter").click();
  await expect(page.locator("#view-filters")).toBeFocused();
  await button("Cancel").click();
  await expect(button("Views · All records")).toBeVisible();
});

test("quick entry submits once, repeats and preserves an expanded draft", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const saved: string[] = [];
  await page.route(path + "/" + id + "/records", async (r) => {
    const values = r.request().postDataJSON().values;
    saved.push(values[field]);
    await r.fulfill({ status: 201, json: { ...record, values } });
  });
  await button("Add row").click();
  const cell = page.getByLabel("New record · Exact monthly budget");
  await expect(cell).toBeFocused();
  await cell.fill("oops");
  await cell.press("Enter");
  await expect(page.locator(".entry-bar")).toContainText(
    "Enter a decimal number",
  );
  await cell.fill("0");
  await cell.press("Enter");
  await expect(cell).toHaveValue("");
  await expect(cell).toBeFocused();
  await cell.press("Escape");
  await page.keyboard.press("Alt+Enter");
  await cell.fill("123.456");
  await button("Expand draft").click();
  await expect(
    page.locator("dialog").getByLabel("Exact monthly budget"),
  ).toHaveValue("123.456");
  await button("Create record").click();
  await expect(page.getByText("Record saved.", { exact: true })).toBeVisible();
  expect(saved).toEqual(["0", "123.456"]);
});
test("record menu, bulk copies and pasted rows use writable values", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const batches: unknown[] = [];
  await page.route(path + "/" + id + "/records/batch", (r) => {
    batches.push(r.request().postDataJSON().change);
    return r.fulfill({ json: { ids: [recordId] } });
  });
  await button("Record actions 1").click();
  await button("Duplicate record").click();
  await expect(
    page.locator("dialog").getByLabel("Exact monthly budget"),
  ).toHaveValue(record.values[field]);
  page.once("dialog", (d) => d.accept());
  await button("Close drawer").click();
  await page.getByLabel("Select record 1").check();
  await button("Duplicate selected").click();
  await expect(button("Create copies")).toBeEnabled();
  await button("Create copies").click();
  await expect(page.locator(".batch-dialog")).toHaveCount(0);
  expect(batches[0]).toEqual({ operation: "create", rows: [record.values] });
  await button("More ways to add").click();
  await button("Add multiple records").click();
  await page
    .getByLabel("Paste tab-separated rows without headers")
    .fill("0\n42");
  await expect(button("Add records")).toBeEnabled();
  await expect(page.locator(".batch-dialog")).toContainText("2 records");

  await button("Add records").click();
  await expect(page.locator(".batch-dialog")).toHaveCount(0);
  expect(batches[1]).toEqual({
    operation: "create",
    rows: [{ [field]: "0" }, { [field]: "42" }],
  });
});
test("phone plus opens a form and leaves the grid untouched on cancel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Start new row" }).click();
  await expect(page.locator("dialog.record-drawer")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".record-drawer")).toHaveCount(0);
  await expect(page.locator(".record-rail")).toHaveCount(1);
});
