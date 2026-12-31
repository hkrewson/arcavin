import { useEffect, useState } from "react";
import {
  ApiError,
  type ReviewHistory,
  type Delivery,
  type PublishControl,
  type destinationMapping,
} from "@arcavin/api-client";
import { RecoveryPanel } from "./RecoveryPanel";
import { DryRun } from "./DryRun";

type Props = {
  api: ReturnType<typeof destinationMapping>;
  onUnauthorized: () => void;
};

export function PlanReviews({
  api,
  version,
  destinationVersion,
  enabled,
  target,
  onUnauthorized,
}: Props & {
  version: number;
  destinationVersion: number;
  enabled: boolean;
  target: string | undefined;
}) {
  const [history, setHistory] = useState<ReviewHistory>();
  const [jobs, setJobs] = useState<Delivery[]>();
  const [control, setControl] = useState<PublishControl>();
  const [revision, refresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState({ id: "", key: 0 });
  useEffect(() => {
    let active = true;
    let timer: number;
    setFailed(false);
    Promise.all([
      api.history(),
      api.deliveries(),
      target ? api.control() : undefined,
    ])
      .then(([h, list, policy]) => {
        if (!active) return;
        setControl(policy);
        setHistory(h);
        setJobs(list);
        if (
          list.some(
            (j) =>
              j.state === "queued" ||
              j.state === "issued" ||
              j.resolution === "checking" ||
              (j.recoverable && Date.parse(j.deadline) > Date.now()),
          )
        )
          timer = window.setTimeout(() => refresh((n) => n + 1), 1500);
        else if (target)
          timer = window.setTimeout(() => refresh((n) => n + 1), 15000);
      })
      .catch((e) => {
        if (!active) return;
        setHistory(undefined);
        setJobs(undefined);
        setControl(undefined);
        if (e instanceof ApiError && e.status === 401) return onUnauthorized();
        setFailed(true);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [api, revision, onUnauthorized, target]);
  return (
    <>
      {target && control && jobs && (
        <RecoveryPanel
          destinationVersion={destinationVersion}
          api={api}
          control={control}
          jobs={jobs}
          target={target}
          onUnauthorized={onUnauthorized}
          changed={() => refresh((n) => n + 1)}
        />
      )}
      {enabled && (
        <DryRun
          key={open.key + "-" + control?.revision}
          target={control && !control.paused ? target : undefined}
          jobs={jobs}
          api={api}
          version={version}
          initial={open.id}
          onUnauthorized={onUnauthorized}
          changed={() => refresh((n) => n + 1)}
        />
      )}
      <details
        className="review-log"
        onToggle={(e) => {
          if (e.currentTarget.open) refresh((n) => n + 1);
        }}
      >
        <summary>Decision history</summary>
        {jobs?.map((job) => (
          <p key={job.preview_id}>
            Publication · {job.state} {job.resolution && " / " + job.resolution}{" "}
            · {new Date(job.created_at).toLocaleString()} · Preview{" "}
            {job.preview_id.slice(0, 8)}
          </p>
        ))}
        {failed && (
          <p role="alert">Unable to load history. Reopen to try again.</p>
        )}
        {history && (
          <>
            {enabled && history.preview_id && (
              <button
                className="quiet"
                onClick={() =>
                  setOpen({ id: history.preview_id!, key: open.key + 1 })
                }
              >
                Open latest preview
              </button>
            )}
            <p>
              {history.entries.length
                ? "Past decisions remain here after a plan expires. Open the latest preview to check its status."
                : "No decisions recorded."}
            </p>
            {history.entries.map((e) => (
              <article key={e.preview_id + e.decision}>
                <strong>
                  {e.actor_name} · {e.decision}
                </strong>{" "}
                · {new Date(e.decided_at).toLocaleString()}
                <p>
                  Mapping v{e.mapping_version} · Insert ({e.counts.inserts}) ·
                  Update ({e.counts.updates}) · Skip ({e.counts.skips}) ·
                  Conflict ({e.counts.conflicts})
                </p>
                <small>
                  Plan <span title={e.digest}>{e.digest.slice(0, 12)}</span> ·
                  Actor {e.principal_id}
                </small>
              </article>
            ))}
          </>
        )}
      </details>
    </>
  );
}
