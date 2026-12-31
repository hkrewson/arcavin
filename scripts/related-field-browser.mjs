import { expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
export async function relatedFieldBrowser({
  page,
  p,
  c,
  child,
  relation,
  request,
  root,
  cmd,
  owner,
  related,
}) {
  const dir = "docs/evidence/p2-04";
  mkdirSync(dir, { recursive: true });
  const path = root + "/tables/" + c.id;
  const current = await request(path, owner);
  const table = await request(
    path + "/fields",
    owner,
    201,
    "POST",
    cmd({ name: "Cost", kind: "decimal", expected_version: current.version }),
  );
  const cost = table.fields.at(-1).id;
  const edit = async (value) => {
    const r = await request(path + "/records/" + child.id, owner);
    await request(
      path + "/records/" + child.id,
      owner,
      200,
      "PATCH",
      cmd({ expected_revision: r.revision, values: { [cost]: value } }),
    );
  };
  await edit("125.75");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Close drawer", exact: true }).click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [name, kind, source] of [
    ["Services", "linked_record", c.fields[0].id],
    ["Costs", "lookup", cost],
    ["Service count", "count"],
    ["Total cost", "rollup", cost],
  ]) {
    await button("Add field at end").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Field name").fill(name);
    await dialog.locator(`.fd-picker [data-kind="${kind}"]`).click();
    await dialog
      .getByLabel("Relationship", { exact: true })
      .selectOption(relation.id + ":children");
    if (source)
      await dialog
        .getByLabel("Related field", { exact: true })
        .selectOption(source);
    if (kind === "rollup") {
      await dialog.getByLabel("Aggregate").selectOption("sum");
      await page.screenshot({ path: dir + "/rollup.png", fullPage: true });
    }
    await button("Add field").click();
    await expect(dialog).toHaveCount(0);
  }
  const cells = page.locator(".studio-grid tbody tr").first().locator("td");
  await expect(cells.nth(1)).toContainText("Studio child");
  await expect(cells.nth(2)).toHaveText("125.75");
  await expect(cells.nth(3)).toHaveText("1");
  await expect(cells.nth(4)).toHaveText("125.75");
  await edit("160.25");
  await expect(cells.nth(4)).toHaveText("160.25", { timeout: 13000 });
  await page.locator(".linked-cell").click();
  await expect(related.getByLabel("Relationship path")).toHaveValue(
    relation.id + ":children",
  );
  await expect(
    related.getByRole("button", { name: "Studio child", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: dir + "/linked.png", fullPage: true });
  const draft = page
    .locator(".record-editor")
    .getByRole("textbox", { name: /^Name/ });
  await draft.fill("Unsaved draft");
  await edit("170.5");
  await expect(
    page
      .locator(".computed-field")
      .filter({ hasText: "Total cost" })
      .locator("output"),
  ).toHaveText("170.5", { timeout: 13000 });
  await expect(draft).toHaveValue("Unsaved draft");
  console.log(
    "Related field builder, live grid recalculation and link navigation passed.",
  );
}
