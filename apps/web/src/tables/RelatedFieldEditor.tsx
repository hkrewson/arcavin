import { useState, useEffect } from "react";
import {
  getRelationshipGraph,
  getTable,
  type FieldKind,
  type FieldView,
  type ManagedTable,
  type RelatedSpec,
} from "@arcavin/api-client";

export function isRelated(kind: FieldKind) {
  return ["linked_record", "lookup", "rollup", "count"].includes(kind);
}
export function relatedDescription(field: FieldView) {
  const r = field.related;
  return r
    ? [
        r.relationship_name,
        r.spec.children ? "Children" : "Parent",
        r.target_name,
        r.spec.operation,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
}
export function RelatedFieldEditor({
  initial,
  kind,
  table,
  token,
  change,
}: {
  initial?: string;
  kind: FieldKind;
  table: ManagedTable;
  token: string;
  change: (spec: RelatedSpec | null) => void;
}) {
  const ws = table.workspace_id;
  const [paths, setPaths] =
    useState<{ key: string; name: string; target: string }[]>();
  const [path, setPath] = useState(initial || "");
  const [sources, setSources] = useState<FieldView[]>();
  const [target, setTarget] = useState("");
  const [operation, setOperation] =
    useState<NonNullable<RelatedSpec["operation"]>>("sum");
  const [error, setError] = useState("");
  const selected = paths?.find((p) => p.key === path);
  useEffect(() => {
    let active = true;
    getRelationshipGraph(ws, token)
      .then((graph) => {
        if (active)
          setPaths(
            graph.relationships.flatMap((r) => [
              ...(r.parent_table === table.id
                ? [
                    {
                      key: r.id + ":children",
                      name: r.name + " · Children",
                      target: r.child_table,
                    },
                  ]
                : []),
              ...(r.child_table === table.id
                ? [
                    {
                      key: r.id + ":parent",
                      name: r.name + " · Parent",
                      target: r.parent_table,
                    },
                  ]
                : []),
            ]),
          );
      })
      .catch(() => {
        if (active)
          setError("Could not load relationships. Reopen the field to retry.");
      });
    return () => {
      active = false;
    };
  }, [ws, token, table.id]);
  useEffect(() => {
    if (!selected || kind === "count") return;
    let active = true;
    getTable(ws, selected.target, token)
      .then((t) => {
        if (active)
          setSources(
            t.fields.filter((f) =>
              kind === "rollup"
                ? ["decimal", "percent", "currency", "rating"].includes(f.kind)
                : !f.related &&
                  ![
                    "formula",
                    "attachment",
                    "multi_select",
                    "collaborator",
                  ].includes(f.kind),
            ),
          );
      })
      .catch(() => {
        if (active) setError("The related fields are unavailable.");
      });
    return () => {
      active = false;
    };
  }, [selected, kind, ws, token]);
  useEffect(() => {
    const [relationship_id, direction] = path.split(":");
    if (
      !selected ||
      !relationship_id ||
      error ||
      (["lookup", "rollup"].includes(kind) &&
        !sources?.some((f) => f.id === target))
    ) {
      change(null);
      return;
    }
    change({
      relationship_id,
      children: direction === "children",
      target_field: target || null,
      operation: kind === "rollup" ? operation : null,
    });
  }, [kind, path, error, target, operation, sources, change, selected]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!paths && !error && <p>Loading relationships…</p>}
      {paths?.length === 0 && (
        <p>No relationships yet. Choose a table to link below.</p>
      )}
      {!!paths?.length && (
        <label>
          Relationship
          <select
            aria-label="Relationship"
            required
            value={path}
            onChange={(e) => {
              setSources(undefined);
              setTarget("");
              setError("");
              setPath(e.target.value);
            }}
          >
            <option value="">Choose a relationship</option>
            {paths.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && kind !== "count" && (
        <label>
          {kind === "linked_record" ? "Display field" : "Related field"}
          <select
            aria-label="Related field"
            value={target}
            required={kind !== "linked_record"}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">
              {kind === "linked_record"
                ? "Record ID"
                : !sources
                  ? "Loading…"
                  : sources.length
                    ? "Choose a field"
                    : "No eligible fields"}
            </option>
            {sources?.map((f) => (
              <option value={f.id} key={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === "rollup" && (
        <label>
          Aggregate
          <select
            aria-label="Aggregate"
            value={operation}
            onChange={(e) => setOperation(e.target.value as typeof operation)}
          >
            <option value="sum">Sum</option>
            <option value="average">Average</option>
            <option value="min">Minimum</option>
            <option value="max">Maximum</option>
          </select>
        </label>
      )}
      {selected && (
        <p>
          {kind === "linked_record"
            ? "Open a cell to manage links in record details."
            : kind === "count"
              ? "Counts every linked record, including those with empty values."
              : kind === "rollup"
                ? "Uses every linked numeric value. Empty values are skipped."
                : path.endsWith(":children")
                  ? "Shows up to 20 values in record ID order."
                  : "Shows the parent’s value."}
        </p>
      )}
    </>
  );
}
