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
import "./tables.css";
import {
  parseCsv,
  quote,
  downloadCsvText,
} from "../../apps/web/src/tables/csv";
const key = "arcavin-tables-review-1",
  uid = () => crypto.randomUUID(),
  icon = (name) => <Icon name={name} />;
const source = {
  "Book series": {
    cols: ["Series name", "Author", "Category", "Volumes", "Pages", "Year"],
    rows: series,
  },
  "Book volumes": {
    cols: ["Volume", "Series", "Volume number"],
    rows: series.flatMap(([name, , , n]) =>
      Array.from({ length: n }, (_, i) => [
        name + " · " + (i + 1),
        name,
        i + 1,
      ]),
    ),
  },
  "Stock totals": {
    cols: ["Item", "Location", "Quantity"],
    rows: [
      ["Canvas bag", "Front desk", 26],
      ["Field guide", "Office", 14],
      ["Paperbacks", "Annex", 107],
    ],
  },
};
const table = (id, d, name, cols, rows, more = {}) => ({
  id,
  d,
  name,
  cols,
  rows,
  views: ["All records"],
  ...more,
});
const seed = {
  dark: true,
  current: "read",
  folders: [
    { id: "lib", name: "Library", desc: "Books, authors and reading notes." },
    { id: "cat", name: "Catalog" },
    { id: "work", name: "Personal projects", variable: "12" },
  ],
  tables: [
    table(
      "read",
      "lib",
      "Reading list",
      ["Series name", "Author", "Reading status", "Category", "Pages"],
      series.map(([n, a, c, , p], i) => [
        n,
        a,
        ["Reading", "Unread", "Finished", "Unread"][i % 4],
        c,
        p,
      ]),
      {
        desc: "Books I’m reading and recommendations for later.",
        views: ["All records", "Unread", "Finished"],
      },
    ),
    table(
      "authors",
      "lib",
      "Authors",
      ["Name", "Category"],
      series.map(([n, a, c]) => [a, c]),
    ),
    ...Object.entries(source)
      .slice(0, 2)
      .map(([n, s]) => table(n, "cat", n, s.cols, s.rows, { source: n })),
    table(
      "project",
      "work",
      "Project costs",
      ["Project", "Hours", "Cost"],
      [
        ["Garden beds", 8, 96],
        ["Reading nook", 12, 144],
      ],
      { variable: true },
    ),
    table("old", "work", "Past projects", ["Name"], [["Shelving"]], {
      archived: true,
    }),
  ],
};
const infer = (v) =>
  v !== "" && Number.isFinite(Number(v))
    ? "Number"
    : /^\d{4}-\d\d-\d\d$/.test(v)
      ? "Date"
      : "Text";
const fields = (t) =>
  t.types || t.cols.map((_, i) => infer(t.rows[0]?.[i] ?? ""));
const equal = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
function Modal({ title, close, children, submit }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    el.querySelector("input:not([type=checkbox]),textarea,select")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => e.target === ref.current && close()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" aria-label="Close" onClick={close}>
            {icon("close")}
          </button>
        </header>
        {children}
      </form>
    </dialog>
  );
}
function App() {
  const [db, set] = useState(
    () => JSON.parse(localStorage.getItem(key) || "null") || seed,
  );
  const [m, modal] = useState(),
    [pop, menu] = useState(),
    [edit, rename] = useState(),
    [err, error] = useState(""),
    [toast, notify] = useState(""),
    [folded, fold] = useState([]),
    [mobile, drawer] = useState(false),
    [small, collapse] = useState(false),
    [drop, highlight] = useState(),
    [q, search] = useState(""),
    [view, select] = useState("All records"),
    [order, sort] = useState(null),
    [hidden, hide] = useState([]);
  const { tables, folders, current, dark } = db;
  const live = tables.filter((t) => !t.archived),
    groups = folders.filter((f) => !f.archived);
  const folder = (id) => folders.find((f) => f.id === id),
    get = (id) => tables.find((t) => t.id === id) || folder(id),
    t = live.find((t) => t.id === current);
  const children = (f) => live.filter((t) => t.d === f.id);
  function save(p) {
    set((prev) => ({ ...prev, ...p }));
  }
  function update(o, p) {
    const k = o.d ? "tables" : "folders";
    save({ [k]: db[k].map((x) => (x.id === o.id ? { ...x, ...p } : x)) });
  }
  function go(id) {
    save({ current: id });
    menu();
    modal();
    drawer(false);
    rename();
    select("All records");
    hide([]);
    search("");
    sort(null);
    fold((a) => a.filter((x) => x !== get(id)?.d));
  }
  function show(kind, o, opts = {}) {
    menu();
    error("");
    modal({
      kind,
      o,
      name: "",
      d: o?.d || o?.id || groups[0]?.id,
      desc: o?.desc || "",
      access: o?.access || "Editors",
      ...opts,
    });
  }
  function patch(p) {
    modal({ ...m, ...p });
    error("");
  }
  function start(o) {
    menu();
    if (o && !o.d) {
      collapse(false);
      drawer(innerWidth <= 800);
    }
    rename({ o, header: o && o === t && !mobile, value: o?.name || "" });
    error("");
  }
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(db));
    } catch {
      notify("Storage full. These changes will last until reload.");
    }
  }, [db]);
  useEffect(() => {
    if (toast) {
      let timer = setTimeout(() => notify(""), 3400);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    function click(e) {
      if (!e.target.closest(".popup,[data-menu]")) menu();
    }
    function keys(e) {
      if (e.key === "Escape" && !m) {
        if (pop) {
          pop.trigger?.focus();
          menu();
        } else if (edit) rename();
        else drawer(false);
      }
      if (!m && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("Go to");
      }
    }
    document.addEventListener("pointerdown", click);
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("pointerdown", click);
      document.removeEventListener("keydown", keys);
    };
  });
  function nameIssue(name, o, d) {
    if (!name.trim()) return "Enter a name.";
    return (d ? live.filter((x) => x.d === d) : groups).some(
      (x) => x.id !== o?.id && equal(x.name, name),
    )
      ? "That name is already in use."
      : "";
  }
  function inline(o) {
    return (
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          const name = edit.value.trim(),
            issue = nameIssue(name, o, o?.d);
          if (issue) return error(issue);
          if (o) update(o, { name });
          else save({ folders: [...folders, { name, id: uid() }] });
          rename();
          notify(o ? "Name saved" : "Dataset created");
        }}
      >
        <input
          autoFocus
          aria-label={o ? "Rename " + o.name : "Dataset name"}
          placeholder="Dataset name"
          maxLength={120}
          value={edit.value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            rename({ ...edit, value: e.target.value });
            error("");
          }}
        />
        <button aria-label="Save name">✓</button>
        <button
          type="button"
          aria-label="Cancel rename"
          onClick={() => rename()}
        >
          {icon("close")}
        </button>
        {err && <small role="alert">{err}</small>}
      </form>
    );
  }
  useEffect(() => {
    if (pop)
      document
        .querySelector(".popup button:enabled")
        ?.focus({ preventScroll: true });
  }, [pop]);
  function popup(e, o, adding = false) {
    e.preventDefault();
    e.stopPropagation();
    let b = e.currentTarget.getBoundingClientRect(),
      ctx = e.type === "contextmenu";
    let left = ctx ? e.clientX : b.left,
      top = ctx ? e.clientY : b.bottom + 3;
    menu(
      pop?.o === o && pop.adding === adding
        ? undefined
        : {
            o,
            adding,
            trigger: e.currentTarget,
            left: Math.max(6, Math.min(left, innerWidth - 244)),
            top: Math.max(
              5,
              Math.min(top, innerHeight - (adding ? 192 : o.d ? 420 : 280)),
            ),
          },
    );
  }
  function favorite(o) {
    menu();
    update(o, { fav: !o.fav });
  }
  function create(kind, f, orig = t || live[0]) {
    if (kind === "Duplicate existing" || kind === "Duplicate table")
      show("Duplicate table", f, {
        d: f.id,
        from: orig?.id,
        name: orig ? orig.name + " copy" : "",
        records: false,
        views: true,
        config: true,
      });
    else
      show(kind === "Blank table" ? "New table" : kind, f, {
        d: f.id,
        source: "Book series",
        name: kind === "Connect to a source" ? "Book series" : "",
      });
  }
  function move(o, d) {
    show("Move table", o, { d: d || groups.find((f) => f.id !== o.d)?.id });
  }
  function options({ o, adding, left, top }) {
    const item = (text, ic, fn, disabled = false) => (
      <button key={text} disabled={disabled} onClick={fn}>
        {icon(ic)}
        {text}
      </button>
    );
    return (
      <div
        className="popup"
        style={{ left, top }}
        onKeyDown={(e) => {
          if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            let a = Array.from(
              e.currentTarget.querySelectorAll("button:enabled"),
            );
            a[
              (a.indexOf(document.activeElement) +
                (e.key === "ArrowDown" ? 1 : -1) +
                a.length) %
                a.length
            ].focus();
          }
        }}
      >
        {adding ? (
          <>
            {[
              "Blank table",
              "Duplicate existing",
              "Import CSV",
              "Connect to a source",
            ].map((x, i) =>
              item(
                x,
                ["table", "layers", "open", "client"][i],
                () => create(x, o),
                i === 1 && !live.length,
              ),
            )}
          </>
        ) : (
          <>
            {o.d
              ? item(
                  o.fav ? "Remove from favorites" : "Add to favorites",
                  "stage",
                  () => favorite(o),
                )
              : item("New table", "plus", () => menu({ ...pop, adding: true }))}
            {item(o.d ? "Rename table" : "Rename dataset", "edit", () =>
              start(o),
            )}
            {item("Edit description", "text", () =>
              show("Edit description", o),
            )}
            <hr />
            {o.d ? (
              <>
                {item("Duplicate table", "layers", () =>
                  create("Duplicate table", folder(o.d), o),
                )}
                {item(
                  "Move to dataset",
                  "right",
                  () => move(o),
                  groups.length < 2,
                )}
                {item("Export CSV", "open", () => {
                  downloadCsvText(
                    o.name,
                    [o.cols, ...o.rows]
                      .map((row) => row.map((v) => quote(v)).join(","))
                      .join("\r\n"),
                  );
                  menu();
                })}
                {o.source && (
                  <>
                    {item("Sync settings", "reset", () =>
                      show("Sync settings", o, {
                        interval: o.interval || "15 minutes",
                      }),
                    )}
                    {item("View source", "client", () =>
                      show("View source", o),
                    )}
                  </>
                )}
              </>
            ) : (
              item("Manage variables", "number", () =>
                show("Manage variables", o, { name: o.variable || "" }),
              )
            )}
            {item("Manage access", "owner", () => show("Manage access", o))}
            <hr />
            {item(o.d ? "Archive table" : "Archive dataset", "group", () =>
              show(o.d ? "Archive table" : "Archive dataset", o, {
                d: groups.find((f) => f.id !== o.id)?.id,
                choice: "",
              }),
            )}
          </>
        )}
      </div>
    );
  }
  function info(o) {
    return (
      <button
        className="info"
        aria-label={"Edit description for " + o.name}
        title={o.desc || "Add description"}
        onClick={() => show("Edit description", o)}
      >
        ⓘ
      </button>
    );
  }
  function dots(o) {
    return (
      <button
        data-menu=""
        aria-label={o.name + " options"}
        onClick={(e) => popup(e, o)}
      >
        •••
      </button>
    );
  }
  function row(o, star = false) {
    return (
      <div
        key={o.id}
        className={"line child " + (current === o.id ? "active" : "")}
        onContextMenu={(e) => popup(e, o)}
        draggable={!edit}
        onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)}
        onDragEnd={() => highlight()}
      >
        {edit?.o === o && !edit.header && !star ? (
          inline(o)
        ) : (
          <>
            <button className="grow" onClick={() => go(o.id)}>
              {icon(o.source ? "client" : "table")}
              <span>{o.name}</span>
            </button>
            {!star && dots(o)}
          </>
        )}
      </div>
    );
  }
  function group(f) {
    return (
      <div
        key={f.id}
        className={drop === f.id ? "target" : ""}
        onDragOver={(e) => {
          e.preventDefault();
          highlight(f.id);
        }}
        onDrop={(e) => {
          e.preventDefault();
          highlight();
          const o = live.find(
            (x) => x.id === e.dataTransfer.getData("text/plain"),
          );
          if (o && o.d !== f.id) move(o, f.id);
        }}
      >
        <div className="line folder" onContextMenu={(e) => popup(e, f)}>
          {edit?.o === f ? (
            inline(f)
          ) : (
            <>
              <button
                className="grow"
                aria-expanded={!folded.includes(f.id)}
                onClick={() =>
                  fold(
                    folded.includes(f.id)
                      ? folded.filter((x) => x !== f.id)
                      : [...folded, f.id],
                  )
                }
              >
                {icon(folded.includes(f.id) ? "right" : "down")}
                <span>{f.name}</span>
              </button>
              {f.desc && info(f)}
              <button
                data-menu=""
                className="add"
                aria-label={"Add table in " + f.name}
                onClick={(e) => popup(e, f, true)}
              >
                {icon("plus")}
              </button>
              {dots(f)}
            </>
          )}
        </div>
        {!folded.includes(f.id) &&
          (children(f).length ? (
            children(f).map((x) => row(x))
          ) : (
            <button
              className="empty"
              data-menu=""
              onClick={(e) => popup(e, f, true)}
            >
              ＋ New table
            </button>
          ))}
      </div>
    );
  }

  const { kind: k, o, name, d, from, choice } = m || {},
    orig = get(from),
    isNew = [
      "New table",
      "Duplicate table",
      "Import CSV",
      "Connect to a source",
    ].includes(k);
  function close() {
    modal();
    error("");
  }
  function submit() {
    let title = name.trim();
    if (isNew) {
      const issue = nameIssue(title, null, d);
      if (issue) return error(issue);
      let next = table(uid(), d, title, ["Name"], []);
      if (k === "Duplicate table") {
        next = {
          ...next,
          cols: orig.cols,
          rows: m.records ? orig.rows : [],
          views: m.views ? orig.views : next.views,
          types: m.config ? fields(orig) : orig.cols.map(() => "Text"),
          variable: !!(m.config && orig.variable),
        };
        if (next.variable && orig.d !== d)
          return error(
            "Cost uses this dataset’s Hourly rate. Clear field configurations to copy static values.",
          );
      }
      if (k === "Import CSV") {
        if (!m.csv)
          return error("Choose a CSV file or paste rows with headers.");
        if (
          m.csv.rows.some((r) =>
            r.some(
              (v, i) => v && m.types[i] !== "Text" && infer(v) !== m.types[i],
            ),
          )
        )
          return error(
            "Some values don’t match their field types. Choose Text to retain them.",
          );
        next = {
          ...next,
          cols: m.csv.headers,
          rows: m.csv.rows,
          types: m.types,
        };
      }
      if (k === "Connect to a source")
        next = { ...next, ...source[m.source], source: m.source };
      save({ tables: [...tables, next] });
      go(next.id);
      notify("Table created");
      return;
    }
    if (k === "Move table") {
      if (o.variable)
        return error("Cost uses Hourly rate. Resolve the formula first.");
      if (nameIssue(o.name, null, d))
        return error("A table with this name already exists there.");
      update(o, { d });
      go(o.id);
      notify("Moved to " + folder(d).name);
      return;
    }
    if (k === "Archive table") {
      update(o, { archived: true });
      if (current === o.id) go("home");
      notify("Table archived");
    }
    if (k === "Archive dataset") {
      const rows = children(o);
      if (rows.length && !choice)
        return error("Choose what to do with the tables.");
      if (
        choice === "move" &&
        rows.some((x) => x.variable || nameIssue(x.name, null, d))
      )
        return error(
          "Resolve formula dependencies or duplicate names before moving these tables.",
        );
      save({
        folders: folders.map((x) => (x === o ? { ...o, archived: true } : x)),
        tables: tables.map((x) =>
          !rows.includes(x)
            ? x
            : choice === "move"
              ? { ...x, d }
              : { ...x, archived: true, bundle: o.id },
        ),
      });
      if (t?.d === o.id && choice !== "move") go("home");
      notify("Dataset archived");
    }
    if (k === "Edit description") update(o, { desc: m.desc.trim() });
    if (k === "Manage access") update(o, { access: m.access });
    if (k === "Manage variables") {
      if (
        children(o).some((x) => x.variable) &&
        (!title || !Number.isFinite(+title))
      )
        return error("Cost requires a numeric hourly rate.");
      update(o, { variable: title });
      save({
        tables: tables.map((x) =>
          x.d === o.id && x.variable
            ? {
                ...x,
                rows: x.rows.map((r) => [r[0], r[1], r[1] * Number(title)]),
              }
            : x,
        ),
      });
    }
    if (k === "Sync settings") update(o, { interval: m.interval });
    if (k === "Add field") {
      if (!title || t.cols.some((x) => equal(x, title)))
        return error("Enter a unique field name.");
      update(t, {
        cols: [...t.cols, title],
        types: [...fields(t), m.type],
        rows: t.rows.map((r) => [...r, ""]),
      });
    }
    if (k === "Reset preview") {
      set(seed);
      fold([]);
      go("read");
    }
    if (k === "Delete permanently") {
      if (!o.d && tables.some((x) => x.d === o.id)) return;
      if (title !== o.name) return error("Enter the exact name to confirm.");
      save({
        tables: tables.filter((x) => x !== o && x.d !== o.id),
        folders: folders.filter((x) => x !== o),
      });
    }
    close();
  }
  function restore(x) {
    if (x.d && folder(x.d).archived)
      return notify("Restore its dataset first.");
    if (nameIssue(x.name, x, x.d))
      return notify("Rename the active item with this name first.");
    if (x.d) update(x, { archived: false });
    else
      save({
        folders: folders.map((y) => (y === x ? { ...y, archived: false } : y)),
        tables: tables.map((y) =>
          y.bundle === x.id ? { ...y, archived: false, bundle: null } : y,
        ),
      });
    notify(x.name + " restored");
  }
  function csv(text, file) {
    const base = { text, name: file || name };
    try {
      const csv = parseCsv(text);
      const types = csv.headers.map((_, i) => {
        const s = new Set(
          csv.rows
            .map((r) => r[i])
            .filter(Boolean)
            .map(infer),
        );
        return s.size === 1 ? [...s][0] : "Text";
      });
      patch({ ...base, csv, types });
    } catch (e) {
      patch({ ...base, csv: null });
      error(e.message);
    }
  }
  const selector = (label, items, value, fn) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => fn(e.target.value)}
      >
        {items.map((x) => (
          <option key={x.id || x} value={x.id || x}>
            {x.name || x}
          </option>
        ))}
      </select>
    </label>
  );
  const destination = () =>
    selector(
      "Dataset",
      groups.filter((f) => isNew || f.id !== (o.d || o.id)),
      d,
      (d) => patch({ d }),
    );
  const text = (label, type = "text") => (
    <label>
      {label}
      <input
        maxLength={120}
        type={type}
        value={name}
        onChange={(e) => patch({ name: e.target.value })}
      />
    </label>
  );
  const list = (items) =>
    items.map((x) => (
      <button
        type="button"
        className="link"
        key={x.id}
        onClick={() => go(x.id)}
      >
        {icon(x.source ? "client" : "table")}
        {x.name}
        <small className="meta">{folder(x.d).name}</small>
      </button>
    ));
  const archive = [...folders, ...tables].filter(
    (x) => x.archived && !x.bundle,
  );
  const submitLabel = isNew
    ? "Create table"
    : k === "Move table"
      ? "Move table"
      : k?.startsWith("Archive")
        ? "Archive"
        : k === "Reset preview"
          ? "Reset"
          : k === "Delete permanently"
            ? "Delete permanently"
            : k === "Add field"
              ? "Add field"
              : "Save";
  function dialog() {
    return (
      <Modal key={k} title={k} close={close} submit={submit}>
        {k === "Go to" && (
          <>
            {text("Find a table or dataset")}
            {list(
              live.filter((x) =>
                (x.name + " " + folder(x.d).name)
                  .toLowerCase()
                  .includes(name.toLowerCase()),
              ),
            )}
          </>
        )}
        {isNew && (
          <>
            {k === "Duplicate table" && (
              <>
                {selector("Original table", live, from, (id) =>
                  patch({ from: id, name: get(id).name + " copy" }),
                )}
                {orig.source && (
                  <small>Creates an independent local table.</small>
                )}
                {[
                  ["records", "Include records"],
                  ["views", "Include views"],
                  ["config", "Include field configurations"],
                ].map(([id, label]) => (
                  <label className="check" key={id}>
                    <input
                      type="checkbox"
                      checked={m[id]}
                      onChange={(e) => patch({ [id]: e.target.checked })}
                    />
                    {label}
                  </label>
                ))}
              </>
            )}
            {k === "Connect to a source" && (
              <>
                {selector(
                  "Sample source",
                  ["Library catalog", "Inventory"],
                  m.source === "Stock totals" ? "Inventory" : "Library catalog",
                  (v) => {
                    let source =
                      v === "Inventory" ? "Stock totals" : "Book series";
                    patch({ source, name: source });
                  },
                )}
                {selector(
                  "Source table",
                  m.source === "Stock totals"
                    ? ["Stock totals"]
                    : ["Book series", "Book volumes"],
                  m.source,
                  (source) => patch({ source, name: source }),
                )}
                <small>
                  Read-only sample · {source[m.source].rows.length} records · No
                  external connection
                </small>
              </>
            )}
            {k === "Import CSV" && (
              <>
                <label>
                  CSV file
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={async (e) => {
                      let f = e.target.files[0];
                      if (f) {
                        if (f.size > 262144)
                          return error("Choose a file under 256 KiB.");
                        csv(await f.text(), f.name.replace(/\.csv$/i, ""));
                      }
                    }}
                  />
                </label>
                <label>
                  Or paste CSV
                  <textarea
                    value={m.text || ""}
                    placeholder={"Name,Quantity\nPencil,24"}
                    onChange={(e) => csv(e.target.value)}
                  />
                </label>
                {m.csv && (
                  <>
                    <strong>
                      {m.csv.rows.length}{" "}
                      {m.csv.rows.length === 1 ? "record" : "records"} · First
                      row preview
                    </strong>
                    {m.csv.headers.map((h, i) => (
                      <div className="maprow" key={h}>
                        {selector(
                          h,
                          ["Text", "Number", "Date"],
                          m.types[i],
                          (v) =>
                            patch({
                              types: m.types.map((x, j) => (i === j ? v : x)),
                            }),
                        )}
                        <span>{m.csv.rows[0][i]}</span>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
            {text("Table name")}
            {destination()}
          </>
        )}
        {k === "Add field" && (
          <>
            {text("Field name")}
            {selector("Type", ["Text", "Number", "Date"], m.type, (type) =>
              patch({ type }),
            )}
          </>
        )}
        {k === "Edit description" && (
          <label>
            {o.name}
            <textarea
              placeholder="Add a description"
              rows={4}
              value={m.desc}
              onChange={(e) => patch({ desc: e.target.value })}
            />
          </label>
        )}
        {k === "Move table" && (
          <>
            <p>
              Move <strong>{o.name}</strong> from {folder(o.d).name}. Existing
              access stays in place.
            </p>
            {destination()}
            {o.variable && (
              <p role="alert">
                Cost uses the dataset variable Hourly rate. Update the formula
                before moving this table.
              </p>
            )}
          </>
        )}
        {k === "Manage access" && (
          <>
            <p>{o.name} · Preview only</p>
            {selector(
              "Workspace members",
              ["Editors", "Viewers", "No access"],
              m.access,
              (access) => patch({ access }),
            )}
            <small>You remain the owner.</small>
          </>
        )}
        {k === "Manage variables" && (
          <>
            <strong>{o.name}</strong>
            {text("Hourly rate", "number")}
            {children(o).some((x) => x.variable) && (
              <small>Used to calculate Cost in Project costs.</small>
            )}
          </>
        )}
        {k === "View source" && (
          <p>
            {o.source === "Stock totals" ? "Inventory" : "Library catalog"} /{" "}
            {o.source} · {o.rows.length} sample records
          </p>
        )}
        {k === "Sync settings" && (
          <>
            {selector(
              "Sample refresh schedule",
              ["15 minutes", "Hourly", "Daily", "Paused"],
              m.interval,
              (interval) => patch({ interval }),
            )}
            <small>No sync jobs run in this preview.</small>
          </>
        )}
        {k === "Archive table" && (
          <p>Archive {o.name}? Restore it from Settings → Archive.</p>
        )}
        {k === "Archive dataset" && (
          <>
            <p>
              Archive {o.name}? {children(o).length} active tables.
            </p>
            {!!children(o).length && (
              <>
                <label className="check">
                  <input
                    type="radio"
                    name="choice"
                    checked={choice === "all"}
                    onChange={() => patch({ choice: "all" })}
                  />
                  Archive the tables with this dataset
                </label>
                {groups.length > 1 && (
                  <label className="check">
                    <input
                      type="radio"
                      name="choice"
                      checked={choice === "move"}
                      onChange={() => patch({ choice: "move" })}
                    />
                    Move tables to another dataset
                  </label>
                )}
                {choice === "move" && destination()}
              </>
            )}
          </>
        )}
        {k === "Delete permanently" && (
          <>
            {!o.d && tables.some((x) => x.d === o.id) ? (
              <p>Restore this dataset and move or delete its tables first.</p>
            ) : (
              text("Type " + o.name + " to confirm permanent deletion")
            )}
          </>
        )}
        {k === "Reset preview" && (
          <p>Discard all local changes and restore the sample workspace?</p>
        )}
        {k === "Fields" &&
          t.cols.map((c, i) => (
            <label className="check" key={c}>
              <input
                type="checkbox"
                checked={!hidden.includes(i)}
                disabled={
                  !hidden.includes(i) && hidden.length === t.cols.length - 1
                }
                onChange={() =>
                  hide(
                    hidden.includes(i)
                      ? hidden.filter((n) => n !== i)
                      : [...hidden, i],
                  )
                }
              />
              {c}
            </label>
          ))}
        {!["Go to", "Fields", "View source"].includes(k) && (
          <footer>
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={
                (k === "Move table" && o.variable) ||
                (k === "Delete permanently" &&
                  ((!o.d && tables.some((x) => x.d === o.id)) ||
                    name !== o.name))
              }
            >
              {submitLabel}
            </button>
          </footer>
        )}
        {err && <small role="alert">{err}</small>}
      </Modal>
    );
  }

  const fav = live.filter((x) => x.fav);
  const rows =
    t?.rows
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          (view === "All records" || r[2] === view) &&
          r.join(" ").toLowerCase().includes(q.toLowerCase()),
      ) || [];
  if (order)
    rows.sort(
      (a, b) =>
        order.dir *
        String(a.r[order.i]).localeCompare(String(b.r[order.i]), undefined, {
          numeric: true,
        }),
    );
  function cell(i, j, v) {
    const rows = t.rows.map((r, n) => {
      if (n !== i) return r;
      const result = r.map((val, col) => (col === j ? v : val));
      if (t.variable)
        result[2] = Number(result[1]) * Number(folder(t.d).variable);
      return result;
    });
    update(t, { rows });
  }
  function addRow() {
    update(t, { rows: [...t.rows, t.cols.map(() => "")] });
    select("All records");
    search("");
    sort(null);
    requestAnimationFrame(() =>
      document.querySelector("tbody tr:last-child input")?.focus(),
    );
  }
  function sidebar() {
    return (
      <nav>
        <header>
          <button className="brand" onClick={() => go("home")}>
            <img src={arcavinMark} width="26" height="26" alt="" />Arcavin
          </button>
          <button
            aria-label="Collapse sidebar"
            onClick={() => {
              drawer(false);
              collapse(true);
            }}
          >
            {icon("left")}
          </button>
        </header>
        <button className="find" onClick={() => show("Go to")}>
          {icon("search")}Go to…<kbd>⌘ K</kbd>
        </button>
        <button className="link" onClick={() => go("home")}>
          {icon("grid")}Overview
        </button>
        <section className="tree">
          <header className="heading">
            Datasets
            <button
              aria-label="Add dataset"
              title="New dataset"
              onClick={() => start()}
            >
              {icon("plus")}
            </button>
          </header>
          {edit && !edit.o && inline()}
          {!!fav.length && (
            <div>
              <small>Favorites</small>
              {fav.map((x) => row(x, true))}
            </div>
          )}
          {groups.map(group)}
        </section>
        <section>
          <button className="link" onClick={() => go("archive")}>
            {icon("group")}Settings <small className="meta">Archive</small>
          </button>
          <button className="link" onClick={() => save({ dark: !dark })}>
            {icon(dark ? "sun" : "moon")}
            {dark ? "Light" : "Dark"} appearance
          </button>
          <button className="link" onClick={() => show("Reset preview")}>
            {icon("reset")}Reset preview
          </button>
        </section>
      </nav>
    );
  }
  return (
    <div
      className={
        "shell " + (small ? "collapsed " : "") + (mobile ? "mobile" : "")
      }
      style={{
        ...themeVariables(theme, dark ? "dark" : "light", "standard"),
        colorScheme: dark ? "dark" : "light",
        "--row": "42px",
      }}
    >
      {mobile && (
        <button
          className="scrim"
          aria-label="Close sidebar"
          onClick={() => drawer(false)}
        />
      )}
      <aside>{sidebar()}</aside>
      <main>
        <header className="bar">
          <button
            className="toggle"
            aria-label="Open sidebar"
            onClick={() => {
              collapse(false);
              drawer(innerWidth <= 800);
            }}
          >
            {icon("menu")}
          </button>
          <button onClick={() => go("home")}>My workspace</button> /{" "}
          {t ? (
            <button onClick={(e) => popup(e, folder(t.d))} data-menu="">
              {folder(t.d).name}
              {icon("down")}
            </button>
          ) : current === "archive" ? (
            "Settings"
          ) : (
            "Overview"
          )}
          <small className="meta">Local preview</small>
        </header>
        <article>
          {t ? (
            <>
              <header className="title">
                {edit?.o === t && edit.header ? (
                  inline(t)
                ) : (
                  <h1>
                    <button
                      title="Rename table"
                      onClick={() => {
                        menu();
                        rename({ o: t, header: true, value: t.name });
                        error("");
                      }}
                    >
                      {t.name}
                    </button>
                  </h1>
                )}
                {info(t)}
                <button
                  className="star"
                  aria-label="Favorite table"
                  aria-pressed={!!t.fav}
                  onClick={() => favorite(t)}
                >
                  {t.fav ? "★" : "☆"}
                </button>
                {t.source && (
                  <button
                    className="sync"
                    onClick={() =>
                      show("Sync settings", t, {
                        interval: t.interval || "15 minutes",
                      })
                    }
                  >
                    {icon("client")}Source mirror · {t.interval || "15 minutes"}
                  </button>
                )}
                <button
                  className="more"
                  data-menu=""
                  aria-label="Table options"
                  onClick={(e) => popup(e, t)}
                >
                  •••
                </button>
              </header>
              <div className="toolbar">
                <label className="switch">
                  {icon("table")}
                  {view}
                  {icon("down")}
                  <select
                    aria-label="View"
                    value={view}
                    onChange={(e) => select(e.target.value)}
                  >
                    {t.views.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <button onClick={() => show("Fields")}>
                  {icon("fields")}Fields · {t.cols.length - hidden.length}
                </button>
                <button onClick={() => sort(order ? null : { i: 0, dir: 1 })}>
                  {icon("sort")}
                  {order ? "Clear sort" : "Sort"}
                </button>
                <label className="search">
                  {icon("search")}
                  <input
                    aria-label="Find records"
                    type="search"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                    placeholder="Find records"
                  />
                </label>
              </div>
              <div className="scroll">
                <table key={t.id}>
                  <thead>
                    <tr>
                      <th>#</th>
                      {t.cols.map(
                        (c, j) =>
                          !hidden.includes(j) && (
                            <th key={j}>
                              <button
                                onClick={() =>
                                  sort({
                                    i: j,
                                    dir: order?.i === j ? -order.dir : 1,
                                  })
                                }
                              >
                                <small>
                                  {t.variable && j === 2
                                    ? "ƒ"
                                    : { Text: "Aa", Number: "#", Date: "◷" }[
                                        fields(t)[j]
                                      ]}
                                </small>
                                {c}
                                {order?.i === j &&
                                  (order.dir > 0 ? " ↑" : " ↓")}
                              </button>
                            </th>
                          ),
                      )}
                      {!t.source && (
                        <th>
                          <button
                            aria-label="Add field"
                            onClick={() =>
                              show("Add field", t, { type: "Text" })
                            }
                          >
                            {icon("plus")}
                          </button>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ r, i }) => (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        {t.cols.map(
                          (c, j) =>
                            !hidden.includes(j) && (
                              <td key={j}>
                                {t.source || (t.variable && j === 2) ? (
                                  <span>{r[j]}</span>
                                ) : (
                                  <input
                                    aria-label={c + " " + (i + 1)}
                                    value={r[j] ?? ""}
                                    type={fields(t)[j].toLowerCase()}
                                    onChange={(e) => cell(i, j, e.target.value)}
                                  />
                                )}
                              </td>
                            ),
                        )}
                        {!t.source && <td />}
                      </tr>
                    ))}
                  </tbody>
                  {!t.source && (
                    <tfoot>
                      <tr>
                        <td colSpan={t.cols.length + 2}>
                          <button onClick={addRow}>
                            {icon("plus")}Add record…
                          </button>
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <p className="count">
                {rows.length} {rows.length === 1 ? "record" : "records"} ·{" "}
                {t.cols.length} {t.cols.length === 1 ? "field" : "fields"}
              </p>
            </>
          ) : current === "archive" ? (
            <>
              <h1>Archive</h1>
              {!archive.length && <p>No archived items.</p>}
              {archive.map((x) => (
                <div className="arch" key={x.id}>
                  <div>
                    <strong>{x.name}</strong>
                    <br />
                    <small>
                      {x.d
                        ? "Table · " + folder(x.d).name
                        : "Dataset · " +
                          tables.filter((y) => y.bundle === x.id).length +
                          " tables"}
                    </small>
                  </div>
                  <button onClick={() => restore(x)}>Restore</button>
                  <button onClick={() => show("Delete permanently", x)}>
                    Delete permanently
                  </button>
                </div>
              ))}
            </>
          ) : (
            <>
              <header className="title">
                <h1>Overview</h1>
                <button
                  className="more"
                  onClick={() => {
                    collapse(false);
                    drawer(innerWidth <= 800);
                    start();
                  }}
                >
                  {icon("plus")}New dataset
                </button>
              </header>
              {groups.map((f) => (
                <section key={f.id}>
                  <header>
                    <h2>{f.name}</h2>
                    {info(f)}
                    <button
                      data-menu=""
                      className="more"
                      onClick={(e) => popup(e, f, true)}
                    >
                      {icon("plus")}New table
                    </button>
                  </header>
                  {list(children(f))}
                </section>
              ))}
            </>
          )}
        </article>
      </main>
      {pop && options(pop)}
      {m && dialog()}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
