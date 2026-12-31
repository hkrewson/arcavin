import "./sync.css";
import "./catalog.css";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  evolveMirror,
  getMirrorSchema,
  getSourceJob,
  inspectRelationships,
  type ManagedTable,
  type MirrorSchema,
  type ForeignKey,
  type DiscoveredTable,
} from "@arcavin/api-client";
import { message, useCommands, type Session } from "./common";
import { ImportFields, fieldProblem, type FieldChoice } from "./ImportFields";

type Review = {
  id: string;
  fields: FieldChoice[];
  keys: ForeignKey[];
  issues: string[];
  nullable: string[];
};
const same = (a: DiscoveredTable["table"], b: DiscoveredTable["table"]) =>
  a.schema === b.schema && a.table === b.table;
function drift(old: DiscoveredTable, live: DiscoveredTable) {
  if (
    !same(old.table, live.table) ||
    (!live.readable && !live.unsupported_columns?.length)
  )
    return [
      old.table.table + " is unavailable or no longer has a supported key.",
    ];
  return old.columns.flatMap((c) => {
    const next = live.columns.find((n) => n.name === c.name);
    const label = old.table.table + "." + c.name;
    if (!next) return [label + " is missing."];
    if (next.primary_key !== c.primary_key)
      return [label + " changed key status."];
    if (
      next.data_type !== c.data_type ||
      live.unsupported_columns?.includes(c.name)
    )
      return [
        label + " changed from " + c.data_type + " to " + next.data_type + ".",
      ];
    return [];
  });
}
export function MirrorEvolution({
  session,
  table,
  busy,
  saved,
  onUnauthorized,
}: {
  session: Session;
  table: ManagedTable;
  busy: boolean;
  saved: (m: NonNullable<ManagedTable["mirror"]>) => void;
  onUnauthorized: () => void;
}) {
  const [base, setBase] = useState<MirrorSchema>(),
    [peer, setPeer] = useState(""),
    [review, setReview] = useState<Review>(),
    [chosen, setChosen] = useState<ForeignKey[]>([]),
    [loading, setLoading] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  const {
      token,
      identity: { workspace_id: ws },
    } = session,
    m = table.mirror!,
    command = useCommands();
  const names = new Map(
    table.fields
      .filter((f) => f.source_column)
      .map((f) => [f.source_column, f.name]),
  );
  function fail(e: unknown) {
    if (e instanceof ApiError && e.status === 401) onUnauthorized();
    else setError(message(e));
  }
  async function inspect(peerId: string) {
    controller.current?.abort();
    const abort = new AbortController(),
      signal = abort.signal;
    controller.current = abort;
    setLoading(true);
    setError("");
    setReview(undefined);
    setChosen([]);
    setPeer(peerId);
    const timer = setTimeout(() => {
      abort.abort();
      setLoading(false);
      setError("Inspection timed out. Check the agent and retry.");
    }, 125000);
    try {
      const data = await getMirrorSchema(ws, table.id, token, signal);
      if (signal.aborted) return;
      setBase(data);
      const other = data.peers.find((p) => p.id === peerId);
      if (peerId && !other) {
        setPeer("");
        setError("The selected mirror is unavailable. Check again.");
        return;
      }
      const refs = [m.source_table, ...(other ? [other.schema.table] : [])];
      let job = await inspectRelationships(
        ws,
        m.source_id,
        refs,
        crypto.randomUUID(),
        token,
        signal,
      );
      const id = job.id;
      while (
        !signal.aborted &&
        (job.status === "pending" || job.status === "running")
      ) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        if (signal.aborted) return;
        job = await getSourceJob(ws, id, token, signal);
      }
      if (signal.aborted) return;
      const output = job.output;
      if (
        job.id !== id ||
        job.source_id !== m.source_id ||
        job.status !== "complete" ||
        output?.kind !== "relationships" ||
        output.tables.length !== refs.length
      ) {
        setError("Could not inspect the source. Check agent access and retry.");
        return;
      }
      const live = output.tables[0]!;
      const issues = drift(data.schema, live);
      if (other) issues.push(...drift(other.schema, output.tables[1]!));
      const nullable = data.schema.columns
        .filter((c) =>
          live.columns.some(
            (n) => n.name === c.name && n.nullable !== c.nullable,
          ),
        )
        .map((c) => c.name);
      const fields = live.columns.map((source) => {
        const old = names.get(source.name);
        const previous = review?.fields.find(
          (f) =>
            f.source.name === source.name &&
            f.source.data_type === source.data_type,
        );
        const blocked = !!live.unsupported_columns?.includes(source.name);
        return {
          source,
          blocked,
          existing: !!old,
          included: !!old || (!blocked && !!previous?.included),
          name: previous?.name ?? old ?? source.name,
        };
      });
      const keys = output.foreign_keys.filter(
        (k) => same(k.child, m.source_table) || same(k.parent, m.source_table),
      );
      setReview({ id, fields, keys, issues, nullable });
    } catch (e) {
      if (!signal.aborted) fail(e);
    } finally {
      clearTimeout(timer);
      if (!signal.aborted) setLoading(false);
    }
  }
  const columns = (review?.fields ?? [])
    .filter((f) => f.included)
    .map(({ source, name }) => ({ source, name: name.trim() }));
  const added = columns.filter((c) => !names.has(c.source.name)).length;
  const renamed = columns.filter(
    (c) => names.has(c.source.name) && names.get(c.source.name) !== c.name,
  ).length;
  const changed = !!(added || renamed || review?.nullable.length);
  const problem =
    fieldProblem(review?.fields ?? []) ||
    (table.fields.length + added > 100
      ? "A mirror can contain up to 100 fields."
      : "") ||
    (columns.some((c) =>
      table.fields.some(
        (f) =>
          !f.source_column && f.name.toLowerCase() === c.name.toLowerCase(),
      ),
    )
      ? "A local field already uses this name."
      : "");
  const included = (ref: ForeignKey["child"], column: string) =>
    same(ref, m.source_table)
      ? columns.some((c) => c.source.name === column)
      : base?.peers
          .find((p) => p.id === peer)
          ?.schema.columns.some((c) => c.name === column);
  const endpoint = (ref: ForeignKey["child"]) =>
    same(ref, m.source_table) ? table.id : peer;
  const linked = (k: ForeignKey) =>
    base?.links.some(
      (l) =>
        l.parent === endpoint(k.parent) &&
        l.child === endpoint(k.child) &&
        l.child_column === k.child_column,
    );
  const available = (k: ForeignKey) =>
    !linked(k) &&
    included(k.child, k.child_column) &&
    included(k.parent, k.parent_column);
  const relationships = chosen.filter(available);
  async function save() {
    if (
      !review ||
      review.issues.length ||
      problem ||
      saving ||
      (!changed && !relationships.length)
    )
      return;
    const body = {
      expected_version: m.version,
      expected_table_version: table.version,
      columns,
      discovery_id: review.id,
      peer_id: peer || null,
      relationships,
    };
    setSaving(true);
    setError("");
    try {
      const next = await command(["evolve", table.id, body], (request_id) =>
        evolveMirror(ws, table.id, { ...body, request_id }, token),
      );
      setReview(undefined);
      setBase(undefined);
      setPeer("");
      saved(next);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409)
        setError(
          "Check for an active sync, an existing relationship or a changed mapping. Refresh the review before retrying.",
        );
      else fail(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="mirror-evolution" aria-label="Source schema">
      <h4>Source schema</h4>
      <p>
        {m.source_table.schema}.{m.source_table.table} · {names.size} mapped
        fields
      </p>
      {!m.enabled || !names.size ? (
        <p>Enable sync and complete the first import to review mappings.</p>
      ) : (
        <fieldset disabled={busy || loading || saving}>
          <div className="schema-actions">
            <button
              type="button"
              className="quiet"
              onClick={() => void inspect(peer)}
            >
              {loading
                ? "Checking source…"
                : review
                  ? "Refresh review"
                  : "Review source schema"}
            </button>
            {!!base?.peers.length && (
              <label>
                Check relationships with
                <select
                  value={peer}
                  onChange={(e) => void inspect(e.target.value)}
                >
                  <option value="">This table only</option>
                  {base.peers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {review &&
            (review.issues.length ? (
              <div role="alert" className="data-error">
                <p>
                  Mapping blocked. Existing fields and records are preserved.
                </p>
                <ul>
                  {review.issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <>
                <p>
                  Existing fields stay mapped. Select additional columns or
                  change their display names. Refresh after two minutes and
                  reselect any relationships.
                </p>
                {!!review.nullable.length && (
                  <p>
                    Nullability changed for {review.nullable.join(", ")}.
                    Applying accepts this change.
                  </p>
                )}
                <ImportFields
                  fields={review.fields}
                  change={(fields) => setReview({ ...review, fields })}
                  problem={problem}
                />
                <h4>Source relationships</h4>
                {!review.keys.length && (
                  <p>No compatible foreign keys found in this selection.</p>
                )}
                {review.keys.map((k, i) => (
                  <label className="inline-check" key={i}>
                    <input
                      type="checkbox"
                      disabled={!available(k)}
                      checked={relationships.includes(k)}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked
                            ? [...chosen, k]
                            : chosen.filter((x) => x !== k),
                        )
                      }
                    />
                    {k.child.table}.{k.child_column} → {k.parent.table}.
                    {k.parent_column}
                    {linked(k)
                      ? " · Already linked"
                      : !available(k) && " · Map both columns first"}
                  </label>
                ))}
                <p role="status">
                  {added} new {added === 1 ? "field" : "fields"} · {renamed}{" "}
                  renamed · {relationships.length} read-only{" "}
                  {relationships.length === 1
                    ? "relationship"
                    : "relationships"}{" "}
                  selected
                </p>
                {changed && (
                  <p>
                    A full sync will fill new fields. They remain empty until it
                    succeeds. Your sync schedule and local fields are preserved.
                  </p>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={!!problem || (!changed && !relationships.length)}
                  onClick={() => void save()}
                >
                  {saving
                    ? "Applying…"
                    : changed
                      ? "Apply mapping and sync"
                      : "Add relationships"}
                </button>
              </>
            ))}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
    </section>
  );
}
