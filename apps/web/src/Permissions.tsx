import { useEffect, useState, type FormEvent } from "react";
import {
  getTable,
  type AccessChange,
  type Directory,
  type StudioUser,
  type FieldView,
} from "@arcavin/api-client";

type Props = {
  data: Directory;
  users: StudioUser[];
  tables: { id: string; name: string }[];
  save: (change: AccessChange) => void;
  ws: string;
  token: string;
};
type Subject = { principal_id: string } | { group_id: string };
const labels = ["No access", "Read", "Read and edit"];
const values = ["none", "read", "write"];

function RulePicker({
  data,
  save,
  subject,
  table,
  field,
  view,
  label,
  readOnly,
  viewer,
}: Pick<Props, "data" | "save"> & {
  subject: Subject;
  table: string;
  field?: string;
  view?: string;
  label: string;
  readOnly?: boolean;
  viewer?: boolean;
}) {
  const match = data.rules.filter(
    (r) =>
      r.table_id === table &&
      (r.field_id ?? undefined) === field &&
      (r.view_id ?? undefined) === view,
  );
  const direct = match.find((r) =>
    "principal_id" in subject
      ? r.principal_id === subject.principal_id
      : r.group_id === subject.group_id,
  );
  const groups =
    "principal_id" in subject
      ? data.groups.filter((g) => g.members.includes(subject.principal_id))
      : [];
  const inherited = match
    .filter((r) => groups.some((g) => g.id === r.group_id))
    .map((r) => r.level);
  const fallback = inherited.length
    ? labels[Math.min(...inherited, viewer ? 1 : 2)]
    : field
      ? "Parent access"
      : view
        ? "Private"
        : "No table grant";
  return (
    <label className="grant">
      <span>
        {label}
        {readOnly && <small>Computed or source · read only</small>}
      </span>
      <select
        aria-label={label}
        value={direct ? values[direct.level] : "inherit"}
        onChange={(e) =>
          save({
            operation: "rule",
            ...subject,
            table_id: table,
            field_id: field,
            view_id: view,
            level:
              e.target.value === "inherit"
                ? null
                : values.indexOf(e.target.value),
          })
        }
      >
        <option value="inherit">Inherit · {fallback}</option>
        {labels.map((text, i) =>
          i === 2 && (viewer || readOnly) && direct?.level !== 2 ? null : (
            <option key={text} value={values[i]}>
              {text}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
function ViewForm({
  fields,
  views,
  table,
  save,
}: {
  fields: FieldView[];
  views: Directory["views"];
  table: string;
  save: Props["save"];
}) {
  const [selected, setSelected] = useState("");
  const view = views.find((x) => x.id === selected);
  const [error, setError] = useState("");
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const ids = form.getAll("field").map(String);
    if (!ids.length) {
      setError("Select at least one field.");
      return;
    }
    setError("");
    save({
      operation: "view",
      id: view?.id,
      table_id: table,
      name: String(form.get("name")),
      fields: ids,
    });
  }
  return (
    <details className="view-config">
      <summary>Manage saved views</summary>
      <p>
        Views share only the fields selected here. Layout filters and hidden
        columns are presentation settings. A formula needs all of its inputs in
        the view. A view grant can share this selection without giving access to
        the full table.
      </p>
      <label>
        View definition
        <select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setError("");
          }}
        >
          <option value="">New view</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      <form key={view?.id ?? views.length} onSubmit={submit}>
        <label>
          View name
          <input
            name="name"
            maxLength={120}
            defaultValue={view?.name}
            required
          />
        </label>
        <div className="check-list">
          {fields.map((f) => (
            <label key={f.id}>
              <input
                type="checkbox"
                name="field"
                value={f.id}
                defaultChecked={view?.fields.includes(f.id)}
              />
              {f.name}
            </label>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={!fields.length}>
          {view ? "Save view" : "Create view"}
        </button>
        {view && (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              if (confirm("Delete this view and all its access rules?"))
                save({ operation: "remove_view", id: view.id });
            }}
          >
            Delete view
          </button>
        )}
      </form>
    </details>
  );
}
export function Permissions({ data, users, tables, save, token, ws }: Props) {
  const [selected, setSelected] = useState(""),
    [target, setTarget] = useState("");
  const [fields, setFields] = useState<FieldView[] | null>(null),
    [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const people = users.filter((u) => u.role !== "owner");
  const table = tables.find((t) => t.id === selected) ?? tables[0];
  const group = data.groups.find((g) => g.id === target);
  const user = people.find((u) => u.id === target);
  const subject = group
    ? { group_id: group.id }
    : user
      ? { principal_id: user.id }
      : null;
  const views = data.views.filter((v) => v.table_id === table?.id);
  useEffect(() => {
    let active = true;
    setFields(null);
    setFailed(false);
    if (table)
      void getTable(ws, table.id, token)
        .then((t) => {
          if (active) setFields(t.fields);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    return () => {
      active = false;
    };
  }, [ws, token, table?.id]);
  return (
    <section className="acl">
      <h3>Groups &amp; access rules</h3>
      <form
        className="invite"
        key={data.groups.length}
        onSubmit={(e) => {
          e.preventDefault();
          save({
            operation: "group",
            name: String(new FormData(e.currentTarget).get("group")),
          });
        }}
      >
        <label>
          New group
          <input
            name="group"
            placeholder="Group name"
            required
            maxLength={120}
          />
        </label>
        <button className="primary">Create group</button>
      </form>
      <label>
        Assign access to
        <select
          value={group || user ? target : ""}
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="">Choose a group or person</option>
          <optgroup label="Groups">
            {data.groups.map((g) => (
              <option value={g.id} key={g.id}>
                {g.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="People">
            {people.map((u) => (
              <option value={u.id} key={u.id}>
                {u.username ?? u.name} · {u.role}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {group && (
        <div className="membership">
          <strong>Members · {group.members.length}</strong>
          <div className="check-list">
            {people.map((u) => (
              <label key={u.id}>
                <input
                  type="checkbox"
                  checked={group.members.includes(u.id)}
                  onChange={(e) =>
                    save({
                      operation: "member",
                      group_id: group.id,
                      principal_id: u.id,
                      include: e.target.checked,
                    })
                  }
                />
                {u.username ?? u.name}
              </label>
            ))}
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              const name = prompt("Group name", group.name);
              if (name?.trim())
                save({ operation: "group", id: group.id, name });
            }}
          >
            Rename group
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              if (
                confirm(
                  "Remove this group, its memberships and rules? Other grants may become effective.",
                )
              )
                save({ operation: "remove_group", id: group.id });
            }}
          >
            Delete group
          </button>
        </div>
      )}
      {table ? (
        <>
          <label>
            Table for permissions
            <select
              value={table.id}
              onChange={(e) => {
                setFields(null);
                setSearch("");
                setSelected(e.target.value);
              }}
            >
              {tables.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {failed ? (
            <p role="alert">Could not load fields.</p>
          ) : (
            fields && (
              <ViewForm
                key={table.id}
                fields={fields}
                views={views}
                table={table.id}
                save={save}
              />
            )
          )}
          {subject && (
            <>
              <p>
                Individual rules replace group rules. Conflicting groups use the
                lowest permission. Viewers cannot edit. Changes save
                immediately.
              </p>
              <h4>Table</h4>
              <RulePicker
                {...{ subject, save, data }}
                table={table.id}
                label="Full table"
                viewer={user?.role === "viewer"}
              />
              <p>
                Inherit with no table grant allows separate view access. No
                access blocks the table and its views.
              </p>
              <h4>Fields</h4>
              <p>
                Fields can limit the parent permission. Hidden inputs also hide
                dependent formulas.
              </p>
              <input
                type="search"
                aria-label="Find field rules"
                placeholder="Find a field"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {fields
                ?.filter((f) =>
                  f.name.toLowerCase().includes(search.trim().toLowerCase()),
                )
                .map((f) => (
                  <RulePicker
                    key={f.id}
                    {...{ subject, save, data }}
                    table={table.id}
                    field={f.id}
                    label={f.name}
                    readOnly={!!f.source_column || f.kind === "formula"}
                    viewer={user?.role === "viewer"}
                  />
                ))}
              <h4>Views</h4>
              <p>
                Each view needs its own grant. Table restrictions still apply.
              </p>
              {views.map((v) => (
                <RulePicker
                  key={v.id}
                  {...{ subject, save, data }}
                  table={table.id}
                  view={v.id}
                  label={v.name}
                  viewer={user?.role === "viewer"}
                />
              ))}
            </>
          )}
        </>
      ) : (
        <p>Create a table to assign access.</p>
      )}
    </section>
  );
}
