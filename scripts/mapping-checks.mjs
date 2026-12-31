import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function mappingChecks({
  sql,
  targetSql,
  extra,
  freeze,
  expire,
  view,
  approved,
  other,
  both,
  path,
  owner,
  request,
  change,
}) {
  const post = (url, data, status = 201) =>
    request(url, owner, status, "POST", { request_id: randomUUID(), ...data });
  const url = (d) => path + "/destinations/" + d.id + "/mapping";
  const get = (d) => request(url(d), owner);
  const save = (definition, status = 200, expected_version = 0, d = approved) =>
    post(url(d), { expected_version, definition, remove: !definition }, status);
  assert.equal((await get(approved)).version, 0);
  assert(approved.offer.columns.find((c) => c.name === "derived").generated);
  const initial = await post(path + "/tables", { name: "Preparation" });
  const base = path + "/tables/" + initial.id;
  const table = await post(base + "/fields", {
    name: "Units",
    kind: "decimal",
    expected_version: 1,
  });
  const field_id = table.fields[0].id;
  const key = {
    column: "id",
    field_id: null,
    target_type: "uuid",
    owner: "match",
    nulls: "reject",
  };
  const units = {
    column: "units",
    field_id,
    target_type: "int2",
    owner: "insert_only",
    nulls: "reject",
  };
  const definition = {
    table_id: table.id,
    table_version: table.version,
    destination_version: approved.version,
    insert: true,
    update: false,
    fields: [key, units],
  };
  const invalid = (f) => save({ ...definition, fields: [key, f] }, 400);
  await invalid({ ...units, nulls: "clear" });
  await invalid({ ...units, owner: "warehouse" });
  await invalid({ ...units, target_type: "text" });
  await invalid({ ...units, field_id: randomUUID() });
  await invalid({ ...units, column: "derived", target_type: "int4" });
  await save({ ...definition, fields: [key, units, units] }, 400);
  await save({ ...definition, update: true }, 403);
  await save({ ...definition, table_version: 999 }, 409);
  await save({ ...definition, destination_version: 999 }, 409);
  const row = await post(base + "/records", {
    values: { [field_id]: "32768" },
  });
  await save(definition, 400);
  let rev = row.revision;
  const update = async (value) => {
    const r = await request(base + "/records/" + row.id, owner, 200, "PATCH", {
      request_id: randomUUID(),
      expected_revision: rev,
      values: { [field_id]: value },
    });
    rev = r.revision;
  };
  await update("1.25");
  await save(definition, 400);
  await update("32767");
  const body = {
    request_id: randomUUID(),
    expected_version: 0,
    definition,
    remove: false,
  };
  const saved = await post(url(approved), body, 200);
  assert.equal(saved.checked_rows, 1);
  assert.deepEqual(await post(url(approved), body, 200), saved);
  assert.deepEqual(await get(approved), saved);
  await save(definition, 409);
  const sibling = { ...definition, destination_version: other.version };
  await save(sibling, 409, 0, other);
  await change(approved, false, false, 200);
  await save(definition, 409, 1);
  await save(null, 200, 1);
  await save(sibling, 200, 0, other);
  await save(null, 200, 1, other);
  await change(other, false, false, 200);
  const withKey = await post(base + "/fields", {
    name: "SKU",
    kind: "text",
    expected_version: table.version,
  });
  const sku = withKey.fields.find((f) => f.name === "SKU").id;
  const mapped = {
    ...definition,
    table_version: withKey.version,
    destination_version: both.version,
    update: true,
    fields: [
      { ...key, field_id: sku, column: "sku", target_type: "text" },
      { ...units, target_type: "int4", owner: "warehouse", nulls: "preserve" },
    ],
  };
  // The first row has no key. A duplicate is also rejected without reserving ownership.
  await save(mapped, 400, 0, both);
  const patchKey = async (value) => {
    const current = (await request(base + "/records", owner)).records.find(
      (r) => r.id === row.id,
    );
    await request(base + "/records/" + row.id, owner, 200, "PATCH", {
      request_id: randomUUID(),
      expected_revision: current.revision,
      values: { [sku]: value },
    });
  };
  await patchKey("A");
  await post(base + "/records", { values: { [sku]: "A" } });
  await save(mapped, 400, 0, both);
  await patchKey("B");
  const policy = (nulls) => ({
    ...mapped,
    fields: [mapped.fields[0], { ...mapped.fields[1], nulls }],
  });
  await save(policy("reject"), 400, 0, both);
  assert.equal((await save(mapped, 200, 0, both)).checked_rows, 2);
  let previews = url(both) + "/previews";
  const run = async (expected_version) => {
    const body = { request_id: randomUUID(), expected_version };
    const ticket = await post(previews, body, 200);
    assert.deepEqual(await post(previews, body, 200), ticket);
    const endpoint = previews + "/" + ticket.id;
    for (let i = 0; i < 45; i++) {
      const plan = await request(endpoint, owner);
      if (plan.rows) {
        assert.deepEqual(await request(endpoint, owner), plan);
        return {
          endpoint,
          preview_id: plan.id,
          digest: plan.digest,
          rows: Object.fromEntries(plan.rows.map((r) => [r.key, r])),
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.fail("Comparison timed out");
  };
  await post(previews, { expected_version: 2 }, 409);
  const plan = await run(1);
  assert.equal(plan.rows.A.action, "skip");
  assert.equal(plan.rows.B.action, "update");
  assert.deepEqual(plan.rows.B.changes, [
    { column: "units", before: "5", after: "32767" },
  ]);
  let reviews = url(both) + "/reviews";
  const decide = (p, action, status = 200) =>
    post(
      reviews,
      { preview_id: p.preview_id, digest: p.digest, action },
      status,
    );
  const history = () => request(reviews, owner);
  const approval = {
    request_id: randomUUID(),
    preview_id: plan.preview_id,
    digest: plan.digest,
    action: "approve",
  };
  assert.match(plan.digest, /^[a-f0-9]{64}$/);
  await request(reviews, view.token, 403);
  await request(reviews, view.token, 403, "POST", approval);
  await decide({ ...plan, digest: "0".repeat(64) }, "approve", 409);
  const receipt = await post(reviews, approval, 200);
  assert.deepEqual(await post(reviews, approval, 200), receipt);
  assert.deepEqual(receipt.counts, {
    inserts: 0,
    updates: 1,
    skips: 1,
    conflicts: 0,
  });
  assert.equal((await request(plan.endpoint, owner)).decision, "approved");
  await decide(plan, "approve", 409);
  await decide(plan, "reject", 409);
  await decide(plan, "revoke");
  assert.equal((await request(plan.endpoint, owner)).decision, "revoked");
  await decide(plan, "approve", 409);
  const replacement = await run(1);
  await decide(plan, "approve", 409);
  sql("UPDATE metadata.workspaces SET access_version=access_version+1");
  await decide(replacement, "approve", 409);
  await patchKey("C");
  await decide(replacement, "approve", 409);
  await request(plan.endpoint, owner, 409);
  await save(policy("clear"), 200, 1, both);
  const next = await run(2);
  assert.equal(next.rows.C.action, "insert");
  assert.equal(next.rows.A.changes[0].after, null);
  await decide(next, "approve");
  sql("UPDATE metadata.workspaces SET access_version=access_version+1");
  assert.equal((await request(next.endpoint, owner)).decision, "invalidated");
  await save({ ...mapped, insert: false }, 200, 2, both);
  await request(next.endpoint, owner, 409);
  const conflict = await run(3);
  assert.equal(conflict.rows.C.action, "conflict");
  await decide(conflict, "approve", 409);
  await decide(conflict, "reject");
  await decide(conflict, "approve", 409);
  assert.equal((await request(conflict.endpoint, owner)).decision, "rejected");
  await save(
    {
      ...policy("clear"),
      update: false,
      fields: [
        mapped.fields[0],
        { ...mapped.fields[1], owner: "insert_only", nulls: "clear" },
      ],
    },
    200,
    3,
    both,
  );
  const last = await run(4);
  assert.equal(last.rows.A.action, "conflict");
  assert.equal(last.rows.C.action, "insert");
  sql(
    "UPDATE metadata.publish_previews SET created_at=now()-interval '11 minutes'",
  );
  await decide(last, "reject", 409);
  await save(null, 200, 4, both);
  const audit = await history();
  assert.deepEqual(
    audit.entries.map((e) => e.decision),
    ["rejected", "approved", "revoked", "approved"],
  );
  assert.equal(audit.preview_id, null);
  assert(!JSON.stringify(audit).includes('"before"'));
  assert.equal(
    sql(
      "SELECT count(*) FROM metadata.audit_events WHERE event_type='destination.review'",
    ),
    "4",
  );
  assert.equal(
    sql(
      "SELECT has_table_privilege('arcavin_app','metadata.publish_reviews','UPDATE,DELETE,TRUNCATE')",
    ),
    "f",
  );
  console.log(
    "Review authorization, binding, replay, conflicts, revocation, expiry and audit passed.",
  );
  await request(last.endpoint, owner, 409);
  console.log(
    "Dry run replay, insert, update, preserve, clear, both conflicts and stale input rejection passed.",
  );

  assert.equal(both.offer.pilot, true);
  let deliveries = url(both) + "/deliveries";
  const publish = (p, status = 200) =>
    post(deliveries, { preview_id: p.preview_id, digest: p.digest }, status);
  const data = () =>
    targetSql("SELECT sku,units FROM outbound.prices ORDER BY sku");
  assert.equal(data(), "A|8\nB|5");
  await save(policy("clear"), 200, 5, both);
  const deliver = async (p, expected) => {
    const body = {
      request_id: randomUUID(),
      preview_id: p.preview_id,
      digest: p.digest,
    };
    const ticket = await post(deliveries, body, 200);
    assert.equal(ticket.state, "queued");
    assert.deepEqual(await post(deliveries, body, 200), ticket);
    await publish(p, 409);
    for (let i = 0; i < 50; i++) {
      const job = (await request(deliveries, owner)).find(
        (d) => d.preview_id === p.preview_id,
      );
      if (!["queued", "issued"].includes(job.state)) {
        assert.equal(job.state, expected);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.fail("Delivery timed out");
  };
  let recovery = url(both) + "/recovery";
  const controls = () => request(recovery, owner);
  const act = async (action, p, status = 200) =>
    post(
      recovery,
      {
        destination_version: both.version,
        expected_revision: (await controls()).revision,
        action,
        preview_id: p?.preview_id,
      },
      status,
    );
  await request(recovery, view.token, 403);
  await post(
    recovery,
    {
      action: "pause",
      destination_version: both.version - 1,
      expected_revision: 0,
    },
    409,
  );
  // Exercise the gap between accepting a reviewed plan and issuing it to the agent.
  async function revokeQueued(version, readTarget) {
    const before = readTarget();
    const plan = await run(version);
    await decide(plan, "approve");
    freeze(true);
    try {
      assert.equal((await publish(plan)).state, "queued");
      await decide(plan, "revoke");
    } finally {
      freeze(false);
    }
    for (let i = 0; i < 30; i++) {
      const job = (await request(deliveries, owner)).find(
        (item) => item.preview_id === plan.preview_id,
      );
      if (job.state === "cancelled") {
        assert.equal(readTarget(), before);
        await publish(plan, 409);
        console.log((both.offer.connector ?? "postgresql") + " queued approval revocation passed.");
        return;
      }
      assert.equal(job.state, "queued");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.fail("Revoked delivery was not cancelled on the next agent poll");
  }
  await revokeQueued(6, data);
  const waiting = await run(6);
  await decide(waiting, "approve");
  freeze(true);
  try {
    await publish(waiting);
    assert.equal((await act("pause")).paused, true);
    assert.equal((await request(deliveries, owner))[0].state, "cancelled");
    await post(
      recovery,
      {
        action: "resume",
        destination_version: both.version,
        expected_revision: 0,
      },
      409,
    );
    await publish(waiting, 409);
  } finally {
    freeze(false);
  }
  const paused = await run(6);
  await decide(paused, "approve");
  await publish(paused, 409);
  await act("resume");
  await publish(paused, 409);
  assert.equal(data(), "A|8\nB|5");
  // Discard only the final receipt in this disposable database, then advance
  // the dispatch deadline so the regular worker observes an interruption.
  sql(`CREATE TABLE metadata.lost_receipts(id uuid, outcome text);
    CREATE FUNCTION metadata.drop_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
    BEGIN INSERT INTO metadata.lost_receipts VALUES(NEW.preview_id,NEW.state); RETURN NULL; END $$;`);
  async function lost(p, outcome) {
    sql(
      "CREATE TRIGGER lost BEFORE UPDATE ON metadata.publish_deliveries FOR EACH ROW WHEN (OLD.state='issued' AND NEW.state IN ('verified','failed')) EXECUTE FUNCTION metadata.drop_receipt()",
    );
    await publish(p);
    for (let i = 0; i < 60; i++) {
      if (
        sql(
          "SELECT count(*) FROM metadata.lost_receipts WHERE id='" +
            p.preview_id +
            "'",
        ) === "1"
      )
        break;
      await new Promise((r) => setTimeout(r, 400));
    }
    assert.equal(
      sql(
        "SELECT outcome FROM metadata.lost_receipts WHERE id='" +
          p.preview_id +
          "'",
      ),
      outcome,
    );
    sql(
      "DROP TRIGGER lost ON metadata.publish_deliveries; UPDATE metadata.publish_deliveries SET deadline=now()-interval '1 minute' WHERE state='issued'",
    );
    expire();
    const job = (await request(deliveries, owner))[0];
    assert.equal(job.state, "unknown");
    assert.equal(job.recoverable, true);
    await publish(p, 409);
  }
  async function reconcile(p, expected) {
    const body = {
      request_id: randomUUID(),
      destination_version: both.version,
      expected_revision: (await controls()).revision,
      action: "reconcile",
      preview_id: p.preview_id,
    };
    const ticket = await post(recovery, body, 200);
    assert.deepEqual(await post(recovery, body, 200), ticket);
    for (let i = 0; i < 60; i++) {
      const job = (await request(deliveries, owner))[0];
      if (job.resolution !== "checking") {
        assert.equal(job.resolution, expected);
        assert.equal(job.recoverable, expected === "different");
        return;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    assert.fail("Reconciliation timed out");
  }
  const stale = await run(6);
  await publish(stale, 409);
  await request(deliveries, view.token, 403);
  await request(deliveries, view.token, 403, "POST", {
    request_id: randomUUID(),
    preview_id: stale.preview_id,
    digest: stale.digest,
  });
  await decide(stale, "approve");
  await publish({ ...stale, digest: "f".repeat(64) }, 409);
  targetSql("UPDATE outbound.prices SET units=9 WHERE sku='A'");
  await deliver(stale, "conflict");
  assert.equal(data(), "A|9\nB|5");
  const rollback = await run(6);
  await decide(rollback, "approve");
  const check =
    Object.keys(rollback.rows)[1] === "A" ? "units IS NOT NULL" : "units<32767";
  targetSql(
    "ALTER TABLE outbound.prices ADD CONSTRAINT deny_second CHECK (" +
      check +
      ")",
  );
  await deliver(rollback, "failed");
  assert.equal(data(), "A|9\nB|5");
  const missing = await run(6);
  await decide(missing, "approve");
  await lost(missing, "failed");
  await reconcile(missing, "unchanged");
  await publish(missing, 409);
  targetSql("ALTER TABLE outbound.prices DROP CONSTRAINT deny_second");
  const ready = await run(6);
  await decide(ready, "approve");
  await deliver(ready, "verified");
  await decide(ready, "revoke", 409);
  assert.equal(data(), "A|\nB|5\nC|32767");
  targetSql("UPDATE outbound.prices SET units=6 WHERE sku='A'");
  const committed = await run(6);
  await decide(committed, "approve");
  await lost(committed, "verified");
  targetSql("UPDATE outbound.prices SET units=7 WHERE sku='A'");
  await reconcile(committed, "different");
  const blocked = await run(6);
  await decide(blocked, "approve");
  await publish(blocked, 409);
  targetSql("UPDATE outbound.prices SET units=NULL WHERE sku='A'");
  await reconcile(committed, "matched");
  await publish(blocked, 409);
  await act("reconcile", committed, 409);
  console.log(
    "Recovery passed pause, queued cancellation, resume, lost receipts after rollback and commit, drift, replay and fresh approval checks.",
  );
  const clean = await run(6);
  assert.deepEqual(
    Object.values(clean.rows).map((r) => r.action),
    ["skip", "skip"],
  );
  await save(null, 200, 6, both);
  console.log(
    "PostgreSQL pilot passed approval checks, drift detection, rollback, replay, readback and untouched unrelated keys.",
  );
  await change(both, false, false, 200);
  for (const { destination, modify, values } of extra) {
    both = destination;
    previews = url(both) + "/previews";
    reviews = url(both) + "/reviews";
    deliveries = url(both) + "/deliveries";
    recovery = url(both) + "/recovery";
    await patchKey("C");
    const m = policy("clear");
    m.destination_version = both.version;
    m.fields[1].target_type = "int8";
    await save(m, 200, 0, both);
    await revokeQueued(1, values);
    const drift = await run(1);
    await decide(drift, "approve");
    modify();
    await deliver(drift, "conflict");
    const bad = await run(1);
    await decide(bad, "approve");
    await deliver(bad, "failed");
    assert.equal(values(), "A:9:kept,B:9007199254740993:kept");
    await patchKey("D");
    const good = await run(1);
    assert.equal(good.rows.A.action, "update");
    assert.equal(good.rows.D.action, "insert");
    await decide(good, "approve");
    await lost(good, "verified");
    await reconcile(good, "matched");
    assert.equal(values(), "A:null:kept,B:9007199254740993:kept,D:32767:kept");
    const check = await run(1);
    assert.deepEqual(
      Object.values(check.rows).map((r) => r.action),
      ["skip", "skip"],
    );
    await save(null, 200, 1, both);
    await change(both, false, false, 200);
    console.log(
      both.offer.connector +
        " delivery, transactional rollback, drift, exact readback and lost receipt recovery passed.",
    );
  }
  console.log(
    "Publish mapping contract, exact conversions, ownership, replay, drift and release passed.",
  );
}
