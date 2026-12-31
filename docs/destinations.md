# PostgreSQL destination administration

For MySQL and SQLite, see [additional publishing pilots](outbound-connectors.md).

See [outbound field mappings](publish-mappings.md) to associate warehouse fields with a verified table. Mapping-capable agents also advertise the schema metadata described there.

P4-04 registers an exact table through an enrolled agent. It checks a local database role and lets an owner approve insert, update or both. It does not execute writes, create database roles, change database privileges or publish data. Existing read-only connections have no destination permissions.

## Configure the agent

Use migration 30 and update the server and gateway before enabling a destination on a new agent build. Older agents can continue reading sources without sending a destination inventory.

1. Choose a disposable PostgreSQL table for the pilot. Give a dedicated login schema usage, table SELECT and only the desired table operations. Keep source and destination logins separate. The login must be able to connect over TLS with a certificate matching the database hostname.
2. On the agent host, place the password and trusted CA certificate in separate files readable by the agent. Protect the password file and include it in your recovery plan. The homelab configuration mounts the agent directory read-only at `/agent`. Use paths inside the container.
3. Set the following entry in the agent directory's `.env` file.

```dotenv
ARCAVIN_DESTINATIONS_FILE=/agent/destinations.json
```

4. Create `destinations.json` in that directory. Each entry names one table and a ceiling on the operations an owner can approve.

```json
[
  {
    "alias": "catalog",
    "host": "warehouse.internal",
    "port": 5432,
    "database": "reporting",
    "username": "catalog_publisher",
    "password_file": "/agent/publisher.secret",
    "ca_file": "/agent/postgres-ca.crt",
    "table": { "schema": "reporting", "table": "volumes" },
    "insert": true,
    "update": false
  }
]
```

5. Recreate the agent to load environment changes. Restart it for edits to the JSON file. An invalid configuration stops startup. Omit the environment variable to advertise no destinations. A missing password or a failed database check leaves the destination unverified.

Use up to 16 entries per agent. Aliases must be unique, distinct from local source names and at most 64 lowercase ASCII letters, digits, underscores or hyphens. The server retains up to 64 distinct aliases per agent including inactive ones. Reuse an existing alias for a replacement target and review it again. Further new aliases beyond that limit will not register.

## Approve and revoke

Open **Sources → Destinations** as a full workspace owner. Check the agent, alias, schema and table against the agent configuration. The target fingerprint identifies the declared endpoint, database, username and table. It does not identify a physical database instance or certify its contents.

Select the operations to allow and choose **Save permissions**. Only operations offered by the agent are available. **Revoke all** clears an approval even while the agent is offline. To remove database access itself, revoke the database role's privileges separately. For retirement, revoke in Studio first, remove the entry, restart the agent and confirm it appears as missing.

[Studio example using synthetic data](evidence/p4-04/destinations.png)

## Checks and limitations

- The agent uses a read-only catalog query over verified TLS at startup and approximately every 30 seconds. It reads password and CA files for each check. The poll carries the alias, table, operation flags, verification result and target fingerprint. Hostname, database login, password and file paths stay local.
- The check requires an ordinary table, schema usage, SELECT and the declared insert and update privileges. It rejects extra table or column write privileges, DELETE, TRUNCATE, REFERENCES, TRIGGER, schema creation, table or database ownership and elevated login flags. It does not audit other tables, all inherited role capabilities, triggers or row policies. A successful check cannot guarantee a future write will succeed.
- New registrations start without grants. Target, capability or verification changes, disappearance, agent rotation, revocation and restore quarantine clear saved approval. A restart may report an unverified target while the first check runs. Review again after a restart. If polling stops, existing grants remain stored and the agent is marked offline after 60 seconds. No new approval is allowed until contact resumes.
- Full owners use `GET /api/v1/workspaces/{workspace}/destinations` and `PATCH /api/v1/workspaces/{workspace}/destinations/{id}`. The patch requires `expected_version`, `allow_insert` and `allow_update`. A stale version returns HTTP 409. The server records policy changes and inventory transitions in the audit log.
- The [PostgreSQL pilot](postgres-pilot.md) requires a separate local opt-in and explicit confirmation after approval.

## Verification

Rebuild the development API image and run `npm run test:agents`, `npm run test:connectors`, `npm run test:migrations` and `npm run test:responsive -- --grep 'destination permissions'`. The connector fixture uses temporary credentials and compares a valid role to a wrong password, a missing privilege and an excessive DELETE grant.
