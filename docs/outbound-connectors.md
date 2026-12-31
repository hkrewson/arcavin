# MySQL and SQLite publishing pilots

Use disposable targets. Publication commits real changes and offers no undo. Deploy the server, gateway and worker before the agent. Migration 35 is sufficient. Keep the new destinations disabled on older builds. Existing PostgreSQL entries may omit `connector`.

## Configure one table

Add the relevant entry to the [agent destination file](destinations.md). Each alias must be unique across sources and destinations. Leave `pilot` false for discovery and comparison. Enabling it requires a restart and fresh permission review.

```json
[
  {
    "connector": "mysql",
    "alias": "network-prices",
    "host": "db.internal",
    "port": 3306,
    "database": "outbound",
    "username": "publisher",
    "password_file": "/agent/publisher.secret",
    "ca_file": "/agent/ca.crt",
    "table": { "schema": "outbound", "table": "prices" },
    "insert": true,
    "update": true,
    "pilot": false
  },
  {
    "connector": "sqlite",
    "alias": "file-prices",
    "database_file": "/outbound/report.sqlite",
    "table": { "schema": "main", "table": "prices" },
    "insert": true,
    "update": true,
    "pilot": false
  }
]
```

### MySQL

Use MySQL 8.4 with verified TLS, a matching hostname and an InnoDB base table. The schema must match the database. Give a dedicated login SELECT and exactly the configured INSERT and UPDATE rights on this table. Additional grants, roles and grant options can prevent verification. Keep credentials and the trusted CA on the agent.

Map signed SMALLINT, INT, BIGINT, DATE and utf8mb4 VARCHAR or TEXT family columns. Use a binary collation for text keys. The agent compares exact keys, rejects aliases returned by a different collation and uses strict SQL mode. Avoid automatic updates, triggers, cascading side effects and custom defaults. Have a database administrator inspect them separately. A restricted login can miss triggers in the catalog. Column fingerprints do not cover every constraint or server setting.

Use one canonical hostname and a single writable server. Writes and recovery share a session lock on that server. Writes also lock matching rows within the transaction. Coordination does not extend across independent servers.

### SQLite

Mount a dedicated local directory read-write on the agent, for example `./publish:/outbound:rw`. Keep the agent configuration and inbound mounts read-only. Use an existing single-link regular file directly under `/outbound` with a `.sqlite` extension. Avoid symlinks, network shares, source databases and external file rotation. A missing or invalid file can prevent startup. Directory access allows journal creation and gives the process filesystem access to the entire database. Reserve this directory for trusted pilot files and restrict other writers.

Use a STRICT main table with TEXT, INT or INTEGER columns, durable journaling and no triggers. Writes and recovery use BEGIN IMMEDIATE. Recovery switches to query-only after reserving the writer slot. A busy writer can block a check. File identity and table definition changes require review. Back up the destination independently using a consistent database backup.

## Review and recover

In **Sources → Destinations**, check the agent, engine and table. Approve only required operations and configure a [field mapping](publish-mappings.md) with a single supplied text or signed integer primary key. Keep generated fields unmapped. Review the entire comparison, approve it and choose **Publish changes**. Check the destination again before confirming. Each plan covers at most 100 keys. Deletes and scheduled publication are unavailable.

The agent checks the schema and original mapped values, applies the approved changes in one transaction, reads them back before commit and checks again on a fresh connection. If the result is uncertain, use [delivery recovery](delivery-recovery.md) before another attempt. Keep the same agent, path or endpoint and permissions available. A warehouse restore cannot roll back the external database.

Run `npm run test:connectors` with disposable fixtures. It tests permission checks, stale values, rollback, preservation of unrelated data, inserts, updates and recovery after a missing receipt. See the [MySQL confirmation](evidence/p4-10/MySQL.png) and [SQLite confirmation](evidence/p4-10/SQLite.png) with simulated data.
