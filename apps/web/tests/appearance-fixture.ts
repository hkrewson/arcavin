import type { Page } from "@playwright/test";
import { builtinDefinitions } from "@arcavin/themes";

export async function mockAppearance(page: Page) {
  await page.route("**/grid-layouts/*/*", r => r.fulfill({json:{version:0,columns:[]}}));
  const empty = { version: 0, values: {} };
  await page.route("**/api/v1/themes", (r) =>
    r.fulfill({
      json: builtinDefinitions().map((definition) => ({
        definition,
        scope: "builtin",
        version: 0,
      })),
    }),
  );
  await page.route("**/api/v1/me/appearance", (r) =>
    r.fulfill({
      json: {
        installation: empty,
        workspace: empty,
        personal: empty,
        effective: {
          theme_id: "arcavin-classic",
          mode: "light",
          density: "compact",
        },
      },
    }),
  );
}
