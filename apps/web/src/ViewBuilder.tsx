import { useEffect, useState } from "react";
import {
  getTable,
  listTables,
  type TableView,
  type FieldView,
  type Layout,
  type ViewPage,
  type SaveView,
} from "@arcavin/api-client";
import { Choices, formatted } from "./tables/FieldValues";

type Rule = Layout["filters"][number];
type Op = Rule["op"];
const labels: Record<Op, string> = {
  eq: "is",
  ne: "is not",
  contains: "contains",
  gt: "greater than",
  lt: "less than",
  gte: "at least",
  lte: "at most",
  empty: "is empty",
  filled: "has a value",
};
function operators(f: FieldView): Op[] {
  const ops: Op[] = [];
  if (!["multi_select", "attachment"].includes(f.kind)) ops.push("eq", "ne");
  if (["text", "multi_select"].includes(f.kind)) ops.push("contains");
  if (["decimal", "currency", "percent", "rating", "date"].includes(f.kind))
    ops.push("gt", "gte", "lt", "lte");
  return [...ops, "empty", "filled"];
}
export function rule(f: FieldView, op = operators(f)[0]!): Rule {
  return {
    field: f.id,
    op,
    value: op === "empty" || op === "filled" ? null : "",
  };
}
export function filterTitle(f: FieldView, r: Rule) {
  const value =
    r.value == null
      ? ""
      : f.kind === "multi_select"
        ? r.value
        : formatted(f, r.value);
  return [f.name, labels[r.op], value].join(" ").trim();
}
function Operand({
  field: f,
  index,
  value,
  change,
}: {
  field: FieldView;
  index: number;
  value: string;
  change: (value: string) => void;
}) {
  const props = {
    "aria-label": "Filter value " + index,
    required: true,
    value,
    onChange: (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
      change(e.target.value),
  };
  return [
    "checkbox",
    "rating",
    "collaborator",
    "single_select",
    "multi_select",
  ].includes(f.kind) ? (
    <select {...props}>
      <option value="">Choose a value</option>
      {f.kind === "checkbox" ? (
        <>
          <option value="true">Checked</option>
          <option value="false">Unchecked</option>
        </>
      ) : (
        <Choices field={f} />
      )}
    </select>
  ) : (
    <input
      {...props}
      type={f.kind === "date" ? "date" : "text"}
      maxLength={1024}
      placeholder={f.kind === "percent" ? "15 means 15%" : "Value"}
    />
  );
}
export function ViewBuilder({
  personal,
  jump,
  ws,
  token,
  current,
  initial,
  busy,
  cancel,
  save,
}: {
  personal?: boolean;
  jump: string;
  ws: string;
  token: string;
  current?: { id: string; name: string; page: ViewPage };
  initial: string;
  busy: boolean;
  cancel: () => void;
  save: (data: Omit<SaveView, "request_id">) => void;
}) {
  useEffect(() => {
    if (jump) document.getElementById("view-" + jump)?.focus();
  }, [jump]);
  const [tables, setTables] = useState<TableView[]>([]);
  const [table, setTable] = useState(current?.page.table_id ?? initial);
  const [fields, setFields] = useState<FieldView[]>(current?.page.fields ?? []);
  const [name, setName] = useState(current?.name ?? "");
  const [layout, setLayout] = useState<Layout>(
    current?.page.layout ?? { filters: [], sorts: [], hidden: [], group: null },
  );
  const [error, setError] = useState("");
  const { hidden } = layout;
  useEffect(() => {
    if (current) return;
    let active = true;
    listTables(ws, token)
      .then((list) => {
        if (active) {
          setTables(list);
          if (!list.some((t) => t.id === table)) {
            setTable(list[0]?.id ?? "");
            setFields([]);
          }
        }
      })
      .catch(() => {
        if (active) setError("Unable to load tables.");
      });
    return () => {
      active = false;
    };
  }, [ws, token, !!current]);
  useEffect(() => {
    if (current || !table) return;
    let active = true;
    setError("");
    getTable(ws, table, token)
      .then((t) => {
        if (active) setFields(t.fields);
      })
      .catch(() => {
        if (active) setError("Unable to load fields.");
      });
    return () => {
      active = false;
    };
  }, [ws, token, table, !!current]);
  function patch(change: Partial<Layout>) {
    setLayout({ ...layout, ...change });
  }
  return (
    <form
      className="view-builder"
      aria-busy={busy}
      data-dirty={
        name !== (current?.name ?? "") ||
        JSON.stringify(layout) !==
          JSON.stringify(
            current?.page.layout ?? {
              filters: [],
              sorts: [],
              hidden: [],
              group: null,
            },
          )
      }
      onSubmit={(e) => {
        e.preventDefault();
        save({
          id: current?.id ?? null,
          table_id: table,
          expected_version: current?.page.version ?? 0,
          name,
          layout,
        });
      }}
    >
      <fieldset disabled={busy}>
        <legend>{current ? "Edit view" : "New view"}</legend>
        <div className="builder-row">
          <label>
            View name
            <input
              autoFocus
              required
              maxLength={120}
              placeholder="Name this view"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {!current && (
            <label>
              Source table
              <select
                aria-label="Source table"
                value={table}
                onChange={(e) => {
                  setFields([]);
                  setTable(e.target.value);
                  patch({ filters: [], sorts: [], group: null, hidden: [] });
                }}
              >
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {!fields.length && <p>Choose a table with at least one field.</p>}
        <LayoutControls {...{ fields, layout, patch }} />
        <div className="builder-row view-save">
          <button
            className="primary"
            disabled={!name.trim() || !!error || hidden.length >= fields.length}
          >
            {current ? "Save view" : "Create view"}
          </button>
          <button type="button" className="quiet" onClick={cancel}>
            Cancel
          </button>
          <span>
            {personal
              ? "Only you can see these changes."
              : current
                ? "Changes apply to everyone with access."
                : "Only owners can see this view until shared."}
          </span>
        </div>
      </fieldset>
    </form>
  );
}

export function Conditions({
  eligible,
  filters,
  patch,
  add = "Add filter",
}: {
  eligible: FieldView[];
  filters: Rule[];
  patch: (change: { filters: Rule[] }) => void;
  add?: string;
}) {
  function replace(i: number, r: Rule) {
    patch({ filters: filters.map((x, n) => (n === i ? r : x)) });
  }
  return (
    <>
      {" "}
      {filters.map((r, i) => {
        const f = eligible.find((x) => x.id === r.field);
        if (!f)
          return (
            <p key={i}>
              Field unavailable{" "}
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  patch({ filters: filters.filter((_, n) => i !== n) })
                }
              >
                Remove condition
              </button>
            </p>
          );
        return (
          <div className="builder-row" key={i}>
            <span>{i ? "And" : "Where"}</span>
            <select
              aria-label={"Filter field " + (i + 1)}
              value={r.field}
              onChange={(e) =>
                replace(i, rule(eligible.find((x) => x.id === e.target.value)!))
              }
            >
              {eligible.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              aria-label={"Condition " + (i + 1)}
              value={r.op}
              onChange={(e) => replace(i, rule(f, e.target.value as Op))}
            >
              {operators(f).map((op) => (
                <option key={op} value={op}>
                  {labels[op]}
                </option>
              ))}
            </select>
            {r.value != null && (
              <Operand
                field={f}
                value={r.value}
                index={i + 1}
                change={(value) => replace(i, { ...r, value })}
              />
            )}
            <button
              type="button"
              className="quiet"
              aria-label={"Remove filter " + (i + 1)}
              onClick={() =>
                patch({ filters: filters.filter((_, n) => i !== n) })
              }
            >
              ×
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="quiet"
        disabled={!eligible.length || filters.length >= 16}
        onClick={() => patch({ filters: [...filters, rule(eligible[0]!)] })}
      >
        {add}
      </button>
    </>
  );
}

export function LayoutControls({
  layout,
  patch,
  fields,
  focus,
}: {
  layout: Layout;
  patch: (change: Partial<Layout>) => void;
  fields: FieldView[];
  focus?: string;
}) {
  const [query, setQuery] = useState("");
  const { filters, sorts, hidden, group } = layout;
  const matches = fields.filter((f) =>
    f.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const eligible = fields.filter((f) => f.kind !== "formula" && !f.related);
  const sortable = eligible.filter(
    (f) => !["multi_select", "attachment"].includes(f.kind),
  );
  const available = sortable.filter(
    (f) => f.id !== group && !sorts.some((s) => s.field === f.id),
  );
  const options = (items: FieldView[]) =>
    items.map((f) => (
      <option key={f.id} value={f.id}>
        {f.name}
      </option>
    ));
  return (
    <>
      {" "}
      <section
        hidden={!!focus && focus !== "Filter"}
        id="view-filters"
        tabIndex={-1}
      >
        <h3>
          Filters <small>{filters.length} of 16</small>
        </h3>
        <Conditions eligible={eligible} filters={filters} patch={patch} />
        <p>
          New records inherit exact matches. All filters must match when
          creating a record.
        </p>
      </section>
      <section
        hidden={!!focus && focus !== "Sort" && focus !== "Group"}
        id="view-order"
        tabIndex={-1}
      >
        <h3>
          Grouping and order <small>{sorts.length} of 5 sorts</small>
        </h3>
        <div className="builder-row">
          <label>
            Group by
            <select
              aria-label="Group by"
              value={group ?? ""}
              onChange={(e) =>
                patch({
                  group: e.target.value || null,
                  sorts: sorts.filter((s) => s.field !== e.target.value),
                })
              }
            >
              <option value="">No grouping</option>
              {options(sortable)}
            </select>
          </label>
        </div>
        {sorts.map((s, i) => (
          <div key={i} className="builder-row">
            <span>{i ? "Then" : "Sort"}</span>
            <select
              aria-label={"Sort field " + (i + 1)}
              value={s.field}
              onChange={(e) =>
                patch({
                  sorts: sorts.map((x, n) =>
                    n === i ? { ...s, field: e.target.value } : x,
                  ),
                })
              }
            >
              {options(
                sortable.filter(
                  (f) => f.id === s.field || available.includes(f),
                ),
              )}
            </select>
            <select
              aria-label={"Order " + (i + 1)}
              value={s.descending ? "desc" : "asc"}
              onChange={(e) =>
                patch({
                  sorts: sorts.map((x, n) =>
                    n === i
                      ? { ...s, descending: e.target.value === "desc" }
                      : x,
                  ),
                })
              }
            >
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
            {i > 0 && (
              <button
                type="button"
                className="quiet"
                aria-label={"Move sort " + (i + 1) + " up"}
                onClick={() => {
                  const next = sorts.slice();
                  next[i] = next[i - 1]!;
                  next[i - 1] = s;
                  patch({ sorts: next });
                }}
              >
                ↑
              </button>
            )}
            <button
              type="button"
              className="quiet"
              aria-label={"Remove sort " + (i + 1)}
              onClick={() => patch({ sorts: sorts.filter((_, n) => i !== n) })}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="quiet"
          disabled={!available.length || sorts.length >= 5}
          onClick={() =>
            patch({
              sorts: [...sorts, { field: available[0]!.id, descending: false }],
            })
          }
        >
          Add sort
        </button>
      </section>
      <section
        hidden={!!focus && focus !== "Fields"}
        id="view-columns"
        tabIndex={-1}
      >
        <h3>
          Visible columns{" "}
          <small>
            {fields.length - hidden.length} of {fields.length}
          </small>
        </h3>
        <div className="builder-row">
          <input
            type="search"
            aria-label="Find columns"
            placeholder="Find columns"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="quiet"
            disabled={!hidden.length}
            onClick={() => patch({ hidden: [] })}
          >
            Show all
          </button>
          <button
            type="button"
            className="quiet"
            disabled={!matches.length}
            onClick={() =>
              patch({
                hidden: fields
                  .filter((f) => !matches.includes(f))
                  .map((f) => f.id),
              })
            }
          >
            Show only matches
          </button>
        </div>
        {!matches.length && <p>No matching columns.</p>}
        {fields.length > 0 && hidden.length >= fields.length && (
          <p role="alert">Keep at least one column visible.</p>
        )}
        <p>
          Hidden columns remain available in record details. Use Access to
          restrict fields before sharing.
        </p>
        <div className="view-columns">
          {matches.map((f) => (
            <label key={f.id}>
              <input
                type="checkbox"
                checked={!hidden.includes(f.id)}
                onChange={(e) =>
                  patch({
                    hidden: e.target.checked
                      ? hidden.filter((id) => id !== f.id)
                      : [...hidden, f.id],
                  })
                }
              />
              {f.name}
            </label>
          ))}
        </div>
      </section>
    </>
  );
}
