import { useState } from "react";
import {
  ApiError,
  type Delivery,
  type PublishControl,
  type RecoveryAction,
  type destinationMapping,
} from "@arcavin/api-client";
import { useCommands } from "./common";

export function RecoveryPanel({
  api,
  destinationVersion,
  control,
  jobs,
  target,
  onUnauthorized,
  changed,
}: {
  destinationVersion: number;
  api: ReturnType<typeof destinationMapping>;
  control: PublishControl;
  jobs: Delivery[];
  target: string;
  onUnauthorized: () => void;
  changed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const command = useCommands();
  const blocked = jobs.find(
    (j) =>
      ["unknown", "unverified"].includes(j.state) &&
      !["matched", "unchanged"].includes(j.resolution ?? ""),
  );
  const latest = blocked ?? jobs[0];
  async function act(action: RecoveryAction) {
    setBusy(true);
    fail("");
    const input = {
      action,
      expected_revision: control.revision,
      destination_version: destinationVersion,
      preview_id: action === "reconcile" ? blocked?.preview_id : null,
    };
    try {
      await command(input, (request_id) =>
        api.changeControl({ ...input, request_id }),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      fail(
        "Could not confirm this action. Check the current destination and permissions.",
      );
    } finally {
      setBusy(false);
      changed();
    }
  }
  return (
    <section className="review-decision" aria-label="Delivery controls">
      <strong>{target}</strong>
      <div className="agent-actions">
        <button
          className="quiet"
          disabled={busy}
          onClick={() => void act(control.paused ? "resume" : "pause")}
        >
          {control.paused ? "Resume publishing" : "Pause publishing"}
        </button>
        <span>
          {control.paused
            ? "Paused. Resuming requires a new preview and approval."
            : "Pausing cancels queued work. Issued writes may finish."}
        </span>
      </div>
      {blocked ? (
        <div role="status">
          <strong>
            Publishing blocked ·{" "}
            {blocked.state === "unknown"
              ? "Commit uncertain"
              : "Readback failed"}
          </strong>
          <p>
            {!blocked.recoverable
              ? "No comparison available. Inspect the destination manually."
              : blocked.resolution === "checking"
                ? "Checking mapped values…"
                : blocked.resolution === "different"
                  ? "Values differ from both snapshots. Inspect the destination before checking again."
                  : blocked.resolution === "unavailable"
                    ? "Check the agent, table and grants before trying again."
                    : "Compare the destination with the original and approved values without writing data."}
          </p>
          {blocked.recoverable &&
            blocked.resolution !== "checking" &&
            (Date.parse(blocked.deadline) > Date.now() ? (
              <p>
                Check available after{" "}
                {new Date(blocked.deadline).toLocaleTimeString()}.
              </p>
            ) : (
              <button
                className="quiet"
                disabled={busy}
                onClick={() => void act("reconcile")}
              >
                Check destination
              </button>
            ))}
        </div>
      ) : (
        latest?.resolution && (
          <p role="status">
            {latest.resolution === "matched"
              ? "Destination matches the approved changes."
              : "Destination matches the original values. A retry requires a new preview and approval."}
          </p>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
