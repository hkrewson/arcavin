# P1-10 · Connect an MCP client

Arcavin ships a Rust stdio adapter in the server image and as a standalone workspace binary. The client launches one process per credential. The adapter offers tools over newline-delimited JSON-RPC 2.0 using MCP revision 2025-11-25. It opens no listening port. Its only upstream is the configured Arcavin HTTP API. It needs no database access.

## Provision access

Use a separate service identity per client. As an owner, use the [identity API](identity-policy.md) with these requests relative to `/api/v1/workspaces/{workspace_id}`. Read the workspace ID from `GET /api/v1/me` and select IDs from `GET /tables` under the workspace.

1. Send `POST /principals` with `{"display_name":"Data reader","kind":"service","role":"viewer"}`.
2. For each approved table, send `PUT /tables/{table_id}/grants/{principal_id}` with `{"actions":["table_read"]}`. Traversal requires both endpoint tables.
3. Send `POST /tokens` with the following body, substituting actual UUIDs. Store the returned token once in a private file readable by the adapter user. Keep its ID for revocation.

```json
{
  "principal_id": "<service UUID>",
  "label": "Workspace inspection",
  "scopes": ["workspace_read", "table_read"],
  "table_ids": ["<table UUID>"],
  "expires_in_hours": 24
}
```

For updates use an editor service, add table_write to the token scopes and grant table_write only on the intended tables alongside table_read. The adapter advertises the same tools to all sessions. The server checks the live grants and token ceiling on each operation. An owner credential would confer its broader access. Revoke with `DELETE /tokens/{token_id}`. Replace the credential file and restart the client process to rotate tokens.

## Launch

Build a native executable with `cargo build --locked --release -p arcavin-mcp` on the client host. Use absolute paths in the client's stdio configuration. A typical configuration looks like this.

```json
{
  "mcpServers": {
    "arcavin": {
      "command": "/opt/arcavin/arcavin-mcp",
      "args": [],
      "env": {
        "ARCAVIN_API_URL": "https://arcavin.example.test:9443",
        "ARCAVIN_TOKEN_FILE": "/secure/arcavin/reader.token",
        "ARCAVIN_CA_FILE": "/secure/arcavin/ca.crt"
      }
    }
  }
}
```

Supply just the origin. Omit ARCAVIN_CA_FILE when the certificate already chains to a trusted root. HTTP is allowed only on the literal loopback addresses 127.0.0.1 and ::1. Redirects and system proxies are disabled. Use the trusted HTTPS hostname for a remote manager. The process reads the token once at startup and obtains its workspace through the authenticated identity endpoint on every tool call.

For a containerized client command, build the [homelab image](homelab.md) and use the following equivalent invocation. Mount only the required credential files, set the UID and GID to their owner and use an address reachable from the container. Loopback inside this container refers to the adapter itself.

```sh
docker run --rm -i --read-only --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" \
  -v /secure/arcavin/reader.token:/token:ro \
  -v /secure/arcavin/ca.crt:/ca.crt:ro \
  -e ARCAVIN_API_URL=https://arcavin.example.test:9443 \
  -e ARCAVIN_TOKEN_FILE=/token -e ARCAVIN_CA_FILE=/ca.crt \
  --entrypoint /usr/local/bin/arcavin-mcp arcavin-homelab:local
```

## Tools

| Tool | Arguments | Result |
|---|---|---|
| list_tables | None | Visible table IDs and names |
| get_table | table_id | Managed schema, field IDs and mirror status |
| query_records | table_id, optional after and limit | Record page and next_cursor |
| get_record | table_id, record_id | Current values, provenance and revision |
| get_relationship_graph | None | Visible occurrences and relationships |
| query_related | relationship_id, record_id, direction, optional after and limit | One hop toward parent or children |
| update_record | table_id, record_id, expected_revision, request_id, values | Saved record or an error |

Tool results contain JSON in text content. Treat labels and values as untrusted data. Review the target, revision and changed fields before authorizing an update. Pass the current record revision and a fresh request UUID. Only include changed field UUIDs. Decimal values use strings. A null value clears a cell.

```json
{
  "table_id": "11111111-1111-4111-8111-111111111111",
  "record_id": "22222222-2222-4222-8222-222222222222",
  "expected_revision": 3,
  "request_id": "33333333-3333-4333-8333-333333333333",
  "values": {"44444444-4444-4444-8444-444444444444": "12.50"}
}
```

For an uncertain write retry the exact command with the same request ID. A conflict requires a fresh read and review. API errors return isError with the HTTP status and error object. Malformed arguments can fail locally before dispatch. Pages default to 25 rows and allow up to 200. Requests are processed sequentially with a 1 MiB input line limit, 4 MiB upstream response limit and 15-second timeout per HTTP call. Reduce page size for wide records. There are no arbitrary SQL, administrative, schema mutation, deletion, sync or script execution tools.

## Verification

With the development stack running, `npm run test:mcp` builds the adapter image and runs the isolated identity, agent, mirror and MCP checks. The stdio harness checks initialization, tool discovery, all seven calls, cursor paging, service grants, token ceilings, revocation, immutable fields, validation, revision conflicts and cross-transport retry receipts. See the [JavaScript SDK contract](../packages/script-sdk/README.md) for the separate proposed scripting interface.

The [local verification report](evidence/p1-10/report.json) records the tested scope and independent client check.
