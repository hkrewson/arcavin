// Read committed security events only. Never forward free-form audit payloads.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const actions = new Map([
  ["account.owner_code", "Confirm operator recovery request"],
  ["account.owner_contained", "Keep ingress closed until recovery review"],
  ["account.claimed", "Confirm account setup and factor replacement"],
  ["account.role_changed", "Review permission change"],
  ["account.reset", "Verify account reset request"],
  ["token.issued", "Review credential scope and issuer"],
  ["agent.registered", "Verify host and identity"],
  ["agent.rotated", "Verify replacement and cancelled work"],
  ["agent.revoked", "Confirm host isolation and review deliveries"],
]);
export const alertQuery = `SELECT id,event_type,workspace_id,resource_id,
 to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')
 FROM metadata.audit_events WHERE event_type IN (${[...actions.keys()].map((k) => "'" + k + "'").join(",")})
 ORDER BY created_at,id`;
export function dispatch(rows, state, send) {
  const seen = new Set(
    existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : [],
  );
  const initial = seen.size;
  for (const row of rows.trim().split("\n").filter(Boolean)) {
    const [id, event, workspace, resource, time, ...extra] = row.split("|");
    if (
      extra.length ||
      !actions.has(event) ||
      ![id, workspace, resource].every((v) =>
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v),
      ) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(time)
    )
      throw Error("Invalid event");
    if (seen.has(id)) continue;
    send(
      `${time} ${event} workspace=${workspace} resource=${resource} event=${id} operator: ${actions.get(event)}`,
    );
    seen.add(id);
  }
  if (seen.size !== initial) {
    const tmp = state + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify([...seen]), { flag: "wx", mode: 0o600 });
    renameSync(tmp, state);
  }
  return seen.size - initial;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const site = process.env.ARCAVIN_SITE ?? "main";
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(site)) throw Error();
    const rows = execFileSync(
      "ops/homelab/lab.sh",
      [
        "compose",
        "exec",
        "-T",
        "database",
        "psql",
        "-XqAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "arcavin_bootstrap",
        "-d",
        "arcavin",
        "-c",
        "BEGIN READ ONLY; " + alertQuery + "; COMMIT;",
      ],
      {
        encoding: "utf8",
        stdio: "pipe",
        timeout: 30000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    const sent = dispatch(
      rows,
      join(".local", "lab-" + site, "security-alerts.json"),
      (line) =>
        execFileSync(
          "logger",
          ["-p", "user.warning", "-t", "arcavin-security", "--", line],
          { stdio: "pipe", timeout: 5000 },
        ),
    );
    console.log(sent, "security events submitted to local syslog");
  } catch {
    console.error(
      "Security alert check failed. Check database, local logger and private state. Retry required.",
    );
    process.exitCode = 1;
  }
}
