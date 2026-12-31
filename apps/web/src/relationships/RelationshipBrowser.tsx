import { useState, useEffect, useRef } from "react";
import {
  getTable,
  updateOccurrence,
  ApiError,
  type RelationshipGraph,
  type TableView,
  type ManagedTable,
  type Occurrence,
} from "@arcavin/api-client";
import { origin, type RelationshipTool } from "./RelationshipPanel";
import { message, type Session, useCommands } from "./common";
type Props = {
  graph: RelationshipGraph;
  tables: TableView[];
  session: Session;
  manage: (tool: RelationshipTool) => void;
  initialDiagram?: string;
  canSchema: boolean;
  reload: () => void;
  unauthorized: () => void;
};
export function RelationshipBrowser(
  props: Props & {
    advanced: () => void;
    loading: boolean;
    error: string;
    live: string;
  },
) {
  const {
    tables,
    graph,
    initialDiagram,
    manage,
    canSchema,
    loading,
    error,
    live,
    advanced,
    reload,
  } = props;
  const [diagram, show] = useState(!!initialDiagram),
    [query, search] = useState(""),
    [dataset, filter] = useState("");
  const table = (id: string) => tables.find((t) => t.id === id);
  const folders = new Map(tables.map((t) => [t.dataset_id, t.dataset_name]));
  const rows = graph.relationships.filter((r) => {
    const sides = [table(r.parent_table), table(r.child_table)];
    return (
      (!dataset || sides.some((t) => t?.dataset_id === dataset)) &&
      [
        r.name,
        r.description,
        ...sides.map((t) => t?.name),
        ...graph.occurrences
          .filter((o) =>
            [r.parent_occurrence, r.child_occurrence].includes(o.id),
          )
          .map((o) => o.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  return (
    <section className="studio-workspace rel-work">
      <div className="rel-line">
        <strong>
          {rows.length} {rows.length === 1 ? "relationship" : "relationships"}
        </strong>
        {canSchema && (
          <button className="primary" onClick={() => manage({ create: true })}>
            New relationship
          </button>
        )}
      </div>
      <div className="rel-line">
        <div className="rel-modes">
          {["List", "Diagram"].map((label, i) => (
            <button
              className="quiet"
              key={label}
              aria-pressed={diagram === !!i}
              onClick={() => show(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Search relationships"
          placeholder="Find a relationship or table"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Filter by dataset"
          value={dataset}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All datasets</option>
          {Array.from(folders).map(
            ([id, name]) =>
              id && (
                <option key={id} value={id}>
                  {name}
                </option>
              ),
          )}
        </select>
        <button className="quiet" onClick={advanced}>
          Advanced
        </button>
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="quiet" onClick={reload}>
            Reload graph
          </button>
        </p>
      )}
      {loading ? (
        <p role="status">Loading relationships…</p>
      ) : !rows.length ? (
        <p>
          {graph.relationships.length
            ? "No matching relationships."
            : "No relationships yet."}
        </p>
      ) : diagram ? (
        <MapView {...props} rows={rows} />
      ) : (
        <div>
          <div className="rel-row">
            <strong>Relationship</strong>
            <strong>One</strong>
            <strong>Many</strong>
            <strong>Storage</strong>
          </div>
          {rows.map((r) => (
            <button
              className="quiet rel-row"
              key={r.id}
              onClick={() => manage({ id: r.id })}
            >
              <strong>{r.name}</strong>
              <span>{table(r.parent_table)?.name}</span>
              <span>{table(r.child_table)?.name}</span>
              <span>{origin(r)} ›</span>
            </button>
          ))}
        </div>
      )}
      <small>{live}</small>
    </section>
  );
}
type Point = { x: number; y: number };
function MapView({
  graph,
  tables,
  rows,
  session,
  manage,
  initialDiagram,
  canSchema,
  reload,
  unauthorized,
}: Props & { rows: RelationshipGraph["relationships"] }) {
  const {
      token,
      identity: { workspace_id: ws },
    } = session,
    command = useCommands();
  const box = useRef<HTMLDivElement>(null);
  const [meta, fill] = useState<ManagedTable[]>([]),
    [scale, zoom] = useState(1),
    [pan, move] = useState({ x: 0, y: 0 }),
    [positions, set] = useState<Record<string, Point>>({}),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const dragging = useRef<{ id: string; start: Point; at: Point } | undefined>(
    undefined,
  );
  const nodes = graph.occurrences.filter((o) =>
    rows.some((r) => [r.parent_occurrence, r.child_occurrence].includes(o.id)),
  );
  const ids = [...new Set(nodes.map((o) => o.table_id))];
  const version = ids
    .map((id) => id + tables.find((t) => t.id === id)?.version)
    .join();
  function problem(e: unknown) {
    if (e instanceof ApiError && e.status === 401) unauthorized();
    else fail(message(e));
  }
  useEffect(() => {
    let active = true;
    async function load() {
      const result: ManagedTable[] = [];
      for (let i = 0; i < ids.length && active; i += 6) {
        result.push(
          ...(await Promise.all(
            ids.slice(i, i + 6).map((id) => getTable(ws, id, token)),
          )),
        );
      }
      if (active) fill(result);
    }
    void load().catch((e) => active && problem(e));
    return () => {
      active = false;
    };
  }, [version, ws, token]);
  const width = 222;
  const cards = nodes.map((o, i) => {
    const links = rows.filter((r) =>
      [r.parent_occurrence, r.child_occurrence].includes(o.id),
    );
    const t = meta.find((t) => t.id === o.table_id);
    const point = positions[o.id] || o;
    return {
      o,
      i,
      ...{ x: point.x, y: point.y },
      links,
      t,
      height: 46 + links.length * 36,
    };
  });
  function fit(auto = false) {
    const area = box.current;
    if (!area || !cards.length) return;
    const cols = Math.max(2, Math.ceil(Math.sqrt(cards.length))),
      step = Math.max(...cards.map((c) => c.height)) + 60;
    const items = auto
      ? cards.map((c) => ({
          ...c,
          x: (c.i % cols) * 370,
          y: Math.floor(c.i / cols) * step,
        }))
      : cards;
    if (auto)
      set(Object.fromEntries(items.map((c) => [c.o.id, { x: c.x, y: c.y }])));
    const x = Math.min(...items.map((c) => c.x)),
      y = Math.min(...items.map((c) => c.y));
    const w = Math.max(...items.map((c) => c.x + width)) - x,
      h = Math.max(...items.map((c) => c.y + c.height)) - y;
    const s = Math.min(
      1,
      (area.clientWidth - 40) / w,
      (area.clientHeight - 40) / h,
    );
    zoom(s);
    move({
      x: (area.clientWidth - w * s) / 2 - x * s,
      y: (area.clientHeight - h * s) / 2 - y * s,
    });
  }
  useEffect(() => {
    fit(
      cards.some((c, i) =>
        cards
          .slice(0, i)
          .some(
            (d) =>
              Math.abs(c.x - d.x) < width &&
              Math.abs(c.y - d.y) < Math.max(c.height, d.height),
          ),
      ),
    );
  }, [nodes.map((o) => o.id).join()]);
  useEffect(() => {
    const area = box.current;
    if (!area) return;
    let w = area.clientWidth,
      h = area.clientHeight;
    const observer = new ResizeObserver(() => {
      if (w !== area.clientWidth || h !== area.clientHeight) {
        w = area.clientWidth;
        h = area.clientHeight;
        fit();
      }
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [nodes.map((o) => o.id).join(), positions]);
  function change(s: number) {
    const area = box.current!;
    const x = area.clientWidth / 2,
      y = area.clientHeight / 2;
    move({
      x: x - ((x - pan.x) * s) / scale,
      y: y - ((y - pan.y) * s) / scale,
    });
    zoom(s);
  }
  async function persist(o: Occurrence, at: Point) {
    const input = {
      name: o.name,
      x: Math.round(at.x),
      y: Math.round(at.y),
      expected_version: o.version,
    };
    wait(true);
    fail("");
    try {
      await command([o.id, input], (request_id) =>
        updateOccurrence(ws, o.id, { ...input, request_id }, token),
      );
      await reload();
    } catch (e) {
      problem(e);
    } finally {
      set((prev) => {
        const copy = { ...prev };
        delete copy[o.id];
        return copy;
      });
      wait(false);
    }
  }
  return (
    <>
      <div className="rel-line">
        <div className="rel-modes">
          <button
            className="quiet"
            aria-label="Zoom out"
            onClick={() => change(scale * 0.8)}
          >
            −
          </button>
          <button className="quiet" onClick={() => change(1)}>
            {Math.round(scale * 100)}%
          </button>
          <button
            className="quiet"
            aria-label="Zoom in"
            onClick={() => change(Math.min(3, scale * 1.25))}
          >
            +
          </button>
        </div>
        <button className="quiet" onClick={() => fit()}>
          Fit
        </button>
        <button className="quiet" onClick={() => fit(true)}>
          Auto layout
        </button>
        <small>
          {canSchema
            ? "Drag a table to save its position. Auto layout is temporary."
            : "Drag the background to pan."}
        </small>
      </div>
      {error && <p role="alert">{error}</p>}
      <div
        className="rel-canvas"
        ref={box}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const el = e.target as HTMLElement;
          if (el.closest("[data-link]")) return;
          const id = el.closest<HTMLElement>("[data-node]")?.dataset.node || "";
          if (id && (!canSchema || busy)) return;
          const card = cards.find((c) => c.o.id === id);
          dragging.current = {
            id,
            at: card ? { x: card.x, y: card.y } : pan,
            start: { x: e.clientX, y: e.clientY },
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragging.current;
          if (!d) return;
          const k = d.id ? scale : 1;
          const at = {
            x: d.at.x + (e.clientX - d.start.x) / k,
            y: d.at.y + (e.clientY - d.start.y) / k,
          };
          if (d.id) set((prev) => ({ ...prev, [d.id]: at }));
          else move(at);
        }}
        onPointerCancel={() => {
          dragging.current = undefined;
        }}
        onPointerUp={() => {
          const d = dragging.current;
          dragging.current = undefined;
          if (!d?.id) return;
          const c = cards.find((c) => c.o.id === d.id);
          if (c && (c.x !== d.at.x || c.y !== d.at.y)) void persist(c.o, c);
        }}
      >
        <div
          style={{
            transform:
              "translate(" + pan.x + "px," + pan.y + "px) scale(" + scale + ")",
            transformOrigin: "0 0",
          }}
        >
          <svg
            width="1"
            height="1"
            style={{ overflow: "visible", position: "absolute" }}
            aria-hidden="true"
          >
            {rows.map((r) => {
              const a = cards.find((c) => c.o.id === r.parent_occurrence),
                b = cards.find((c) => c.o.id === r.child_occurrence);
              if (!a || !b) return null;
              const right = a.x < b.x,
                x = a.x + (right ? width : 0),
                y = a.y + 62 + a.links.indexOf(r) * 36,
                u = b.x + (right ? 0 : width),
                v = b.y + 62 + b.links.indexOf(r) * 36,
                k = right ? 70 : -70;
              return (
                <path
                  key={r.id}
                  fill="none"
                  stroke={
                    r.id === initialDiagram ? "var(--accent)" : "currentColor"
                  }
                  strokeWidth="2"
                  d={["M", x, y, "C", x + k, y, u - k, v, u, v].join(" ")}
                />
              );
            })}
          </svg>
          {cards.map(({ o, x, y, t, links }) => (
            <div
              className="rel-node"
              key={o.id}
              style={{ left: x, top: y, width }}
            >
              <button
                data-node={o.id}
                className="quiet"
                disabled={!canSchema || busy}
                title="Move with the arrow keys"
                onKeyDown={(e) => {
                  if (e.key.startsWith("Arrow")) {
                    e.preventDefault();
                    void persist(o, {
                      x:
                        x +
                        (e.key === "ArrowRight"
                          ? 20
                          : e.key === "ArrowLeft"
                            ? -20
                            : 0),
                      y:
                        y +
                        (e.key === "ArrowDown"
                          ? 20
                          : e.key === "ArrowUp"
                            ? -20
                            : 0),
                    });
                  }
                }}
              >
                {o.name}
              </button>
              {links.map((r) => {
                const parent = r.parent_occurrence === o.id,
                  ref = parent
                    ? r.mirror_parent_field
                    : r.mirror_child_field || r.child_field;
                const label = t?.fields.find((f) =>
                  ref
                    ? f.id === ref
                    : f.related?.spec.relationship_id === r.id &&
                      f.related.spec.children === parent,
                )?.name;
                return (
                  <button
                    key={r.id}
                    data-link
                    className="quiet"
                    aria-pressed={initialDiagram === r.id}
                    title={r.name}
                    aria-label={r.name + " · " + (parent ? "One" : "Many")}
                    onClick={() => manage({ id: r.id })}
                  >
                    {parent ? "1" : "∞"}　{label || r.name}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="rel-modes">
        {rows.map((r) => (
          <button
            className="quiet"
            key={r.id}
            onClick={() => manage({ id: r.id })}
          >
            {r.name}
          </button>
        ))}
      </div>
    </>
  );
}
