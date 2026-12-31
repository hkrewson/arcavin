import type { Page } from "@playwright/test";
export async function goToPage(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog", { name: "Go to", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
}
