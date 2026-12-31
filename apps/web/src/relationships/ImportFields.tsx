import { useEffect, useState } from "react";
import {
  listDatasets,
  type DatasetView,
  type DiscoveredTable,
} from "@arcavin/api-client";
import type { Session } from "./common";
type SourceColumn = DiscoveredTable["columns"][number];
export type FieldChoice = {
  source: SourceColumn;
  name: string;
  included: boolean;
  blocked: boolean;
  existing?: boolean;
};

export function fieldProblem(fields: FieldChoice[]) {
  const names = new Set<string>();
  for (const field of fields) {
    if (!field.included) continue;
    const name = field.name.trim().toLowerCase();
    if (!name || name.length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(name))
      return "Give every selected field a name of 1–120 characters.";
    if (names.has(name)) return "Selected field names must be unique.";
    names.add(name);
  }
  return "";
}
function targetKind(type: string) {
  if (["int2", "int4", "int8", "numeric"].includes(type)) return "Decimal";
  if (type === "uuid") return "UUID";
  if (type === "bool") return "Checkbox";
  return "Text";
}
export function ImportFields({
  fields,
  change,
  problem,
}: {
  fields: FieldChoice[];
  change: (fields: FieldChoice[]) => void;
  problem: string;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const shown = fields.filter((f) =>
    [f.source.name, f.name].some((n) => n.toLowerCase().includes(term)),
  );
  function update(
    field: FieldChoice,
    patch: Partial<Pick<FieldChoice, "name" | "included">>,
  ) {
    change(fields.map((f) => (f === field ? { ...f, ...patch } : f)));
  }
  return (
    <section className="import-fields" aria-label="Column mapping">
      <div className="mapping-actions">
        <strong role="status">
          {fields.filter((f) => f.included).length} of {fields.length} selected
        </strong>
        <button
          type="button"
          className="quiet"
          onClick={() =>
            change(fields.map((f) => ({ ...f, included: !f.blocked })))
          }
        >
          Select all
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() =>
            change(
              fields.map((f) => ({
                ...f,
                included: !!f.existing || f.source.primary_key,
              })),
            )
          }
        >
          {fields.some((f) => f.existing) ? "Keep existing" : "Key only"}
        </button>
      </div>
      {fields.length > 8 && (
        <input
          type="search"
          aria-label="Find a column"
          placeholder="Find a column"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="mapping-row mapping-head">
        <span>Source column</span>
        <span>Mirror field</span>
      </div>
      <div className="mapping-scroll">
        {shown.map((field) => {
          const { source: c, included, name } = field;
          return (
            <div key={c.name} className="mapping-row">
              <label>
                <input
                  type="checkbox"
                  aria-label={"Include " + c.name}
                  disabled={field.existing || c.primary_key || field.blocked}
                  checked={included}
                  onChange={(e) =>
                    update(field, { included: e.target.checked })
                  }
                />
                <span>
                  {c.name}
                  <small>
                    {field.existing
                      ? "Mapped · "
                      : field.existing === false && !field.blocked
                        ? "Available · "
                        : ""}
                    {c.primary_key ? "Primary key · " : ""}
                    {c.data_type}
                    {c.nullable ? " · nullable" : ""}
                  </small>
                </span>
              </label>
              <div>
                <input
                  aria-label={"Field name for " + c.name}
                  disabled={!included}
                  value={name}
                  maxLength={120}
                  onChange={(e) => update(field, { name: e.target.value })}
                />
                <small>
                  {included
                    ? targetKind(c.data_type)
                    : field.blocked
                      ? "Unsupported type"
                      : "Excluded"}
                </small>
              </div>
            </div>
          );
        })}
        {!shown.length && <p>No matching columns.</p>}
      </div>
      {problem && (
        <p className="data-error" role="alert">
          {problem}
        </p>
      )}
      <p>
        Preview and sync use only selected columns. The primary key keeps
        records linked. You can add columns later in sync settings.
      </p>
    </section>
  );
}
export function Destination({
  session,
  value,
  change,
}: {
  session: Session;
  value: string;
  change: (value: string) => void;
}) {
  const {
    identity: { workspace_id: ws },
    token,
  } = session;
  const [datasets, setDatasets] = useState<DatasetView[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    listDatasets(ws, token)
      .then((rows) => {
        if (active) setDatasets(rows);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [ws, token]);
  return (
    <label>
      Destination dataset
      <select value={value} onChange={(e) => change(e.target.value)}>
        {!datasets.some((d) => d.id === ws) && (
          <option value={ws}>Workspace default</option>
        )}
        {datasets.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
      {failed && (
        <span>Could not load other datasets. Refresh Sources to retry.</span>
      )}
    </label>
  );
}
