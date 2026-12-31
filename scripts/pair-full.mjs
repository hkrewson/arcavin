import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { relatedFixture } from "./mixed-reports.mjs";
import { snapshotHarness, waitFor } from "./snapshot-harness.mjs";

const execute = promisify(execFile);
export async function pairFullChecks(ctx) {
  ctx.runAgent();
  for (const connector of ["postgresql", "mysql", "sqlite"]) {
    const source =
      connector === "postgresql"
        ? ctx.sourceId
        : await ctx.request(ctx.path + "/sources", ctx.owner, 200, "POST", {
            connector,
            agent_id: ctx.agentId,
            local_name: connector,
            name: connector,
          });
    const fixture = await relatedFixture(ctx, connector, source);
    await check(ctx, fixture, connector);
  }
}

async function check(ctx, fixture, connector) {
  const { request, path, sql, owner, view } = ctx;
  const { edit, p, c, parent, child, title, pages, url, latest, batch } =
    fixture;
  const { get, post, tick, workerArgs } = snapshotHarness({
    ...ctx,
    workerSettings: ["ARCAVIN_MIRROR_PAIRS=true"],
  });
  const root = path + "/sync/pairs";
  const endpoint = root + "/refresh";
  const relationship_id = batch.relationship_ids[0];
  const saved = await post(path + "/views", {
    table_id: child,
    name: connector + " paired totals",
    expected_version: 0,
    layout: { hidden: [], filters: [], sorts: [] },
  });
  const report = async () => {
    const { grouped } = await get(
      path +
        "/views/" +
        saved.id +
        "?parent_relationship=" +
        relationship_id +
        "&group_by=" +
        title +
        "&measure=" +
        pages,
    );
    assert.equal(grouped.groups.length, 1);
    const [g] = grouped.groups;
    return [g.key, g.records, Number(g.values.sum)];
  };
  const previous = ["North", 1, 100],
    updated = ["South", 2, 140];
  const childSettings = await post(
    url(child) + "/sync",
    {
      enabled: true,
      expected_version: c.mirror.version,
      incremental: true,
      interval_minutes: 15,
    },
    200,
    "PATCH",
  );
  const pair = await post(root, {
    change: {
      action: "create",
      relationship_id,
      parent_version: p.mirror.version,
      child_version: childSettings.version,
      cadence: { mode: "manual" },
    },
  });
  const input = { id: pair.id, expected_version: pair.version };
  const status = async () => Promise.all([parent, child].map(latest));
  const advance = async (state) => {
    await waitFor(async () => {
      const runs = await status();
      assert.equal(runs[0].state, runs[1].state);
      if (runs[0].state === state) return true;
      assert(
        ["queued", "extracting", "staged"].includes(runs[0].state),
        runs[0].error ?? runs[0].state,
      );
      tick();
      return false;
    }, "Expected pair " + state);
    return status();
  };
  if (process.argv.includes("--pair-incremental")) {
    const { incrementalChecks } = await import("./pair-incremental.mjs");
    return incrementalChecks(ctx, fixture, { input, advance, report, post, get, root });
  }
  const key = randomUUID();
  await request(endpoint, view.token, 403, "POST", {
    request_id: randomUUID(),
    ...input,
  });
  await post(endpoint, { ...input, expected_version: 0 }, 409);
  await post(endpoint, { ...input, transfer_version: 1 }, 400);
  const receipt = await post(endpoint, { ...input, request_id: key });
  assert.equal(receipt.members.length, 2);
  const ids = receipt.members.map((m) => m.id);
  assert.equal(new Set(ids).size, 2);
  for (const member of receipt.members) {
    assert.equal(member.state, "queued");
    assert.equal(member.incremental, false);
    assert.equal(member.pair_run_id, receipt.pair_run_id);
    await post(
      url(member.table_id) + "/sync/cancel",
      { run_id: member.id },
      409,
    );
  }
  await post(endpoint, input, 409);
  await post(
    root,
    {
      change: {
        action: "configure",
        ...input,
        cadence: { mode: "shared", interval_minutes: 5 },
      },
    },
    409,
  );
  await post(root, { change: { action: "unpair", ...input } }, 409);
  assert.deepEqual(await report(), previous);
  edit(
    "BEGIN; UPDATE series SET title='South'; INSERT INTO volumes VALUES(2,1,40); COMMIT;",
  );
  await advance("staged");
  const inPair =
    "SELECT id FROM metadata.sync_runs WHERE pair_run_id='" +
    receipt.pair_run_id +
    "'";
  const staged = () =>
    sql(
      "SELECT count(*) FROM metadata.sync_staging WHERE run_id IN (" +
        inPair +
        ")",
    );
  const publications = () =>
    sql(
      `SELECT string_agg(published_run_id::text,',' ORDER BY table_id) FROM metadata.mirrors WHERE pair_id='${pair.id}'`,
    );
  const old = publications();
  assert.equal(staged(), "3");
  assert.deepEqual(await report(), previous);
  if (connector === "postgresql") {
    // A nontransactional sequence proves that the injected error actually ran.
    sql(`CREATE SEQUENCE public.pair_fault;
 CREATE FUNCTION public.pair_fail() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
 BEGIN PERFORM nextval('public.pair_fault'); RAISE EXCEPTION 'pair write fault'; END $$;
 CREATE TRIGGER pair_fault AFTER UPDATE OF published_run_id ON metadata.mirrors
 FOR EACH ROW WHEN (NEW.published_run_id='${ids[0]}') EXECUTE FUNCTION public.pair_fail()`);
    assert.throws(() => tick());
    assert.equal(sql("SELECT is_called FROM public.pair_fault"), "t");
    assert.equal(publications(), old);
    assert.equal(staged(), "3");
    assert.deepEqual(await report(), previous);
    assert.deepEqual(
      (await status()).map((r) => r.state),
      ["staged", "staged"],
    );
    sql("DROP TRIGGER pair_fault ON metadata.mirrors");
    await concurrentReaders(
      ctx,
      workerArgs(),
      ids[0],
      report,
      publications,
      old,
      previous,
      updated,
    );
  } else tick();
  const published = await status();
  assert(
    published.every(
      (r) => r.state === "published" && r.pair_run_id === receipt.pair_run_id,
    ),
  );
  assert.equal(publications(), ids.join(","));
  assert.equal(staged(), "0");
  assert.deepEqual(await report(), updated);
  const after = await Promise.all(
    [parent, child].map(async (id) => (await get(url(id))).mirror),
  );
  assert.equal(after[0].published_at, after[1].published_at);
  assert(after.every((m) => !m.enabled && !m.next_run_at));
  assert(after[1].incremental);
  assert.equal(after[1].interval_minutes, 15);
  assert.deepEqual(
    await post(endpoint, { ...input, request_id: key }),
    receipt,
  );
  tick();
  assert.equal(publications(), ids.join(","));
  assert.equal(
    sql(
      `SELECT count(*) FROM metadata.audit_events WHERE event_type='table.sync_published' AND (data->>'run_id')::uuid IN (${inPair})`,
    ),
    "2",
  );
  assert.equal(
    sql(`SELECT count(*) FROM metadata.pair_runs WHERE pair_id='${pair.id}'`),
    "1",
  );
  if (connector === "postgresql") {
    await post(endpoint, input);
    await advance("staged");
    sql(
      `UPDATE metadata.sources SET version=version+1 WHERE id='${ctx.sourceId}'`,
    );
    const failed = await advance("failed");
    assert(failed.every((r) => r.error === "definition_or_schema_changed"));
    assert.equal(publications(), ids.join(","));
    assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "0");
    // Expire the owner after the second provisional write. The binding check
    // must roll the entire savepoint back before marking both runs failed.
    edit("UPDATE series SET title='Unpublished' WHERE id=1");
    const expiry = await post(endpoint, input);
    await advance("staged");
    sql(`CREATE FUNCTION public.expire_pair() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN UPDATE metadata.access_tokens SET expires_at=clock_timestamp() WHERE id=NEW.token_id;
      RETURN NEW; END $$;
    CREATE TRIGGER expire_pair AFTER UPDATE OF published_run_id ON metadata.mirrors
      FOR EACH ROW WHEN (NEW.published_run_id='${expiry.members[1].id}') EXECUTE FUNCTION public.expire_pair()`);
    const expired = await advance("failed");
    assert(expired.every((r) => r.error === "authorization_changed"));
    assert.equal(publications(), ids.join(","));
    assert.deepEqual(await report(), updated);
    assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "0");
    sql("DROP TRIGGER expire_pair ON metadata.mirrors");
    for (const command of [
      "INSERT INTO volumes SELECT i,1,1 FROM generate_series(3,1001) i",
      "DELETE FROM volumes WHERE id>2; INSERT INTO series SELECT i,repeat('x',4000) FROM generate_series(2,150) i",
    ]) {
      edit(command);
      await post(endpoint, input);
      const runs = await advance("failed");
      assert(
        runs.every((r) => r.error === "result_too_large"),
        runs[0].error,
      );
      assert.equal(publications(), ids.join(","));
      assert.deepEqual(await report(), updated);
      assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "0");
    }
    edit(`DELETE FROM series WHERE id>1;
      INSERT INTO series SELECT i,'Group '||i FROM generate_series(2,1000) i;
      INSERT INTO volumes SELECT i,1,1 FROM generate_series(3,1000) i`);
    await post(endpoint, input);
    const boundary = await advance("staged");
    assert(boundary.every((r) => r.record_count === 1000));
    assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "2000");
    assert.deepEqual(await report(), updated);
    tick();
    assert((await status()).every((r) => r.state === "published"));
    assert.deepEqual(await report(), ["Unpublished", 1000, 1138]);
    assert.equal(sql("SELECT count(*) FROM metadata.sync_staging"), "0");
    console.log(
      "Expired owner, row and byte rejections, and 1,000 rows per member passed.",
    );
  }
  console.log(connector, "paired full refresh passed");
}

async function concurrentReaders(
  { db, sql },
  args,
  first,
  report,
  publications,
  old,
  previous,
  updated,
) {
  sql(`CREATE FUNCTION public.pair_wait() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN PERFORM pg_advisory_xact_lock(1004001); RETURN NEW; END $$;
 CREATE TRIGGER pair_wait AFTER UPDATE OF published_run_id ON metadata.mirrors
 FOR EACH ROW WHEN (NEW.published_run_id='${first}') EXECUTE FUNCTION public.pair_wait()`);
  const gate = spawn("docker", [
    "compose",
    "exec",
    "-T",
    "database",
    "psql",
    "-XqAt",
    "-U",
    "arcavin_bootstrap",
    "-d",
    db,
    "-v",
    "ON_ERROR_STOP=1",
  ]);
  let held = false;
  gate.stdout.on("data", (chunk) => {
    if (chunk.toString().includes("held")) held = true;
  });
  const closed = new Promise((resolve) => gate.on("close", resolve));
  gate.stdin.write(
    "BEGIN; SET LOCAL idle_in_transaction_session_timeout='12s'; SELECT pg_advisory_xact_lock(1004001); SELECT 'held';\n",
  );
  const readers = [];
  let worker;
  try {
    await waitFor(() => held, "Failed to establish publication barrier");
    worker = execute("docker", args);
    worker.catch(() => {});
    await waitFor(
      () =>
        sql(
          "SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND objid=1004001 AND NOT granted)",
        ) === "t",
      "Worker did not reach first publication",
    );
    assert.equal(publications(), old);
    // Wait for the contender to yield and for readers to reach the catalog
    // locks while publication is still between writes.
    await execute("docker", args);
    for (let i = 0; i < 5; i++) {
      const read = report();
      read.catch(() => {});
      readers.push(read);
    }
    await waitFor(
      () =>
        Number(
          sql(`SELECT count(*) FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock'
      AND query LIKE 'SELECT name,version,dataset_id FROM metadata.catalog_tables%'`),
        ) >= 2,
      "Readers did not overlap publication",
    );
    assert.equal(publications(), old);
  } finally {
    gate.stdin.end("COMMIT;\n");
    assert.equal(await closed, 0);
    await worker;
  }
  for (const result of await Promise.all(readers)) {
    assert.deepEqual(result, previous);
  }
  assert.deepEqual(await report(), updated);
  sql("DROP TRIGGER pair_wait ON metadata.mirrors");
  console.log(
    "First-write rollback, five concurrent readers and competing worker passed.",
  );
}
