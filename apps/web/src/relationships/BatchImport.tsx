import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  getSourceJob,
  inspectRelationships,
  importMirrors,
  type DiscoveredTable,
  type ForeignKey,
  type MirrorBatchResult,
} from "@arcavin/api-client";
import {
  Destination,
  fieldProblem,
  ImportFields,
  type FieldChoice,
} from "./ImportFields";
import { SourcePreview } from "./SourcePreview";
import { SyncOptions } from "./SyncOptions";
import { message, useCommands, type Session, type OpenTable } from "./common";

type Draft = { name: string; fields: FieldChoice[] };
type Ref = DiscoveredTable["table"];
const label = (t: Ref) => t.schema + "." + t.table;
const key = (t: Ref) => JSON.stringify([t.schema, t.table]);
function defaults(t: DiscoveredTable): Draft {
  return {
    name: t.table.table,
    fields: t.columns.map((source) => {
      const blocked = !!t.unsupported_columns?.includes(source.name);
      return { source, name: source.name, blocked, included: !blocked };
    }),
  };
}
type Props = {
  initialDataset?: string;
  session: Session;
  source: string;
  tables: DiscoveredTable[];
  open: OpenTable;
  fail: (error: unknown) => void;
  submitting: boolean;
  lock: (busy: boolean) => void;
  disabled: boolean;
};
type Review = {
  signature: string;
  id: string;
  keys: ForeignKey[];
  skip: number[];
};
type Receipt = { result: MirrorBatchResult; names: string[] };
export function BatchImport({
  initialDataset,
  session,
  source,
  tables,
  open,
  fail,
  submitting,
  lock,
  disabled,
}: Props) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}),
    [focus, setFocus] = useState(""),
    [dataset, setDataset] = useState(initialDataset || ws),
    [incremental, setIncremental] = useState(true),
    [interval, setInterval] = useState(""),
    [review, setReview] = useState<Review>(),
    [error, setError] = useState(""),
    [receipt, setReceipt] = useState<Receipt>(),
    [checking, setChecking] = useState(false);
  const command = useCommands(),
    controller = useRef<AbortController | undefined>(undefined);
  const signature = JSON.stringify(tables.map((t) => key(t.table)));
  useEffect(() => {
    setReview(undefined);
    setReceipt(undefined);
    setError("");
    setChecking(false);
    return () => controller.current?.abort();
  }, [signature]);
  const config = tables.map((t) => drafts[key(t.table)] ?? defaults(t));
  const payload = tables.map((t, i) => ({
    source_table: t.table,
    name: config[i]!.name.trim(),
    columns: config[i]!.fields.filter((f) => f.included).map(
      ({ source, name }) => ({ source, name: name.trim() }),
    ),
  }));
  const index = Math.max(
      0,
      tables.findIndex((t) => key(t.table) === focus),
    ),
    table = tables[index],
    draft = config[index];
  function change(patch: Partial<Draft>) {
    if (table && draft)
      setDrafts({ ...drafts, [key(table.table)]: { ...draft, ...patch } });
  }
  const problem = config.findIndex(
    (d) => !d.name.trim() || !!fieldProblem(d.fields),
  );
  const issue =
    problem >= 0
      ? "Check names in " + label(tables[problem]!.table) + "."
      : new Set(payload.map((p) => p.name.toLowerCase())).size !==
          payload.length
        ? "Choose a unique name for each mirror."
        : payload.reduce((n, p) => n + p.columns.length, 0) > 300
          ? "Select at most 300 fields across these tables."
          : "";
  const current = review?.signature === signature ? review : undefined;
  const included = (ref: Ref, col: string) =>
    payload.some(
      (t) =>
        key(t.source_table) === key(ref) &&
        t.columns.some((c) => c.source.name === col),
    );
  const available = (edge: ForeignKey) =>
    included(edge.parent, edge.parent_column) &&
    included(edge.child, edge.child_column);
  const chosen =
    current?.keys.filter((k, i) => available(k) && !current.skip.includes(i)) ??
    [];
  function report(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) fail(e);
    else setError(message(e));
  }
  async function inspect() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const signal = abort.signal;
    setChecking(true);
    setError("");
    setReview(undefined);
    const timeout = setTimeout(() => {
      abort.abort();
      setChecking(false);
      setError("Inspection timed out. Check the agent and retry.");
    }, 125000);
    try {
      let job = await inspectRelationships(
        ws,
        source,
        tables.map((t) => t.table),
        crypto.randomUUID(),
        token,
        signal,
      );
      const id = job.id;
      while (!signal.aborted) {
        if (
          job.source_id !== source ||
          job.id !== id ||
          !["pending", "running", "complete"].includes(job.status)
        ) {
          setError("Discovery expired or was cancelled. Retry inspection.");
          return;
        }
        if (job.status === "complete") {
          const result = job.output;
          if (result?.kind !== "relationships") {
            setError(
              "Could not inspect keys. Check agent access and refresh discovery.",
            );
            return;
          }
          if (
            result.tables.length !== tables.length ||
            result.tables.some(
              (t, i) =>
                key(t.table) !== key(tables[i]!.table) ||
                JSON.stringify(t.columns) !==
                  JSON.stringify(tables[i]!.columns),
            )
          ) {
            setError("Source columns changed. Discover tables again.");
            return;
          }
          const skip = result.foreign_keys.flatMap((edge, i) =>
            current &&
            !current.keys.some(
              (prior, j) =>
                !current.skip.includes(j) &&
                key(prior.child) === key(edge.child) &&
                key(prior.parent) === key(edge.parent) &&
                prior.child_column === edge.child_column &&
                prior.parent_column === edge.parent_column,
            )
              ? [i]
              : [],
          );
          setReview({ id, keys: result.foreign_keys, signature, skip });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 850));
        if (!signal.aborted) job = await getSourceJob(ws, id, token, signal);
      }
    } catch (e) {
      if (!signal.aborted) report(e);
    } finally {
      clearTimeout(timeout);
      if (!signal.aborted) setChecking(false);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!current || issue || submitting || disabled) return;
    const data = {
      source_id: source,
      discovery_id: current.id,
      tables: payload,
      dataset_id: dataset,
      interval_minutes: interval ? Number(interval) : null,
      incremental,
      relationships: chosen,
    };
    lock(true);
    setError("");
    try {
      const result = await command(["import", data], (request_id) =>
        importMirrors(ws, { ...data, request_id }, token),
      );
      setReceipt({ result, names: payload.map((p) => p.name) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409)
        setError(
          "Check for existing mirror or graph names, then refresh relationships and retry.",
        );
      else report(e);
    } finally {
      lock(false);
    }
  }
  if (receipt)
    return (
      <section className="studio-panel">
        <h3>Import queued</h3>
        <p role="status">
          {receipt.result.table_ids.length} mirrors created ·{" "}
          {receipt.result.relationship_ids.length} relationships
        </p>
        <p>
          Each table syncs separately. Check Synchronization for progress and
          open Relationships to explore the graph.
        </p>
        <div className="agent-actions">
          {receipt.result.table_ids.map((id, i) => (
            <button key={id} className="quiet" onClick={() => open(id)}>
              Open {receipt.names[i]}
            </button>
          ))}
        </div>
      </section>
    );
  return (
    <form className="studio-panel" onSubmit={submit}>
      <h3>Import multiple tables</h3>
      {!table || !draft ? (
        <p>
          Select tables from one connection. Review their fields and the
          relationships you want to bring into the workspace.
        </p>
      ) : (
        <>
          <fieldset disabled={submitting || disabled || checking}>
            <div
              className="batch-modes"
              role="group"
              aria-label="Configure tables"
            >
              {tables.map((t, i) => (
                <button
                  type="button"
                  key={key(t.table)}
                  className="quiet"
                  aria-pressed={index === i}
                  onClick={() => setFocus(key(t.table))}
                >
                  {label(t.table)}
                </button>
              ))}
            </div>
            <label>
              Mirror name
              <input
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <ImportFields
              key={key(table.table)}
              fields={draft.fields}
              change={(fields) => change({ fields })}
              problem={fieldProblem(draft.fields)}
            />
            <SourcePreview
              key={"preview-" + key(table.table)}
              item={{
                ...table,
                columns: payload[index]!.columns.map((c) => c.source),
              }}
              session={session}
              source={source}
              disabled={disabled || submitting}
              fail={fail}
            />
            <h4>Relationships</h4>
            <p>
              Check declared foreign keys between selected tables. Only
              single-column references to supported primary keys can be linked.
            </p>
            <button
              type="button"
              className="quiet"
              disabled={tables.length < 2}
              onClick={() => void inspect()}
            >
              {current ? "Refresh relationships" : "Discover relationships"}
            </button>
            {current && (
              <div className="batch-edges">
                <p>
                  Discovery expires two minutes after the request. Refresh
                  before importing if you need more time.
                </p>
                <p role="status">
                  {current.keys.length
                    ? chosen.length +
                      " of " +
                      current.keys.length +
                      " selected · Read only"
                    : "No compatible relationships found. You can still import the tables."}
                </p>
                {current.keys.map((edge, i) => (
                  <label key={i}>
                    <input
                      type="checkbox"
                      disabled={!available(edge)}
                      checked={available(edge) && !current.skip.includes(i)}
                      onChange={(e) =>
                        setReview({
                          ...current,
                          skip: e.target.checked
                            ? current.skip.filter((n) => n !== i)
                            : [...current.skip, i],
                        })
                      }
                    />
                    <span>
                      {label(edge.child)}.{edge.child_column} →{" "}
                      {label(edge.parent)}.{edge.parent_column}
                      {!available(edge) && " · Include both fields to link"}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <h4>Shared settings</h4>
            <Destination
              session={session}
              value={dataset}
              change={setDataset}
            />
            <SyncOptions
              incremental={incremental}
              setIncremental={setIncremental}
              interval={interval}
              setInterval={setInterval}
              label="Sync interval in minutes"
            />
            <p>
              Import creates a graph occurrence for each mirror and queues the
              first sync immediately. Each table is limited to 1,000 rows and
              512 KiB.
            </p>
            {issue && (
              <p role="alert" className="data-error">
                {issue}
              </p>
            )}
            <button
              className="primary"
              disabled={
                !current ||
                !!issue ||
                !identity.scopes.includes("table_schema") ||
                !identity.scopes.includes("table_read")
              }
            >
              Import {tables.length} tables
            </button>
          </fieldset>
          {checking && <p role="status">Inspecting foreign keys…</p>}
          {error && (
            <p className="data-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </form>
  );
}
