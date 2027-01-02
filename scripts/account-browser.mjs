import { goToPage } from "./workspace-navigation.mjs";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { resolve } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
export async function browserChecks(base, code, otp) {
  const server = await createServer({
    root: resolve("apps/web"),
    server: {
      host: "127.0.0.1",
      port: 5182,
      proxy: { "/api": { target: base } },
    },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first().click();
    const fill = (name, value) =>
      page.getByLabel(name, { exact: true }).first().fill(value);
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await page.goto("http://localhost:5182");
    await button("Set up or recover");
    await fill("One-time code", code);
    await fill("Username", "alex");
    const pw = randomUUID();
    await fill("New password", pw);
    await fill("Confirm password", pw);
    await button("Set password");
    await page.getByLabel("I saved my recovery codes").check();
    await button("Create passkey");
    await page.getByRole("button", { name: /user menu$/ }).click();
    await button("Profile");
    await page.getByText("Sessions and API tokens", { exact: true }).click();
    await expect(page.getByText(/this browser\)/)).toBeVisible();
    await button("Edit name");
    await fill("Display name", "Alex Smith");
    await button("Save name");
    await expect(
      page.getByRole("button", { name: "Alex Smith, user menu" }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Alex Smith, user menu" }),
    ).toBeVisible();
    mkdirSync("docs/evidence/navigation", { recursive: true });
    await page.getByRole("button", { name: /user menu$/ }).click();
    await page.screenshot({ path: "docs/evidence/navigation/account.png" });
    await page.keyboard.press("Escape");
    await button("Settings");
    await button("People");
    await expect(page.getByText("People & permissions")).toBeVisible();
    const cookie = (await context.cookies()).find(
      (c) => c.name === "__Host-arcavin",
    );
    expect(
      !!cookie?.secure && cookie.httpOnly && cookie.sameSite === "Strict",
    ).toBeTruthy();
    expect(
      await page.evaluate(
        () =>
          document.cookie.includes("arcavin") ||
          localStorage.length + sessionStorage.length > 0,
      ),
    ).toBe(false);
    await (await import("./appearance-browser.mjs")).appearanceBrowser(page);
    await button("Sources");
    await button("Agents");
    await button("Register agent");
    await fill("Agent name", "Session test");
    await fill("Certificate SHA-256", randomBytes(32).toString("hex"));
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Register agent" })
      .click();
    await button("Reveal token");
    expect(
      await page.evaluate(() =>
        /^ave_[0-9a-f]{64}$/.test(
          document.querySelector(".agent-secret")?.textContent ?? "",
        ),
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("article", { name: "Session test" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.body.textContent.includes("ave_") ||
          localStorage.length + sessionStorage.length > 0,
      ),
    ).toBe(false);
    await button("Settings");
    await button("People");
    await fill("Username", "member");
    await button("Create invitation");
    await expect(page.getByLabel("Invitation or recovery code")).toBeVisible();
    const invitation = await page
      .getByLabel("Invitation or recovery code")
      .inputValue();
    await button("Dismiss code");
    await page.locator("summary").filter({ hasText: "member" }).click();
    await page.locator("details[open] .grant select").selectOption("read");
    await expect(page.locator("details[open] .grant select")).toHaveValue(
      "read",
    );
    const quick = page.locator("details[open] .grant select");
    await quick.selectOption("inherit");
    await expect(quick).toHaveValue("inherit");
    await page.getByLabel("Account status").selectOption("pending");
    await expect(page.locator(".people details")).toHaveCount(1);
    await fill("Find accounts", "no match");
    await expect(page.getByText("No matching accounts.")).toBeVisible();
    await fill("Find accounts", "");
    await button("Groups and rules");
    await fill("New group", "Team");
    await button("Create group");
    await page
      .getByRole("combobox", { name: "Assign access to" })
      .selectOption({ label: "Team" });
    const member = page.getByRole("checkbox", { name: "member", exact: true });
    await member.click();
    await expect(member).toBeChecked();
    await page.getByText("Manage saved views").click();
    await fill("View name", "Shared");
    await page.getByRole("checkbox", { name: "Product" }).check();
    await button("Create view");
    const shared = page.locator('.acl select[aria-label="Shared"]');
    await shared.selectOption("read");
    await expect(shared).toHaveValue("read");
    await fill("Find field rules", "No match");
    await expect(page.locator('.acl select[aria-label="Product"]')).toHaveCount(
      0,
    );
    await fill("Find field rules", "Product");
    await expect(page.locator('.acl select[aria-label="Product"]')).toHaveCount(
      1,
    );
    mkdirSync("docs/evidence/p2.5-07", { recursive: true });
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
      expect(
        scan.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      ).toEqual([]);
      await page
        .locator(".people")
        .screenshot({ path: "docs/evidence/p2.5-07/rules-" + width + ".png" });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await button("Settings");
    await button("People");
    await expect(page.getByText("People & permissions")).toBeVisible();
    await page.getByRole("button", { name: /user menu$/ }).click();
    await button("Sign out");
    await expect(page.getByText("Signed out.", { exact: true })).toBeVisible();
    await fill("Username", "alex");
    await fill("Password", pw);
    await button("Sign in to Studio");
    await button("Use passkey");
    await button("Settings");
    await button("People");
    await expect(page.getByText("People & permissions")).toBeVisible();
    await page.getByRole("button", { name: /user menu$/ }).click();
    await button("Sign out");
    await expect(page.getByText("Signed out.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Sign in to Studio")).toBeVisible();
    await button("Set up or recover");
    await fill("One-time code", invitation);
    await fill("Username", "member");
    const memberPassword = randomUUID();
    await fill("New password", memberPassword);
    await fill("Confirm password", memberPassword);
    await button("Set password");
    await page.getByLabel("I saved my recovery codes").check();
    await fill("Authenticator code", otp(await page.locator(".factor code").innerText()));
    await page.getByLabel("Authenticator code").press("Enter");
    await page.getByRole("button", { name: /user menu$/ }).click();
    await expect(
      page.getByRole("button", { name: "Sign out" }).first(),
    ).toBeVisible();
    await button("Personal preferences");
    await expect(
      page.getByRole("button", { name: "Graphite", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Editing preferences for")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sources", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Synchronization", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Session test")).toHaveCount(0);
    await goToPage(page, "Views");
    await expect(page.getByRole("cell", { name: "Standard" })).toBeVisible();
    console.log(
      "Studio owner setup, invitations, grant, persistent session, logout and password login passed.",
    );
  } finally {
    await browser?.close();
    await server.close();
  }
}
