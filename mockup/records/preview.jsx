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
import "./records.css";
import {
  parseCsv,
  quote,
  downloadCsvText,
} from "../../apps/web/src/tables/csv";
const paths = {
  expand: "M4 10V4h6M14 20h6v-6M4 4l6 6m4 4 6 6",
  wide: "M3 3h18v18H3zM14 3v18",
  dots: "M4 12h.1M12 12h.1M20 12h.1",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  comments: "M3 4h18v13H9l-6 4zM7 9h10M7 13h5",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  history: "M3 5v6h6M4 10a9 9 0 1 1 1 7M12 7v5l3 2",
};
const icon = (n) =>
  paths[n] ? (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={n === "dots" ? 4 : 1.7}
    >
      <path d={paths[n]} />
    </svg>
  ) : (
    <Icon name={n} />
  );
const states = ["Unread", "Reading", "Finished"],
  names = {
    title: "Series name",
    author: "Author",
    status: "Reading status",
    rating: "Rating",
    pages: "Pages",
    genre: "Category",
    notes: "Notes",
  },
  keys = Object.keys(names),
  marks = ["Aa", "Aa", "◉", "☆", "#", "Aa", "¶"];
const sample = series.map(([title, author, genre, vol, pages], i) => ({
  title,
  author,
  genre,
  pages: String(pages),
  id: "r" + i,
  rating: String([4, 0, 5, 3, 4, 0, 0, 4, 5, 0, 0, 3][i] || ""),
  status: states[[1, 0, 2, 1, 2, 0, 0, 1, 2, 0, 0, 2][i]],
  notes: "",
  history: ["Added to the library"],
  comments: [],
}));
const initial = { local: sample.slice(0, 8), mirror: sample, dark: true };
const storage = "arcavin-records-preview-1";
const empty = (status) => ({
  title: "",
  author: "",
  genre: "",
  pages: "",
  rating: "",
  status: status || "Unread",
  notes: "",
});
const uid = () => crypto.randomUUID();
const now = () =>
  new Date().toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function check(r) {
  if (!r.title.trim()) return "Enter a series name.";
  if (r.pages && !/^\d+$/.test(r.pages)) return "Pages must be a whole number.";
  if (!states.includes(r.status)) return "Choose Unread, Reading or Finished.";
  if (r.rating && !/^[1-5]$/.test(r.rating))
    return "Choose a rating from 1 to 5.";
}
function Field({ k, value, update, disabled, area = false, ...props }) {
  const shared = {
    value,
    onChange: (e) => update(e.target.value),
    disabled,
    "aria-label": names[k],
    ...props,
  };
  if (k === "status" || k === "rating")
    return (
      <select {...shared}>
        {(k === "rating" ? ["", "1", "2", "3", "4", "5"] : states).map((x) => (
          <option value={x} key={x}>
            {k === "rating" ? (x ? "★".repeat(+x) : "Unrated") : x}
          </option>
        ))}
      </select>
    );
  return area && k === "notes" ? (
    <textarea {...shared} rows={3} />
  ) : (
    <input
      {...shared}
      autoComplete="off"
      inputMode={k === "pages" ? "numeric" : "text"}
    />
  );
}
function Modal({ m, close, children }) {
  const ref = useRef();
  React.useLayoutEffect(() => {
    const d = ref.current;
    d.showModal();
    function place() {
      if (!m.rect) return;
      const { left, top, bottom } = m.rect;
      d.style.left =
        Math.max(6, Math.min(innerWidth - d.offsetWidth - 8, left)) + "px";
      d.style.top =
        Math.max(
          6,
          bottom + d.offsetHeight + 6 > innerHeight
            ? top - d.offsetHeight - 5
            : bottom + 4,
        ) + "px";
    }
    place();
    window.addEventListener("resize", place);
    d.querySelector("[data-first]:not(:disabled)")?.focus();
    return () => {
      window.removeEventListener("resize", place);
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={
        m.rect ? "pop" : m.kind === "record" ? (m.wide ? "wide" : "side") : ""
      }
      aria-label={m.name}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>{children}</div>
    </dialog>
  );
}
function App() {
  const [data, set] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(storage)) || initial;
    } catch {
      return initial;
    }
  });
  const [table, switchTo] = useState("local"),
    [group, groupBy] = useState(false),
    [filter, filterBy] = useState(""),
    [query, search] = useState(""),
    [order, sort] = useState(""),
    [hidden, hide] = useState(["notes"]),
    [collapsed, collapse] = useState([]),
    [narrow, fold] = useState(false);
  const [m, modal] = useState(null),
    [edit, editing] = useState(null),
    [error, fail] = useState(""),
    [chosen, select] = useState([]),
    [toast, notify] = useState(""),
    [wide, expand] = useState(false),
    [note, comment] = useState(""),
    [bulk, fill] = useState(""),
    [target, status] = useState("Reading");
  const grid = useRef(),
    draft = useRef(),
    searchBox = useRef(),
    anchor = useRef();
  const mirror = table === "mirror",
    all = data[table],
    cols = keys.filter((k) => !hidden.includes(k)),
    editable = (k) => !mirror || ["status", "rating", "notes"].includes(k);
  const matching = all.filter(
    (r) =>
      (!filter || r.status === filter) &&
      keys.some((k) => r[k].toLowerCase().includes(query.trim().toLowerCase())),
  );
  if (order)
    matching.sort((a, b) =>
      a[order].localeCompare(b[order], undefined, { numeric: true }),
    );
  const blocks = group
    ? (filter ? [filter] : states).map((s) => [
        s,
        matching.filter((r) => r.status === s),
      ])
    : [["", matching]];
  const rows = blocks.flatMap((b) => b[1]),
    selected = rows.filter((r) => chosen.includes(r.id));
  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify(data));
    } catch {
      notify("Storage unavailable. Changes are temporary.");
    }
  }, [data]);
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => notify(""), 2700);
      return () => clearTimeout(id);
    }
  }, [toast]);
  function close() {
    if (m?.kind === "record" && location.hash)
      history.replaceState(null, "", location.href.split("#")[0]);
    modal(null);
    fail("");
    comment("");
    if (anchor.current?.isConnected)
      anchor.current.focus({ preventScroll: true });
  }
  function dismiss() {
    if (
      m.kind === "record" &&
      (dirty(m) || m.commented || note.trim()) &&
      !confirm("Discard unsaved changes?")
    )
      return;
    close();
  }
  function show(kind, name, e, extra = {}) {
    if (!m) anchor.current = e?.currentTarget || document.activeElement;
    fail("");
    modal({
      kind,
      name,
      rect: e?.currentTarget?.getBoundingClientRect(),
      ...extra,
    });
  }
  function store(list, msg) {
    set((prev) => ({ ...prev, [table]: list }));
    notify(msg);
    fail("");
  }
  function go(t) {
    grid.current?.scrollTo(0, 0);
    switchTo(t);
    filterBy("");
    groupBy(false);
    search("");
    sort("");
    select([]);
    collapse([]);
    hide(["notes"]);
    close();
  }
  function open(r, extra = {}) {
    comment("");
    const value = r || empty(filter);
    show("record", r?.title || "New record", null, {
      wide,
      original: value,
      value,
      ...extra,
    });
  }
  useEffect(() => {
    function visit() {
      const [t, id] = location.hash.slice(1).split("/");
      if (!["local", "mirror"].includes(t)) return;
      const r = data[t].find((x) => x.id === id);
      if (r) {
        go(t);
        open(r);
      }
    }
    visit();
    const change = () => location.reload();
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  const dirty = (d) => keys.some((k) => d.original[k] !== d.value[k]);
  function save(d) {
    const r = d.value;
    if (check(r)) {
      fail(check(r));
      return false;
    }
    const changed = keys
      .filter((k) => d.original[k] !== r[k])
      .map((k) => names[k]);
    if (r.id && !changed.length && !d.commented) return true;
    const entry = r.id
      ? [changed.join(", "), d.commented ? "Comment added" : ""]
          .filter(Boolean)
          .join(" · ")
      : "Record created";
    const next = {
      ...r,
      title: r.title.trim(),
      id: r.id || uid(),
      history: [now() + " · " + entry, ...(r.history || [])],
      comments: r.comments || [],
    };
    store(
      r.id ? all.map((x) => (x.id === r.id ? next : x)) : [...all, next],
      filter && next.status !== filter
        ? "Saved outside this filter"
        : r.id
          ? "Record saved"
          : "Record added",
    );
    return true;
  }
  function finish() {
    if (!edit) return true;
    if (dirty(edit) && !save(edit)) return false;
    fail("");
    editing(null);
    return true;
  }
  function start(r, k, s = "", again = false) {
    if (!again && r && r.id === edit?.original.id && editable(k)) {
      editing({ ...edit, key: k });
      return;
    }
    if (!again && !finish()) return;
    if (!r && mirror) return;
    const value = r || empty(s || filter);
    if (!r) {
      search("");
      if (group) collapse((c) => c.filter((x) => x !== value.status));
    }
    const key = k || cols.find(editable);
    if (!key || (!r && matchMedia("(max-width:700px)").matches)) {
      open(r, { original: value, value });
      return;
    }
    editing({ key, original: value, value, s: group ? s || value.status : "" });
    fail("");
  }
  React.useLayoutEffect(() => {
    if (edit) {
      const el = draft.current?.querySelector('[data-key="' + edit.key + '"]');
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [edit?.key, edit?.original]);
  useEffect(() => {
    function outside(e) {
      if (
        edit &&
        !e.target.closest("[data-cancel]") &&
        !draft.current?.contains(e.target) &&
        !finish()
      ) {
        e.stopPropagation();
        e.preventDefault();
        draft.current?.querySelector("input")?.focus();
      }
    }
    function key(e) {
      if (m) return;
      if (e.key === "Escape") {
        editing(null);
        fail("");
        select([]);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchBox.current?.focus();
      }
      if (e.altKey && e.key === "Enter" && !mirror && !edit) {
        e.preventDefault();
        start();
      }
    }
    document.addEventListener("click", outside, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", key);
    };
  });
  function keyDown(e) {
    if (e.key === "Escape") {
      e.stopPropagation();
      editing(null);
      fail("");
      return;
    }
    const add = !edit.original.id,
      forward = !e.shiftKey;
    const fields = cols.filter(editable),
      key = e.target.dataset.key;
    if (!key) return;
    if (e.key === "Tab") {
      const next = fields[fields.indexOf(key) + (forward ? 1 : -1)];
      if (next) {
        e.preventDefault();
        editing({ ...edit, key: next });
        return;
      }
      if (!finish()) e.preventDefault();
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (add && !dirty(edit)) {
      fail("Enter a series name.");
      return;
    }
    if (!finish()) return;
    if (add) start(null, null, edit.s, true);
    else {
      const next = rows[rows.indexOf(edit.original) + (forward ? 1 : -1)];
      if (next) start(next, key, "", true);
    }
  }
  function actions(r, e, right = false) {
    show("actions", r.title, e, {
      r,
      ...(right && {
        rect: { left: e.clientX, top: e.clientY, bottom: e.clientY },
      }),
    });
  }
  function changeRows(list, op) {
    if (op === "delete") {
      show(
        "delete",
        "Delete " +
          list.length +
          " record" +
          (list.length === 1 ? "" : "s") +
          "?",
        null,
        { list },
      );
      return;
    }
    if (op === "duplicate") {
      const copies = list.map((r) => ({
        ...r,
        id: uid(),
        title: r.title + " copy",
        comments: [],
        history: [now() + " · Duplicated"],
      }));
      store([...all, ...copies], "Duplicated " + list.length);
      select(copies.map((r) => r.id));
    }
    if (op === "export") {
      downloadCsvText(
        "Reading list",
        [
          keys.map((k) => names[k]).join(","),
          ...list.map((r) => keys.map((k) => quote(r[k])).join(",")),
        ].join("\r\n"),
      );
      notify("CSV exported");
    }
    if (op === "update") {
      store(
        all.map((r) =>
          list.includes(r)
            ? {
                ...r,
                status: target,
                history: [now() + " · Reading status changed", ...r.history],
              }
            : r,
        ),
        "Updated " + list.length,
      );
      select([]);
    }
    close();
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied");
      close();
    } catch {
      show("copy", "Copy text", null, { text });
    }
  }
  function menu(r) {
    return (
      <>
        {m.kind === "actions" && (
          <button onClick={() => open(r)}>{icon("expand")}Open record</button>
        )}
        {!mirror && (
          <button onClick={() => changeRows([r], "duplicate")}>
            {icon("layers")}Duplicate record
          </button>
        )}
        <button onClick={() => copy(keys.map((k) => r[k]).join("\t"))}>
          {icon("fields")}Copy record
        </button>
        <button
          onClick={() =>
            copy(location.href.split("#")[0] + "#" + table + "/" + r.id)
          }
        >
          {icon("client")}Copy record link
        </button>
        <button onClick={() => open(r, { tab: "History" })}>
          {icon("history")}Record history
        </button>
        {!mirror && (
          <button className="danger" onClick={() => changeRows([r], "delete")}>
            {icon("trash")}Delete record
          </button>
        )}
      </>
    );
  }
  function importAll() {
    try {
      let imported;
      if (m.kind === "csv") {
        const { headers, rows } = parseCsv(bulk);
        const mapped = headers.map((h) =>
          keys.find((k) => names[k].toLowerCase() === h.trim().toLowerCase()),
        );
        if (!mapped.includes("title") || mapped.includes(undefined))
          throw Error(
            "Use the column names shown above, including Series name.",
          );
        imported = rows.map((row) => ({
          ...empty(filter),
          ...Object.fromEntries(
            mapped.map((k, i) => [k, row[i] || empty(filter)[k]]),
          ),
        }));
      } else
        imported = bulk
          .split("\n")
          .filter((x) => x.trim())
          .map((x) => {
            const [title, author = ""] = x.split("\t");
            return { ...empty(filter), title, author };
          });
      if (!imported.length) throw Error("Add at least one record.");
      imported.forEach((r, i) => {
        if (check(r)) throw Error("Row " + (i + 1) + " · " + check(r));
      });
      store(
        [
          ...all,
          ...imported.map((r) => ({
            ...r,
            id: uid(),
            history: [now() + " · Imported"],
            comments: [],
          })),
        ],
        "Added " + imported.length + " records",
      );
      search("");
      close();
    } catch (e) {
      fail(e.message);
    }
  }
  function cell(r, k) {
    return k === "status" ? (
      <span className="state">
        <i
          style={{
            background: ["#92a5b3", "#d7a251", "#56b899"][
              states.indexOf(r.status)
            ],
          }}
        />
        {r.status}
      </span>
    ) : k === "rating" ? (
      <span className="stars" aria-label={r.rating || "Unrated"}>
        {"★".repeat(+r.rating)}
        <span>{"☆".repeat(5 - r.rating)}</span>
      </span>
    ) : (
      r[k]
    );
  }
  const rowInput = (k) => (
    <Field
      k={k}
      value={edit.value[k]}
      update={(v) => {
        editing({ ...edit, key: k, value: { ...edit.value, [k]: v } });
        fail("");
      }}
      data-key={k}
      onFocus={() => {
        if (edit.key !== k) editing({ ...edit, key: k });
      }}
    />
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
            fold(true);
            close();
          }}
        >
          {icon("left")}
        </button>
      </header>
      <button
        className="find"
        onClick={() => {
          close();
          requestAnimationFrame(() => searchBox.current.focus());
        }}
      >
        {icon("search")}Find records<kbd>⌘ K</kbd>
      </button>
      <section className="tree">
        <div className="foldertitle">Datasets</div>
        <details open>
          <summary>Library</summary>
          {["local", "mirror"].map((t) => (
            <button
              className="link"
              key={t}
              aria-current={table === t ? "page" : undefined}
              onClick={() => go(t)}
            >
              {icon(t === "local" ? "table" : "client")}
              {t === "local" ? "Reading list" : "Book series"}
            </button>
          ))}
        </details>
      </section>
      <section>
        <button
          className="link"
          onClick={() => set((prev) => ({ ...prev, dark: !prev.dark }))}
        >
          {icon(data.dark ? "sun" : "moon")}
          {data.dark ? "Light" : "Dark"} appearance
        </button>
        <button
          className="link"
          onClick={() => show("reset", "Reset preview?")}
        >
          {icon("reset")}Reset preview
        </button>
      </section>
      <div className="account">{icon("owner")}Local owner</div>
    </nav>
  );
  const tool = (label, n, fn, on = false) => (
    <button className={on ? "active" : ""} onClick={fn}>
      {icon(n)}
      {label}
    </button>
  );
  const plus = (s, k) => start(null, k, s);
  const expandDraft = () => {
    open(null, { value: edit.value, original: edit.original });
    editing(null);
  };
  const mobile = () => matchMedia("(max-width:700px)").matches;
  const modalRecord = m?.kind === "record" && m.value;
  const pos = rows.findIndex((x) => x.id === modalRecord?.id);
  function next(delta) {
    if (note.trim()) {
      fail("Add the comment to the draft or clear it before changing records.");
      return;
    }
    if ((dirty(m) || m.commented) && !save(m)) return;
    open(rows[pos + delta], { tab: m.tab });
  }
  function toggle(id) {
    select(
      chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id],
    );
  }
  return (
    <div
      className={"shell " + (narrow ? "collapsed" : "")}
      style={{
        ...themeVariables(theme, data.dark ? "dark" : "light", "standard"),
        colorScheme: data.dark ? "dark" : "light",
        "--row": "44px",
      }}
    >
      <aside>{nav}</aside>
      <main>
        <header className="bar">
          <button
            className="toggle"
            aria-label="Open sidebar"
            onClick={() =>
              mobile() || innerWidth <= 800
                ? show("nav", "Workspace")
                : fold(false)
            }
          >
            {icon("menu")}
          </button>
          <span>My workspace /</span> Library{" "}
          <small className="meta">Local preview</small>
        </header>
        <article>
          <header>
            <h1>{mirror ? "Book series" : "Reading list"}</h1>
            <small>
              {mirror
                ? "Source mirror · local ratings, status and notes"
                : "Sample data"}
            </small>
          </header>
          <div className="controls">
            <button
              className="active switch"
              onClick={(e) => show("view", "Views", e)}
            >
              {icon("table")}
              {group ? "By status" : filter || "All records"}
              {icon("down")}
            </button>
            {tool(
              "Fields · " + cols.length,
              "fields",
              (e) => show("fields", "Visible fields", e),
              hidden.length !== 1,
            )}
            {tool(
              "Filter" + (filter ? " · 1" : ""),
              "filter",
              (e) => show("filter", "Reading status", e),
              !!filter,
            )}
            {tool("Sort", "sort", (e) => show("sort", "Sort by", e), !!order)}
            {tool(
              "Group",
              "group",
              () => {
                groupBy(!group);
                collapse([]);
              },
              group,
            )}
            <label>
              {icon("search")}
              <input
                type="search"
                placeholder="Find records"
                aria-label="Find records"
                value={query}
                ref={searchBox}
                onChange={(e) => {
                  search(e.target.value);
                  select([]);
                }}
              />
            </label>
          </div>
          <div className="surface">
            <div className="scroll" ref={grid}>
              <table>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all records"
                        checked={
                          !!rows.length && selected.length === rows.length
                        }
                        onChange={(e) =>
                          select(e.target.checked ? rows.map((x) => x.id) : [])
                        }
                      />
                    </th>
                    {cols.map((k) => (
                      <th key={k} className={k}>
                        <span>{marks[keys.indexOf(k)]}</span>
                        {names[k]} {mirror && !editable(k) && icon("lock")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blocks.map(([s, items]) => {
                    const adding = edit && !edit.original.id && edit.s === s;
                    return (
                      <React.Fragment key={s}>
                        {s && (
                          <tr className="grouping">
                            <td colSpan={cols.length + 1}>
                              <button
                                aria-expanded={!collapsed.includes(s)}
                                onClick={() =>
                                  collapse(
                                    collapsed.includes(s)
                                      ? collapsed.filter((x) => x !== s)
                                      : [...collapsed, s],
                                  )
                                }
                              >
                                {icon(collapsed.includes(s) ? "right" : "down")}
                                {cell({ status: s }, "status")}
                                <small>{items.length} records</small>
                              </button>
                            </td>
                          </tr>
                        )}
                        {!collapsed.includes(s) && (
                          <>
                            {items.map((r) => {
                              const writing = edit?.original.id === r.id;
                              return (
                                <tr
                                  key={r.id}
                                  ref={writing ? draft : null}
                                  className={
                                    chosen.includes(r.id) ? "selected" : ""
                                  }
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    if (finish()) actions(r, e, true);
                                  }}
                                  onKeyDown={writing ? keyDown : undefined}
                                >
                                  <td className="rail">
                                    <span>{rows.indexOf(r) + 1}</span>
                                    <div>
                                      <input
                                        type="checkbox"
                                        aria-label={"Select " + r.title}
                                        checked={chosen.includes(r.id)}
                                        onChange={() => toggle(r.id)}
                                      />
                                      <button
                                        title="Expand"
                                        aria-label={"Expand " + r.title}
                                        onClick={() => open(r)}
                                      >
                                        {icon("expand")}
                                      </button>
                                      <button
                                        title="Record actions"
                                        aria-label={"Actions for " + r.title}
                                        onClick={(e) => actions(r, e)}
                                      >
                                        {icon("dots")}
                                      </button>
                                    </div>
                                  </td>
                                  {cols.map((k) => (
                                    <td key={k} className={k}>
                                      {writing && edit.key === k ? (
                                        rowInput(k)
                                      ) : (
                                        <button
                                          title={r[k]}
                                          aria-label={
                                            names[k] + " · " + (r[k] || "Empty")
                                          }
                                          onClick={() =>
                                            editable(k) ? start(r, k) : open(r)
                                          }
                                        >
                                          {cell(r, k)}
                                        </button>
                                      )}
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                            {!mirror && (
                              <tr
                                className="blank"
                                ref={adding ? draft : null}
                                onKeyDown={adding ? keyDown : undefined}
                              >
                                <td>
                                  {adding ? (
                                    <button
                                      aria-label="Expand draft"
                                      title="Expand draft"
                                      onClick={expandDraft}
                                    >
                                      {icon("expand")}
                                    </button>
                                  ) : (
                                    <button
                                      aria-label={
                                        "Add row" + (s ? " to " + s : "")
                                      }
                                      title="Add row · Alt + Enter"
                                      onClick={() => plus(s)}
                                    >
                                      {icon("plus")}
                                    </button>
                                  )}
                                </td>
                                {cols.map((k, i) => (
                                  <td key={k}>
                                    {adding ? (
                                      rowInput(k)
                                    ) : (
                                      <button
                                        onClick={() => plus(s, k)}
                                        aria-label={
                                          "New " +
                                          names[k] +
                                          (s ? " in " + s : "")
                                        }
                                      >
                                        {!i && "Add record…"}
                                      </button>
                                    )}
                                  </td>
                                ))}
                              </tr>
                            )}
                          </>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {mirror && !rows.length && <p>No matching records</p>}
            </div>
            <div className="bottom">
              {selected.length ? (
                <div className="bulk">
                  <button onClick={() => select([])}>
                    {selected.length} selected {icon("close")}
                  </button>
                  <button
                    onClick={() =>
                      show("update", "Edit " + selected.length + " records")
                    }
                  >
                    Edit
                  </button>
                  {!mirror && (
                    <button onClick={() => changeRows(selected, "duplicate")}>
                      Duplicate
                    </button>
                  )}
                  <button onClick={() => changeRows(selected, "export")}>
                    Export CSV
                  </button>
                  {!mirror && (
                    <button
                      className="danger"
                      onClick={() => changeRows(selected, "delete")}
                    >
                      Delete
                    </button>
                  )}
                </div>
              ) : (
                !mirror && (
                  <div className="split">
                    <button
                      title="Add row · Alt + Enter"
                      aria-label="Quick add"
                      onClick={() => plus("")}
                    >
                      {icon("plus")}
                    </button>
                    <button onClick={(e) => show("add", "Add record", e)}>
                      Add record {icon("down")}
                    </button>
                  </div>
                )
              )}
              {edit && (
                <button
                  data-cancel
                  onClick={() => {
                    editing(null);
                    fail("");
                  }}
                >
                  Cancel
                </button>
              )}
              <small>{rows.length} records</small>
            </div>
          </div>
          {error && !m && <p role="alert">{error}</p>}
        </article>
      </main>
      {m && (
        <Modal key={m.kind + (m.value?.id || "")} m={m} close={dismiss}>
          {modalRecord ? (
            <>
              <header className="recordTop">
                {m.value.id && (
                  <>
                    <button
                      aria-label="Previous record"
                      disabled={pos <= 0}
                      onClick={() => next(-1)}
                    >
                      {icon("left")}
                    </button>
                    <button
                      aria-label="Next record"
                      disabled={pos >= rows.length - 1}
                      onClick={() => next(1)}
                    >
                      {icon("right")}
                    </button>
                    <small>
                      {pos + 1} of {rows.length}
                    </small>
                  </>
                )}
                <div className="push" />
                {m.value.id && (
                  <>
                    <button
                      aria-label="Record actions"
                      disabled={dirty(m) || m.commented}
                      onClick={() => modal({ ...m, more: !m.more })}
                    >
                      {icon("dots")}
                    </button>
                    <button
                      title="Copy record link"
                      aria-label="Copy record link"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            location.href.split("#")[0] +
                              "#" +
                              table +
                              "/" +
                              m.value.id,
                          );
                          modal({ ...m, copied: true });
                        } catch {
                          fail("Clipboard unavailable.");
                        }
                      }}
                    >
                      {m.copied ? icon("stage") : icon("client")}
                    </button>
                    <button
                      aria-label="Comments"
                      aria-pressed={m.tab === "Comments"}
                      onClick={() =>
                        modal({
                          ...m,
                          tab: m.tab === "Comments" ? "" : "Comments",
                          more: false,
                        })
                      }
                    >
                      {icon("comments")}
                    </button>
                  </>
                )}
                <button
                  className="wideToggle"
                  aria-label={wide ? "Dock to side" : "Expand form"}
                  title={wide ? "Dock to side" : "Expand form"}
                  onClick={() => {
                    expand(!wide);
                    modal({ ...m, wide: !wide });
                  }}
                >
                  {icon(wide ? "wide" : "expand")}
                </button>
                <button aria-label="Close form" onClick={dismiss}>
                  {icon("close")}
                </button>
              </header>
              {m.more && <div className="more">{menu(m.original)}</div>}
              <div className="recordBody">
                <div className="form">
                  <h2>{m.name}</h2>
                  {keys.map((k, i) => (
                    <label key={k}>
                      <span>
                        <b>{marks[i]}</b>
                        {names[k]}
                        {k === "title" ? " *" : ""}
                        {mirror && !editable(k) && icon("lock")}
                        {k === "status" && (
                          <span
                            title="Progress across all volumes"
                            tabIndex={0}
                          >
                            ⓘ
                          </span>
                        )}
                      </span>
                      <Field
                        area
                        k={k}
                        data-first={editable(k) ? true : undefined}
                        disabled={!editable(k)}
                        value={m.value[k]}
                        update={(v) => {
                          modal({ ...m, value: { ...m.value, [k]: v } });
                          fail("");
                        }}
                      />
                    </label>
                  ))}
                  {m.value.id && (
                    <div className="links">
                      <button onClick={() => modal({ ...m, tab: "History" })}>
                        {icon("history")}Record history
                      </button>
                      <button onClick={() => modal({ ...m, tab: "Related" })}>
                        {icon("client")}Related records
                      </button>
                    </div>
                  )}
                </div>
                {m.tab && (
                  <div className="activity">
                    <header>
                      <h3>{m.tab}</h3>
                      <button
                        className="push"
                        aria-label="Close activity"
                        onClick={() => modal({ ...m, tab: "" })}
                      >
                        {icon("close")}
                      </button>
                    </header>
                    {m.tab === "Comments" ? (
                      <>
                        {!m.value.comments.length && <p>No comments yet.</p>}
                        {m.value.comments.map((c, i) => (
                          <p key={i}>
                            <small>Local owner · {c.at}</small>
                            <br />
                            {c.text}
                          </p>
                        ))}
                        <textarea
                          placeholder="Add a comment"
                          value={note}
                          onChange={(e) => comment(e.target.value)}
                        />
                        <button
                          className="active"
                          disabled={!note.trim()}
                          onClick={() => {
                            modal({
                              ...m,
                              commented: true,
                              value: {
                                ...m.value,
                                comments: [
                                  ...m.value.comments,
                                  { text: note.trim(), at: now() },
                                ],
                              },
                            });
                            comment("");
                          }}
                        >
                          Add to draft
                        </button>
                      </>
                    ) : m.tab === "History" ? (
                      m.value.history.map((h, i) => <p key={i}>{h}</p>)
                    ) : (
                      <>
                        {data[mirror ? "local" : "mirror"]
                          .filter((r) => r.title === m.original.title)
                          .map((r) => (
                            <p key={r.id}>
                              {mirror ? "Reading list" : "Book series"} ·{" "}
                              {r.title}
                            </p>
                          ))}
                        {!data[mirror ? "local" : "mirror"].some(
                          (r) => r.title === m.original.title,
                        ) && <p>No matching series.</p>}
                      </>
                    )}
                  </div>
                )}
              </div>
              {error && <p role="alert">{error}</p>}
              <footer>
                {!m.value.id && (
                  <button
                    onClick={() => {
                      if (save(m)) {
                        search("");
                        open(null);
                      }
                    }}
                  >
                    Save and add another
                  </button>
                )}
                <button className="push" onClick={dismiss}>
                  Cancel
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    if (note.trim()) {
                      fail(
                        "Add the comment to the draft or clear it before saving.",
                      );
                      return;
                    }
                    if (save(m)) {
                      if (!m.value.id) search("");
                      close();
                    }
                  }}
                >
                  {m.value.id ? "Save" : "Create record"}
                </button>
              </footer>
            </>
          ) : (
            <>
              {m.kind === "nav" ? (
                nav
              ) : (
                <header>
                  <h2>{m.name}</h2>
                  <button className="push" onClick={close} aria-label="Close">
                    {icon("close")}
                  </button>
                </header>
              )}
              {m.kind === "add" && (
                <>
                  <button
                    onClick={() => {
                      close();
                      start();
                    }}
                  >
                    {icon("plus")}Add row<kbd>Alt ↵</kbd>
                  </button>
                  <button onClick={() => open(null)}>
                    {icon("expand")}Open record form
                  </button>
                  <button
                    onClick={() => {
                      fill("");
                      show("many", "Add multiple records");
                    }}
                  >
                    {icon("layers")}Add multiple records
                  </button>
                  <button
                    onClick={() => {
                      fill("");
                      show("csv", "Import CSV");
                    }}
                  >
                    {icon("table")}Import CSV
                  </button>
                </>
              )}
              {m.kind === "actions" && menu(m.r)}
              {m.kind === "fields" &&
                keys.map((k) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      disabled={
                        k === "title" ||
                        (mirror &&
                          editable(k) &&
                          cols.filter(editable).length === 1 &&
                          cols.includes(k))
                      }
                      checked={cols.includes(k)}
                      onChange={() =>
                        hide(
                          cols.includes(k)
                            ? [...hidden, k]
                            : hidden.filter((x) => x !== k),
                        )
                      }
                    />
                    {names[k]}
                  </label>
                ))}
              {m.kind === "view" &&
                ["All records", "By status", "Unread"].map((x) => (
                  <button
                    key={x}
                    onClick={() => {
                      groupBy(x === "By status");
                      filterBy(x === "Unread" ? "Unread" : "");
                      select([]);
                      collapse([]);
                      close();
                    }}
                  >
                    {icon(x === "By status" ? "group" : "table")}
                    {x}
                  </button>
                ))}
              {m.kind === "filter" &&
                ["", ...states].map((x) => (
                  <button
                    key={x}
                    aria-pressed={filter === x}
                    onClick={() => {
                      filterBy(x);
                      collapse([]);
                      select([]);
                      close();
                    }}
                  >
                    {x || "All statuses"}
                  </button>
                ))}
              {m.kind === "sort" &&
                ["", ...cols].map((k) => (
                  <button
                    key={k}
                    aria-pressed={order === k}
                    onClick={() => {
                      sort(k);
                      close();
                    }}
                  >
                    {names[k] || "Original order"}
                  </button>
                ))}
              {m.kind === "update" && (
                <>
                  <label>
                    Reading status
                    <Field k="status" value={target} update={status} />
                  </label>
                  <footer>
                    <button onClick={close}>Cancel</button>
                    <button
                      className="primary"
                      onClick={() => changeRows(selected, "update")}
                    >
                      Apply changes
                    </button>
                  </footer>
                </>
              )}
              {m.kind === "copy" && (
                <textarea
                  readOnly
                  onFocus={(e) => e.target.select()}
                  value={m.text}
                />
              )}
              {["csv", "many"].includes(m.kind) && (
                <>
                  <p>
                    {m.kind === "many"
                      ? "One series per line. Paste a second column for authors."
                      : "Include a header row. Available columns are " +
                        Object.values(names).join(", ") +
                        "."}
                  </p>
                  {m.kind === "csv" && (
                    <input
                      type="file"
                      accept=".csv"
                      onChange={async (e) => {
                        const file = e.target.files[0];
                        if (file) fill(await file.text());
                      }}
                    />
                  )}
                  <textarea
                    data-first
                    aria-label="Records"
                    rows={8}
                    value={bulk}
                    onChange={(e) => fill(e.target.value)}
                  />
                  {error && <p role="alert">{error}</p>}
                  <footer>
                    <button onClick={close}>Cancel</button>
                    <button className="primary" onClick={importAll}>
                      Add records
                    </button>
                  </footer>
                </>
              )}
              {m.kind === "reset" && (
                <>
                  <p>Restore both sample tables and discard your changes?</p>
                  <footer>
                    <button onClick={close}>Cancel</button>
                    <button
                      className="primary"
                      onClick={() => {
                        set(initial);
                        go("local");
                        expand(false);
                      }}
                    >
                      Reset preview
                    </button>
                  </footer>
                </>
              )}
              {m.kind === "delete" && (
                <>
                  <p>
                    {m.list
                      .slice(0, 3)
                      .map((x) => x.title)
                      .join(", ")}
                    {m.list.length > 3
                      ? " and " + (m.list.length - 3) + " more"
                      : ""}
                  </p>
                  <footer>
                    <button onClick={close}>Cancel</button>
                    <button
                      className="danger"
                      onClick={() => {
                        store(
                          all.filter((x) => !m.list.includes(x)),
                          "Deleted " + m.list.length,
                        );
                        select([]);
                        close();
                      }}
                    >
                      Delete permanently
                    </button>
                  </footer>
                </>
              )}
            </>
          )}
        </Modal>
      )}
      {toast && <output>{toast}</output>}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
