// Only called inside the harness's fresh, randomly named database.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export function upgradeChecks(sql, admin) {
  const ws = randomUUID(),
    table = randomUUID(),
    row = randomUUID();
  const physical = "workspace.t_" + table.replaceAll("-", "");
  // Reconstruct a populated v2 catalog from the original migration files.
  sql(`SET ROLE arcavin_migrator;
    CREATE TABLE metadata._sqlx_migrations (
      version bigint PRIMARY KEY, description text NOT NULL,
      installed_on timestamptz NOT NULL DEFAULT now(), success boolean NOT NULL,
      checksum bytea NOT NULL, execution_time bigint NOT NULL
    )`);
  for (const [version, name] of [
    [1, "identity_catalog"],
    [2, "managed_tables"],
  ]) {
    const source = readFileSync(
      `crates/metadata/migrations/000${version}_${name}.sql`,
      "utf8",
    );
    const hash = createHash("sha384").update(source).digest("hex");
    sql(`SET ROLE arcavin_migrator; ${source}
      INSERT INTO metadata._sqlx_migrations(version,description,success,checksum,execution_time)
      VALUES(${version},'${name.replaceAll("_", " ")}',true,decode('${hash}','hex'),0)`);
  }
  sql(`SET ROLE arcavin_migrator;
    INSERT INTO metadata.workspaces(id,name) VALUES('${ws}','Previous workspace');
    INSERT INTO metadata.principals(id,display_name,kind) VALUES('${ws}','Previous owner','human');
    INSERT INTO metadata.catalog_tables(id,workspace_id,name,storage_kind) VALUES('${table}','${ws}','Previous table','managed');
    SELECT metadata.provision_managed_table('${table}');
    INSERT INTO ${physical}(id,revision) VALUES('${row}',7);
    INSERT INTO metadata.command_receipts(workspace_id,principal_id,request_id,fingerprint,result)
      VALUES('${ws}','${ws}',gen_random_uuid(),repeat('a',64),'{"workspace_id":"${ws}","fields":[]}');
    CREATE TABLE metadata.variables (sentinel boolean)`);
  // Force a failure partway through v3 after its dataset backfill.
  assert.throws(() => admin("migrate"));
  assert.equal(
    sql(`SELECT to_regclass('metadata.datasets') IS NULL
    AND (SELECT max(version) FROM metadata._sqlx_migrations)=2
    AND (SELECT revision FROM ${physical} WHERE id='${row}')=7`),
    "t",
  );
  // Stop just before the grant migration so we can populate legacy schedules.
  sql(`DROP TABLE metadata.variables;
    CREATE FUNCTION metadata.bind_schedule() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RETURN NEW; END $$`);
  assert.throws(() => admin("migrate"));
  assert.equal(sql("SELECT max(version) FROM metadata._sqlx_migrations"), "23");
  sql(`DROP FUNCTION metadata.bind_schedule();
    SET ROLE arcavin_migrator;
    INSERT INTO metadata.memberships VALUES('${ws}','${ws}','owner');
    INSERT INTO metadata.agents(id,workspace_id,name,certificate_sha256)
      VALUES('${ws}','${ws}','Agent',repeat('c',64));
    INSERT INTO metadata.sources(id,workspace_id,agent_id,name,local_name)
      VALUES('${ws}','${ws}','${ws}','Source','source')`);
  for (const label of ["active", "expired", "revoked", "idle", "api", "manual"]) {
    const id = randomUUID();
    sql(`SET ROLE arcavin_migrator;
      INSERT INTO metadata.catalog_tables(id,workspace_id,name,dataset_id)
        VALUES('${id}','${ws}','${label}','${ws}');
      INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,created_at,session_seen,expires_at,revoked_at)
        VALUES('${id}','${ws}','${ws}','${label}',repeat(md5('${id}'),2),
        ARRAY['workspace_manage','table_schema','table_read'],now()-interval '2 days',
        CASE '${label}' WHEN 'api' THEN NULL WHEN 'idle' THEN now()-interval '13 hours' ELSE now() END,
        CASE WHEN '${label}'='expired' THEN now()-interval '1 day' ELSE now()+interval '1 day' END,
        CASE WHEN '${label}'='revoked' THEN now() END);
      INSERT INTO metadata.mirrors(table_id,workspace_id,source_id,source_table,principal_id,token_id,interval_minutes)
        VALUES('${id}','${ws}','${ws}','{}','${ws}','${id}',CASE WHEN '${label}'<>'manual' THEN 15 END)`);
  }
  // Stop at v45 and populate both legacy connector capability states.
  sql("ALTER TABLE metadata.agents ADD COLUMN snapshot_connectors boolean");
  assert.throws(() => admin("migrate"));
  assert.equal(sql("SELECT max(version) FROM metadata._sqlx_migrations"), "45");
  const legacy = randomUUID();
  sql(`ALTER TABLE metadata.agents DROP COLUMN snapshot_connectors;
    UPDATE metadata.agents SET transfer_version=1,postgres_snapshots=true WHERE id='${ws}';
    INSERT INTO metadata.agents(id,workspace_id,name,certificate_sha256)
      VALUES('${legacy}','${ws}','Legacy reader',repeat('d',64))`);
  // Stop at alpha78, including the grant delegated from an active session.
  sql("ALTER TABLE metadata.mirrors ADD COLUMN schedule_transfer boolean");
  assert.throws(() => admin("migrate"));
  assert.equal(sql("SELECT max(version) FROM metadata._sqlx_migrations"), "48");
  sql(`ALTER TABLE metadata.mirrors DROP COLUMN schedule_transfer;
    UPDATE metadata.mirrors SET incremental=true,version=7,next_run_at=now()+interval '9 minutes'
    WHERE interval_minutes IS NOT NULL`);
  const schedules = () => sql(`SELECT md5(string_agg(
    ((to_jsonb(m)-'pair_id'-'schedule_transfer'-'schedule_due_at'-'schedule_blocked_reason'-'missed_intervals')::text || to_jsonb(t)::text),',' ORDER BY m.table_id))
    FROM metadata.mirrors m JOIN metadata.access_tokens t ON t.id=m.token_id`);
  const before = schedules();
  // Interrupt migration 51 after CREATE TABLE and check transactional rollback.
  sql("ALTER TABLE metadata.mirrors ADD COLUMN pair_id boolean");
  assert.throws(() => admin("migrate"));
  assert.equal(sql("SELECT max(version) FROM metadata._sqlx_migrations"), "50");
  assert.equal(sql("SELECT to_regclass('metadata.mirror_pairs') IS NULL"), "t");
  sql("ALTER TABLE metadata.mirrors DROP COLUMN pair_id");
  assert.equal(schedules(), before);
  assert.equal(sql("SELECT count(*) FROM metadata.mirrors WHERE schedule_due_at IS NULL AND schedule_blocked_reason IS NULL AND missed_intervals=0"), "6");
  assert.equal(sql("SELECT count(*) FROM metadata.mirrors WHERE schedule_transfer='standard'"), "6");
  console.log("Alpha78 schedules and authorizations preserved with standard transfer size.");
  sql(`UPDATE metadata.mirrors SET schedule_transfer='large',schedule_due_at=now(),
    schedule_blocked_reason='schedule_transfer_disabled',missed_intervals=3
    WHERE interval_minutes IS NOT NULL`);
  assert.equal(sql("SELECT count(*)>0 FROM metadata.mirrors WHERE schedule_transfer='large'"), "t");
  const alpha79 = () => sql(`SELECT md5(string_agg(
    ((to_jsonb(m)-'pair_id')::text ||
      (CASE WHEN t.session_seen IS NULL THEN to_jsonb(t)-'last_used_at'
       ELSE to_jsonb(t)-'last_used_at'-'revoked_at' END)::text),',' ORDER BY m.table_id))
    FROM metadata.mirrors m JOIN metadata.access_tokens t ON t.id=m.token_id`);
  const original = alpha79();
  sql("ALTER TABLE metadata.agents ADD COLUMN pair_offer_at boolean");
  assert.throws(() => admin("migrate"));
  assert.equal(sql("SELECT max(version) FROM metadata._sqlx_migrations"), "58");
  sql("ALTER TABLE metadata.agents DROP COLUMN pair_offer_at");
  assert.equal(sql("SELECT count(*) FROM metadata.mirror_pairs"), "0");
  assert.equal(sql("SELECT count(*) FROM metadata.mirrors WHERE pair_id IS NOT NULL"), "0");
  assert.equal(alpha79(), original);
  console.log("Alpha79 mirrors and grants preserved with zero pairs.");
  sql(`INSERT INTO metadata.occurrences(id,workspace_id,table_id,name)
    SELECT id,workspace_id,id,name FROM metadata.catalog_tables WHERE name IN ('active','manual');
    INSERT INTO metadata.relationships(id,workspace_id,name,parent_occurrence,child_occurrence,parent_table,child_table,kind)
    SELECT '${ws}','${ws}','Sample pair',a.id,b.id,a.table_id,b.table_id,'platform'
    FROM metadata.occurrences a,metadata.occurrences b WHERE a.name='active' AND b.name='manual';
    INSERT INTO metadata.mirror_pairs(id,relationship_id,version,interval_minutes,next_run_at,missed_intervals)
    VALUES('${ws}','${ws}',7,15,now()+interval '8 minutes',2)`);
  const clock = () => sql("SELECT (to_jsonb(p)-'capture_mode')::text FROM metadata.mirror_pairs p");
  const saved = clock();
  admin("migrate");
  admin("migrate");
  assert.equal(clock(), saved);
  assert.equal(sql("SELECT count(*)>0 AND bool_and(revoked_at IS NOT NULL AND last_used_at IS NULL) FROM metadata.access_tokens WHERE session_seen IS NOT NULL"), "t");
  assert.equal(sql("SELECT capture_mode FROM metadata.mirror_pairs"), "separate");
  assert.equal(sql("SELECT bool_and(pair_offer_at IS NULL AND cardinality(pair_snapshot_v1)=0) FROM metadata.agents"),"t");
  assert.equal(alpha79(), original);
  assert.throws(() => sql("UPDATE metadata.mirrors SET schedule_transfer='large' WHERE interval_minutes IS NULL"));
  assert.throws(() => sql("UPDATE metadata.mirrors SET schedule_transfer='invalid'"));
  assert.equal(
    sql(`SELECT (SELECT snapshot_connectors=ARRAY['postgresql'] FROM metadata.agents WHERE id='${ws}')
      AND (SELECT cardinality(snapshot_connectors)=0 FROM metadata.agents WHERE id='${legacy}')`),
    "t",
  );
  assert.equal(
    sql(`SELECT (SELECT dataset_id FROM metadata.catalog_tables WHERE id='${table}')='${ws}'
    AND (SELECT result->>'dataset_id' FROM metadata.command_receipts)='${ws}'
    AND (SELECT count(*) FROM metadata.calculation_jobs WHERE table_id='${table}')=1
    AND (SELECT revision FROM ${physical} WHERE id='${row}')=7
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='metadata' AND table_name='relationships' AND column_name IN ('mirror_parent_field','mirror_child_field') AND data_type='uuid')=2
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='metadata' AND table_name='mirrors' AND column_name='column_mapping' AND is_nullable='YES' AND data_type='jsonb')
    AND to_regclass('metadata.relationships') IS NOT NULL`),
    "t",
  );
  assert.equal(sql(`SELECT count(*)=6 AND bool_and(CASE WHEN c.name='active'
    THEN t.schedule_table IS NOT DISTINCT FROM m.table_id AND t.id<>m.table_id
    ELSE t.id=m.table_id AND t.schedule_table IS NULL END)
    FROM metadata.mirrors m JOIN metadata.access_tokens t ON t.id=m.token_id
    JOIN metadata.catalog_tables c ON c.id=m.table_id`), "t");
  // Exercise database quarantine without changing cluster roles or issuing a recovery token.
  const [quarantine, recovery] = readFileSync("ops/homelab/quarantine.sql", "utf8").split("WITH issued AS");
  assert(recovery && !/ALTER ROLE|COMMIT;/i.test(quarantine));
  sql(`INSERT INTO metadata.pair_snapshot_leases(pair_id,attempt,binding,expires_at)
    VALUES('${ws}',gen_random_uuid(),decode(repeat('ab',32),'hex'),now()+interval '20 seconds')`);
  sql(`INSERT INTO metadata.accounts(principal_id,username,password_hash,code_hash,code_until,otp_seed,otp_step,recovery_hashes,challenge,challenge_until)
    VALUES('${ws}','fixture','placeholder','fixture',now(),decode('abcd','hex'),1,ARRAY['fixture'],'{}',now())`);
  assert.equal(sql("SELECT EXISTS(SELECT FROM metadata.access_tokens WHERE revoked_at IS NULL)"), "t");
  sql(`${quarantine}
    DO $$ BEGIN
      IF EXISTS(SELECT FROM metadata.pair_snapshot_leases) THEN
        RAISE EXCEPTION 'Restore retained a snapshot lease';
      END IF;
      IF EXISTS(SELECT FROM metadata.access_tokens WHERE revoked_at IS NULL) OR
         EXISTS(SELECT FROM metadata.accounts WHERE password_hash IS NOT NULL
           OR code_hash IS NOT NULL OR code_until IS NOT NULL OR otp_seed IS NOT NULL
           OR otp_step IS NOT NULL OR passkey IS NOT NULL OR cardinality(recovery_hashes)>0
           OR challenge IS NOT NULL OR challenge_until IS NOT NULL) THEN
        RAISE EXCEPTION 'Restore retained account or token access';
      END IF;
    END $$;
    ROLLBACK;`);
  assert.equal(sql("SELECT count(*) FROM metadata.pair_snapshot_leases"), "1");
  console.log("Restore quarantine cleared account credentials, tokens and the shared snapshot lease.");
  console.log(
    "Schedule migration eligibility, populated v2 upgrade, failed v3 rollback, connector capability upgrade, backfill and repeat migration passed.",
  );
}
