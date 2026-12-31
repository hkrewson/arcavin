import type { RelationshipGraph } from "@arcavin/api-client";
export function GraphDiagram({
  graph,
  selection,
  onOccurrence,
  onRelationship,
}: {
  graph: RelationshipGraph;
  selection: string;
  onOccurrence: (id: string) => void;
  onRelationship: (id: string) => void;
}) {
  const minX = Math.min(0, ...graph.occurrences.map((o) => o.x)),
    minY = Math.min(0, ...graph.occurrences.map((o) => o.y));
  const point = (id: string) => {
    const o = graph.occurrences.find((o) => o.id === id);
    return { x: (o?.x ?? 0) - minX + 30, y: (o?.y ?? 0) - minY + 30 };
  };
  const width = Math.max(
      700,
      ...graph.occurrences.map((o) => o.x - minX + 280),
    ),
    height = Math.max(360, ...graph.occurrences.map((o) => o.y - minY + 150));
  return (
    <>
      <div
        className="relationship-scroll"
        tabIndex={0}
        role="region"
        aria-label="Relationship diagram; scroll to explore"
      >
        <div className="relationship-canvas" style={{ width, height }}>
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              <marker
                id="relationship-arrow"
                markerWidth="7"
                markerHeight="7"
                refX="6"
                refY="3.5"
                orient="auto"
              >
                <path d="M0,0 L7,3.5 L0,7" fill="var(--muted)" />
              </marker>
            </defs>
            {graph.relationships.map((r) => {
              const p = point(r.parent_occurrence),
                c = point(r.child_occurrence);
              const parallel = graph.relationships
                .filter(
                  (edge) =>
                    edge.parent_occurrence === r.parent_occurrence &&
                    edge.child_occurrence === r.child_occurrence,
                )
                .findIndex((edge) => edge.id === r.id);
              const bend = parallel * 55;
              return (
                <path
                  key={r.id}
                  d={`M ${p.x + 110} ${p.y + 76} C ${p.x + 110} ${p.y + 140 + bend}, ${c.x + 110} ${c.y - 60 - bend}, ${c.x + 110} ${c.y}`}
                  fill="none"
                  markerEnd="url(#relationship-arrow)"
                  stroke={selection === r.id ? "var(--accent)" : "var(--muted)"}
                  strokeWidth={selection === r.id ? 3 : 2}
                  strokeDasharray={r.kind === "platform" ? "7 5" : undefined}
                />
              );
            })}
          </svg>
          {graph.occurrences.map((o) => {
            const p = point(o.id);
            return (
              <button
                key={o.id}
                className={`occurrence-node ${selection === o.id ? "selected" : ""}`}
                style={{ left: p.x, top: p.y }}
                onClick={() => onOccurrence(o.id)}
                aria-pressed={selection === o.id}
              >
                <small>TABLE OCCURRENCE</small>
                <strong>{o.name}</strong>
                <span>
                  {
                    graph.relationships.filter(
                      (r) =>
                        r.parent_occurrence === o.id ||
                        r.child_occurrence === o.id,
                    ).length
                  }{" "}
                  relationships
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <p className="graph-legend">
        Solid line: native reference · Dashed line: platform link · Parent →
        child
      </p>
      <ul className="relationship-list" aria-label="Relationships">
        {graph.relationships.map((r) => (
          <li key={r.id}>
            <button
              className={selection === r.id ? "selected" : ""}
              aria-pressed={selection === r.id}
              onClick={() => onRelationship(r.id)}
            >
              <strong>{r.name}</strong>
              <span>
                {
                  graph.occurrences.find((o) => o.id === r.parent_occurrence)
                    ?.name
                }{" "}
                →{" "}
                {
                  graph.occurrences.find((o) => o.id === r.child_occurrence)
                    ?.name
                }
              </span>
              <small>
                {r.mirror_child_field
                  ? "Source relationship"
                  : r.kind === "native"
                    ? "Native reference"
                    : "Platform link"}{" "}
                · One to many
              </small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
