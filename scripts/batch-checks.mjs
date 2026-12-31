import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function batchChecks({
  request,
  owner,
  path,
  fields,
  version,
  sql,
}) {
  const route = path + "/records";
  const send = (
    change,
    status = 200,
    request_id = randomUUID(),
    expected_version = version,
  ) =>
    request(route + "/batch", owner, status, "POST", {
      request_id,
      expected_version,
      change,
    });
  const dump = () => request(route + "/export", owner);
  const rows = ["alpha", "beta"].map((v) => ({
    [fields.text]: v,
    [fields.checkbox]: false,
  }));
  const create = { operation: "create", rows },
    retry = randomUUID();
  const before = (await dump()).records.length;
  await send({ ...create, rows: [rows[0], { [fields.decimal]: "1e99" }] }, 400);
  await send({ ...create, rows: Array(201).fill(rows[0]) }, 400);
  await send(create, 409, randomUUID(), version + 1);
  assert.equal((await dump()).records.length, before);
  const receipt = await send(create, 200, retry);
  assert.deepEqual(await send(create, 200, retry), receipt);
  await send({ ...create, rows: rows.slice(1) }, 409, retry);
  const targets = receipt.ids
    .sort()
    .map((id) => ({ id, expected_revision: 1 }));
  const update = {
    operation: "update",
    targets,
    values: { [fields.text]: "reviewed" },
  };
  await send({ ...update, targets: [targets[0], targets[0]] }, 400);
  await send(
    {
      ...update,
      targets: [targets[0], { ...targets[1], expected_revision: 2 }],
    },
    409,
  );
  const find = async () =>
    (await dump()).records.filter((r) => receipt.ids.includes(r.id));
  assert((await find()).every((r) => r.revision === 1));
  await send(update);
  assert(
    (await find()).every(
      (r) => r.revision === 2 && r.values[fields.text] === "reviewed",
    ),
  );
  await send(
    {
      operation: "delete",
      targets: [{ ...targets[0], expected_revision: 2 }, targets[1]],
    },
    409,
  );
  assert.equal((await find()).length, 2);
  const patches = targets.map((target, i) => ({
    ...target,
    expected_revision: 2,
    values: { [fields.text]: "Row " + i },
  }));
  const patch = (rows, status = 200, id = randomUUID()) =>
    send({ operation: "patch", rows }, status, id);
  await patch([patches[0], patches[0]], 400);
  await patch([{ ...patches[0], values: {} }], 400);
  await patch(
    [patches[0], { ...patches[1], values: { [fields.decimal]: "invalid" } }],
    400,
  );
  await patch([patches[0], { ...patches[1], expected_revision: 1 }], 409);
  await patch(
    [patches[0], { ...patches[1], expected_revision: 1, values: {} }],
    409,
  );
  assert(
    (await find()).every(
      (r) => r.revision === 2 && r.values[fields.text] === "reviewed",
    ),
  );
  const requestId = randomUUID();
  const result = await patch(patches, 200, requestId);
  assert.deepEqual(await patch(patches, 200, requestId), result);
  assert.deepEqual(
    (await find()).map((r) => r.values[fields.text]),
    ["Row 0", "Row 1"],
  );
  const fill = await patch(
    patches.map((t, i) => ({
      ...t,
      expected_revision: 3,
      values: i ? { [fields.text]: "Row 0" } : {},
    })),
  );
  assert.deepEqual(fill.ids, [targets[1].id]);
  assert.deepEqual(
    (await find()).map((r) => r.revision),
    [3, 4],
  );
  const history = () => request(route + "/history", owner);
  const recent = await history();
  assert.deepEqual(recent[0].record_ids, fill.ids);
  assert.deepEqual(
    recent[1].record_ids,
    targets.map((t) => t.id),
  );
  assert.equal(recent[1].state, "stale");
  assert.equal(recent[0].state, "available");
  assert(!JSON.stringify(recent).includes("Row 1"));
  const undo = (change_id, status = 200, request_id = randomUUID()) =>
    request(route + "/history", owner, status, "POST", {
      request_id,
      change_id,
    });
  await undo(recent[1].id, 409);
  assert.deepEqual(
    (await find()).map((r) => r.revision),
    [3, 4],
  );
  const undoId = randomUUID();
  await undo(recent[0].id, 200, undoId);
  await undo(recent[0].id, 200, undoId);
  await undo(recent[0].id, 409);
  assert.equal((await history())[0].state, "undone");
  assert.deepEqual(
    (await find()).map((r) => r.values[fields.text]),
    ["Row 0", "Row 1"],
  );
  sql(`INSERT INTO metadata.record_history(workspace_id,table_id,actor_id,table_version,field_ids,record_ids,revisions,inverse,changed_at)
    SELECT workspace_id,table_id,actor_id,table_version,field_ids,record_ids,revisions,inverse,changed_at - interval '1 day'
    FROM metadata.record_history CROSS JOIN generate_series(1,51) WHERE id='${recent[1].id}'`);
  await patch(
    patches.map((t, i) => ({
      ...t,
      expected_revision: 3 + 2 * i,
      values: { [fields.text]: null },
    })),
  );
  assert.equal((await history()).length, 50);
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.record_history WHERE inverse IS NOT NULL AND table_id=(SELECT table_id FROM metadata.record_history WHERE id='${recent[1].id}')`,
    ),
    "49",
  );
  await undo((await history())[0].id);
  assert.deepEqual(
    (await find()).map((r) => r.values[fields.text]),
    ["Row 0", "Row 1"],
  );
  await send({
    operation: "delete",
    targets: targets.map((t, i) => ({ ...t, expected_revision: 5 + 2 * i })),
  });
  assert.equal((await dump()).records.length, before);
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.audit_events WHERE event_type='record.batch'",
    ),
    "8",
  );
  console.log(
    "Atomic create, update, delete, export, rollback and retry checks passed.",
  );
}
