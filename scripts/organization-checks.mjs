import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function organizationChecks({
  root,
  owner,
  request,
  command,
  sibling,
  otherDataset,
  view,
  grant,
  viewer,
  ws,
  sql,
  scoped,
}) {
  const list = root + "/tables",
    path = list + "/" + sibling.id,
    dataset = root + "/datasets/" + otherDataset.id;
  const rename = command({ name: "Operations", expected_version: 1 });
  await request(dataset, view.token, 403, "PATCH", rename);
  const result = await request(dataset, owner, 200, "PATCH", rename);
  assert.equal(result.version, 2);
  assert.deepEqual(await request(dataset, owner, 200, "PATCH", rename), result);
  await request(
    dataset,
    owner,
    409,
    "PATCH",
    command({ name: "Stale", expected_version: 1 }),
  );
  await request(
    dataset,
    owner,
    409,
    "PATCH",
    command({ name: "Default dataset", expected_version: 2 }),
  );
  const move = command({
    dataset_id: otherDataset.id,
    expected_version: sibling.version,
  });
  await request(path + "/dataset", view.token, 403, "PUT", move);
  await request(path + "/dataset", scoped.token, 403, "PUT", move);
  await request(
    path + "/dataset",
    owner,
    404,
    "PUT",
    command({ dataset_id: randomUUID(), expected_version: sibling.version }),
  );
  const row = await request(
    path + "/records",
    owner,
    201,
    "POST",
    command({ values: {} }),
  );
  const moved = await request(path + "/dataset", owner, 200, "PUT", move);
  assert.equal(moved.dataset_id, otherDataset.id);
  assert.equal(moved.version, sibling.version + 1);
  assert.deepEqual(
    await request(path + "/dataset", owner, 200, "PUT", move),
    moved,
  );
  assert.equal((await request(path + "/records/" + row.id, owner)).id, row.id);
  await request(
    path + "/dataset",
    owner,
    409,
    "PUT",
    command({ dataset_id: ws, expected_version: sibling.version }),
  );
  assert(
    !(await request(path + "/variables", owner)).some(
      (v) => v.scope === "dataset",
    ),
  );
  await request(
    path + "/variables",
    owner,
    201,
    "POST",
    command({ scope: "dataset", name: "Rate", kind: "decimal", value: "9" }),
  );
  const current = await request(path, owner);
  const protectedTable = await request(
    path + "/formulas",
    owner,
    200,
    "PUT",
    command({
      expected_version: current.version,
      name: "Protected",
      expression: "IF(1, $dataset.{Rate}, 0)",
    }),
  );
  await request(
    path + "/dataset",
    owner,
    409,
    "PUT",
    command({ dataset_id: ws, expected_version: protectedTable.version }),
  );
  assert.equal(
    (await request(path + "/records/" + row.id, owner)).values[
      protectedTable.fields.at(-1).id
    ],
    "9",
  );
  const favorite = command({ favorite: true });
  await request(path + "/favorite", view.token, 404, "PUT", favorite);
  await grant(sibling.id, viewer.id, ["table_read"]);
  const item = async (token) =>
    (await request(list, token)).find((t) => t.id === sibling.id);
  assert.equal(
    await request(path + "/favorite", view.token, 200, "PUT", favorite),
    true,
  );
  assert.equal((await item(view.token)).favorite, true);
  assert.equal((await item(view.token)).dataset_name, "Operations");
  assert.equal((await item(owner)).favorite, false);
  await grant(sibling.id, viewer.id, []);
  assert.equal(await item(view.token), undefined);
  await request(path + "/favorite", view.token, 404, "PUT", favorite);
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.audit_events WHERE event_type='table.moved' AND resource_id='" +
        sibling.id +
        "'",
    ),
    "1",
  );
  console.log(
    "Dataset rename, moves, dependency protection, private favorites and revocation passed.",
  );
}
