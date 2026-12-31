# MySQL and SQLite sources · P2-08

Use [automatic registration and schema discovery](agents.md) for environment-defined connections. For manual registration, open **Sources → Connections → Add connection**. Choose the database type and enrolled agent, then enter a display name and the local alias. Use **Test connection** to discover allowed tables. Choose a readable table under **Import tables**, create a mirror and run its first sync. Inspect the published run and row count before enabling a schedule.

Migration 17 assigns existing sources to PostgreSQL. Existing agent configurations and API requests that omit `connector` continue to select PostgreSQL. Upgrade the server, gateway and agent together before using the new types. The agent checks the combination of alias and driver. Create a separate alias and mirror for a different physical source. Reusing an alias with different data can attach annotations to unrelated rows.

## Host configuration

Add entries like these to the enrolled agent's `sources` array, then restart the agent. Keep the URL file and database on that host. The server accepts only the connector, agent ID, display name and alias.

```json
[
  {
    "name": "stock",
    "connector": "mysql",
    "database_url_file": "/agent/stock.url",
    "tables": [{ "schema": "inventory", "table": "items" }]
  },
  {
    "name": "local-catalog",
    "connector": "sqlite",
    "database_file": "/data/catalog.sqlite",
    "tables": [{ "schema": "main", "table": "items" }]
  }
]
```

### MySQL

Use a dedicated login with a direct SELECT grant on each allowed InnoDB table. The agent rejects grants beyond SELECT and USAGE, including roles and grant options. Use an agent-readable private file containing a URL of the form `mysql://reader:<encoded-password>@db.internal:3306/inventory?ssl-ca=/agent/db-ca.crt`. Use the server certificate's DNS name and mount its trust chain. The agent requires verified TLS and sets UTC, repeatable read and read-only transaction mode. The integration fixture uses MySQL 8.4.

Use one signed integer primary key. Unsigned integers up to INT also fit. BIGINT UNSIGNED is supported as a non-key decimal. Integer and DECIMAL values use exact managed decimal fields within the [warehouse limits](inward-sync.md). Character, text, date/time, JSON, ENUM and SET values become text. TINYINT remains numeric.

### SQLite

Use an absolute path to a local file and the `main` schema. Mount a dedicated directory read-only, for example `/srv/catalog:/data:ro` on the agent container. Open a consistent local backup if sharing the live database and its journal files is unsuitable. For WAL databases, the agent needs the corresponding readable sidecars when present. Never copy the main file alone during writes. The agent opens without creation, enables query-only mode and disables trusted schema execution.

Use an INTEGER PRIMARY KEY or a non-null integer primary key. Declared integer fields must contain integers and text fields must contain text. DATE, DATETIME and TIMESTAMP declarations accept text values. Unexpected storage classes fail the read. Binary, floating-point, generated and mixed numeric fields are outside this initial mapping. Unsupported tables can appear as unreadable in discovery.

## Identity and consistency

The integer key remains visible as a source field. Arcavin encodes its signed 64-bit value in order into a stable internal UUID. Treat `next_cursor` as opaque and pass it back unchanged. A source that reuses deleted key values also reuses record identity. Use stable keys for annotated data.

Each complete snapshot reads metadata and rows within one transaction. For these drivers, the marker identifies an extraction and capture time comes from the agent clock. It cannot resume a database change stream. Standard runs accept 1,000 rows and a 512 KiB result. [Opt-in full snapshots](mysql-sqlite-snapshots.md) accept 10,002 rows and 10,000,000 encoded row bytes. Both paths limit each cell to 4,096 bytes. Failed imports retain the previous publication. Source access is read-only.

Run `npm run test:connectors` with the [development services](agents.md#local-development) available. This uses an isolated TLS-enabled MySQL container and a temporary SQLite file, including repeated warehouse publication, large keys, negative keys, nulls, denied aliases and permission checks.

[MySQL setup](evidence/p2-08/mysql-1440.png) · [SQLite setup on mobile](evidence/p2-08/sqlite-390.png)
