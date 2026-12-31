import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  useEffect,
  useId,
  type ReactNode,
} from "react";
import { Icon } from "@arcavin/themes/react";
import type { ViewName, TableView } from "@arcavin/api-client";
export type TableNavigation = {
  catalog: import("./CatalogTools").Dispatch;
  people: boolean;
  panel?: string;
  panelTable?: string;
  principal: string;
  ws: string;
  token: string;
  manage: boolean;
  refreshViews: (views: ViewName[]) => void;
  access: () => void;
  unauthorized: () => void;
  viewFocus: { current: string | null };
  tables: TableView[];
  views: ViewName[];
  openView: (id: string) => void;
  openTable: (id: string) => void;
  openFields?: (id: string, mode: "add" | "manage") => void;
  overview: (id?: string) => void;
  workspace: string;
};
export function Path({
  nav,
  table,
}: {
  nav: TableNavigation;
  table?: TableView;
}) {
  return (
    <nav
      className="data-path"
      aria-label="Table path"
      data-table-id={table?.id}
    >
      <button onClick={() => nav.overview()}>{nav.workspace}</button>
      {table?.dataset_name && (
        <>
          <span>/</span>
          <button onClick={() => nav.overview(table.dataset_id ?? undefined)}>
            {table.dataset_name}
          </button>
        </>
      )}
      {table && (
        <>
          <span>/</span>
          <span className="path-current">{table.name}</span>
        </>
      )}
    </nav>
  );
}
import { rule, LayoutControls } from "./ViewBuilder";
import { formatted } from "./tables/FieldValues";
import {
  previewView,
  type Layout,
  type RecordPage,
  ApiError,
  saveView,
  deleteView,
  openView,
  listViews,
  type FieldView,
  type ViewPage,
  type SaveView,
} from "@arcavin/api-client";
import { useCommands } from "./relationships/common";
import "./view-menu.css";

const quick = ["Fields", "Filter", "Sort", "Group"];
const empty: Layout = { filters: [], hidden: [], sorts: [], group: null };
const displays = ["grid", "gallery", "board", "calendar", "timeline"];
const glyphs: Record<string, Parameters<typeof Icon>[0]["name"]> = {
  grid: "table",
  gallery: "grid",
  board: "fields",
  calendar: "date",
  timeline: "sort",
};
const label = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const grid: ViewName = { name: "All records", id: "", display: "grid" };
function fieldsFor(type: string, fields: FieldView[]) {
  return fields.filter((f) =>
    type === "board"
      ? ["single_select", "checkbox"].includes(f.kind)
      : f.kind === "date",
  );
}
function needsField(type: string) {
  return ["board", "calendar", "timeline"].includes(type);
}
function Info() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" />
      <path d="M10 9v5M10 5.5v2" />
    </svg>
  );
}
export function Description({
  item,
  edit,
}: {
  item: ViewName;
  edit?: () => void;
}) {
  const id = useId(),
    tip = useRef<HTMLDivElement>(null),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!item.description) return null;
  function hide() {
    clearTimeout(timer.current);
    tip.current?.hidePopover();
  }
  function reveal(button: HTMLElement) {
    clearTimeout(timer.current);
    const el = tip.current!,
      box = button.getBoundingClientRect();
    if (!el.matches(":popover-open")) el.showPopover();
    el.style.left =
      Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, box.left - 8)) +
      "px";
    el.style.top =
      (box.bottom + el.offsetHeight + 4 <= innerHeight
        ? box.bottom + 4
        : Math.max(8, box.top - el.offsetHeight - 4)) + "px";
  }
  function leave() {
    timer.current = setTimeout(hide, 160);
  }
  return (
    <>
      <button
        type="button"
        className="vm-info quiet"
        aria-label={"Description for " + item.name}
        aria-describedby={id}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") reveal(e.currentTarget);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") leave();
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible"))
            reveal(e.currentTarget);
        }}
        onBlur={hide}
        onClick={(e) => {
          if (edit) {
            hide();
            edit();
          } else reveal(e.currentTarget);
        }}
      >
        <Info />
      </button>
      <div
        ref={tip}
        className="vm-tip"
        id={id}
        popover="auto"
        role="tooltip"
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={leave}
      >
        {item.description}
      </div>
    </>
  );
}
function Panel({
  title,
  anchor,
  close,
  children,
  busy,
}: {
  title: string;
  anchor?: HTMLElement | null;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    const active = d.querySelector(".vm-active");
    if (active) {
      const list = active.parentElement!;
      list.scrollTop = Math.max(
        0,
        active.getBoundingClientRect().bottom -
          list.getBoundingClientRect().bottom,
      );
    }
    function place() {
      if (!anchor || innerWidth <= 650) {
        d.style.cssText = "";
        return;
      }
      const a = anchor.getBoundingClientRect();
      d.style.left =
        Math.max(8, Math.min(innerWidth - d.offsetWidth - 10, a.left)) + "px";
      d.style.top =
        Math.max(8, Math.min(innerHeight - d.offsetHeight - 10, a.bottom + 5)) +
        "px";
    }
    const observer = new ResizeObserver(place);
    observer.observe(d);
    place();
    addEventListener("resize", place);
    d.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      observer.disconnect();
      removeEventListener("resize", place);
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={
        "vm-panel " +
        (anchor ? "vm-float" : quick.includes(title) ? "vm-layout" : "")
      }
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (!busy && e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button
            className="quiet"
            disabled={busy}
            aria-label="Close"
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export type FieldShortcut = (
  field: FieldView,
  action: "Filter" | "Group" | "Ascending" | "Descending" | "Fields",
  hidden?: string[],
) => void;
export function ViewMenu({
  fieldHost,
  shortcut,
  nav,
  table,
  views,
  selected = "",
  onSelect,
  disabled,
  fields,
  page,
  exportRows,
  editLayout,
  children,
  temporary,
}: {
  nav: TableNavigation;
  table: TableView;
  views: ViewName[];
  selected?: string;
  onSelect: (id: string) => void;
  disabled: boolean;
  fields: FieldView[];
  page?: ViewPage | null;
  exportRows?: () => void;
  editLayout?: () => void;
  children?: ReactNode;
  temporary?: ReactNode;
  fieldHost?: (node: HTMLDivElement | null) => void;
  shortcut?: { current: FieldShortcut | null };
}) {
  const { ws, token, manage, principal } = nav;
  const key = ["arcavin.pins", ws, principal, table.id].join(".");
  const [savedPins, setPins] = useState<string[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  });
  const [draft, update] = useState<Layout>(empty);
  const [panel, set] = useState(""),
    [term, search] = useState(""),
    [busy, working] = useState(false),
    [error, fail] = useState(""),
    [target, aim] = useState<ViewName>(),
    [type, display] = useState("grid"),
    [axis, field] = useState(""),
    [name, rename] = useState(""),
    [privateView, personal] = useState(true);
  const revision = useRef<number | undefined>(undefined),
    autosaved = useRef(false);
  const shareButton = useRef<HTMLButtonElement>(null),
    customButton = useRef<HTMLButtonElement>(null);
  const command = useCommands(),
    trigger = useRef<HTMLButtonElement>(null),
    drag = useRef(""),
    rail = useRef<HTMLDivElement>(null);
  const items = [grid, ...views.filter((v) => v.table_id === table.id)];
  const chosen = items.find((v) => v.id === selected) ?? grid;
  const item = target ?? chosen;
  const pins = Array.from(new Set(savedPins)).filter((id) =>
    items.some((v) => v.id === id),
  );
  const pinned = pins.flatMap((id) => items.filter((v) => v.id === id));
  const position = pins.indexOf(selected);
  const editable = (v: ViewName) => !!v.id && (manage || !!v.personal);
  const matches = items.filter((v) =>
    (v.name + " " + (v.display || "grid"))
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const activeFields = fields.filter(
    (f) => !page?.layout.hidden.includes(f.id),
  );
  const possible = fieldsFor(
    type,
    panel === "Create view" ? fields : activeFields,
  );
  const same = item.id === selected;
  const link =
    location.origin +
    location.pathname +
    "#view=" +
    encodeURIComponent(selected);
  function show(title: string, v = chosen) {
    revision.current = v.version ?? page?.version;
    autosaved.current = false;
    fail("");
    search("");
    aim(v);
    set(title);
  }
  function close() {
    set("");
    aim(undefined);
    fail("");
    if (autosaved.current) {
      autosaved.current = false;
      nav.openView(selected);
    }
  }
  function choose(v: ViewName) {
    close();
    if (v.id !== selected) {
      nav.viewFocus.current = v.id;
      onSelect(v.id);
    }
  }
  useLayoutEffect(() => {
    if (nav.viewFocus.current === selected && !disabled) {
      nav.viewFocus.current = null;
      trigger.current?.focus({ preventScroll: true });
    }
    rail.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, disabled, savedPins]);
  function store(ids: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(ids));
      setPins(ids);
    } catch {
      fail("This browser cannot save shortcuts.");
    }
  }
  function move(from: string, to: string) {
    const ids = pins.slice(),
      i = ids.indexOf(from),
      j = ids.indexOf(to);
    if (i < 0 || j < 0) return;
    ids.splice(j, 0, ...ids.splice(i, 1));
    store(ids);
  }
  function setType(t: string) {
    display(t);
    const choices = fieldsFor(t, fields);
    field(
      choices.find((f) => f.id === chosen.display_field)?.id ||
        choices[0]?.id ||
        "",
    );
  }
  function begin(title: string, t = chosen.display || "grid") {
    show(title);
    setType(t);
    rename(
      title === "Duplicate view"
        ? chosen.name + " copy"
        : title === "Rename"
          ? chosen.name
          : "",
    );
    personal(true);
  }
  const quickPanel = quick.includes(panel);
  const layout = page?.layout ?? empty;
  useLayoutEffect(() => {
    if (!shortcut) return;
    shortcut.current = (field, action, hidden = []) => {
      const panel =
        action === "Ascending" || action === "Descending" ? "Sort" : action;
      const next = {
        ...layout,
        hidden,
        ...(panel === "Sort"
          ? {
              sorts: [{ field: field.id, descending: action === "Descending" }],
            }
          : panel === "Group"
            ? { group: field.id }
            : panel === "Filter"
              ? { filters: [rule(field)] }
              : {}),
      };
      lastDraft.current = next;
      confirmDraft(undefined);
      update(next);
      show(panel);
    };
    return () => {
      shortcut.current = null;
    };
  });
  const counts = [
    layout.hidden.length,
    layout.filters.length,
    layout.sorts.length,
    layout.group ? 1 : 0,
  ];
  const fresh = panel === "Create view",
    copy = panel === "Duplicate view",
    creating = fresh || copy;
  async function commit(
    changes: Partial<SaveView> = {},
    remove = false,
    auto = false,
  ) {
    if (busy) return;
    working(true);
    fail("");
    try {
      const source =
        fresh || !item.id
          ? null
          : same
            ? page
            : await openView(ws, token, item.id);
      if (!fresh && item.id && !source) throw new Error();
      const version = revision.current ?? source?.version ?? 0;
      if (remove) {
        await command(["delete", item.id, version], (request_id) =>
          deleteView(ws, token, item.id, {
            expected_version: version,
            table_id: table.id,
            personal: !!item.personal,
            request_id,
          }),
        );
        store(pins.filter((id) => id !== item.id));
        close();
        nav.openTable(table.id);
        return;
      }
      const data: Omit<SaveView, "request_id"> = {
        id: creating || !item.id ? null : item.id,
        table_id: table.id,
        expected_version: creating ? 0 : version,
        name: creating ? name.trim() : item.name,
        layout: source?.layout ?? {
          filters: [],
          sorts: [],
          hidden: [],
          group: null,
        },
        personal: creating ? privateView : !!item.personal,
        description: fresh ? "" : (item.description ?? ""),
        display: creating ? type : item.display || "grid",
        display_field: creating
          ? needsField(type)
            ? axis
            : null
          : item.display_field,
        ...changes,
      };
      const result = await command(["save", data], (request_id) =>
        saveView(ws, token, { ...data, request_id }),
      );
      if (auto) {
        revision.current = result.version ?? version + 1;
        autosaved.current = true;
        return;
      }
      autosaved.current = false;
      close();
      if (same || creating) {
        nav.viewFocus.current = result.id;
        nav.openView(result.id);
      } else nav.refreshViews(await listViews(ws, token));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) nav.unauthorized();
      else
        fail(
          e instanceof ApiError && e.status === 409
            ? "Check for a duplicate name, a newer version, or linked reports, interfaces and grants."
            : "Could not save this change. Check your access and view settings.",
        );
    } finally {
      working(false);
    }
  }
  const lastDraft = useRef<Layout>(empty);
  const autoReady = !!(
    quickPanel &&
    chosen.personal &&
    selected &&
    same &&
    !disabled
  );
  const [validated, confirmDraft] = useState<Layout>();
  const autoSave = confirmDraft;
  useEffect(() => {
    if (
      !autoReady ||
      busy ||
      error ||
      draft !== validated ||
      draft === lastDraft.current
    )
      return;
    const timer = setTimeout(() => {
      lastDraft.current = draft;
      void commit({ layout: draft }, false, true);
    }, 500);
    return () => clearTimeout(timer);
  }, [draft, validated, autoReady, busy, error]);
  function info(v: ViewName) {
    return (
      <Description
        item={v}
        edit={editable(v) ? () => show("Edit description", v) : undefined}
      />
    );
  }
  const directory = panel === "Views";
  const anchored =
    directory ||
    panel === "New view" ||
    panel === "Share" ||
    panel === "Customize";
  return (
    <div className="vm">
      <div className="vm-bar">
        <button
          className="quiet vm-switch"
          ref={trigger}
          aria-label={"Views · " + chosen.name}
          aria-haspopup="dialog"
          aria-expanded={directory}
          disabled={disabled || busy}
          onClick={() => show("Views")}
        >
          <Icon
            name={
              position >= 0
                ? "layers"
                : glyphs[chosen.display || "grid"] || "table"
            }
          />
          <span>{position >= 0 ? "Views" : chosen.name}</span>
          <Icon name="down" />
        </button>
        {position < 0 && !disabled && info(chosen)}
        {pinned.length > 0 && (
          <div
            className="vm-pins"
            ref={rail}
            role="group"
            aria-label="Pinned views"
          >
            {pinned.map((v) => (
              <div
                key={v.id}
                draggable
                onDragStart={() => (drag.current = v.id)}
                onDragEnd={() => (drag.current = "")}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => move(drag.current, v.id)}
              >
                <button
                  className="quiet"
                  disabled={disabled || busy}
                  aria-pressed={v === chosen}
                  onClick={() => choose(v)}
                >
                  <Icon name={glyphs[v.display || "grid"] || "table"} />
                  <span>{v.name}</span>
                </button>
                {!disabled && info(v)}
              </div>
            ))}
          </div>
        )}
        {fieldHost && <div className="field-host" ref={fieldHost} />}
        {(editable(chosen) || !selected) && fields.length > 0 && (
          <div className="vm-tools">
            {quick.map((q, n) =>
              fieldHost && q === "Fields" ? null : (
                <button
                  key={q}
                  disabled={disabled}
                  className="quiet"
                  onClick={() => {
                    lastDraft.current = layout;
                    confirmDraft(undefined);
                    update(layout);
                    show(q);
                  }}
                >
                  <Icon
                    name={
                      n === 0
                        ? "fields"
                        : n === 1
                          ? "filter"
                          : n === 2
                            ? "sort"
                            : "group"
                    }
                  />
                  {q}
                  {counts[n] ? " · " + counts[n] : ""}
                </button>
              ),
            )}
          </div>
        )}
        {selected && (editable(chosen) || temporary) && (
          <button
            ref={customButton}
            className="quiet vm-custom"
            disabled={disabled || busy}
            onClick={() => show("Customize")}
          >
            <Icon name="palette" />
            Customize
          </button>
        )}
        {children}
        {selected && (
          <button
            ref={shareButton}
            className="quiet vm-share"
            disabled={disabled}
            onClick={() => show("Share")}
          >
            <Icon name="open" />
            Share
          </button>
        )}
      </div>
      {panel && (
        <Panel
          key={panel}
          title={panel}
          close={close}
          busy={busy}
          anchor={
            anchored
              ? (panel === "Share"
                  ? shareButton
                  : panel === "Customize"
                    ? customButton
                    : trigger
                ).current
              : null
          }
        >
          {directory && (
            <>
              <input
                type="search"
                data-first={innerWidth > 650 || undefined}
                placeholder="Find a view"
                aria-label="Find a view"
                value={term}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches[0]) choose(matches[0]);
                }}
              />
              <div className="vm-list">
                {matches.map((v) => {
                  const pin = pins.includes(v.id);
                  return (
                    <div key={v.id} className={v === chosen ? "vm-active" : ""}>
                      <button
                        className="quiet vm-open"
                        aria-label={"Open " + v.name}
                        title={v.name}
                        onClick={() => choose(v)}
                      >
                        <Icon name={glyphs[v.display || "grid"] || "table"} />
                        <span>{v.name}</span>
                        <small>{v.personal ? "Personal" : "Shared"}</small>
                      </button>
                      {info(v)}
                      <button
                        className="quiet vm-pin"
                        aria-pressed={pin}
                        title={(pin ? "Unpin " : "Pin ") + v.name}
                        aria-label={(pin ? "Unpin " : "Pin ") + v.name}
                        onClick={() =>
                          store(
                            pin
                              ? pins.filter((id) => id !== v.id)
                              : [...pins, v.id],
                          )
                        }
                      >
                        <svg
                          width="17"
                          height="17"
                          viewBox="0 0 24 24"
                          fill={pin ? "currentColor" : "none"}
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        >
                          <path d="M15 3l6 6-2 2-1-1-5 6v3L5 11h3l6-5-1-1zM9 15l-6 6" />
                        </svg>
                      </button>
                    </div>
                  );
                })}
                {!matches.length && <p>No matching views</p>}
              </div>
              <button className="quiet vm-new" onClick={() => show("New view")}>
                <Icon name="plus" />
                New view
              </button>
              <div className="vm-actions">
                <strong>Current view · {chosen.name}</strong>
                {editable(chosen) && (
                  <>
                    <button className="quiet" onClick={() => begin("Rename")}>
                      <Icon name="edit" />
                      Rename
                    </button>
                    <button
                      className="quiet"
                      onClick={() => show("Edit description")}
                    >
                      <Info />
                      Edit description
                    </button>
                  </>
                )}
                <button
                  className="quiet"
                  onClick={() => begin("Duplicate view")}
                >
                  <Icon name="layers" />
                  Duplicate
                </button>
                {exportRows && (
                  <button
                    className="quiet"
                    onClick={() => {
                      close();
                      exportRows();
                    }}
                  >
                    <Icon name="open" />
                    Export page CSV
                  </button>
                )}
                {position >= 0 && pins.length > 1 && (
                  <div>
                    Move shortcut
                    <button
                      className="quiet"
                      aria-label="Move left"
                      disabled={!position}
                      onClick={() => move(selected, pins[position - 1]!)}
                    >
                      <Icon name="left" />
                    </button>
                    <button
                      className="quiet"
                      aria-label="Move right"
                      disabled={position === pins.length - 1}
                      onClick={() => move(selected, pins[position + 1]!)}
                    >
                      <Icon name="right" />
                    </button>
                  </div>
                )}
                {editable(chosen) && (
                  <button
                    className="quiet vm-delete"
                    onClick={() => show("Delete view")}
                  >
                    <Icon name="close" />
                    Delete view
                  </button>
                )}
              </div>
            </>
          )}
          {panel === "New view" &&
            displays.map((t) => {
              const unavailable = needsField(t) && !fieldsFor(t, fields).length;
              return (
                <button
                  key={t}
                  disabled={unavailable}
                  className="quiet vm-type"
                  onClick={() => begin("Create view", t)}
                >
                  <Icon name={glyphs[t]!} />
                  {label(t)}
                  {unavailable && (
                    <small>
                      {t === "board"
                        ? "Needs a checkbox or single select"
                        : "Needs a date field"}
                    </small>
                  )}
                </button>
              );
            })}
          {panel === "Share" && (
            <>
              <p>
                {chosen.personal
                  ? "Only you can open this personal view."
                  : "A link requires access to this view."}
              </p>
              <label>
                View link
                <input
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                className="quiet"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    close();
                  } catch {
                    fail("Select and copy the link above.");
                  }
                }}
              >
                Copy link
              </button>
              {manage && (
                <>
                  <button
                    disabled={busy}
                    className="quiet"
                    onClick={() => commit({ personal: !chosen.personal })}
                  >
                    {chosen.personal ? "Make shared" : "Make personal"}
                  </button>
                  {!chosen.personal && (
                    <button
                      className="quiet"
                      onClick={() => {
                        close();
                        nav.access();
                      }}
                    >
                      Manage access
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {panel === "Customize" && (
            <div className="vm-actions">
              {editable(chosen) && (
                <button
                  className="quiet"
                  onClick={() => begin("Change view type")}
                >
                  <Icon name="grid" />
                  Change view type
                </button>
              )}
              {editLayout && (
                <button
                  className="quiet"
                  onClick={() => {
                    close();
                    editLayout();
                  }}
                >
                  Edit view
                </button>
              )}
              {temporary && (
                <div
                  onClick={(e) => {
                    if ((e.target as Element).closest("button")) close();
                  }}
                >
                  {temporary}
                </div>
              )}
            </div>
          )}
          {quickPanel && (
            <QuickLayout
              key={panel}
              {...{ nav, table, fields, draft, update, busy, close }}
              start={panel}
              saved={chosen}
              save={(changes) => {
                if (
                  autoReady &&
                  autosaved.current &&
                  lastDraft.current === draft
                )
                  close();
                else void commit(changes);
              }}
              automatic={autoSave}
              savedAlready={autosaved.current}
            />
          )}
          {!anchored && !quickPanel && panel !== "Customize" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                if (panel === "Delete view") return void commit({}, true);
                if (panel === "Edit description")
                  return void commit({
                    description: String(data.get("description")).trim(),
                  });
                if (panel === "Rename")
                  return void commit({ name: name.trim() });
                void commit({
                  display: type,
                  display_field: needsField(type) ? axis : null,
                });
              }}
            >
              {panel === "Delete view" && (
                <p>
                  Delete “{item.name}”
                  {item.personal ? "" : " for everyone with access"}? This
                  removes its layouts and grants. Table records are kept.
                </p>
              )}
              {panel === "Edit description" && (
                <label>
                  Description for {item.name}
                  <textarea
                    data-first
                    name="description"
                    rows={4}
                    maxLength={280}
                    defaultValue={item.description || ""}
                  />
                </label>
              )}
              {(creating || panel === "Rename") && (
                <label>
                  View name
                  <input
                    data-first
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
              )}
              {(creating || panel === "Change view type") && (
                <>
                  <label>
                    View type
                    <select
                      aria-label="View type"
                      value={type}
                      onChange={(e) => setType(e.target.value)}
                    >
                      {displays.map((t) => (
                        <option
                          key={t}
                          value={t}
                          disabled={
                            needsField(t) &&
                            !fieldsFor(t, fresh ? fields : activeFields).length
                          }
                        >
                          {label(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {needsField(type) && (
                    <label>
                      {type === "board" ? "Group cards by" : "Date field"}
                      <select
                        required
                        value={axis}
                        onChange={(e) => field(e.target.value)}
                      >
                        {possible.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {creating && (
                    <label>
                      Visibility
                      <select
                        aria-label="Visibility"
                        disabled={!manage}
                        value={privateView ? "personal" : "shared"}
                        onChange={(e) =>
                          personal(e.target.value === "personal")
                        }
                      >
                        <option value="personal">Personal</option>
                        {manage && <option value="shared">Shared</option>}
                      </select>
                    </label>
                  )}
                  {creating && !privateView && (
                    <p>
                      Only owners can see this view until access is granted.
                    </p>
                  )}
                </>
              )}
              <footer>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  onClick={close}
                >
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={
                    busy || ((creating || panel === "Rename") && !name.trim())
                  }
                >
                  {panel === "Edit description"
                    ? "Save description"
                    : panel === "Change view type"
                      ? "Save changes"
                      : panel}
                </button>
              </footer>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </Panel>
      )}
    </div>
  );
}

function QuickLayout({
  nav,
  table,
  fields,
  draft,
  update,
  busy,
  close,
  start,
  saved,
  save,
  automatic,
  savedAlready,
}: {
  nav: TableNavigation;
  table: TableView;
  fields: FieldView[];
  draft: Layout;
  update: (v: Layout) => void;
  busy: boolean;
  close: () => void;
  start: string;
  saved: ViewName;
  automatic: (d?: Layout) => void;
  savedAlready: boolean;
  save: (p: Partial<SaveView>) => void;
}) {
  const [focus, choose] = useState(start),
    [result, preview] = useState<RecordPage>(),
    [error, fail] = useState("");
  const [naming, nameView] = useState(false);
  const visible = fields.filter((f) => !draft.hidden.includes(f.id));
  const group = fields.find((f) => f.id === draft.group);
  const valid =
    visible.length > 0 &&
    (!saved.display_field || !draft.hidden.includes(saved.display_field));
  useEffect(() => {
    const controller = new AbortController();
    preview(undefined);
    fail("");
    if (!valid) return;
    const timeout = setTimeout(
      () =>
        previewView(nav.ws, nav.token, table.id, draft, controller.signal)
          .then((v) => {
            if (!controller.signal.aborted) {
              preview(v);
              automatic(draft);
            }
          })
          .catch((e) => {
            if (controller.signal.aborted) return;
            if (e instanceof ApiError && e.status === 401) nav.unauthorized();
            else
              fail(
                "Check the filters and field access to preview this layout.",
              );
          }),
      250,
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [draft, valid, nav.ws, nav.token, table.id]);
  useEffect(() => {
    document
      .getElementById(
        "view-" +
          (focus === "Fields"
            ? "columns"
            : focus === "Filter"
              ? "filters"
              : "order"),
      )
      ?.focus();
  }, [focus]);
  return (
    <form
      className="view-builder vm-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!saved.id && !naming) {
          nameView(true);
          return;
        }
        const data = new FormData(e.currentTarget);
        save(
          saved.id
            ? { layout: draft }
            : {
                layout: draft,
                name: String(data.get("name")).trim(),
                personal: data.get("scope") !== "shared",
              },
        );
      }}
    >
      <fieldset disabled={busy}>
        <div className="vm-tools">
          {quick.map((q) => (
            <button
              type="button"
              key={q}
              aria-pressed={focus === q}
              className="quiet"
              onClick={() => choose(q)}
            >
              {q}
            </button>
          ))}
        </div>
        <LayoutControls
          layout={draft}
          fields={fields}
          focus={focus}
          patch={(p) => update({ ...draft, ...p })}
        />
        {saved.id &&
          focus === "Fields" &&
          nav.manage &&
          nav.openFields &&
          nav.tables.some((t) => t.id === table.id) && (
            <div className="fd-advanced">
              <button
                type="button"
                className="quiet"
                onClick={() => nav.openFields?.(table.id, "add")}
              >
                <Icon name="plus" />
                New field in table
              </button>
              <button
                type="button"
                className="quiet"
                onClick={() => nav.openFields?.(table.id, "manage")}
              >
                Manage table fields
              </button>
            </div>
          )}
        {!valid && (
          <p role="alert">
            Keep at least one field and the field used by this view type
            visible.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {result && (
          <>
            <p role="status">
              Preview · {result.records.length} records
              {result.next_cursor ? " on the first page" : ""}
            </p>
            <div
              className="vm-preview"
              role="region"
              aria-label="Layout preview"
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    {visible.map((f) => (
                      <th key={f.id}>{f.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.records.map((r, i) => (
                    <Fragment key={r.id}>
                      {group &&
                        (i === 0 ||
                          result.records[i - 1]?.values[group.id] !==
                            r.values[group.id]) && (
                          <tr>
                            <th colSpan={visible.length}>
                              {group.name} ·{" "}
                              {formatted(group, r.values[group.id])}
                            </th>
                          </tr>
                        )}
                      <tr>
                        {visible.map((f) => (
                          <td key={f.id}>{formatted(f, r.values[f.id])}</td>
                        ))}
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {naming && (
          <>
            <label>
              View name
              <input name="name" required maxLength={120} autoFocus />
            </label>
            {nav.manage && (
              <label>
                Visibility
                <select aria-label="Visibility" name="scope">
                  <option value="personal">Personal</option>
                  <option value="shared">Shared</option>
                </select>
              </label>
            )}
          </>
        )}
        <footer>
          {saved.personal && (
            <span role="status">
              {busy
                ? "Saving…"
                : savedAlready
                  ? "Saved automatically"
                  : "Personal changes save automatically"}
            </span>
          )}
          {!saved.personal && (
            <button className="quiet" type="button" onClick={close}>
              Cancel
            </button>
          )}
          <button disabled={!valid || !!error || !result} className="primary">
            {saved.id
              ? saved.personal
                ? "Done"
                : "Save changes"
              : naming
                ? "Create view"
                : "Save as view"}
          </button>
        </footer>
      </fieldset>
    </form>
  );
}
