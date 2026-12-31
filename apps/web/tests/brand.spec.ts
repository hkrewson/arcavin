import { expect, test } from "@playwright/test";

test("Arcavin titles, links and marks survive reloads and color changes", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await page.route("**/api/v1/system", r => r.fulfill({json: {
    product: "Arcavin", version: "0.1.0", api_version: "v1", storage: "available", capabilities: [],
  }}));
  await page.route("**/api/v1/auth/session", r => r.fulfill({status: 401, json: {}}));
  for (const route of ["/", "/gallery.html"]) {
    const response = await page.goto(route);
    expect(await response!.text()).toMatch(/<title>[^<]*Arcavin/);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({colorScheme});
      await page.reload();
      await expect(page).toHaveTitle(/Arcavin/);
      if (route === "/gallery.html") {
        await page.getByRole("group", { name: "Appearance", exact: true })
          .getByRole("button", { name: colorScheme === "dark" ? "Dark" : "Light" }).click();
      }
      await expect(page.locator(".arcavin-logo img:visible")).toHaveAttribute("src", "/arcavin-" + colorScheme + ".svg");
      await expect(page.locator('.arcavin-logo img:visible')).toHaveCount(1);
      await page.locator('.arcavin-logo img:visible').evaluate((image: HTMLImageElement) => image.decode());
      const icon = await page.locator('link[rel=icon]').getAttribute("href");
      expect(icon).toBe("/favicon.svg");
      expect(await (await page.request.get(icon!)).text()).toContain("Arcavin");
      urls.push(page.url(), await page.title(), ...await page.locator("a[href]").evaluateAll(
        links => links.map(link => (link as HTMLAnchorElement).href)));
    }
  }
  expect(urls.map(url => decodeURI(url)).join("\n")).not.toMatch(/rym{2}a/i);
});

test("preference migration retains scope and respects newer layouts", async ({ page }) => {
  await page.goto("/");
  const keys = await page.evaluate(() => {
    const previous = ["ry", "mma"].join("");
    const id = "11111111-1111-4111-8111-111111111111";
    const pins = ".pins." + [id, id, id].join(".");
    const layout = ".interface.v1." + [id, id, id].join(".");
    localStorage.setItem(previous + pins, JSON.stringify([id]));
    localStorage.setItem(previous + layout, "older");
    localStorage.setItem("arcavin" + layout, "current");
    localStorage.setItem("other" + pins, "unrelated");
    return { previous, pins, layout, id };
  });
  await page.reload();
  const values = await page.evaluate(() => ({ ...localStorage }));
  expect(values["arcavin" + keys.pins]).toBe(JSON.stringify([keys.id]));
  expect(values[keys.previous + keys.pins]).toBeUndefined();
  expect(values["arcavin" + keys.layout]).toBe("current");
  expect(values["other" + keys.pins]).toBe("unrelated");
});
