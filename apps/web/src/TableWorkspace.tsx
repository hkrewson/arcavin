import { Actions } from "./CatalogTools";
import { RecordComments } from "./tables/RecordComments";
import { downloadCsv } from "./tables/csv";
import { FormulaInspector } from "./tables/FormulaInspector";
import { useSearchJump } from "./tables/AllPages";
import { MirrorStatus } from "./relationships/SyncOverview";
import type { Controller } from "./appearance/useAppearance";
import { GridControls } from "./tables/GridControls";
import { useImperativeHandle, type Ref } from "react";
import {
  Path,
  ViewMenu,
  type FieldShortcut,
  type TableNavigation,
} from "./ViewMenu";
import { Icon } from "@arcavin/themes/react";
import { MirrorControls } from "./relationships/MirrorControls";
import { RelatedPanel } from "./relationships/RelatedPanel";
import { RecordDrawer, mayLeave, type Visit } from "./tables/RecordDrawer";
import { startSync } from "@arcavin/api-client";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  listTables,
  getTable,
  getPermissions,
  listRecords,
  getRecord,
  managedCommand,
  connectTables,
  type ConnectionPlan,
} from "@arcavin/api-client";
import type {
  IdentityView,
  TableView,
  ManagedTable,
  PermissionsView,
  RecordPage,
  RecordView,
} from "@arcavin/api-client";
import { RecordEditor } from "./tables/RecordEditor";
import type { CellValues } from "./tables/RecordEditor";
import { FormulaPanel } from "./tables/FormulaPanel";
import { useLiveTable } from "./tables/useLiveTable";
import { RecordGrid } from "./tables/RecordGrid";
import { SchemaPanel } from "./tables/SchemaPanel";

export function TableWorkspace({
  appearance,
  nav,
  favorite,
  savingFavorite,
  onTables,
  onBusy,
  chooser,

  remember,

  session,
  onUnauthorized,
  initialFields,
  initialTable,
  initialRecord,
}: {
  session: { token: string; identity: IdentityView };
  onUnauthorized: () => void;
  appearance: Controller;
  nav: TableNavigation;
  favorite: (table: TableView) => void;
  savingFavorite: boolean;
  onTables: (tables: TableView[]) => void;
  onBusy: (busy: boolean) => void;
  chooser: Ref<(id: string) => void>;

  remember: (id: string) => void;

  initialFields?: "manage" | "add" | { path: string };
  initialTable?: string;
  initialRecord?: string;
}) {
  const { token, identity } = session;
  const ws = identity.workspace_id;
  const [options, showOptions] = useState(false);
  const [fieldHost, setFieldHost] = useState<HTMLDivElement | null>(null);
  const [settingsHost, setSettingsHost] = useState<HTMLDivElement | null>(null);
  const pendingFields = useRef(initialFields);
  const shortcut = useRef<FieldShortcut | null>(null);
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const [tables, setTables] = useState<TableView[]>([]);
  useEffect(() => onTables(tables), [tables, onTables]);
  useImperativeHandle(chooser, () => choose);

  const [selected, setSelected] = useState("");
  const [table, setTable] = useState<ManagedTable | null>(null);
  const [permissions, setPermissions] = useState<PermissionsView | null>(null);
  const [page, setPage] = useState<RecordPage>({
    records: [],
    next_cursor: null,
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => onBusy(loading || busy), [loading, busy, onBusy]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const cellNotice = "Changes saved.";
  const [editor, setEditor] = useState<RecordView | null | undefined>(
    undefined,
  );
  const [draftValues, seedDraft] = useState<CellValues>();
  const [deleting, askDelete] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const container = useRef<HTMLElement>(null);
  const pendingHit = useSearchJump(container, page, loading, setNotice);
  const cursor = useRef<string | undefined>(undefined);
  const [remoteNotice, setRemoteNotice] = useState("");
  const generation = useRef(0);
  const active = useRef(true);
  const pending = useRef(new Map<string, string>());
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      generation.current++;
    };
  }, []);
  function fail(cause: unknown) {
    if (!active.current) return;
    if (cause instanceof ApiError && cause.status === 401) {
      onUnauthorized();
      return;
    }
    setError(
      cause instanceof ApiError
        ? cause.status === 409
          ? "This change conflicts with newer data, an existing name, or a relationship. Reload the latest data and review linked records before retrying."
          : cause.message
        : "The request could not be confirmed. Retry the same action to safely check its result.",
    );
  }
  async function catalogTables() {
    return (await listTables(ws, token)).filter((t) => t.dataset_id != null);
  }
  async function refresh(id = selected, after?: string, background = false) {
    cursor.current = after;
    setRemoteNotice("");
    const run = ++generation.current;
    if (!background) setLoading(true);
    setError("");
    let target = "";
    try {
      const choices = await catalogTables();
      if (!active.current || run !== generation.current) return;
      setTables(choices);
      target = id
        ? choices.some((t) => t.id === id)
          ? id
          : ""
        : (choices[0]?.id ?? "");
      if (id && id !== target)
        setNotice("The requested table is no longer available.");
      if (target !== selected) showOptions(false);
      setSelected(target);
      remember(target);
      if (!target) {
        setTable(null);
        setPermissions(null);
        setPage({ records: [], next_cursor: null });
        return;
      }
      const [next, rights, records] = await Promise.all([
        getTable(ws, target, token),
        getPermissions(ws, target, token),
        listRecords(ws, target, token, after),
      ]);
      if (!active.current || run !== generation.current) return;
      setTable(next);
      setPermissions(rights);
      setPage(records);
      return target;
    } catch (cause) {
      if (run === generation.current) {
        if (cause instanceof ApiError && [403, 404].includes(cause.status)) {
          setTables((rows) =>
            target ? rows.filter((t) => t.id !== target) : [],
          );
          setSelected("");
          remember("");
          setEditor(undefined);
        }
        setTable(null);
        setPermissions(null);
        fail(cause);
      }
    } finally {
      if (active.current && run === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    const opening = refresh(initialTable ?? "");
    const openingGeneration = generation.current;
    void opening.then(async (opened) => {
      if (
        active.current &&
        generation.current === openingGeneration &&
        opened === initialTable &&
        initialTable &&
        initialRecord
      ) {
        try {
          const row = await getRecord(ws, initialTable, initialRecord, token);
          if (active.current && generation.current === openingGeneration)
            openRecord(row);
        } catch (e) {
          fail(e);
        }
      }
    });
  }, []); // Session changes remount this workspace.
  const live = useLiveTable(
    ws,
    selected,
    token,
    async () => {
      if (loading || busy || !table) return false;
      const run = generation.current;
      const target = selected;
      const [next, rights, records] = await Promise.all([
        getTable(ws, target, token),
        getPermissions(ws, target, token),
        listRecords(ws, target, token, cursor.current),
      ]);
      if (!active.current || run !== generation.current) return false;
      if (next.dataset_id !== table.dataset_id) {
        const catalog = await catalogTables();
        if (!active.current || run !== generation.current) return false;
        setTables(catalog);
      }
      setPermissions(rights);
      setPage(records);
      const changed =
        table.fields.some(
          (f) =>
            !next.fields.some(
              (other) => other.id === f.id && other.read_only === f.read_only,
            ),
        ) ||
        (permissions?.write && !rights.write);
      if (changed || next.dataset_id !== table.dataset_id) {
        setTable(next);
        if (changed) setEditor(undefined);
        setRemoteNotice(
          next.dataset_id !== table.dataset_id
            ? "The table moved to another dataset. Its variables have been refreshed."
            : "Your access changed. The grid has been refreshed.",
        );
        return true;
      }
      // Related values can change without a write to this row. Keep the
      // editor mounted and never advance a draft's optimistic revision.
      if (
        next.version === table.version &&
        table.fields.some((f) => f.related)
      ) {
        setEditor((current) =>
          current
            ? (records.records.find(
                (row) =>
                  row.id === current.id && row.revision === current.revision,
              ) ?? current)
            : current,
        );
      }
      const editing =
        editor !== undefined ||
        !!container.current?.querySelector("details[open]");
      if (editing) {
        setTable((old) => (old?.id === next.id ? next : old));
        setRemoteNotice(
          "The grid is up to date. Open editors keep their drafts; reload the record or table to load the latest inputs and definitions.",
        );
      } else {
        setTable(next);
        setTables((old) =>
          old.map((t) => (t.id === next.id ? { ...t, name: next.name } : t)),
        );
      }
      return true;
    },
    (cause) => {
      if (cause.status === 401) {
        onUnauthorized();
        return;
      }
      const run = ++generation.current;
      setTable(null);
      setPermissions(null);
      setPage({ records: [], next_cursor: null });
      setEditor(undefined);
      setTables([]);
      setSelected("");
      remember("");
      setError("Table access is no longer available.");
      void catalogTables()
        .then((rows) => {
          if (active.current && run === generation.current)
            setTables(rows.filter((t) => t.id !== selected));
        })
        .catch((cause) => {
          if (
            active.current &&
            run === generation.current &&
            cause instanceof ApiError &&
            cause.status === 401
          )
            onUnauthorized();
        });
    },
  );
  const canCreate =
    identity.role === "owner" &&
    identity.table_ids === null &&
    ["workspace_manage", "table_read", "table_schema"].every((s) =>
      identity.scopes.includes(s as IdentityView["scopes"][number]),
    );
  async function syncNow() {
    if (!table) return;
    setBusy(true);
    setError("");
    const key = "sync:" + table.id;
    let requestId = pending.current.get(key);
    if (!requestId) {
      requestId = crypto.randomUUID();
      pending.current.set(key, requestId);
    }
    try {
      await startSync(ws, table.id, requestId, token);
      pending.current.delete(key);
      await refresh(table.id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500)
        pending.current.delete(key);
      fail(cause);
    } finally {
      setBusy(false);
    }
  }
  async function command(
    id: string | undefined,
    suffix: string,
    method: string,
    body: Record<string, unknown>,
  ) {
    const signature = JSON.stringify([ws, id, suffix, method, body]);
    let request_id = pending.current.get(signature);
    if (!request_id) {
      request_id = crypto.randomUUID();
      pending.current.set(signature, request_id);
    }
    try {
      const result =
        suffix === "/relationships/connect"
          ? await connectTables(
              ws,
              { ...body, request_id } as ConnectionPlan,
              token,
            )
          : await managedCommand(
              ws,
              id,
              suffix,
              method,
              { ...body, request_id },
              token,
            );
      pending.current.delete(signature);
      return result;
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500
      )
        pending.current.delete(signature);
      throw cause;
    }
  }
  const [formulaTarget, setFormulaTarget] = useState<{
    table: string;
    version: number;
    id: string;
    position?: number;
    name?: string;
  }>();
  async function updateCells(row: RecordView, values: CellValues) {
    if (busy || editor !== undefined) return false;
    setBusy(true);
    setError("");
    setNotice("");
    const run = ++generation.current;
    try {
      const saved = (await command(selected, "/records/" + row.id, "PATCH", {
        expected_revision: row.revision,
        values,
      })) as RecordView;
      if (!active.current || generation.current !== run) return false;
      setPage((old) => ({
        ...old,
        records: old.records.map((r) => (r.id === row.id ? saved : r)),
      }));
      setNotice(cellNotice);
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function schema(
    suffix: string,
    method: string,
    body: Record<string, unknown>,
  ) {
    if (!mayLeave(container.current)) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await command(selected, suffix, method, body);
      if (!active.current) return false;
      setEditor(undefined);
      setNotice("Table structure saved.");
      await refresh(selected, cursor.current);
      if (suffix.startsWith("/fields") || suffix === "/formulas") {
        const index =
          typeof body.position === "number"
            ? body.position
            : table?.fields.findIndex(
                (f) =>
                  suffix.endsWith("/" + f.id) ||
                  suffix === "/fields/" + f.id + "/validation" ||
                  suffix === "/fields/" + f.id + "/default" ||
                  f.id === body.field_id,
              );
        requestAnimationFrame(() => {
          const buttons =
            container.current?.querySelectorAll<HTMLButtonElement>(
              ".column-name",
            );
          const changed =
            buttons?.[index != null && index >= 0 ? index : buttons.length - 1];
          changed?.scrollIntoView({ block: "nearest", inline: "nearest" });
          changed?.focus({ preventScroll: true });
        });
      }
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function save(values: CellValues, mode?: "inline" | "another") {
    if (mode === "inline" && editor !== undefined) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = (await command(
        selected,
        editor ? `/records/${editor.id}` : "/records",
        editor ? "PATCH" : "POST",
        editor ? { values, expected_revision: editor.revision } : { values },
      )) as RecordView;
      if (!active.current) return false;
      if (mode !== "inline") {
        seedDraft(undefined);
        askDelete(false);
        setEditor(mode === "another" ? null : result);
        setEditorKey((k) => k + 1);
      }
      setNotice("Record saved.");
      await refresh(selected, cursor.current, !!mode);
      return true;
    } catch (cause) {
      fail(cause);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function remove() {
    if (!editor) return;
    setBusy(true);
    setError("");
    try {
      await command(selected, `/records/${editor.id}`, "DELETE", {
        expected_revision: editor.revision,
      });
      if (!active.current) return;
      setEditor(undefined);
      setNotice("Record deleted.");
      await refresh();
    } catch (cause) {
      fail(cause);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function reloadRecord() {
    if (!mayLeave(container.current)) return;
    if (!editor) return;
    setBusy(true);
    setError("");
    try {
      const latest = await getRecord(ws, selected, editor.id, token);
      if (!active.current) return;
      setEditor(latest);
      setEditorKey((k) => k + 1);
      setNotice("Latest record loaded. Unsaved edits were discarded.");
    } catch (cause) {
      fail(cause);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const [path, setPath] = useState<string>();
  const [trail, setTrail] = useState<Visit[]>([]);
  const [restore, setRestore] = useState<Visit>();
  const opener = useRef<HTMLElement | null>(null);
  function closeDrawer() {
    if (busy || !mayLeave(container.current)) return;
    setEditor(undefined);
    setTrail([]);
    setRestore(undefined);
    setError("");
    requestAnimationFrame(() => {
      const trigger = opener.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else
        container.current
          ?.querySelector<HTMLElement>(".data-path button")
          ?.focus({ preventScroll: true });
    });
  }
  function switchRecord(next: RecordView) {
    if (!mayLeave(container.current)) return;
    askDelete(false);
    seedDraft(undefined);
    setPath(undefined);
    setRestore(undefined);
    setNotice("");
    setError("");
    setEditor(next);
    setEditorKey((k) => k + 1);
  }
  async function visit(
    target: string,
    id: string,
    nextTrail: Visit[],
    returning?: Visit,
  ) {
    if (busy || !mayLeave(container.current)) return;
    setBusy(true);
    setNotice("");
    setEditor(undefined);
    const task = refresh(target, returning?.after);
    const run = generation.current;
    try {
      if (
        (await task) !== target ||
        !active.current ||
        run !== generation.current
      )
        return;
      const row = await getRecord(ws, target, id, token);
      if (!active.current || run !== generation.current) return;
      setTrail(nextTrail);
      setRestore(returning);
      setPath(returning?.path);
      setEditor(row);
      setEditorKey((k) => k + 1);
      requestAnimationFrame(() => {
        const scroll =
          container.current?.querySelector<HTMLElement>(".studio-scroll");
        if (scroll) {
          scroll.scrollLeft = returning?.left ?? 0;
          scroll.scrollTop = returning?.top ?? 0;
        }
        opener.current =
          container.current?.querySelector<HTMLElement>(
            '[data-open-row="' + id + '"]',
          ) ?? null;
        window.scrollTo(0, returning?.scroll ?? 0);
      });
    } catch (e) {
      if (active.current && run === generation.current) fail(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  function follow(target: string, id: string, choice: string, after?: string) {
    if (!editor) return;
    const grid = container.current?.querySelector(".studio-scroll");
    const current: Visit = {
      table: selected,
      record: editor.id,
      path: choice,
      after: cursor.current,
      relatedAfter: after,
      link: id,
      left: grid?.scrollLeft ?? 0,
      top: grid?.scrollTop ?? 0,
      scroll: window.scrollY,
      drawerTop:
        container.current?.querySelector(".record-drawer")?.scrollTop ?? 0,
    };
    void visit(target, id, [...trail.slice(-19), current]);
  }
  const previous = trail.at(-1);

  function openRecord(
    record: RecordView | null,
    path?: string,
    trigger?: HTMLElement,
    values?: CellValues,
    remove = false,
  ) {
    if ((editor !== undefined || record) && !mayLeave(container.current))
      return;
    opener.current = trigger ?? (document.activeElement as HTMLElement);
    setTrail([]);
    setRestore(undefined);
    setPath(path);
    seedDraft(values);
    askDelete(remove);
    setEditor(record);
    setEditorKey((k) => k + 1);
    setNotice("");
  }
  const current = tables.find((t) => t.id === selected);
  function choose(id: string) {
    if (id === selected || busy || loading) return;
    if (
      editor !== undefined &&
      !window.confirm(
        "Close the editor and switch tables? Unsaved changes will be lost.",
      )
    )
      return;

    setEditor(undefined);
    setNotice("");
    renaming(undefined);
    setSelected(id);
    void refresh(id);
    container.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function openCreate() {
    nav.catalog({ kind: "Blank table", id: current?.dataset_id || ws });
  }
  const [rename, renaming] = useState<string>();
  const [menu, toggle] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    function away(e: Event) {
      if (!actions.current?.contains(e.target as Node)) toggle(false);
    }
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [menu]);
  useEffect(() => {
    if (!table || !nav.panel || loading || table.id !== nav.panelTable) return;
    if (nav.panel === "Manage variables") showOptions(true);
    const frame = requestAnimationFrame(() => {
      const details = container.current?.querySelector<HTMLDetailsElement>(
        nav.panel === "Manage variables"
          ? ".formula-panel"
          : ".mirror-controls",
      );
      if (details) {
        details.open = true;
        details.querySelector("summary")?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [table?.id, nav.panel, loading]);
  const parent = nav.tables.find((t) => t.id === selected) ?? current;

  return (
    <section
      tabIndex={-1}
      ref={container}
      className="table-workspace"
      aria-label="Managed tables"
    >
      <h1 className="nav-sr">Tables</h1>
      <div className="table-toolbar">
        <Path nav={nav} table={parent} />
        <div className="toolbar-actions">
          <button
            className="quiet"
            aria-label="Reload table"
            title="Reload table"
            disabled={busy || loading}
            onClick={() => {
              if (!mayLeave(container.current)) return;
              setEditor(undefined);
              void refresh();
            }}
          >
            <Icon name="reset" />
          </button>
          {table?.mirror && !table.mirror.paired && canCreate && (
            <button
              className="quiet"
              disabled={
                busy ||
                !table.mirror.enabled ||
                ["queued", "extracting", "staged"].includes(table.mirror.state)
              }
              onClick={() => void syncNow()}
            >
              Sync now
            </button>
          )}
          {canCreate && (!table || options) && (
            <button
              className="quiet"
              disabled={busy || loading}
              onClick={() => openCreate()}
            >
              New table
            </button>
          )}
        </div>
      </div>
      {table && (
        <div
          className={
            "live-table-status" +
            ((live.state === "Live updates connected" ||
              live.state.startsWith("Connecting")) &&
            (!live.calculation || live.calculation.state === "current") &&
            notice !== cellNotice
              ? " nav-sr"
              : "")
          }
          role="status"
        >
          <span>{live.state}</span>
          {notice === cellNotice && (
            <span className="grid-saved">{notice}</span>
          )}
          {live.calculation && (
            <span>
              {live.calculation.state === "current"
                ? "Background calculations current"
                : live.calculation.state === "retrying"
                  ? "Background calculation retrying; reads calculate current values"
                  : "Background calculations pending; reads calculate current values"}
            </span>
          )}
        </div>
      )}
      {remoteNotice && <p className="data-notice">{remoteNotice}</p>}
      {error && (editor === undefined || !table) && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {notice && (editor === undefined || !table) && notice !== cellNotice && (
        <p role="status" className="data-notice">
          {notice}
        </p>
      )}
      {loading ? (
        <p role="status" className="data-loading">
          Loading table data…
          {table && !table.mirror && permissions?.write && (
            <button disabled className="quiet">
              Add record
            </button>
          )}
        </p>
      ) : table ? (
        <>
          <div className="table-context">
            {rename !== undefined ? (
              <form
                className="title-edit"
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !busy) {
                    e.preventDefault();
                    renaming(undefined);
                  }
                }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (
                    !busy &&
                    rename.trim() &&
                    (await schema("", "PATCH", {
                      name: rename.trim(),
                      expected_version: table.version,
                    }))
                  )
                    renaming(undefined);
                }}
              >
                <input
                  autoFocus
                  aria-label={"Rename " + table.name}
                  value={rename}
                  maxLength={120}
                  required
                  onFocus={(e) => e.currentTarget.select()}
                  disabled={busy}
                  onChange={(e) => renaming(e.target.value)}
                />
                <button disabled={busy || !rename.trim()}>Save</button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => renaming(undefined)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <h2>
                {canCreate ? (
                  <button
                    className="rename-title"
                    title="Rename table"
                    disabled={busy}
                    onClick={() => renaming(table.name)}
                  >
                    {table.name}
                  </button>
                ) : (
                  table.name
                )}
              </h2>
            )}
            {parent &&
              (canCreate || parent.description) &&
              (canCreate ? (
                <button
                  className="table-info"
                  title={parent.description || "Add description"}
                  aria-label="Edit table description"
                  disabled={busy}
                  onClick={() =>
                    nav.catalog({ kind: "Edit description", id: table.id })
                  }
                >
                  ⓘ
                </button>
              ) : (
                <span
                  title={parent.description || ""}
                  aria-label={parent.description || ""}
                >
                  ⓘ
                </span>
              ))}
            {parent && (
              <button
                className="table-star"
                aria-label="Favorite table"
                aria-pressed={!!parent.favorite}
                disabled={savingFavorite}
                onClick={() => favorite(parent)}
              >
                {parent.favorite ? "★" : "☆"}
              </button>
            )}
            <button
              className="quiet rel-table"
              aria-label="Table relationships"
              disabled={busy}
              onClick={() =>
                nav.catalog({ kind: "Relationships", id: table.id })
              }
            >
              Relationships
            </button>
            <span>
              {table.fields.length} fields · {page.records.length} records on
              this page
            </span>
            {!permissions?.write && (
              <span className="readonly-badge">
                Read only
                {permissions?.write_restriction === "viewer_role" && " · Viewer role"}
                {permissions?.write_restriction === "token_scope" && " · Token lacks write access"}
                {permissions?.write_restriction === "table_grant" && " · Table access is limited to reading"}
              </span>
            )}
            <button
              className="quiet table-options"
              aria-label="Table settings"
              title="Table settings"
              aria-expanded={options}
              onClick={() => showOptions(!options)}
            >
              <span aria-hidden="true">⚙</span>
            </button>
            {parent && (
              <div
                className="header-actions"
                ref={actions}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    toggle(false);
                    actions.current?.querySelector("button")?.focus();
                  }
                }}
              >
                <button
                  aria-expanded={menu}
                  aria-label="Table options"
                  disabled={busy}
                  onClick={() => toggle(!menu)}
                >
                  •••
                </button>
                {menu && (
                  <div className="header-menu">
                    <Actions
                      table={parent}
                      edit={(r) => {
                        toggle(false);
                        nav.catalog(r);
                      }}
                      schema={canCreate}
                      access={nav.people}
                      favorite={() => {
                        toggle(false);
                        favorite(parent);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
          {table.mirror && (
            <MirrorStatus
              mirror={table.mirror}
              table
              write={permissions?.write}
            />
          )}
          {table.mirror && canCreate && permissions?.schema && (
            <MirrorControls
              key={table.id}
              session={session}
              table={table}
              onSaved={() => {
                void getTable(ws, selected, token)
                  .then((next) => {
                    if (active.current)
                      setTable((old) => (old?.id === next.id ? next : old));
                  })
                  .catch(fail);
              }}
              onUnauthorized={onUnauthorized}
            />
          )}
          <div className="grid-tools table-config" hidden={!options}>
            {" "}
            {permissions?.schema && (
              <SchemaPanel
                key={table.id + ":" + table.version}
                table={table}
                busy={busy}
                command={schema}
              />
            )}
            <FormulaPanel
              datasetScope={nav.panel === "Manage variables"}
              target={
                formulaTarget?.table === table.id &&
                formulaTarget.version === table.version
                  ? formulaTarget
                  : undefined
              }
              key={"formula:" + table.id + ":" + table.version}
              table={table}
              records={page.records}
              token={token}
              canSchema={permissions?.schema ?? false}
              canGlobal={
                identity.role === "owner" &&
                identity.table_ids === null &&
                identity.scopes.includes("workspace_manage")
              }
              busy={busy}
              command={schema}
              onUnauthorized={onUnauthorized}
            />
            <div ref={setSettingsHost} />
            <GridControls appearance={appearance} />
          </div>
          {current && (
            <ViewMenu
              fieldHost={setFieldHost}
              shortcut={shortcut}
              key={table.id}
              nav={nav}
              fields={table.fields}
              exportRows={() =>
                downloadCsv(table.name, table.fields, page.records)
              }
              table={current}
              views={nav.views}
              onSelect={nav.openView}
              disabled={busy || editor !== undefined}
            />
          )}
          <div className="grid-tools">
            <div className="grid-action-slot" ref={setTools} />
          </div>
          <div className="data-layout">
            <div className="grid-area">
              <button
                type="button"
                className="skip-grid"
                onClick={(e) =>
                  e.currentTarget.parentElement
                    ?.querySelector<HTMLElement>(".grid-end")
                    ?.focus()
                }
              >
                Skip record grid
              </button>
              <RecordGrid
                entry={
                  !table.mirror && permissions?.write && editor === undefined
                    ? {
                        fields: table.fields,
                        save: async (v) => !!(await save(v, "inline")),
                        expand: (v, t) => openRecord(null, undefined, t, v),
                      }
                    : undefined
                }
                requestDelete={(row, t) =>
                  openRecord(row, undefined, t, undefined, true)
                }
                resumeAdd={
                  !table.mirror && permissions?.write && editor !== undefined
                    ? (t) => openRecord(null, undefined, t)
                    : undefined
                }
                initialFields={
                  table.id === initialTable ? pendingFields : undefined
                }
                fieldHost={fieldHost}
                settingsHost={settingsHost}
                shortcut={shortcut}
                owner={
                  identity.role === "owner" &&
                  identity.table_ids === null &&
                  identity.scopes.includes("table_write")
                }
                tools={tools}
                scope={{
                  ws,
                  token,
                  version: table.version,
                  target: { table_id: table.id },
                  unauthorized: onUnauthorized,
                  disabled: busy || loading || editor !== undefined,
                  go(hit) {
                    if (!mayLeave(container.current)) return;
                    pendingHit.current = hit;
                    void refresh(table.id, hit.after ?? undefined);
                  },
                }}
                unauthorized={onUnauthorized}
                done={(text, keepPage) => {
                  setNotice(text);
                  setError("");
                  void refresh(table.id, keepPage ? cursor.current : undefined);
                }}
                token={token}
                key={
                  table.id +
                  ":" +
                  (cursor.current ?? "") +
                  ":" +
                  table.version +
                  ":" +
                  table.fields
                    .map((f) => f.id + String(f.read_only))
                    .join(",") +
                  String(permissions?.write)
                }
                table={table}
                rows={page.records}
                busy={busy || loading}
                write={!!permissions?.write && editor === undefined}
                canSchema={!!permissions?.schema && editor === undefined}
                open={openRecord}
                schema={schema}
                error={error}
                formula={(id, position, name) => {
                  showOptions(true);
                  setFormulaTarget({
                    table: table.id,
                    version: table.version,
                    id,
                    position,
                    name,
                  });
                }}
                update={updateCells}
              />
              {page.records.length === 0 && (
                <div className="table-empty">
                  <h3>No records yet.</h3>
                  <p>
                    {table.mirror
                      ? "Source records appear after a complete snapshot. Use Sync now to request an import."
                      : permissions?.write
                        ? "Add a record to start filling this table."
                        : "Records will appear here when an editor adds them."}
                  </p>
                  {!table.mirror &&
                    table.fields.length === 0 &&
                    permissions?.schema && (
                      <p>Use the + in the header to add your first field.</p>
                    )}
                </div>
              )}
              <div
                className="page-controls grid-end"
                role="group"
                aria-label="Table pages"
                tabIndex={-1}
              >
                <button
                  className="quiet"
                  disabled={busy || loading}
                  onClick={() => {
                    if (!mayLeave(container.current)) return;
                    setEditor(undefined);
                    void refresh(selected);
                  }}
                >
                  First page
                </button>
                <button
                  className="quiet"
                  disabled={busy || loading || !page.next_cursor}
                  onClick={() => {
                    if (!mayLeave(container.current)) return;
                    setEditor(undefined);
                    void refresh(selected, page.next_cursor ?? undefined);
                  }}
                >
                  Next page
                </button>
              </div>
            </div>
            {editor !== undefined && (
              <RecordDrawer
                comments={
                  editor && !table.restricted ? (
                    <RecordComments
                      key={table.id + editor.id}
                      ws={ws}
                      table={table.id}
                      record={editor.id}
                      token={token}
                      write={!!permissions?.write}
                      unauthorized={onUnauthorized}
                    />
                  ) : undefined
                }
                table={table}
                record={editor}
                rows={page.records}
                busy={busy}
                notice={notice}
                error={error}
                close={closeDrawer}
                step={switchRecord}
                back={
                  previous
                    ? () =>
                        void visit(
                          previous.table,
                          previous.record,
                          trail.slice(0, -1),
                          previous,
                        )
                    : undefined
                }
              >
                <RecordEditor
                  key={editorKey}
                  prefill={draftValues}
                  deleting={deleting}
                  onCancel={closeDrawer}
                  onAnother={
                    editor === null ? (v) => void save(v, "another") : undefined
                  }
                  fields={table.fields}
                  record={editor}
                  busy={busy}
                  canDelete={!table.restricted && !table.mirror}
                  canWrite={permissions?.write ?? false}
                  onSave={(values) => void save(values)}
                  onDelete={() => void remove()}
                  onReload={() => void reloadRecord()}
                >
                  {editor && (
                    <FormulaInspector
                      table={table}
                      record={editor}
                      token={token}
                      onUnauthorized={onUnauthorized}
                    />
                  )}
                  {editor && (
                    <RelatedPanel
                      onReferenceChange={(next) => {
                        setEditor(next);
                        setEditorKey((k) => k + 1);
                        setNotice("Parent reference updated.");
                      }}
                      initialPath={path}
                      restore={restore}
                      key={selected + ":" + editor.id + (path ?? "")}
                      session={session}
                      table={table}
                      record={editor}
                      onOpenTable={follow}
                      onUnauthorized={onUnauthorized}
                    />
                  )}
                </RecordEditor>
              </RecordDrawer>
            )}
          </div>
        </>
      ) : (
        !error &&
        !tables.length && (
          <div className="table-empty">
            <h2>Your first table starts here.</h2>
            <p>
              {canCreate
                ? "Create a table, add a few fields, and bring your data into view."
                : "No tables are available with your current access. Ask an owner for a table read grant."}
            </p>
            {canCreate && (
              <button className="primary" onClick={() => openCreate()}>
                Create your first table
              </button>
            )}
          </div>
        )
      )}
    </section>
  );
}
