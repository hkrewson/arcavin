import type { CatalogRequest } from "./Navigation";
import type { TableNavigation } from "./ViewMenu";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  getWorkspace,
  getTable,
  listVariables,
  listTables,
  listDatasets,
  createDataset,
  renameDataset,
  setTableFavorite,
  moveTable,
  managedCommand,
  type IdentityView,
  type TableView,
  type DatasetView,
  type WorkspaceView,
} from "@arcavin/api-client";
import "./catalog.css";

type Group = DatasetView;
function count(n: number, noun: string) {
  return n + " " + noun + (n === 1 ? "" : "s");
}
type Edit =
  | { kind: "New dataset" }
  | { kind: "Rename dataset" | "New table"; group: Group }
  | { kind: "Move table" | "Rename table"; table: TableView };
type Catalog = {
  workspace: WorkspaceView;
  groups: Group[];
  tables: TableView[];
};

export function WorkspaceCatalog({
  session,
  initialDataset,
  dialogOnly,
  request,
  consume,
  onFolders,
  nav,
  onOpen,
  onSettings,
  onTables,
  onUnauthorized,
}: {
  session: { token: string; identity: IdentityView };
  initialDataset: string;
  request?: CatalogRequest;
  consume: (updated?: Catalog) => void;
  dialogOnly: boolean;
  onFolders: (folders: DatasetView[]) => void;
  nav: TableNavigation;
  onOpen: (id: string) => void;
  onSettings: () => void;
  onTables: (tables: TableView[]) => void;
  onUnauthorized: () => void;
}) {
  const { identity, token } = session,
    ws = identity.workspace_id;
  const manage =
    identity.role === "owner" &&
    identity.table_ids === null &&
    identity.scopes.includes("workspace_manage");
  const schema =
    manage &&
    identity.scopes.includes("table_schema") &&
    identity.scopes.includes("table_read");
  const [catalog, setCatalog] = useState<Catalog>();
  useEffect(() => {
    if (!dialogOnly) onTables(catalog?.tables ?? []);
  }, [catalog, onTables, dialogOnly]);
  useEffect(() => {
    if (dialogOnly || !catalog || !nav.tables.length) return;
    const favorites = new Map(nav.tables.map((t) => [t.id, t.favorite]));
    setCatalog((old) =>
      old &&
      old.tables.some(
        (t) => favorites.has(t.id) && t.favorite !== favorites.get(t.id),
      )
        ? {
            ...old,
            tables: old.tables.map((t) =>
              favorites.has(t.id)
                ? { ...t, favorite: favorites.get(t.id)! }
                : t,
            ),
          }
        : old,
    );
  }, [nav.tables]);
  const [dataset, chooseDataset] = useState(initialDataset);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<Edit>();
  const [blockers, setBlockers] = useState<string[]>([]);
  const [value, setValue] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(new Map<string, string>());
  const generation = useRef(0);
  const active = useRef(false);
  function fail(e: unknown) {
    if (!active.current) return;
    if (e instanceof ApiError && e.status === 401) {
      onUnauthorized();
      return;
    }
    if (e instanceof ApiError && [403, 404].includes(e.status)) {
      setCatalog(undefined);
      setEdit(undefined);
    }
    setError(
      e instanceof ApiError
        ? e.status === 409
          ? "The name may already be in use or the catalog has changed. Refresh and try again."
          : e.message
        : "Could not confirm the result. Refresh the catalog to check your changes.",
    );
  }
  async function load(afterSave = false) {
    const run = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const [workspace, tables, datasets] = await Promise.all([
        getWorkspace(ws, token),
        listTables(ws, token),
        manage ? listDatasets(ws, token) : Promise.resolve([]),
      ]);
      if (!active.current || generation.current !== run) return;
      const groups = new Map<string, Group>(datasets.map((d) => [d.id, d]));
      for (const t of tables)
        if (t.dataset_id && t.dataset_name && !groups.has(t.dataset_id))
          groups.set(t.dataset_id, { id: t.dataset_id, name: t.dataset_name });
      const next = {
        workspace,
        tables: tables.filter((t) => t.dataset_id),
        groups: [...groups.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      };
      if (dialogOnly && afterSave) consume(next);
      else setCatalog(next);
    } catch (e) {
      if (generation.current === run) {
        setCatalog(undefined);
        fail(e);
      }
    } finally {
      if (generation.current === run) setBusy(false);
    }
  }
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      generation.current++;
      active.current = false;
    };
  }, [token, ws, manage]);
  useEffect(() => {
    if (edit || dialogOnly) dialog.current?.showModal();
  }, [edit, dialogOnly]);
  useEffect(() => {
    if (!dialogOnly) onFolders(catalog?.groups ?? []);
  }, [catalog, onFolders, dialogOnly]);
  const started = useRef<CatalogRequest | undefined>(undefined);
  useEffect(() => {
    if (!request || busy || !catalog || started.current === request) return;
    started.current = request;
    if (!dialogOnly) consume();
    const { kind, id } = request;
    if (kind === "New dataset") {
      begin({ kind });
      return;
    }
    const group = catalog.groups.find((g) => g.id === id);
    const table = catalog.tables.find((t) => t.id === id);
    if (kind === "Rename dataset" || kind === "New table") {
      if (group && manage && (kind !== "New table" || schema)) {
        begin({ kind, group });
        return;
      }
    } else if (table && schema) {
      begin({ kind, table });
      return;
    }
    setError("This item is no longer available. Refresh the catalog.");
  }, [request, busy, catalog]);
  function begin(action: Edit) {
    setError("");
    setEdit(action);
    setBlockers([]);
    if (action.kind === "Move table") {
      setBusy(true);
      const id = action.table.id;
      Promise.all([getTable(ws, id, token), listVariables(ws, id, token)])
        .then(([table, vars]) => {
          if (!active.current) return;
          const scoped = new Set(
            vars.filter((v) => v.scope === "dataset").map((v) => v.id),
          );
          setBlockers(
            table.fields
              .filter((f) =>
                f.formula?.variable_dependencies.some((dep) => scoped.has(dep)),
              )
              .map((f) => f.name),
          );
        })
        .catch(fail)
        .finally(() => {
          if (active.current) setBusy(false);
        });
    }
    setValue(
      action.kind === "Rename dataset"
        ? action.group.name
        : action.kind === "Rename table"
          ? action.table.name
          : action.kind === "Move table"
            ? request?.destination || ""
            : "",
    );
  }
  async function save(action: Edit | { kind: "Favorite"; table: TableView }) {
    if (busy || (action.kind === "Move table" && blockers.length)) return;
    setBusy(true);
    setError("");
    const key = JSON.stringify([
      action,
      action.kind === "Favorite" ? "" : value,
    ]);
    const request_id = pending.current.get(key) ?? crypto.randomUUID();
    pending.current.set(key, request_id);
    const name = value.trim();
    try {
      switch (action.kind) {
        case "Favorite":
          await setTableFavorite(
            ws,
            action.table.id,
            { request_id, favorite: !action.table.favorite },
            token,
          );
          break;
        case "New dataset":
          await createDataset(ws, name, request_id, token);
          break;
        case "Rename dataset":
          await renameDataset(
            ws,
            action.group.id,
            { request_id, name, expected_version: action.group.version ?? 1 },
            token,
          );
          break;
        case "New table": {
          const created = await managedCommand(
            ws,
            undefined,
            "",
            "POST",
            {
              request_id,
              name,
              dataset_id: action.group.id,
              setup: { mode: "blank" },
            },
            token,
          );
          if (active.current) onOpen(created.id);
          return;
        }
        case "Rename table":
          await managedCommand(
            ws,
            action.table.id,
            "",
            "PATCH",
            { name, request_id, expected_version: action.table.version },
            token,
          );
          break;
        case "Move table":
          await moveTable(
            ws,
            action.table.id,
            {
              dataset_id: value,
              request_id,
              expected_version: action.table.version,
            },
            token,
          );
          break;
      }
      pending.current.delete(key);
      if (!active.current) return;
      setEdit(undefined);
      if (action.kind !== "Favorite") {
        setQuery("");
        setFilter("all");
      }
      await load(true);
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500)
        pending.current.delete(key);
      fail(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const term = query.toLowerCase().trim();
  const visible = catalog?.groups
    .filter((g) => !dataset || g.id === dataset)
    .map((group) => ({
      group,
      rows: catalog.tables.filter(
        (t) =>
          t.dataset_id === group.id &&
          (filter === "all" ||
            (filter === "favorites"
              ? t.favorite
              : filter === "mirrors"
                ? t.mirrored
                : !t.mirrored)) &&
          (group.name.toLowerCase().includes(term) ||
            t.name.toLowerCase().includes(term)),
      ),
    }))
    .filter(
      ({ group, rows }) =>
        rows.length ||
        (filter === "all" && group.name.toLowerCase().includes(term)),
    );
  const message = error && (
    <p className="data-error" role="alert">
      {error}
    </p>
  );
  return (
    <section className="catalog" aria-label="Workspace catalog">
      {dialogOnly && !edit && (
        <dialog
          ref={dialog}
          aria-label={request?.kind}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) consume();
          }}
        >
          {message ?? <p role="status">Loading dataset…</p>}
          {error && (
            <button className="quiet" onClick={() => consume()}>
              Close
            </button>
          )}
        </dialog>
      )}
      {!dialogOnly && (
        <>
          <div className="catalog-head">
            <div>
              <h2>{catalog?.workspace.name ?? "Workspace"}</h2>
              {catalog && (
                <p>
                  {count(catalog.groups.length, "dataset")} ·{" "}
                  {count(catalog.tables.length, "table")} ·{" "}
                  {count(
                    catalog.tables.filter((t) => t.favorite).length,
                    "favorite",
                  )}
                </p>
              )}
            </div>
            <button
              className="quiet"
              disabled={busy}
              onClick={() => void load()}
            >
              Refresh
            </button>
            {manage && (
              <button className="quiet" onClick={onSettings}>
                Workspace settings
              </button>
            )}
            {manage && catalog && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => begin({ kind: "New dataset" })}
              >
                New dataset
              </button>
            )}
          </div>
          <details className="view-directory">
            <summary>Saved views</summary>
            {nav.views.map((v) => (
              <button
                className="quiet"
                key={v.id}
                onClick={() => nav.openView(v.id)}
              >
                {v.name}{" "}
                <span>
                  {catalog?.tables.find((t) => t.id === v.table_id)?.name}
                </span>
              </button>
            ))}
            {!nav.views.length && <p>No saved views available.</p>}
          </details>
          {!edit && message}
          {busy && !catalog && <p role="status">Loading workspace…</p>}
          {catalog && (
            <>
              <div className="catalog-tools">
                <input
                  type="search"
                  aria-label="Search datasets and tables"
                  placeholder="Search datasets and tables"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select
                  aria-label="Show dataset"
                  value={dataset}
                  onChange={(e) => chooseDataset(e.target.value)}
                >
                  <option value="">All datasets</option>
                  {catalog.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Show tables"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All tables</option>
                  <option value="favorites">My favorites</option>
                  <option value="managed">Local tables</option>
                  <option value="mirrors">Source mirrors</option>
                </select>
              </div>
              {visible?.map(({ group, rows }) => (
                <section
                  className="catalog-group"
                  key={group.id}
                  aria-label={group.name}
                >
                  <div className="catalog-head">
                    <h3 title={group.description || undefined}>
                      {group.name} <small>{rows.length}</small>
                    </h3>
                    {group.id === ws && <span>Default</span>}
                    {manage && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => begin({ kind: "Rename dataset", group })}
                      >
                        Rename dataset
                      </button>
                    )}
                    {schema && (
                      <button
                        className="quiet"
                        disabled={busy}
                        onClick={() => begin({ kind: "New table", group })}
                      >
                        New table
                      </button>
                    )}
                  </div>
                  {!rows.length && <p>No tables in this dataset.</p>}
                  {rows.map((table) => (
                    <div className="catalog-row" key={table.id}>
                      <button
                        className="star"
                        aria-pressed={!!table.favorite}
                        aria-label={"Favorite " + table.name}
                        disabled={busy}
                        onClick={() => void save({ kind: "Favorite", table })}
                      >
                        {table.favorite ? "★" : "☆"}
                      </button>
                      <button
                        className="catalog-open"
                        title={table.description || undefined}
                        onClick={() => onOpen(table.id)}
                      >
                        {table.name}
                      </button>
                      <span>
                        {table.mirrored ? "Source mirror" : "Local table"}
                      </span>
                      {schema && (
                        <div className="catalog-actions">
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() =>
                              begin({ kind: "Rename table", table })
                            }
                          >
                            Rename
                          </button>
                          {catalog.groups.length > 1 && (
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() =>
                                begin({ kind: "Move table", table })
                              }
                            >
                              Move
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              ))}
              {!visible?.length && (
                <p>
                  {term || filter !== "all"
                    ? "No matches. Try a different search or filter."
                    : "No tables are available with your current access."}
                </p>
              )}
            </>
          )}
        </>
      )}
      {edit && (
        <dialog
          aria-labelledby="catalog-title"
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) {
              if (dialogOnly) consume();
              setEdit(undefined);
              setError("");
            }
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(edit);
            }}
          >
            <h3 id="catalog-title">{edit.kind}</h3>
            {message}
            {edit.kind === "Move table" ? (
              <>
                <p>
                  Move <strong>{edit.table.name}</strong> from{" "}
                  {edit.table.dataset_name}. Readers keep their access and gain
                  access to the destination’s dataset variables. Formulas using
                  the current dataset’s variables must be updated first.
                </p>
                {blockers.length > 0 && (
                  <p role="alert" className="data-error">
                    Before moving this table, remove dataset variable references
                    from {blockers.join(", ")}.
                  </p>
                )}
                <label htmlFor="catalog-target">Destination dataset</label>
                <select
                  id="catalog-target"
                  disabled={busy}
                  value={value}
                  required
                  onChange={(e) => setValue(e.target.value)}
                >
                  <option value="">Choose a dataset</option>
                  {catalog?.groups
                    .filter((g) => g.id !== edit.table.dataset_id)
                    .map((g) => (
                      <option value={g.id} key={g.id}>
                        {g.name}
                      </option>
                    ))}
                </select>
              </>
            ) : (
              <>
                {edit.kind === "New table" && <p>In {edit.group.name}</p>}
                <label htmlFor="catalog-name">
                  {edit.kind.endsWith("dataset")
                    ? "Dataset name"
                    : "Table name"}
                </label>
                <input
                  id="catalog-name"
                  required
                  maxLength={120}
                  value={value}
                  disabled={busy}
                  onChange={(e) => setValue(e.target.value)}
                />
              </>
            )}
            <div className="catalog-actions">
              <button
                type="button"
                disabled={busy}
                className="quiet"
                onClick={() => {
                  if (dialogOnly) consume();
                  setEdit(undefined);
                  setError("");
                }}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || !value.trim() || blockers.length > 0}
              >
                {edit.kind.startsWith("New")
                  ? "Create"
                  : edit.kind === "Move table"
                    ? "Move table"
                    : "Save"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}
