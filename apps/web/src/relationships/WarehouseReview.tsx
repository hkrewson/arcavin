import { QualityReview } from "./QualityReview";
import { useEffect, useState } from "react";
import {
  ApiError,
  getTable,
  getMirrorSchema,
  type ManagedTable,
  type MirrorSchema,
  type SyncHealth,
} from "@arcavin/api-client";
import type { Session } from "./common";

type Field = ManagedTable["fields"][number];
function origin(field: Field) {
  if (field.source_column != null) return "Source";
  if (["formula", "lookup", "rollup", "count"].includes(field.kind))
    return "Calculated";
  if (field.kind === "linked_record") return "Relationship";
  return "Local";
}
const effects = {
  Source: "Refreshed from source",
  Local: "Preserved on refresh",
  Calculated: "May recalculate",
  Relationship: "Follows record links",
};

type Review = { table: ManagedTable; schema: MirrorSchema };
export function WarehouseReview({
  session,
  item,
  onUnauthorized,
}: {
  session: Session;
  item: SyncHealth;
  onUnauthorized: () => void;
}) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [revision, setRevision] = useState(0);
  const {
    token,
    identity: { workspace_id: ws },
  } = session;
  const { table_id: id, mirror } = item;
  useEffect(() => {
    setReview(undefined);
    setError("");
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      getTable(ws, id, token, signal),
      getMirrorSchema(ws, id, token, signal),
    ])
      .then(([table, schema]) => {
        if (signal.aborted) return;
        const fields = table.fields.filter((f) => f.source_column != null);
        const columns = schema.schema.columns;
        const names = new Set(fields.map((f) => f.source_column));
        if (
          table.restricted ||
          table.workspace_id !== ws ||
          table.id !== id ||
          table.mirror?.source_id !== mirror.source_id ||
          table.mirror.version !== mirror.version ||
          schema.schema.table.schema !== mirror.source_table.schema ||
          schema.schema.table.table !== mirror.source_table.table ||
          fields.length !== columns.length ||
          names.size !== columns.length ||
          new Set(columns.map((c) => c.name)).size !== columns.length ||
          columns.some((c) => !names.has(c.name))
        ) {
          setError(
            "The saved schema and visible fields do not match. Refresh synchronization and check the mirror mappings.",
          );
          return;
        }
        setReview({ table, schema });
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) return onUnauthorized();
        setError(
          e instanceof ApiError && e.status === 403
            ? "You no longer have access to this review."
            : e instanceof ApiError && e.status === 409
              ? "No saved schema yet. Check the first synchronization run."
              : "Warehouse review unavailable. Try refreshing the review.",
        );
      });
    return () => controller.abort();
  }, [
    ws,
    id,
    token,
    revision,
    mirror.version,
    mirror.source_id,
    mirror.source_table.schema,
    mirror.source_table.table,
  ]);
  const fields = review?.table.fields ?? [];
  const columns = review?.schema.schema.columns ?? [];
  const keys = columns.filter((c) => c.primary_key);
  const visible = fields.filter(
    (f) =>
      (filter === "All" || origin(f) === filter) &&
      [
        f.name,
        f.source_column,
        f.kind.replaceAll("_", " "),
        columns.find((c) => c.name === f.source_column)?.data_type,
      ].some((v) => v?.toLowerCase().includes(query.trim().toLowerCase())),
  );
  return (
    <section className="warehouse-review" aria-label="Warehouse review">
      <div className="source-tools">
        <h3>Warehouse review</h3>
        <button
          className="quiet"
          disabled={!error && !review}
          onClick={() => {
            setReview(undefined);
            setError("");
            setRevision((v) => v + 1);
          }}
        >
          Refresh review
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !review ? (
        <p role="status">Reading saved mappings…</p>
      ) : (
        <>
          <p>
            Saved warehouse schema · Table version {review.table.version}. Field
            details use saved metadata. No changes are sent to the source.
          </p>
          <div className="sync-status">
            <div>
              <strong>Source key</strong>
              <span>{keys.length === 1 ? keys[0]?.name : "Unconfirmed"}</span>
            </div>
            <div>
              <strong>Imported links</strong>
              <span>{review.schema.links.length}</span>
            </div>
            <div>
              <strong>Refresh mode</strong>
              <span>
                {mirror.incremental ? "Incremental" : "Full snapshot"}
              </span>
            </div>
          </div>
          {keys.length !== 1 && (
            <p role="alert">Check the source key before matching records.</p>
          )}
          {review.schema.links.map((link, i) => {
            const child = link.child === id;
            const peer = review.schema.peers.find(
              (p) => p.id === (child ? link.parent : link.child),
            );
            return (
              <p key={i}>
                {child ? "Parent" : "Child"} · {peer?.name ?? "Other mirror"}{" "}
                via {link.child_column}
              </p>
            );
          })}
          <QualityReview
            session={session}
            table={review.table}
            schema={review.schema}
            onUnauthorized={onUnauthorized}
            onDenied={() => {
              setReview(undefined);
              setError("Access to the review is unavailable.");
            }}
          />
          <div className="source-tools">
            <input
              type="search"
              aria-label="Find warehouse fields"
              placeholder="Field, column or type"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              aria-label="Field origin"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {["All", ...Object.keys(effects)].map((o) => (
                <option key={o} value={o}>
                  {o} ·{" "}
                  {o === "All"
                    ? fields.length
                    : fields.filter((f) => origin(f) === o).length}
                </option>
              ))}
            </select>
            <span role="status">
              {visible.length} of {fields.length} fields
            </span>
          </div>
          <div className="warehouse-labels" aria-hidden="true">
            <strong>Warehouse field</strong>
            <strong>Source column or origin</strong>
            <strong>On refresh</strong>
          </div>
          <ul>
            {visible.map((f) => {
              const column = columns.find((c) => c.name === f.source_column);
              const group = origin(f);
              return (
                <li key={f.id}>
                  <div>
                    <strong>{f.name}</strong>
                    <small>
                      {f.kind.replaceAll("_", " ")}
                      {f.read_only || group !== "Local" ? " · Read only" : ""}
                    </small>
                  </div>
                  <div>
                    {column?.name ?? group}
                    <small>
                      {column
                        ? column.data_type +
                          (column.primary_key ? " · Primary key" : "")
                        : null}
                    </small>
                  </div>
                  <span>{effects[group]}</span>
                </li>
              );
            })}
          </ul>
          {!visible.length && <p>No matching fields.</p>}
        </>
      )}
    </section>
  );
}
