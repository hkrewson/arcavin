import { fixtureFetch } from "./fixture-io.mjs";
import { createSecureContext } from "node:tls";
import assert from "node:assert/strict";
import https from "node:https";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createPki, issueIdentity, writeAgentConfig } from "./agent-pki.mjs";
export async function agentChecks({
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
}) {
  sql(readFileSync("ops/postgres/dev-gateway.sql", "utf8"));
  sql(readFileSync("ops/postgres/gateway.sql", "utf8"));
  sql("SET ROLE arcavin_migrator; CREATE TABLE workspace.unrelated_fixture (id uuid, note text)");
  for (const denied of [
    "SELECT note FROM workspace.unrelated_fixture",
    "UPDATE workspace.unrelated_fixture SET note='changed'",
    "SELECT * FROM metadata.accounts",
    "SELECT token_hash FROM metadata.access_tokens",
    "UPDATE metadata.memberships SET role='owner' WHERE false",
    "UPDATE metadata.principals SET disabled=false WHERE false",
    "INSERT INTO metadata.agent_jobs DEFAULT VALUES",
    "SELECT * FROM metadata.command_receipts",
  ]) {
    assert.throws(() => sql("SET ROLE arcavin_gateway; " + denied), /permission denied/);
  }
  const tag = randomUUID().slice(0, 8),
    root = resolve(`.local/agent-test-${tag}`),
    gateway = `arcavin-gateway-${tag}`,
    agent = `arcavin-agent-${tag}`,
    sourceDb = `agent_source_${tag}`;
  const scheduleRecovery = process.argv.includes("--schedule-recovery");
  const concurrency = process.argv.includes("--schedule-concurrency");
  const fixtures = process.argv.includes("--connectors")
    ? (await import("./connector-checks.mjs")).fixtures(tag, root, docker)
    : null;
  const sourceSql = (q) =>
    docker(
      "compose",
      "exec",
      "-T",
      "source",
      "psql",
      "-U",
      "source_bootstrap",
      "-d",
      sourceDb,
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      q,
    );
  const adminSource = (q) =>
    docker(
      "compose",
      "exec",
      "-T",
      "source",
      "psql",
      "-U",
      "source_bootstrap",
      "-d",
      "source_fixture",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      q,
    );
  const stop = (name) => {
    try {
      docker("rm", "-f", name);
    } catch {}
  };
  const path = `/workspaces/${ws}`;
  let port,
    transportChecks = 0;
  const ca = () => readFileSync(root + "/authority/ca.crt");
  async function transport(
    route,
    body,
    name = "agent",
    status = 200,
    options = {},
  ) {
    const reply = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: "127.0.0.1",
          port,
          path: "/agent/v1/" + route,
          method: "POST",
          agent: false,
          servername: options.servername,
          secureContext: createSecureContext({
            ca: options.ca ?? ca(),
            ...(name ? {
              cert: options.cert ?? readFileSync(`${root}/${name}/${name}.crt`),
              key: options.key ?? readFileSync(`${root}/${name}/${name}.key`),
            } : {}),
          }),
          headers: { "content-type": "application/json", ...options.headers },
        },
        (r) => {
          if (options.discardResponse) {
            // Stop before consuming the acknowledgement body.
            r.destroy();
            resolve({ status: r.statusCode });
            return;
          }
          let bytes = "";
          r.on("data", (d) => (bytes += d));
          r.on("end", () =>
            resolve({
              status: r.statusCode,
              data: JSON.parse(bytes || "null"),
            }),
          );
        },
      );
      req.setTimeout(5000, () => req.destroy(Error("TLS request timeout")));
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
    assert.equal(reply.status, status, `${route} transport status`);
    transportChecks++;
    return reply.data;
  }
  const poll = (name = "agent", status = 200) =>
    transport("poll", { protocol_version: 2 }, name, status);
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw Error("Agent condition timed out");
  };
  const create = async (name, certificate_sha256) => {
    const issued = await request(path + "/agents", owner, 200, "POST", {
      name,
      certificate_sha256,
    });
    secrets.push(issued.token);
    return issued;
  };
  const source = async (agent_id, local_name, name = local_name) =>
    request(path + "/sources", owner, 200, "POST", {
      agent_id,
      local_name,
      name,
    });
  const discover = { operation: "discover" };
  const read = (
    limit = 1,
    after = null,
    table = { schema: "public", table: "inventory" },
  ) => ({ operation: "read", table, limit, after });
  const enqueue = (id, operation = discover, request_id = randomUUID()) =>
    request(path + `/sources/${id}/requests`, owner, 200, "POST", {
      request_id,
      operation,
    });
  const result = async (job) => {
    let value;
    await wait(async () => {
      value = await request(path + `/source-jobs/${job.id}`, owner);
      return value.status === "complete";
    });
    return value.output;
  };
  const runAgent = (
    settings = fixtures?.settings ??
      (process.argv.includes("--studio")
        ? [
            "ARCAVIN_AUTO_REGISTER_SOURCES=true",
            "ARCAVIN_SOURCE_REPORTS_TYPE=postgresql",
            "ARCAVIN_SOURCE_REPORTS_NAME=Weekly reports",
            "ARCAVIN_SOURCE_REPORTS_HOST=source",
            "ARCAVIN_SOURCE_REPORTS_DATABASE=" + sourceDb,
            "ARCAVIN_SOURCE_REPORTS_USERNAME=arcavin_source_reader",
            "ARCAVIN_SOURCE_REPORTS_PASSWORD=local-reader-only",
            "ARCAVIN_SOURCE_REPORTS_TABLES=public.inventory",
          ]
        : []),
    role = "agent",
    prepare = false,
    image = process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
  ) =>
    docker(
      prepare ? "create" : "run",
      "--rm",
      ...(prepare ? [] : ["-d"]),
      "--name",
      role === "agent" ? agent : agent + "-peer",
      "--network",
      (process.env.COMPOSE_PROJECT_NAME ?? "arcavin-dev") + "_default",
      "--user",
      `${process.getuid()}:${process.getgid()}`,
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
      "-v",
      `${root}/${role}:/agent:ro`,
      ...(fixtures ? ["-v", `${root}/outbound:/outbound:rw`] : []),
      "-e",
      "ARCAVIN_AGENT_CONFIG=/agent/config.json",
      ...settings.flatMap((setting) => ["-e", setting]),
      "--entrypoint",
      "/usr/local/bin/arcavin-agent",
      image,
    );
  try {
    const identity = createPki(root, gateway),
      wrong = issueIdentity(root, "wrong");
    createPki(root + "/untrusted");
    adminSource(`CREATE DATABASE ${sourceDb}`);
    sourceSql(
      `CREATE TABLE inventory(id uuid PRIMARY KEY,amount numeric,label text); INSERT INTO inventory VALUES('00000000-0000-4000-8000-000000000001',9007199254740993.123456789012345678,'first'),('00000000-0000-4000-8000-000000000002',NULL,'second'),('00000000-0000-4000-8000-000000000003',0,'third'); CREATE TABLE no_key(value text); CREATE TABLE "odd\"\";--"(id uuid PRIMARY KEY); GRANT CONNECT ON DATABASE ${sourceDb} TO arcavin_source_reader; GRANT USAGE ON SCHEMA public TO arcavin_source_reader; GRANT SELECT ON inventory,no_key,"odd\"\";--" TO arcavin_source_reader; REVOKE CREATE ON SCHEMA public FROM PUBLIC;`,
    );
    docker(
      "run",
      "--rm",
      "-d",
      "--name",
      gateway,
      "--network",
      (process.env.COMPOSE_PROJECT_NAME ?? "arcavin-dev") + "_default",
      "--user",
      `${process.getuid()}:${process.getgid()}`,
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
      "-p",
      "127.0.0.1::8443",
      "-v",
      `${root}/server:/tls:ro`,
      "-e",
      `DATABASE_URL=postgres://arcavin_gateway:local-gateway-only@database:5432/${db}`,
      "-e",
      "ARCAVIN_AGENT_BIND=0.0.0.0:8443",
      "-e",
      "ARCAVIN_TLS_CERT_FILE=/tls/server.crt",
      "-e",
      "ARCAVIN_TLS_KEY_FILE=/tls/server.key",
      "-e",
      "ARCAVIN_CLIENT_CA_FILE=/tls/ca.crt",
      "--entrypoint",
      "/usr/local/bin/arcavin-agent-gateway",
      process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
    );
    port = JSON.parse(docker("inspect", gateway))[0].NetworkSettings.Ports[
      "8443/tcp"
    ][0].HostPort;
    await wait(async () => {
      try {
        await poll("agent", 401);
        return true;
      } catch {
        return false;
      }
    });
    await assert.rejects(() => poll(null));
    await assert.rejects(() => poll("server"));
    await assert.rejects(() =>
      transport("poll", { protocol_version: 1 }, "agent", 200, {
        servername: "wrong.invalid",
      }),
    );
    await assert.rejects(() =>
      transport("poll", { protocol_version: 2 }, null, 200, {
        headers: { "x-agent-certificate": identity.fingerprint },
      }),
    );
    await assert.rejects(() =>
      transport("poll", { protocol_version: 2 }, "agent", 200, {
        ca: readFileSync(root + "/untrusted/authority/ca.crt"),
      }),
    );
    await assert.rejects(() =>
      transport("poll", { protocol_version: 2 }, "agent", 200, {
        cert: readFileSync(root + "/untrusted/agent/agent.crt"),
        key: readFileSync(root + "/untrusted/agent/agent.key"),
      }),
    );
    assert.equal(
      (
        await fixtureFetch(base + "/agent/v1/poll", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${owner}`,
            "x-agent-certificate": identity.fingerprint,
            "content-type": "application/json",
          },
          body: JSON.stringify({ protocol_version: 2 }),
        })
      ).status,
      404,
    );
    await request(path + "/agents", view.token, 403);
    await request(path + "/destinations",view.token,403);
    await request(path + "/destinations/"+randomUUID(),edit.token,403,"PATCH",{expected_version:1,allow_insert:true,allow_update:false});
    await request(`/workspaces/${randomUUID()}/agents`, owner, 403);
    await request(path + "/agents", edit.token, 403, "POST", {
      name: "Denied",
      certificate_sha256: identity.fingerprint,
    });
    const issued = await create("Fixture remote", identity.fingerprint);
    const issuedOther = await create("Other remote", wrong.fingerprint);
    await transport(
      "enroll",
      { protocol_version: 2, token: issued.token },
      "wrong",
      401,
    );
    await transport(
      "enroll",
      { protocol_version: 99, token: issued.token },
      "agent",
      401,
    );
    await transport(
      "enroll",
      { protocol_version: 2, token: issued.token },
      "agent",
    );
    await transport(
      "enroll",
      { protocol_version: 2, token: issued.token },
      "agent",
      401,
    );
    await transport(
      "enroll",
      { protocol_version: 2, token: issuedOther.token },
      "wrong",
    );
    const sourceId = await source(
      issued.agent_id,
      "fixture-postgres",
      "Fixture PostgreSQL",
    );
    const otherSource = await source(
      issuedOther.agent_id,
      "fixture-postgres",
      "Other PostgreSQL",
    );
    await request(
      path + `/sources/${sourceId}/requests`,
      view.token,
      403,
      "POST",
      { request_id: randomUUID(), operation: discover },
    );
    await request(path + `/sources/${sourceId}/requests`, owner, 400, "POST", {
      request_id: randomUUID(),
      operation: read(101),
    });
    await request(path + `/sources/${sourceId}/requests`, owner, 400, "POST", {
      request_id: randomUUID(),
      operation: { operation: "sql", sql: "DROP TABLE inventory" },
    });
    const requestId = randomUUID(),
      job = await enqueue(sourceId, discover, requestId);
    assert.equal((await enqueue(sourceId, discover, requestId)).id, job.id);
    await request(path + `/sources/${sourceId}/requests`, owner, 409, "POST", {
      request_id: requestId,
      operation: read(),
    });
    assert.equal((await poll("wrong")).task, null);
    const claimed = (await poll()).task;
    assert.equal(claimed.id, job.id);
    const completion = {
      protocol_version: 2,
      id: claimed.id,
      lease_token: claimed.lease_token,
      output: { kind: "discovery", tables: [] },
    };
    await transport("complete", completion, "wrong", 404);
    await transport(
      "complete",
      { ...completion, lease_token: randomUUID() },
      "agent",
      409,
    );
    sql(
      `UPDATE metadata.agent_jobs SET lease_until=now()-interval '1 second' WHERE id='${job.id}'`,
    );
    const reclaimed = (await poll()).task;
    assert.notEqual(reclaimed.lease_token, claimed.lease_token);
    await transport("complete", completion, "agent", 409);
    const completed = { ...completion, lease_token: reclaimed.lease_token };
    await transport(
      "complete",
      {
        ...completed,
        output: {
          kind: "records",
          table: { schema: "public", table: "inventory" },
          primary_key: "id",
          rows: [],
          next_cursor: null,
        },
      },
      "agent",
      400,
    );
    await transport("complete", completed);
    await transport("complete", completed);
    await transport(
      "complete",
      { ...completed, output: { kind: "error", code: "source_denied" } },
      "agent",
      409,
    );
    assert.equal(
      (await request(path + `/source-jobs/${job.id}`, owner)).status,
      "complete",
    );
    sql(
      `UPDATE metadata.agent_jobs SET expires_at=now()-interval '1 second' WHERE id='${job.id}'`,
    );
    assert.equal(
      (await request(path + `/source-jobs/${job.id}`, owner)).output,
      null,
    );
    assert.equal((await enqueue(sourceId, discover, requestId)).output, null);
    const cancelled = await enqueue(sourceId);
    const cancelledLease = (await poll()).task;
    await request(path + `/sources/${sourceId}`, owner, 200, "PATCH", {
      expected_version: 1,
      enabled: false,
    });
    await transport(
      "complete",
      {
        ...completed,
        id: cancelled.id,
        lease_token: cancelledLease.lease_token,
      },
      "agent",
      404,
    );
    await request(path + `/sources/${sourceId}/requests`, owner, 404, "POST", {
      request_id: randomUUID(),
      operation: discover,
    });
    await request(path + `/sources/${sourceId}`, owner, 200, "PATCH", {
      expected_version: 2,
      enabled: true,
    });
    await request(path + "/sources", owner, 400, "POST", {
      agent_id: issued.agent_id,
      local_name: "postgresql://example.invalid",
      name: "Invalid alias",
    });
    await request(path + "/sources/" + otherSource, owner, 200, "PATCH", {
      expected_version: 1,
      enabled: true,
      name: "Secondary PostgreSQL",
    });
    await request(path + "/sources/" + otherSource, owner, 409, "PATCH", {
      expected_version: 1,
      enabled: false,
    });
    const renamedSource = (await request(path + "/sources", owner)).find(
      (s) => s.id === otherSource,
    );
    assert.equal(renamedSource.name, "Secondary PostgreSQL");
    assert.equal(renamedSource.local_name, "fixture-postgres");
    if (process.argv.includes("--incident"))
      return await (await import("./incident-checks.mjs")).agentIncident({
        root, gateway, container, sql, path, owner, request, enqueue, poll, transport,
        otherSource, issuedOther, secrets,
      });
    const rotate = issueIdentity(root, "rotated");
    const version = (await request(path + "/agents", owner)).find(
      (a) => a.id === issuedOther.agent_id,
    ).version;
    const rotated = await request(
      path + `/agents/${issuedOther.agent_id}/rotate`,
      owner,
      200,
      "POST",
      { expected_version: version, certificate_sha256: rotate.fingerprint },
    );
    secrets.push(rotated.token);
    await request(
      path + "/agents/" + issuedOther.agent_id + "?expected_version=" + version,
      owner,
      409,
      "DELETE",
    );
    await request(path + "/sources/" + otherSource, owner, 409, "PATCH", {
      expected_version: 2,
      enabled: true,
    });
    const pendingAgent = (await request(path + "/agents", owner)).find(
      (a) => a.id === issuedOther.agent_id,
    );
    assert.ok(Date.parse(pendingAgent.enrollment_expires_at) > 0);
    assert(!("token" in pendingAgent) && !("enrollment_hash" in pendingAgent));
    await poll("wrong", 401);
    await transport(
      "enroll",
      { protocol_version: 2, token: rotated.token },
      "rotated",
    );
    await request(
      path + `/agents/${issuedOther.agent_id}`,
      owner,
      200,
      "DELETE",
    );
    await poll("rotated", 401);
    await request(
      path + `/sources/${otherSource}/requests`,
      owner,
      404,
      "POST",
      { request_id: randomUUID(), operation: discover },
    );
    const expires = issueIdentity(root, "expires");
    const expiring = await create("Expired bootstrap", expires.fingerprint);
    sql(
      `UPDATE metadata.agents SET enrollment_expires_at=now()-interval '1 second' WHERE id='${expiring.agent_id}'`,
    );
    await transport(
      "enroll",
      { protocol_version: 2, token: expiring.token },
      "expires",
      401,
    );
    writeAgentConfig(
      root + "/agent",
      `https://${gateway}:8443/`,
      issued.token,
      [
        {
          name: "missing-database",
          database_url_file: "/agent/missing.url",
          allow_plaintext: true,
          tables: [{ schema: "public", table: "inventory" }],
        },
        {
          name: "insecure-rejected",
          database_url_file: "/agent/source.url",
          tables: [{ schema: "public", table: "inventory" }],
        },
        {
          name: "writer",
          database_url_file: "/agent/writer.url",
          allow_plaintext: true,
          tables: [{ schema: "public", table: "inventory" }],
        },
      ],
    );
    writeFileSync(
      root + "/agent/source.url",
      `postgres://arcavin_source_reader:local-reader-only@source:5432/${sourceDb}\n`,
      { mode: 0o600 },
    );
    if (fixtures) {
      writeFileSync(
        root + "/agent/missing.url",
        `postgres://arcavin_source_reader:local-reader-only@source:5432/missing_${tag}\n`,
        { mode: 0o600 },
      );
    }
    writeFileSync(
      root + "/agent/writer.url",
      `postgres://source_bootstrap:local-source-only@source:5432/${sourceDb}\n`,
      { mode: 0o600 },
    );
    const config = JSON.parse(readFileSync(root + "/agent/config.json"));
    if (fixtures) config.sources.push(...(await fixtures.setup()));
    const pairRefresh = process.argv.includes("--pair-full") || process.argv.includes("--pair-incremental");
    const mixedReports = pairRefresh || process.argv.includes("--pair-reports") || process.argv.includes("--mixed-reports");
    if (mixedReports) {
      for (const [source, schema] of [
        [config.sources[0], "public"],
        [config.sources.find((s) => s.name === "mysql"), "sample"],
        [config.sources.find((s) => s.name === "sqlite"), "main"],
      ]) {
        const tables = process.argv.includes("--pair-baseline")
          ? (await import("./pair-baseline.mjs"))
              .cases(schema === "main" ? "sqlite" : source.connector)
              .flatMap(({ prefix }) => [prefix + "series", prefix + "volumes"])
          : ["series", "volumes", "retry_series", "retry_volumes"];
        for (const table of tables)
          source.tables.push({ schema, table });
      }
    }
    const mirrorPairs = process.argv.includes("--mirror-pairs");
    if (mirrorPairs) config.sources[0].tables.push({ schema: "public", table: "notes" });
    const relatedFreshness = process.argv.includes("--related-freshness");
    if (relatedFreshness || mirrorPairs) {
      for (const table of ["series","volumes"]) config.sources[0].tables.push({schema:"public",table});
    }
    const integerSnapshots = process.argv.includes("--integer-snapshots");
    if (integerSnapshots) {
      for (const connector of ["mysql", "sqlite"]) {
        const schema = connector === "mysql" ? "sample" : "main";
        config.sources.find((s) => s.name === connector).tables.push(
          { schema, table: "large_items" }, { schema, table: "wide_items" },
        );
      }
    }
    const postgresSnapshot = process.argv.includes("--postgres-snapshot");
    if (postgresSnapshot) {
      for (const table of ["large_items", "wide_items"]) {
        config.sources[0].tables.push({ schema: "public", table });
      }
    }
    const capacity = process.argv.includes("--capacity");
    if (capacity) {
      config.sources.find((s) => s.name === "sqlite").tables.push({
        schema: "main",
        table: "capacity_sample",
      });
    }
    config.sources[0].tables.push(
      { schema: "public", table: "no_key" },
      { schema: "public", table: 'odd";--' },
    );
    writeFileSync(root + "/agent/config.json", JSON.stringify(config), {
      mode: 0o600,
    });
    if (process.argv.includes("--schedule-acceptance")) {
      const { scheduleAcceptance } = await import("./schedule-acceptance.mjs");
      return await scheduleAcceptance({
        request, sql, docker, db, owner, path, sourceSql, sourceId,
        agentId: issued.agent_id, launch: (image) => runAgent([], "agent", false, image),
        stopAgent: () => stop(agent),
      });
    }
    if (process.argv.includes("--accept-transfer")) {
      const { acceptanceChecks } = await import("./sync-acceptance.mjs");
      return await acceptanceChecks({
        request, sql, docker, db, owner, path, sourceSql, sourceId,
        agentId: issued.agent_id,
        launch: (image) => runAgent([], "agent", false, image),
        stopAgent: () => stop(agent),
      });
    }
    if (concurrency || process.argv.includes("--resources")) {
      const peer = issueIdentity(root, "peer");
      const second = await create("Second reader", peer.fingerprint);
      await transport("enroll", { protocol_version: 2, token: second.token }, "peer");
      const peerSource = await source(second.agent_id, "fixture-postgres", "Second reader");
      writeAgentConfig(root + "/peer", `https://${gateway}:8443/`, second.token);
      for (const file of ["source.url", "config.json"]) {
        writeFileSync(root + "/peer/" + file, readFileSync(root + "/agent/" + file));
      }
      if (process.argv.includes("--pair-resources")) {
        const { pairChecks } = await import("./mirror-pairs.mjs");
        return await pairChecks({
          request, sql, docker, db, owner, path, sourceId, sourceSql, view,
          runAgent, enqueue, result, sourceDb, peerSource,
        });
      }
      if (concurrency) {
        const { scheduleConcurrency } = await import("./schedule-concurrency.mjs");
        return await scheduleConcurrency({
          request, sql, docker, db, owner, path, transport, sourceSql, sourceId,
          peerSource, launch: (role) => runAgent([], role), stopAgent: () => stop(agent),
        });
      }
      if (process.argv.includes("--sustained")) {
        const { sustainedChecks } = await import("./schedule-sustained.mjs");
        return await sustainedChecks({
          request, sql, docker, db, owner, path, sourceSql, sourceDb,
          sourceId, peerSource, launch: (role) => runAgent([], role),
        });
      }
      const { resourceChecks } = await import("./sync-resources.mjs");
      return await resourceChecks({
        request, sql, docker, db, owner, path, transport, sourceSql, sourceDb,
        sources: [sourceId, peerSource], agents: [agent, agent + "-peer"],
        prepare: (role) => runAgent([], role, true), stop,
      });
    }
    if (mixedReports) {
      const check = pairRefresh
        ? (await import("./pair-full.mjs")).pairFullChecks
        : (await import("./mixed-reports.mjs")).mixedReportChecks;
      return await check({
        request, sql, docker, db, owner, path, root, fixtures, sourceId, sourceSql,
        base, view, viewer, enqueue, result, agentId: issued.agent_id, runAgent: () => runAgent([]), stopAgent: () => stop(agent),
      });
    }
    if (mirrorPairs) {
      const { pairChecks } = await import("./mirror-pairs.mjs");
      return await pairChecks({
        request, sql, docker, db, owner, path, sourceId, sourceSql, view,
        runAgent, enqueue, result, otherSourceId: otherSource, viewer, agent, poll, transport, base,
      });
    }
    if (relatedFreshness) {
      const { freshnessChecks } = await import("./related-freshness.mjs");
      return await freshnessChecks({
        request, sql, docker, db, owner, path, view, viewer, base, sourceId, sourceSql,
        runAgent, enqueue, result,
      });
    }
    if (process.argv.includes("--sync-progress")) {
      const { progressChecks } = await import("./sync-progress.mjs");
      return await progressChecks({
        request, sql, docker, db, owner, path, view, viewer, base, sourceId, sourceSql, transport,
        runAgent, stopAgent: () => stop(agent), agentId: issued.agent_id,
      });
    }
    if (scheduleRecovery) {
      const { recoverySchedule } = await import("./schedule-recovery.mjs");
      return await recoverySchedule({
        request, sql, docker, db, owner, path, sourceId, sourceSql, sourceDb,
        transport, agentId: issued.agent_id, runAgent, stopAgent: () => stop(agent),
        rotate: async () => {
          const replacement = issueIdentity(root, "replacement");
          const current = (await request(path + "/agents", owner)).find(
            (a) => a.id === issued.agent_id,
          );
          const next = await request(path + "/agents/" + issued.agent_id + "/rotate", owner, 200,
            "POST", {expected_version: current.version, certificate_sha256: replacement.fingerprint});
          secrets.push(next.token);
          writeAgentConfig(replacement.dir, `https://${gateway}:8443/`, next.token);
          for (const file of ["source.url", "config.json"]) {
            writeFileSync(replacement.dir + "/" + file, readFileSync(root + "/agent/" + file));
          }
          await transport("enroll", {protocol_version: 2, token: next.token}, "replacement");
        },
      });
    }
    if (process.argv.includes("--schedule-options")) {
      const { scheduleOptions } = await import("./schedule-options.mjs");
      return await scheduleOptions({
        request, sql, docker, db, owner, path, sourceId, sourceSql, view,
        agentId: issued.agent_id, runAgent, poll, stopAgent: () => stop(agent),
      });
    }
    const fullSchedule = process.argv.includes("--schedule-full");
    if (fullSchedule || process.argv.includes("--schedule-baseline")) {
      const check = fullSchedule
        ? (await import("./schedule-full.mjs")).scheduleFull
        : (await import("./schedule-baseline.mjs")).scheduleBaseline;
      return await check({
        request, sql, docker, db, owner, path, root, fixtures, sourceId, sourceSql,
        agent, agentId: issued.agent_id, runAgent: () => runAgent([]), stopAgent: () => stop(agent),
      });
    }
    if (
      process.argv.includes("--incremental-transfer") ||
      process.argv.includes("--schedule-incremental")
    ) {
      const { incrementalChecks } = await import("./incremental-transfer.mjs");
      return await incrementalChecks({
        request, sql, docker, db, owner, path, root, fixtures, transport,
        sourceId, sourceSql, runAgent: () => runAgent([]), stopAgent: () => stop(agent),
        agentId: issued.agent_id,
      });
    }
    if (integerSnapshots) {
      const { integerSnapshotChecks } = await import("./integer-snapshots.mjs");
      return await integerSnapshotChecks({
        request, sql, docker, db, owner, path, root, fixtures, transport,
        runAgent: () => runAgent([]), stopAgent: () => stop(agent), agentId: issued.agent_id,
      });
    }
    if (postgresSnapshot) {
      const { postgresSnapshotChecks } = await import("./postgres-snapshot.mjs");
      return await postgresSnapshotChecks({
        request, sql, docker, db, owner, path, sourceId, sourceSql, sourceDb,
        runAgent, stopAgent: () => stop(agent), transport, agentId: issued.agent_id,
      });
    }
    runAgent();
    if (capacity) {
      const { capacityChecks } = await import("./sync-capacity.mjs");
      return await capacityChecks({
        request,
        owner,
        path,
        sql,
        docker,
        db,
        root,
        fixtures,
        agent,
        agentId: issued.agent_id,
        restart: () => {
          stop(agent);
          runAgent();
        },
      });
    }
    const schema = await result(await enqueue(sourceId));
    assert.equal(schema.kind, "discovery");
    if (process.argv.includes("--studio")) {
      const auto = (await request(path + "/sources", owner)).find(
        (s) => s.local_name === "reports",
      );
      assert.equal(auto.registration, "advertised");
      // The isolated PostgreSQL fixture has no TLS. Environment connections must refuse it.
      assert.equal(
        (await result(await enqueue(auto.id))).code,
        "source_unavailable",
      );
    }
    assert(schema.tables.find((t) => t.table.table === "inventory").readable);
    assert.equal(
      schema.tables.find((t) => t.table.table === "no_key").readable,
      false,
    );
    const first = await result(await enqueue(sourceId, read()));
    assert.equal(first.kind, "records");
    assert.equal(first.rows[0].amount, "9007199254740993.123456789012345678");
    assert(first.next_cursor);
    const second = await result(
      await enqueue(sourceId, read(1, first.next_cursor)),
    );
    assert.equal(second.rows[0].amount, null);
    const last = await result(
      await enqueue(sourceId, read(100, second.next_cursor)),
    );
    assert.equal(last.rows[0].amount, "0");
    assert.equal(last.next_cursor, null);
    assert.equal(
      (
        await result(
          await enqueue(
            sourceId,
            read(10, null, { schema: "metadata", table: "access_tokens" }),
          ),
        )
      ).code,
      "source_denied",
    );
    assert.equal(
      (
        await result(
          await enqueue(
            sourceId,
            read(10, null, { schema: "public", table: "no_key" }),
          ),
        )
      ).code,
      "unsupported_schema",
    );
    assert.equal(
      (
        await result(
          await enqueue(
            sourceId,
            read(10, null, { schema: "public", table: 'odd";--' }),
          ),
        )
      ).kind,
      "records",
    );
    for (const [name, code] of [
      ["unknown-local-source", "source_denied"],
      ["missing-database", "source_unavailable"],
      ["insecure-rejected", "source_unavailable"],
      ["writer", "source_denied"],
    ]) {
      const id = await source(issued.agent_id, name);
      assert.equal((await result(await enqueue(id))).code, code);
    }
    sourceSql(
      "UPDATE inventory SET label=repeat('x',5000) WHERE id='00000000-0000-4000-8000-000000000001'",
    );
    assert.equal(
      (await result(await enqueue(sourceId, read()))).code,
      "result_too_large",
    );
    sourceSql(
      "UPDATE inventory SET label='first' WHERE id='00000000-0000-4000-8000-000000000001'",
    );
    stop(agent);
    const disconnected = await enqueue(sourceId, read());
    assert.equal(
      (await request(path + `/source-jobs/${disconnected.id}`, owner)).status,
      "pending",
    );
    runAgent();
    assert.equal((await result(disconnected)).kind, "records");
    docker("restart", gateway);
    port = JSON.parse(docker("inspect", gateway))[0].NetworkSettings.Ports[
      "8443/tcp"
    ][0].HostPort;
    assert.equal(
      (await result(await enqueue(sourceId, read()))).kind,
      "records",
    );
    if (fixtures)
      await fixtures.check({
        freeze: (paused) => docker(paused ? "pause" : "unpause", agent),
        sql, view,
        request,
        owner,
        path,
        agent_id: issued.agent_id,
        db,
        enqueue,
        result,
        read,
      });
    if (
      process.argv.includes("--sync") ||
      process.argv.includes("--relationships")
    )
      await (
        await import("./sync-checks.mjs")
      ).syncChecks({
        async checkTransfer(url, tick) {
          const offer = (version, status = 200) =>
            transport("poll", { protocol_version: 2 }, "agent", status, {
              headers: {
                "content-type": "application/json",
                "arcavin-snapshot-transfer": version,
              },
            });
          const start = (transfer_version, token = owner, status = 409) =>
            request(url, token, status, "POST", {
              request_id: randomUUID(),
              transfer_version,
            });
          const rejected = async (version, reason) => {
            const { error } = await start(version);
            assert.equal(error.code, "unsupported_transfer");
            assert.equal(error.retryable, false);
            assert.match(error.message, reason);
          };
          // The real agent has already polled and completed the fixture snapshot.
          stop(agent);
          await start(1, view.token, 403);
          await rejected(1, /not enabled/);
          await rejected(99, /Unsupported snapshot transfer version/);
          const missing = /recent agent poll/;
          sql(`UPDATE metadata.agents SET last_seen_at=now()-interval '31 seconds' WHERE id='${issued.agent_id}'`);
          await rejected(1, missing);
          assert.equal((await offer("99")).transfer, "unsupported_version");
          await rejected(1, missing);
          assert.equal((await offer("1")).transfer, "contract_v1");
          await rejected(1, /not enabled/);
          await offer("0", 400);
          await offer("1,2", 400);
          assert.deepEqual(await poll(), { task: null });
          await rejected(1, missing);
          assert.deepEqual(await request(url + "/runs", owner), []);
          if (process.argv.includes("--staging")) {
            const { stagingChecks } = await import("./sync-staging.mjs");
            await stagingChecks({
              request, owner, path, sourceId, sql, tick, transport, offer,
              restartGateway: () => {
                docker("restart", gateway);
                port = JSON.parse(docker("inspect", gateway))[0].NetworkSettings.Ports[
                  "8443/tcp"
                ][0].HostPort;
              },
            });
          }
          runAgent();
        },
        request,
        sql,
        docker,
        db,
        owner,
        ws,
        view,
        edit,
        sourceId,
        sourceSql,
        sourceDb,
        enqueue,
        result,
        base,
      });
    stop(agent);
    await (
      await import("./inventory-checks.mjs")
    ).inventoryChecks({
      root,
      path,
      owner,
      request,
      runAgent,
      stopAgent: () => stop(agent),
      enqueue,
      result,
      transport,
      wait,
    });
    const revoked = await enqueue(sourceId);
    await request(path + `/agents/${issued.agent_id}`, owner, 200, "DELETE");
    await poll("agent", 401);
    assert.equal(
      sql(`SELECT status FROM metadata.agent_jobs WHERE id='${revoked.id}'`),
      "cancelled",
    );
    await request(path + `/source-jobs/${disconnected.id}`, owner, 404);
    const stored = sql("SELECT row_to_json(t) FROM metadata.agents t");
    const jobs = sql("SELECT row_to_json(t) FROM metadata.agent_jobs t");
    const logs = docker("logs", gateway);
    for (const token of secrets) {
      assert(!stored.includes(token));
      assert(!jobs.includes(token));
      assert(!logs.includes(token));
    }
    for (const value of [stored, jobs, logs])
      assert(!value.includes("local-reader-only"));
    mkdirSync("docs/evidence/p1-06", { recursive: true });
    writeFileSync(
      "docs/evidence/p1-06/integration.json",
      JSON.stringify(
        {
          transportChecks,
          checks: [
            "TLS trust and required client identity",
            "no header spoofing",
            "single-use certificate-bound enrollment",
            "expiry rotation revocation",
            "workspace administration policy",
            "source-bound jobs and local allowlists",
            "retry deduplication and fenced results",
            "read-only source permissions",
            "exact decimals/null/zero and UUID paging",
            "quoted identifiers and unsupported key schema",
            "bounded results",
            "disconnect and gateway restart recovery",
            "no source credentials or enrollment secrets in metadata/logs",
          ],
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `Agent checks passed (${transportChecks} authenticated transport assertions plus TLS rejection checks): enrollment, rotation/revocation, scoped PostgreSQL discovery/reads, retry fences, bounds, and reconnect.`,
    );
  } finally {
    stop(agent);
    if (scheduleRecovery || concurrency || process.argv.includes("--resources")) stop(agent + "-peer");
    stop(gateway);
    if (fixtures) {
      stop(fixtures.host);
      stop(fixtures.pgHost);
    }
    try {
      adminSource(`DROP DATABASE IF EXISTS ${sourceDb} WITH (FORCE)`);
    } catch {}
    rmSync(root, { recursive: true, force: true });
  }
}
