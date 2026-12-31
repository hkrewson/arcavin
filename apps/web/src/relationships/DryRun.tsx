import { useEffect, useState } from "react";
import {
  ApiError,
  type PublishPreview,
  type Delivery,
  type ReviewAction,
  type destinationMapping,
} from "@arcavin/api-client";

import { useCommands } from "./common";
const actions = ["insert", "update", "skip", "conflict"] as const;
function display(value?: string | null) {
  return value == null ? <em>NULL</em> : <code>{JSON.stringify(value)}</code>;
}
export function DryRun({
  api,
  version,
  initial,
  target,
  jobs,
  changed,
  onUnauthorized,
}: {
  api: ReturnType<typeof destinationMapping>;
  version: number;
  initial: string;
  target: string | undefined;
  jobs: Delivery[] | undefined;
  changed: () => void;
  onUnauthorized: () => void;
}) {
  const [plan, setPlan] = useState<PublishPreview>();
  const [pending, start] = useState(false);
  const [filter, choose] = useState("all");
  const [error, fail] = useState("");
  const [ticket, setTicket] = useState(initial);
  const [revision, refresh] = useState(0);
  async function run() {
    start(true);
    fail("");
    setPlan(undefined);
    choose("all");
    setTicket("");
    try {
      setTicket(await api.start(version));
    } catch (e) {
      start(false);
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      fail(
        e instanceof ApiError && e.status === 400
          ? "Check keys and conversions. Dry runs require at most 100 rows, 4 KiB per value and 64 KiB per side."
          : "Unable to start. Reopen the mapping and verify access and versions.",
      );
    }
  }
  useEffect(() => {
    if (!ticket) return;
    let active = true;
    let timer: number;
    const until = Date.now() + 120000;
    async function read() {
      try {
        const next = await api.preview(ticket);
        if (!active) return;
        if (next.version !== version || (!next.rows && Date.now() >= until))
          throw new Error();
        if (next.rows) {
          setPlan(next);
          start(false);
          const remaining = Date.parse(next.expires_at) - Date.now();
          if (remaining <= 0) {
            setPlan(undefined);
            fail("Preview expired. Run again for current values.");
            return;
          }
          timer = window.setTimeout(read, Math.min(15000, remaining));
        } else timer = window.setTimeout(read, 1500);
      } catch (e) {
        if (!active) return;
        start(false);
        setPlan(undefined);
        if (e instanceof ApiError && e.status === 401) return onUnauthorized();
        fail(
          "Preview unavailable or stale. Check agent status, permissions and data, then run again.",
        );
      }
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [ticket, api, version, onUnauthorized, revision]);
  const rows = plan?.rows;
  const delivery = jobs?.find((j) => j.preview_id === plan?.id);
  return (
    <section className="dry-run" aria-label="Change preview">
      <div className="agent-actions">
        <button type="button" disabled={pending} onClick={() => void run()}>
          {pending ? "Comparing…" : plan ? "Run again" : "Preview changes"}
        </button>
        <span role="status">
          {pending
            ? "Waiting for the agent…"
            : rows && plan?.compared_at
              ? "Compared " +
                new Date(plan.compared_at).toLocaleTimeString() +
                " · Snapshot"
              : "Read-only comparison · Up to 100 rows"}
        </span>
      </div>
      {error && <p role="alert">{error}</p>}
      {rows && (
        <>
          <div className="agent-actions">
            {["all", ...actions].map((a) => (
              <button
                className={filter === a ? "" : "quiet"}
                key={a}
                aria-pressed={filter === a}
                onClick={() => choose(a)}
              >
                {a[0]!.toUpperCase() + a.slice(1)} (
                {rows.filter((r) => a === "all" || a === r.action).length})
              </button>
            ))}
          </div>
          {rows.length === 0 && <p>No warehouse records to compare.</p>}
          {rows
            .filter((r) => filter === "all" || filter === r.action)
            .map((r) => (
              <details key={r.key} open={r.action === "conflict"}>
                <summary>
                  <strong>{r.action}</strong>{" "}
                  <code>{JSON.stringify(r.key)}</code> · {r.reason}
                </summary>
                {r.changes.map((c) => (
                  <div className="dry-change" key={c.column}>
                    <b>{c.column}</b>
                    <span>
                      Before{" "}
                      {r.action === "insert" ? (
                        <em>Absent</em>
                      ) : (
                        display(c.before)
                      )}
                    </span>
                    <span>Proposed {display(c.after)}</span>
                  </div>
                ))}
              </details>
            ))}
          {delivery ? (
            <p role="status">
              {messages[delivery.resolution ?? delivery.state] ??
                "Check decision history for delivery status."}
            </p>
          ) : (
            plan && (
              <Decision
                key={plan.id + plan.digest + plan.decision}
                api={api}
                plan={plan}
                target={
                  target &&
                  jobs &&
                  !jobs.some(
                    (j) =>
                      !["matched", "unchanged"].includes(j.resolution ?? "") &&
                      ["queued", "issued", "unknown", "unverified"].includes(
                        j.state,
                      ),
                  )
                    ? target
                    : undefined
                }
                onUnauthorized={onUnauthorized}
                changed={() => {
                  refresh((n) => n + 1);
                  changed();
                }}
              />
            )
          )}
        </>
      )}
    </section>
  );
}

type Props = {
  api: ReturnType<typeof destinationMapping>;
  onUnauthorized: () => void;
};
const messages: Record<string, string> = {
  matched: "Destination matches the approved changes.",
  unchanged:
    "Destination matches the original values. Start a fresh review before retrying.",
  different:
    "Destination differs from both snapshots. Publishing remains blocked.",
  checking: "Checking the destination…",
  unavailable: "Destination check unavailable. Publishing remains blocked.",
  queued: "Waiting for the agent…",
  issued: "Sent to the agent. Waiting for confirmation…",
  verified: "Published and verified.",
  failed: "Transaction failed. No commit was attempted.",
  cancelled: "Cancelled before dispatch. Review a fresh preview.",
  conflict: "Destination changed. No changes committed.",
  unknown:
    "Commit uncertain. Check the destination before taking further action.",
  unverified: "Committed but readback failed. Check the destination.",
};
function Decision({
  plan,
  target,
  api,
  onUnauthorized,
  changed,
}: Props & {
  plan: PublishPreview;
  target: string | undefined;
  changed: () => void;
}) {
  const command = useCommands();
  const [confirm, choose] = useState<ReviewAction | "publish">();
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  const rows = plan.rows ?? [];
  const inserts = rows.filter((r) => r.action === "insert").length;
  const updates = rows.filter((r) => r.action === "update").length;
  const conflicts = rows.some((r) => r.action === "conflict");
  const names = {
    publish: "publication",
    approve: "approval",
    reject: "rejection",
    revoke: "revocation",
  };
  async function submit() {
    if (!confirm || !plan.digest) return;
    wait(true);
    const input = { preview_id: plan.id, digest: plan.digest };
    try {
      if (confirm === "publish") {
        if (!target) return;
        await command([input, confirm], (request_id) =>
          api.publish({ ...input, request_id }),
        );
      } else
        await command([input, confirm], (request_id) =>
          api.decide({ ...input, action: confirm, request_id }),
        );
      choose(undefined);
      changed();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      fail(true);
      changed();
    } finally {
      wait(false);
    }
  }
  if (!plan.digest) return null;
  return (
    <section className="review-decision" aria-label="Plan decision">
      <strong>
        Plan <span title={plan.digest}>{plan.digest.slice(0, 12)}</span> ·
        Mapping v{plan.version}
      </strong>
      <p>
        Entire plan · {inserts} {inserts === 1 ? "insert" : "inserts"} ·{" "}
        {updates} {updates === 1 ? "update" : "updates"} · Expires{" "}
        {new Date(plan.expires_at).toLocaleTimeString()}
      </p>
      <p role="status">
        {plan.decision
          ? {
              approved: "Approved for this snapshot.",
              rejected: "Rejected. Run again for a new review.",
              revoked: "Approval revoked. Run again for a new review.",
              invalidated: "Access changed. Run again for a new review.",
            }[plan.decision]
          : conflicts
            ? "Resolve conflicts before approval."
            : inserts + updates === 0
              ? "No changes to approve."
              : "Approval covers all changes, including filtered rows. It does not publish data."}
      </p>
      {error && (
        <p role="alert">
          Request unconfirmed. Check decision history before retrying.
        </p>
      )}
      <div className="agent-actions">
        {confirm === "publish" && target && (
          <p role="alert">
            Write all approved changes to {target}? This commits real changes
            and cannot be undone in Studio.
          </p>
        )}
        {confirm && (confirm !== "publish" || target) ? (
          <>
            <button disabled={busy} onClick={() => void submit()}>
              Confirm {names[confirm]}
            </button>
            <button disabled={busy} onClick={() => choose(undefined)}>
              Cancel
            </button>
          </>
        ) : plan.decision === "approved" ? (
          <>
            {target && (
              <button onClick={() => choose("publish")}>
                Publish changes
              </button>
            )}
            <button onClick={() => choose("revoke")}>Revoke approval</button>
          </>
        ) : (
          !plan.decision && (
            <>
              <button
                disabled={conflicts || inserts + updates === 0}
                onClick={() => choose("approve")}
              >
                Approve plan
              </button>
              <button onClick={() => choose("reject")}>Reject plan</button>
            </>
          )
        )}
      </div>
    </section>
  );
}
