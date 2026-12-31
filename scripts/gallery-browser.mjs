import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

export async function checkGallery({
  page,
  path,
  create,
  request,
  owner,
  reader,
  viewer,
}) {
  let table = await create(path + "/tables", { name: "Gallery studies" });
  const url = path + "/tables/" + table.id;
  for (const [name, kind] of [
    ["Study", "text"],
    ["Picture", "attachment"],
    ["Published", "checkbox"],
  ]) {
    table = await create(url + "/fields", {
      name,
      kind,
      options: [],
      expected_version: table.version,
    });
  }
  const [title, photo, visible] = table.fields.map((f) => f.id);
  const view = await create(
    path + "/views",
    {
      name: "Published studies",
      table_id: table.id,
      expected_version: 0,
      layout: {
        hidden: [visible],
        filters: [{ field: visible, op: "eq", value: "true" }],
        sorts: [{ field: title, descending: false }],
      },
    },
    200,
  );
  const data = await page.evaluate(
    () => document.createElement("canvas").toDataURL().split(",")[1],
  );
  const rows = Array.from({ length: 102 }, (_, i) => ({
    [title]: "Print " + String(i).padStart(3, "0"),
    [visible]: i !== 0,
    [photo]: i === 1 ? { name: "print.png", data } : null,
  }));
  await request(url + "/records/batch", owner, 200, "POST", {
    request_id: randomUUID(),
    expected_version: table.version,
    change: { operation: "create", rows },
  });
  const grant = (options) =>
    request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id: table.id,
      ...options,
    });
  await grant({ view_id: view.id, level: 1 });
  const root = path + "/views/" + view.id;
  const first = await request(root, reader);
  assert.equal(first.page.records[0].values[photo].data, data);
  await grant({ field_id: photo, level: 0 });
  const denied = await request(root, reader);
  assert(!JSON.stringify(denied).includes(data));
  assert(!denied.fields.some((f) => f.id === photo));
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Refresh").click();
  await page.getByLabel("Saved view", { exact: true }).selectOption(view.id);
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Gallery").click();
  const cards = page.locator(".gallery-card");
  await expect(cards).toHaveCount(100);
  await expect(cards.first()).toContainText("Print 001");
  await expect(cards.first().locator("canvas")).toHaveCount(1);
  await expect(page.locator(".gallery")).not.toContainText("Print 000");
  await button("Next page").click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Print 101");
  await button("First page").click();
  await expect(cards.first().locator("canvas")).toHaveCount(1);
  await cards.first().click();
  await expect(page.locator(".record-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".vm-custom, .vm-temporary summary").first().click();
  await button("Grid").click();
  await expect(page.locator(".studio-grid")).toBeVisible();
  console.log(
    "Gallery passed attachment projection, revocation, image decoding, saved filters, sorting, paging and drawer checks.",
  );
}
