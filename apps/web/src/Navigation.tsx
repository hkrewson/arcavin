import { Brand } from "./Brand";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Icon, type SymbolName } from "@arcavin/themes/react";
import type { TableView, DatasetView, ViewName } from "@arcavin/api-client";
import "./navigation.css";
import { Actions, choices, type Dispatch } from "./CatalogTools";
import { message } from "./relationships/common";

const pages = {
  workspace: ["Overview", "grid", "datasets"],
  tables: ["Tables", "table", "records"],
  views: ["Views", "layers", "reports"],
  interfaces: ["Interfaces", "fields", ""],
  relationships: ["Relationships", "map", "graph"],
  sources: [
    "Sources",
    "client",
    "agents database connections imports destinations",
  ],
  sync: ["Synchronization", "reset", "mirrors refresh schedules"],
  automations: ["Automations", "date", "rules"],
  settings: ["Settings", "palette", "workspace"],
  defaults: ["Defaults", "palette", "shared appearance workspace installation"],
  people: ["People", "owner", "permissions access invites roles"],
  system: ["System", "stage", "server storage connection"],
  profile: ["Profile", "owner", "account password favorites"],
  preferences: [
    "Personal preferences",
    "palette",
    "appearance dark theme density",
  ],
} as const satisfies Record<string, readonly [string, SymbolName, string]>;
export type Section = keyof typeof pages;
export function pageTitle(key: Section) {
  return pages[key][0];
}
const primary: Section[] = ["workspace", "interfaces", "relationships"];
const small = () => window.matchMedia("(max-width: 800px)");
function subscribe(change: () => void) {
  const media = small();
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export type CatalogRequest = {
  kind:
    | "New dataset"
    | "Rename dataset"
    | "New table"
    | "Rename table"
    | "Move table";
  id: string;
  destination?: string;
};
type FolderTools = {
  datasets: DatasetView[];
  manage: boolean;
  schema: boolean;
  edit: Dispatch;
  access: boolean;
  defaultId: string;
  write: boolean;
  saveFolder: (id: string, name: string) => Promise<void>;
  favorite: (t: TableView) => void;
};
type Props = FolderTools & {
  views: ViewName[];
  openView: (id: string) => void;

  section: Section;
  go: (key: Section) => void;
  workspace: string;
  user: string;
  canAutomate: boolean;

  canSync: boolean;
  browser: boolean;
  tables: TableView[];
  selected: string;
  choose: (id: string) => void;
  disabled: boolean;
  signOut: () => void;
  collapsed: boolean;
  collapse: (value: boolean) => void;
};
export function Navigation({
  section,
  views,
  openView,
  datasets,
  schema,
  access,
  defaultId,
  write,
  saveFolder,
  edit,
  favorite,
  go,
  workspace,
  user,
  canAutomate,
  manage,
  canSync,
  browser,
  tables,
  selected,
  choose,
  disabled,
  signOut,
  collapsed,
  collapse,
}: Props) {
  const mobile = useSyncExternalStore(subscribe, () => small().matches);
  const drawer = useRef<HTMLDialogElement>(null),
    finder = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [query, search] = useState(""),
    [favorites, filter] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [expanded, expand] = useState(false);
  const account = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const tools: Section[] = [];
  if (manage) tools.push("sources");
  if (canSync) tools.push("sync");
  if (canAutomate) tools.push("automations");
  const all: Section[] = [
    ...primary,
    "tables",
    "views",
    ...tools,
    "settings",
    ...(manage && browser ? ["people" as const] : []),
    ...(manage ? ["defaults" as const] : []),
    "system",
    "profile",
    "preferences",
  ];
  function close() {
    expand(false);
    finder.current?.close();
    drawer.current?.close();
  }
  function find() {
    close();
    setSearchOpen(true);
    search("");
    filter(false);
    finder.current?.showModal();
    input.current?.focus();
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "k" &&
        !e.defaultPrevented
      ) {
        const modal = document.querySelector("dialog[open]");
        if (modal && modal !== drawer.current && modal !== finder.current)
          return;
        e.preventDefault();
        find();
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    expand(false);
  }, [mobile, section, collapsed]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: Event) => {
      if (account.current && !account.current.contains(e.target as Node))
        expand(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        expand(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [expanded]);
  function visit(key: Section) {
    close();
    go(key);
  }
  function pick(id: string) {
    close();
    choose(id);
  }
  function link(key: Section) {
    const [title, icon] = pages[key];
    const active =
      key === section ||
      (key === "settings" &&
        (section === "people" ||
          section === "system" ||
          section === "defaults"));
    return (
      <button
        key={key}
        aria-current={
          active && !(key === "tables" && selected) ? "page" : undefined
        }
        onClick={() => visit(key)}
      >
        <Icon name={icon} />
        {title}
      </button>
    );
  }
  const term = query.trim().toLowerCase();
  const matching = favorites
    ? []
    : all.filter((key) =>
        [pages[key][0], pages[key][2]].join(" ").toLowerCase().includes(term),
      );
  const hits = groupTables(searchOpen ? tables : [], term, favorites).flatMap(
    (g) => g.rows,
  );
  const tableNames = new Map(tables.map((t) => [t.id, t.name]));
  const viewHits =
    searchOpen && !favorites
      ? views.filter((v) =>
          [v.name, tableNames.get(v.table_id ?? ""), "views"]
            .join(" ")
            .toLowerCase()
            .includes(term),
        )
      : [];
  const body = (
    <aside className="sidebar work-nav">
      <div className="nav-brand">
        <button
          className="brand"
          onClick={() => visit("workspace")}
          aria-label="Arcavin home"
        >
          <Brand />
        </button>
        <Button
          kind="quiet"
          icon={mobile ? "close" : "left"}
          aria-label={mobile ? "Close navigation" : "Collapse navigation"}
          onClick={() => (mobile ? close() : collapse(true))}
        />
      </div>
      <button
        className="nav-find"
        aria-label="Go to…"
        aria-keyshortcuts="Meta+K Control+K"
        aria-haspopup="dialog"
        onClick={find}
      >
        <Icon name="search" />
        Go to…<kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
      <nav aria-label="Primary navigation">
        {primary.map(link)}
        <div className="table-slot">
          <TableList
            datasets={datasets}
            manage={manage}
            schema={schema}
            access={access}
            defaultId={defaultId}
            write={write}
            saveFolder={saveFolder}
            edit={(request) => {
              close();
              edit(request);
            }}
            favorite={favorite}
            tables={tables}
            selected={selected}
            disabled={disabled}
            choose={pick}
          />
        </div>
        {tools.map(link)}
        <div className="nav-settings">{link("settings")}</div>
      </nav>
      <div className="nav-account" ref={account}>
        <button
          ref={trigger}
          aria-label={user + ", user menu"}
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <Icon name="owner" />
          <span>{user}</span>
          <Icon name={expanded ? "down" : "right"} />
        </button>
        {expanded && (
          <div className="nav-options" role="group" aria-label="User menu">
            {link("profile")}
            {link("preferences")}
            <button
              onClick={() => {
                close();
                signOut();
              }}
            >
              <Icon name="open" />
              {browser ? "Sign out" : "Disconnect"}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
  return (
    <>
      {mobile || collapsed ? (
        <div className="nav-bar">
          <Button
            icon="menu"
            aria-label="Open navigation"
            aria-haspopup={mobile ? "dialog" : undefined}
            onClick={(e) => {
              e.currentTarget.focus();
              if (mobile) drawer.current?.showModal();
              else collapse(false);
            }}
          />
          <strong>{workspace}</strong>
          <Button icon="search" aria-label="Go to…" onClick={find} />
        </div>
      ) : (
        body
      )}
      {mobile && (
        <dialog
          className="nav-drawer"
          aria-label="Workspace navigation"
          ref={drawer}
          onClose={() => expand(false)}
        >
          {body}
        </dialog>
      )}
      <dialog
        ref={finder}
        onClose={() => setSearchOpen(!!finder.current?.open)}
        className="nav-finder"
        aria-label="Go to"
        onClick={(e) => {
          if (e.target === finder.current) close();
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              "input, .nav-results button:enabled",
            ),
          );
          const i = items.indexOf(e.target as HTMLElement);
          if (i === -1) return;
          e.preventDefault();
          items[
            (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
          ]?.focus();
        }}
      >
        <div>
          <div className="tn-search">
            <input
              ref={input}
              type="search"
              aria-label="Find a table or page"
              placeholder="Find a table, view or page"
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing)
                  finder.current
                    ?.querySelector<HTMLButtonElement>(".nav-results button")
                    ?.click();
              }}
            />
            <button
              title="Favorites only"
              aria-label="Favorites only"
              aria-pressed={favorites}
              onClick={() => filter(!favorites)}
            >
              {favorites ? "★" : "☆"}
            </button>
            <Button
              kind="quiet"
              icon="close"
              aria-label="Close search"
              onClick={close}
            />
          </div>
          <div className="nav-results">
            {!hits.length && !viewHits.length && !matching.length && (
              <p role="status">No matches</p>
            )}
            {hits.map((t) => (
              <button key={t.id} disabled={disabled} onClick={() => pick(t.id)}>
                <Icon name={t.mirrored ? "client" : "table"} />
                <span>{t.name}</span>
                <span>
                  {t.favorite ? "★ " : ""}
                  {t.dataset_name}
                </span>
              </button>
            ))}
            {viewHits.map((v) => (
              <button
                key={v.id}
                onClick={() => {
                  close();
                  openView(v.id);
                }}
              >
                <Icon name="layers" />
                <span>{v.name}</span>
                <span>{tableNames.get(v.table_id ?? "") ?? "Saved view"}</span>
              </button>
            ))}
            {searchOpen && matching.map(link)}
          </div>
        </div>
      </dialog>
    </>
  );
}

export function groupTables(tables: TableView[], term = "", favorites = false) {
  const groups = new Map<string, TableView[]>();
  for (const t of tables) {
    if (favorites && !t.favorite) continue;
    const name = t.dataset_name ?? "Tables";
    if (term && ![name, t.name].some((v) => v.toLowerCase().includes(term)))
      continue;
    const key = t.dataset_id ?? name;
    const rows = groups.get(key) ?? [];
    rows.push(t);
    groups.set(key, rows);
  }
  return Array.from(groups, ([id, rows]) => ({
    id,
    name: rows[0]!.dataset_name ?? "Tables",
    rows: rows.sort(
      (a, b) =>
        Number(!!b.favorite) - Number(!!a.favorite) ||
        a.name.localeCompare(b.name),
    ),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

function TableList({
  datasets,
  manage,
  schema,
  access,
  defaultId,
  write,
  saveFolder,
  edit,
  favorite,
  tables,
  selected,
  disabled,
  choose,
}: FolderTools & {
  tables: TableView[];
  selected: string;
  disabled: boolean;
  choose: (id: string) => void;
}) {
  const [collapsed, fold] = useState<Set<string>>(new Set());
  const visible = groupTables(tables);
  for (const group of datasets)
    if (!visible.some((g) => g.id === group.id))
      visible.push({ id: group.id, name: group.name, rows: [] });
  visible.sort((a, b) => a.name.localeCompare(b.name));
  const [menu, setMenu] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => {
      if (
        !root.current
          ?.querySelector(".tn-actions")
          ?.parentElement?.contains(e.target as Node)
      )
        setMenu(undefined);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [menu]);
  useEffect(() => {
    fold((old) => {
      const id = tables.find((t) => t.id === selected)?.dataset_id;
      if (!id || !old.has(id)) return old;
      const next = new Set(old);
      next.delete(id);
      return next;
    });
  }, [selected]);
  const [inline, start] = useState<string>();
  const [problem, report] = useState("");
  const [pending, wait] = useState(false);
  function naming(id: string) {
    report("");
    start(id);
    setMenu(undefined);
  }
  function form(id: string, name = "") {
    return (
      <form
        key={id}
        role="dialog"
        aria-label={id ? "Rename dataset" : "New dataset"}
        className="folder-name"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (!pending) start(undefined);
          }
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          const value = String(
            new FormData(e.currentTarget).get("folder"),
          ).trim();
          if (!value || pending) return;
          wait(true);
          try {
            await saveFolder(id, value);
            start(undefined);
          } catch (e) {
            report(message(e));
          } finally {
            wait(false);
          }
        }}
      >
        <input
          autoFocus
          name="folder"
          required
          aria-label="Dataset name"
          placeholder="Dataset name"
          defaultValue={name}
          disabled={pending}
        />
        <button disabled={pending} aria-label={id ? "Save" : "Create"}>
          ✓
        </button>
        <button
          disabled={pending}
          type="button"
          aria-label="Cancel"
          onClick={() => start(undefined)}
        >
          ×
        </button>
        {problem && <span role="alert">{problem}</span>}
      </form>
    );
  }
  function options(id: string, name: string, t?: TableView, add = false) {
    if (!t && !manage) return null;
    const key = add ? "add" + id : id;
    const send: Dispatch = (r) => {
      setMenu(undefined);
      edit(r);
    };
    return (
      <div
        className="tn-options"
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu === key) {
            e.stopPropagation();
            e.preventDefault();
            setMenu(undefined);
            e.currentTarget.querySelector("button")?.focus();
          }
        }}
      >
        <button
          aria-label={add ? "Add table to " + name : name + " options"}
          disabled={disabled}
          aria-expanded={menu === key}
          onClick={() => setMenu(menu === key ? undefined : key)}
        >
          {add ? "+" : "•••"}
        </button>
        {menu === key && (
          <div
            className="tn-actions"
            ref={(node) => {
              if (node) {
                const rect = node.parentElement!.getBoundingClientRect();
                node.style.top =
                  Math.max(
                    6,
                    Math.min(rect.bottom, innerHeight - node.offsetHeight - 8),
                  ) + "px";
                node.style.left =
                  Math.max(6, rect.right - node.offsetWidth) + "px";
              }
            }}
          >
            {add ? (
              choices
                .filter((kind) => write || kind !== "Import CSV")
                .map((kind) => (
                  <button key={kind} onClick={() => send({ kind, id })}>
                    {kind}
                  </button>
                ))
            ) : t ? (
              <Actions
                table={t}
                edit={send}
                schema={schema}
                access={access}
                favorite={() => {
                  setMenu(undefined);
                  favorite(t);
                }}
              />
            ) : (
              <>
                {schema && (
                  <button onClick={() => send({ kind: "New table", id })}>
                    New table
                  </button>
                )}
                <button onClick={() => naming(id)}>Rename dataset</button>
                {schema && (
                  <button
                    onClick={() =>
                      send({ kind: "Edit description", folder: true, id })
                    }
                  >
                    Edit description
                  </button>
                )}
                {schema && tables.some((t) => t.dataset_id === id) && (
                  <button
                    onClick={() => send({ kind: "Manage variables", id })}
                  >
                    Manage variables
                  </button>
                )}
                {access && (
                  <button onClick={() => send({ kind: "Manage access", id })}>
                    Manage access
                  </button>
                )}
                {schema && id !== defaultId && (
                  <div className="archive-action">
                    <button
                      onClick={() =>
                        send({ kind: "Archive dataset", id, folder: true })
                      }
                    >
                      Archive dataset
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  }
  const starred = tables.filter((t) => t.favorite);
  if (starred.length)
    visible.unshift({ id: "favorites", name: "Favorites", rows: starred });
  return (
    <div
      ref={root}
      className="table-nav"
      role="group"
      aria-label="Dataset navigation"
    >
      <div className="tn-title">
        Datasets
        {manage && (
          <Button
            icon="plus"
            aria-label="Add dataset"
            title="New dataset"
            disabled={disabled}
            onClick={() => naming("")}
          />
        )}
      </div>
      {inline === "" && form("")}
      {!visible.length && <p>No tables available</p>}
      {visible.map(({ id, name, rows }) => {
        const open = !collapsed.has(id);
        return (
          <div
            key={id}
            onDragOver={(e) => {
              if (
                schema &&
                id !== "favorites" &&
                e.dataTransfer.types.includes("application/x-arcavin-table")
              )
                e.preventDefault();
            }}
            onDrop={(e) => {
              const source = tables.find(
                (t) =>
                  t.id === e.dataTransfer.getData("application/x-arcavin-table"),
              );
              if (
                !disabled &&
                schema &&
                id !== "favorites" &&
                source &&
                source.dataset_id !== id
              ) {
                e.preventDefault();
                edit({ kind: "Move table", id: source.id, destination: id });
              }
            }}
          >
            {inline === id ? (
              form(id, name)
            ) : (
              <div
                className="tn-line"
                onContextMenu={(e) => {
                  if (!disabled && manage && id !== "favorites") {
                    e.preventDefault();
                    setMenu(id);
                  }
                }}
              >
                <button
                  className="tn-group"
                  aria-label={name + ", dataset"}
                  title={datasets.find((d) => d.id === id)?.description || name}
                  aria-expanded={open}

                  onClick={() => {
                    const next = new Set(collapsed);
                    if (open) next.add(id);
                    else next.delete(id);
                    fold(next);
                  }}
                >
                  <Icon name={open ? "down" : "right"} />
                  <span>{name}</span>
                </button>
                {schema &&
                  id !== "favorites" &&
                  options(id, name, undefined, true)}
                {id !== "favorites" && options(id, name)}
              </div>
            )}
            {open && !rows.length && schema && (
              <button
                className="tn-row"
                disabled={disabled}
                aria-label={"New table in " + name}
                onClick={() => edit({ kind: "New table", id })}
              >
                New table
              </button>
            )}
            {open &&
              rows.map((t) => (
                <div
                  key={t.id}
                  className="tn-line"
                  onContextMenu={(e) => {
                    if (!disabled && id !== "favorites") {
                      e.preventDefault();
                      setMenu(t.id);
                    }
                  }}
                >
                  <button
                    className="tn-row"
                    draggable={schema && !disabled}
                    onDragStart={(e) =>
                      e.dataTransfer.setData("application/x-arcavin-table", t.id)
                    }
                    data-table-id={t.id}
                    title={t.description || t.name}
                    disabled={disabled}
                    aria-current={
                      id !== "favorites" && t.id === selected
                        ? "page"
                        : undefined
                    }
                    aria-label={
                      (id === "favorites" ? "Favorite table " : "Open ") +
                      t.name +
                      (t.mirrored ? ", mirror" : "") +
                      (t.favorite ? ", favorite" : "")
                    }
                    onClick={() => {
                      choose(t.id);
                    }}
                  >
                    <Icon name={t.mirrored ? "client" : "table"} />
                    <span>{t.name}</span>
                  </button>
                  {id !== "favorites" && options(t.id, t.name, t)}
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}
