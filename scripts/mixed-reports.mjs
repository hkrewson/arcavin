import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { integerEditor } from "./integer-snapshots.mjs";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

const baseline = process.argv.includes("--pair-baseline");
const paired = process.argv.includes("--pair-reports");

export async function mixedReportChecks(ctx) {
  const server = await createServer({
    root: resolve("apps/web"),
    server: {
      host: "127.0.0.1",
      port: 0,
      proxy: { "/api": { target: ctx.base } },
    },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.ARCAVIN_CHROMIUM_PATH,
    });
    ctx.runAgent();
    const evidence = [];
    const dir = baseline
      ? ".local/p11-01"
      : paired
        ? ".local/p10-09"
        : ".local/p10-01";
    mkdirSync(dir, { recursive: true });
    for (const connector of ["postgresql", "mysql", "sqlite"]) {
      const source_id =
        connector === "postgresql"
          ? ctx.sourceId
          : await ctx.request(ctx.path + "/sources", ctx.owner, 200, "POST", {
              connector,
              agent_id: ctx.agentId,
              local_name: connector,
              name: connector,
            });
      const cases = baseline
        ? (await import("./pair-baseline.mjs")).cases(connector)
        : paired
          ? [{ retry: false }]
          : [{ retry: false }, { retry: true }];
      for (const test of cases) {
        const page = await browser.newPage();
        page.setDefaultTimeout(12000);
        try {
          await scenario(
            ctx,
            connector,
            source_id,
            test,
            page,
            server.resolvedUrls.local[0],
            dir,
            evidence,
          );
        } finally {
          await page.close();
        }
      }
    }
    writeFileSync(
      dir + "/baseline.json",
      JSON.stringify(evidence, null, 2) + "\n",
    );
  } finally {
    await browser?.close();
    await server.close();
  }
}

export async function relatedFixture(
  ctx,
  connector,
  source_id,
  retry = false,
  prefix = retry ? "retry_" : "",
) {
  const { path, enqueue, result } = ctx;
  const { get, post, tick } = snapshotHarness(ctx);
  const pg = connector === "postgresql",
    mysql = connector === "mysql";
  const edit = pg ? ctx.sourceSql : integerEditor(ctx, mysql).edit;
  const schema = pg ? "public" : mysql ? "sample" : "main";
  const key = pg || mysql ? "BIGINT" : "INTEGER";

  const series = prefix + "series",
    volumes = prefix + "volumes";
  const label =
    connector +
    (baseline
      ? " " + prefix.slice(0, -1)
      : paired
        ? " paired"
        : retry
          ? " retry"
          : " delay");
  console.log(label);
  edit(`CREATE TABLE ${series}(id ${key} PRIMARY KEY,title TEXT NOT NULL);
  CREATE TABLE ${volumes}(id ${key} PRIMARY KEY,series_id ${key} NOT NULL,pages INTEGER NOT NULL,FOREIGN KEY(series_id) REFERENCES ${series}(id));
  INSERT INTO ${series} VALUES(1,'North');
  INSERT INTO ${volumes} VALUES(1,1,100);
  ${pg ? "GRANT SELECT ON " + series + "," + volumes + " TO arcavin_source_reader" : ""}`);
  const job = await enqueue(source_id, {
    operation: "relationships",
    tables: [series, volumes].map((table) => ({ schema, table })),
  });
  const inventory = await result(job);
  assert.equal(inventory.foreign_keys.length, 1);
  const batch = await post(path + "/mirrors/batch", {
    source_id,
    discovery_id: job.id,
    incremental: false,
    tables: inventory.tables.map((t) => ({
      name: label + " " + t.table.table,
      source_table: t.table,
      columns: t.columns.map((source) => ({ source, name: source.name })),
    })),
    relationships: inventory.foreign_keys,
  });
  const table = (name) =>
    batch.table_ids[inventory.tables.findIndex((t) => t.table.table === name)];
  const parent = table(series),
    child = table(volumes);
  const url = (id) => path + "/tables/" + id;
  const latest = async (id) => (await get(url(id) + "/sync/runs"))[0];
  async function advance(id, target) {
    await waitFor(async () => {
      const run = await latest(id);
      if (run.state === target) return true;
      assert(
        !["failed", "cancelled", "published"].includes(run.state),
        run.error ?? run.state,
      );
      tick();
      return false;
    }, "Expected " + target);
    return get(url(id));
  }
  const p = await advance(parent, "published"),
    c = await advance(child, "published");
  const field = (t, name) => t.fields.find((f) => f.source_column === name).id;
  const title = field(p, "title"),
    pages = field(c, "pages");
  return {
    edit,
    series,
    volumes,
    label,
    batch,
    parent,
    child,
    url,
    latest,
    advance,
    p,
    c,
    title,
    pages,
  };
}

async function scenario(
  ctx,
  connector,
  source_id,
  { retry = false, first, replace, prefix },
  page,
  origin,
  dir,
  evidence,
) {
  const { path, request, viewer, owner, view } = ctx;
  const { get, post } = snapshotHarness(ctx);
  const {
    edit,
    series,
    volumes,
    label,
    batch,
    parent,
    child,
    url,
    latest,
    advance,
    p,
    c,
    title,
    pages,
  } = await relatedFixture(ctx, connector, source_id, retry, prefix);
  const save = (table_id, name, filters = []) =>
    post(path + "/views", {
      table_id,
      name: label + " " + name,
      expected_version: 0,
      layout: { hidden: [], filters, sorts: [] },
    });
  const blocks = [{ kind: "count" }];
  if (paired) {
    const table = await post(
      url(child) + "/formulas",
      {
        name: "Double pages",
        expression: "{pages} * 2",
        expected_version: c.version,
      },
      200,
      "PUT",
    );
    blocks.push({
      kind: "sum",
      field: table.fields.find((f) => f.kind === "formula").id,
    });
  }
  const saved = await save(child, "Volumes");
  const filters = new Map();
  for (const value of ["North", "South"])
    filters.set(
      value,
      await save(parent, paired ? "Region " + (filters.size + 1) : value, [
        { field: title, op: "eq", value },
      ]),
    );
  const root = path + "/views/" + saved.id;
  const edge = batch.relationship_ids[0];
  const report =
    root +
    "?parent_relationship=" +
    edge +
    "&group_by=" +
    title +
    "&measure=" +
    pages;
  for (const [table_id, view_id] of [
    [child, saved.id],
    [parent],
    [child],
    ...Array.from(filters.values(), (f) => [parent, f.id]),
  ]) {
    await request(path + "/acl", owner, 204, "POST", {
      operation: "rule",
      principal_id: viewer.id,
      table_id,
      view_id,
      level: 1,
    });
  }
  const panels = [
    {
      wide: true,
      config: {
        group_by: title,
        parent_relationship: edge,
        measure: pages,
        chart: {
          title: "Pages",
          style: "bars",
          order: "high",
          metric: "sum",
          showValues: true,
        },
      },
    },
  ];
  const dash = await post(root + "/interfaces", {
    name: label + " totals",
    expected_version: 0,
    layout: {
      mode: "cards",
      title: pages,
      details: [],
      page: {
        position: "below",
        sections: [{ heading: "Volume", fields: [pages], columns: 1 }],
      },
      panels,
      summaries: blocks,
    },
  });
  await post(root + "/interfaces/" + dash.id + "/publication", {
    expected_revision: 0,
    change: { action: "publish", version: 1, people: [viewer.id], groups: [] },
  });
  const pair = paired
    ? await post(path + "/sync/pairs", {
        change: {
          action: "create",
          relationship_id: edge,
          parent_version: p.mirror.version,
          child_version: c.mirror.version,
          cadence: { mode: "manual" },
        },
      })
    : undefined;
  await page.goto(origin);
  await page.getByText("Use an API token", { exact: true }).click();
  await page.getByLabel("Access token").fill(view.token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Access confirmed by the server.")).toBeVisible();
  await page.getByRole("button", { name: "Interfaces", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Source view", exact: true })
    .selectOption(saved.id);
  await page
    .getByRole("combobox", { name: "Published interface", exact: true })
    .selectOption(dash.id);
  async function capture(stage, parentId, childId, observation) {
    const after = observation
        ? observation.name === "South"
        : stage === "recovered" || stage === "cached",
      before = stage === "before" || (paired && !after);
    const name = after ? "South" : "North",
      count = observation?.count ?? (before ? 1 : 2),
      sum = count === 1 ? 100 : 140;
    const together = observation ? true : after;
    const publications = await Promise.all(
      [parent, child].map(async (id) => (await get(url(id))).mirror),
    );
    assert.deepEqual(
      publications.map((m) => m.published_run_id),
      [parentId, childId],
    );
    const { grouped } = await request(report, view.token);
    assert.equal(grouped.groups.length, 1);
    if (paired) assert.equal(grouped.paired_publication, together);
    const [group] = grouped.groups;
    assert.deepEqual(
      [group.key, group.records, Number(group.values.sum)],
      [name, count, sum],
    );
    const selected = {};
    for (const [value, filter] of filters) {
      const rows = (await request(path + "/views/" + filter.id, view.token))
        .page.records;
      assert.deepEqual(
        rows.map((r) => r.id),
        value === name ? [group.parent_record] : [],
      );
      const volumes = rows.length
        ? (await request(report + "&drill=" + group.drill, view.token)).page
            .records
        : [];
      selected[value] = volumes.length;
      assert.equal(
        volumes.reduce((n, r) => n + Number(r.values[pages]), 0),
        value === name ? sum : 0,
      );
    }
    assert.deepEqual(selected, {
      North: after ? 0 : count,
      South: after ? count : 0,
    });
    const grid = page.getByRole("region", { name: "Dashboard charts" });
    for (const m of publications)
      await expect(
        grid.locator('time[datetime="' + m.published_at + '"]'),
      ).toHaveCount(
        publications.filter((x) => x.published_at === m.published_at).length,
        { timeout: 18000 },
      );
    if (paired) {
      await expect(grid).toContainText(
        together ? "Published together" : "Awaiting first paired publication",
        { timeout: 18000 },
      );
      await expect(grid).toContainText(name);
      const cards = page
        .getByRole("region", { name: "View summaries" })
        .locator("article strong");
      await expect(cards).toHaveText([String(count), String(sum * 2)]);
    }
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export dashboard CSV" }).click();
    let csv = "";
    for await (const chunk of await (await pending).createReadStream())
      csv += chunk.toString();
    assert(csv.includes(`"${name}","sum · pages","${sum}","${count}"`), csv);
    assert(!csv.includes(after ? "North" : "South"));
    if (paired) {
      assert(
        csv.includes(
          together ? "Published together" : "Awaiting first paired publication",
        ),
        csv,
      );
      assert(csv.includes(`"sum","${sum * 2}","${count}"`), csv);
      if (!baseline)
        assert.equal(csv.includes("Calculated live"), stage === "recovered");
    }
    for (const [index, role] of ["Parent mirror", "Base mirror"].entries()) {
      const line = csv.split("\r\n").find((l) => l.includes(role));
      assert(
        line.includes(publications[index].published_at) &&
          line.includes(publications[index].captured_at),
      );
    }
    const file = label.replace(" ", "-") + "-" + stage + ".csv";
    writeFileSync(dir + "/" + file, csv);
    const run = await latest(parent);
    evidence.push({
      connector,
      ...(observation
        ? { ...observation, captures: publications.map((m) => m.captured_at) }
        : { retry: paired || retry }),
      ...(paired ? { paired: true } : {}),
      stage,
      parentId,
      childId,
      parentState: run.state,
      error: run.error,
      name,
      count,
      sum,
      selected,
      file,
    });
    console.log(stage, run.state, name, count, sum);
  }
  if (baseline) {
    const { runBaseline } = await import("./pair-baseline.mjs");
    return runBaseline(ctx, {
      series,
      volumes,
      first,
      replace,
      connector,
      pair,
      edit,
      parent,
      child,
      latest,
      capture,
    });
  }
  if (pair) {
    const { pairedScenario } = await import("./pair-reports.mjs");
    return pairedScenario(ctx, {
      connector,
      page,
      root,
      report,
      panels,
      blocks,
      dash,
      pair,
      edit,
      parent,
      child,
      title,
      url,
      latest,
      p,
      c,
      capture,
    });
  }
  const initialParent = p.mirror.published_run_id;
  await capture("before", initialParent, c.mirror.published_run_id);
  edit(
    `BEGIN; UPDATE ${series} SET title='South'; INSERT INTO ${volumes} VALUES(2,1,40); COMMIT;`,
  );
  const refresh = (id) => post(url(id) + "/sync", {});
  const next = await refresh(child);
  await advance(child, "staged");
  if (retry) edit(`ALTER TABLE ${series} RENAME COLUMN title TO unavailable`);
  let pending = await refresh(parent);
  await advance(child, "published");
  assert.equal((await latest(parent)).state, "queued");
  await capture("queued", initialParent, next.id);
  if (retry) {
    await advance(parent, "failed");
    await capture("failed", initialParent, next.id);
    edit(`ALTER TABLE ${series} RENAME COLUMN unavailable TO title`);
    pending = await refresh(parent);
  }
  await advance(parent, "staged");
  await capture("staged", initialParent, next.id);
  await advance(parent, "published");
  await capture("recovered", pending.id, next.id);
}
