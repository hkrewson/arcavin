import arcavinMark from "../../apps/web/public/favicon.svg?inline";
import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { resolveTheme, themeVariables } from "@arcavin/themes";
import { Icon } from "@arcavin/themes/react";
import "./style.css";
const I = (name) => <Icon name={name} />,
  uid = () => crypto.randomUUID(),
  theme = resolveTheme("arcavin-classic");
const titles = [
  "A field guide to rivers",
  "Along the coast",
  "Atlas of small cities",
  "Before the frost",
  "Common ground",
  "Drawn from life",
  "Gardens in winter",
  "Mapping the sky",
];
const names = {
    s: "Book series",
    v: "Book volumes",
    r: "Reading list",
    n: "Notes",
  },
  ids = Object.keys(names);
const cols = {
  s: ["Series name", "Author", "Series ID"],
  v: ["Volume", "Pages", "Series ID"],
  r: ["Title", "Status", "Rating"],
  n: ["Note", "Category", "Entry ID"],
};
const group = (k) => ("sv".includes(k) ? "Catalog" : "Library"),
  mirror = (k) => group(k) === "Catalog";
const owners = ["Managed by Arcavin", "Database reference", "Managed by source"];
const rows = {
  s: titles.map((x, i) => [
    x,
    [
      "Mira Holt",
      "Jon Bell",
      "Nora Lane",
      "Ellis Reid",
      "Ari Cole",
      "Leah Ames",
      "Amal Kaur",
      "Ruth Chen",
    ][i],
    101 + i,
  ]),
  v: titles.flatMap((x, i) =>
    [1, 2, 3].map((j) => [x + " · Vol. " + j, 120 + i * 8 + j * 3, 101 + i]),
  ),
  r: titles
    .slice(0, 7)
    .map((x, i) => [
      x,
      ["Reading", "Finished", "Unread"][i % 3],
      [4, 5, null][i % 3],
    ]),
  n: [
    "Check the river map",
    "Find the second edition",
    "Recommend to June",
    "Order the illustrated copy",
    "Compare the city plans",
    "Revisit the last chapter",
    "Look up the author",
  ].map((x, i) => [x, i % 2 ? "Follow-up" : "Reading", null]),
};
const rels = [
  {
    id: "catalog",
    p: "s",
    c: "v",
    name: "Series volumes",
    owner: 2,
    desc: "Volumes are matched to their series by the source.",
    links: rows.v.map((_, i) => Math.floor(i / 3)),
  },
  {
    id: "shelf",
    p: "s",
    c: "r",
    name: "Reading selections",
    owner: 0,
    desc: "Connect a reading list entry to its catalog series.",
    links: [0, 1, 2, 3, 4, 5, null],
  },
  {
    id: "notes",
    p: "r",
    c: "n",
    name: "Reading notes",
    owner: 1,
    desc: "Each note belongs to one reading list entry.",
    links: [0, 0, 1, 2, 2, 3, 4],
  },
];
const fields = [
  ["s", "catalog", "Volumes"],
  ["s", "catalog", "Total pages", "Rollup", 1],
  ["v", "catalog", "Series"],
  ["r", "shelf", "Book series"],
  ["r", "notes", "Notes", "Count"],
  ["n", "notes", "Entry"],
].map(([t, id, name, type = "Linked record", col = 0]) => ({
  t,
  id,
  name,
  type,
  col,
}));
const opposite = (r, t) => (r.p === t ? r.c : r.p);
const touches = (r, t) => r.p === t || r.c === t;
const path = (r) => names[r.p] + "  1  →  ∞  " + names[r.c];
const initial = new URLSearchParams(location.search),
  variant = initial.get("variant") || "List";
const layout = { s: [35, 30], v: [470, 30], r: [35, 322], n: [470, 322] };
function Dialog({ side, title, back, close, children }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={side ? "side" : ""}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
      onClick={(e) => {
        if (e.target === ref.current) back();
      }}
    >
      <div className="paper">
        <header>
          {back !== close && (
            <button aria-label="Back" onClick={back}>
              {I("left")}
            </button>
          )}
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            {I("close")}
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
function Diagram({ rs, open, table, positions, move, selected }) {
  const box = useRef(),
    drag = useRef(),
    [zoom, Z] = useState(1),
    [only, O] = useState(false),
    [offset, P] = useState([0, 0]);
  const keys = ids.filter((k) => rs.some((r) => touches(r, k)));
  const fit = () => {
    const b = box.current;
    const xs = keys.map((k) => positions[k][0]),
      ys = keys.map((k) => positions[k][1]);
    if (!xs.length) return;
    const w = Math.max(...xs) - Math.min(...xs) + 230,
      h =
        Math.max(
          ...keys.map((k) => positions[k][1] + 49 + 32 * lines(k).length),
        ) - Math.min(...ys),
      z = Math.min(1.25, (b.clientWidth - 42) / w, (b.clientHeight - 34) / h);
    Z(z);
    P([
      (b.clientWidth - w * z) / 2 - Math.min(...xs) * z,
      (b.clientHeight - h * z) / 2 - Math.min(...ys) * z,
    ]);
  };
  useLayoutEffect(() => {
    const obs = new ResizeObserver(fit);
    obs.observe(box.current);
    return () => obs.disconnect();
  }, [keys.join(), positions === layout, only, rs.length]);
  function begin(e, k) {
    if (e.target.closest("button,.edge")) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      k,
      x: e.clientX,
      y: e.clientY,
      start: k ? positions[k] : offset,
    };
  }
  function change(z) {
    const b = box.current;
    P(
      offset.map(
        (a, i) =>
          a + ((i ? b.clientHeight : b.clientWidth) / 2 - a) * (1 - z / zoom),
      ),
    );
    Z(z);
  }
  const label = (k, r) =>
    r.owner === 2
      ? "Series ID"
      : k === r.p
        ? "Record ID"
        : r.owner === 1
          ? "Entry ID"
          : names[r.p];
  const lines = (k) => [
    ...new Set([
      ...(only ? [] : cols[k].filter((x) => !x.endsWith(" ID"))),
      ...rs.filter((r) => touches(r, k)).map((r) => label(k, r)),
    ]),
  ];
  return (
    <>
      <div className="controls">
        <label className="check">
          <input type="checkbox" checked={only} onChange={() => O(!only)} />
          Connected fields only
        </label>
        <button
          onClick={() => {
            move(layout);
            requestAnimationFrame(fit);
          }}
        >
          Auto layout
        </button>
        <button onClick={fit}>Fit</button>
        <button
          aria-label="Zoom out"
          onClick={() => change(Math.max(0.2, zoom / 1.2))}
        >
          −
        </button>
        {Math.round(zoom * 100)}%
        <button
          aria-label="Zoom in"
          onClick={() => change(Math.min(2, zoom * 1.2))}
        >
          +
        </button>
      </div>
      <div
        className="canvas"
        ref={box}
        onPointerDown={(e) => begin(e)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const pos = d.start.map(
            (a, i) =>
              a + (i ? e.clientY - d.y : e.clientX - d.x) / (d.k ? zoom : 1),
          );
          d.k ? move({ ...positions, [d.k]: pos }) : P(pos);
        }}
      >
        <div
          className="world"
          style={{
            transform:
              "translate(" +
              offset[0] +
              "px," +
              offset[1] +
              "px) scale(" +
              zoom +
              ")",
          }}
        >
          <svg width="1" height="1" style={{ overflow: "visible" }}>
            {rs.map((r, i) => {
              const [x, y] = positions[r.p],
                [u, v] = positions[r.c],
                right = u >= x,
                vertical = Math.abs(x - u) < 255,
                sign = right ? 1 : -1;
              const a = x + (right ? 230 : 0),
                b = u + (vertical ? (right ? 230 : 0) : right ? 0 : 230),
                c = y + 57 + lines(r.p).indexOf(label(r.p, r)) * 32,
                d = v + 57 + lines(r.c).indexOf(label(r.c, r)) * 32;
              const lane =
                rs.slice(0, i).filter((a) => touches(a, r.p) && touches(a, r.c))
                  .length * 23;
              const m =
                lane +
                (vertical
                  ? right
                    ? Math.max(a, b) + 69
                    : Math.min(a, b) - 69
                  : (a + b) / 2 +
                    (Math.abs(y - v) > 180 ? (y < v ? 42 : 20) : 0));
              const route = "M" + a + " " + c + " H" + m + " V" + d + " H" + b;
              return (
                <g
                  key={r.id}
                  className={"edge " + (r.id === selected ? "selected" : "")}
                  role="button"
                  tabIndex={0}
                  aria-label={r.name}
                  onClick={() => open(r)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") open(r);
                  }}
                >
                  <title>{r.name}</title>
                  <path
                    d={route}
                    stroke="transparent"
                    strokeWidth={20}
                    fill="none"
                  />
                  <path
                    d={route}
                    stroke="currentColor"
                    fill="none"
                    strokeWidth={2}
                    strokeDasharray={r.owner === 2 ? "5 4" : ""}
                  />
                  {[
                    [a + 17 * sign, c, "1"],
                    [b + (vertical ? 17 : -17) * sign, d, "∞"],
                  ].map(([cx, cy, l]) => (
                    <g key={l}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r="11"
                        fill="var(--surface)"
                        stroke="currentColor"
                      />
                      <text
                        x={cx}
                        y={cy + 4}
                        textAnchor="middle"
                        fill="currentColor"
                      >
                        {l}
                      </text>
                    </g>
                  ))}
                </g>
              );
            })}
          </svg>
          {keys.map((k) => (
            <div
              key={k}
              className="node"
              style={{ left: positions[k][0], top: positions[k][1] }}
            >
              <header
                onPointerDown={(e) => begin(e, k)}
                tabIndex={0}
                aria-label={"Move " + names[k] + " with arrow keys"}
                onKeyDown={(e) => {
                  if (e.key.startsWith("Arrow")) {
                    e.preventDefault();
                    const [x, y] = positions[k];
                    move({
                      ...positions,
                      [k]: [
                        x +
                          (e.key === "ArrowRight"
                            ? 10
                            : e.key === "ArrowLeft"
                              ? -10
                              : 0),
                        y +
                          (e.key === "ArrowDown"
                            ? 10
                            : e.key === "ArrowUp"
                              ? -10
                              : 0),
                      ],
                    });
                  }
                }}
              >
                {I(mirror(k) ? "client" : "table")}
                <strong>{names[k]}</strong>
                <button
                  aria-label={"Open " + names[k]}
                  onClick={() => table(k)}
                >
                  {I("open")}
                </button>
              </header>
              {lines(k).map((l) => {
                const r = rs.find((r) => touches(r, k) && label(k, r) === l);
                return r ? (
                  <button key={l} onClick={() => open(r)}>
                    {I("client")}
                    {l}
                  </button>
                ) : (
                  <div key={l}>
                    {I(["Rating", "Pages"].includes(l) ? "number" : "text")}
                    {l}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
function App() {
  const [data, update] = useState({ rows, rels, fields }),
    [tab, T] = useState(variant === "Diagram" ? "Diagram" : "List"),
    [t, go] = useState(variant === "Table" ? "r" : ""),
    [stack, S] = useState([]),
    [dark, D] = useState(true),
    [query, Q] = useState(""),
    [dataset, F] = useState("All datasets"),
    [positions, move] = useState(layout),
    [selected, select] = useState(""),
    [mobile, M] = useState(false),
    [fold, H] = useState({}),
    [notice, N] = useState("");
  const { rows: records, rels: all, fields: fs } = data;
  function edit(fn) {
    const next = structuredClone(data);
    fn(next);
    update(next);
  }
  const m = stack.at(-1),
    push = (kind, attrs = {}) => S([...stack, { kind, ...attrs }]),
    patch = (attrs) => S([...stack.slice(0, -1), { ...m, ...attrs }]),
    close = () => S([]),
    back = stack.length > 1 ? () => S(stack.slice(0, -1)) : close;
  function done(text) {
    close();
    N(text);
  }
  useEffect(() => {
    const timer = setTimeout(() => N(""), 3200);
    return () => clearTimeout(timer);
  }, [notice]);
  function visit(k = "", mode = tab) {
    close();
    go(k);
    T(mode);
    M(false);
    Q("");
    F("All datasets");
    select("");
    const url = new URL(location.href);
    url.searchParams.set("variant", k ? "Table" : mode);
    history.replaceState(null, "", url);
  }
  const open = (r) => push("Relationship details", { id: r.id }),
    record = (k, i) => push("Record", { k, i }),
    panel = (k) => push("Table relationships", { k });
  const paths = (k) => all.filter((r) => touches(r, k)),
    matches = (r, k, i) =>
      k === r.c
        ? r.links[i] == null
          ? []
          : [r.links[i]]
        : r.links.flatMap((v, j) => (v === i ? [j] : []));
  const rel = (id) => all.find((r) => r.id === id);
  const search = (x) => x.toLowerCase().includes(query.toLowerCase());
  const filtered = all.filter(
    (r) =>
      (dataset === "All datasets" ||
        [r.p, r.c].some((k) => group(k) === dataset)) &&
      search([r.name, names[r.p], names[r.c], owners[r.owner]].join(" ")),
  );
  const selectBox = (label, value, options, set) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  const options = (keys) => keys.map((k) => [k, names[k]]);
  const input = (label, key, placeholder = "") => (
    <label>
      {label}
      <input
        placeholder={placeholder}
        value={m[key] ?? ""}
        onChange={(e) => patch({ [key]: e.target.value })}
      />
    </label>
  );
  function create(k = "r", field = false, r) {
    const locked = !!r;
    const target = r
      ? opposite(r, k)
      : ids.find((x) => x !== k && !paths(k).some((p) => touches(p, x))) ||
        ids.find((x) => x !== k);
    if (!r) r = paths(k).find((a) => touches(a, target));
    push(field ? "New field" : "New relationship", {
      k,
      target,
      id: r?.id || "",
      many: r?.p === k,
      type: "Linked record",
      col: 0,
      reverse: true,
      owner: 0,
      locked,
    });
  }
  function related(k, i, r) {
    const target = opposite(r, k),
      linked = matches(r, k, i);
    return (
      <section key={r.id}>
        <header>
          <strong>
            {names[target]} · {linked.length}
          </strong>
          <button onClick={() => open(r)}>
            {r.name}
            {I("right")}
          </button>
        </header>
        {linked.map((j) => (
          <div className="row" key={j}>
            <button className="grow" onClick={() => record(target, j)}>
              {I("open")}
              {records[target][j][0]}
            </button>
            {r.owner !== 2 && (
              <button
                aria-label={"Unlink " + records[target][j][0]}
                onClick={() =>
                  push("Unlink record", { id: r.id, child: k === r.c ? i : j })
                }
              >
                {I("close")}
              </button>
            )}
          </div>
        ))}
        {!linked.length && <small>No linked records</small>}
        {r.owner === 2 ? (
          <small>Links are maintained by the source.</small>
        ) : (
          <div className="row">
            <button
              onClick={() =>
                push("Link existing record", { id: r.id, k, i, q: "" })
              }
            >
              {I("client")}
              {k === r.c && linked.length ? "Change link" : "Link existing"}
            </button>
            {!mirror(target) && !(k === r.c && linked.length) && (
              <button
                onClick={() => push("New related record", { k, i, id: r.id })}
              >
                {I("plus")}New record
              </button>
            )}
          </div>
        )}
      </section>
    );
  }

  function modal() {
    if (!m) return;
    const { kind, k, i, id, target } = m,
      r = rel(id);
    let title = kind,
      body,
      save,
      submit,
      disabled = false,
      side = false;
    const field = kind === "New field";
    if (field || kind === "New relationship") {
      const available = paths(k).filter((a) => touches(a, target)),
        many = r ? r.p === k : m.many,
        p = many ? k : target,
        c = many ? target : k;
      const type = field ? m.type : "Linked record",
        linked = type === "Linked record",
        numeric = type === "Rollup";
      const defaultName = linked ? names[target] : type + " · " + names[target];
      const name = (
          m.name ??
          (fs.some((f) => f.t === k && f.name === defaultName)
            ? defaultName + " 2"
            : defaultName)
        ).trim(),
        reverse = (m.other ?? names[k]).trim();
      const relationName = (
        m.relationName ?? names[p] + " → " + names[c]
      ).trim();
      const native = p === "r" && c === "n" && !all.some((x) => x.owner === 1);
      const chooseTarget = (key, dest) => {
        const a = all.find((x) => touches(x, key) && touches(x, dest));
        patch({
          k: key,
          target: dest,
          id: a?.id || "",
          many: a?.p === key,
          col: 0,
          owner: 0,
          name: undefined,
          other: undefined,
          relationName: undefined,
        });
      };
      const values = cols[target].flatMap((v, j) =>
        !numeric || ["Pages", "Rating"].includes(v) ? [[j, v]] : [],
      );
      const col = values.find(([j]) => j === m.col)?.[0] ?? values[0]?.[0];
      const exists = (key, n) =>
        [
          ...cols[key],
          ...fs.filter((f) => f.t === key).map((f) => f.name),
        ].some((s) => s.toLowerCase() === n.toLowerCase());
      const both = linked && m.reverse && !r;
      const issue =
        !field && r
          ? ""
          : field && exists(k, name)
            ? "Choose a different field name."
            : both && exists(target, reverse)
              ? "Choose a different reverse field name."
              : !r &&
                  all.some(
                    (a) => a.name.toLowerCase() === relationName.toLowerCase(),
                  )
                ? "Choose a different relationship name."
                : numeric && !values.length
                  ? "Choose a table with a numeric field."
                  : "";
      disabled =
        !!issue ||
        (!r && !relationName) ||
        (field && !name) ||
        (both && !reverse);
      submit = field
        ? "Create field"
        : r
          ? "View relationship"
          : "Create relationship";
      body = (
        <>
          {field ? (
            <>
              {selectBox(
                "Field type",
                type,
                ["Linked record", "Lookup", "Count", "Rollup"].map((x) => [
                  x,
                  x,
                ]),
                (v) => patch({ type: v, col: 0, name: undefined }),
              )}
              <label>
                Field name
                <input
                  value={m.name ?? name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
            </>
          ) : (
            selectBox("From table", k, options(ids), (v) =>
              chooseTarget(v, v === target ? k : target),
            )
          )}
          {!m.locked &&
            selectBox(
              "Link to table",
              target,
              options(ids.filter((x) => x !== k)),
              (v) => chooseTarget(k, v),
            )}
          {available.length > 0 &&
            !m.locked &&
            selectBox(
              "Relationship",
              id,
              [
                ...available.map((a) => [a.id, "Reuse · " + a.name]),
                ["", "Create new relationship"],
              ],
              (v) => patch({ id: v, many: rel(v)?.p === k, owner: 0 }),
            )}
          {!r && (
            <>
              <fieldset>
                <legend>Each record in {names[k]} can link to</legend>
                {[false, true].map((v) => (
                  <label className="check" key={String(v)}>
                    <input
                      type="radio"
                      checked={many === v}
                      onChange={() =>
                        patch({ many: v, owner: 0, relationName: undefined })
                      }
                    />
                    {v ? "Multiple records" : "One record"}
                  </label>
                ))}
              </fieldset>
              <label>
                Relationship name
                <input
                  value={m.relationName ?? relationName}
                  onChange={(e) => patch({ relationName: e.target.value })}
                />
              </label>
            </>
          )}
          <div className="review">
            <strong>{r ? r.name : path({ p, c })}</strong>
            <p>
              Each record in {names[c]} can link to one record in {names[p]}.
              Each record in {names[p]} can have many in {names[c]}.
            </p>
            <small>
              {owners[r?.owner ?? m.owner]}
              {!r ? " · Existing records stay unlinked." : ""}
            </small>
          </div>
          {field &&
            type !== "Count" &&
            values.length > 0 &&
            selectBox(
              linked
                ? "Display field"
                : numeric
                  ? "Field to sum"
                  : "Look up field",
              col,
              values,
              (v) => patch({ col: +v }),
            )}
          {numeric &&
            selectBox(
              "Calculation",
              m.calc || "Sum",
              ["Sum", "Average", "Minimum", "Maximum"].map((x) => [x, x]),
              (v) => patch({ calc: v }),
            )}
          {!r && linked && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={m.reverse}
                  onChange={() => patch({ reverse: !m.reverse })}
                />
                Show linked records in {names[target]}
              </label>
              {both && (
                <label>
                  Reverse field name
                  <input
                    value={m.other ?? reverse}
                    onChange={(e) => patch({ other: e.target.value })}
                  />
                </label>
              )}
            </>
          )}
          {!r && (
            <details>
              <summary>Advanced settings</summary>
              {native ? (
                selectBox(
                  "Link storage",
                  m.owner,
                  [
                    [0, owners[0]],
                    [1, "Database reference · Entry ID"],
                  ],
                  (v) => patch({ owner: +v }),
                )
              ) : (
                <small>
                  Arcavin stores links separately. A database reference requires a
                  free UUID field on a local table.
                </small>
              )}
              {input("Description", "desc")}
            </details>
          )}
          {issue && <p role="alert">{issue}</p>}
        </>
      );
      save = () => {
        if (!field && r) {
          patch({ kind: "Relationship details", id: r.id });
          return;
        }
        const key = id || uid();
        edit((d) => {
          if (!id)
            d.rels.push({
              id: key,
              name: relationName,
              p,
              c,
              owner: m.owner,
              desc: m.desc,
              links: [],
            });
          if (field || !exists(k, name))
            d.fields.push({ id: key, t: k, name, type, col, calc: m.calc });
          if (both)
            d.fields.push({
              id: key,
              t: target,
              name: reverse,
              type: "Linked record",
              col: 0,
            });
        });
        if (field) visit(k);
        else if (!t) {
          Q("");
          F("All datasets");
          select(key);
        }
        done(
          field ? name + " added to " + names[k] : relationName + " created",
        );
      };
    } else if (kind === "Linked records") {
      title = records[k][i][0];
      body = (
        <>
          {related(k, i, r)}
          <button onClick={() => record(k, i)}>
            {I("open")}Open full record
          </button>
        </>
      );
    } else if (kind === "Record") {
      const row = records[k][i];
      title = names[k] + " · " + (i + 1);
      body = (
        <>
          <h3>{row[0]}</h3>
          {cols[k].slice(1).map((name, j) => (
            <div key={j} className="pair">
              <small>{name}</small>
              {row[j + 1] ??
                (name === "Entry ID" &&
                all.find((a) => a.owner === 1)?.links[i] != null
                  ? "Entry " + (all.find((a) => a.owner === 1).links[i] + 1)
                  : "—")}
            </div>
          ))}
          {paths(k).map((a) => related(k, i, a))}
          {!paths(k).length && <p>No relationships yet.</p>}
        </>
      );
    } else if (
      kind === "Link existing record" ||
      kind === "New related record"
    ) {
      const other = opposite(r, k),
        link = (d, j) => {
          const a = d.rels.find((x) => x.id === id);
          a.links[k === a.c ? i : j] = k === a.c ? j : i;
        };
      if (kind === "New related record") {
        body = (
          <>
            {input(cols[other][0], "value")}
            <small>
              Creates a record in {names[other]} linked to {records[k][i][0]}.
            </small>
          </>
        );
        submit = "Create and link";
        disabled = !m.value?.trim();
        save = () => {
          edit((d) => {
            const j =
              d.rows[other].push([
                m.value.trim(),
                other === "r" ? "Unread" : "Reading",
                null,
              ]) - 1;
            link(d, j);
          });
          back();
        };
      } else {
        const candidates = records[other]
          .map((row, j) => [row[0], j])
          .filter(([x]) => x.toLowerCase().includes(m.q.toLowerCase()));
        body = (
          <>
            {input("Find in " + names[other], "q", "Search records…")}
            {!candidates.length && <small>No matches</small>}
            {candidates.map(([label, j]) => {
              const current = matches(r, k, i).includes(j),
                prior = r.links[k === r.c ? i : j];
              return (
                <button
                  className="option"
                  key={j}
                  disabled={current}
                  onClick={() => {
                    if (
                      prior != null &&
                      !confirm(
                        "Replace the link to " + records[r.p][prior][0] + "?",
                      )
                    )
                      return;
                    edit((d) => link(d, j));
                    back();
                  }}
                >
                  {label}
                  {current
                    ? " · Linked"
                    : prior != null
                      ? " · Replace link"
                      : ""}
                </button>
              );
            })}
          </>
        );
      }
    } else if (kind === "Unlink record") {
      body = (
        <p>
          Remove the link between {records[r.c][m.child][0]} and{" "}
          {records[r.p][r.links[m.child]][0]}? Both records will remain.
        </p>
      );
      submit = "Unlink";
      save = () => {
        edit((d) => (d.rels.find((a) => a.id === id).links[m.child] = null));
        back();
      };
    } else if (kind === "Table relationships") {
      side = true;
      title = names[k];
      body = (
        <>
          <header>
            <strong>Relationships · {paths(k).length}</strong>
            <button onClick={() => create(k)}>
              {I("plus")}New relationship
            </button>
          </header>
          {paths(k).map((a) => (
            <button className="entry" key={a.id} onClick={() => open(a)}>
              <div>
                <strong>{a.name}</strong>
                <p>{path(a)}</p>
                <small>{owners[a.owner]}</small>
              </div>
              {I("right")}
            </button>
          ))}
        </>
      );
    } else if (kind === "Relationship details") {
      side = true;
      title = r.name;
      const count = r.links.filter((x) => x != null).length;
      body = (
        <>
          <small>{owners[r.owner]}</small>
          {r.desc && <p>{r.desc}</p>}
          {[r.p, r.c].map((key) => (
            <button key={key} className="option" onClick={() => visit(key)}>
              {I("table")}
              {names[key]}
              <span>{key === r.p ? "One" : "Many"}</span>
              {I("open")}
            </button>
          ))}
          <p>
            {r.owner === 2
              ? "Series ID → Series ID"
              : r.owner === 1
                ? "Record ID → Entry ID"
                : "Links stored in Arcavin"}{" "}
            · {count} linked
          </p>
          <button
            onClick={() => {
              visit("", "Diagram");
              select(id);
            }}
          >
            {I("map")}Show in diagram
          </button>
          <section>
            <strong>Related fields</strong>
            {fs
              .filter((f) => f.id === id)
              .map((f) => (
                <button
                  className="option"
                  key={f.name + f.t}
                  onClick={() =>
                    push("Manage field", { index: fs.indexOf(f), name: f.name })
                  }
                >
                  {names[f.t]} / {f.name}
                  <small>{f.type}</small>
                  {I("right")}
                </button>
              ))}
            {[r.p, r.c].map((key) => (
              <button key={key} onClick={() => create(key, true, r)}>
                {I("plus")}Add field to {names[key]}
              </button>
            ))}
          </section>
          <section>
            {r.owner === 2 ? (
              <p>
                The source controls this relationship. You can add local fields
                on either table.
              </p>
            ) : (
              <>
                <button
                  onClick={() =>
                    push("Edit relationship", {
                      id,
                      name: r.name,
                      desc: r.desc,
                    })
                  }
                >
                  {I("edit")}Rename or edit description
                </button>
                <button
                  className="danger"
                  onClick={() => push("Remove relationship", { id })}
                >
                  Remove relationship…
                </button>
              </>
            )}
          </section>
        </>
      );
    } else if (kind === "Manage field") {
      const f = fs[m.index];
      const name = m.name.trim();
      const conflict = cols[f.t]
        .concat(
          fs
            .filter((other) => other.t === f.t && other !== f)
            .map((other) => other.name),
        )
        .some((n) => n.toLowerCase() === name.toLowerCase());
      body = (
        <>
          <strong>
            {names[f.t]} · {f.type}
          </strong>
          {input("Field name", "name")}
          {conflict && <p role="alert">This field name is already in use.</p>}
          <button onClick={() => visit(f.t)}>{I("open")}Open table</button>
          <button
            className="danger"
            onClick={() => {
              if (
                confirm(
                  "Remove " +
                    f.name +
                    " from " +
                    names[f.t] +
                    "? All linked records and the relationship will remain.",
                )
              ) {
                edit((d) => d.fields.splice(m.index, 1));
                back();
              }
            }}
          >
            Remove field…
          </button>
        </>
      );
      submit = "Save";
      disabled = conflict || !name;
      save = () => {
        edit((d) => (d.fields[m.index].name = name));
        back();
      };
    } else if (kind === "Edit relationship") {
      body = (
        <>
          {input("Name", "name")}
          {input("Description", "desc")}
        </>
      );
      submit = "Save";
      disabled =
        !m.name.trim() ||
        all.some((a) => a.id !== id && a.name === m.name.trim());
      save = () => {
        edit((d) =>
          Object.assign(
            d.rels.find((a) => a.id === id),
            { name: m.name.trim(), desc: m.desc },
          ),
        );
        back();
      };
    } else if (kind === "Remove relationship") {
      body = (
        <>
          <p>
            Removing {r.name} clears {r.links.filter((x) => x != null).length}{" "}
            links and removes these related fields. The records remain.
          </p>
          {fs
            .filter((f) => f.id === id)
            .map((f) => (
              <small key={f.t + f.name}>
                {names[f.t]} / {f.name}
              </small>
            ))}
          {input("Type " + r.name + " to confirm", "confirm")}
        </>
      );
      submit = "Remove relationship";
      disabled = m.confirm !== r.name;
      save = () => {
        edit((d) => {
          d.rels = d.rels.filter((x) => x.id !== id);
          d.fields = d.fields.filter((x) => x.id !== id);
        });
        done("Relationship removed");
      };
    } else if (kind === "Table options") {
      body = (
        <>
          <button onClick={() => panel(k)}>{I("map")}Relationships</button>
          <button onClick={() => create(k, true)}>{I("plus")}New field</button>
          <button onClick={() => create(k)}>
            {I("client")}New relationship
          </button>
        </>
      );
    }
    return (
      <Dialog key={stack.length} {...{ title, back, close, side }}>
        <form onSubmit={(e) => e.preventDefault()}>
          <div className="content">{body}</div>
          {submit && (
            <footer>
              <button onClick={back}>Cancel</button>
              <button disabled={disabled} className="primary" onClick={save}>
                {submit}
              </button>
            </footer>
          )}
        </form>
      </Dialog>
    );
  }
  function cell(f, i) {
    const a = rel(f.id),
      other = opposite(a, t),
      js = matches(a, t, i),
      vs = js.map((j) => records[other][j][f.col] ?? "—");
    if (f.type === "Count") return js.length;
    if (f.type === "Rollup") {
      const nums = vs.filter((x) => typeof x === "number");
      return !nums.length
        ? "—"
        : f.calc === "Maximum"
          ? Math.max(...nums)
          : f.calc === "Minimum"
            ? Math.min(...nums)
            : +(
                nums.reduce((a, b) => a + b, 0) /
                (f.calc === "Average" ? nums.length : 1)
              ).toFixed(1);
    }
    if (f.type === "Lookup") return vs.join(", ") || "—";
    return (
      <button
        className="link"
        onClick={() => push("Linked records", { k: t, i, id: a.id })}
      >
        {I("client")}
        {vs.length
          ? vs[0] + (vs.length > 1 ? " +" + (vs.length - 1) : "")
          : "Link record…"}
      </button>
    );
  }
  const local = fs.filter((f) => f.t === t);
  return (
    <div
      className="app"
      style={{
        ...themeVariables(theme, dark ? "dark" : "light", "standard"),
        colorScheme: dark ? "dark" : "light",
      }}
    >
      {mobile && (
        <button
          className="shade"
          aria-label="Close sidebar"
          onClick={() => M(false)}
        />
      )}
      <aside className={mobile ? "show" : ""}>
        <header>
          <img src={arcavinMark} width="26" height="26" alt="" />Arcavin
          <button onClick={() => D(!dark)} aria-label="Toggle theme">
            {I(dark ? "sun" : "moon")}
          </button>
        </header>
        <button className={!t ? "active" : ""} onClick={() => visit()}>
          {I("map")}Relationships
        </button>
        <section>
          <strong>Datasets</strong>
          {["Library", "Catalog"].map((g) => (
            <div key={g}>
              <button onClick={() => H({ ...fold, [g]: !fold[g] })}>
                {I(fold[g] ? "right" : "down")}
                {g}
              </button>
              {!fold[g] &&
                ids
                  .filter((k) => group(k) === g)
                  .map((k) => (
                    <div className={"row " + (t === k ? "active" : "")} key={k}>
                      <button className="grow" onClick={() => visit(k)}>
                        {I(mirror(k) ? "client" : "table")}
                        {names[k]}
                      </button>
                      <button
                        aria-label={names[k] + " options"}
                        onClick={() => push("Table options", { k })}
                      >
                        •••
                      </button>
                    </div>
                  ))}
            </div>
          ))}
        </section>
        <small className="foot">Local preview · Sample data</small>
      </aside>
      <main>
        <header className="crumb">
          <button className="mobile" onClick={() => M(true)}>
            {I("menu")}
          </button>
          My workspace <span>/</span> {t ? group(t) : "Relationships"}
          {t && <> / {names[t]}</>}
        </header>
        <header className="heading">
          <h1>{names[t] || "Relationships"}</h1>
          {t ? (
            <>
              <button
                aria-label="Table options"
                onClick={() => push("Table options", { k: t })}
              >
                •••
              </button>
              <button className="end" onClick={() => panel(t)}>
                {I("map")}Relationships · {paths(t).length}
              </button>
              <button className="primary" onClick={() => create(t, true)}>
                {I("plus")}New field
              </button>
            </>
          ) : (
            <button className="primary end" onClick={() => create()}>
              {I("plus")}New relationship
            </button>
          )}
        </header>
        {!t ? (
          <>
            <div className="tools">
              {["List", "Diagram"].map((v) => (
                <button
                  key={v}
                  aria-pressed={tab === v}
                  onClick={() => {
                    T(v);
                    const u = new URL(location.href);
                    u.searchParams.set("variant", v);
                    history.replaceState(null, "", u);
                  }}
                >
                  {I(v === "List" ? "menu" : "map")}
                  {v}
                </button>
              ))}
              <div className="find end">
                {I("search")}
                <input
                  type="search"
                  aria-label="Find relationships"
                  placeholder="Find relationships"
                  value={query}
                  onChange={(e) => Q(e.target.value)}
                />
              </div>
              <select
                aria-label="Dataset"
                value={dataset}
                onChange={(e) => F(e.target.value)}
              >
                {["All datasets", "Library", "Catalog"].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </div>
            {!filtered.length ? (
              <p>No matching relationships.</p>
            ) : tab === "List" ? (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Relationship",
                        "One",
                        "Many",
                        "Managed by",
                        "Links",
                        "",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((a) => (
                      <tr
                        key={a.id}
                        className={selected === a.id ? "new-row" : ""}
                        onClick={() => open(a)}
                      >
                        <td>
                          <button>
                            {I("client")}
                            {a.name}
                          </button>
                        </td>
                        <td>{names[a.p]}</td>
                        <td>{names[a.c]}</td>
                        <td>{["Arcavin", "Database", "Source"][a.owner]}</td>
                        <td>{a.links.filter((x) => x != null).length}</td>
                        <td>
                          <button aria-label={a.name + " options"}>•••</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Diagram
                rs={filtered}
                {...{ open, positions, move, selected }}
                table={visit}
              />
            )}
          </>
        ) : (
          <>
            <div className="tools">
              {I("table")}All records{" "}
              <small>· {records[t].length} records</small>
              {mirror(t) && <small className="end">Source mirror</small>}
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    {cols[t].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                    {local.map((f) => (
                      <th key={f.name}>
                        <button title={f.type} onClick={() => open(rel(f.id))}>
                          {I(f.type === "Linked record" ? "client" : "layers")}
                          {f.name}
                        </button>
                      </th>
                    ))}
                    <th>
                      <button
                        aria-label="Add field"
                        onClick={() => create(t, true)}
                      >
                        {I("plus")}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {records[t].map((row, i) => (
                    <tr key={i}>
                      <td>
                        <button
                          aria-label={"Expand record " + (i + 1)}
                          onClick={() => record(t, i)}
                        >
                          {i + 1} ↗
                        </button>
                      </td>
                      {cols[t].map((h, j) => (
                        <td key={j}>
                          {j === 0 ? (
                            <button onClick={() => record(t, i)}>
                              {row[0]}
                            </button>
                          ) : h === "Entry ID" &&
                            all.find((a) => a.owner === 1)?.links[i] != null ? (
                            "Entry " +
                            (all.find((a) => a.owner === 1).links[i] + 1)
                          ) : (
                            (row[j] ?? "—")
                          )}
                        </td>
                      ))}
                      {local.map((f) => (
                        <td key={f.name}>{cell(f, i)}</td>
                      ))}
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
      <div className="reviewbar" role="group" aria-label="Preview switcher">
        {["List", "Diagram", "Table"].map((v) => (
          <button
            key={v}
            aria-pressed={t ? v === "Table" : tab === v}
            onClick={() =>
              visit(v === "Table" ? "r" : "", v === "Table" ? "List" : v)
            }
          >
            {v}
          </button>
        ))}
        <button
          onClick={() => {
            update({ rows, rels, fields });
            move(layout);
            visit("", "List");
            N("Sample data restored");
          }}
        >
          {I("reset")}Reset
        </button>
      </div>
      {notice && <div role="status">{notice}</div>}
      {modal()}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
