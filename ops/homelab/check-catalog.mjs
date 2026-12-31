import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const site = process.env.ARCAVIN_SITE;
assert(/^rollback-[a-f0-9]{20}$/.test(site));
assert(/^[a-f0-9]{64}$/.test(process.env.EXPECTED_DIGEST));
const run = (service, args, input = "") =>
  execFileSync(
    "ops/homelab/lab.sh",
    ["compose", "exec", "-T", service, ...args],
    { input, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  ).trim();
const sql = (q) =>
  run("database", [
    "psql",
    "-XAtq",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "arcavin_bootstrap",
    "-d",
    "arcavin",
    "-c",
    q,
  ]);
assert.equal(sql("select count(*) from metadata.mirrors where enabled"), "0");
assert.equal(
  sql("select count(*) from metadata.agents where enrolled_at is not null"),
  "0",
);
assert.equal(sql("select count(*) from metadata.publish_deliveries"), "0");
const paired = process.argv.includes("--pair-fixture");
const [parentKey, childKey, measure] = paired
  ? ["id", "series_id", "pages"]
  : ["Id", "SeriesId", "Pages"];
const [ws, table, rel, series, volume, pages] = sql(
  `select r.workspace_id,r.child_table,r.id,p.id,c.id,v.id from metadata.relationships r join metadata.catalog_fields p on p.table_id=r.parent_table and p.source_column='${parentKey}' join metadata.catalog_fields c on c.table_id=r.child_table and c.source_column='${childKey}' join metadata.catalog_fields v on v.table_id=r.child_table and v.source_column='${measure}'`,
).split("|");
assert(pages);
const jwt = readFileSync(
  ".local/lab-" + site + "/access/owner.token",
  "utf8",
).trim();
function post(path, body) {
  const reply = run(
    "api",
    [
      "curl",
      "-sS",
      "-w",
      "\n%{http_code}",
      "-H",
      "@-",
      "-H",
      "Content-Type: application/json",
      "-d",
      JSON.stringify(body),
      "http://127.0.0.1:8080/api/v1/workspaces/" + ws + "/views" + path,
    ],
    "Authorization: Bearer " + jwt + "\n",
  );
  assert.equal(reply.slice(-3), "200", path + " status " + reply.slice(-3));
  return JSON.parse(reply.slice(0, -3));
}
const view = post("", {
  request_id: randomUUID(),
  table_id: table,
  name: "Restored volume totals",
  expected_version: 0,
  layout: { sorts: [], filters: [], hidden: [] },
});
const panels = [
  { group_by: volume },
  { group_by: series, parent_relationship: rel },
].map((axis) => ({
  wide: true,
  config: {
    ...axis,
    measure: pages,
    chart: {
      title: "Pages",
      metric: "sum",
      order: "high",
      style: "bars",
      showValues: true,
    },
  },
}));
const check = (filters) =>
  post("/" + view.id + "/dashboard/export", {
    dashboard: { expected_version: 1, filters, panels },
    blocks: [{ kind: "count" }, { kind: "sum", field: pages }],
  });
const result = check([]);
if (paired) assert.equal(result.charts[1].grouped.paired_publication, true);
assert(
  result.freshness.mirrored &&
    result.freshness.paused &&
    result.freshness.captured_at &&
    result.freshness.published_at,
);
const [byKey, byParent] = result.charts.map(({ grouped }) => {
  assert(!grouped.truncated);
  return grouped.groups
    .map((g) => [Number(g.key), g.records, Number(g.values.sum)])
    .sort((a, b) => a[0] - b[0]);
});
assert(
  JSON.stringify(byKey) === JSON.stringify(byParent),
  "Related and direct groups differ",
);
assert(result.charts[1].grouped.groups.every((g) => g.parent_record));
const digest = createHash("sha256").update(JSON.stringify(byKey)).digest("hex");
assert(
  digest === process.env.EXPECTED_DIGEST,
  "Source and dashboard groups differ",
);
assert.equal(
  result.summaries[0].records,
  byKey.reduce((a, g) => a + g[1], 0),
);
assert.equal(
  +result.summaries[1].value,
  byKey.reduce((a, g) => a + g[2], 0),
);
const [key, count, total] = byKey.reduce((a, b) => (a[1] > b[1] ? a : b));
const filtered = check([{ field: volume, value: String(key) }]);
assert.equal(filtered.summaries[0].records, count);
assert.equal(+filtered.summaries[1].value, total);
assert(filtered.charts.every((c) => c.grouped.groups.length === 1));
console.log(
  "Reconciled groups, records, pages, largest group count, pages:",
  byKey.length,
  result.summaries[0].records,
  result.summaries[1].value,
  count,
  total,
);
for (const { grouped } of result.charts) {
  const actual = grouped.groups.map((g) => [Number(g.key), g.records]);
  const expected = byKey
    .map(([key, n]) => [key, n])
    .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    "Unexpected dashboard group order",
  );
}
console.log(
  "Both grouped exports match source order by descending count, then numeric ID.",
);
