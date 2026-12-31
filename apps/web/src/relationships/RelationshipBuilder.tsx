import { useEffect, useState } from "react";
import {
  ApiError,
  getTable,
  getPermissions,
  reviewRelationship,
  createRelationship,
} from "@arcavin/api-client";
import type {
  RelationshipGraph,
  ManagedTable,
  RelationshipReview,
} from "@arcavin/api-client";
import { message, useCommands } from "./common";
import type { Session } from "./common";
export function RelationshipBuilder({
  session,
  graph,
  onSaved,
  onClose,
  onUnauthorized,
}: {
  session: Session;
  graph: RelationshipGraph;
  onSaved: () => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [parent, setParent] = useState(""),
    [child, setChild] = useState(""),
    [kind, setKind] = useState<"native" | "platform">("platform"),
    [field, setField] = useState(""),
    [name, setName] = useState("");
  const [tables, setTables] = useState<{
      parent: ManagedTable;
      child: ManagedTable;
    } | null>(null),
    [allowed, setAllowed] = useState(false),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [review, setReview] = useState<{
    result: RelationshipReview;
    body: {
      name: string;
      parent_occurrence: string;
      child_occurrence: string;
      kind: "native" | "platform";
      child_field: string | null;
      expected_parent_version: number;
      expected_child_version: number;
    };
  } | null>(null);
  const command = useCommands();
  const p = graph.occurrences.find((o) => o.id === parent),
    c = graph.occurrences.find((o) => o.id === child);
  useEffect(() => {
    let stopped = false;
    setTables(null);
    setAllowed(false);
    setReview(null);
    setField("");
    if (!p || !c) return;
    setLoading(true);
    Promise.all([
      getTable(ws, p.table_id, token),
      getTable(ws, c.table_id, token),
      getPermissions(ws, p.table_id, token),
      getPermissions(ws, c.table_id, token),
    ])
      .then(([parent, child, pr, cr]) => {
        if (!stopped) {
          setTables({ parent, child });
          setAllowed(pr.schema && cr.schema);
        }
      })
      .catch((e) => {
        if (!stopped) {
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
          else setError(message(e));
        }
      })
      .finally(() => {
        if (!stopped) setLoading(false);
      });
    return () => {
      stopped = true;
    };
  }, [p?.table_id, c?.table_id, ws, token]);
  useEffect(() => {
    if (!p || !c) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function permissions() {
      try {
        const [pr, cr] = await Promise.all([
          getPermissions(ws, p!.table_id, token),
          getPermissions(ws, c!.table_id, token),
        ]);
        if (!stopped) {
          setAllowed(pr.schema && cr.schema);
          if (!pr.schema || !cr.schema) setReview(null);
        }
      } catch (e) {
        if (!stopped) {
          setAllowed(false);
          setReview(null);
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
        }
      }
      if (!stopped) timer = setTimeout(permissions, 5000);
    }
    timer = setTimeout(permissions, 5000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [p?.table_id, c?.table_id, ws, token]);
  const nativeAllowed = tables && !tables.parent.mirror && !tables.child.mirror;
  function change(fn: () => void) {
    setReview(null);
    setError("");
    fn();
  }
  async function check() {
    if (!p || !c) return;
    setBusy(true);
    setError("");
    setReview(null);
    try {
      const [pt, ct] = await Promise.all([
        getTable(ws, p.table_id, token),
        getTable(ws, c.table_id, token),
      ]);
      const body = {
        name,
        parent_occurrence: parent,
        child_occurrence: child,
        kind,
        child_field: kind === "native" ? field : null,
        expected_parent_version: pt.version,
        expected_child_version: ct.version,
      };
      const result = await reviewRelationship(
        ws,
        { ...body, request_id: crypto.randomUUID() },
        token,
      );
      setReview({ result, body });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!review) return;
    setBusy(true);
    setError("");
    try {
      await command(["relationship", review.body], (request_id) =>
        createRelationship(ws, { ...review.body, request_id }, token),
      );
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else {
        setError(message(e));
        if (e instanceof ApiError && [403, 404, 409].includes(e.status))
          setReview(null);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="studio-panel"
      aria-labelledby="relationship-builder-title"
    >
      <div className="panel-heading">
        <h3 id="relationship-builder-title">New relationship</h3>
        <button className="quiet" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      <p>
        Choose the parent and child roles. Each child has at most one parent in
        this relationship.
      </p>
      <fieldset disabled={busy}>
        <label>
          Relationship name
          <input
            value={name}
            maxLength={120}
            onChange={(e) => change(() => setName(e.target.value))}
          />
        </label>
        <label>
          Parent occurrence
          <select
            value={parent}
            onChange={(e) => change(() => setParent(e.target.value))}
          >
            <option value="">Choose a parent</option>
            {graph.occurrences.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Child occurrence
          <select
            value={child}
            onChange={(e) => change(() => setChild(e.target.value))}
          >
            <option value="">Choose a child</option>
            {graph.occurrences
              .filter((o) => o.id !== parent)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Enforcement
          <select
            value={kind}
            onChange={(e) =>
              change(() => {
                setKind(e.target.value as "native" | "platform");
                setField("");
              })
            }
          >
            <option value="platform">Platform link</option>
            <option value="native" disabled={!nativeAllowed}>
              Native reference
            </option>
          </select>
        </label>
        {kind === "native" && (
          <label>
            Child reference field
            <select
              value={field}
              onChange={(e) => change(() => setField(e.target.value))}
            >
              <option value="">Choose a UUID field</option>
              {tables?.child.fields
                .filter((f) => f.kind === "uuid" && !f.source_column)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <p className="permission-note">
          {kind === "native"
            ? "Creates a database constraint. Existing non-null references must match parent records."
            : "Stores links in this workspace. Source data is unchanged."}{" "}
          Deleting linked records is restricted.
        </p>
        {loading && <p role="status">Loading endpoint permissions…</p>}
        {tables && !allowed && (
          <p>Schema permission is required on both tables.</p>
        )}
        <button
          className="primary"
          disabled={
            !allowed ||
            !p ||
            !c ||
            parent === child ||
            !name.trim() ||
            (kind === "native" && (!nativeAllowed || !field))
          }
          onClick={() => void check()}
        >
          Review relationship
        </button>
      </fieldset>
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {review && p && c && (
        <div className="review-box">
          <h4>Review before creating</h4>
          <p>
            {p.name} → {c.name} · One to many · Parent record ID
          </p>
          <p>
            {review.result.orphan_count} orphan references ·{" "}
            {review.result.null_count} empty references
          </p>
          <p>
            {review.result.valid
              ? "Validation passed. The server will check again when applying."
              : "Resolve orphan references before creating this relationship."}
          </p>
          <button
            className="primary"
            disabled={busy || !allowed || !review.result.valid}
            onClick={() => void apply()}
          >
            Create relationship
          </button>
        </div>
      )}
    </section>
  );
}
