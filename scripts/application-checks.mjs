// Only run from application.sh with a fresh local Compose site.
import assert from "node:assert/strict";
import { randomUUID, X509Certificate, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { readCredential } from "./fixture-io.mjs";

const site = process.env.ARCAVIN_SITE;
assert.match(site, /^validation-[a-f0-9]{16}$/);
const dir = ".local/lab-" + site;
const origin = "https://localhost:19447";
const cert = new X509Certificate(readFileSync(dir + "/tls/server.crt"));
const pin = createHash("sha256")
  .update(cert.publicKey.export({ format: "der", type: "spki" }))
  .digest("base64");
const browser = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
  args: [
    "--ignore-certificate-errors-spki-list=" + pin,
    "--host-resolver-rules=MAP localhost 127.0.0.1",
  ],
});
let phase = "anonymous access";
let checks = 0;
let failedCheck;
function verify(ok, label) {
  if (!ok) {
    failedCheck = label;
    throw new Error(label);
  }
  checks++;
}
try {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  let outside = false;
  await ctx.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin)
      return route.continue();
    outside = true;
    return route.abort();
  });
  let authCache = true;
  ctx.on("response", (response) => {
    if (
      response.url().startsWith(origin + "/api/v1/auth/") &&
      response.headers()["cache-control"] !== "no-store"
    )
      authCache = false;
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const fill = (label, value) =>
    page.getByLabel(label, { exact: true }).first().fill(value);
  const menu = page.getByRole("button", { name: /user menu$/ });
  const session = async (status) => {
    const result = await page.evaluate(async () => {
      const r = await fetch("/api/v1/auth/session", {
        headers: { "X-Arcavin-Studio": "resume" },
      });
      return [r.status, r.headers.get("cache-control")];
    });
    verify(
      result[0] === status && result[1] === "no-store",
      "session status and caching",
    );
  };
  const home = await page.goto(origin);
  verify(home.status() === 200, "Studio ready");
  const headers = home.headers();
  verify(
    headers["x-content-type-options"] === "nosniff" &&
      headers["referrer-policy"] === "no-referrer",
    "response headers",
  );
  verify(
    /^max-age=[1-9]/.test(headers["strict-transport-security"]),
    "TLS policy",
  );
  const policy = headers["content-security-policy"]
    .split(";")
    .map((v) => v.trim());
  for (const directive of [
    "default-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ])
    verify(policy.includes(directive), "content policy");
  await session(401);
  await page.getByRole("button", { name: "Sign in to Studio" }).waitFor();
  assert.equal(await page.locator(".token-option").count(), 0, "Packaged Studio must omit token sign-in");
  verify((await menu.count()) === 0, "signed out");
  const cdp = await ctx.newCDPSession(page);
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
  phase = "owner setup";
  const password = randomUUID();
  await button("Set up or recover");
  await fill(
    "One-time code",
    readCredential(dir + "/access/owner.code", "avc"),
  );
  await fill("Username", "alex");
  await fill("New password", password);
  await fill("Confirm password", password);
  await button("Set password");
  await page.getByLabel("I saved my recovery codes").check();
  await session(401);
  phase = "passkey enrollment";
  await button("Create passkey");
  await menu.waitFor();
  await session(200);
  const cookie = (await ctx.cookies(origin)).find(
    (c) => c.name === "__Host-arcavin",
  );
  verify(
    cookie?.secure &&
      cookie.httpOnly &&
      cookie.sameSite === "Strict" &&
      cookie.path === "/",
    "session cookie",
  );
  phase = "separate anonymous browser";
  const guest = await browser.newContext({ serviceWorkers: "block" });
  await guest.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const signedOut = await guest.newPage();
  await signedOut.goto(origin);
  await signedOut.getByRole("button", { name: "Sign in to Studio" }).waitFor();
  const guestStatus = await signedOut.evaluate(
    async () => (await fetch("/api/v1/me")).status,
  );
  verify(guestStatus === 401, "anonymous identity");
  verify(
    (await signedOut.getByRole("button", { name: /user menu$/ }).count()) === 0,
    "separate browser",
  );
  await guest.close();
  phase = "profile update";
  await menu.click();
  await button("Profile");
  await button("Edit name");
  await fill("Display name", "Alex Smith");
  await button("Save name");
  const named = page.getByRole("button", { name: "Alex Smith, user menu" });
  await named.waitFor();
  await page.reload();
  await named.waitFor();
  await session(200);
  async function logout() {
    await menu.click();
    await button("Sign out");
    await page.getByText("Signed out.", { exact: true }).waitFor();
    await session(401);
    verify(
      !(await ctx.cookies(origin)).some((c) => c.name === "__Host-arcavin"),
      "cookie removed",
    );
    await page.reload();
    await page.getByRole("button", { name: "Sign in to Studio" }).waitFor();
    verify((await menu.count()) === 0, "signed out after reload");
  }
  phase = "logout";
  await logout();
  phase = "returning sign-in";
  await fill("Username", "alex");
  await fill("Password", password);
  await button("Sign in to Studio");
  await page.getByRole("button", { name: "Use passkey" }).waitFor();
  await session(401);
  await button("Use passkey");
  await named.waitFor();
  await session(200);
  const renewed = (await ctx.cookies(origin)).find(
    (c) => c.name === "__Host-arcavin",
  );
  verify(renewed && renewed.value !== cookie.value, "new session on return");
  phase = "final logout";
  await logout();
  verify(authCache, "no-store on authentication responses");
  verify(!outside, "same-origin requests");
  console.log(
    "SEC-07 passed",
    checks,
    "checks over HTTPS including enrollment, profile persistence and two sign-outs.",
  );
} catch (err) {
  // Never print Playwright traces, credentials, cookies or response bodies.
  console.error(
    "SEC-07 failed during",
    phase,
    "after",
    checks,
    "checks.",
    failedCheck ?? err.name,
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
