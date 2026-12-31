import {
  RelationshipPanel,
  type RelationshipTool,
} from "./relationships/RelationshipPanel";
import { CatalogDialog, type Tool, type Dispatch } from "./CatalogTools";
import { useCommands } from "./relationships/common";
import { createDataset, renameDataset } from "@arcavin/api-client";
import { mayLeave } from "./tables/RecordDrawer";
import {
  Navigation,
  pageTitle,
  type Section,
  type CatalogRequest,
} from "./Navigation";
import "@arcavin/themes/styles.css";
import { ThemeScope } from "@arcavin/themes/react";
import { useAppearance } from "./appearance/useAppearance";
import { AppearanceSettings, PreviewBar } from "./appearance/Appearance";
import { loadSection } from "./loadSection";
import { useEffect, useState, useRef } from "react";
import type { IdentityView } from "@arcavin/api-client";
import { AccessPanel } from "./AccessPanel";
import {
  ApiError,
  getSystem,
  getTable,
  listTables,
  listDatasets,
  listViews,
  type DatasetView,
  type ViewName,
  setTableFavorite,
  type TableView,
} from "@arcavin/api-client";
import type { SystemInfo } from "@arcavin/api-client";

const Automations = loadSection(() =>
  import("./Automations").then((m) => m.Automations),
);
const Interfaces = loadSection(() =>
  import("./Interfaces").then((m) => m.Interfaces),
);
const Views = loadSection(() =>
  import("./Views").then((module) => module.Views),
);
const WorkspaceCatalog = loadSection(() =>
  import("./WorkspaceCatalog").then((module) => module.WorkspaceCatalog),
);
const TableWorkspace = loadSection(() =>
  import("./TableWorkspace").then((module) => module.TableWorkspace),
);
const SyncOverview = loadSection(() =>
  import("./relationships/SyncOverview").then((m) => m.SyncOverview),
);
const SourcesWorkspace = loadSection(() =>
  import("./relationships/SourcesWorkspace").then(
    (module) => module.SourcesWorkspace,
  ),
);
const GraphWorkspace = loadSection(() =>
  import("./relationships/GraphWorkspace").then(
    (module) => module.GraphWorkspace,
  ),
);

type Connection =
  | { kind: "loading" }
  | { kind: "ready"; info: SystemInfo }
  | { kind: "error"; message: string };

export function App() {
  const [connection, setConnection] = useState<Connection>({ kind: "loading" });
  const [checked, setChecked] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [section, setSection] = useState<Section>("tables");
  const main = useRef<HTMLElement>(null);
  const lastSection = useRef(section);
  const [collapsed, collapse] = useState(false);
  // A related table can disappear while the current view stays readable.
  const [accessRevision, setAccessRevision] = useState(0);
  function refreshAccessCatalog() {
    setTables([]);
    setAccessRevision((current) => current + 1);
  }
  const [revision, reloadCatalog] = useState(0);
  const [tables, setTables] = useState<TableView[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [tableBusy, setTableBusy] = useState(true);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const sessionEpoch = useRef(0);
  const chooser = useRef<(id: string) => void>(null);
  const logout = useRef<() => void>(null);
  const [dataset, setDataset] = useState("");
  const [session, setSession] = useState<{
    token: string;
    identity: IdentityView;
    workspace?: string;
  } | null>(null);
  const settings = ["settings", "people", "system", "defaults"].includes(
    section,
  );
  const title = !session
    ? "Sign in"
    : settings
      ? "Settings"
      : pageTitle(section);
  const manage =
    !!session &&
    session.identity.role === "owner" &&
    session.identity.table_ids === null &&
    session.identity.scopes.includes("workspace_manage");
  const browser = !!session?.token.startsWith("session:");
  const canSync = manage && !!session?.identity.scopes.includes("table_read");
  const canRead = !!session?.identity.scopes.includes("table_read");
  const ws = session?.identity.workspace_id;
  const token = session?.token;
  useEffect(() => {
    setLoadingCatalog(false);
    setCatalogError("");
    if (!token || !ws || !canRead) {
      setTables([]);
      return;
    }
    if (section === "tables" || section === "workspace") return;
    const controller = new AbortController();
    let active = true;
    setLoadingCatalog(true);
    listTables(ws, token, controller.signal)
      .then((rows) => {
        if (active) setTables(rows.filter((t) => t.dataset_id != null));
      })
      .catch((e) => {
        if (!active) return;
        setTables([]);
        if (e instanceof ApiError && e.status === 401) invalidate();
        else setCatalogError("Could not load tables. Open Overview to retry.");
      })
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [ws, token, canRead, section, revision, accessRevision]);
  async function favorite(t: TableView) {
    if (!ws || !token || savingFavorite) return;
    const epoch = sessionEpoch.current;
    setSavingFavorite(true);
    setCatalogError("");
    try {
      const value = await setTableFavorite(
        ws,
        t.id,
        { request_id: crypto.randomUUID(), favorite: !t.favorite },
        token,
      );
      if (epoch !== sessionEpoch.current) return;
      setTables((rows) =>
        rows.map((row) =>
          row.id === t.id ? { ...row, favorite: value } : row,
        ),
      );
    } catch (e) {
      if (epoch !== sessionEpoch.current) return;
      if (e instanceof ApiError && e.status === 401) invalidate();
      else setCatalogError("Could not save this favorite. Try again.");
    } finally {
      if (epoch === sessionEpoch.current) setSavingFavorite(false);
    }
  }
  useEffect(() => {
    document.title = title + " · Arcavin";
    if (lastSection.current === section) return;
    setRequest(undefined);
    lastSection.current = section;
    if (!main.current?.contains(document.activeElement))
      main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [section, title]);
  const appearance = useAppearance(session?.token);
  const { active } = appearance;
  const editingShared = section === "defaults" && manage;
  const editingAppearance = editingShared || section === "preferences";
  const correctScope = editingShared
    ? appearance.scope !== "personal"
    : appearance.scope === "personal";
  useEffect(() => {
    if (
      editingAppearance &&
      !correctScope &&
      !appearance.pending &&
      !appearance.dirty
    )
      appearance.switchScope(editingShared ? "workspace" : "personal");
  }, [
    editingAppearance,
    correctScope,
    editingShared,
    appearance.pending,
    appearance.dirty,
    appearance.switchScope,
  ]);

  const [folders, setFolders] = useState<DatasetView[]>([]);
  const [views, setViews] = useState<ViewName[]>([]);
  const [request, setRequest] = useState<CatalogRequest>();
  const viewFocus = useRef<string | null>(null);
  const [viewGeneration, reopenView] = useState(0);
  const [viewId, setViewId] = useState("");
  const [jump, setJump] = useState("");
  const [viewTable, setViewTable] = useState("");
  useEffect(() => {
    let active = true;
    if (!canRead) setViews([]);
    if (!manage) setFolders([]);
    if (token && ws && canRead && section !== "views") {
      listViews(ws, token)
        .then((v) => {
          if (active) setViews(v);
        })
        .catch(() => {
          if (active) setViews([]);
        });
    }
    if (token && ws && manage && section !== "workspace") {
      listDatasets(ws, token)
        .then((v) => {
          if (active) setFolders(v);
        })
        .catch(() => {
          if (active) setFolders([]);
        });
    }
    return () => {
      active = false;
    };
  }, [token, ws, canRead, manage, section, revision]);
  function openView(id: string, initial = "", focus = "") {
    if (!mayLeave(document)) return;
    reopenView((n) => n + 1);
    setViewId(id);
    setNewViewTable(initial);
    setJump(focus);
    setViewTable(initial || views.find((v) => v.id === id)?.table_id || "");
    setSection("views");
  }
  function overview(id = "") {
    if (!mayLeave(document)) return;
    setDataset(id);
    setSection("workspace");
  }
  useEffect(() => {
    if (!canRead || !token) return;
    function follow() {
      const record = /^#record=([0-9a-f-]{36})\/([0-9a-f-]{36})$/i.exec(
        location.hash,
      );
      if (record && mayLeave(document)) {
        history.replaceState(null, "", location.pathname + location.search);
        openTable(record[1]!, record[2]!);
        return;
      }
      const match = /^#view=([0-9a-f-]{36})$/i.exec(location.hash);
      if (match) {
        history.replaceState(null, "", location.pathname + location.search);
        openView(match[1]!);
      }
    }
    follow();
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, [token, canRead]);
  const [destination, setDestination] = useState<{
    panel?: string;
    fields?: "manage" | "add" | { path: string };
    table: string;
    record?: string;
    version: number;
  }>({ table: "", version: 0 });
  const [rel, setRel] = useState<RelationshipTool>(),
    [diagram, setDiagram] = useState(""),
    [epoch, bump] = useState(0);
  const [tool, setTool] = useState<Tool>();
  const [sourceConnection, showConnection] = useState("");
  const [sourceDataset, targetSource] = useState("");
  const command = useCommands();
  const schema = canSync && !!session?.identity.scopes.includes("table_schema");
  const catalog: Dispatch = (r) => {
    if (!mayLeave(document)) return;
    switch (r.kind) {
      case "Relationships":
        setRel({ table: r.id });
        break;
      case "New table":
        setTool({ kind: "Blank table", id: r.id });
        break;
      case "New dataset":
      case "Rename dataset":
      case "Rename table":
      case "Move table":
        setRequest(r);
        break;
      case "Manage access":
        setSection("people");
        break;
      case "View source": {
        const epoch = sessionEpoch.current;
        getTable(ws!, r.id, token!)
          .then((t) => {
            if (epoch !== sessionEpoch.current) return;
            targetSource("");
            showConnection(t.mirror?.source_id || "");
            setSection("sources");
          })
          .catch((e) => {
            if (epoch !== sessionEpoch.current) return;
            if (e instanceof ApiError && e.status === 401) invalidate();
            else setCatalogError("Could not open the source.");
          });
        break;
      }
      case "Connect to a source":
        showConnection("");
        targetSource(r.id);
        setSection("sources");
        break;
      case "Manage variables":
      case "Sync settings": {
        const table =
          r.kind === "Manage variables"
            ? tables.find((t) => t.dataset_id === r.id)?.id
            : r.id;
        if (table) {
          setDestination((d) => ({
            table,
            panel: r.kind,
            version: d.version + 1,
          }));
          setSection("tables");
        }
        break;
      }
      default:
        setTool(r);
    }
  };
  async function saveFolder(id: string, name: string) {
    if (!ws || !token) return;
    const version = folders.find((f) => f.id === id)?.version ?? 1;
    try {
      const result = await command([ws, id, name, version], (request_id) =>
        id
          ? renameDataset(
              ws,
              id,
              { name, expected_version: version, request_id },
              token,
            )
          : createDataset(ws, name, request_id, token),
      );
      setFolders((old) => [...old.filter((f) => f.id !== result.id), result]);
      setTables((old) =>
        old.map((t) =>
          t.dataset_id === id ? { ...t, dataset_name: name } : t,
        ),
      );
      reloadCatalog((n) => n + 1);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) invalidate();
      throw e;
    }
  }
  function finished(open?: string) {
    setTool(undefined);
    reloadCatalog((n) => n + 1);
    if (open) openTable(open);
    else if (tool?.kind === "Archive table" || tool?.kind === "Archive dataset")
      overview();
    else if (section === "tables" && destination.table)
      openTable(destination.table);
  }
  const nav = {
    catalog,
    people: manage && browser,
    panel: destination.panel,
    panelTable: destination.table,
    ws: ws ?? "",
    token: token ?? "",
    principal: session?.identity.principal_id ?? "",
    manage,
    refreshViews: setViews,
    access: () => setSection("people"),
    unauthorized: invalidate,
    viewFocus,
    openFields: (
      table: string,
      fields: "manage" | "add" | { path: string },
    ) => {
      if (!mayLeave(document)) return;
      setDestination((d) => ({ table, fields, version: d.version + 1 }));
      setSection("tables");
    },
    tables,
    views,
    openView,
    openTable: (id: string) => {
      if (mayLeave(document)) openTable(id);
    },
    overview,
    workspace: session?.workspace ?? "Workspace",
  };
  const [newViewTable, setNewViewTable] = useState("");
  function openTable(table: string, record?: string) {
    setDestination((d) => ({ table, record, version: d.version + 1 }));
    setSection("tables");
  }
  const [accessGeneration, setAccessGeneration] = useState(0);
  function connect(next: typeof session) {
    if (
      !next ||
      next.token !== session?.token ||
      next.identity.principal_id !== session?.identity.principal_id ||
      next.identity.workspace_id !== session?.identity.workspace_id
    ) {
      viewFocus.current = null;
      sessionEpoch.current++;
      setSavingFavorite(false);
      setCatalogError("");
      setDestination({ table: "", version: 0 });
      setNewViewTable("");
      setViewTable("");
      setViewId("");
      setViews([]);
      setTool(undefined);
      setRel(undefined);
      setDiagram("");
      targetSource("");
      showConnection("");
      setFolders([]);
      setRequest(undefined);
      setDataset("");
      setTables([]);
      collapse(false);
    }
    if (next && !session)
      setSection(next.token.startsWith("session:") ? "tables" : "profile");
    setSession(next);
  }
  function invalidate() {
    connect(null);
    setAccessGeneration((v) => v + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    setConnection({ kind: "loading" });
    getSystem(controller.signal)
      .then((info) => {
        if (mounted) {
          setChecked(new Date().toLocaleString());
          setConnection({ kind: "ready", info });
        }
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setConnection({
          kind: "error",
          message:
            error instanceof ApiError
              ? error.message
              : "We couldn’t reach the server. Check that it is running, then try again.",
        });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      mounted = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [attempt]);
  const canAutomate = Boolean(
    session &&
    session.identity.role === "owner" &&
    session.identity.table_ids === null &&
    (
      [
        "workspace_manage",
        "workspace_read",
        "table_read",
        "table_write",
        "table_schema",
      ] as const
    ).every((scope) => session.identity.scopes.includes(scope)),
  );
  const storageReady =
    connection.kind === "ready" && connection.info.storage === "available";
  const label =
    connection.kind === "loading"
      ? "Checking connection"
      : connection.kind === "error"
        ? "Server unavailable"
        : storageReady
          ? "Connected"
          : "Storage unavailable";
  return (
    <ThemeScope
      className="studio"
      id={active.theme_id}
      appearance={active.mode}
      density={active.density}
      custom={appearance.themes.custom}
    >
      <div
        className={
          session
            ? "app signed-in" + (collapsed ? " nav-collapsed" : "")
            : "login-shell"
        }
      >
        <a className="skip" href="#content">
          Skip to content
        </a>
        {session && (
          <Navigation
            datasets={manage ? folders : []}
            views={canRead ? views : []}
            openView={openView}
            schema={
              canSync && !!session.identity.scopes.includes("table_schema")
            }
            favorite={(t) => void favorite(t)}
            edit={catalog}
            write={session.identity.scopes.includes("table_write")}
            saveFolder={saveFolder}
            defaultId={ws!}
            access={manage && browser}
            canAutomate={canAutomate}
            section={section}
            key={session.token}
            tables={tables}
            collapsed={collapsed}
            collapse={collapse}
            selected={
              section === "tables"
                ? destination.table
                : section === "views"
                  ? viewTable
                  : ""
            }
            disabled={savingFavorite || (section === "tables" && tableBusy)}
            choose={(id) => {
              if (section === "tables") chooser.current?.(id);
              else if (mayLeave(document)) openTable(id);
            }}
            browser={browser}
            manage={manage}
            canSync={canSync}
            signOut={() => {
              if (!mayLeave(document)) return;
              if (
                appearance.dirty &&
                !window.confirm("Discard appearance changes and sign out?")
              )
                return;
              logout.current?.();
            }}
            user={session?.identity.display_name}
            workspace={session?.workspace ?? "Workspace"}
            go={(key) => {
              if (key === "views") return openView("");
              if (key !== section && !mayLeave(document)) return;

              if (key === "sources") {
                showConnection("");
                targetSource("");
              }
              if (key === "workspace") setDataset("");
              setDiagram("");
              setSection(key);
            }}
          />
        )}
        <div
          className={
            !session
              ? "login-frame"
              : session && (section === "tables" || section === "views")
                ? "main-area data-area"
                : "main-area"
          }
        >
          {session && (
            <PreviewBar
              model={appearance}
              settings={editingAppearance && correctScope}
              open={() => {
                if (mayLeave(document))
                  setSection(
                    appearance.scope === "personal"
                      ? "preferences"
                      : "defaults",
                  );
              }}
            />
          )}
          {session && !["tables", "views", "sync"].includes(section) && (
            <header className="workspace-header">
              <h1>{title}</h1>
              {section === "system" && <span role="status">{label}</span>}
            </header>
          )}
          <main ref={main} aria-label={title} id="content" tabIndex={-1}>
            {connection.kind === "error" && (
              <div className="alert" role="alert">
                <strong>Connection needs attention</strong>
                <p>{connection.message}</p>
              </div>
            )}
            {connection.kind === "ready" && !storageReady && (
              <div className="alert" role="alert">
                <strong>
                  The server is reachable, but storage is unavailable.
                </strong>
                <p>
                  Your connection will be ready when the managed database is
                  available.
                </p>
              </div>
            )}
            {!session && !storageReady && (
              <button
                className="quiet"
                disabled={connection.kind === "loading"}
                onClick={() => setAttempt((n) => n + 1)}
              >
                {connection.kind === "loading"
                  ? "Checking…"
                  : "Check connection"}
              </button>
            )}
            {session && rel && (
              <RelationshipPanel
                tool={rel}
                session={session}
                unauthorized={invalidate}
                open={openTable}
                add={(id, path) => nav.openFields(id, { path })}
                diagram={(id) => {
                  setDiagram(id);
                  setSection("relationships");
                  bump((n) => n + 1);
                }}
                close={(changed) => {
                  setRel(undefined);
                  if (changed) {
                    bump((n) => n + 1);
                    reloadCatalog((n) => n + 1);
                    if (section === "tables" && destination.table)
                      openTable(destination.table);
                  }
                }}
              />
            )}
            {session && tool && (
              <CatalogDialog
                key={session.token}
                write={session.identity.scopes.includes("table_write")}
                tool={tool}
                ws={ws!}
                token={session.token}
                tables={tables}
                folders={folders}
                close={() => setTool(undefined)}
                done={finished}
                unauthorized={invalidate}
              />
            )}
            {session && settings && (
              <div
                className="settings-tabs"
                role="group"
                aria-label="Settings sections"
              >
                <button
                  aria-pressed={section === "settings"}
                  onClick={() => setSection("settings")}
                >
                  Workspace
                </button>
                {schema && (
                  <button onClick={() => catalog({ kind: "Archive", id: "" })}>
                    Archive
                  </button>
                )}
                {manage && browser && (
                  <button
                    aria-pressed={section === "people"}
                    onClick={() => setSection("people")}
                  >
                    People
                  </button>
                )}
                {manage && (
                  <button
                    aria-pressed={section === "defaults"}
                    onClick={() => setSection("defaults")}
                  >
                    Defaults
                  </button>
                )}
                <button
                  aria-pressed={section === "system"}
                  onClick={() => setSection("system")}
                >
                  System
                </button>
              </div>
            )}
            <div
              hidden={
                !!session &&
                !["profile", "people", "settings"].includes(section)
              }
            >
              <AccessPanel
                section={section}
                logout={logout}
                onLogoutFailure={() => setSection("profile")}
                key={accessGeneration}
                onSession={connect}
                resume={accessGeneration === 0}
              />
            </div>

            {session && section === "profile" && canRead && (
              <section className="profile-favorites">
                <h2>Favorite tables</h2>
                {loadingCatalog && <p role="status">Loading tables…</p>}
                {!loadingCatalog && !tables.length && !catalogError && (
                  <p>No tables available</p>
                )}
                {tables.map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      checked={!!t.favorite}
                      disabled={savingFavorite || loadingCatalog}
                      onChange={() => void favorite(t)}
                    />
                    {t.name}
                    <span>{t.dataset_name}</span>
                  </label>
                ))}
                {catalogError && <p role="alert">{catalogError}</p>}
              </section>
            )}
            {session && (section === "workspace" || request) && (
              <WorkspaceCatalog
                initialDataset={section === "workspace" ? dataset : ""}
                dialogOnly={section !== "workspace"}
                request={request}
                consume={(updated) => {
                  setRequest(undefined);
                  if (updated) {
                    setTables(updated.tables);
                    setFolders(updated.groups);
                    if (
                      section === "tables" &&
                      request?.id === destination.table
                    )
                      openTable(destination.table);
                  }
                }}
                onFolders={setFolders}
                nav={nav}
                key={
                  session.token +
                  session.identity.principal_id +
                  dataset +
                  revision
                }
                session={session}
                onOpen={(id) => {
                  setRequest(undefined);
                  openTable(id);
                }}
                onTables={setTables}
                onSettings={() => setSection("settings")}
                onUnauthorized={invalidate}
              />
            )}
            {session && section !== "profile" && catalogError && (
              <p role="alert" className="data-error">
                {catalogError}
              </p>
            )}
            {!session ? null : editingAppearance ? (
              correctScope ? (
                <AppearanceSettings model={appearance} owner={editingShared} />
              ) : (
                <p role="status">
                  {appearance.dirty
                    ? "Save or revert the current preview before changing other preferences."
                    : "Loading appearance…"}
                </p>
              )
            ) : section === "workspace" ? null : section === "automations" &&
              canAutomate ? (
              <Automations
                key={
                  session.identity.workspace_id + session.identity.principal_id
                }
                ws={session.identity.workspace_id}
                token={session.token}
                onUnauthorized={invalidate}
              />
            ) : section === "interfaces" ? (
              <Interfaces
                onAccessChange={refreshAccessCatalog}
                canPublish={canAutomate}
                key={JSON.stringify([
                  session.identity.workspace_id,
                  session.identity.principal_id,
                ])}
                ws={session.identity.workspace_id}
                principal={session.identity.principal_id}
                token={session.token}
                onUnauthorized={invalidate}
                showViews={() => openView("")}
              />
            ) : section === "sync" && canSync ? (
              <SyncOverview
                key={session.token}
                session={session}
                onOpenTable={openTable}
                onUnauthorized={invalidate}
              />
            ) : section === "views" ||
              section === "tables" ||
              section === "relationships" ||
              section === "sources" ? (
              section === "views" ? (
                <Views
                  onAccessChange={refreshAccessCatalog}
                  appearance={appearance}
                  owner={session.identity.role === "owner"}
                  initial={newViewTable}
                  initialView={viewId}
                  initialJump={jump}
                  nav={nav}
                  onViews={setViews}
                  onTable={setViewTable}
                  key={session.token + ":" + viewGeneration}
                  ws={session.identity.workspace_id}
                  token={session.token}
                  onUnauthorized={invalidate}
                />
              ) : section === "sources" ? (
                <SourcesWorkspace
                  initialDataset={sourceDataset}
                  connection={sourceConnection}
                  key={session.token + sourceDataset + sourceConnection}
                  session={session}
                  onUnauthorized={invalidate}
                  onOpenTable={openTable}
                />
              ) : section === "relationships" ? (
                <GraphWorkspace
                  initialDiagram={diagram}
                  manage={setRel}
                  key={session.token + epoch}
                  session={session}
                  onUnauthorized={invalidate}
                  onOpenTable={openTable}
                />
              ) : (
                <TableWorkspace
                  appearance={appearance}
                  nav={nav}
                  favorite={favorite}
                  savingFavorite={savingFavorite}

                  key={
                    session.token +
                    JSON.stringify(session.identity) +
                    destination.version
                  }
                  session={session}
                  onUnauthorized={invalidate}
                  onTables={setTables}
                  onBusy={setTableBusy}
                  chooser={chooser}
                  remember={(table) =>
                    setDestination((d) =>
                      d.table === table && !d.record
                        ? d
                        : { table, version: d.version },
                    )
                  }
                  initialFields={destination.fields}
                  initialTable={destination.table}
                  initialRecord={destination.record}
                />
              )
            ) : section !== "system" ? null : (
              <section
                className="connection-detail"
                aria-labelledby="connection-title"
              >
                <h2 id="connection-title">Studio server and storage</h2>
                <p>
                  {connection.kind === "ready"
                    ? "Last checked · " + checked
                    : "Check the server to refresh these details."}
                </p>
                <dl>
                  <div>
                    <dt>Server</dt>
                    <dd>
                      {connection.kind === "ready"
                        ? connection.info.product
                        : "Not available"}
                    </dd>
                  </div>
                  <div>
                    <dt>Version</dt>
                    <dd>
                      {connection.kind === "ready"
                        ? connection.info.version
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>API</dt>
                    <dd>
                      {connection.kind === "ready"
                        ? connection.info.api_version
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Managed storage</dt>
                    <dd>
                      {connection.kind === "loading"
                        ? "Checking…"
                        : storageReady
                          ? "Available"
                          : "Unavailable"}
                    </dd>
                  </div>
                </dl>
                <button
                  className="primary"
                  disabled={connection.kind === "loading"}
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  {connection.kind === "loading"
                    ? "Checking…"
                    : "Retry connection"}
                </button>
              </section>
            )}
          </main>
        </div>
      </div>
    </ThemeScope>
  );
}
