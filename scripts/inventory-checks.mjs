import { randomUUID } from "node:crypto";
import { utimesSync, renameSync } from "node:fs";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

export async function inventoryChecks({
  root,
  path,
  owner,
  request,
  runAgent,
  stopAgent,
  enqueue,
  result,
  transport,
  wait,
}) {
  const destinationPath = path+"/destinations";
  const advertised={alias:"publishing",table:{schema:"public",table:"output"},verified:true,insert:true,update:false,target_digest:"e".repeat(64)};
  const offer=(destinations,status=200)=>transport("poll",{protocol_version:2,destinations},"agent",status);
  const getTarget=async()=> (await request(destinationPath,owner)).find(d=>d.offer.alias===advertised.alias);
  const approve=(target,status=200)=>request(destinationPath+"/"+target.id,owner,status,"PATCH",{expected_version:target.version,allow_insert:true,allow_update:false});
  await offer([advertised,advertised],400);
  await offer([{...advertised,insert:false}],400);
  await offer([{...advertised,password:"invalid"}],400);
  assert.equal(await getTarget(),undefined);
  await offer([advertised]);
  const pending=await getTarget();
  assert.equal(pending.allow_insert,false);
  await approve(pending);
  await offer([advertised]);
  assert((await getTarget()).allow_insert);
  await offer([{...advertised,target_digest:"d".repeat(64)}]);
  assert(!(await getTarget()).allow_insert);
  await approve(pending,409);
  await approve(await getTarget());
  await offer([]);
  assert(!(await getTarget()).advertised);
  await offer([advertised]);
  assert(!(await getTarget()).allow_insert);
  await approve(await getTarget());
  await offer([{...advertised,verified:false}]);
  assert(!(await getTarget()).allow_insert);
  await approve(await getTarget(),403);
  console.log("Destination registration, changed targets, missing credentials and return without approval passed.");
  const list = () => request(path + "/sources", owner);
  const find = async (alias) =>
    (await list()).find((s) => s.local_name === alias);
  const report = (inventory, status = 200) =>
    transport("poll", { protocol_version: 2, inventory }, "agent", status);
  const sample = {
    name: "Monthly counts",
    local_name: "counts",
    target_digest: "a".repeat(64),
    connector: "sqlite",
  };
  const conflict = await report([
    { ...sample, local_name: "fixture-postgres" },
  ]);
  assert.deepEqual(conflict.rejected_aliases, ["fixture-postgres"]);
  await report([sample, sample], 400);
  await report([{ ...sample, max_age_minutes: 0 }], 400);
  await report([{ ...sample, modified_unix: 10 }], 400);
  await report([{ ...sample, max_age_minutes: 35, modified_unix: -1 }], 400);
  await report([{ ...sample, password: "invalid" }], 400);
  assert.equal(await find("counts"), undefined);
  await report([sample]);
  const first = await find("counts");
  assert.equal(first.registration, "advertised");
  assert.equal(first.enabled, true);
  await report([sample]);
  assert.deepEqual(await find("counts"), first);
  await report([{ ...sample, max_age_minutes: 35, modified_unix: 100 }]);
  assert.deepEqual(await find("counts"), first);
  const job = await enqueue(first.id);
  const lease = (await report([sample])).task;
  assert.equal(lease.target_digest, sample.target_digest);
  await report([{ ...sample, target_digest: "b".repeat(64) }]);
  const changed = await find("counts");
  assert.equal(changed.registration, "changed");
  assert.equal(changed.enabled, false);
  await request(path + "/sources/" + first.id, owner, 409, "PATCH", {
    expected_version: changed.version,
    enabled: true,
  });
  await transport(
    "complete",
    {
      protocol_version: 2,
      id: job.id,
      lease_token: lease.lease_token,
      output: { kind: "error", code: "source_denied" },
    },
    "agent",
    404,
  );
  await report([]);
  assert.equal((await find("counts")).registration, "missing");
  await report([sample]);
  const back = await find("counts");
  assert.equal(back.id, first.id);
  assert.equal(back.enabled, false);
  await request(path + "/sources/" + first.id, owner, 200, "PATCH", {
    expected_version: back.version,
    enabled: true,
  });
  await request(path + "/sources/" + first.id, owner, 200, "PATCH", {
    expected_version: back.version + 1,
    enabled: false,
    name: "Paused counts",
  });
  await report([sample]);
  const paused = await find("counts");
  assert.equal(paused.enabled, false);
  assert.equal(paused.name, "Paused counts");
  const file = new DatabaseSync(root + "/agent/auto.sqlite");
  file.exec(
    "CREATE TABLE stock(id INTEGER PRIMARY KEY,label TEXT); INSERT INTO stock VALUES(1,'sample')",
  );
  file.close();
  runAgent([
    "ARCAVIN_AUTO_REGISTER_SOURCES=true",
    "ARCAVIN_SOURCE_STOCK_TYPE=sqlite",
    "ARCAVIN_SOURCE_STOCK_MAX_AGE_MINUTES=35",
    "ARCAVIN_SOURCE_STOCK_FILE=/agent/auto.sqlite",
    "ARCAVIN_SOURCE_STOCK_SCHEMAS=main",
    "ARCAVIN_SOURCE_STOCK_NAME=Warehouse stock",
  ]);
  await wait(() => find("stock"));
  const source = await find("stock");
  assert.equal(source.name, "Warehouse stock");
  assert.equal(source.connector, "sqlite");
  assert.equal(JSON.stringify(source).includes("/agent/"), false);
  const response = await result(await enqueue(source.id));
  assert.equal(response.tables[0].table.table, "stock");
  assert.equal(response.tables[0].readable, true);
  const mirror = await request(path + "/mirrors", owner, 200, "POST", {
    request_id: randomUUID(), name: "Stock age", source_id: source.id,
    source_table: { schema: "main", table: "stock" },
  });
  const checkAge = (state) => wait(async () => {
    const health = (await request(path + "/sync/health", owner))
      .find((h) => h.table_id === mirror.id);
    assert.equal(health.max_age_minutes, 35);
    assert.equal(JSON.stringify(health).includes("/agent/"), false);
    return health.source_freshness === state;
  });
  const sampleFile = root + "/agent/auto.sqlite";
  await checkAge("fresh");
  const old = new Date(Date.now() - 3600000);
  utimesSync(sampleFile, old, old);
  await checkAge("stale");
  renameSync(sampleFile, sampleFile + ".held");
  await checkAge("unknown");
  renameSync(sampleFile + ".held", sampleFile);
  utimesSync(sampleFile, new Date(), new Date());
  await checkAge("fresh");
  assert.equal((await find("stock")).version, source.version);
  stopAgent();
  await report([]);
  assert.equal((await find("stock")).enabled, false);
  console.log(
    "Automatic registration, real discovery, collisions, target changes, cancellation and owner overrides passed.",
  );
}
