// Offline production build exercise. All requests are fulfilled in memory.
import { chromium, expect } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";
const dir = resolve(process.argv[2] ?? "apps/web/dist");
const assets = new Map(
  ["index.html", "arcavin-light.svg", "arcavin-dark.svg", "favicon.svg", "apple-touch-icon.png", ...readdirSync(dir + "/assets").map((f) => "assets/" + f)].map(
    (name) => ["/" + name, readFileSync(dir + "/" + name)],
  ),
);
const browser = await chromium.launch({
  executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
});
const uuid = (n) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const ws = uuid(1),
  id = uuid(2);
const fields = Array.from({ length: 16 }, (_, i) => ({
  id: uuid(i + 10),
  name: i ? "Estimate " + i : "Project",
  kind: i ? "decimal" : "text",
  options: [],
  version: 1,
}));
const table = {
  workspace_id: ws,
  id,
  name: "Projects",
  fields,
  dataset_name: "Planning",
  dataset_id: ws,
  version: 1,
};
const records = Array.from({ length: 100 }, (_, i) => ({
  id: uuid(i + 100),
  revision: 1,
  values: Object.fromEntries(
    fields.map((f, j) => [f.id, j ? String(i + j) : "Project " + (i + 1)]),
  ),
}));
const root = "/api/v1/workspaces/" + ws,
  endpoint = root + "/tables/" + id;
const empty = { version: 0, values: {} };
const api = {
  "/api/v1/system": {
    product: "Arcavin",
    version: "0.1.0",
    api_version: "v1",
    storage: "available",
    capabilities: [],
  },
  "/api/v1/auth/session": { session_id: uuid(7) },
  "/api/v1/me": {
    principal_id: uuid(3),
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
    expires_at: "2099-01-01T00:00:00Z",
  },
  "/api/v1/themes": [],
  "/api/v1/me/appearance": {
    personal: empty,
    installation: empty,
    workspace: empty,
    effective: { theme_id: "arcavin-classic", mode: "light", density: "compact" },
  },
  [root]: { id: ws, name: "Studio", version: 1 },
  [root + "/datasets"]: [{ id: ws, name: "Planning", version: 1 }],
  [root + "/grid-layouts/table/" + id]: { version: 0, columns: [] },
  [root + "/tables"]: [table],
  [root + "/views"]: [{ id, name: "Planning" }],
  [root + "/views/" + id]: {
    version: 1,
    table_id: id,
    fields,
    layout: { hidden: [], filters: [], sorts: [] },
    page: { records, next_cursor: null },
  },
  [root + "/views/" + id + "/interfaces"]: [],
  [root + "/views/" + id + "/published"]: [],
  [root + "/automations"]: [
    {
      id,
      version: 1,
      credential: "owner",
      definition: {
        name: "Budget check",
        table_id: id,
        enabled: true,
        trigger: "manual",
        conditions: [],
      },
    },
  ],
  [root + "/automations/" + id + "/runs"]: records.map((r) => ({
    id: r.id,
    version: 1,
    state: "matched",
    origin: "manual",
    matches: 1,
    created_at: "2026-12-29T14:30:00Z",
    attempts: 0,
    script_dry_run: true,
    script_updates: 0,
    script_message: "Checked",
  })),
  [endpoint]: table,
  [endpoint + "/records"]: { records, next_cursor: null },
  [endpoint + "/permissions"]: {
    table_id: id,
    read: true,
    write: true,
    schema: false,
  },
  [endpoint + "/calculation"]: {
    generation: 1,
    completed_generation: 1,
    state: "current",
    attempts: 0,
  },
};
const timings = [];
try {
  for (let i = 0; i < 5; i++) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [],
      scripts = new Set();
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const key = url.pathname === "/" ? "/index.html" : url.pathname;
      if (url.origin === "http://localhost" && assets.has(key)) {
        const ext = key.split(".").pop();
        if (ext === "js") scripts.add(key);
        return route.fulfill({
          body: assets.get(key),
          contentType: {
            js: "text/javascript",
            css: "text/css",
            html: "text/html",
            svg: "image/svg+xml",
            png: "image/png",
          }[ext],
        });
      }
      if (url.origin === "http://localhost" && Object.hasOwn(api, key))
        return route.fulfill({ json: api[key] });
      errors.push(key);
      return route.abort();
    });
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const cell = document.querySelector(".studio-grid tbody td");
        if (cell) {
          observer.disconnect();
          requestAnimationFrame(() => {
            cell.getBoundingClientRect();
            window.gridReadyMs = performance.now();
          });
        }
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    await page.goto("http://localhost/");
    const cell = page.locator(".studio-grid td[data-search-cell]").first();
    await cell.waitFor({ timeout: 6000 });
    await expect(page.locator(".studio-grid td[data-search-cell]")).toHaveCount(1600);
    await page.waitForFunction(() => window.gridReadyMs > 0);
    const ready = await page.evaluate(() => window.gridReadyMs);
    await cell.press("Enter");
    const input = cell.locator("input");
    await expect(input).toBeFocused();
    const edit = await input.evaluate(async (input) => {
      const t = performance.now();
      for (let j = 0; j < 12; j++) {
        document.execCommand("insertText", false, "x");
        await Promise.resolve();
      }
      return performance.now() - t;
    });
    await expect(input).toHaveValue(/x{12}$/);
    await input.press("Escape");
    await expect(cell).toHaveText("Project 1");
    const gridJs = [...scripts].reduce(
      (n, k) => n + gzipSync(assets.get(k)).length,
      0,
    );
    // Time each lazy section from the actual click until its last row has layout.
    async function section(name, selector) {
      const button = page.getByRole("button", { name, exact: true });
      await button.evaluate((el) =>
        el.addEventListener("click", () => performance.mark("open"), {
          once: true,
        }),
      );
      await button.click();
      const rows = page.locator(selector);
      await expect(rows).toHaveCount(100);
      return rows.last().evaluate(
        (el) =>
          new Promise((resolve) =>
            requestAnimationFrame(() => {
              el.getBoundingClientRect();
              resolve(
                Math.round(performance.measure("layout", "open").duration),
              );
            }),
          ),
      );
    }
    const interfaceMs = await section("Interfaces", ".if-records > *");
    const historyMs = await section("Automations", ".automations details");
    expect(errors).toEqual([]);
    timings.push({
      gridMs: Math.round(ready),
      typingMs: Math.round(edit),
      gridJs,
      interfaceMs,
      historyMs,
    });
    await page.close();
  }
  const entry = assets
    .get("/index.html")
    .toString()
    .match(/src="([^"]+\.js)"/)[1];
  const median = (key) => timings.map((t) => t[key]).sort((a, b) => a - b)[2];
  console.log(
    JSON.stringify(
      {
        entryGzipBytes: gzipSync(assets.get(entry)).length,
        gridGzipBytes: median("gridJs"),
        medianGridMs: median("gridMs"),
        medianTypingMs: median("typingMs"),
        medianInterfaceMs: median("interfaceMs"),
        medianHistoryMs: median("historyMs"),
        timings,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
