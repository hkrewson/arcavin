// Only invoked inside the generated databases and loopback containers of identity-smoke.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { alertQuery, dispatch } from "../ops/homelab/security-alerts.mjs";
import { issueIdentity } from "./agent-pki.mjs";
import { automationTick } from "./automation-checks.mjs";

function audit(sql, container, expected, privateValues) {
  const dir = mkdtempSync(join(tmpdir(), "arcavin-alert-"));
  try {
    const state = join(dir, "seen.json"),
      rows = sql(alertQuery),
      alerts = [];
    assert.throws(() =>
      dispatch(rows, state, () => {
        throw Error("offline");
      }),
    );
    const count = dispatch(rows, state, (line) => alerts.push(line));
    assert(count > 0);
    assert.equal(
      dispatch(rows, state, () => assert.fail()),
      0,
    );
    for (const event of expected)
      assert(
        alerts.some(
          (line) =>
            line.includes(" " + event + " ") && line.includes("operator: "),
        ),
      );
    const logs = [container].flat().flatMap((name) => {
      const log = spawnSync("docker", ["logs", name], { encoding: "utf8" });
      assert.equal(log.status, 0);
      return [log.stdout, log.stderr];
    });
    const outputs = [
      ...logs,
      alerts.join("\n"),
      readFileSync(state, "utf8"),
      ...["audit_events", "outbox"].map((name) =>
        sql("SELECT row_to_json(e) FROM metadata." + name + " e"),
      ),
    ];
    for (const output of outputs)
      for (const secret of privateValues)
        assert(
          secret && !output.includes(secret),
          "sensitive fixture data in evidence",
        );
    return count;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function report(name, start, contained, restored, alerts) {
  console.log(
    name,
    "contained_ms=" + Math.ceil(contained - start),
    "recovered_ms=" + Math.ceil(restored - start),
    "alerts=" + alerts,
    "redaction, retry and deduplication passed",
  );
}
export async function ownerIncident({
  db,
  container,
  path,
  call,
  a,
  sql,
  issue,
  claim,
  request,
  token,
  factors,
  me,
}) {
  const table = await call(
    path + "/tables",
    a,
    { request_id: randomUUID(), name: "Inventory" },
    201,
  );
  const rule = await call(path + "/automations", a, {
    request_id: randomUUID(),
    expected_version: 0,
    definition: {
      name: "Review",
      enabled: true,
      trigger: "manual",
      conditions: [],
      table_id: table.id,
    },
  });
  const runs = path + "/automations/" + rule.id + "/runs";
  await call(runs, a, {
    request_id: randomUUID(),
    expected_version: rule.version,
  });
  assert.equal((await call(runs, a))[0].state, "queued");
  const old = factors.get(claim.username);
  const stale = issue();
  const contain = readFileSync("ops/homelab/contain-owner.sql", "utf8");
  const execute = (id) =>
    sql("SET arcavin.incident_owner='" + id + "';" + contain);
  assert.throws(() => execute(randomUUID()), /Owner mismatch/);
  await call("/me", a);
  const start = performance.now();
  execute(me.principal_id);
  await call("/me", a, null, 401);
  await call(
    "/auth/profile",
    a,
    { expected_name: claim.username, display_name: "Stale edit" },
    401,
  );
  await request("/me", token.token, 401);
  await call(
    "/auth/login",
    null,
    { username: claim.username, password: claim.password },
    401,
  );
  await call("/auth/claim", null, { ...claim, code: stale }, 401);
  const contained = performance.now();
  const reset = {
    username: claim.username,
    password: randomUUID(),
    code: issue(),
  };
  const current = await call("/auth/claim", null, reset);
  assert.equal((await call("/me", current)).principal_id, me.principal_id);
  const restored = performance.now();
  await call(
    "/auth/login",
    null,
    { username: claim.username, password: reset.password },
    202,
  );
  await call(
    "/auth/login",
    null,
    {
      username: claim.username,
      password: reset.password,
      proof: { code: old.recovery[0] },
    },
    401,
  );
  await automationTick(db);
  assert.equal((await call(runs, current))[0].state, "cancelled");
  assert.equal(
    sql("SELECT enabled FROM metadata.automations WHERE id='" + rule.id + "'"),
    "f",
  );
  await request("/me", token.token, 401);
  const fresh = factors.get(claim.username);
  assert(fresh.secret !== old.secret);
  const count = audit(
    sql,
    container,
    [
      "account.owner_code",
      "account.owner_contained",
      "account.claimed",
      "token.issued",
    ],
    [
      claim.password,
      claim.code,
      token.token,
      a.cookie.split("=")[1],
      stale,
      old.secret,
      ...old.recovery,
      reset.code,
      reset.password,
      current.cookie.split("=")[1],
      fresh.secret,
      ...fresh.recovery,
    ],
  );
  report("Owner", start, contained, restored, count);
}
export async function agentIncident({
  root,
  gateway,
  container,
  sql,
  path,
  owner,
  request,
  enqueue,
  poll,
  transport,
  otherSource,
  issuedOther,
  secrets,
}) {
  const id = issuedOther.agent_id,
    route = path + "/agents/" + id;
  const job = await enqueue(otherSource);
  const lease = (await poll("wrong")).task;
  assert.equal(lease.id, job.id);
  const done = (task) => ({
    protocol_version: 2,
    id: task.id,
    lease_token: task.lease_token,
    output: { kind: "discovery", tables: [] },
  });
  const version = (await request(path + "/agents", owner)).find(
    (a) => a.id === id,
  ).version;
  const start = performance.now();
  const replacement = issueIdentity(root, "replacement");
  const rotated = await request(route + "/rotate", owner, 200, "POST", {
    expected_version: version,
    certificate_sha256: replacement.fingerprint,
  });
  await poll("wrong", 401);
  await transport("complete", done(lease), "wrong", 401);
  assert.equal(
    sql("SELECT status FROM metadata.agent_jobs WHERE id='" + job.id + "'"),
    "cancelled",
  );
  const contained = performance.now();
  await transport(
    "enroll",
    { protocol_version: 2, token: rotated.token },
    "replacement",
  );
  assert.equal((await poll("replacement")).task, null);
  const fresh = await enqueue(otherSource);
  const task = (await poll("replacement")).task;
  assert.equal(task.id, fresh.id);
  await transport("complete", done(task), "replacement");
  assert.equal(
    (await request(path + "/source-jobs/" + fresh.id, owner)).status,
    "complete",
  );
  const restored = performance.now();
  await request(route, owner, 200, "DELETE");
  await poll("replacement", 401);
  const count = audit(
    sql,
    [gateway, container],
    ["agent.registered", "agent.rotated", "agent.revoked"],
    [
      ...secrets,
      rotated.token,
      lease.lease_token,
      task.lease_token,
      "local-reader-only",
    ],
  );
  report("Agent", start, contained, restored, count);
}
