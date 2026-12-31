import { useMemo, useState } from "react";
import type { ViewPage } from "@arcavin/api-client";
import "./dependencies.css";

type Graph = NonNullable<NonNullable<ViewPage["timeline"]>["dependencies"]>;
type Node = Graph["links"][number]["parent"];
type Edge = {
  before: Node;
  after: Node;
  status: "Conflict" | "Check dates" | "In order";
  cycle: boolean;
};
const label = (node: Node) =>
  node.label?.trim() || "Record " + node.id.slice(0, 8);
const dates = (node: Node) =>
  node.start && node.start === node.finish
    ? node.start
    : (node.start ?? "—") + " → " + (node.finish ?? "—");
const valid = (node: Node) =>
  !!node.start && !!node.finish && node.start <= node.finish;

// Iterative two-pass traversal avoids recursion on long dependency chains.
// An edge is circular exactly when both endpoints share a strong component.
function components(
  nodes: Map<string, Node>,
  out: Map<string, Edge[]>,
  into: Map<string, Edge[]>,
) {
  const seen = new Set<string>(),
    order: string[] = [];
  for (const id of nodes.keys()) {
    const stack: [string, boolean][] = [[id, false]];
    while (stack.length) {
      const [at, done] = stack.pop()!;
      if (done) {
        order.push(at);
        continue;
      }
      if (seen.has(at)) continue;
      seen.add(at);
      stack.push([at, true]);
      for (const e of out.get(at) ?? []) stack.push([e.after.id, false]);
    }
  }
  const result = new Map<string, string>();
  for (const root of order.reverse()) {
    const stack = [root];
    while (stack.length) {
      const at = stack.pop()!;
      if (result.has(at)) continue;
      result.set(at, root);
      for (const e of into.get(at) ?? []) stack.push(e.before.id);
    }
  }
  return result;
}
function analyze(graph: Graph | undefined, reverse: boolean) {
  const nodes = new Map<string, Node>();
  const out = new Map<string, Edge[]>(),
    into = new Map<string, Edge[]>();
  const index = (map: Map<string, Edge[]>, node: Node, e: Edge) => {
    nodes.set(node.id, node);
    if (!map.has(node.id)) map.set(node.id, []);
    map.get(node.id)!.push(e);
  };
  const edges = (graph?.links ?? []).map(({ parent, child }) => {
    const [before, after] = reverse
      ? ([child, parent] as const)
      : ([parent, child] as const);
    const status =
      !valid(before) || !valid(after)
        ? "Check dates"
        : before.finish! >= after.start!
          ? "Conflict"
          : "In order";
    const edge: Edge = { before, after, status, cycle: false };
    index(out, before, edge);
    index(into, after, edge);
    return edge;
  });
  const component = components(nodes, out, into);
  const flags = new Map<string, Set<string>>();
  for (const e of edges) {
    e.cycle = component.get(e.before.id) === component.get(e.after.id);
    for (const n of [e.before, e.after]) {
      if (!flags.has(n.id)) flags.set(n.id, new Set());
      if (e.cycle) flags.get(n.id)!.add("Cycle");
      if (e.status !== "In order") flags.get(n.id)!.add(e.status);
    }
  }
  const records = Array.from(nodes.values()).sort(
    (a, b) => label(a).localeCompare(label(b)) || a.id.localeCompare(b.id),
  );
  return { out, into, records, flags, edges };
}

export function useDependencyTrace(graph: Graph | undefined) {
  const [reverse, flip] = useState(false);
  const [id, focus] = useState("");
  const data = useMemo(() => analyze(graph, reverse), [graph, reverse]);
  const selected = data.records.find((n) => n.id === id) ?? data.records[0];
  return { ...data, selected, reverse, flip, focus };
}
type Trace = ReturnType<typeof useDependencyTrace>;

function Neighbors({
  heading,
  links,
  focus,
  disabled,
}: {
  heading: "Predecessors" | "Successors";
  links: Edge[];
  focus: (id: string) => void;
  disabled: boolean;
}) {
  return (
    <section className="dep-side" aria-label={heading}>
      <h4>
        {heading} · {links.length}
      </h4>
      {!links.length && <span>None in this view</span>}
      {links.map((e) => {
        const node = heading === "Predecessors" ? e.before : e.after;
        return (
          <button
            key={node.id}
            disabled={disabled}
            className="quiet"
            onClick={() => focus(node.id)}
          >
            <strong>{label(node)}</strong>
            <span>{dates(node)}</span>
            <small>
              {e.cycle ? "Cycle · " : ""}
              {e.status}
            </small>
          </button>
        );
      })}
    </section>
  );
}

export function DependencyTrace({
  graph,
  trace,
  disabled,
}: {
  graph: Graph;
  trace: Trace;
  disabled: boolean;
}) {
  const relation = graph.choices.find((r) => r.id === graph.selected);
  if (!relation) return null;
  if (graph.over_limit)
    return (
      <p role="alert">
        More than 2,000 links match this view. Narrow the saved filters to
        analyze all matching links.
      </p>
    );
  const { selected, reverse, flip, records, edges, focus, into, out } = trace;
  if (!selected)
    return <p role="status">No links have both endpoints in this view.</p>;
  const problems = edges.filter((e) => e.status === "Conflict"),
    cycles = edges.filter((e) => e.cycle),
    unknown = edges.filter((e) => e.status === "Check dates");
  function jump(list: Edge[]) {
    const ids = [...new Set(list.map((e) => e.after.id))];
    focus(ids[(ids.indexOf(selected!.id) + 1) % ids.length]!);
  }
  return (
    <section aria-label="Dependency trace" className="dep-panel">
      <div className="dep-options">
        <label>
          Predecessor role
          <select
            disabled={disabled}
            value={reverse ? "child" : "parent"}
            onChange={(e) => flip(e.target.value === "child")}
          >
            <option value="parent">{relation.parent}</option>
            <option value="child">{relation.child}</option>
          </select>
        </label>
        <label>
          Trace record
          <select
            disabled={disabled}
            value={selected.id}
            onChange={(e) => focus(e.target.value)}
          >
            {records.map((n, i) => (
              <option key={n.id} value={n.id}>
                {label(n)}
                {[records[i - 1], records[i + 1]].some(
                  (other) => other && label(other) === label(n),
                )
                  ? " · " + n.id.slice(0, 8)
                  : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Across the filtered view, each successor must start after its
        predecessor’s last day. Dates stay unchanged.
      </p>
      <div className="dep-counts">
        <strong>
          {edges.length} {edges.length === 1 ? "link" : "links"}
        </strong>
        {(
          [
            ["Conflicts", problems],
            ["Circular links", cycles],
            ["Unchecked dates", unknown],
          ] as const
        ).map(([text, list]) => (
          <button
            key={text}
            className="quiet"
            disabled={disabled || !list.length}
            onClick={() => jump(list)}
          >
            {text} · {list.length}
          </button>
        ))}
      </div>
      <div className="dep-flow">
        <Neighbors
          heading="Predecessors"
          links={into.get(selected.id) ?? []}
          focus={focus}
          disabled={disabled}
        />
        <div className="dep-selected" aria-live="polite">
          <strong>{label(selected)}</strong>
          <span>{dates(selected)}</span>
        </div>
        <Neighbors
          heading="Successors"
          links={out.get(selected.id) ?? []}
          focus={focus}
          disabled={disabled}
        />
      </div>
    </section>
  );
}
