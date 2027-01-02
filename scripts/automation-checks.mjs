import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const automationTick = (db) =>
  promisify(execFile)("docker", [
    "run",
    "--rm",
    "--network",
    (process.env.COMPOSE_PROJECT_NAME ?? "arcavin-dev") + "_default",
    "-e",
    "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
    "--entrypoint",
    "/usr/local/bin/arcavin-worker",
    process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
    "--automation-once",
  ]);

export async function checkAutomations({
  path,
  owner,
  request,
  db,
  sql,
  issue,
  edit,
  view,
  service,
}) {
  const tick = () => automationTick(db);
  const cmd = (body) => ({ request_id: randomUUID(), ...body });
  const route = path + "/automations";
  const post = (url, body, status = 200, token = owner) =>
    request(url, token, status, "POST", body);
  const table = await post(path + "/tables", cmd({ name: "Projects" }), 201);
  const base = path + "/tables/" + table.id;
  const updated = await post(
    base + "/fields",
    cmd({ name: "Units", kind: "decimal", expected_version: 1 }),
    201,
  );
  const field = updated.fields[0].id,
    records = base + "/records";
  const rule = {
    name: "New projects",
    table_id: table.id,
    enabled: true,
    trigger: "created",
    conditions: [{ field, op: "gte", value: "5" }],
  };
  const save = (definition, prev, status = 200, token = owner) =>
    post(
      route,
      cmd({ definition, id: prev?.id, expected_version: prev?.version ?? 0 }),
      status,
      token,
    );
  const history = (id) => request(route + "/" + id + "/runs", owner);
  const start = (r) =>
    post(route + "/" + r.id + "/runs", cmd({ expected_version: r.version }));
  await request(route, edit.token, 403);
  await save(rule, null, 403, edit.token);
  await save({ ...rule, trigger: "interval", interval_minutes: 0 }, null, 400);
  await save({ ...rule, trigger: "deleted" }, null, 400);
  await save(
    { ...rule, conditions: [{ field: randomUUID(), op: "filled" }] },
    null,
    400,
  );
  const createBody = cmd({ definition: rule, expected_version: 0 });
  const first = await post(route, createBody);
  assert.deepEqual(await post(route, createBody), first);
  const bot = await issue(service.id, ["workspace_read", "table_read", "table_write"]);
  const restricted = await issue((await request("/me", owner)).principal_id, ["workspace_manage"]);
  const runs = route + "/" + first.id + "/runs";
  for (const credential of [edit, view, bot, restricted]) {
    await request(runs, credential.token, 403);
    await post(runs, cmd({ expected_version: first.version }), 403, credential.token);
    await save(rule, null, 403, credential.token);
  }
  assert.deepEqual(await history(first.id), []);
  const create = (n) => cmd({ values: { [field]: String(n) } });
  const body = create(7);
  const row = await post(records, body, 201);
  await post(records, body, 201);
  assert.equal((await history(first.id)).length, 1);
  // Exercise the database fan-out independently of the command replay cache.
  const event = (await history(first.id))[0].event_id;
  sql(`CREATE TEMP TABLE replay (LIKE metadata.outbox);
    CREATE TRIGGER replay_event AFTER INSERT ON replay FOR EACH ROW EXECUTE FUNCTION metadata.capture_automation();
    INSERT INTO replay SELECT * FROM metadata.outbox WHERE id='${event}';
    INSERT INTO replay SELECT (jsonb_populate_record(null::metadata.outbox,
      to_jsonb(o)||jsonb_build_object('id',gen_random_uuid(),'data',o.data||jsonb_build_object('automation_run_id',gen_random_uuid())))).*
      FROM metadata.outbox o WHERE id='${event}';`);
  assert.equal((await history(first.id)).length, 1);
  await Promise.all([tick(), tick()]);
  assert.equal((await history(first.id))[0].state, "matched");
  const batch = cmd({
    expected_version: updated.version,
    change: { operation: "create", rows: [create(1).values, create(5).values] },
  });
  await post(records + "/batch", batch);
  await post(records + "/batch", batch);
  await tick();
  await tick();
  const events = await history(first.id);
  assert.deepEqual(events.map((r) => r.state).sort(), [
    "matched",
    "matched",
    "skipped",
  ]);
  const change = await save({ ...rule, name: "Changes", trigger: "updated" });
  const patch = (rev, n) =>
    request(
      records + "/" + row.id,
      owner,
      200,
      "PATCH",
      cmd({ expected_revision: rev, values: { [field]: String(n) } }),
    );
  await patch(1, 10);
  await patch(2, 3);
  await tick();
  await tick();
  assert.deepEqual(
    (await history(change.id)).map((r) => r.reason),
    ["no_match", "revision_changed"],
  );
  const deletion = await save({
    ...rule,
    name: "Removals",
    trigger: "deleted",
    conditions: [],
  });
  await request(
    records + "/" + row.id,
    owner,
    200,
    "DELETE",
    cmd({ expected_revision: 3 }),
  );
  await tick();
  assert.equal((await history(deletion.id))[0].state, "matched");
  const interval = {
    ...rule,
    name: "Hourly check",
    trigger: "interval",
    interval_minutes: 60,
  };
  const schedule = await save(interval);
  sql(
    `UPDATE metadata.automations SET next_run_at=now()-interval '3 hours 2 minutes' WHERE id='${schedule.id}'`,
  );
  await Promise.all([tick(), tick()]);
  const due = await history(schedule.id);
  assert.equal(due.length, 1);
  assert.equal(due[0].matches, 1);
  assert.equal(due[0].origin, "interval");
  assert.equal(
    sql(
      `SELECT next_run_at>now()+interval '57 minutes' AND next_run_at<now()+interval '59 minutes' FROM metadata.automations WHERE id='${schedule.id}'`,
    ),
    "t",
  );
  const submission = cmd({ expected_version: schedule.version });
  const manual = await post(route + "/" + schedule.id + "/runs", submission);
  assert.deepEqual(
    await post(route + "/" + schedule.id + "/runs", submission),
    manual,
  );
  await save({ ...interval, enabled: false }, schedule);
  await save(interval, schedule, 409);
  await tick();
  assert.equal(
    (await history(schedule.id)).find((r) => r.id === manual.id).state,
    "cancelled",
  );
  const me = await request("/me", owner);
  const token = await issue(me.principal_id, [
    "workspace_read",
    "workspace_manage",
    "table_read",
    "table_write",
    "table_schema",
  ]);
  const onDemand = await save(
    { ...rule, name: "Review", trigger: "manual" },
    null,
    200,
    token.token,
  );
  await start(onDemand);
  await request(path + "/tokens/" + token.id, owner, 204, "DELETE");
  await tick();
  assert.equal((await history(onDemand.id))[0].reason, "authorization_changed");
  await request(route + "/" + first.id + "/runs", edit.token, 403);
  assert.equal((await request(route, owner)).length, 5);
  const stale = {
    ...rule,
    conditions: [{ field: randomUUID(), op: "filled", value: null }],
  };
  sql(
    `UPDATE metadata.automations SET conditions='${JSON.stringify(stale.conditions)}'::jsonb WHERE id='${first.id}'`,
  );
  const paused = await save({ ...stale, enabled: false }, first);
  await save(stale, paused, 400);
  await save({ ...rule, enabled: false }, paused);
  await (
    await import("./webhook-checks.mjs")
  ).webhooks({
    db,
    sql,
    route,
    rule,
    save,
    start,
    history,
    tick,
    issue,
    owner,
    request,
  });
  await (
    await import("./script-checks.mjs")
  ).scriptChecks({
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
  });
  assert.equal(
    sql("SELECT count(*) FROM metadata.automation_runs WHERE state='queued'"),
    "0",
  );
  console.log(
    "Automation replay, competing workers, conditions, batching, revisions, deletion, schedules, cancellation and revocation passed.",
  );
}
