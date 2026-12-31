import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

async function session(container, token, run) {
  const file = resolve(".local", randomUUID() + ".token");
  writeFileSync(file, token, { mode: 0o600, flag: "wx" });
  const proc = spawn("docker", [
    "run",
    "--rm",
    "-i",
    "--network",
    "container:" + container,
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user",
    process.getuid() + ":" + process.getgid(),
    "-v",
    file + ":/token:ro",
    "-e",
    "ARCAVIN_TOKEN_FILE=/token",
    "-e",
    "ARCAVIN_API_URL=http://127.0.0.1:8080",
    "--entrypoint",
    "/usr/local/bin/arcavin-mcp",
    "arcavin-mcp:test",
  ]);
  const exit = once(proc, "close");
  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params = {}) {
    proc.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
    );
    const { value } = await lines.next();
    assert(value && !value.includes(token), "Missing or unsafe MCP reply");
    const r = JSON.parse(value);
    assert.equal(r.id, id);
    return r;
  }
  const timer = setTimeout(() => proc.kill(), 60000);
  try {
    assert.equal((await rpc("tools/list")).error.code, -32002);
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "test", version: "1" },
      capabilities: {},
    });
    assert.equal(init.result.protocolVersion, "2025-11-25");
    proc.stdin.write(
      '{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
    );
    assert.equal((await rpc("tools/list")).result.tools.length, 7);
    assert.equal(
      (await rpc("tools/call", { name: "arbitrary_sql" })).error.code,
      -32602,
    );
    await run(async (name, args = {}, status) => {
      const { result } = await rpc("tools/call", { name, arguments: args });
      const data = JSON.parse(result.content[0].text);
      assert.equal(
        result.isError,
        !!status,
        name + " " + JSON.stringify(data.error),
      );
      if (status) assert.equal(data.status ?? data.error.code, status, name);
      return data;
    });
  } finally {
    proc.stdin.end();
    const [code] = await exit;
    clearTimeout(timer);
    unlinkSync(file);
    assert(!stderr.includes(token));
    assert.equal(code, 0, stderr.slice(-300));
  }
}
export async function mcpChecks({
  container,
  ws,
  owner,
  grant,
  service,
  issue,
  request,
}) {
  const root = "/workspaces/" + ws;
  const cmd = (b) => ({ request_id: randomUUID(), ...b });
  const post = (path, b, status = 201) =>
    request(root + path, owner, status, "POST", cmd(b));
  let t = await post("/tables", { name: "MCP amounts" });
  const path = "/tables/" + t.id;
  t = await post(path + "/fields", {
    name: "Amount",
    kind: "decimal",
    expected_version: t.version,
  });
  t = await request(
    root + path + "/formulas",
    owner,
    200,
    "PUT",
    cmd({
      name: "Double",
      expression: "{Amount} * 2",
      expected_version: t.version,
    }),
  );
  const field = t.fields[0].id;
  const row = await post(path + "/records", { values: { [field]: "1.25" } });
  const child = await post(path + "/records", { values: { [field]: "2" } });
  const occ = (name) =>
    post("/occurrences", { name, table_id: t.id, x: 0, y: 0 }, 200);
  const a = await occ("Origin"),
    b = await occ("Related");
  const rel = await post(
    "/relationships",
    {
      kind: "platform",
      name: "Pairs",
      parent_occurrence: a.id,
      child_occurrence: b.id,
      expected_parent_version: t.version,
      expected_child_version: t.version,
      child_field: null,
    },
    200,
  );
  await post(
    "/relationships/" + rel.id + "/links",
    { parent_record: row.id, child_record: child.id },
    200,
  );
  const mirror = (await request(root + "/tables", owner)).find(
    (t) => t.name === "Inventory mirror",
  );
  const table = await request(root + "/tables/" + mirror.id, owner);
  const imported = (
    await request(root + "/tables/" + mirror.id + "/records", owner)
  ).records[0];
  const scopes = ["workspace_read", "table_read", "table_write"];
  for (const id of [t.id, mirror.id])
    await grant(id, service.id, scopes.slice(1));
  const reader = await issue(service.id, scopes.slice(0, 2), [t.id]);
  const writer = await issue(service.id, scopes, [t.id, mirror.id]);
  const ids = { table_id: t.id, record_id: row.id };
  const change = cmd({
    expected_revision: row.revision,
    values: { [field]: "3.75" },
  });
  async function parity(call, token, ids, body, status) {
    const direct = await request(
      root + "/tables/" + ids.table_id + "/records/" + ids.record_id,
      token,
      status,
      "PATCH",
      body,
    );
    const denied = await call("update_record", { ...ids, ...body }, status);
    assert.deepEqual(denied.error, direct.error);
  }
  await session(container, reader.token, async (call) => {
    assert.deepEqual(
      await call("list_tables"),
      await request(root + "/tables", reader.token),
    );
    await call("get_table", { table_id: mirror.id }, 404);
    await parity(call, reader.token, ids, change, 403);
  });
  await session(container, writer.token, async (call) => {
    assert.deepEqual(
      await call("get_table", { table_id: t.id }),
      await request(root + path, writer.token),
    );
    assert.deepEqual(
      await call("get_record", ids),
      await request(root + path + "/records/" + row.id, writer.token),
    );
    const page = await call("query_records", { table_id: t.id, limit: 1 });
    assert(page.next_cursor);
    const next = await call("query_records", {
      table_id: t.id,
      after: page.next_cursor,
      limit: 1,
    });
    assert.notEqual(next.records[0].id, page.records[0].id);
    assert.equal(
      (await call("get_relationship_graph")).relationships[0].id,
      rel.id,
    );
    assert.equal(
      (
        await call("query_related", {
          relationship_id: rel.id,
          record_id: row.id,
          direction: "children",
        })
      ).records[0].id,
      child.id,
    );
    await call(
      "query_records",
      { table_id: t.id, limit: 201 },
      "invalid_arguments",
    );
    await call(
      "get_record",
      { ...ids, workspace_id: randomUUID() },
      "invalid_arguments",
    );
    await parity(
      call,
      writer.token,
      ids,
      cmd({ expected_revision: 1, values: { [field]: "invalid" } }),
      400,
    );
    await parity(
      call,
      writer.token,
      ids,
      cmd({ expected_revision: 1, values: { [t.fields[1].id]: "0" } }),
      400,
    );
    await parity(
      call,
      writer.token,
      { table_id: mirror.id, record_id: imported.id },
      cmd({
        expected_revision: imported.revision,
        values: {
          [table.fields.find((f) => f.source_column === "label").id]: "changed",
        },
      }),
      400,
    );
    const saved = await call("update_record", { ...ids, ...change });
    assert.equal(saved.values[field], "3.75");
    assert.equal(saved.revision, row.revision + 1);
    assert.deepEqual(await call("update_record", { ...ids, ...change }), saved);
    assert.deepEqual(
      await request(
        root + path + "/records/" + row.id,
        writer.token,
        200,
        "PATCH",
        change,
      ),
      saved,
    );
    await parity(
      call,
      writer.token,
      ids,
      { ...change, request_id: randomUUID() },
      409,
    );
    await request(root + "/tokens/" + writer.id, owner, 204, "DELETE");
    await call("get_record", ids, 401);
  });
  console.log(
    "MCP stdio passed: seven tools, scoped service tokens, HTTP parity, protected fields, conflict, replay and revocation.",
  );
}
