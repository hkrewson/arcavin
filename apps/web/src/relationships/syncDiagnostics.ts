import type { SyncHealth } from "@arcavin/api-client";

const reasons: Record<string, [string, string]> = {
  owner_cancelled: [
    "Cancelled by owner",
    "The last publication and sync settings were preserved.",
  ],
  transfer_attempts_exhausted: [
    "Transfer stalled",
    "Three attempts stopped making progress. Check the agent connection and source response time before retrying.",
  ],
  warehouse_conflict: [
    "Warehouse conflict",
    "Compare the conflicting record with a trusted backup. Restore the source-owned values before retrying. A full snapshot still checks for conflicts.",
  ],
  definition_or_schema_changed: [
    "Definition or schema changed",
    "Check the connection and review the source schema under Sync settings and run history. Resolve incompatible changes before retrying.",
  ],
  unsupported_schema: [
    "Unsupported schema",
    "Review the source schema. Check mapped types, missing columns and primary keys. Scheduled runs pause until a successful sync.",
  ],
  result_too_large: [
    "Snapshot too large",
    "Standard runs accept 1,000 rows and 512 KiB. Open Sync settings and run history to request a large transfer, or reduce the source data.",
  ],
  source_denied: [
    "Source access denied",
    "Check the agent allowlist and the database account’s read-only permissions.",
  ],
  source_unavailable: [
    "Source unavailable",
    "Check the connection, database availability and the agent’s local configuration.",
  ],
  query_timeout: [
    "Source query timed out",
    "Check for long-running queries or locks at the source. Retry when the database is ready.",
  ],
  agent_timeout: [
    "Agent request expired",
    "Check the agent’s last contact and its connection to the gateway. Retry once polling resumes.",
  ],
  run_expired: [
    "Run expired",
    "Check that the sync worker is running and the agent is polling, then retry.",
  ],
  authorization_changed: [
    "Access changed",
    "Check the requesting user’s workspace permissions and token. An authorized owner can retry.",
  ],
  schedule_transfer_disabled: [
    "Large schedules disabled",
    "Check the large schedule and connector settings on the API and worker, or choose Standard if the source fits its limits.",
  ],
  schedule_agent_unavailable: [
    "Compatible agent needed",
    "Restore agent polling and check connector and sync method support. Large transfers need a compatible poll within 30 seconds.",
  ],
  schedule_baseline_required: [
    "Large full snapshot needed",
    "Open the table and publish a large full snapshot before the next incremental refresh.",
  ],
  agent_rotated: [
    "Agent identity changed",
    "Enroll the replacement agent and verify that polling resumes.",
  ],
  agent_revoked: [
    "Agent revoked",
    "Review enrollment under Agents before resuming synchronization.",
  ],
  schedule_authorization_unavailable: [
    "Schedule unavailable",
    "Check the agent and connection. Save sync settings as an authorized owner to renew scheduling access.",
  ],
  configuration_changed: [
    "Settings changed",
    "This run was cancelled. Start a new run from the table with the current settings.",
  ],
  snapshot_rejected: [
    "Snapshot rejected",
    "Check source values, field sizes, types and keys. Review the schema before starting another run.",
  ],
};
export function diagnostic(
  code?: string | null,
  large = false,
): [string, string] {
  if (large && code === "result_too_large")
    return [
      "Large transfer limit exceeded",
      "Check the 10,002-row, 10,000,000-byte and 4 KiB cell limits. Incremental transfers count the complete source snapshot.",
    ];
  return code && Object.hasOwn(reasons, code)
    ? reasons[code]!
    : ["Sync failed", "Review the run history and connection before retrying."];
}
export function activeRun(state: string) {
  return ["queued", "extracting", "staged"].includes(state);
}
export function category(h: SyncHealth) {
  const m = h.mirror;
  if (!m.enabled && !h.pair_id) return "Disabled";
  if (
    (!h.pair_id && m.schedule_check?.blocked_reason) ||
    h.schedule_authorization === "unavailable" ||
    ["stale", "unknown", "clock_skew"].includes(h.source_freshness)
  )
    return "Needs attention";
  if (h.expired || !h.source_enabled || h.agent_status !== "recent")
    return "Needs attention";
  if (activeRun(m.state)) return "In progress";
  if (
    m.last_error ||
    m.state === "failed" ||
    h.overdue ||
    (m.enabled && m.interval_minutes && !m.next_run_at)
  )
    return "Needs attention";
  return m.published_at ? "Published" : "Waiting";
}
export function guidance(h: SyncHealth): [string, string][] {
  const m = h.mirror,
    notes: [string, string][] = [];
  if (!m.enabled && !h.pair_id)
    notes.push([
      "Sync disabled",
      "Enable synchronization in the table’s sync settings to start a new run.",
    ]);
  if (!h.source_enabled)
    notes.push([
      "Connection disabled",
      "Review the connection under Sources and enable it once the target is verified.",
    ]);
  if (h.agent_status !== "recent")
    notes.push(
      h.agent_status === "silent"
        ? [
            "No recent agent poll",
            "Check the agent and gateway. No poll was recorded in the last 60 seconds.",
          ]
        : ["Agent unavailable", "Review enrollment under Agents."],
    );
  if (h.schedule_authorization === "unavailable")
    notes.push([
      "Schedule access lost",
      "Save the schedule again as an authorized owner.",
    ]);
  if (h.source_freshness === "stale")
    notes.push([
      "Stale reporting file",
      "Check the exporter and its logs. A successful sync can still read an old file.",
    ]);
  if (h.source_freshness === "unknown")
    notes.push([
      "File age unavailable",
      "Check agent contact and read access to the reporting file.",
    ]);
  if (h.source_freshness === "clock_skew")
    notes.push([
      "File time is in the future",
      "Check the clocks on the server and the reporting host.",
    ]);
  if (h.expired)
    notes.push([
      "Run past deadline",
      "Check the worker. Wait for the active run to finish or expire before retrying.",
    ]);
  if (h.overdue)
    notes.push([
      "Schedule overdue",
      "This interval is still due. Check the worker and any other active large schedule. The worker checks again when capacity is available.",
    ]);
  if (m.state === "failed") {
    const [title, detail] = diagnostic(
      h.latest_error ??
        (m.schedule_check?.blocked_reason ? null : m.last_error),
      h.progress?.large_transfer,
    );
    notes.push(["Last run failed · " + title, detail]);
  } else if (
    !activeRun(m.state) &&
    m.last_error &&
    !m.schedule_check?.blocked_reason
  ) {
    notes.push(diagnostic(m.last_error, h.progress?.large_transfer));
  }
  if (
    m.enabled &&
    m.interval_minutes &&
    !m.next_run_at &&
    !m.last_error &&
    !activeRun(m.state)
  )
    notes.push([
      "Schedule paused",
      "Check sync settings and run history before restarting.",
    ]);
  return notes;
}
