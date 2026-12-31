import { useEffect, useState } from "react";
import {
  getTable,
  listTables,
  reviewConnection,
  ApiError,
  type ManagedTable,
  type ConnectionPlan,
  type TableView,
  type RelationshipReview,
} from "@arcavin/api-client";
import { message } from "./common";
import "./relationships.css";
export type Plan = Omit<ConnectionPlan, "request_id">;
type Field = Plan["fields"][number];
export function ConnectForm({
  ws,
  token,
  initial,
  field,
  save,
  cancel,
  busy,
  unauthorized,
}: {
  ws: string;
  token: string;
  initial?: string;
  field?: Omit<Field, "children"> & { version: number };
  save: (plan: Plan) => Promise<void>;
  cancel: () => void;
  busy: boolean;
  unauthorized: () => void;
}) {
  const [tables, setTables] = useState<TableView[]>([]),
    [from, start] = useState(initial || ""),
    [to, end] = useState(""),
    [pair, load] = useState<ManagedTable[]>([]);
  const [many, setMany] = useState(false),
    [relation, rename] = useState<string>(),
    [description, describe] = useState(""),
    [add, setAdd] = useState(true),
    [label, setLabel] = useState<string>(),
    [reverse, setReverse] = useState(false),
    [back, setBack] = useState<string>(),
    [display, show] = useState(""),
    [operation, aggregate] = useState<NonNullable<Field["operation"]>>("sum"),
    [reference, map] = useState("");
  const [error, fail] = useState(""),
    [checking, check] = useState(false),
    [review, report] = useState<{ key: string; result: RelationshipReview }>();
  function problem(e: unknown) {
    if (e instanceof ApiError && e.status === 401) unauthorized();
    else fail(message(e));
  }
  useEffect(() => {
    let active = true;
    listTables(ws, token)
      .then((t) => {
        if (active) {
          setTables(t);
          start((v) => v || t[0]?.id || "");
        }
      })
      .catch((e) => active && problem(e));
    return () => {
      active = false;
    };
  }, [ws, token]);
  useEffect(() => {
    let active = true;
    load([]);
    show("");
    map("");
    if (from && to) {
      fail("");
      Promise.all([getTable(ws, from, token), getTable(ws, to, token)])
        .then((p) => active && load(p))
        .catch((e) => active && problem(e));
    }
    return () => {
      active = false;
    };
  }, [from, to, ws, token]);
  const [a, b] = pair,
    parent = many ? a : b,
    child = many ? b : a;
  const kind = field?.kind ?? "linked_record";
  const targets =
    b?.fields.filter((f) =>
      kind === "rollup"
        ? ["decimal", "currency", "percent", "rating"].includes(f.kind)
        : !f.related &&
          !["formula", "attachment", "multi_select", "collaborator"].includes(
            f.kind,
          ),
    ) || [];
  const refs =
    child?.fields.filter((f) => f.kind === "uuid" && !f.related) || [];
  const name = relation ?? (a && b ? a.name + " → " + b.name : "");
  const first = field?.name ?? label ?? b?.name ?? "",
    second = back ?? a?.name ?? "";
  const plan: Plan = {
    parent_table: parent?.id || "",
    child_table: child?.id || "",
    expected_parent_version: parent?.version || 0,
    expected_child_version: child?.version || 0,
    name: name.trim(),
    description,
    child_field: reference || null,
    fields: [],
  };
  if (add)
    plan.fields.push({
      name: first.trim(),
      kind,
      children: many,
      description: field?.description,
      position: field?.position,
      target_field: display || null,
      operation: kind === "rollup" ? operation : null,
    });
  if (reverse)
    plan.fields.push({
      name: second.trim(),
      kind: "linked_record",
      children: !many,
      target_field:
        a?.fields.find((f) => f.kind === "text" && !f.related)?.id || null,
    });
  const key = JSON.stringify(plan),
    result = review?.key === key ? review.result : null;
  const stale = field && a && field.version !== a.version;
  async function submit() {
    fail("");
    if (reference && !result) {
      check(true);
      try {
        report({
          key,
          result: await reviewConnection(
            ws,
            { ...plan, request_id: crypto.randomUUID() },
            token,
          ),
        });
      } catch (e) {
        problem(e);
      } finally {
        check(false);
      }
    } else await save(plan);
  }
  const choices = tables.map((t) => (
    <option key={t.id} value={t.id}>
      {t.dataset_name ? t.dataset_name + " / " : ""}
      {t.name}
    </option>
  ));
  return (
    <fieldset className="rel-form" disabled={busy || checking}>
      {!field && (
        <label>
          From table
          <select
            value={from}
            onChange={(e) => {
              start(e.target.value);
              end("");
            }}
          >
            {choices}
          </select>
        </label>
      )}
      <label>
        Link to table
        <select value={to} onChange={(e) => end(e.target.value)}>
          <option value="">Choose a table</option>
          {choices}
        </select>
      </label>
      {a && b && parent && child && (
        <>
          <div className="rel-line">
            {[false, true].map((v) => (
              <label key={String(v)}>
                <input
                  type="radio"
                  name="direction"
                  checked={v === many}
                  onChange={() => {
                    setMany(v);
                    map("");
                  }}
                />
                {v ? "Multiple records" : "One record"}
              </label>
            ))}
          </div>
          <p>
            Each record in <strong>{a.name}</strong> can link to{" "}
            {many ? "many records" : "one record"} in <strong>{b.name}</strong>.
            Each record on the other side can link to {many ? "one" : "many"}.
          </p>
          <label>
            Relationship name
            <input
              maxLength={120}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <label>
            Description (optional)
            <textarea
              maxLength={280}
              value={description}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          {!field && (
            <>
              <label className="rel-check">
                <input
                  type="checkbox"
                  checked={add}
                  onChange={(e) => setAdd(e.target.checked)}
                />
                Add linked field in {a.name}
              </label>
              {add && (
                <label>
                  Field name
                  <input
                    value={first}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          {add && kind !== "count" && (
            <label>
              {kind === "linked_record" ? "Display field" : "Related field"}
              <select value={display} onChange={(e) => show(e.target.value)}>
                <option value="">
                  {kind === "linked_record"
                    ? "Record ID"
                    : targets.length
                      ? "Choose a field"
                      : "No eligible fields"}
                </option>
                {targets.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === "rollup" && (
            <label>
              Calculation
              <select
                value={operation}
                onChange={(e) => aggregate(e.target.value as typeof operation)}
              >
                {["sum", "average", "min", "max"].map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          )}
          <label className="rel-check">
            <input
              type="checkbox"
              checked={reverse}
              onChange={(e) => setReverse(e.target.checked)}
            />
            Add reverse link in {b.name}
          </label>
          {reverse && (
            <label>
              Reverse field name
              <input value={second} onChange={(e) => setBack(e.target.value)} />
            </label>
          )}
          {!a.mirror && !b.mirror && !!refs.length && (
            <details>
              <summary>Advanced reference</summary>
              <label>
                Reference in {child.name}
                <select value={reference} onChange={(e) => map(e.target.value)}>
                  <option value="">Store links separately</option>
                  {refs.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              {reference && (
                <p>
                  Values must match record IDs in {parent.name}. Linked records
                  block deletion of their parent.
                </p>
              )}
            </details>
          )}
          {result && (
            <p role="status">
              {result.null_count} empty · {result.orphan_count} unmatched.{" "}
              {result.valid
                ? "Ready to connect."
                : "Resolve unmatched references before continuing."}
            </p>
          )}
          {stale && (
            <p role="alert">
              The table has changed. Reopen the field to continue.
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="rel-line">
        <button type="button" className="quiet" onClick={cancel}>
          {field ? "Use existing relationship" : "Cancel"}
        </button>
        <button
          className="primary"
          type="button"
          disabled={
            !a ||
            !b ||
            !!stale ||
            !name.trim() ||
            plan.fields.some((f) => !f.name) ||
            (["lookup", "rollup"].includes(kind) && !display) ||
            result?.valid === false
          }
          onClick={submit}
        >
          {checking
            ? "Checking…"
            : reference && !result
              ? "Check references"
              : field
                ? "Create relationship and field"
                : "Create relationship"}
        </button>
      </div>
    </fieldset>
  );
}
