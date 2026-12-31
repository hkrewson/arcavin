import arcavinMark from "../../apps/web/public/favicon.svg?inline";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme, themeVariables } from "@arcavin/themes";
import { Icon } from "@arcavin/themes/react";
const theme = resolveTheme("arcavin-classic");
const series = [
  ["A field guide to rivers", "Mira Holt", "Nature", 3, 694, 2026],
  ["Along the coast", "Jon Bell", "Travel", 2, 456, 2025],
  ["Atlas of small cities", "Nora Lane", "Architecture", 4, 1024, 2024],
  ["Before the frost", "Ellis Reid", "Fiction", 2, 528, 2026],
  ["Common ground", "Ari Cole", "History", 3, 840, 2023],
  ["Drawn from life", "Leah Ames", "Art", 2, 312, 2025],
  ["Gardens in winter", "Amal Kaur", "Nature", 5, 1180, 2024],
  ["Letters from afar", "Emil Park", "Essays", 3, 602, 2026],
  ["Mapping the sky", "Ruth Chen", "Science", 2, 460, 2025],
  ["Orchard notes", "Cleo Hill", "Essays", 4, 744, 2024],
  ["The last crossing", "Isa Gray", "Fiction", 3, 916, 2026],
  ["Working with clay", "Theo Finn", "Art", 2, 328, 2023],
];
import "../folders/style.css";
import "./views.css";
import { Surface } from "./Surface";
const types = {
  Grid: "table",
  Board: "fields",
  Gallery: "grid",
  Calendar: "date",
  Timeline: "sort",
};
const icon = (n) => <Icon name={types[n] || n} />;
const status = ["Unread", "Reading", "Finished"];
const day = (n) => "2026-06-" + String(n).padStart(2, "0");
const books = series.map(
  ([Title, Author, Category, Volumes, Pages, Year], i) => ({
    Title,
    Author,
    Status: status[[1, 0, 2, 1, 2, 0, 0, 1, 2, 0, 0, 2][i]],
    Category,
    Volumes,
    Pages,
    Year,
    Start: day(1 + 2 * i),
    Finish: day(4 + 2 * i + (i % 4)),
  }),
);
const keys = Object.keys(books[0]),
  dates = ["Start", "Finish"];
const values = (f) =>
  [...new Set(books.map((b) => b[f]))].sort((a, b) =>
    String(a).localeCompare(String(b), undefined, { numeric: true }),
  );
const base = {
  id: "all",
  name: "All records",
  type: "Grid",
  owner: "shared",
  hidden: dates,
  filters: [],
  sorts: [],
  group: "",
  lane: "Status",
  date: "Start",
  end: "Finish",
  size: "Medium",
  compact: false,
};
const seed = [
  base,
  {
    ...base,
    id: "unread",
    description: "Series I haven’t started yet.",
    name: "Unread",
    owner: "Owner",
    filters: [["Status", "is", "Unread"]],
  },
  {
    ...base,
    id: "covers",
    description:
      "Browse the collection by cover, with the author and reading status.",
    name: "Covers",
    type: "Gallery",
    hidden: keys.slice(3),
  },
  {
    ...base,
    id: "status",
    name: "Reading status",
    type: "Board",
    hidden: keys.slice(2),
  },
];
const store = "arcavin.view-review.v1";
function read() {
  try {
    return JSON.parse(localStorage.getItem(store)) || {};
  } catch {
    return {};
  }
}
function Panel({ panel, close, children }) {
  const ref = useRef();
  React.useLayoutEffect(() => {
    const d = ref.current;
    d.showModal();
    const active = d.querySelector(".choice.active");
    if (active) {
      const list = active.parentElement;
      list.scrollTop = Math.max(
        0,
        active.getBoundingClientRect().bottom -
          list.getBoundingClientRect().bottom,
      );
    }
    function place() {
      if (!panel.anchor || innerWidth <= 650) {
        d.style.cssText = "";
        return;
      }
      const a = panel.anchor;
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
    d.querySelector("[data-first]")?.focus();
    return () => {
      observer.disconnect();
      removeEventListener("resize", place);
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={panel.title}
      className={panel.anchor ? "floating" : ""}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{panel.title}</h2>
          <button aria-label="Close" onClick={close}>
            {icon("close")}
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
function Pick({ label, value, options, set }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      {options.map((o) => (
        <option key={o} value={o}>
          {o || "None"}
        </option>
      ))}
    </select>
  );
}
function InfoIcon() {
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
function Description({ item }) {
  const id = React.useId(),
    tip = useRef(),
    trigger = useRef(),
    timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!item.description) return null;
  function hide() {
    clearTimeout(timer.current);
    tip.current?.hidePopover();
  }
  function reveal() {
    clearTimeout(timer.current);
    const el = tip.current,
      box = trigger.current.getBoundingClientRect();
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
        ref={trigger}
        className="info"
        aria-label={"Description for " + item.name}
        aria-describedby={id}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") reveal();
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") leave();
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) reveal();
        }}
        onBlur={hide}
        onClick={reveal}
      >
        <InfoIcon />
      </button>
      <div
        ref={tip}
        className="description"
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
function App() {
  const [views, setViews] = useState(
      () =>
        read().views?.map((v) => ({
          description: seed.find((x) => x.id === v.id)?.description || "",
          ...v,
        })) || seed,
    ),
    [role, setRole] = useState(() => read().role || "Owner"),
    [dark, themeMode] = useState(() => read().dark ?? true);
  const [id, select] = useState(
    () => location.hash.slice(1) || read().id || "all",
  );
  const [draft, edit] = useState(null),
    [panel, show] = useState(null),
    [term, search] = useState(""),
    [query, find] = useState(""),
    [note, say] = useState(""),
    [collapsed, collapse] = useState(false);
  const [pins, setPins] = useState(() => read().pins || {});
  const drag = useRef();
  const reader = role === "Reader",
    shared = (v) => v.owner === "shared";
  const available = views.filter((v) => shared(v) || v.owner === role);
  const saved = available.find((v) => v.id === id) || base,
    view = draft || saved;
  const all = saved.id === "all",
    locked = reader && shared(saved) && !all;
  const personal = !shared(saved),
    kind = panel?.title;
  const close = () => show(null);
  const pop = (title, e, data = {}) => {
    search("");
    show({ title, anchor: e?.currentTarget.getBoundingClientRect(), ...data });
  };
  function change(v) {
    setViews((vs) => vs.map((x) => (x.id === v.id ? v : x)));
  }
  function patch(p) {
    const v = { ...view, ...p };
    if (personal) {
      change(v);
      say("");
    } else {
      say("");
      edit(JSON.stringify(v) === JSON.stringify(saved) ? null : v);
    }
  }
  function save() {
    change(view);
    edit(null);
    say("Changes saved");
  }
  function guard(fn) {
    if (draft) pop("Unsaved changes", null, { fn });
    else fn();
  }
  function go(next) {
    close();
    edit(null);
    find("");
    select(next);
    history.replaceState(null, "", "#" + next);
  }
  useEffect(() => {
    try {
      localStorage.setItem(
        store,
        JSON.stringify({ role, views, id: saved.id, dark, pins }),
      );
    } catch {
      say("Storage unavailable. Changes last for this session.");
    }
  }, [role, views, id, dark, pins]);
  useEffect(() => {
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        pop("Go to view");
      }
    };
    const unload = (e) => {
      if (draft) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const hash = () => {
      const next = location.hash.slice(1);
      history.replaceState(null, "", "#" + saved.id);
      guard(() => go(next));
    };
    addEventListener("keydown", key);
    addEventListener("beforeunload", unload);
    addEventListener("hashchange", hash);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("beforeunload", unload);
      removeEventListener("hashchange", hash);
    };
  });
  function create(type, copy = false, blank = false, original = view) {
    const source =
      copy || (!blank && all)
        ? original
        : {
            ...base,
            hidden:
              type === "Board"
                ? keys.slice(2)
                : type === "Gallery"
                  ? keys.slice(3)
                  : dates,
          };
    pop(copy ? "Duplicate view" : "New " + type.toLowerCase() + " view", null, {
      form: {
        ...source,
        type,
        name: copy ? original.name + " copy" : "",
        owner: role,
        group: type === "Grid" ? source.group : "",
      },
    });
  }
  function finish(v) {
    const fresh = { ...v, id: crypto.randomUUID() };
    setViews((vs) => [...vs, fresh]);
    go(fresh.id);

    say("View created");
  }
  const pinned = (pins[role] || [])
    .map((id) => available.find((v) => v.id === id))
    .filter(Boolean);
  const selectedPin = pinned.some((v) => v === saved);
  const shortcuts = useRef();
  useEffect(() => {
    shortcuts.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [saved.id, pins, role]);
  const manageable = !all && !locked;

  function toggle(v) {
    const ids = pinned.map((x) => x.id);
    setPins({
      ...pins,
      [role]: ids.includes(v.id)
        ? ids.filter((id) => id !== v.id)
        : [...ids, v.id],
    });
  }
  function move(from, to) {
    const ids = pinned.map((x) => x.id),
      i = ids.indexOf(from),
      j = ids.indexOf(to);
    if (i < 0 || j < 0) return;
    ids.splice(j, 0, ...ids.splice(i, 1));
    setPins({ ...pins, [role]: ids });
  }
  const choose = (v) => (v.id === saved.id ? close() : guard(() => go(v.id)));

  const pinButton = (v) => {
    const active = pinned.some((x) => x.id === v.id);
    const label = (active ? "Unpin " : "Pin ") + v.name;
    return (
      <button
        className="pin"
        aria-label={label}
        title={label}
        aria-pressed={active}
        onClick={() => toggle(v)}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill={active ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M15 3l6 6-2 2-1-1-5 6v3L5 11h3l6-5-1-1zM9 15l-6 6" />
        </svg>
      </button>
    );
  };
  const duplicate = () => {
    if (!draft) create(view.type, true);
    else
      pop("Unsaved changes", null, {
        fn: () => create(saved.type, true, false, saved),
        afterSave: () => create(view.type, true, false, view),
      });
  };
  const visible = keys.filter((k) => !view.hidden.includes(k));
  const rows = books.filter(
    (b) =>
      visible.some((k) =>
        String(b[k]).toLowerCase().includes(query.trim().toLowerCase()),
      ) &&
      view.filters.every(([k, op, v]) =>
        op === "is"
          ? b[k] == v
          : op === "is not"
            ? b[k] != v
            : String(b[k]).toLowerCase().includes(v.toLowerCase()),
      ),
  );
  rows.sort((a, b) => {
    for (const [k, dir] of view.sorts) {
      const n = String(a[k]).localeCompare(String(b[k]), undefined, {
        numeric: true,
      });
      if (n) return dir === "Ascending" ? n : -n;
    }
    return 0;
  });
  const matches = (s) => s.toLowerCase().includes(term.toLowerCase());
  const settings = (v, set) => (
    <>
      {v.type === "Board" && (
        <label>
          Group cards by
          <Pick
            label="Group cards by"
            value={v.lane}
            options={keys}
            set={(lane) => set({ lane })}
          />
        </label>
      )}
      {["Calendar", "Timeline"].includes(v.type) && (
        <label>
          {v.type === "Calendar" ? "Date field" : "Start field"}
          <Pick
            label="Date field"
            value={v.date}
            options={v.type === "Timeline" ? ["Start"] : dates}
            set={(date) => set({ date })}
          />
        </label>
      )}
      {v.type === "Timeline" && (
        <label>
          End field
          <Pick
            label="End field"
            value={v.end}
            options={["Finish"]}
            set={(end) => set({ end })}
          />
        </label>
      )}
      {v.type === "Gallery" && (
        <label>
          Cover size
          <Pick
            label="Cover size"
            value={v.size}
            options={["Small", "Medium", "Large"]}
            set={(size) => set({ size })}
          />
        </label>
      )}
      {v.type === "Grid" && (
        <label>
          <input
            type="checkbox"
            checked={v.compact}
            onChange={() => set({ compact: !v.compact })}
          />
          Compact rows
        </label>
      )}
    </>
  );
  const tools = {
    Fields: ["fields", view.hidden.length ? visible.length : null],
    Filter: ["filter", view.filters.length],
    Sort: ["sort", view.sorts.length],
    ...(view.type === "Grid" ? { Group: ["group", view.group] } : {}),
    Customize: ["palette", null],
  };
  const i = pinned.findIndex((v) => v.id === saved.id);
  const listing = available.filter((v) => matches(v.name + " " + v.type));
  const sidebar = (
    <nav>
      <div className="nav-scroll">
        <header>
          <span className="brand">
            <img src={arcavinMark} width="26" height="26" alt="" />Arcavin
          </span>
          <button
            aria-label="Collapse sidebar"
            onClick={() => {
              collapse(true);
              close();
            }}
          >
            {icon("left")}
          </button>
        </header>
        <button className="find" onClick={() => pop("Go to view")}>
          {icon("search")}Go to…<kbd>⌘ K</kbd>
        </button>
        <button className="link" onClick={() => pop("All views")}>
          {icon("grid")}View directory
        </button>
        <section className="tree">
          <div className="foldertitle">Datasets</div>
          <details open>
            <summary>Library</summary>
            <button
              className="link"
              aria-current="page"
              onClick={() => guard(() => go("all"))}
            >
              {icon("client")}Book series
            </button>
          </details>
        </section>
        <section>
          <button className="link" onClick={() => themeMode(!dark)}>
            {icon(dark ? "sun" : "moon")}
            {dark ? "Light" : "Dark"} appearance
          </button>
          <button className="link" onClick={() => pop("Reset preview")}>
            {icon("reset")}Reset preview
          </button>
        </section>
      </div>
      <div className="account">
        <button className="link" onClick={() => pop("Preview account")}>
          {icon("owner")}
          <span>Local {role.toLowerCase()}</span>
          {icon("down")}
        </button>
      </div>
    </nav>
  );
  function exportCSV() {
    const text = [visible, ...rows.map((b) => visible.map((k) => b[k]))]
      .map((row) =>
        row.map((s) => '"' + String(s).replaceAll('"', '""') + '"').join(","),
      )
      .join("\r\n");
    const a = document.createElement("a");
    a.download = view.name + ".csv";
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    close();
  }
  return (
    <div
      className={"shell " + (collapsed ? "collapsed" : "")}
      style={{
        ...themeVariables(theme, dark ? "dark" : "light", "standard"),
        colorScheme: dark ? "dark" : "light",
        "--row": view.compact ? "32px" : "43px",
      }}
    >
      <aside>{sidebar}</aside>
      <main>
        <header className="bar">
          <button
            aria-label="Open sidebar"
            className="toggle"
            onClick={() =>
              innerWidth <= 800 ? pop("Workspace") : collapse(false)
            }
          >
            {icon("menu")}
          </button>
          <span>My workspace</span>
          <small>/</small>Library
          <button
            className="theme"
            onClick={() => pop("Preview account", null)}
          >
            {icon("owner")}
            {role} preview {icon("down")}
          </button>
        </header>
        <article>
          <header>
            <h1>Book series</h1>
            <span className="meta">12 records · Sample data</span>
          </header>
          <div className={"viewbar " + (pinned.length ? "has-pins" : "")}>
            <div className="switcher">
              <button
                className="selector"
                aria-label={"Views · " + view.name}
                aria-haspopup="dialog"
                aria-expanded={kind === "Views"}
                onClick={(e) => pop("Views", e)}
              >
                {icon(selectedPin ? "layers" : view.type)}
                <span>{selectedPin ? "Views" : view.name}</span>
                {icon("down")}
              </button>
              {!selectedPin && <Description key={view.id} item={view} />}
              {pinned.length > 0 && (
                <div
                  className="shortcuts"
                  ref={shortcuts}
                  role="group"
                  aria-label="Pinned views"
                >
                  {pinned.map((v) => (
                    <div
                      key={v.id}
                      className="shortcut"
                      draggable
                      onDragStart={() => (drag.current = v.id)}
                      onDragEnd={() => (drag.current = null)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => move(drag.current, v.id)}
                    >
                      <button
                        aria-pressed={v === saved}
                        onClick={() => choose(v)}
                      >
                        {icon(v.type)}
                        <span>{v === saved ? view.name : v.name}</span>
                      </button>
                      <Description item={v === saved ? view : v} />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="controls">
              {!locked &&
                Object.entries(tools).map(([name, [symbol, count]]) => (
                  <button
                    key={name}
                    className={count ? "on" : ""}
                    onClick={(e) => pop(name, e)}
                  >
                    {icon(symbol)}
                    {name}
                    {count ? " · " + count : ""}
                  </button>
                ))}
              {locked && (
                <button onClick={() => create(view.type, true)}>
                  {icon("layers")}Make personal copy
                </button>
              )}
              <button
                className="right"
                aria-label="Find records"
                onClick={(e) => pop("Find records", e)}
              >
                {icon("search")}
                {query || "Find"}
              </button>
              <button onClick={(e) => pop("Share", e)}>
                {icon("open")}Share
              </button>
            </div>
          </div>
          <div className="state" role="status">
            <span>
              {rows.length} of {books.length} records
            </span>
            <span>
              {note ||
                (draft
                  ? all
                    ? "Temporary changes"
                    : "Unsaved changes"
                  : personal
                    ? "Personal · Saved automatically"
                    : locked
                      ? "Shared · Read only"
                      : all
                        ? "All records"
                        : "Shared view")}
            </span>
            {draft && (
              <>
                <button onClick={() => edit(null)}>Discard</button>
                <button
                  className="primary"
                  onClick={() => (all ? create("Grid") : save())}
                >
                  {all ? "Save as view" : "Save changes"}
                </button>
              </>
            )}
          </div>
          <Surface
            {...{ view, rows, visible, books }}
            inspect={(book) => pop("Record details", null, { book })}
          />
        </article>
      </main>
      {panel && (
        <Panel key={kind} panel={panel} close={close}>
          {kind === "Workspace" && sidebar}
          {kind === "Preview account" && (
            <>
              <p>
                Switch between two local accounts. Personal views belong to the
                account that created them.
              </p>
              {["Owner", "Reader"].map((r) => (
                <button
                  className="link"
                  key={r}
                  onClick={() =>
                    guard(() => {
                      setRole(r);
                      go(shared(saved) ? saved.id : "all");
                    })
                  }
                >
                  {icon("owner")}
                  {r}
                  {r === role ? " ✓" : ""}
                  <small className="meta">
                    {r === "Owner"
                      ? "Manage shared views"
                      : "Read-only table access"}
                  </small>
                </button>
              ))}
            </>
          )}
          {kind === "Reset preview" && (
            <>
              <p>Restore the sample views for both local accounts?</p>
              <button
                className="primary"
                onClick={() => {
                  setViews(seed);
                  setPins({});
                  setRole("Owner");
                  go("all");
                }}
              >
                Reset preview
              </button>
            </>
          )}
          {["Go to view", "All views", "Views"].includes(kind) && (
            <div className="directory">
              <input
                type="search"
                aria-label="Find a view"
                data-first={innerWidth > 650 ? true : undefined}
                placeholder="Find a view"
                value={term}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && listing.length) choose(listing[0]);
                }}
              />
              <div className="choices">
                {listing.map((v) => (
                  <div
                    key={v.id}
                    className={"choice " + (v === saved ? "active" : "")}
                  >
                    <button
                      title={v.name}
                      aria-label={"Open " + v.name}
                      onClick={() => choose(v)}
                    >
                      {icon(v === saved ? view.type : v.type)}
                      <span>{v === saved ? view.name : v.name}</span>
                      <small className="meta">
                        {shared(v) ? "Shared" : "Personal"}
                      </small>
                    </button>
                    <Description item={v === saved ? view : v} />
                    {pinButton(v)}
                  </div>
                ))}
                {!listing.length && <p>No matching views</p>}
              </div>
              <button
                className="link addview"
                onClick={() => {
                  const anchor = panel.anchor;
                  guard(() => show({ title: "New view", anchor }));
                }}
              >
                {icon("plus")}New view
              </button>
              <section>
                <div className="caption">Current view · {view.name}</div>
                {manageable && (
                  <button
                    className="link"
                    onClick={() => pop("Rename", null, { form: view })}
                  >
                    {icon("edit")}Rename
                  </button>
                )}
                {manageable && (
                  <button
                    className="link"
                    onClick={() => pop("Edit description")}
                  >
                    <InfoIcon />
                    Edit description
                  </button>
                )}
                <button className="link" onClick={duplicate}>
                  {icon("layers")}Duplicate
                </button>
                {manageable && (
                  <button
                    className="link"
                    onClick={() => pop("Change view type")}
                  >
                    {icon("grid")}Change view type
                  </button>
                )}
                <button className="link" onClick={exportCSV}>
                  {icon("open")}Export CSV
                </button>
                {i >= 0 && pinned.length > 1 && (
                  <div className="reorder">
                    <span>Move shortcut</span>
                    <button
                      aria-label="Move left"
                      disabled={!i}
                      onClick={() => move(saved.id, pinned[i - 1].id)}
                    >
                      {icon("left")}
                    </button>
                    <button
                      aria-label="Move right"
                      disabled={i === pinned.length - 1}
                      onClick={() => move(saved.id, pinned[i + 1].id)}
                    >
                      {icon("right")}
                    </button>
                  </div>
                )}
                {manageable && (
                  <button
                    className="link danger"
                    onClick={() => pop("Delete view")}
                  >
                    {icon("close")}Delete view
                  </button>
                )}
              </section>
            </div>
          )}
          {kind === "Edit description" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const description = new FormData(e.currentTarget)
                  .get("description")
                  .trim();
                change({ ...saved, description });
                if (draft) edit({ ...draft, description });
                close();
              }}
            >
              <label>
                Description for {view.name}
                <textarea
                  name="description"
                  data-first
                  rows={4}
                  maxLength={280}
                  defaultValue={view.description || ""}
                />
              </label>
              <p>
                {personal
                  ? "Only you can read this description."
                  : "Everyone with access to this view can read the description."}
              </p>
              <footer>
                <button type="button" onClick={close}>
                  Cancel
                </button>
                <button className="primary">Save description</button>
              </footer>
            </form>
          )}
          {kind === "New view" && (
            <>
              {Object.keys(types).map((t) => (
                <button
                  className="link"
                  key={t}
                  onClick={() => create(t, false, true)}
                >
                  {icon(t)}
                  {t}
                </button>
              ))}
            </>
          )}
          {panel.form && (
            <Form
              {...{
                panel,
                settings,
                role,
                available,
                finish,
                close,
                patch,
              }}
            />
          )}
          {kind === "Unsaved changes" && (
            <>
              <p>
                {all
                  ? "Discard temporary changes to All records?"
                  : "Save changes to " + view.name + " before leaving?"}
              </p>
              <footer>
                <button onClick={close}>Cancel</button>
                <button
                  onClick={() => {
                    edit(null);
                    panel.fn();
                  }}
                >
                  Discard
                </button>
                {!all && (
                  <button
                    className="primary"
                    onClick={() => {
                      save();
                      (panel.afterSave || panel.fn)();
                    }}
                  >
                    Save changes
                  </button>
                )}
              </footer>
            </>
          )}
          {kind === "Share" && (
            <div className="share">
              <strong>{view.name}</strong>
              <p>
                {personal
                  ? "Only you can open this personal view."
                  : "Both preview accounts can open this view."}
              </p>
              <label>
                Local preview link
                <input
                  readOnly
                  value={location.href.split("#")[0] + "#" + saved.id}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                className="primary"
                onClick={async (e) => {
                  const input =
                    e.currentTarget.parentElement.querySelector("input");
                  try {
                    await navigator.clipboard.writeText(input.value);
                    say("Local link copied");
                    close();
                  } catch {
                    input.focus();
                    input.select();
                  }
                }}
              >
                Copy link
              </button>
              {manageable && !reader && (
                <section>
                  <p>
                    {draft
                      ? "Save or discard your changes before updating access."
                      : personal
                        ? "Sharing gives the reader access to this view."
                        : "Making this personal removes it from the reader’s list."}
                  </p>
                  <button
                    className="outline"
                    disabled={!!draft}
                    onClick={() => {
                      change({ ...saved, owner: personal ? "shared" : role });
                      close();
                    }}
                  >
                    {personal ? "Share view" : "Make personal"}
                  </button>
                </section>
              )}
            </div>
          )}

          {kind === "Change view type" && (
            <TypeForm
              view={view}
              patch={patch}
              settings={settings}
              close={close}
            />
          )}
          {kind === "Delete view" && (
            <>
              <p>
                Delete “{view.name}”{shared(view) ? " for everyone" : ""}? The
                records will stay in Book series.
              </p>
              <footer>
                <button onClick={close}>Cancel</button>
                <button
                  className="primary"
                  onClick={() => {
                    setViews(views.filter((v) => v.id !== saved.id));
                    setPins(
                      Object.fromEntries(
                        Object.entries(pins).map(([r, ids]) => [
                          r,
                          ids.filter((id) => id !== saved.id),
                        ]),
                      ),
                    );
                    go("all");

                    say("View deleted");
                  }}
                >
                  Delete view
                </button>
              </footer>
            </>
          )}
          {kind === "Record details" && (
            <dl>
              {Object.entries(panel.book).map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </React.Fragment>
              ))}
            </dl>
          )}
          {kind === "Find records" && (
            <>
              <input
                data-first
                type="search"
                value={query}
                placeholder="Search visible fields"
                onChange={(e) => find(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") close();
                }}
              />
              <button
                onClick={() => {
                  find("");
                  close();
                }}
              >
                Clear search
              </button>
            </>
          )}
          {kind === "Fields" && (
            <>
              <input
                type="search"
                placeholder="Find fields"
                value={term}
                onChange={(e) => search(e.target.value)}
              />
              {keys.filter(matches).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    disabled={k === "Title"}
                    checked={visible.includes(k)}
                    onChange={() =>
                      patch({
                        hidden: visible.includes(k)
                          ? [...view.hidden, k]
                          : view.hidden.filter((h) => h !== k),
                      })
                    }
                  />
                  {k}
                </label>
              ))}
              <button onClick={() => patch({ hidden: [] })}>Show all</button>
            </>
          )}
          {kind === "Group" && (
            <Pick
              label="Group by"
              options={["", ...keys]}
              value={view.group}
              set={(group) => patch({ group })}
            />
          )}
          {kind === "Customize" && settings(view, patch)}
          {["Filter", "Sort"].includes(kind) && (
            <Rules {...{ kind, view, patch }} />
          )}
          {tools[kind] && (
            <footer>
              <small>{rows.length} matching records</small>
              <button className="primary" onClick={close}>
                Done
              </button>
            </footer>
          )}
        </Panel>
      )}
    </div>
  );
}
function Rules({ kind, view, patch }) {
  const filter = kind === "Filter",
    key = filter ? "filters" : "sorts",
    rules = view[key];
  const fields = filter
    ? keys
    : keys.filter((k) => !rules.some((r) => r[0] === k));
  const make = (k) =>
    filter ? [k, "is", String(values(k)[0])] : [k, "Ascending"];
  return (
    <>
      {!rules.length && (
        <p>
          {filter ? "All records match." : "Records follow the table order."}
        </p>
      )}
      {rules.map(([k, op, val], i) => {
        const set = (rule) =>
          patch({ [key]: rules.map((r, n) => (i === n ? rule : r)) });
        return (
          <div key={i} className="condition">
            <Pick
              label="Field"
              options={filter ? fields : [k, ...fields]}
              value={k}
              set={(f) => set(make(f))}
            />
            <Pick
              label={filter ? "Condition" : "Direction"}
              options={
                filter
                  ? ["is", "is not", "contains"]
                  : ["Ascending", "Descending"]
              }
              value={op}
              set={(o) =>
                set([k, o, o === "contains" ? "" : String(values(k)[0])])
              }
            />
            {filter &&
              (op === "contains" ? (
                <input
                  aria-label="Value"
                  value={val}
                  onChange={(e) => set([k, op, e.target.value])}
                />
              ) : (
                <Pick
                  label="Value"
                  value={val}
                  options={values(k)}
                  set={(v) => set([k, op, v])}
                />
              ))}
            <button
              aria-label="Remove rule"
              onClick={() => patch({ [key]: rules.filter((_, n) => n !== i) })}
            >
              {icon("close")}
            </button>
          </div>
        );
      })}
      <button
        disabled={!fields.length}
        onClick={() =>
          patch({ [key]: [...rules, make(filter ? "Status" : fields[0])] })
        }
      >
        {icon("plus")}Add {kind.toLowerCase()}
      </button>
    </>
  );
}
function TypeForm({ view, patch, settings, close }) {
  const [v, set] = useState(view);
  return (
    <>
      <Pick
        label="Type"
        options={Object.keys(types)}
        value={v.type}
        set={(type) =>
          set({ ...v, type, date: type === "Timeline" ? "Start" : v.date })
        }
      />
      {settings(v, (p) => set({ ...v, ...p }))}
      <footer>
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          onClick={() => {
            patch(v);
            close();
          }}
        >
          Apply
        </button>
      </footer>
    </>
  );
}
function Form({ panel, settings, role, available, finish, close, patch }) {
  const [v, set] = useState(panel.form),
    rename = panel.title === "Rename";
  const conflict = available.some(
    (x) =>
      !(rename && x.id === v.id) &&
      x.name.toLowerCase() === v.name.trim().toLowerCase(),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const name = v.name.trim();
        if (!name || conflict) return;
        if (rename) {
          patch({ name });
          close();
        } else finish({ ...v, name });
      }}
    >
      <label>
        View name
        <input
          data-first
          required
          maxLength={60}
          placeholder="Name this view"
          value={v.name}
          onChange={(e) => set({ ...v, name: e.target.value })}
        />
      </label>
      {conflict && <p role="alert">This name is already in use.</p>}
      {!rename && (
        <>
          {settings(v, (p) => set({ ...v, ...p }))}
          <label>
            Visibility
            <select
              value={v.owner}
              disabled={role === "Reader"}
              onChange={(e) => set({ ...v, owner: e.target.value })}
            >
              <option value={role}>Personal</option>
              {role === "Owner" && <option value="shared">Shared</option>}
            </select>
          </label>
          <p>
            {v.owner === "shared"
              ? "Visible to both accounts. Save changes explicitly."
              : "Only you can see this view. Changes save automatically."}
          </p>
        </>
      )}
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={conflict || !v.name.trim()}>
          {rename ? "Rename" : "Create view"}
        </button>
      </footer>
    </form>
  );
}
createRoot(document.getElementById("root")).render(<App />);
