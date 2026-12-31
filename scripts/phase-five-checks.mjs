import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// The identity harness supplies a fresh database, API and principals and owns teardown.
export async function phaseFiveChecks({
  request,
  owner,
  path,
  sql,
  editor,
  edit,
}) {
  const command = (body) => ({ ...body, request_id: randomUUID() });
  const create = (url, body) => request(url, owner, 201, "POST", command(body));
  const tables = path + "/tables";
  const table = await create(tables, { name: "Garden inventory" });
  const url = tables + "/" + table.id;
  const schema = await create(url + "/fields", {
    expected_version: table.version,
    name: "Plot",
    kind: "text",
  });
  const field = schema.fields[0].id;
  const records = url + "/records";
  const layout = path + "/grid-layouts/table/" + table.id;
  const grant = (actions) =>
    request(url + "/grants/" + editor.id, owner, 204, "PUT", { actions });
  await grant(["table_read", "table_write"]);
  // Use generated IDs and deterministic ordering so every page boundary can be checked.
  const storage = "workspace.t_" + table.id.replaceAll("-", "");
  const col = "f_" + field.replaceAll("-", "");
  sql(`INSERT INTO ${storage}(id,${col}) SELECT lpad(n::text,32,'0')::uuid,
 CASE WHEN n%100=0 OR n=10001 THEN 'Boundary '||n ELSE 'Plot '||n END
 FROM generate_series(1,10001) n`);
  const start = performance.now();
  let after,
    pages = 0;
  const hits = [];
  do {
    const result = await request(path + "/search", edit.token, 200, "POST", {
      table_id: table.id,
      version: schema.version,
      query: "boundary",
      after,
    });
    assert.equal(result.hits.length, 1);
    const hit = result.hits[0];
    assert.equal(hit.excerpt, "Boundary " + Math.min(10001, 100 * (pages + 1)));
    hits.push(hit);
    after = result.next_cursor;
    assert(++pages <= 101);
  } while (after);
  assert.equal(pages, 101);
  assert.equal(new Set(hits.map((h) => h.record_id)).size, 101);
  const last = hits.at(-1);
  assert.equal(
    (await request(records + "?after=" + last.after, edit.token)).records[0].id,
    last.record_id,
  );
  console.log(
    "10,001 records across 101 search pages and final jump passed in " +
      Math.round(performance.now() - start) +
      " ms.",
  );
  const initial = (await request(records + "?limit=100", owner)).records;
  assert.equal(initial.length, 100);
  const batch = (token, body, status = [200, 409]) =>
    request(records + "/batch", token, status, "POST", body);
  const inputs = ["Oak", "Elm"].map((label) =>
    command({
      expected_version: schema.version,
      change: {
        operation: "patch",
        rows: initial.map((r, i) => ({
          id: r.id,
          expected_revision: r.revision,
          values: { [field]: label + i },
        })),
      },
    }),
  );
  const tokens = [owner, edit.token];
  const responses = await Promise.all(
    inputs.map((input, i) => batch(tokens[i], input)),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const winner = responses.findIndex((r) => r.status === 200);
  const read = async () =>
    (await request(records + "?limit=100", owner)).records;
  const snapshot = await read();
  for (const [i, r] of snapshot.entries()) {
    assert.equal(r.values[field], inputs[winner].change.rows[i].values[field]);
    assert.equal(r.revision, initial[i].revision + 1);
  }
  const history = () => request(records + "/history", tokens[winner]);
  const changes = await history();
  assert.equal(changes.length, 1);
  assert.equal(changes[0].record_ids.length, 100);
  const layoutInputs = [150, 270].map((width) =>
    command({
      expected_version: 0,
      columns: [{ field_id: field, width, pinned: true }],
    }),
  );
  const raced = await Promise.all(
    layoutInputs.map((body) => request(layout, owner, [200, 409], "PUT", body)),
  );
  assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]);
  const preference = {
    version: 1,
    columns: layoutInputs[raced.findIndex((r) => r.status === 200)].columns,
  };
  assert.deepEqual(await request(layout, owner), preference);
  assert.deepEqual((await request(layout, edit.token)).columns, []);
  console.log(
    "Concurrent 100-row edits, one history entry, layout conflicts and user isolation passed.",
  );
  return async (base) => {
    assert.deepEqual(await request(layout, owner), preference);
    assert.deepEqual(
      await batch(tokens[winner], inputs[winner], 200),
      responses[winner].data,
    );
    assert.deepEqual(await read(), snapshot);
    assert.equal((await history()).length, 1);
    const undo = command({ change_id: changes[0].id });
    const revert = () =>
      request(records + "/history", tokens[winner], 200, "POST", undo);
    const restored = await revert();
    assert.deepEqual(await revert(), restored);
    for (const [i, row] of (await read()).entries()) {
      assert.deepEqual(row.values, initial[i].values);
      assert.equal(row.revision, snapshot[i].revision + 1);
    }
    if (process.argv.includes("--phase-five-browser")) {
      const { checkStudio } = await import("./phase-five-browser.mjs");
      await checkStudio(base, edit.token, () => grant([]));
    } else await grant([]);
    await request(layout, edit.token, 404);
    await request(records, edit.token, 404);
    await batch(edit.token, inputs[1], 404);
    assert.equal(sql("SELECT count(*) FROM " + storage), "10001");
    console.log("Restart, replay, grouped undo and revoked access passed.");
  };
}
