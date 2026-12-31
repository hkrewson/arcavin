import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const system = {
  product: "Arcavin",
  version: "0.1.0",
  api_version: "v1",
  storage: "available",
  capabilities: [],
};

test("renders server-confirmed state and connection details", async ({
  page,
}) => {
  await page.route("**/api/v1/system", (route) =>
    route.fulfill({ json: system }),
  );
  await page.goto("/");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByLabel("Access token")).not.toBeVisible();
  const id = "11111111-1111-4111-8111-111111111111";
  await page.route("**/api/v1/auth/login", (r) =>
    r.fulfill({ json: { session_id: id } }),
  );
  await page.route("**/api/v1/me", (r) =>
    r.fulfill({
      json: {
        principal_id: id,
        display_name: "Sam",
        workspace_id: id,
        kind: "human",
        role: "viewer",
        scopes: ["workspace_read"],
        table_ids: null,
        expires_at: "2030-01-01T00:00:00Z",
      },
    }),
  );
  await page.route("**/api/v1/workspaces/" + id, (r) =>
    r.fulfill({ json: { id, name: "Planning", version: 1 } }),
  );
  await page.getByLabel("Username").fill("sam");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in to Studio" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "System", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Connected");
  await expect(
    page.getByRole("heading", { name: "Studio server and storage" }),
  ).toBeVisible();
  await expect(page.locator("dd").filter({ hasText: "v1" })).toBeVisible();
});

test("retains a truthful partial state when the database is unavailable", async ({
  page,
}) => {
  await page.route("**/api/v1/system", (route) =>
    route.fulfill({ json: { ...system, storage: "unavailable" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("server is reachable");
});

test("recovers from network errors through retry", async ({ page }) => {
  let failing = true;
  await page.route("**/api/v1/system", (route) =>
    failing
      ? route.abort("connectionrefused")
      : route.fulfill({ json: system }),
  );
  await page.goto("/");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText(
    "couldn’t reach the server",
  );
  failing = false;
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const invalidStorage of ["maybe", ["available"]]) {
  test(`rejects malformed API storage ${JSON.stringify(invalidStorage)}`, async ({
    page,
  }) => {
    await page.route("**/api/v1/system", (route) =>
      route.fulfill({ json: { ...system, storage: invalidStorage } }),
    );
    await page.goto("/");
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText("API contract");
    await expect(page.getByLabel("Username")).toBeVisible();
  });
}

test("shows loading and prevents duplicate refresh", async ({ page }) => {
  await page.route("**/api/v1/system", () => {});
  await page.goto("/");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByRole("button", { name: "Checking…" })).toBeDisabled();
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`accessible layout at ${viewport.width}px`, async ({
    page,
    browserName,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/v1/system", (route) =>
      route.fulfill({ json: system }),
    );
    await page.goto("/");
    await expect(page.getByLabel("Username")).toBeVisible();
    // Option-Tab includes links with the default keyboard settings on macOS WebKit.
    await page.keyboard.press(
      browserName === "webkit" && process.platform === "darwin"
        ? "Alt+Tab"
        : "Tab",
    );
    await expect(
      page.getByRole("link", { name: "Skip to content" }),
    ).toBeFocused();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByLabel("Username")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.getByRole("heading").first().click();
    await page.screenshot({
      path: testInfo.outputPath(`login-${viewport.width}.png`),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Set up or recover" }).click();
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
  });
}

test("restricted navigation and failed sign out preserve the signed-in account", async ({
  page,
}) => {
  const id = "11111111-1111-4111-8111-111111111111";
  await page.route("**/api/v1/system", (r) => r.fulfill({ json: system }));
  await page.route("**/auth/session", (r) =>
    r.fulfill({ json: { session_id: id } }),
  );
  await page.route("**/api/v1/me", (r) =>
    r.fulfill({
      json: {
        principal_id: id,
        display_name: "Sam",
        workspace_id: id,
        kind: "human",
        role: "viewer",
        scopes: ["workspace_read"],
        table_ids: [],
        expires_at: "2030-01-01T00:00:00Z",
      },
    }),
  );
  await page.route("**/api/v1/workspaces/" + id, (r) =>
    r.fulfill({ json: { id, name: "Planning", version: 1 } }),
  );
  await page.route("**/auth/logout", (r) =>
    r.fulfill({ status: 503, json: {} }),
  );
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Sam, user menu" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Control+k");
  const finder = page.getByRole("dialog", { name: "Go to" });
  await expect(finder).toBeVisible();
  await expect(
    finder.getByRole("button", {
      name: /People|Defaults|Synchronization|Sources|Automations/,
    }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await menu.click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Sign out was not confirmed",
  );
  await expect(menu).toBeVisible();
});
