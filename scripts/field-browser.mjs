import { expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
export async function checkFields(page, setCell) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [name, kind] of [
    ["Fee", "currency"],
    ["Progress", "percent"],
    ["Due", "date"],
    ["Priority", "rating"],
    ["Tags", "multi_select"],
    ["Assigned", "collaborator"],
    ["Brief", "attachment"],
  ]) {
    await button("Add field at end").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Field name").fill(name);
    await dialog.locator(`.fd-picker [data-kind="${kind}"]`).click();
    if (kind === "multi_select")
      await page.getByRole("button", { name: "Paste list" }).click();
    if (kind === "multi_select")
      await dialog
        .getByLabel("Options · one per line")
        .fill("Planning\nResearch");
    await button("Add field").click();
    await expect(dialog).toHaveCount(0);
  }
  const row = page.getByRole("row").filter({ hasText: "Community atlas" });
  await row.locator(".record-open").click();
  await setCell("Fee", "19.95");
  await setCell("Progress", "12.5");
  await setCell("Due", "2028-02-29");
  await setCell("Priority", "4");
  await page.getByLabel("Planning", { exact: true }).check();
  await page.getByLabel("Research", { exact: true }).check();
  const assigned = page
    .locator(".record-field")
    .filter({ hasText: "Assigned" });
  await assigned.getByLabel("No value").uncheck();
  await assigned.locator("select").selectOption({ index: 1 });
  const file = page.locator("input[type=file]");
  await file.setInputFiles({
    name: "large.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(65537),
  });
  await expect(page.getByText("Choose a file up to 64 KiB.")).toBeVisible();
  await file.setInputFiles({
    name: "brief.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Hello"),
  });
  await expect(button("Download brief.txt")).toBeVisible();
  await button("Save record").click();
  await expect(page.getByText("Record saved.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close drawer", exact: true }).click();
  await button("Reload table").click();
  await expect(row).toContainText("USD 19.95");
  await expect(row).toContainText("12.5%");
  await expect(row).toContainText("2028-02-29");
  await expect(row).toContainText("★★★★☆");
  await expect(row.locator(".multi-pills span")).toHaveText([
    "Planning",
    "Research",
  ]);
  const download = page.waitForEvent("download");
  await row.getByRole("button", { name: "Download brief.txt" }).click();
  expect(readFileSync(await (await download).path(), "utf8")).toBe("Hello");
  const rating = row.locator("td").filter({ hasText: "★★★★☆" });
  await rating.dblclick();
  await row.getByLabel("Edit Priority").selectOption("5");
  await row.getByLabel("Edit Priority").press("Enter");
  await expect(row).toContainText("★★★★★");
  mkdirSync("docs/evidence/p2-02", { recursive: true });
  await row
    .getByRole("button", { name: "Download brief.txt" })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: "docs/evidence/p2-02/fields.png",
    fullPage: true,
  });
  console.log("All seven expanded fields, download and inline rating passed.");
}
