import { mockAppearance } from "./appearance-fixture";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const workspace = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "My workspace",
  version: 1,
};
const identity = {
  principal_id: "22222222-2222-4222-8222-222222222222",
  display_name: "Local owner",
  kind: "human",
  workspace_id: workspace.id,
  role: "owner",
  scopes: ["workspace_read", "workspace_manage"],
  table_ids: null,
  expires_at: "2030-01-01T00:00:00Z",
};
const token = "avm_" + "a".repeat(64); // Synthetic UI fixture only.
test.beforeEach(async ({ page }) => {
  await mockAppearance(page);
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
  await page.route(`**/api/v1/workspaces/${workspace.id}`, (r) =>
    r.fulfill({ json: workspace }),
  );
  await page.goto("/");
  await page.getByText("Use an API token", { exact: true }).click();
});
async function connect(page: import("@playwright/test").Page) {
  await page.getByLabel("Access token").fill(token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
}
test("owner signs in, renames with a revision, and disconnects without persistent credentials", async ({
  page,
}) => {
  await connect(page);
  await expect(
    page.getByRole("heading", { name: "Welcome, Local owner." }),
  ).toBeVisible();
  await page.route(`**/api/v1/workspaces/${workspace.id}`, async (r) => {
    expect(r.request().headers().authorization).toBe(`Bearer ${token}`);
    expect(r.request().postDataJSON()).toEqual({
      name: "Planning",
      expected_version: 1,
    });
    await r.fulfill({ json: { ...workspace, name: "Planning", version: 2 } });
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Workspace name").fill("Planning");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Workspace name saved.")).toBeVisible();
  expect(
    await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
    })),
  ).toEqual({ local: 0, session: 0 });
  await page.getByRole("button", { name: /user menu$/ }).click();
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByLabel("Access token")).toHaveValue("");
});
test("viewer has no workspace edit control; revoked access is cleared", async ({
  page,
}) => {
  await page.route("**/api/v1/me", (r) =>
    r.fulfill({
      json: { ...identity, role: "viewer", scopes: ["workspace_read"] },
    }),
  );
  await connect(page);
  await expect(page.getByText("Read only", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save name" })).toHaveCount(0);
  await page.route("**/api/v1/me", (r) => r.fulfill({ status: 401, json: {} }));
  await page.getByRole("button", { name: "Refresh access" }).click();
  await expect(page.getByRole("alert")).toContainText("expired, or revoked");
  await expect(page.getByLabel("Access token")).toHaveValue("");
});
test("conflict requires refresh and storage failure remains visible", async ({
  page,
}) => {
  await connect(page);
  await expect(
    page.getByRole("heading", { name: "Welcome, Local owner." }),
  ).toBeVisible();
  await page.route(`**/api/v1/workspaces/${workspace.id}`, (r) =>
    r.fulfill({ status: 409, json: {} }),
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("alert")).toContainText("Refresh before saving");
  await page.route("**/api/v1/me", (r) => r.fulfill({ status: 503, json: {} }));
  await page.getByRole("button", { name: "Refresh access" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "storage is not available",
  );
  await page.getByRole("button", { name: /user menu$/ }).click();
  await expect(
    page.getByRole("button", { name: "Disconnect", exact: true }),
  ).toBeVisible();
});
test("loading disables duplicate sign-in; malformed identity does not grant access", async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/v1/me", async (r) => {
    await gate;
    await r.fulfill({ json: { ...identity, kind: ["human"] } });
  });
  await connect(page);
  await expect(
    page.getByRole("button", { name: "Connecting…" }),
  ).toBeDisabled();
  release();
  await expect(page.getByRole("alert")).toContainText("Invalid identity");
  await expect(page.getByLabel("Access token")).toHaveValue("");
});
for (const width of [1440, 390])
  test(`access keyboard and accessibility at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.getByLabel("Access token").focus();
    await page.keyboard.type(token);
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Connect", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Welcome, Local owner." }),
    ).toBeVisible();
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
      path: testInfo.outputPath(`access-${width}.png`),
      fullPage: true,
    });
  });
