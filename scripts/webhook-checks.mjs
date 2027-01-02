import assert from "node:assert/strict";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

export async function webhooks({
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
}) {
  const name = "receiver-" + randomUUID(),
    dir = resolve(".local", name);
  mkdirSync(dir, { mode: 0o700 });
  const docker = (...args) =>
    execFileSync("docker", args, { encoding: "utf8" }).trim();
  const action = {
    destination: "inventory",
    secret_ref: "signing-key",
    max_attempts: 2,
  };
  const definition = {
    ...rule,
    trigger: "manual",
    name: "Notify",
    webhook: action,
  };
  const dispatch = () =>
    promisify(execFile)("docker", [
      "run",
      "--rm",
      "--network",
      "arcavin-dev_default",
      "-v",
      dir + "/routes.json:/routes:ro",
      "-e",
      "ARCAVIN_WEBHOOK_ROUTES_FILE=/routes",
      "-e",
      "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" + db,
      "--entrypoint",
      "/usr/local/bin/arcavin-worker",
      process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
      "--webhook-once",
    ]);
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=receiver.test",
        "-addext",
        "subjectAltName=DNS:receiver.test",
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-keyout",
        dir + "/key",
        "-out",
        dir + "/cert",
      ],
      { stdio: "ignore" },
    );
    docker(
      "run",
      "--rm",
      "-d",
      "--name",
      name,
      "--network",
      "arcavin-dev_default",
      "-v",
      dir + ":/fixture:ro",
      "node:24.22.1-bookworm-slim",
      "node",
      "-e",
      `
 const fs=require('node:fs');let n=0;
 require('node:https').createServer({key:fs.readFileSync('/fixture/key'),cert:fs.readFileSync('/fixture/cert')},(req,res)=>{
 let body="";req.on("data",d=>body+=d).on("end",()=>{
 console.log(JSON.stringify({headers:req.headers,body}));
 res.writeHead([503,204,307,429,500][n++]||400,{location:'/elsewhere'});res.end('private diagnostic');
 });
 }).listen(9443);`,
    );
    const config = {
      ...action,
      workspace_id: (await request("/me", owner)).workspace_id,
      url: "https://receiver.test:9443/hook",
      key_hex: randomBytes(32).toString("hex"),
      ipv4: docker(
        "inspect",
        "-f",
        "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
        name,
      ),
      allow_private: true,
      ca_pem: readFileSync(dir + "/cert", "utf8"),
    };
    delete config.max_attempts;
    const configure = (overrides = {}) =>
      writeFileSync(
        dir + "/routes.json",
        JSON.stringify([{ ...config, ...overrides }]),
        { mode: 0o644 },
      );
    configure();
    for (const change of [
      { max_attempts: 6 },
      { destination: "https://receiver.test" },
      { secret_ref: "../key" },
      { key: "rejected" },
    ])
      await save(
        { ...definition, webhook: { ...action, ...change } },
        null,
        400,
      );
    const saved = await save(definition);
    const run = async () => {
      const queued = await start(saved);
      await tick();
      return queued.id;
    };
    const get = async (id) =>
      (await history(saved.id)).find((r) => r.id === id);
    const due = (id) =>
      sql(`UPDATE metadata.automation_runs SET due_at=now() WHERE id='${id}'`);
    const id = await run();
    assert.equal((await get(id)).delivery, "pending");
    await Promise.all([dispatch(), dispatch()]);
    const first = await get(id);
    assert.equal(first.http_status, 503, JSON.stringify(first));
    assert.equal(first.delivery, "retry");
    assert.equal(first.attempts, 1);
    due(id);
    await dispatch();
    assert.equal((await get(id)).delivery, "delivered");
    const redirect = await run();
    await dispatch();
    assert.equal((await get(redirect)).http_status, 307);
    assert.equal((await get(redirect)).delivery, "failed");
    const exhausted = await run();
    await dispatch();
    due(exhausted);
    await dispatch();
    assert.equal((await get(exhausted)).delivery, "failed");
    for (const overrides of [
      { secret_ref: "other" },
      { workspace_id: randomUUID() },
      { allow_private: false },
      { url: "http://receiver.test" },
      { ipv4: "169.254.169.254" },
    ]) {
      configure(overrides);
      const bad = await run();
      await dispatch();
      assert.equal((await get(bad)).delivery_reason, "destination_unavailable");
    }
    configure();
    const old = await run();
    sql(
      `UPDATE metadata.automation_runs SET created_at=now()-interval '25 hours' WHERE id='${old}'`,
    );
    await dispatch();
    assert.equal((await get(old)).delivery_reason, "delivery_expired");
    const token = await issue((await request("/me", owner)).principal_id, [
      "workspace_read",
      "workspace_manage",
      "table_read",
      "table_write",
      "table_schema",
    ]);
    const bound = await save(
      { ...definition, name: "Token notification" },
      null,
      200,
      token.token,
    );
    await start(bound);
    await tick();
    await request(
      route.slice(0, -"/automations".length) + "/tokens/" + token.id,
      owner,
      204,
      "DELETE",
    );
    await dispatch();
    assert.equal(
      (await history(bound.id))[0].delivery_reason,
      "authorization_changed",
    );
    const unknown = await run();
    sql(
      `UPDATE metadata.automation_runs SET delivery='sending',attempts=2,due_at=now() WHERE id='${unknown}'`,
    );
    await dispatch();
    assert.equal((await get(unknown)).delivery_reason, "outcome_unknown");
    const cancelled = await run();
    await save({ ...definition, enabled: false }, saved);
    await dispatch();
    assert.equal((await get(cancelled)).delivery, "cancelled");
    const events = docker("logs", name)
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(events.length, 5);
    assert.equal(events[0].body, events[1].body);
    for (const { headers, body } of events) {
      const stamp = headers["x-arcavin-timestamp"];
      assert.equal(
        headers["x-arcavin-signature"],
        "v1=" +
          createHmac("sha256", Buffer.from(config.key_hex, "hex"))
            .update(stamp + "." + body)
            .digest("hex"),
      );
      assert.equal(headers["idempotency-key"], JSON.parse(body).run_id);
      assert.equal(JSON.parse(body).matches, 1);
      assert(!body.includes("values") && !body.includes(config.key_hex));
    }
    const response = JSON.stringify([
      await history(saved.id),
      await request(route, owner),
    ]);
    assert(
      !response.includes(config.key_hex) &&
        !response.includes("private diagnostic"),
    );
    console.log(
      "Signed HTTPS, retry fencing, redirects, limits, pinning, cancellation and redaction passed.",
    );
  } finally {
    try {
      docker("rm", "-f", name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
