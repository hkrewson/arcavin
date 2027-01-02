import { fixtureFetch, readCredential } from "./fixture-io.mjs";
// Isolated database/container: never modifies the development workspace or its credentials.
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdirSync, unlinkSync } from "node:fs";
import assert from "node:assert/strict";
import { managedChecks } from "./managed-checks.mjs";
const suffix = randomBytes(6).toString("hex"),
  db = `arcavin_identity_test_${suffix}`,
  container = `arcavin-identity-${suffix}`,
  file = `.local/test-${suffix}.token`;
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const sql = (query, database = db) =>
  docker(
    "compose",
    "exec",
    "-T",
    "database",
    "psql",
    "-U",
    "arcavin_bootstrap",
    "-d",
    database,
    "-At",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    query,
  );
const admin = (...args) =>
  docker(
    "compose",
    "run",
    "--rm",
    "--no-deps",
    "--user",
    `${process.getuid()}:${process.getgid()}`,
    "-e",
    `MIGRATION_DATABASE_URL=postgres://arcavin_migrator:local-migrator-only@database:5432/${db}`,
    "bootstrap",
    ...args,
  );
let base,
  owner,
  ws,
  checks = 0;
const secrets = [];
async function request(path, token, status = 200, method = "GET", body) {
  const r = await fixtureFetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(7000),
  });
  if (Array.isArray(status))
    assert(status.includes(r.status), `${method} ${path} status ${r.status}`);
  else assert.equal(r.status, status, `${method} ${path} status`);
  assert.equal(r.headers.get("cache-control"), "no-store");
  checks++;
  const data = r.status === 204 ? undefined : await r.json();
  return Array.isArray(status) ? { status: r.status, data } : data;
}
async function ready() {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fixtureFetch(`${base}/health/ready`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("API readiness timed out");
}
try {
  mkdirSync(".local", { recursive: true, mode: 0o700 });
  sql(`CREATE DATABASE ${db}`, "postgres");
  sql(
    "REVOKE CREATE ON SCHEMA public FROM PUBLIC; CREATE SCHEMA metadata AUTHORIZATION arcavin_migrator; CREATE SCHEMA workspace AUTHORIZATION arcavin_migrator; GRANT USAGE ON SCHEMA metadata,workspace TO arcavin_app;",
  );
  if (process.argv.includes("--upgrade")) {
    const { upgradeChecks } = await import("./migration-checks.mjs");
    upgradeChecks(sql, admin);
  } else await runIdentityChecks();
} catch (error) {
  // Child-process output may contain diagnostics; never dump tokens, requests, or captured buffers.
  const detail = process.argv.includes("--incident")
    ? "incident check failed at " +
      (error.stack?.split("\n").find(line => line.trim().startsWith("at ") && line.includes("scripts/"))?.trim() ?? "fixture startup")
    : error.stderr
      ? String(error.stderr).slice(-1500)
      : error.message;
  console.error(
    `Identity integration failed after ${checks} API checks: ` +
      secrets.reduce((s, token) => s.replaceAll(token, "[REDACTED]"), detail),
  );
  process.exitCode = 1;
} finally {
  try {
    docker("rm", "-f", container);
  } catch {}
  try {
    sql(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`, "postgres");
  } catch {
    console.error("Temporary database cleanup failed:", db);
    process.exitCode = 1;
  }
  try {
    unlinkSync(file);
  } catch {}
}

async function runIdentityChecks() {
  admin("migrate");
  admin("migrate");
  admin("bootstrap", `/bootstrap/test-${suffix}.token`);
  owner = readCredential(file);
  secrets.push(owner);
  assert.throws(() => admin("bootstrap", `/bootstrap/test-${suffix}.token`));
  docker(
    "compose",
    "run",
    "--rm",
    "--no-deps",
    "-d",
    "--name",
    container,
    "-e",
    "ARCAVIN_STUDIO_ORIGIN=http://localhost:5182",
    "-e",
    "ARCAVIN_PAIR_SNAPSHOTS=" + process.argv.includes("--pair-protocol"),
    "-e",
    "ARCAVIN_MIRROR_PAIRS=" + (process.argv.includes("--mirror-pairs") || process.argv.includes("--pair-reports") || process.argv.includes("--pair-full") || process.argv.includes("--pair-incremental")),
    "-e",
    "ARCAVIN_LARGE_SCHEDULES=" +
      ["--schedule-options", "--schedule-full", "--schedule-incremental", "--schedule-concurrency", "--schedule-recovery", "--schedule-studio", "--schedule-health", "--sustained", "--pair-resources", "--schedule-acceptance"].some(
        (flag) => process.argv.includes(flag),
      ),
    "-e",
    "ARCAVIN_MYSQL_SNAPSHOTS=" + process.argv.includes("--integer-snapshots"),
    "-e",
    "ARCAVIN_SQLITE_SNAPSHOTS=" + process.argv.includes("--integer-snapshots"),
    "-e",
    "ARCAVIN_POSTGRES_SNAPSHOTS=" + process.argv.includes("--postgres-snapshot"),
    "-e",
    `DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/${db}`,
    "-p",
    "127.0.0.1::8080",
    "api",
  );
  const info = JSON.parse(docker("inspect", container))[0];
  base = `http://127.0.0.1:${info.NetworkSettings.Ports["8080/tcp"][0].HostPort}`;
  await ready();
  await request("/me", null, 401);
  await request("/me", "invalid", 401);
  await request("/me", `avm_${"0".repeat(64)}`, 401);
  const me = await request("/me", owner);
  ws = me.workspace_id;
  if (process.argv.includes("--accounts"))
    return (await import("./account-checks.mjs")).accounts({
      db,
      base,
      admin,
      container,
      sql,
      owner,
      me,
      request,
    });
  const path = `/workspaces/${ws}`;
  const initial = await request(path, owner);
  assert.equal(initial.version, 1);
  await request("/workspaces/invalid", owner, 400);
  await request("/workspaces/invalid", null, 401);
  await request(`/workspaces/${randomUUID()}`, owner, 403);
  const editor = await request(`${path}/principals`, owner, 201, "POST", {
    display_name: "Editor",
    kind: "human",
    role: "editor",
  });
  const viewer = await request(`${path}/principals`, owner, 201, "POST", {
    display_name: "Viewer",
    kind: "human",
    role: "viewer",
  });
  const service = await request(`${path}/principals`, owner, 201, "POST", {
    display_name: "Importer",
    kind: "service",
    role: "editor",
  });
  const issue = async (principal, scopes, table_ids = null, status = 201) => {
    const t = await request(`${path}/tokens`, owner, status, "POST", {
      principal_id: principal,
      label: "Test credential",
      scopes,
      table_ids,
      expires_in_hours: 1,
    });
    if (t.token) secrets.push(t.token);
    return t;
  };
  const edit = await issue(editor.id, [
    "workspace_read",
    "table_read",
    "table_write",
  ]);
  const view = await issue(viewer.id, ["workspace_read", "table_read"]);
  // Recovery archives support a single workspace. Run before creating the isolation fixture.
  if (process.argv.includes("--schedule-acceptance") || process.argv.includes("--pair-acceptance"))
    return (await import("./agent-checks.mjs")).agentChecks({
      viewer, request, sql, docker, db, owner, ws, view, edit, secrets, base,
    });
  if (process.argv.includes("--automations"))
    return (await import("./automation-checks.mjs")).checkAutomations({
      path,
      owner,
      request,
      db,
      sql,
      issue,
      edit,
      view,
      service,
    });
  const restartPhase = ["--phase-two", "--phase-five", "--phase-six"].find(
    (flag) => process.argv.includes(flag),
  );
  if (restartPhase) {
    let verify;
    if (restartPhase === "--phase-six") {
      const { phaseSixChecks } = await import("./phase-six-checks.mjs");
      verify = await phaseSixChecks({
        request, owner, path, sql, viewer, reader: view.token,
      });
    } else if (restartPhase === "--phase-five") {
      const { phaseFiveChecks } = await import("./phase-five-checks.mjs");
      verify = await phaseFiveChecks({ request, owner, path, sql, editor, edit });
    } else {
      const { phaseTwoChecks } = await import("./phase-two-checks.mjs");
      verify = await phaseTwoChecks({ request, owner, path });
    }
    docker("restart", container);
    const info = JSON.parse(docker("inspect", container))[0];
    base =
      "http://127.0.0.1:" + info.NetworkSettings.Ports["8080/tcp"][0].HostPort;
    await ready();
    return verify(base);
  }
  if (process.argv.includes("--phase-six-browser"))
    return (await import("./phase-six-browser.mjs")).checkBoard({base,owner,path,request,viewer,reader:view.token});
  if (process.argv.includes("--authorization"))
    return (await import("./authorization-checks.mjs")).checkAuthorization({
      base, request, sql, owner, me, path, editor, viewer, service, edit, view, issue,
    });
  if (process.argv.includes("--acl"))
    return (await import("./acl-checks.mjs")).checkAccess({
      request,
      sql,
      owner,
      path,
      editor,
      viewer,
      edit,
      view,
      issue,
    });
  await issue(viewer.id, ["workspace_manage"], null, 403);
  await issue(editor.id, ["table_schema"], null, 403);
  await request(path, edit.token, 403, "PATCH", {
    name: "Denied",
    expected_version: 1,
  });
  await request(`${path}/principals`, view.token, 403, "POST", {
    display_name: "Escalation",
    kind: "human",
    role: "owner",
  });
  const a = randomUUID(),
    b = randomUUID(),
    other = randomUUID(),
    otherTable = randomUUID();
  sql(
    `INSERT INTO metadata.catalog_tables(id,workspace_id,name) VALUES('${a}','${ws}','Alpha'),('${b}','${ws}','Beta'); INSERT INTO metadata.workspaces(id,name) VALUES('${other}','Other'); INSERT INTO metadata.catalog_tables(id,workspace_id,name) VALUES('${otherTable}','${other}','Other table');`,
  );
  assert.deepEqual(await request(`${path}/tables`, edit.token), []);
  const grant = (table, principal, actions, status = 204) =>
    request(
      `${path}/tables/${table}/grants/${principal}`,
      owner,
      status,
      "PUT",
      { actions },
    );
  await grant(a, editor.id, ["table_read", "table_write"]);
  await grant(a, viewer.id, ["table_read"]);
  await grant(a, service.id, ["table_read", "table_write"]);
  await grant(b, service.id, ["table_read"]);
  await grant(a, viewer.id, ["table_write"], 403);
  await grant(otherTable, editor.id, ["table_read"], 404);
  assert.equal((await request(`${path}/tables`, edit.token)).length, 1);
  assert.deepEqual(
    await request(`${path}/tables/${a}/permissions`, edit.token),
    { table_id: a, read: true, write: true, schema: false, write_restriction: null },
  );
  assert.equal(
    (await request(`${path}/tables/${a}/permissions`, view.token)).write,
    false,
  );
  await request(`${path}/tables/${b}/permissions`, edit.token, 404);
  await request(`${path}/tables/${otherTable}/permissions`, owner, 404);
  const limited = await issue(
    service.id,
    ["workspace_read", "table_read", "table_write"],
    [a],
  );
  assert.equal((await request(`${path}/tables`, limited.token)).length, 1);
  await request(`${path}/tables/${b}/permissions`, limited.token, 404);
  await issue(service.id, ["table_read"], [otherTable], 404);
  const verifyManaged = process.argv.includes("--managed")
    ? await managedChecks({
        request,
        sql,
        owner,
        ws,
        editor,
        viewer,
        edit,
        view,
        grant,
        issue,
      })
    : async () => {};
  if (process.argv.includes("--browser")) {
    const { managedBrowser } = await import("./managed-browser.mjs");
    await managedBrowser({
      base,
      owner,
      view,
      viewer,
      grant,
      formula: process.argv.includes("--formula-browser"),
    });
  }
  const verifyFormula = process.argv.includes("--formula")
    ? await (
        await import("./formula-checks.mjs")
      ).formulaChecks({
        request,
        sql,
        owner,
        ws,
        editor,
        viewer,
        edit,
        view,
        grant,
        issue,
      })
    : async () => {};
  if (process.argv.includes("--jobs")) {
    await (
      await import("./jobs-checks.mjs")
    ).jobsChecks({
      request,
      sql,
      docker,
      db,
      owner,
      ws,
      view,
      viewer,
      grant,
      base,
      browser: process.argv.includes("--live-browser"),
    });
  }
  if (
    process.argv.includes("--agents") ||
    process.argv.includes("--sync") ||
    process.argv.includes("--relationships")
  )
    await (
      await import("./agent-checks.mjs")
    ).agentChecks({
      container,
      viewer,
      request,
      sql,
      docker,
      db,
      owner,
      ws,
      view,
      edit,
      secrets,
      base,
    });
  if (process.argv.includes("--mcp")) {
    const { mcpChecks } = await import("./mcp-checks.mjs");
    await mcpChecks({ container, ws, owner, grant, service, issue, request });
  }
  const renamed = await request(path, owner, 200, "PATCH", {
    name: "Persistent workspace",
    expected_version: 1,
  });
  assert.equal(renamed.version, 2);
  await request(path, owner, 409, "PATCH", {
    name: "Stale",
    expected_version: 1,
  });
  await request(path, owner, 400, "PATCH", { name: " ", expected_version: 2 });
  const events = sql("SELECT count(*) FROM metadata.audit_events");
  sql(
    "ALTER TABLE metadata.outbox ADD CONSTRAINT test_reject CHECK(event_type <> 'workspace.renamed') NOT VALID",
  );
  await request(path, owner, 503, "PATCH", {
    name: "Must roll back",
    expected_version: 2,
  });
  assert.equal(sql("SELECT count(*) FROM metadata.audit_events"), events);
  assert.deepEqual(await request(path, owner), renamed);
  sql("ALTER TABLE metadata.outbox DROP CONSTRAINT test_reject");
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.audit_events a FULL JOIN metadata.outbox o USING(id) WHERE a.id IS NULL OR o.id IS NULL",
    ),
    "0",
  );
  const expiring = await issue(editor.id, ["workspace_read"]);
  sql(
    `UPDATE metadata.access_tokens SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE id='${expiring.id}'`,
  );
  await request("/me", expiring.token, 401);
  await request(`${path}/tokens/${edit.id}`, owner, 204, "DELETE");
  await request("/me", edit.token, 401);
  sql(`UPDATE metadata.principals SET disabled=true WHERE id='${service.id}'`);
  await request("/me", limited.token, 401);
  sql(
    `UPDATE metadata.memberships SET role='viewer' WHERE principal_id='${me.principal_id}'`,
  );
  await request(path, owner, 403, "PATCH", {
    name: "Downgraded",
    expected_version: 2,
  });
  sql(
    `UPDATE metadata.memberships SET role='owner' WHERE principal_id='${me.principal_id}'`,
  );
  const listed = JSON.stringify(await request(`${path}/tokens`, owner));
  assert(!listed.includes("token_hash"));
  for (const s of secrets) assert(!listed.includes(s));
  docker("restart", container);
  base = `http://127.0.0.1:${JSON.parse(docker("inspect", container))[0].NetworkSettings.Ports["8080/tcp"][0].HostPort}`;
  await ready();
  assert.deepEqual(await request(path, owner), renamed);
  assert.equal((await request("/me", owner)).principal_id, me.principal_id);
  assert(
    (await request(`${path}/tables`, view.token)).some(
      (table) => table.id === a,
    ),
  );
  await verifyManaged();
  await verifyFormula();
  const checksum = sql(
    "SELECT encode(checksum,'hex') FROM metadata._sqlx_migrations WHERE version=1",
  );
  sql(
    "UPDATE metadata._sqlx_migrations SET checksum=decode('00','hex') WHERE version=1",
  );
  assert.throws(() => admin("migrate"));
  assert.equal((await fixtureFetch(`${base}/health/ready`)).status, 503);
  await request("/me", owner, 503);
  await request(path, owner, 503, "PATCH", {
    name: "Blocked",
    expected_version: 2,
  });
  sql(
    `UPDATE metadata._sqlx_migrations SET checksum=decode('${checksum}','hex') WHERE version=1`,
  );
  sql(
    "INSERT INTO metadata._sqlx_migrations(version,description,success,checksum,execution_time) VALUES (9999,'failed migration',false,decode('00','hex'),0)",
  );
  await request("/me", owner, 503);
  assert.throws(
    () =>
      docker(
        "run",
        "--rm",
        "--network",
        "arcavin-dev_default",
        "-e",
        `DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/${db}`,
        "--entrypoint",
        "/usr/local/bin/arcavin-worker",
        "arcavin-dev-api",
        "--sync-once",
      ),
    (e) => String(e.stderr).includes("Database schema is not ready"),
  );
  sql("DELETE FROM metadata._sqlx_migrations WHERE version=9999");
  await ready();
  assert.deepEqual(await request(path, owner), renamed);
  const storage = sql("SELECT row_to_json(t) FROM metadata.access_tokens t");
  const logs = docker("logs", container);
  for (const s of secrets) {
    assert(!storage.includes(s));
    assert(!logs.includes(s));
  }
  console.log(
    `${process.argv.includes("--managed") ? "Managed + identity" : "Identity"} integration passed (${checks} API assertions): roles, grants, scope ceilings, isolation, rollback, expiry, revocation, restart, migration drift, and secret redaction.`,
  );
}
