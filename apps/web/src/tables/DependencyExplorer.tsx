import { useState } from "react";
import type { ManagedTable, VariableView } from "@arcavin/api-client";

type Item = { id: string; name: string; detail: string; inputs: string[] };
function trace(
  start: string,
  items: Map<string, Item>,
  edges: Map<string, string[]>,
) {
  const seen = new Set([start]);
  const found: { item: Item; distance: number; via: string }[] = [];
  const queue = [{ id: start, distance: 0 }];
  for (const { id, distance } of queue) {
    for (const next of edges.get(id) ?? []) {
      const item = items.get(next);
      if (!item || seen.has(next)) continue;
      seen.add(next);
      found.push({ item, distance: distance + 1, via: items.get(id)!.name });
      queue.push({ id: next, distance: distance + 1 });
    }
  }
  return found;
}
export function DependencyExplorer({
  table,
  variables,
  field,
}: {
  table: ManagedTable;
  variables: VariableView[];
  field: string;
}) {
  const [focus, setFocus] = useState("");
  const nodes: Item[] = [
    ...table.fields.map((f) => ({
      id: f.id,
      name: f.name,
      detail:
        f.formula?.expression ??
        (f.related
          ? [
              f.related.relationship_name,
              f.related.spec.children ? "Children" : "Parent",
              f.related.target_name,
              f.related.spec.operation,
            ]
              .filter(Boolean)
              .join(" · ")
          : f.kind.replaceAll("_", " ")),
      inputs: [
        ...(f.formula?.field_dependencies ?? []),
        ...(f.formula?.variable_dependencies ?? []),
      ],
    })),
    ...variables.map((v) => ({
      id: v.id,
      name: "$" + v.scope + ".{" + v.name + "}",
      detail: v.kind + " variable",
      inputs: [],
    })),
  ];
  const items = new Map(nodes.map((n) => [n.id, n]));
  const current =
    items.get(focus) ||
    items.get(field) ||
    items.get(table.fields.find((f) => f.formula)?.id ?? "") ||
    nodes[0];
  if (!current) return null;
  const upstream = new Map(nodes.map((n) => [n.id, n.inputs]));
  const downstream = new Map<string, string[]>();
  for (const n of nodes)
    for (const id of n.inputs) {
      if (!downstream.has(id)) downstream.set(id, []);
      downstream.get(id)!.push(n.id);
    }
  return (
    <div className="dependency-explorer">
      <h3>Dependencies</h3>
      <label htmlFor="dependency-focus">Explore saved definitions</label>
      <select
        id="dependency-focus"
        value={current.id}
        onChange={(e) => setFocus(e.target.value)}
      >
        {nodes.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name}
          </option>
        ))}
      </select>
      <code>{current.detail}</code>
      {(
        [
          ["Inputs", upstream],
          ["Used by", downstream],
        ] as const
      ).map(([title, edges]) => {
        const found = trace(current.id, items, edges);
        return (
          <div key={title}>
            <h4>
              {title} · {found.length}
            </h4>
            {!found.length && (
              <p className="formula-intro">None in this table</p>
            )}
            {found.map(({ item, distance, via }) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setFocus(item.id)}
              >
                <span>{item.name}</span>
                <small>
                  {distance === 1 ? "Direct" : distance + " steps via " + via}
                </small>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
