import type { SyncProgress, TransferMode } from "@arcavin/api-client";

export function retryTransfer(
  p: SyncProgress | null | undefined,
  full = false,
): TransferMode | undefined {
  if (!p?.large_transfer) return undefined;
  return p.incremental && !full ? "incremental" : "full";
}

export function RunProgress({ progress: p }: { progress: SyncProgress }) {
  const seconds = p.elapsed_seconds;
  return (
    <div className="run-progress">
      <strong>
        {p.large_transfer ? "Large transfer" : "Standard"} ·{" "}
        {p.incremental ? "Incremental" : "Full snapshot"}
      </strong>
      <span>
        {p.rows_received.toLocaleString()}{" "}
        {p.rows_received === 1 ? "row" : "rows"} received
      </span>
      <span>
        {seconds >= 60 ? Math.floor(seconds / 60) + "m " : ""}
        {seconds % 60}s elapsed
      </span>
      {p.attempt != null && <span>Attempt {p.attempt} of 3</span>}
    </div>
  );
}
