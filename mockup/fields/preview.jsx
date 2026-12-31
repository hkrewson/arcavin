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
function Panel({ panel, close, children }) {
  const ref = useRef();
  React.useLayoutEffect(() => {
    const d = ref.current;
    d.showModal();
    function place() {
      if (!panel.anchor || innerWidth <= 780) {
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
      className={panel.kind + (panel.anchor ? " floating" : "")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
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
import "../folders/style.css";
import "./fields.css";
const paths = {
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 7v.5",
  pin: "M16 3l5 5-3 1-5 6v4l-8-8h4l6-5zM9 15l-6 6",
  hide: "M2 12Q12-3 22 12Q12 27 2 12M3 3l18 18",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  fit: "M3 5v14M21 5v14M6 12h12M9 9l-3 3 3 3M15 9l3 3-3 3",
  check: "M4 12l5 5L20 6",
  up: "M5 11l7-7 7 7M12 4v16",
  desc: "M5 13l7 7 7-7M12 20V4",
};
function icon(n) {
  return paths[n] ? (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[n]} />
    </svg>
  ) : (
    <Icon name={n} />
  );
}
const groups = {
  Basic: ["Text", "Decimal", "Checkbox", "Date", "UUID"],
  Selection: ["Single select", "Multiple select", "Rating", "Collaborator"],
  Financial: ["Currency", "Percentage"],
  Content: ["Attachment"],
  Relationships: ["Linked record", "Lookup", "Rollup", "Count"],
  Calculated: ["Formula"],
};
const marks = [
  "Aa",
  "#",
  "☑",
  "date",
  "ID",
  "◉",
  "☷",
  "☆",
  "owner",
  "money",
  "percent",
  "client",
  "client",
  "search",
  "Σ",
  "#",
  "ƒx",
];
function mark(type) {
  const m = marks[Object.values(groups).flat().indexOf(type)];
  return (
    <span className="mark" title={type} aria-hidden="true">
      {m.length > 2 ? icon(m) : m}
    </span>
  );
}
const statuses = ["Unread", "Reading", "Finished"],
  colors = ["#94a7b6", "#eab463", "#51bb9b", "#b59aef", "#e78f98", "#63add8"];
const choices = (list) =>
  list.map((name, i) => ({ name, color: colors[i % 6] }));
const rows = series.map(([title, author, genre, vol, pages, year], i) => ({
  title,
  author,
  genre,
  vol,
  pages,
  year,
  id: 1095 + i,
  status: statuses[[1, 0, 2, 1, 2, 0, 0, 1, 2, 0, 0, 2][i]],
  rating: [4, 0, 5, 3, 4, 0, 0, 4, 5, 0, 0, 3][i],
  notes: "",
  avg: Math.round(pages / vol),
  updated: "2026-12-" + (30 - i),
}));
const seed = [
  [
    "title",
    "Series name",
    "Text",
    "Title as it appears in the library catalog.",
  ],
  ["author", "Author", "Text"],
  [
    "status",
    "Reading status",
    "Single select",
    "Track your progress across all volumes.",
  ],
  ["pages", "Pages", "Decimal", "Total pages across all volumes."],
  ["rating", "Rating", "Rating"],
  ["vol", "Volumes", "Decimal"],
  [
    "avg",
    "Pages per volume",
    "Formula",
    "Average length, rounded to a whole page.",
  ],
  ["genre", "Category", "Text"],
  ["year", "Year", "Decimal"],
  ["id", "Series ID", "Decimal"],
  ["updated", "Last updated", "Date"],
  ["notes", "Notes", "Text"],
].map(([id, name, type, desc]) => ({
  id,
  name,
  type,
  desc,
  source: !["status", "rating", "avg", "notes"].includes(id),
  ...(id === "status"
    ? { options: choices(statuses), def: "Unread", required: true }
    : {}),
  ...(id === "avg" ? { expr: "Average pages per volume" } : {}),
  values: rows.map((r) => r[id]),
}));
const ids = seed.map((f) => f.id),
  layout = {
    order: ids,
    pins: [],
    hidden: ids.slice(7),
    widths: {},
    sort: "",
    group: "",
    filter: "",
    value: "",
  };
const initial = {
  fields: seed,
  current: "All records",
  views: {
    "All records": layout,
    "Reading list": {
      ...layout,
      hidden: ["id", "avg", "vol", "year", "updated", "genre"],
      filter: "status",
      value: "Reading",
    },
  },
  dark: true,
};
const key = "arcavin-fields-review-1";
const blank = () => ({
  id: crypto.randomUUID(),
  name: "",
  type: "",
  values: rows.map(() => ""),
});
const numeric = (t) =>
  ["Decimal", "Currency", "Rating", "Percentage"].includes(t);
const options = (t) => t.includes("select");
const derived = (t) => ["Lookup", "Count", "Rollup", "Formula"].includes(t);
const origin = (f) =>
  f.source ? "Source" : derived(f.type) ? "Calculated" : "Local";
const clean = (s) => s.trim().toLowerCase();
function valid(v, f) {
  if (v === "") return !f.required;
  if (numeric(f.type))
    return (
      Number.isFinite(+v) &&
      (f.type !== "Rating" || (+v >= 0 && +v <= 5 && Number.isInteger(+v))) &&
      (f.min == null || f.min === "" || +v >= +f.min) &&
      (f.max == null || f.max === "" || +v <= +f.max)
    );
  if (options(f.type))
    return String(v)
      .split(f.type === "Multiple select" ? ", " : "\0")
      .every((x) => f.options?.some((o) => o.name === x));
  if (f.type === "Date")
    return /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v));
  if (f.type === "Checkbox") return ["Yes", "No"].includes(v);
  if (f.type === "UUID")
    return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v);
  return !f.limit || String(v).length <= f.limit;
}
const expressions = {
  "Average pages per volume": (r) => r.avg,
  "Pages remaining": (r) => (r.status === "Finished" ? 0 : r.pages),
  "Series and author": (r) => r.title + " · " + r.author,
};
function computed(f) {
  return rows.map((r) =>
    f.type === "Formula"
      ? (expressions[f.expr]?.(r) ?? "")
      : f.type === "Lookup"
        ? r.author
        : f.type === "Rollup"
          ? r.pages
          : r.vol,
  );
}
function App() {
  const [data, set] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) || initial;
    } catch {
      return initial;
    }
  });
  const [panel, show] = useState(null),
    [collapsed, collapse] = useState(false),
    [query, search] = useState(""),
    [from, source] = useState(""),
    [kind, type] = useState(""),
    [draft, edit] = useState(null),
    [copy, copyValues] = useState(false),
    [toast, say] = useState(""),
    [tip, describe] = useState(null);
  const dragging = useRef(),
    grid = useRef(),
    trigger = useRef();
  const { fields, current, views, dark } = data,
    v = views[current];
  const lookup = (id) => fields.find((f) => f.id === id);
  const order = [...v.pins, ...v.order.filter((id) => !v.pins.includes(id))],
    visible = order.filter((id) => !v.hidden.includes(id));
  const f = lookup(panel?.id);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }, [data]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => say(""), 2400);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const patch = (p) => set({ ...data, ...p }),
    change = (p) => patch({ views: { ...views, [current]: { ...v, ...p } } });
  function open(kind, title, e, id, extra = {}) {
    if (!panel) trigger.current = e?.currentTarget || document.activeElement;
    describe(null);
    search("");
    source("");
    type("");
    say("");
    show({
      kind,
      title,
      id,
      anchor: e?.currentTarget?.getBoundingClientRect(),
      ...extra,
    });
  }
  function close() {
    describe(null);
    show(null);
    requestAnimationFrame(() =>
      trigger.current?.isConnected
        ? trigger.current.focus({ preventScroll: true })
        : grid.current?.focus(),
    );
  }
  function act(p) {
    change(p);
    close();
  }
  function toggle(id) {
    change({
      hidden: v.hidden.includes(id)
        ? v.hidden.filter((x) => x !== id)
        : [...v.hidden, id],
    });
  }
  function pin(id) {
    change({
      pins: v.pins.includes(id)
        ? v.pins.filter((x) => x !== id)
        : [...v.pins, id],
    });
  }
  function move(id, to) {
    if (!to || id === to || v.pins.includes(id) !== v.pins.includes(to)) return;
    const k = v.pins.includes(id) ? "pins" : "order",
      a = [...v[k]];
    a.splice(a.indexOf(to), 0, a.splice(a.indexOf(id), 1)[0]);
    change({ [k]: a });
  }
  function editor(item, at, duplicate = false) {
    const original = item && !duplicate ? item : null;
    const model = duplicate
      ? {
          ...item,
          id: crypto.randomUUID(),
          source: false,
          name: item.name + " copy",
        }
      : item || blank();
    edit(model);
    copyValues(false);
    open(
      "editor",
      duplicate ? "Duplicate field" : original ? "Edit field" : "New field",
      null,
      original?.id,
      { at, duplicate, manager: panel?.kind === "manager" },
    );
  }
  function manager() {
    open("manager", "Manage fields");
  }
  function info(item) {
    return item.desc ? (
      <button
        className="info"
        aria-label={"Edit description for " + item.name}
        onMouseEnter={(e) =>
          describe({
            text: item.desc,
            rect: e.currentTarget.getBoundingClientRect(),
          })
        }
        onFocus={(e) =>
          describe({
            text: item.desc,
            rect: e.currentTarget.getBoundingClientRect(),
          })
        }
        onMouseLeave={() => describe(null)}
        onBlur={() => describe(null)}
        onClick={() => {
          edit({ ...item });
          open("description", "Edit description", null, item.id, {
            manager: panel?.kind === "manager",
          });
        }}
      >
        {icon("info")}
      </button>
    ) : null;
  }
  function done(message) {
    if (panel.manager) manager();
    else close();
    say(message);
  }
  function save(item) {
    const list = fields.slice(),
      newViews = { ...views };
    if (f) {
      list[fields.indexOf(f)] = item;
      for (const [name, view] of Object.entries(views)) {
        if (view.filter !== f.id) continue;
        const idx = f.values.findIndex((x) => String(x) === view.value);
        if (idx !== -1)
          newViews[name] = { ...view, value: String(item.values[idx]) };
      }
    } else {
      list.splice(
        panel.at
          ? fields.indexOf(lookup(panel.at.id)) + panel.at.after
          : list.length,
        0,
        item,
      );
      for (const [name, view] of Object.entries(views)) {
        const a = [...view.order];
        a.splice(
          panel.at ? a.indexOf(panel.at.id) + panel.at.after : a.length,
          0,
          item.id,
        );
        newViews[name] = {
          ...view,
          order: a,
          hidden: name === current ? view.hidden : [...view.hidden, item.id],
        };
      }
      if (!panel.manager)
        setTimeout(
          () =>
            document
              .getElementById(item.id)
              ?.scrollIntoView({ inline: "nearest", block: "nearest" }),
          50,
        );
    }
    patch({ fields: list, views: newViews });
    done(item.name + (f ? " updated" : " created"));
  }
  const refs = (f) => [
    ...Object.entries(views)
      .filter(([, x]) => [x.filter, x.sort, x.group].includes(f.id))
      .map(([name]) => name + " view"),
    ...fields
      .filter((x) => x.expr === "Pages remaining" && f.id === "status")
      .map((x) => x.name + " formula"),
  ];
  function drop() {
    const cleanViews = Object.fromEntries(
      Object.entries(views).map(([name, x]) => [
        name,
        {
          ...x,
          ...Object.fromEntries(
            ["order", "hidden", "pins"].map((k) => [
              k,
              x[k].filter((i) => i !== f.id),
            ]),
          ),
        },
      ]),
    );
    patch({ fields: fields.filter((x) => x !== f), views: cleanViews });
    done(f.name + " deleted");
  }
  const matched = order
    .map(lookup)
    .filter(
      (x) =>
        clean(x.name).includes(clean(query)) &&
        (!from || origin(x) === from) &&
        (!kind || x.type === kind),
    );
  const records = rows
    .map((_, i) => i)
    .filter((i) => !v.filter || String(lookup(v.filter).values[i]) === v.value);
  if (v.sort)
    records.sort(
      (i, j) =>
        String(lookup(v.sort).values[i]).localeCompare(
          String(lookup(v.sort).values[j]),
          undefined,
          { numeric: true },
        ) * (v.desc ? -1 : 1),
    );
  const sections = v.group
    ? Object.entries(
        Object.groupBy(records, (i) => lookup(v.group).values[i] || "Empty"),
      )
    : [["", records]];
  const find = (
    <label className="search">
      {icon("search")}
      <input
        data-first
        placeholder="Find a field"
        aria-label="Find a field"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
    </label>
  );
  const newField = (
    <button className="accent" onClick={() => editor()}>
      {icon("plus")}New field
    </button>
  );
  const nav = (
    <nav>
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
      <button className="find" onClick={() => open("fields", "Fields")}>
        {icon("search")}Find a field<kbd>⌘ K</kbd>
      </button>
      <section className="tree">
        <div className="foldertitle">Datasets</div>
        <details open>
          <summary>Library</summary>
          <button
            className="link"
            aria-current="page"
            onClick={() => {
              patch({ current: "All records" });
              close();
            }}
          >
            {icon("client")}Book series
          </button>
        </details>
      </section>
      <section>
        <button className="link" onClick={() => patch({ dark: !dark })}>
          {icon(dark ? "sun" : "moon")}
          {dark ? "Light" : "Dark"} appearance
        </button>
        <button className="link" onClick={() => open("reset", "Reset preview")}>
          {icon("reset")}Reset preview
        </button>
      </section>
      <div className="account">{icon("owner")}Local owner</div>
    </nav>
  );
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!panel) open("fields", "Fields");
      }
      if (e.key === "Escape") describe(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);
  const width = (x) =>
    v.widths[x.id] ||
    Math.max(
      146,
      x.name.length * 8 + 100,
      x.id === "title" ? 232 : 0,
      x.id === "status" ? 211 : 0,
    );
  const [gridWidth, measure] = useState(innerWidth);
  useEffect(() => {
    const o = new ResizeObserver(([x]) => measure(x.contentRect.width));
    o.observe(grid.current);
    return () => o.disconnect();
  }, []);
  const sticky =
    v.pins
      .filter((id) => visible.includes(id))
      .reduce((n, id) => n + width(lookup(id)), 0) <
    gridWidth - 116;
  const action = (name, label, fn, disabled = false, cls = "") => (
    <button className={"line " + cls} disabled={disabled} onClick={fn}>
      {icon(name)}
      {label}
    </button>
  );
  const pinBtn = (x) => (
    <button
      className="pin"
      aria-label={(v.pins.includes(x.id) ? "Unpin " : "Pin ") + x.name}
      aria-pressed={v.pins.includes(x.id)}
      disabled={!v.pins.includes(x.id) && v.pins.length >= 3}
      title="Pin up to three columns"
      onClick={() => pin(x.id)}
    >
      {icon("pin")}
    </button>
  );
  const filters = (name, id) => {
    edit({
      id: id || v[name] || visible[0],
      value: id ? "" : v.value,
      desc: v.desc,
    });
    open(name, name[0].toUpperCase() + name.slice(1), null);
  };
  return (
    <div
      className={"shell " + (collapsed ? "collapsed" : "")}
      style={{
        ...themeVariables(theme, dark ? "dark" : "light", "standard"),
        colorScheme: dark ? "dark" : "light",
        "--row": "43px",
      }}
    >
      <aside>{nav}</aside>
      <main>
        <header className="bar">
          <button
            className="toggle"
            aria-label="Open sidebar"
            onClick={() =>
              innerWidth <= 800 ? open("sidebar", "Workspace") : collapse(false)
            }
          >
            {icon("menu")}
          </button>
          <span>My workspace /</span> Library{" "}
          <button
            className="theme"
            onClick={(e) => open("settings", "Table settings", e)}
          >
            {icon("table")}Table settings {icon("down")}
          </button>
        </header>
        <article>
          <header>
            <h1>Book series</h1>
            <span className="meta">{fields.length} fields · Sample data</span>
          </header>
          <div className="toolbar">
            <button
              className="accent"
              onClick={(e) => open("views", "Views", e)}
            >
              {icon("table")}
              {current}
              {icon("down")}
            </button>
            <button
              className="accent"
              onClick={(e) => open("fields", "Fields", e)}
            >
              {icon("fields")}Fields · {visible.length}
            </button>
            {["filter", "sort", "group"].map((n) => (
              <button
                key={n}
                className={v[n] ? "accent" : ""}
                onClick={() => filters(n)}
              >
                {icon(n)}
                {n[0].toUpperCase() + n.slice(1)}
                {v[n] ? " · 1" : ""}
              </button>
            ))}
            {newField}
          </div>
          <div className="summary">
            {records.length} of {rows.length} records
            {["filter", "sort", "group"].map(
              (n) =>
                v[n] && (
                  <button key={n} onClick={() => change({ [n]: "" })}>
                    {n} · {lookup(v[n]).name}
                    {icon("close")}
                  </button>
                ),
            )}
          </div>
          <div className="scroll" tabIndex={0} ref={grid}>
            <table>
              <thead>
                <tr>
                  {visible.map((id, i) => {
                    const x = lookup(id);
                    return (
                      <th
                        key={id}
                        id={id}
                        style={{
                          minWidth: width(x),
                          width: width(x),
                          ...(sticky &&
                            v.pins.includes(id) && {
                              position: "sticky",
                              left: visible
                                .slice(0, i)
                                .reduce((n, k) => n + width(lookup(k)), 0),
                              zIndex: 2,
                            }),
                        }}
                      >
                        <div className="head">
                          <button
                            aria-label={x.name + " field menu"}
                            onClick={(e) => open("menu", x.name, e, id)}
                          >
                            {mark(x.type)}
                            <strong>{x.name}</strong>
                            {x.source && icon("lock")}
                            {icon("down")}
                          </button>
                          {info(x)}
                        </div>
                      </th>
                    );
                  })}
                  <th>
                    <button
                      aria-label="Add field at end"
                      onClick={() => editor()}
                    >
                      {icon("plus")}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sections.map(([label, items]) => (
                  <React.Fragment key={label}>
                    {label && (
                      <tr>
                        <td className="groupRow" colSpan={visible.length + 1}>
                          {label} · {items.length}
                        </td>
                      </tr>
                    )}
                    {items.map((i) => (
                      <tr key={i}>
                        {visible.map((id, j) => {
                          const x = lookup(id),
                            value = x.values[i],
                            color = x.options?.find(
                              (o) => o.name === value,
                            )?.color;
                          return (
                            <td
                              key={id}
                              style={{
                                maxWidth: width(x),
                                ...(sticky &&
                                  v.pins.includes(id) && {
                                    position: "sticky",
                                    left: visible
                                      .slice(0, j)
                                      .reduce(
                                        (n, k) => n + width(lookup(k)),
                                        0,
                                      ),
                                    background: "var(--surface)",
                                    zIndex: 1,
                                  }),
                              }}
                            >
                              {color && <i style={{ background: color }} />}
                              {x.type === "Rating" ? (
                                <span
                                  className="rating"
                                  aria-label={value + " stars"}
                                >
                                  {"★".repeat(Number(value) || 0)}
                                  <span>{"☆".repeat(5 - Number(value))}</span>
                                </span>
                              ) : (
                                value
                              )}
                            </td>
                          );
                        })}
                        <td />
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            {!records.length && <p>No matching records</p>}
          </div>
        </article>
      </main>
      {panel && (
        <Panel
          key={panel.kind}
          panel={panel}
          close={panel.manager ? manager : close}
        >
          {panel.kind === "sidebar" && nav}
          {panel.kind === "reset" && (
            <>
              <p>Discard your local field and layout changes?</p>
              <footer>
                <button onClick={close}>Cancel</button>
                <button
                  className="primary"
                  onClick={() => {
                    set(initial);
                    close();
                  }}
                >
                  Reset preview
                </button>
              </footer>
            </>
          )}
          {panel.kind === "views" &&
            Object.keys(views).map((name) => (
              <button
                key={name}
                className="line"
                onClick={() => {
                  patch({ current: name });
                  close();
                }}
              >
                {icon("table")}
                {name}
                {name === current && icon("check")}
              </button>
            ))}
          {panel.kind === "settings" && (
            <>
              {action("fields", "Manage fields", manager)}
              {newField}
            </>
          )}
          {panel.kind === "fields" && (
            <>
              {find}
              <div className="bulk">
                <small>
                  {visible.length} of {fields.length} visible
                </small>
                <button
                  disabled={!v.hidden.length}
                  onClick={() => change({ hidden: [] })}
                >
                  Show all
                </button>
                <button
                  disabled={!matched.length || (!query && visible.length === 1)}
                  onClick={() =>
                    change({
                      hidden: order.filter((id) =>
                        query
                          ? !matched.some((x) => x.id === id)
                          : id !== visible[0],
                      ),
                    })
                  }
                >
                  {query ? "Only matches" : "Keep first"}
                </button>
              </div>
              <div className="listbox">
                {matched.map((x, i) => (
                  <div
                    className="row"
                    key={x.id}
                    draggable
                    onDragStart={() => (dragging.current = x.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => move(dragging.current, x.id)}
                  >
                    <button
                      className="grip"
                      aria-label={"Move " + x.name}
                      title="Drag or use ↑ and ↓ to reorder"
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                          e.preventDefault();
                          move(
                            x.id,
                            matched[i + (e.key === "ArrowUp" ? -1 : 1)]?.id,
                          );
                        }
                      }}
                      onClick={() => open("move", "Move " + x.name, null, x.id)}
                    >
                      ⠿
                    </button>
                    <label>
                      <input
                        type="checkbox"
                        checked={!v.hidden.includes(x.id)}
                        disabled={visible.length === 1 && visible[0] === x.id}
                        onChange={() => toggle(x.id)}
                      />
                      {mark(x.type)}
                      <span>{x.name}</span>
                    </label>
                    {info(x)}
                    {x.source && icon("lock")}
                    {pinBtn(x)}
                  </div>
                ))}
                {!matched.length && <p>No matching fields.</p>}
              </div>
              <div className="fieldfoot">
                {newField}
                <button onClick={manager}>{icon("fields")}Manage fields</button>
              </div>
              <small>
                {sticky
                  ? "Visibility, order and pins apply to your layout in " +
                    current +
                    "."
                  : "Pinning pauses when the grid is too narrow."}
              </small>
            </>
          )}
          {panel.kind === "move" && (
            <>
              <p>Position in {current}</p>
              {order
                .filter((id) => v.pins.includes(id) === v.pins.includes(f.id))
                .map((id, i) => (
                  <button
                    key={id}
                    className="line"
                    onClick={() => {
                      move(f.id, id);
                      open("fields", "Fields");
                    }}
                  >
                    {i + 1} · {lookup(id).name}
                    {id === f.id && icon("check")}
                  </button>
                ))}
            </>
          )}
          {panel.kind === "menu" && (
            <>
              <small>
                {origin(f)} · {f.type}
              </small>
              <hr />
              {action("edit", f.source ? "Rename field" : "Edit field", () =>
                editor(f),
              )}
              {action(
                "info",
                f.desc ? "Edit description" : "Add description",
                () => {
                  edit({ ...f });
                  open("description", "Edit description", null, f.id);
                },
              )}
              {action("layers", "Duplicate field", () =>
                editor(f, { id: f.id, after: 1 }, true),
              )}
              <hr />
              {action("plus", "Insert left", () =>
                editor(null, { id: f.id, after: 0 }),
              )}
              {action("plus", "Insert right", () =>
                editor(null, { id: f.id, after: 1 }),
              )}
              <hr />
              {action("up", "Sort ascending", () =>
                act({ sort: f.id, desc: false }),
              )}
              {action("desc", "Sort descending", () =>
                act({ sort: f.id, desc: true }),
              )}
              {action("filter", "Filter by this field", () =>
                filters("filter", f.id),
              )}
              {action("group", "Group by this field", () =>
                act({ group: f.id }),
              )}
              <hr />
              {action(
                "pin",
                v.pins.includes(f.id) ? "Unpin field" : "Pin field",
                () => {
                  pin(f.id);
                  close();
                },
                v.pins.length >= 3 && !v.pins.includes(f.id),
              )}
              {action(
                "hide",
                "Hide field",
                () => {
                  toggle(f.id);
                  close();
                },
                visible.length === 1,
              )}
              {action(
                "fit",
                v.widths[f.id] ? "Reset column width" : "Fit column width",
                () =>
                  act({
                    widths: {
                      ...v.widths,
                      [f.id]: v.widths[f.id]
                        ? null
                        : Math.min(
                            470,
                            Math.max(
                              f.name.length * 8 + 110,
                              ...f.values.map((a) => String(a).length * 8 + 40),
                            ),
                          ),
                    },
                  }),
              )}
              {!f.source && (
                <>
                  <hr />
                  {action(
                    "trash",
                    "Delete field",
                    () => open("remove", "Delete field", null, f.id),
                    false,
                    "danger",
                  )}
                </>
              )}
            </>
          )}
          {["filter", "sort", "group"].includes(panel.kind) && (
            <>
              <label>
                Field
                <select
                  value={draft.id}
                  onChange={(e) =>
                    edit({ ...draft, id: e.target.value, value: "" })
                  }
                >
                  {order.map((id) => (
                    <option key={id} value={id}>
                      {lookup(id).name}
                    </option>
                  ))}
                </select>
              </label>
              {panel.kind === "filter" && (
                <label>
                  Is
                  <select
                    value={draft.value}
                    onChange={(e) => edit({ ...draft, value: e.target.value })}
                  >
                    {[
                      ...new Set(["", ...lookup(draft.id).values.map(String)]),
                    ].map((x) => (
                      <option key={x} value={x}>
                        {x || "Empty"}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {panel.kind === "sort" && (
                <label>
                  <input
                    type="checkbox"
                    checked={!!draft.desc}
                    onChange={(e) => edit({ ...draft, desc: e.target.checked })}
                  />
                  Descending
                </label>
              )}
              <footer>
                <button onClick={close}>Cancel</button>
                <button
                  className="primary"
                  onClick={() =>
                    act({
                      [panel.kind]: draft.id,
                      ...(panel.kind === "filter" && { value: draft.value }),
                      ...(panel.kind === "sort" && { desc: draft.desc }),
                    })
                  }
                >
                  Apply
                </button>
              </footer>
            </>
          )}
          {panel.kind === "description" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(draft);
              }}
            >
              <label>
                {f.name}
                <textarea
                  data-first
                  rows="4"
                  maxLength="280"
                  value={draft.desc || ""}
                  onChange={(e) => edit({ ...draft, desc: e.target.value })}
                />
              </label>
              <footer>
                <button type="button" onClick={panel.manager ? manager : close}>
                  Cancel
                </button>
                <button className="primary">Save description</button>
              </footer>
            </form>
          )}
          {panel.kind === "remove" && (
            <>
              <strong>{f.name}</strong>
              {refs(f).length ? (
                <p>
                  Remove this field from {refs(f).join(", ")} before deleting
                  it.
                </p>
              ) : (
                <p>
                  This removes the field and{" "}
                  {f.values.filter((x) => x !== "").length} values from Book
                  series across all views.
                </p>
              )}
              <footer>
                <button onClick={close}>Cancel</button>
                <button
                  disabled={!!refs(f).length}
                  className="danger"
                  onClick={drop}
                >
                  Delete field
                </button>
              </footer>
            </>
          )}
          {panel.kind === "manager" && (
            <>
              <div className="filters">
                {find}
                <select
                  aria-label="Origin"
                  value={from}
                  onChange={(e) => source(e.target.value)}
                >
                  <option value="">All origins</option>
                  {["Local", "Source", "Calculated"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <select
                  aria-label="Field type"
                  value={kind}
                  onChange={(e) => type(e.target.value)}
                >
                  <option value="">All types</option>
                  {[...new Set(fields.map((x) => x.type))].sort().map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                {newField}
              </div>
              <div className="manageList">
                <div className="columns">
                  <span>Field name</span>
                  <span>Type</span>
                  <span>Origin</span>
                  <span>Required</span>
                  <span>Default</span>
                </div>
                {matched.map((x) => (
                  <div className="manageRow" key={x.id}>
                    <button className="columns" onClick={() => editor(x)}>
                      <strong>{x.name}</strong>
                      <span>
                        {mark(x.type)}
                        {x.type}
                      </span>
                      <span>
                        {x.source && icon("lock")}
                        {origin(x)}
                      </span>
                      <span>
                        {x.source || derived(x.type)
                          ? "—"
                          : x.required
                            ? "Yes"
                            : "No"}
                      </span>
                      <span>{x.def || "—"}</span>
                      {icon("right")}
                    </button>
                    {info(x)}
                  </div>
                ))}
                {!matched.length && <p>No fields match these filters.</p>}
              </div>
              <small>
                {matched.length} of {fields.length} fields · Changes to field
                definitions apply to all views.
              </small>
            </>
          )}
          {panel.kind === "editor" && (
            <Editor
              {...{ draft, edit, f, save, fields, copy, copyValues, panel }}
              cancel={panel.manager ? manager : close}
            />
          )}
          {tip && <Hint tip={tip} />}
        </Panel>
      )}
      {!panel && tip && <Hint tip={tip} />}
      {toast && <output>{toast}</output>}
    </div>
  );
}
function Hint({ tip }) {
  return (
    <div
      className="hint"
      role="tooltip"
      style={{
        left: Math.min(innerWidth - 290, Math.max(8, tip.rect.left - 40)),
        top: tip.rect.bottom + 5,
      }}
    >
      {tip.text}
    </div>
  );
}
function Editor({
  draft: d,
  edit,
  f,
  fields,
  save,
  copy,
  copyValues,
  panel,
  cancel,
}) {
  const [picker, pick] = useState(!d.type),
    [query, search] = useState(""),
    [desc, toggle] = useState(!!d.desc);
  const set = (p) => edit({ ...d, ...p }),
    t = d.type;
  const existing = !!f || (panel.duplicate && copy),
    values = derived(t)
      ? computed(d)
      : existing
        ? d.values
        : rows.map(() => "");
  const problem = fields.some((x) => x !== f && clean(x.name) === clean(d.name))
    ? "A field already has this name."
    : options(t) &&
        (!d.options.length ||
          d.options.some((x) => !clean(x.name)) ||
          new Set(d.options.map((x) => clean(x.name))).size !==
            d.options.length)
      ? "Give each option a distinct name."
      : d.min !== "" && d.max !== "" && Number(d.min) > Number(d.max)
        ? "Minimum exceeds maximum."
        : d.def && !valid(d.def, d)
          ? "Check the default value."
          : "";
  const incompatible = values.filter((x) => x !== "" && !valid(x, d)).length;
  const typeList = Object.entries(groups)
    .map(([group, types]) => [
      group,
      types.filter(
        (x) =>
          clean(x).includes(clean(query)) &&
          (!f ||
            x === f.type ||
            (!derived(x) &&
              !["Linked record", "Attachment", "Collaborator"].includes(x))),
      ),
    ])
    .filter(([, a]) => a.length);
  const option = (i, p) =>
    set({
      ...(p.name !== undefined
        ? {
            values: d.values.map((value, j) => {
              const original = (f || fields.find((x) => x.id === panel.at?.id))
                ?.values[j];
              if (original === undefined || original === "") return value;
              const oldName = d.options[i].original ?? d.options[i].name;
              if (!oldName || !String(original).split(", ").includes(oldName))
                return value;
              return String(original)
                .split(", ")
                .map((part) =>
                  part === oldName
                    ? p.name
                    : (d.options.find((o) => (o.original ?? o.name) === part)
                        ?.name ?? part),
                )
                .join(", ");
            }),
          }
        : {}),
      options: d.options.map((o, j) =>
        i === j ? { ...o, original: o.original ?? o.name, ...p } : o,
      ),
      ...(p.name !== undefined && d.def === d.options[i].name
        ? { def: p.name }
        : {}),
    });
  function select(type) {
    if (type !== t)
      set({
        type,
        def: "",
        min: "",
        max: "",
        limit: "",
        required: false,
        options: options(type)
          ? choices([
              ...new Set(values.filter((x) => x !== "").map(String)),
              ...(!values.some((x) => x !== "") ? [""] : []),
            ])
          : [],
        expr: type === "Formula" ? Object.keys(expressions)[0] : "",
      });
    pick(false);
    search("");
  }
  return (
    <>
      <section className="formBody">
        <label>
          Field name
          <input
            data-first
            placeholder="Name your field"
            maxLength="120"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        {desc ? (
          <label>
            Description
            <textarea
              rows="2"
              maxLength="280"
              value={d.desc || ""}
              onChange={(e) => set({ desc: e.target.value })}
            />
          </label>
        ) : (
          <button className="subtle" onClick={() => toggle(true)}>
            {icon("plus")}Add description
          </button>
        )}
        <label>
          Field type
          {t && (
            <button
              className="typeChoice"
              aria-label="Field type"
              aria-expanded={picker}
              disabled={d.source || (!!f && derived(f.type))}
              onClick={() => pick(!picker)}
            >
              {t && mark(t)}
              {t}
              {icon("down")}
            </button>
          )}
        </label>
        {picker ? (
          <div className="picker">
            <label className="search">
              {icon("search")}
              <input
                placeholder="Find a field type"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div className="types">
              {typeList.map(([group, types]) => (
                <div key={group}>
                  <small>{group}</small>
                  {types.map((x) => (
                    <button key={x} className="line" onClick={() => select(x)}>
                      {mark(x)}
                      {x}
                      {x === t && icon("check")}
                    </button>
                  ))}
                </div>
              ))}
              {!typeList.length && <p>No matching types.</p>}
            </div>
          </div>
        ) : d.source ? (
          <p>
            The source controls the type and values. The name and description
            are local to Book series.
          </p>
        ) : (
          <>
            {options(t) && (
              <section className="choices">
                <strong>Options</strong>
                {d.options.map((o, i) => (
                  <div key={i}>
                    <button
                      aria-label={"Change color for option " + (i + 1)}
                      onClick={() =>
                        option(i, {
                          color:
                            colors[
                              (colors.indexOf(o.color) + 1) % colors.length
                            ],
                        })
                      }
                    >
                      <i style={{ background: o.color }} />
                    </button>
                    <input
                      aria-label={"Option " + (i + 1)}
                      placeholder="Option name"
                      value={o.name}
                      onChange={(e) => option(i, { name: e.target.value })}
                    />
                    <button
                      aria-label={"Remove option " + (i + 1)}
                      onClick={() =>
                        set({
                          options: d.options.filter((x) => x !== o),
                          def: d.def === o.name ? "" : d.def,
                        })
                      }
                    >
                      {icon("close")}
                    </button>
                  </div>
                ))}
                <button
                  className="accent"
                  onClick={() =>
                    set({
                      options: [
                        ...d.options,
                        { name: "", color: colors[d.options.length % 6] },
                      ],
                    })
                  }
                >
                  {icon("plus")}Add option
                </button>
              </section>
            )}
            {t === "Formula" && (
              <label>
                Sample formula
                <select
                  value={d.expr}
                  onChange={(e) => set({ expr: e.target.value })}
                >
                  {Object.keys(expressions).map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}
            {["Linked record", "Lookup", "Rollup", "Count"].includes(t) && (
              <p>
                Sample relationship · Book volumes
                {t === "Lookup"
                  ? " · Author"
                  : t === "Rollup"
                    ? " · Sum of pages"
                    : ""}
              </p>
            )}
            {derived(t) ? (
              <p>First record preview · {values[0]}</p>
            ) : (
              <>
                {t === "Currency" && (
                  <label>
                    Currency
                    <select
                      value={d.currency || "USD"}
                      onChange={(e) => set({ currency: e.target.value })}
                    >
                      {["USD", "CAD", "EUR", "GBP"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                )}
                {![
                  "Linked record",
                  "Attachment",
                  "Collaborator",
                  "UUID",
                ].includes(t) && (
                  <label>
                    Default value
                    {options(t) || t === "Checkbox" ? (
                      <select
                        value={d.def || ""}
                        onChange={(e) => set({ def: e.target.value })}
                      >
                        <option value="">None</option>
                        {(t === "Checkbox"
                          ? ["Yes", "No"]
                          : d.options.map((x) => x.name)
                        )
                          .filter(Boolean)
                          .map((x, i) => (
                            <option key={i}>{x}</option>
                          ))}
                      </select>
                    ) : (
                      <input
                        type={
                          numeric(t) ? "number" : t === "Date" ? "date" : "text"
                        }
                        placeholder="None"
                        value={d.def ?? ""}
                        onChange={(e) => set({ def: e.target.value })}
                      />
                    )}
                  </label>
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!d.required}
                    onChange={(e) => set({ required: e.target.checked })}
                  />
                  Required for new records
                </label>
                {(numeric(t) || t === "Text") && (
                  <details>
                    <summary>Additional validation</summary>
                    {(numeric(t)
                      ? ["Minimum", "Maximum"]
                      : ["Character limit"]
                    ).map((x) => {
                      const k =
                        x === "Minimum"
                          ? "min"
                          : x === "Maximum"
                            ? "max"
                            : "limit";
                      return (
                        <label key={k}>
                          {x}
                          <input
                            type="number"
                            value={d[k] ?? ""}
                            onChange={(e) => set({ [k]: e.target.value })}
                          />
                        </label>
                      );
                    })}
                  </details>
                )}
              </>
            )}
            {panel.duplicate && !derived(t) && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={copy}
                  onChange={(e) => copyValues(e.target.checked)}
                />
                Copy existing values
              </label>
            )}
            {f && f.type !== t && !incompatible && (
              <p>All existing values can convert to {t}.</p>
            )}
            {(problem || !!incompatible) && (
              <p className="danger" role="alert">
                {problem ||
                  incompatible +
                    " existing values are incompatible with this configuration."}
              </p>
            )}
          </>
        )}
      </section>
      <footer>
        <button onClick={cancel}>Cancel</button>
        <button
          className="primary"
          disabled={
            !d.name.trim() || !t || picker || !!problem || !!incompatible
          }
          onClick={() =>
            save({
              ...d,
              options: d.options?.map(({ name, color }) => ({ name, color })),
              name: d.name.trim(),
              values,
            })
          }
        >
          {f ? "Save field" : "Create field"}
        </button>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
