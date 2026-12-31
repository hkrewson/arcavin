# Webhook dispatcher

The dispatcher is an opt-in process in the worker image. It alone mounts the routing directory. Studio, the API, the evaluation worker and the agents only need the aliases. No dispatcher is required to use log-only rules.

## Configure a destination

1. Choose a dedicated receiving endpoint and obtain its DNS name, verified TLS chain and fixed IPv4 address. Limit outbound traffic from the dispatcher to approved receiver addresses and ports at the network boundary.
2. On the server, create the site directory `.local/lab-main/webhooks` with mode 0700. Create `routes.json` inside it with mode 0600, owned by the account running the deployment. Substitute the actual site name for `main` when applicable. Generate a separate 32-byte random key for each route and provision it privately to the receiver. Keep the file out of source control. Preserve it separately in protected storage. The standard scheduled server archive excludes this directory.
3. Use one entry per workspace and destination. The example below contains placeholders and a documentation address. Replace them before use.

```json
[
  {
    "workspace_id": "<workspace UUID>",
    "destination": "budget-review",
    "secret_ref": "budget-key",
    "url": "https://receiver.example.org/notifications",
    "ipv4": "192.0.2.20",
    "key_hex": "<64 hexadecimal characters>"
  }
]
```

Use a DNS hostname in the URL. The dispatcher connects to the specified address and validates TLS for the hostname. The URL may include a port and path. User credentials, query strings and fragments are rejected. Use `"allow_private": true` for an explicitly approved private LAN address. Loopback and link-local addresses are refused. For a private CA, supply its PEM certificate as `ca_pem` in that entry. This replaces the default trust roots for that destination. Proxies and redirects are disabled.

4. After applying migration 27, use the site wrapper to start the dispatcher.

```sh
./lab compose --profile webhooks up -d --no-deps dispatcher
./lab compose --profile webhooks ps dispatcher
```

For a source checkout, replace `./lab` with `ops/homelab/lab.sh`. A standalone process uses `arcavin-worker --webhooks` with `DATABASE_URL` and `ARCAVIN_WEBHOOK_ROUTES_FILE`. One process handles one request at a time and waits at least 250 ms between jobs. Stop it before upgrades or recovery with `./lab compose --profile webhooks stop dispatcher`. Recreate it explicitly on the new image after verifying the site.

5. In Studio, create a manual rule using the aliases. Check the conditions against disposable records before running it. Saving does not contact the endpoint. A missing or mismatched route fails the attempt with `destination_unavailable`. The routing file is read on every attempt. Replace it atomically during key rotation. Keep the receiver ready for both keys during the transition. Use a new alias for a different recipient, since pending deliveries resolve the current route.

## Receive and verify a request

Each POST contains a UTF-8 JSON object with `type` equal to `automation.matched`, `run_id`, `workspace_id`, `automation_id`, `version`, `origin`, `table_id`, nullable `record_id` and `event_id`, `matches` and `created_at`. No field values, filter conditions, keys or response bodies are included in delivery history.

- Read `X-Arcavin-Timestamp` as Unix seconds. Reject a timestamp outside the receiver's freshness window, for example five minutes.
- Use the bytes decoded from `key_hex` for HMAC-SHA256. Sign the exact ASCII timestamp, a single period and the original request body bytes. Compare the result in constant time with the hexadecimal digest after `v1=` in `X-Arcavin-Signature`. Validate the expected workspace and automation before acting.
- Check that `Idempotency-Key` matches the signed `run_id`. Persist that ID with the receiving operation. Return a successful response for repeats of an already accepted operation. A lost response can cause another delivery. Attempt order across different runs is not guaranteed.

## Delivery and recovery

Matching and enqueueing commit together. A claim rechecks current authority and the saved version, increments the attempt count and leases the run for 60 seconds. No database transaction stays open during HTTP. A late completion cannot replace a newer claim. A crash on the final attempt can leave the outcome unknown. Inspect the receiver by run ID before repeating business operations.

HTTP 2xx marks success. Transport failures, HTTP 408, 429 and 5xx retry after 15, 60, 240 and 960 seconds up to the configured attempt limit. Other responses are terminal. Connection and total request timeouts are three and eight seconds. Attempts stop for runs older than 24 hours at claim time. A new manual run gets a new ID and can cause a separate operation.

Pause a rule to cancel outstanding deliveries. Already sent requests cannot be recalled. Restoring through the homelab procedure pauses rules and cancels outstanding deliveries. Review credentials, receiver history and permissions before restarting the dispatcher and resuming rules.
