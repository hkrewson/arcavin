// Called only by identity-smoke with its disposable database and loopback API.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixtureFetch } from "./fixture-io.mjs";

export async function checkAuthorization({
  base,
  request,
  sql,
  owner,
  me,
  path,
  editor,
  viewer,
  service,
  edit,
  view,
  issue,
}) {
  const marker = "private-" + randomUUID();
  const cmd = (values) => ({ request_id: randomUUID(), ...values });
  const tables = path + "/tables";
  const create = (name) => request(tables, owner, 201, "POST", cmd({ name }));
  const first = await create("Deliveries");
  const second = await create("Internal");
  const table = tables + "/" + first.id;
  const records = table + "/records";
  const field = await request(
    table + "/fields",
    owner,
    201,
    "POST",
    cmd({
      name: "Private note",
      kind: "text",
      expected_version: first.version,
    }),
  );
  const note = field.fields[0].id;
  const grant = (id, actions) =>
    request(table + "/grants/" + id, owner, 204, "PUT", { actions });
  const read = ["workspace_read", "table_read"];
  const rw = [...read, "table_write"];
  const bot = await issue(service.id, rw, [first.id]);
  const scoped = await issue(me.principal_id, read, [first.id]);
  const manager = await issue(me.principal_id, ["workspace_manage"]);
  const roles = [edit.token, view.token, bot.token, scoped.token];
  const hidden = (data) => {
    assert(!JSON.stringify(data).includes(marker), "private value in response");
  };

  for (const token of roles) {
    for (const route of [
      "/acl",
      "/sources",
      "/agents",
      "/automations",
      "/tokens",
    ])
      hidden(await request(path + route, token, 403));
    await request("/auth/access", token, 401);
    await request(path + "/sources", token, 403, "POST", {
      name: "Test source",
      local_name: "source",
      agent_id: randomUUID(),
    });
    await request(path + "/agents", token, 403, "POST", {
      name: "Test agent",
      certificate_sha256: "a".repeat(64),
    });
    await request(tables + "/" + second.id + "/records/export", token, 404);
    await request(
      table + "/permissions",
      token,
      token === scoped.token ? 200 : 404,
    );
  }
  for (const route of ["/acl", "/automations"])
    await request(path + route, manager.token, 403);
  await issue(me.principal_id, ["workspace_manage"], [first.id], 400);
  assert.deepEqual(await request(path + "/sources", manager.token), []);
  await grant(service.id, ["table_read", "table_write"]);
  await grant(editor.id, ["table_read"]);
  await grant(viewer.id, ["table_read"]);
  for (const [token, reason] of [
    [view.token, "viewer_role"],
    [edit.token, "table_grant"],
    [scoped.token, "token_scope"],
    [bot.token, null],
    [owner, null],
  ]) {
    const rights = await request(table + "/permissions", token);
    assert.equal(rights.write_restriction, reason);
    assert.equal(rights.write, !reason);
    assert.equal(rights.schema, token === owner);
  }
  const input = cmd({ values: { [note]: marker } });
  const row = await request(records, bot.token, 201, "POST", input);
  const selected = records + "/export?ids=" + row.id;
  for (const token of [edit.token, scoped.token, bot.token]) {
    const exported = await request(selected, token);
    assert(
      exported.records[0].values[note] === marker,
      "authorized export omitted the test value",
    );
  }
  const record = records + "/" + row.id;
  for (const token of [view.token, edit.token, scoped.token]) {
    hidden(
      await request(records, token, 403, "POST", cmd({ values: input.values })),
    );
    hidden(
      await request(
        record,
        token,
        403,
        "PATCH",
        cmd({ values: input.values, expected_revision: 1 }),
      ),
    );
    hidden(
      await request(
        record,
        token,
        403,
        "DELETE",
        cmd({ expected_revision: 1 }),
      ),
    );
  }
  assert.equal((await request(record, owner)).revision, 1);
  const rule = {
    operation: "rule",
    principal_id: service.id,
    table_id: first.id,
    field_id: note,
    level: 0,
  };
  await request(path + "/acl", owner, 404, "POST", rule);
  await request(path + "/acl", owner, 204, "POST", {
    ...rule,
    principal_id: editor.id,
  });
  for (const route of [records, record, records + "/export?ids=" + row.id])
    hidden(await request(route, edit.token));
  const restricted = await request(selected, edit.token);
  assert.equal(restricted.records.length, 1);
  assert(!Object.hasOwn(restricted.records[0].values, note));
  assert(!restricted.fields.some((field) => field.id === note));
  await grant(service.id, []);
  for (const route of [records, record, records + "/export"])
    hidden(await request(route, bot.token, 404));
  hidden(await request(records, bot.token, 404, "POST", input));
  await request(path + "/tokens/" + bot.id, owner, 204, "DELETE");
  await request(records, bot.token, 401);

  // Whitespace keeps the JSON valid and identical on either side of each byte limit.
  async function boundary(route, body, bytes, status) {
    const json = JSON.stringify(body);
    for (const extra of [1, 0]) {
      const res = await fixtureFetch(base + "/api/v1" + route, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + owner,
          "Content-Type": "application/json",
        },
        body: json.padEnd(bytes + extra),
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(
        res.status,
        extra ? 400 : status,
        route + " bytes " + (bytes + extra),
      );
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      if (extra) hidden(await res.json());
    }
  }
  await boundary(
    path + "/acl",
    { operation: "group", name: "Test boundary" },
    16384,
    204,
  );
  await boundary(records, cmd({ values: input.values }), 262144, 201);
  assert.equal(
    (await request(records + "?limit=200", owner)).records.length,
    2,
  );
  for (const limit of [0, 201])
    await request(records + "?limit=" + limit, owner, 400);
  await request(
    records + "/export?ids=" + Array(101).fill(row.id).join(","),
    owner,
    400,
  );

  const events = JSON.parse(
    sql(
      "SELECT json_agg(json_build_object('actor',actor_id,'type',event_type,'id',resource_id,'data',data)) FROM metadata.audit_events",
    ),
  );
  hidden(events);
  for (const credential of [owner, ...roles, manager.token])
    assert(
      !JSON.stringify(events).includes(credential),
      "credential in audit data",
    );
  const audit = (type, id) =>
    events.find((e) => e.type === type && e.id === id);
  const issued = audit("token.issued", bot.id);
  assert.equal(issued.actor, me.principal_id);
  assert.deepEqual(issued.data.table_ids, [first.id]);
  assert.deepEqual(issued.data.scopes, rw);
  assert(issued.data.expires_at);
  assert.equal(audit("access.rule", first.id).data.field_id, note);
  assert.equal(audit("record.created", row.id).actor, service.id);
  assert(audit("token.revoked", bot.id));
  console.log(
    "Role, grant, service and token boundaries, projections, API limits and audit checks passed.",
  );
}
