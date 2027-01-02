import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

export async function scriptChecks({
  db,
  sql,
  save,
  start,
  history,
  rule,
  field,
  records,
  owner,
  request,
  tick,
  issue,
  path,
}) {
  return withRunner(db,async (execute)=>{
  const script = {
    source: 'return "ok";',
    dry_run: true,
    read_fields: [field],
    write_fields: [field],
  };
  const def = {
    ...rule,
    name: "Review script",
    trigger: "manual",
    conditions: [],
    script,
  };
  const read = async () => (await request(records, owner)).records;
  let prev;
  async function run(source, options = {}) {
    prev = await save(
      { ...def, script: { ...script, source, ...options } },
      prev,
    );
    const queued = await start(prev);
    await tick();
    assert.equal((await history(prev.id))[0].state, "queued");
    execute();
    return (await history(prev.id)).find((r) => r.id === queued.id);
  }
    for (const invalid of [
      { read_fields: [] },
      { read_fields: [randomUUID()] },
      { source: " " },
      { source: "x".repeat(16385) },
    ])
      await save({ ...def, script: { ...script, ...invalid } }, null, 400);
    await save(
      {
        ...def,
        webhook: { destination: "test", secret_ref: "ref", max_attempts: 1 },
      },
      null,
      400,
    );
    await save({ ...def, trigger: "deleted" }, null, 400);
    const initial = await read();
    const update =
      'const t=ctx.tables.byId(ctx.tableId); for(const r of t.query()) t.update(r.id,{[ctx.fields[0]]:"12"}); return "Checked "+ctx.records.length;';
    const dry = await run(update);
    assert.equal(dry.script_updates, 2, JSON.stringify(dry));
    assert.equal(dry.script_message, "Checked 2");
    assert.deepEqual(await read(), initial);
    assert.equal(dry.preview, null);
    const prep = { ...script, preparation: true };
    for (const invalid of [{ dry_run: false }, { write_fields: [] }]) {
      await save({ ...def, script: { ...prep, ...invalid } }, null, 400);
    }
    await save(
      { ...def, trigger: "interval", interval_minutes: 5, script: prep },
      null,
      400,
    );
    const prepared = await run(update, { preparation: true });
    assert.equal(prepared.state, "matched", JSON.stringify(prepared));
    assert.deepEqual(
      prepared.preview,
      initial
        .filter((r) => r.values[field] !== "12")
        .map((r) => ({
          record_id: r.id,
          revision: r.revision,
          field_id: field,
          field_name: "Units",
          before: r.values[field],
          after: "12",
        })),
    );
    assert.deepEqual(await read(), initial);
    sql(
      `UPDATE metadata.preparation_previews SET expires_at=now()-interval '1 minute'`,
    );
    assert.equal((await history(prev.id))[0].preview, null);
    const unchanged = await run(
      'for(const r of ctx.records) ctx.tables.byId(ctx.tableId).update(r.id,{[ctx.fields[0]]:r.values[ctx.fields[0]]});return "ok";',
      { preparation: true },
    );
    assert.deepEqual(unchanged.preview, []);
    const isolated = await run(
      'return [typeof process,typeof require,typeof fetch,typeof WebSocket,Object.keys(ctx.records[0].values).length].join(",")',
      { read_fields: [], write_fields: [] },
    );
    assert.equal(
      sql("SELECT count(*) FROM metadata.preparation_previews"),
      "0",
    );
    assert.equal(
      isolated.script_message,
      "undefined,undefined,undefined,undefined,0",
    );
    assert.equal((await run("while(true){}")).reason, "timeout");
    assert.equal(
      (await run('return "a".repeat(20000)')).reason,
      "output_limit",
    );
    assert.equal((await run("const = 4")).reason, "syntax");
    assert.equal(
      (await run('throw Error("sensitive text")')).reason,
      "exception",
    );
    assert.equal(
      (await run('const a=[]; for(;;) a.push("x".repeat(10240))')).state,
      "failed",
    );
    assert.equal(
      (await run(update, { write_fields: [], dry_run: false })).reason,
      "invalid_patch",
    );
    const invalid = await run(
      'const t=ctx.tables.byId(ctx.tableId);ctx.records.forEach((r,i)=>t.update(r.id,{[ctx.fields[0]]:i?"bad":"30"}))',
      { dry_run: false },
    );
    assert.equal(invalid.state, "failed");
    assert.deepEqual(await read(), initial);
    const done = await run(update, { dry_run: false });
    assert.equal(done.script_updates, 2, JSON.stringify(done));
    assert((await read()).every((r) => r.values[field] === "12"));
    assert.equal(
      sql(
        `SELECT count(*) FROM metadata.outbox WHERE data->>'automation_run_id'='${done.id}'`,
      ),
      "2",
    );
    assert.equal(
      sql("SELECT count(*) FROM metadata.automation_runs WHERE state='queued'"),
      "0",
    );
    execute();
    assert((await read()).every((r) => r.revision === 2));
    const me = await request("/me", owner);
    // Simulate loss of owner authority after a live update has been queued.
    // This membership belongs only to the disposable integration database.
    const beforeDemotion = await read();
    const pending = await start(prev);
    const membership =
      " WHERE workspace_id='" +
      me.workspace_id +
      "' AND principal_id='" +
      me.principal_id +
      "'";
    sql("UPDATE metadata.memberships SET role='editor'" + membership);
    try {
      await request(path + "/automations", owner, 403);
      await request(path + "/automations/" + prev.id + "/runs", owner, 403);
      execute();
    } finally {
      sql("UPDATE metadata.memberships SET role='owner'" + membership);
    }
    const denied = (await history(prev.id)).find((r) => r.id === pending.id);
    assert.equal(denied.reason, "authorization_changed");
    assert.equal(denied.script_message, null);
    assert.deepEqual(await read(), beforeDemotion);
    console.log(
      "Role change blocked history access and queued script updates.",
    );
    const token = await issue(me.principal_id, me.scopes);
    const bound = await save(
      { ...def, name: "Bound script" },
      null,
      200,
      token.token,
    );
    await start(bound);
    await request(path + "/tokens/" + token.id, owner, 204, "DELETE");
    execute();
    assert.equal((await history(bound.id))[0].reason, "authorization_changed");
    const eventRule = await save(
      {
        ...def,
        trigger: "created",
        script: { ...script, source: update, dry_run: false },
      },
      prev,
    );
    const created = await request(records, owner, 201, "POST", {
      request_id: randomUUID(),
      values: { [field]: "3" },
    });
    execute();
    const recordRun = (await history(eventRule.id))[0];
    assert.equal(recordRun.record_id, created.id);
    assert.equal(recordRun.script_updates, 1);
    assert.equal(
      (await request(records + "/" + created.id, owner)).revision,
      2,
    );
    prev = await save(def, eventRule);
    await request(records + "/batch", owner, 200, "POST", {
      request_id: randomUUID(),
      expected_version: 2,
      change: {
        operation: "create",
        rows: Array.from({ length: 23 }, () => ({ [field]: "7" })),
      },
    });
    assert.equal((await run('return "must not run";')).reason, "input_limit");
    console.log(
      "Isolated scripts, limits, scope, rollback, dry run, atomic writes, loop prevention and revocation passed.",
    );
  });
}

export async function withRunner(db,test){
  const name = "script-" + randomUUID();
  const docker = (...args) =>
    execFileSync("docker", args, { encoding: "utf8" }).trim();
  const execute = () =>
    docker(
      "run",
      "--rm",
      "--network",
      "arcavin-dev_default",
      "-v",
      name + ":/ipc:ro",
      "-e",
      "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
      "--entrypoint",
      "/usr/local/bin/arcavin-worker",
      process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
      "--script-once",
    );
  docker("volume", "create", name);
  try {
    docker(
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
      "--memory",
      "192m",
      "--pids-limit",
      "32",
      "-v",
      name + ":/ipc",
      "arcavin-script-runner:local",
    );
    await test(execute);
  } finally {
    try {
      docker("rm", "-f", name);
    } finally {
      docker("volume", "rm", name);
    }
  }
}
