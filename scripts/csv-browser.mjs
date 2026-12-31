import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
export async function csvBrowser(page) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const file = (content) =>
    dialog.getByLabel("CSV file").setInputFiles({
      name: "projects.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(content),
    });
  await click("CSV");
  await click("Import CSV");
  await file("Title,Monthly budget\nInvalid,3e99");
  await expect(dialog.getByRole("alert")).toContainText("CSV row 2");
  await expect(
    dialog.getByRole("button", { name: "Import records" }),
  ).toBeDisabled();
  await file(
    'Title,Monthly budget,Stage,Active\r\n"River, west",123.45,Planning,true\r\nNorth ridge,0,Complete,false',
  );
  await dialog
    .getByLabel("Map Title")
    .selectOption({ label: "Project · text" });
  await expect(
    dialog.getByRole("button", { name: "Import records" }),
  ).toBeEnabled();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(scan.violations).toEqual([]);
    await page.screenshot({
      path: "docs/evidence/p2-10/import-" + width + ".png",
    });
  }
  await click("Import records");
  await expect(
    page.getByText("2 records imported.", { exact: true }),
  ).toBeVisible();
  const select = async () => {
    for (const text of ["River, west", "North ridge"])
      await page
        .getByRole("row")
        .filter({ hasText: text })
        .getByRole("checkbox")
        .check();
  };
  await select();
  await click("Edit selected");
  await dialog
    .getByLabel("Field to update")
    .selectOption({ label: "Stage · single_select" });
  await dialog.getByLabel("New value").selectOption("In progress");
  await click("Apply to selected");
  await expect(
    page.getByText("2 records updated.", { exact: true }),
  ).toBeVisible();
  await select();
  const save = async (name) => {
    const pending = page.waitForEvent("download");
    await click(name);
    const download = await pending;
    return readFileSync(await download.path(), "utf8");
  };
  const subset = await save("Export selected CSV");
  expect(subset).toContain('"River, west"');
  expect(subset).not.toContain("Community atlas");
  expect(subset.match(/In progress/g)).toHaveLength(2);
  await click("Delete selected");
  await click("Cancel");
  await click("Delete selected");
  await click("Confirm deletion");
  await expect(
    page.getByText("2 records deleted.", { exact: true }),
  ).toBeVisible();
  await click("CSV");
  const all = await save("Export CSV");
  expect(all).toContain("Community atlas");
  expect(all).not.toContain("North ridge");
  console.log(
    "CSV preview, mapping, selected export, update, delete and full export passed.",
  );
}
