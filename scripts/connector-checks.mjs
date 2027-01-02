import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { issueIdentity } from "./agent-pki.mjs";
import { mkdirSync, chmodSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

export function fixtures(tag, root, docker) {
  const pgHost = "arcavin-postgres-" + tag,
    host = "arcavin-mysql-" + tag,
    secret = randomUUID();
  const mysql = (q) =>
    docker(
      "exec",
      "-e",
      "MYSQL_PWD=" + secret,
      host,
      "mysql",
      "-uroot",
      "-e",
      q,
    );
  const table = (connector) => ({
    schema: connector === "mysql" ? "sample" : "main",
    table: "inventory",
  });
  const outbound = root + "/outbound/fixture.sqlite";
  const fileSql = (q) => {
    const file = new DatabaseSync(outbound);
    try {
      return q.startsWith("SELECT")
        ? file
            .prepare(q)
            .all()
            .map((r) => r.result)
            .join(",")
        : file.exec(q);
    } finally {
      file.close();
    }
  };
  async function setup() {
    mkdirSync(root + "/outbound", { recursive: true });
    fileSql(
      "CREATE TABLE prices(sku TEXT PRIMARY KEY CHECK(sku<>'C'),units INTEGER,note TEXT DEFAULT 'kept') STRICT; INSERT INTO prices(sku,units) VALUES('A',8),('B',9007199254740993);CREATE TABLE loose(id INTEGER PRIMARY KEY);",
    );
    const pg = issueIdentity(root, "pg", true, pgHost);
    docker(
      "run",
      "--rm",
      "-d",
      "--network",
      "arcavin-dev_default",
      "--name",
      pgHost,
      "-e",
      "POSTGRES_PASSWORD=" + randomUUID(),
      "-v",
      pg.dir + ":/fixture:ro",
      "postgres:17.7-bookworm",
      "bash",
      "-ec",
      "install -m 600 -o postgres /fixture/pg.key /tmp/pg.key; install -m 644 /fixture/pg.crt /tmp/pg.crt; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/pg.crt -c ssl_key_file=/tmp/pg.key",
    );
    for (let i = 0; i < 90; i++) {
      try {
        docker("exec", pgHost, "pg_isready", "-h127.0.0.1", "-U", "postgres");
        break;
      } catch {
        await delay(500);
      }
    }
    docker(
      "exec",
      pgHost,
      "psql",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "CREATE TABLE inventory(id uuid PRIMARY KEY,label text); INSERT INTO inventory VALUES(gen_random_uuid(),'sample'); CREATE USER reader PASSWORD '" +
        secret +
        "'; GRANT SELECT ON inventory TO reader; CREATE TABLE excluded(id uuid PRIMARY KEY); CREATE SCHEMA reports; GRANT USAGE ON SCHEMA reports TO reader; CREATE TABLE reports.legacy(id integer PRIMARY KEY); INSERT INTO reports.legacy VALUES (10),(2),(-5),(-10); CREATE TABLE reports.small(id smallint PRIMARY KEY); INSERT INTO reports.small VALUES(-32768),(32767); CREATE TABLE reports.stock(id bigint PRIMARY KEY,label text); INSERT INTO reports.stock VALUES(-3,'first'),(9007199254740993,NULL); CREATE TABLE reports.orders(id bigint PRIMARY KEY,private_id smallint REFERENCES reports.small(id),item_id bigint REFERENCES reports.stock(id));INSERT INTO reports.orders VALUES(5,NULL,-3); CREATE TABLE reports.unsupported(id text PRIMARY KEY); CREATE TABLE reports.writable(id uuid PRIMARY KEY); CREATE VIEW reports.summary AS SELECT * FROM inventory; DO $$ BEGIN FOR n IN 1..17 LOOP EXECUTE format('CREATE TABLE reports.asset_%s(id uuid PRIMARY KEY)',n); END LOOP; END $$; GRANT SELECT ON ALL TABLES IN SCHEMA reports TO reader; GRANT UPDATE ON reports.writable TO reader;",
    );
    const writerPassword = randomUUID();
    docker(
      "exec",
      pgHost,
      "psql",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "CREATE USER publisher PASSWORD '" +
        writerPassword +
        "'; CREATE SCHEMA outbound; GRANT USAGE ON SCHEMA outbound TO publisher; CREATE TABLE outbound.catalog(id uuid PRIMARY KEY, units smallint NOT NULL, display text, derived integer GENERATED ALWAYS AS (units+1) STORED); GRANT SELECT,INSERT ON outbound.catalog TO publisher; CREATE TABLE outbound.prices(sku text PRIMARY KEY, units integer); INSERT INTO outbound.prices VALUES ('B',5),('A',8); GRANT SELECT,INSERT,UPDATE ON outbound.prices TO publisher; CREATE TABLE publish_only(id integer PRIMARY KEY); GRANT SELECT,INSERT,DELETE ON publish_only TO publisher",
    );
    writeFileSync(root + "/agent/publisher.secret", writerPassword, {
      mode: 0o600,
    });
    writeFileSync(root + "/agent/invalid.secret", randomUUID(), { mode: 0o600 });
    const target = {
      alias: "catalog",
      host: pgHost,
      port: 5432,
      username: "publisher",
      database: "postgres",
      password_file: "/agent/publisher.secret",
      ca_file: "/agent/ca.crt",
      table: { schema: "outbound", table: "catalog" },
      insert: true,
      update: false,
    };
    writeFileSync(
      root + "/agent/targets.json",
      JSON.stringify([
        {
          connector: "sqlite",
          alias: "file-prices",
          database_file: "/outbound/fixture.sqlite",
          table: { schema: "main", table: "prices" },
          pilot: true,
          insert: true,
          update: true,
        },
        {
          connector: "sqlite",
          alias: "loose",
          database_file: "/outbound/fixture.sqlite",
          table: { schema: "main", table: "loose" },
          insert: true,
          update: false,
        },
        {
          ...target,
          connector: "mysql",
          alias: "network-prices",
          host,
          port: 3306,
          database: "outbound",
          table: { schema: "outbound", table: "prices" },
          pilot: true,
          update: true,
        },
        {
          ...target,
          connector: "mysql",
          alias: "wrong-db",
          host,
          port: 3306,
          database: "outbound",
          table: { schema: "outbound", table: "other" },
          pilot: true,
          update: true,
        },
        target,
        {
          ...target,
          alias: "prices",
          pilot: true,
          table: { schema: "outbound", table: "prices" },
          update: true,
        },
        { ...target, alias: "second" },
        {
          ...target,
          alias: "delete-grant",
          table: { schema: "public", table: "publish_only" },
        },
        { ...target, alias: "excess", update: true },
        {
          ...target,
          alias: "bad-login",
          password_file: "/agent/invalid.secret",
        },
      ]),
    );
    const sqlite = new DatabaseSync(root + "/agent/sample.sqlite");
    const data =
      "INSERT INTO inventory VALUES (-3,'first'),(9007199254740993,NULL); CREATE TABLE no_key(label TEXT);CREATE TABLE orders(id INTEGER PRIMARY KEY,item_id BIGINT,FOREIGN KEY(item_id) REFERENCES inventory(id));INSERT INTO orders VALUES(5,-3);";
    sqlite.exec(
      "CREATE TABLE inventory(id INTEGER PRIMARY KEY,label TEXT);" + data,
    );
    sqlite.close();
    const { dir } = issueIdentity(root, "mysql", true, host);
    // Disposable fixture in a private test directory, readable by the DB container UID.
    chmodSync(dir, 0o755);
    chmodSync(dir + "/mysql.key", 0o644);
    docker(
      "run",
      "--rm",
      "-d",
      "--network",
      "arcavin-dev_default",
      "--name",
      host,
      "-e",
      "MYSQL_ROOT_PASSWORD=" + secret,
      "-v",
      dir + ":/fixture:ro",
      "--tmpfs",
      "/var/lib/mysql:rw,nosuid,nodev,size=768m",
      "mysql:8.4",
      "--ssl-ca=/fixture/ca.crt",
      "--ssl-cert=/fixture/mysql.crt",
      "--ssl-key=/fixture/mysql.key",
      "--require-secure-transport=ON",
    );
    for (let i = 0; i < 90; i++) {
      try {
        docker(
          "exec",
          "-e",
          "MYSQL_PWD=" + secret,
          host,
          "mysql",
          "-h127.0.0.1",
          "-uroot",
          "-e",
          "SELECT 1",
        );
        break;
      } catch {
        await delay(500);
      }
    }
    mysql(
      "CREATE DATABASE sample; USE sample; CREATE TABLE inventory(id BIGINT PRIMARY KEY,label TEXT) ENGINE=InnoDB;" +
        data +
        "CREATE USER 'reader'@'%' IDENTIFIED BY '" +
        secret +
        "'; GRANT SELECT ON sample.* TO 'reader'@'%';",
    );
    writeFileSync(
      root + "/agent/sample.url",
      "mysql://reader:" + secret + "@" + host + "/sample?ssl-ca=/agent/ca.crt",
      { mode: 0o600 },
    );
    writeFileSync(
      root + "/agent/untrusted.url",
      "mysql://reader:" + secret + "@" + host + "/sample",
      { mode: 0o600 },
    );
    writeFileSync(root + "/agent/reader.secret", secret + "\n", {
      mode: 0o600,
    });
    mysql(
      "CREATE DATABASE outbound; CREATE TABLE outbound.prices(sku VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PRIMARY KEY CHECK(sku<>'C'),units BIGINT,note TEXT) ENGINE=InnoDB; INSERT INTO outbound.prices VALUES ('A',8,'kept'),('B',9007199254740993,'kept'); CREATE USER 'publisher'@'%' IDENTIFIED BY '" +
        writerPassword +
        "' REQUIRE SSL; GRANT SELECT,INSERT,UPDATE ON outbound.prices TO 'publisher'@'%'",
    );
    const configs = ["mysql", "sqlite"].map((connector) => ({
      connector,
      name: connector,
      tables: [
        table(connector),
        { ...table(connector), table: "no_key" },
        { ...table(connector), table: "orders" },
      ],
      ...(connector === "mysql"
        ? { database_url_file: "/agent/sample.url" }
        : { database_file: "/agent/sample.sqlite" }),
    }));
    return [
      ...configs,
      { ...configs[1], name: "mismatch" },
      {
        ...configs[0],
        name: "untrusted",
        database_url_file: "/agent/untrusted.url",
      },
      {
        ...configs[1],
        name: "missing-file",
        database_file: "/agent/absent.sqlite",
      },
    ];
  }
  async function check({
    freeze,
    sql,
    view,
    request,
    owner,
    path,
    agent_id,
    db,
    enqueue,
    result,
    read,
  }) {
    const destinationPath = path + "/destinations";
    let targets = [];
    for (let i = 0; i < 35; i++) {
      targets = await request(destinationPath, owner);
      if (targets.some((t) => t.offer.verified)) break;
      await delay(300);
    }
    assert.equal(
      targets.filter((t) => t.offer.verified).length,
      5,
      JSON.stringify(targets.map((t) => [t.offer.alias, t.offer.verified])),
    );
    const target = targets.find((t) => t.offer.alias === "catalog");
    assert(
      target.offer.verified && !target.allow_insert && !target.allow_update,
    );
    assert(!JSON.stringify(targets).includes("publisher"));
    assert(!JSON.stringify(targets).includes(pgHost));
    const change = (row, insert, update, status) =>
      request(destinationPath + "/" + row.id, owner, status, "PATCH", {
        expected_version: row.version,
        allow_insert: insert,
        allow_update: update,
      });
    await change(target, false, true, 403);
    await change(
      targets.find((t) => t.offer.alias === "bad-login"),
      true,
      false,
      403,
    );
    await change(target, true, false, 200);
    await change(target, false, false, 409);
    const approved = (await request(destinationPath, owner)).find(
      (t) => t.id === target.id,
    );
    assert(approved.allow_insert);
    const second = targets.find((t) => t.offer.alias === "second");
    await change(second, true, false, 200);
    const other = (await request(destinationPath, owner)).find(
      (t) => t.id === second.id,
    );
    const prices = targets.find((t) => t.offer.alias === "prices");
    await change(prices, true, true, 200);
    const both = (await request(destinationPath, owner)).find(
      (t) => t.id === prices.id,
    );
    const extra = [];
    for (const alias of ["file-prices", "network-prices"]) {
      const row = targets.find((t) => t.offer.alias === alias);
      await change(row, true, true, 200);
      const destination = (await request(destinationPath, owner)).find(
        (t) => t.id === row.id,
      );
      const isFile = alias === "file-prices";
      assert.equal(destination.offer.connector, isFile ? "sqlite" : "mysql");
      assert(!JSON.stringify(destination).includes("fixture.sqlite"));
      extra.push({
        destination,
        modify: () =>
          isFile
            ? fileSql("UPDATE prices SET units=9 WHERE sku='A'")
            : mysql("UPDATE outbound.prices SET units=9 WHERE sku='A'"),
        values: () =>
          isFile
            ? fileSql(
                "SELECT sku||':'||coalesce(units,'null')||':'||note AS result FROM prices ORDER BY sku",
              )
            : mysql(
                "SELECT GROUP_CONCAT(CONCAT(sku,':',COALESCE(units,'null'),':',COALESCE(note,'kept')) ORDER BY sku) FROM outbound.prices",
              )
                .trim()
                .split("\n")
                .at(-1),
      });
    }
    await (
      await import("./mapping-checks.mjs")
    ).mappingChecks({
      extra,
      freeze,
      expire: () =>
        docker(
          "run",
          "--rm",
          "--network",
          "arcavin-dev_default",
          "-e",
          "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" +
            db,
          "--entrypoint",
          "/usr/local/bin/arcavin-worker",
          process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
          "--automation-once",
        ),
      targetSql: (query) =>
        docker(
          "exec",
          pgHost,
          "psql",
          "-U",
          "postgres",
          "-v",
          "ON_ERROR_STOP=1",
          "-Atc",
          query,
        ).trim(),
      sql,
      view,
      approved,
      other,
      both,
      path,
      owner,
      request,
      change,
    });
    assert.equal(
      docker(
        "exec",
        pgHost,
        "psql",
        "-U",
        "postgres",
        "-Atc",
        "SELECT sku,units FROM outbound.prices ORDER BY sku",
      ).trim(),
      "A|\nB|5\nC|32767",
    );
    assert.equal(
      docker(
        "exec",
        pgHost,
        "psql",
        "-U",
        "postgres",
        "-Atc",
        "SELECT count(*) FROM outbound.catalog",
      ).trim(),
      "0",
    );
    console.log(
      "Destination credentials, permission ceiling, approval, stale version and revocation passed.",
    );
    const postgres = (await request(path + "/sources", owner)).find(
      (s) => s.local_name === "reportsdb",
    );
    assert.equal(postgres.registration, "advertised");
    const firstPage = await result(await enqueue(postgres.id));
    assert.equal(firstPage.kind, "discovery", JSON.stringify(firstPage));
    assert.equal(firstPage.tables.length, 16);
    const rest = await result(
      await enqueue(postgres.id, {
        operation: "discover_more",
        after: firstPage.next_table,
      }),
    );
    assert.equal(rest.kind, "discovery");
    assert(!rest.next_table);
    const tables = [...firstPage.tables, ...rest.tables];
    assert.equal(new Set(tables.map((t) => t.table.table)).size, 23);
    assert.equal(tables[0].table.schema, "public");
    assert.equal(tables.at(-1).table.table, "unsupported");
    assert.equal(tables.at(-1).readable, false);
    assert(
      !tables.some((t) =>
        ["excluded", "summary", "writable"].includes(t.table.table),
      ),
    );
    for (const operation of [
      read(1, null, { schema: "private", table: "stock" }),
      {
        operation: "discover_more",
        after: { schema: "private", table: "stock" },
      },
    ])
      assert.equal(
        (await result(await enqueue(postgres.id, operation))).code,
        "source_denied",
      );
    const rows = await result(await enqueue(postgres.id, read()));
    assert.equal(rows.kind, "records", JSON.stringify(rows));
    assert.equal(rows.rows[0].label, "sample");
    const advertised = (await request(path + "/sources", owner)).find(
      (s) => s.local_name === "countsdb",
    );
    assert.equal(advertised.registration, "advertised");
    assert.equal(
      (await result(await enqueue(advertised.id))).tables[0].readable,
      true,
    );
    assert.equal(
      (
        await result(
          await enqueue(advertised.id, read(1, null, table("mysql"))),
        )
      ).rows[0].id,
      "-3",
    );
    const register = (connector, local_name = connector) =>
      request(path + "/sources", owner, 200, "POST", {
        connector,
        agent_id,
        local_name,
        name: local_name,
      });
    const ask = async (id, op) => result(await enqueue(id, op));
    assert.equal(
      (await ask(await register("mysql", "mismatch"))).code,
      "source_denied",
    );
    assert.equal(
      (await ask(await register("mysql", "untrusted"))).code,
      "source_unavailable",
    );
    assert.equal(
      (await ask(await register("sqlite", "missing-file"))).code,
      "source_unavailable",
    );
    for (const [name, expected] of [
      ["legacy", ["-10", "-5", "2", "10"]],
      ["small", ["-32768", "32767"]],
    ]) {
      const target = tables.find((t) => t.table.table === name);
      assert(target.readable);
      const first = await ask(postgres.id, read(1, null, target.table));
      assert(first.next_cursor);
      const last = await ask(
        postgres.id,
        read(10, first.next_cursor, target.table),
      );
      assert.deepEqual(
        [...first.rows, ...last.rows].map((r) => r.id),
        expected,
      );
      assert.equal(
        (await ask(postgres.id, read(1, randomUUID(), target.table))).code,
        "source_denied",
      );
    }
    for (const connector of ["postgresql", "sqlite", "mysql"]) {
      const pg = connector === "postgresql";
      const id = pg ? postgres.id : await register(connector),
        ref = pg ? { schema: "reports", table: "stock" } : table(connector);
      if (!pg) {
        const discovery = await ask(id);
        assert.equal(discovery.kind, "discovery", JSON.stringify(discovery));
        assert.deepEqual(
          discovery.tables.map((t) => t.readable),
          [true, false, true],
        );
        assert.equal(
          (await ask(id, read(1, null, { ...ref, table: "private" }))).code,
          "source_denied",
        );
        assert.equal(
          (await ask(id, read(1, null, { ...ref, table: "no_key" }))).code,
          "unsupported_schema",
        );
      }
      const tick = () => {
        docker(
          "run",
          "--rm",
          "--network",
          "arcavin-dev_default",
          "-e",
          "DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/" +
            db,
          "--entrypoint",
          "/usr/local/bin/arcavin-worker",
          process.env.ARCAVIN_TEST_IMAGE ?? "arcavin-dev-api",
          "--sync-once",
        );
      };
      const child = { schema: ref.schema, table: "orders" };
      const job = await enqueue(id, {
        operation: "relationships",
        tables: [ref, child],
      });
      const inventory = await result(job);
      assert.equal(inventory.kind, "relationships", JSON.stringify(inventory));
      assert.deepEqual(inventory.foreign_keys, [
        { child, child_column: "item_id", parent: ref, parent_column: "id" },
      ]);
      assert.equal(
        (
          await ask(id, {
            operation: "relationships",
            tables: [ref, { schema: "private", table: "orders" }],
          })
        ).code,
        "source_denied",
      );
      if (pg) {
        const body = {
          request_id: randomUUID(),
          source_id: id,
          discovery_id: job.id,
          incremental: true,
          tables: inventory.tables.map((t) => ({
            name: "Imported " + t.table.table,
            source_table: t.table,
            columns: t.columns.map((source) => ({ source, name: source.name })),
          })),
          relationships: inventory.foreign_keys,
        };
        const batch = (b, status = 200) =>
          request(path + "/mirrors/batch", owner, status, "POST", b);
        await batch(
          {
            ...body,
            relationships: [
              { ...inventory.foreign_keys[0], child_column: "id" },
            ],
          },
          400,
        );
        const missing = structuredClone(body);
        missing.tables[1].columns.pop();
        await batch(missing, 400);
        const created = await batch(body);
        assert.deepEqual(await batch(body), created);
        const [p, c] = created.table_ids,
          [edge] = created.relationship_ids;
        const graph = await request(path + "/relationships/graph", owner);
        assert(
          graph.relationships.some(
            (r) =>
              r.id === edge && r.mirror_child_field && r.mirror_parent_field,
          ),
        );
        const drain = async () => {
          for (let i = 0; i < 45; i++) {
            tick();
            const jobs = await Promise.all(
              [p, c].map((t) =>
                request(path + "/tables/" + t + "/sync/runs", owner),
              ),
            );
            if (jobs.every((r) => r[0]?.state === "published")) return;
            assert(
              !jobs.some((r) => r[0]?.state === "failed"),
              JSON.stringify(jobs),
            );
            await delay(120);
          }
          throw Error("Batch did not publish");
        };
        await drain();
        const ids = async (t) =>
          (
            await request(path + "/tables/" + t + "/records", owner)
          ).records.map((r) => r.id);
        const [first, second] = await ids(p),
          [order] = await ids(c);
        const query = async (record_id, direction) =>
          (
            await request(
              path + "/relationships/" + edge + "/query",
              owner,
              200,
              "POST",
              { record_id, direction },
            )
          ).records.map((r) => r.id);
        const parentPath = path + "/tables/" + p;
        const current = await request(parentPath, owner);
        const reportView = await request(path + "/views", owner, 200, "POST", {
          request_id: randomUUID(), table_id:c, name:"Orders by item", expected_version:0,
          layout:{hidden:[],filters:[],sorts:[]},
        });
        const reportParent = async () => {
          const url=path+"/views/"+reportView.id+"?parent_relationship="+edge+"&group_by="+current.fields[0].id;
          const report=(await request(url,owner)).grouped;
          assert.equal(report.groups.length,1);
          assert.equal(report.groups[0].records,1);
          return report.groups[0].parent_record;
        };
        assert.equal(await reportParent(),first);
        const updated = await request(
          parentPath + "/fields",
          owner,
          201,
          "POST",
          {
            request_id: randomUUID(),
            expected_version: current.version,
            name: "Order count",
            kind: "count",
            related: { relationship_id: edge, children: true },
          },
        );
        const countId = updated.fields.find((f) => f.name === "Order count").id;
        const count = async (record) =>
          (await request(parentPath + "/records/" + record, owner)).values[
            countId
          ];
        assert.equal(await count(first), "1");
        assert.equal(await count(second), "0");
        assert.deepEqual(await query(first, "children"), [order]);
        assert.deepEqual(await query(order, "parent"), [first]);
        await request(
          path + "/relationships/" + edge + "/links",
          owner,
          403,
          "POST",
          {
            request_id: randomUUID(),
            parent_record: second,
            child_record: order,
          },
        );
        docker(
          "exec",
          pgHost,
          "psql",
          "-U",
          "postgres",
          "-c",
          "UPDATE reports.orders SET item_id=9007199254740993",
        );
        await request(path + "/tables/" + c + "/sync", owner, 200, "POST", {
          request_id: randomUUID(),
        });
        await drain();
        assert.deepEqual(await query(order, "parent"), [second]);
        assert.equal(await reportParent(),second);
        console.log("Parent report followed published mirror key changes.");
        assert.equal(await count(first), "0");
        assert.equal(await count(second), "1");
        console.log(
          "Atomic batch, replay, discovery, read-only navigation and FK change passed.",
        );
      }
      const first = await ask(id, read(1, null, ref));
      assert.equal(first.kind, "records", JSON.stringify(first));
      assert.equal(first.rows[0].id, "-3");
      assert(first.next_cursor);
      const last = await ask(id, read(1, first.next_cursor, ref));
      assert.deepEqual(last.rows, [{ id: "9007199254740993", label: null }]);
      assert.equal(last.next_cursor, null);
      const mutate = (update) => {
        if (connector === "sqlite") {
          const local = new DatabaseSync(root + "/agent/sample.sqlite");
          local.exec(update);
          local.close();
        } else if (pg)
          docker(
            "exec",
            pgHost,
            "psql",
            "-U",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            update.replaceAll("inventory", "reports.stock"),
          );
        else mysql("USE sample;" + update);
      };
      const original = (pg ? tables : (await ask(id)).tables).find(
        (t) => t.table.table === ref.table,
      );
      const columns = original.columns.map((source) => ({
        source,
        name: source.primary_key ? "External ID" : "Item name",
      }));
      mutate(
        "ALTER TABLE inventory ADD COLUMN private_note TEXT; UPDATE inventory SET private_note='" +
          "x".repeat(4500) +
          "'",
      );
      const preview = {
        ...read(2, null, ref),
        columns: columns.map((c) => c.source),
      };
      const sample = await ask(id, preview);
      assert.equal(sample.kind, "records", JSON.stringify(sample));
      assert.deepEqual(sample.rows, [...first.rows, ...last.rows]);
      mutate(
        "ALTER TABLE inventory ADD COLUMN binary_data " +
          (pg ? "bytea" : "BLOB"),
      );
      assert.equal(
        (await ask(id, read(1, null, ref))).code,
        "unsupported_schema",
      );
      const partial = (
        await ask(
          id,
          pg
            ? { operation: "discover_more", after: firstPage.next_table }
            : undefined,
        )
      ).tables.find((t) => t.table.table === ref.table);
      assert.deepEqual(partial.unsupported_columns, ["binary_data"]);
      assert.equal(
        (await ask(id, { ...preview, columns: partial.columns })).code,
        "unsupported_schema",
      );
      const drift = preview.columns.map((c) => ({
        ...c,
        name: c.primary_key ? c.name : "removed_field",
      }));
      assert.equal(
        (await ask(id, { ...preview, columns: drift })).code,
        "unsupported_schema",
      );
      const mirror = await request(path + "/mirrors", owner, 200, "POST", {
        request_id: randomUUID(),
        name: connector + " inventory",
        columns,
        incremental: true,
        source_id: id,
        source_table: ref,
      });
      const route = path + "/tables/" + mirror.id;
      let previous;
      for (let pass = 0; pass < 2; pass++) {
        if (pass) {
          const update = "UPDATE inventory SET label='changed' WHERE id=-3";
          mutate(
            update +
              "; UPDATE inventory SET private_note='different' WHERE id>0",
          );
        }
        const run = await request(route + "/sync", owner, 200, "POST", {
          request_id: randomUUID(),
        });
        for (let i = 0; i < 30; i++) {
          tick();
          const current = (await request(route + "/sync/runs", owner)).find(
            (r) => r.id === run.id,
          );
          assert.notEqual(current.state, "failed", JSON.stringify(current));
          if (current.state === "published") break;
          await delay(150);
        }
        assert.equal(
          (await request(route, owner)).mirror.published_run_id,
          run.id,
        );
        const stats = (await request(route + "/sync/runs", owner)).find(
          (r) => r.id === run.id,
        );
        assert.equal(stats.incremental, true);
        assert.equal(stats.inserted_count, pass ? 0 : 2);
        assert.equal(stats.updated_count, pass ? 1 : 0);
        assert.equal(stats.unchanged_count, pass ? 1 : 0);
        const rows = (await request(route + "/records", owner)).records;
        const fields = (await request(route, owner)).fields;
        assert.deepEqual(
          fields.map((f) => [f.source_column, f.name]),
          [
            ["id", "External ID"],
            ["label", "Item name"],
          ],
        );
        assert.equal(rows[1].revision, 1);
        assert.equal(rows.length, 2);
        assert(
          Object.values(rows[0].values).includes(pass ? "changed" : "first"),
        );
        assert(Object.values(rows[1].values).includes("9007199254740993"));
        if (previous)
          assert.deepEqual(
            rows.map((r) => r.id),
            previous,
          );
        previous = rows.map((r) => r.id);
      }
      mutate(
        "ALTER TABLE inventory ADD COLUMN category TEXT; UPDATE inventory SET category='Hardware'",
      );
      const schemaPath = route + "/sync/schema";
      const base = await request(schemaPath, owner);
      assert.deepEqual(base.schema.columns, preview.columns);
      const initial = await request(route, owner);
      const local = await request(route + "/fields", owner, 201, "POST", {
        request_id: randomUUID(),
        expected_version: initial.version,
        name: "Local note",
        kind: "text",
      });
      const note = local.fields.at(-1).id;
      const firstRow = await request(route + "/records/" + previous[0], owner);
      await request(route + "/records/" + previous[0], owner, 200, "PATCH", {
        request_id: randomUUID(),
        expected_revision: firstRow.revision,
        values: { [note]: "Keep this note" },
      });
      const before = await request(route, owner);
      const review = await enqueue(id, {
        operation: "relationships",
        tables: [ref],
      });
      const inspected = await result(review);
      assert.equal(inspected.kind, "relationships", JSON.stringify(inspected));
      const extra = inspected.tables[0].columns.find(
        (c) => c.name === "category",
      );
      assert(extra);
      const change = {
        request_id: randomUUID(),
        discovery_id: review.id,
        expected_table_version: before.version,
        expected_version: before.mirror.version,
        columns: [
          columns[0],
          { ...columns[1], name: "Product" },
          { source: extra, name: "Category" },
        ],
        relationships: [],
      };
      const evolve = (body, status = 200) =>
        request(schemaPath, owner, status, "POST", body);
      await evolve(
        { ...change, columns: [columns[0], change.columns[2]] },
        400,
      );
      await evolve({ ...change, expected_version: 0 }, 409);
      await evolve(
        {
          ...change,
          columns: [
            ...columns,
            { source: { ...extra, name: "fake" }, name: "Fake" },
          ],
        },
        400,
      );
      await evolve(
        {
          ...change,
          columns: [...columns, { source: extra, name: "Local note" }],
        },
        400,
      );
      const next = await evolve(change);
      assert.deepEqual(await evolve(change), next);
      assert.equal(next.version, before.mirror.version + 1);
      assert.equal(next.incremental, true);
      await evolve({ ...change, request_id: randomUUID() }, 409);
      const published = async (where) => {
        for (let i = 0; i < 35; i++) {
          tick();
          const [run] = await request(where + "/sync/runs", owner);
          if (run.state === "published") return run;
          assert.notEqual(run.state, "failed", JSON.stringify(run));
          await delay(140);
        }
        throw Error("No publication after mirror change");
      };
      assert.equal((await published(route)).incremental, false);
      const after = await request(route, owner);
      assert.deepEqual(
        after.fields.slice(0, 3).map((f) => f.id),
        before.fields.map((f) => f.id),
      );
      assert.deepEqual(
        after.fields.map((f) => f.name),
        ["External ID", "Product", "Local note", "Category"],
      );
      const updatedRows = (await request(route + "/records", owner)).records;
      assert.deepEqual(
        updatedRows.map((r) => r.id),
        previous,
      );
      assert(
        updatedRows.every((r) => r.values[after.fields[3].id] === "Hardware"),
      );
      await request(route + "/sync", owner, 200, "POST", {
        request_id: randomUUID(),
      });
      assert.equal((await published(route)).unchanged_count, 2);
      if (connector === "sqlite") {
        const orders = await request(path + "/mirrors", owner, 200, "POST", {
          request_id: randomUUID(),
          source_id: id,
          source_table: child,
          name: "Stock orders",
        });
        const ordersPath = path + "/tables/" + orders.id;
        await request(ordersPath + "/sync", owner, 200, "POST", {
          request_id: randomUUID(),
        });
        await published(ordersPath);
        const pair = await enqueue(id, {
          operation: "relationships",
          tables: [ref, child],
        });
        const paired = await result(pair);
        const link = {
          ...change,
          request_id: randomUUID(),
          discovery_id: pair.id,
          expected_table_version: after.version,
          expected_version: after.mirror.version,
          peer_id: orders.id,
          relationships: paired.foreign_keys,
        };
        await evolve(link);
        assert.deepEqual((await request(schemaPath, owner)).links, [
          { parent: mirror.id, child: orders.id, child_column: "item_id" },
        ]);
        await evolve({ ...link, request_id: randomUUID() }, 409);
        const quality = () => request(ordersPath + "/sync/quality", owner);
        const [matched] = (await quality()).links;
        assert.equal(matched.parent, mirror.id);
        assert.equal(matched.unmatched, 0);
        mutate(
          "PRAGMA foreign_keys=OFF; INSERT INTO orders VALUES (6, 999), (7, NULL)",
        );
        await request(ordersPath + "/sync", owner, 200, "POST", {
          request_id: randomUUID(),
        });
        await published(ordersPath);
        const [broken] = (await quality()).links;
        assert.equal(broken.empty, 1);
        assert.equal(broken.unmatched, 1);
        const graph = await request(path + "/relationships/graph", owner);
        assert(
          graph.relationships.some(
            (r) =>
              r.child_table === orders.id &&
              r.parent_table === mirror.id &&
              r.mirror_child_field,
          ),
        );
      }
      console.log(
        connector +
          " additive mapping, replay, backfill and incremental resume passed.",
      );
      assert.equal(updatedRows[0].values[note], "Keep this note");
      if (pg) {
        mutate(
          "ALTER TABLE inventory RENAME COLUMN category TO removed_category",
        );
        const driftJob = await enqueue(id, {
          operation: "relationships",
          tables: [ref],
        });
        await result(driftJob);
        await evolve(
          {
            ...change,
            request_id: randomUUID(),
            discovery_id: driftJob.id,
            expected_table_version: after.version,
            expected_version: next.version,
          },
          409,
        );
        const kept = await request(route + "/records/" + previous[0], owner);
        assert.equal(kept.values[note], "Keep this note");
        assert.equal(kept.values[after.fields[3].id], "Hardware");
      }
      if (connector === "mysql") {
        mysql("GRANT UPDATE ON sample.* TO 'reader'@'%'");
        assert.equal((await ask(id)).code, "source_denied");
      }
      console.log(
        connector +
          " discovery, keyset pages, access boundaries and two mirror publications passed.",
      );
    }
  }
  const settings = [
    "ARCAVIN_DESTINATIONS_FILE=/agent/targets.json",
    "ARCAVIN_AUTO_REGISTER_SOURCES=true",
    "ARCAVIN_SOURCE_REPORTSDB_TYPE=postgresql",
    "ARCAVIN_SOURCE_REPORTSDB_HOST=" + pgHost,
    "ARCAVIN_SOURCE_REPORTSDB_DATABASE=postgres",
    "ARCAVIN_SOURCE_REPORTSDB_USERNAME=reader",
    "ARCAVIN_SOURCE_REPORTSDB_PASSWORD_FILE=/agent/reader.secret",
    "ARCAVIN_SOURCE_REPORTSDB_CA_FILE=/agent/ca.crt",
    "ARCAVIN_SOURCE_REPORTSDB_SCHEMAS=reports,public",
    "ARCAVIN_SOURCE_COUNTSDB_TYPE=mysql",
    "ARCAVIN_SOURCE_COUNTSDB_HOST=" + host,
    "ARCAVIN_SOURCE_COUNTSDB_DATABASE=sample",
    "ARCAVIN_SOURCE_COUNTSDB_USERNAME=reader",
    "ARCAVIN_SOURCE_COUNTSDB_PASSWORD_FILE=/agent/reader.secret",
    "ARCAVIN_SOURCE_COUNTSDB_CA_FILE=/agent/ca.crt",
    "ARCAVIN_SOURCE_COUNTSDB_SCHEMAS=sample",
  ];
  return { setup, check, host, pgHost, settings, mysql };
}
