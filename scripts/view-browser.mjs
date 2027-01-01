import { fixtureFetch } from "./fixture-io.mjs";
import { goToPage } from "./workspace-navigation.mjs";
import { checkInterfaces } from "./interface-checks.mjs";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, readFileSync } from "node:fs";
export async function checkViews(page, setCell) {
  const evidence = "docs/evidence/p2-03";
  mkdirSync(evidence, { recursive: true });
  const folder = "docs/evidence/p2.5-06";
  mkdirSync(folder, { recursive: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  if (await page.locator(".record-editor").count())
    await page
      .getByRole("button", { name: "Close drawer", exact: true })
      .click();
  const switcher = page.locator(".vm-switch");
  const selectView = async (name) => {
    await switcher.click();
    await button("Open " + name).click();
  };
  await switcher.click();
  await button("New view").click();
  await button("Gallery").click();
  await label("View name").fill("Review shelf");
  await button("Create view").click();
  await expect(page.locator(".gallery-card").first()).toBeVisible();
  await switcher.click();
  await button("Edit description").click();
  await page.locator(".vm-panel textarea").fill("Projects ready for review");
  await button("Save description").click();
  const info = button("Description for Review shelf");
  await info.hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Projects ready for review",
  );
  await info.click();
  await expect(page.locator(".vm-panel textarea")).toHaveValue(
    "Projects ready for review",
  );
  await button("Cancel").click();
  await switcher.click();
  await button("Pin Review shelf").click();
  await page.screenshot({ path: folder + "/view-menu.png" });
  await expect(button("Change view type")).toHaveCount(0);
  await button("Close").click();
  await button("Customize").click();
  await button("Change view type").click();
  await label("View type").selectOption("grid");
  await button("Save changes").click();
  await expect(
    page.getByRole("region", { name: "View records" }),
  ).toBeVisible();
  await button("Fields").click();
  await page
    .locator(".vm-editor .view-columns")
    .getByLabel("Stage", { exact: true })
    .uncheck();
  await expect(
    page.getByText("Saved automatically", { exact: true }),
  ).toBeVisible();
  await button("Done").click();
  await expect(button("Fields · 1")).toBeVisible();
  await selectView("All records");
  await button("Review shelf").click();
  await expect(button("Fields · 1")).toBeVisible();
  await switcher.click();
  await button("Delete view").click();
  await button("Delete view").click();
  await expect(button("Views · All records")).toBeVisible();
  console.log(
    "Personal view creation, description editing, pinning, persistent display, automatic layout save and removal passed.",
  );
  await page.locator(".vm-switch").click();
  await button("New view").click();
  await button("Grid").click();
  await label("View name").fill("Planning queue");
  await label("Visibility").selectOption("shared");
  await button("Create view").click();
  await button("Customize").click();
  await button("Edit view").click();
  await label("View name").fill("Planning queue");
  await button("Add filter").click();
  await label("Filter field 1").selectOption({ label: "Stage" });
  await label("Filter value 1").selectOption({ label: "Planning" });
  await button("Add sort").click();
  await label("Sort field 1").selectOption({ label: "Monthly budget" });
  await label("Order 1").selectOption("desc");
  await label("Group by").selectOption({ label: "Active" });
  for (const name of [
    "Stage",
    "Number",
    "Notes",
    "External ID",
    "Fee",
    "Brief",
    "Assigned",
    "Progress",
    "Tags",
  ])
    await page
      .locator(".view-columns")
      .getByLabel(name, { exact: true })
      .uncheck();
  await label("Find columns").fill("Monthly");
  await expect(page.locator(".view-columns label")).toHaveCount(1);
  await label("Find columns").fill("");
  await button("Add sort").click();
  await button("Move sort 2 up").click();
  await expect(label("Order 2")).toHaveValue("desc");
  await button("Remove sort 1").click();
  await page.screenshot({ path: folder + "/builder.png", fullPage: true });
  await page.screenshot({ path: evidence + "/builder.png", fullPage: true });
  await button("Save view").click();
  const grid = page.getByRole("region", { name: "View records" });
  await expect(grid).toContainText("Community atlas");
  await expect(grid).not.toContainText("Archive restoration");
  await expect(grid.locator("thead")).not.toContainText("Stage");
  const pendingCsv = page.waitForEvent("download");
  await page.locator(".vm-switch").click();
  await button("Export page CSV").click();
  const csv = readFileSync(await (await pendingCsv).path(), "utf8");
  expect(csv).toContain("Community atlas");
  expect(csv).not.toContain("Archive restoration");
  expect(csv).not.toContain('"Stage"');
  await button("Add record").click();
  const stage = page
    .locator(".record-field")
    .filter({ hasText: "Stage" })
    .locator("select");
  await expect(stage).toHaveValue("Planning");
  await setCell("Project", "Survey maps");
  await setCell("Monthly budget", "12");
  await stage.selectOption("Complete");
  await expect(button("Create record")).toBeDisabled();
  await expect(page.locator(".record-drawer .data-error")).toContainText(
    "Stage",
  );
  await stage.selectOption("Planning");
  await button("Create record").click();
  await expect(grid).toContainText("Survey maps");
  await expect(grid.locator(".view-group")).toHaveCount(2);
  const fold = grid.locator(".view-fold").first();
  await fold.click();
  await expect(
    grid.locator("tbody tr:not(.view-group,.entry-trigger,.entry-active)"),
  ).toHaveCount(1);
  await fold.click();
  const first = grid.locator("td").first();
  const origin = (await first.boundingBox()).x;
  await first.press("End");
  await expect(
    grid
      .locator("tbody tr:not(.view-group,.entry-trigger,.entry-active)")
      .first()
      .locator("td")
      .last(),
  ).toBeFocused();
  expect(Math.abs((await first.boundingBox()).x - origin)).toBeLessThan(2);
  await grid.evaluate((node) => (node.scrollLeft = 0));
  await first.press("ArrowRight");
  await expect(grid.locator("td").nth(1)).toBeFocused();
  await grid.locator("td").nth(1).press("Enter");
  await expect(page.locator(".record-drawer")).toBeVisible();
  await expect(button("Related records")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(grid.locator("td").nth(1)).toBeFocused();
  await button("Grouped by Active").click();
  await expect(page.locator("#view-order")).toBeFocused();
  await label("View name").fill("Upcoming projects");
  await label("Group by").selectOption("");
  await button("Save view").click();
  await expect(grid.locator("tbody tr").first()).toContainText(
    "Community atlas",
  );
  await page.locator(".vm-switch").click();
  await button("Open All records").click();
  await page.locator(".vm-switch").click();
  await button("Open Upcoming projects").click();
  await expect(button("Views · Upcoming projects")).toBeVisible();
  await expect(grid).toContainText("Survey maps");
  await expect(grid.locator(".view-group")).toHaveCount(0);
  await button("Customize").click();
  await button("Edit view").click();
  await label("Group by").selectOption({ label: "Active" });
  await button("Save view").click();
  await expect(grid.locator(".view-group")).toHaveCount(2);
  await page.screenshot({ path: evidence + "/grouped.png", fullPage: true });
  await grid
    .getByRole("button", { name: "+ Add to group", exact: true })
    .first()
    .click();
  await expect(
    page
      .locator(".record-field")
      .filter({ hasText: "Active" })
      .locator("select"),
  ).toHaveValue("true");
  await expect(stage).toHaveValue("Planning");
  await page.getByRole("button", { name: "Close drawer", exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({ path: folder + "/views-" + width + ".png" });
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(scan.violations).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Interfaces").click();
  await page
    .getByLabel("Source view")
    .selectOption({ label: "Upcoming projects" });
  await button("Add record").click();
  const form = page.getByRole("dialog");
  await expect(form.getByLabel("Stage")).toHaveCount(0);
  await form.getByRole("textbox", { name: /^Project/ }).fill("Transit study");
  await button("Create record").click();
  await expect(form).toHaveCount(0);
  const item = page
    .getByRole("list", { name: "Interface records" })
    .getByRole("listitem")
    .filter({ hasText: "Transit study" });
  await item.getByRole("button", { name: "Edit record" }).click();
  await form.getByRole("textbox", { name: /^Project/ }).fill("Transit plan");
  await button("Save record").click();
  await expect(form).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page
    .getByRole("searchbox", { name: "Find a table or page" })
    .fill("Upcoming projects");
  await page
    .getByRole("dialog", { name: "Go to" })
    .getByRole("button", { name: /Upcoming projects/ })
    .click();
  await expect(grid).toContainText("Transit plan");
  console.log(
    "Saved view builder, column visibility, grouping, sort, inherited values and mismatch recovery passed.",
  );
}

export async function checkViewOnly({
  page,
  base,
  owner,
  viewer,
  view,
  signIn,
  created,
}) {
  const root = base + "/api/v1/workspaces/" + created.workspace_id;
  const headers = {
    Authorization: "Bearer " + owner,
    "Content-Type": "application/json",
  };
  const change = async (body) =>
    expect(
      (
        await fixtureFetch(root + "/acl", {
          headers,
          method: "POST",
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(204);
  const table = await (
    await fixtureFetch(root + "/tables/" + created.id, { headers })
  ).json();
  const name = "Project names";
  await change({
    operation: "view",
    table_id: created.id,
    name,
    fields: [table.fields.find((f) => f.name === "Project").id],
  });
  const views = await (await fixtureFetch(root + "/views", { headers })).json();
  const id = views.find((v) => v.name === name).id;
  const rule = {
    operation: "rule",
    principal_id: viewer.id,
    table_id: created.id,
    view_id: id,
  };
  await change({ ...rule, level: 1 });
  expect(
    (
      await fixtureFetch(root + "/tables/" + created.id, {
        headers: { Authorization: "Bearer " + view.token },
      })
    ).status,
  ).toBe(404);
  const revoked = await checkInterfaces(
    root + "/views/" + id + "/interfaces",
    view.token,
    owner,
    table,
  );
  await signIn(view.token);
  const requests = [];
  const observe = (req) => {
    if (req.url().includes("/tables/" + created.id))
      requests.push(req.method());
  };
  page.on("request", observe);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await goToPage(page, "Views");
  await expect(page.getByLabel("Saved view", { exact: true })).toHaveValue(id);
  const grid = page.getByRole("region", { name: "View records" });
  await expect(grid).toContainText("Community atlas");
  await expect(grid.locator("thead th")).toHaveCount(2);
  await grid.locator("td").first().press("Enter");
  const drawer = page.locator(".record-drawer");
  await expect(drawer.locator(".record-field")).toHaveCount(1);
  await expect(drawer).not.toContainText("Monthly budget");
  for (const action of [
    "Related records",
    "Save record",
    "Edit view",
    "Add record",
    "New view",
  ])
    await expect(button(action)).toHaveCount(0);
  await page.keyboard.press("Escape");
  const pending = page.waitForEvent("download");
  await button("Export view page CSV").click();
  const csv = readFileSync(await (await pending).path(), "utf8");
  expect(csv).toContain("Community atlas");
  expect(csv).not.toContain("Monthly budget");
  await button("Interfaces").click();
  const directory = page.getByRole("list", { name: "Interface records" });
  for (const action of [
    "Edit record",
    "Add record",
    "Add to group",
    "Add linked record",
  ])
    await expect(button(action)).toHaveCount(0);
  await expect(directory).toContainText("Community atlas");
  await button("Customize").click();
  await expect(page.getByLabel("Record title").locator("option")).toHaveCount(
    1,
  );
  await expect(page.locator(".interfaces")).not.toContainText("Monthly budget");
  const picker = page.getByRole("combobox", { name: "Layout", exact: true });
  await button("Save as draft").click();
  await page.getByLabel("New draft name").fill("Team directory");
  await button("Create private draft").click();
  await expect(page.getByText("Saved version 1.")).toBeVisible();
  const draft = await picker.inputValue();
  await button("List").click();
  await button("Add record details").click();
  await page.getByLabel("Section heading").fill("Project summary");
  await page.getByLabel("Panel position").selectOption("left");
  await page.getByLabel("Draft name").fill("Team list");
  await button("Save version").click();
  await expect(page.getByText("Saved version 2.")).toBeVisible();
  await goToPage(page, "Views");
  await button("Interfaces").click();
  await picker.selectOption(draft);
  await expect(directory).toHaveAttribute("data-mode", "list");
  await expect(
    page.getByRole("heading", { name: "Project summary" }),
  ).toBeVisible();
  await expect(page.locator(".pb-page")).toHaveAttribute(
    "data-position",
    "left",
  );
  await expect(page.locator(".pb-detail")).not.toContainText("Monthly budget");
  await button("History").click();
  await button("Load v1").click();
  await expect(page.locator(".pb-detail")).toHaveCount(0);
  await expect(directory).toHaveAttribute("data-mode", "cards");
  await button("Save version").click();
  await expect(page.getByText("Saved version 3.")).toBeVisible();
  await button("History").click();
  await expect(button("Load v2")).toBeVisible();
  await expect(button("Load v3")).toBeVisible();
  mkdirSync("docs/evidence/p3-02", { recursive: true });
  await page.screenshot({
    path: "docs/evidence/p3-02/history.png",
    fullPage: true,
  });
  const endpoint = root + "/views/" + id + "/interfaces";
  const editor = {
    Authorization: "Bearer " + view.token,
    "Content-Type": "application/json",
  };
  const head = (await (await fixtureFetch(endpoint, { headers: editor })).json()).find(
    (item) => item.id === draft,
  );
  expect(head.version).toBe(3);
  expect(head.name).toBe("Team directory");
  expect(head.layout.mode).toBe("cards");
  expect(
    (
      await fixtureFetch(endpoint, {
        method: "POST",
        headers: editor,
        body: JSON.stringify({
          id: draft,
          request_id: crypto.randomUUID(),
          expected_version: 3,
          name: "Concurrent change",
          layout: head.layout,
        }),
      })
    ).status,
  ).toBe(200);
  await page.getByLabel("Draft name").fill("My revision");
  await button("Save version").click();
  await expect(page.getByRole("alert")).toContainText("draft changed");
  await expect(page.getByLabel("Draft name")).toHaveValue("My revision");
  await button("Save a copy").click();
  await page.getByLabel("New draft name").fill("My revision");
  await button("Create private draft").click();
  await expect(page.getByText("Saved version 1.")).toBeVisible();
  await change({ ...rule, level: null });
  await revoked();
  await expect(directory).toHaveCount(0, { timeout: 12000 });
  await expect(page.getByRole("alert")).toContainText("no longer available");
  await goToPage(page, "Views");
  await button("Refresh").click();
  await expect(page.getByText(/No saved views are available/)).toBeVisible();
  await expect(grid).toHaveCount(0);
  page.off("request", observe);
  expect(requests).toEqual([]);
  await change({ operation: "remove_view", id });
  console.log(
    "View-only account, restricted drawer, CSV and revocation passed.",
  );
}
