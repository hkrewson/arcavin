import { useState, useEffect, useRef } from "react";
import {
  ApiError,
  getMirrorQuality,
  type MirrorQuality,
  type ManagedTable,
  type MirrorSchema,
} from "@arcavin/api-client";
import type { Session } from "./common";

export function QualityReview({
  session,
  table,
  schema,
  onUnauthorized,
  onDenied,
}: {
  session: Session;
  table: ManagedTable;
  schema: MirrorSchema;
  onUnauthorized: () => void;
  onDenied: () => void;
}) {
  const [report, setReport] = useState<MirrorQuality>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function check() {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setReport(undefined);
    setError("");
    try {
      const result = await getMirrorQuality(
        session.identity.workspace_id,
        table.id,
        session.token,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      if (
        result.table_version !== table.version ||
        result.published_run_id !== table.mirror?.published_run_id
      ) {
        setError(
          "The publication or table changed. Refresh the warehouse review.",
        );
        return;
      }
      setReport(result);
    } catch (e) {
      if (abort.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) return onUnauthorized();
      if (e instanceof ApiError && [403, 404].includes(e.status))
        return onDenied();
      setError(
        e instanceof ApiError && e.status === 409
          ? "Check the publication and source key before retrying."
          : "Quality check unavailable. Try again.",
      );
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="quality-review" aria-label="Data quality">
      <div className="source-tools">
        <h3>Data quality</h3>
        <button
          className="quiet"
          disabled={busy || !table.mirror?.published_run_id}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : report ? "Check again" : "Check data quality"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!report ? (
        <p>
          {table.mirror?.published_run_id
            ? "Check stored rows and parent links without contacting the source."
            : "Waiting for a first publication."}
        </p>
      ) : (
        <>
          <p role="status">
            Checked {new Date(report.checked_at).toLocaleString()} ·{" "}
            {report.present} present · {report.retained} retained
          </p>
          <div
            className="sync-status"
            data-warning={
              !!(
                report.missing_keys ||
                report.duplicate_keys ||
                report.links.some((l) => l.unmatched || !l.parent_run_id)
              )
            }
          >
            <div data-issue={!!(report.missing_keys || report.duplicate_keys)}>
              <strong>Current source keys</strong>
              <span>
                {report.missing_keys} missing · {report.duplicate_keys} extra
                duplicates
              </span>
            </div>
            <div>
              <strong>Absent from source</strong>
              <span>
                {report.retained_with_local_values} of {report.retained}{" "}
                retained rows have local values
              </span>
            </div>
            {report.links.map((link, i) => (
              <div key={i} data-issue={!!link.unmatched || !link.parent_run_id}>
                <strong>
                  {link.child_column} →{" "}
                  {schema.peers.find((p) => p.id === link.parent)?.name ??
                    "Parent mirror"}
                </strong>
                <span>
                  {link.parent_run_id
                    ? link.unmatched + " unmatched"
                    : "Parent unpublished"}{" "}
                  · {link.empty} empty
                </span>
              </div>
            ))}
          </div>
          {report.retained > 0 && (
            <p>
              Retained rows stay in the warehouse. Review local values before
              resolving absent records.
            </p>
          )}
          {(report.missing_keys > 0 || report.duplicate_keys > 0) && (
            <p>
              Check the key mapping and run history before matching records.
            </p>
          )}
          {report.links.some((l) => l.unmatched || !l.parent_run_id) && (
            <p>
              Compare both publication times and refresh the parent mirror
              before investigating unresolved references.
            </p>
          )}
        </>
      )}
    </section>
  );
}
