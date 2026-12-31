import type { SchedulePreview, ScheduleTransfer } from "@arcavin/api-client";

const reasons = {
  ready: "Eligible now. The worker checks again when the run is due.",
  source_unavailable: "The source is disabled. Enable it before the next run.",
  agent_unavailable: "Waiting for a recent poll from a compatible agent.",
  schedules_disabled: "Large schedules are disabled on this server.",
  connector_disabled: "Large transfers are disabled for this connector.",
  unsupported: "The agent does not support this transfer method.",
  baseline_required:
    "Publish a large full snapshot before scheduling large incremental runs.",
};

export function eligibility(
  preview: SchedulePreview,
  size: ScheduleTransfer,
  incremental: boolean,
) {
  return size === "standard"
    ? preview.standard
    : incremental
      ? preview.large_incremental
      : preview.large_full;
}

export function ScheduleSummary({
  preview,
  enabled,
  interval,
  size,
  incremental,
}: {
  preview: SchedulePreview;
  enabled: boolean;
  interval: string;
  size: ScheduleTransfer;
  incremental: boolean;
}) {
  const minutes = Number(interval);
  const blocked = [
    "warehouse_conflict",
    "definition_or_schema_changed",
    "unsupported_schema",
  ].includes(preview.mirror.last_error ?? "");
  const status = eligibility(preview, size, incremental);
  if (!enabled)
    return (
      <p role="status">
        Saving pauses scheduled and manual runs until you resume
        synchronization.
      </p>
    );
  if (!interval)
    return (
      <p role="status">
        Manual runs only. Saving removes the schedule and resets its size to
        standard.
      </p>
    );
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
    return <p role="status">Enter 1 to 1,440 minutes.</p>;
  const estimate = new Date(Date.parse(preview.server_time) + minutes * 60000);
  // The server clock refreshes during polling. Only announce eligibility changes.
  const unavailable = size === "large" && status !== "ready";
  return (
    <p>
      <span role="status">
        {reasons[status]}{" "}
        {unavailable
          ? "Choose Standard or resolve this before saving."
          : blocked
            ? "Scheduling stays paused until the sync conflict is resolved."
            : ""}
      </span>
      {!unavailable && !blocked && (
        <>
          Estimated next due after saving ·{" "}
          <time dateTime={estimate.toISOString()}>
            {estimate.toLocaleString()}
          </time>
        </>
      )}
    </p>
  );
}
