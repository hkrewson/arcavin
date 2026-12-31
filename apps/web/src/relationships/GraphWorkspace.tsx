import { RelationshipBrowser } from "./RelationshipBrowser";
import type { RelationshipTool } from "./RelationshipPanel";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  getRelationshipGraph,
  listTables,
  getTable,
  getPermissions,
} from "@arcavin/api-client";
import type {
  RelationshipGraph,
  TableView,
  ManagedTable,
  PermissionsView,
} from "@arcavin/api-client";
import { GraphDiagram } from "./GraphDiagram";
import { RelationshipBuilder } from "./RelationshipBuilder";
import { OccurrenceEditor } from "./OccurrenceEditor";
import { message } from "./common";
import type { Session, OpenTable } from "./common";
export function GraphWorkspace({
  session,
  onUnauthorized,
  onOpenTable,
  initialDiagram,
  manage,
}: {
  session: Session;
  onUnauthorized: () => void;
  onOpenTable: OpenTable;
  initialDiagram?: string;
  manage: (tool: RelationshipTool) => void;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [graph, setGraph] = useState<RelationshipGraph>({
      occurrences: [],
      relationships: [],
    }),
    [tables, setTables] = useState<TableView[]>([]),
    [selection, setSelection] = useState(""),
    [mode, setMode] = useState<
      "inspect" | "occurrence" | "relationship" | "edit"
    >("inspect"),
    [epoch, setEpoch] = useState(0),
    [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [live, setLive] = useState("Connecting graph updates…");
  const [detail, setDetail] = useState<{
    table: ManagedTable;
    rights: PermissionsView;
  } | null>(null);
  const request = useRef(0),
    mounted = useRef(true);
  const canSchema =
    identity.role === "owner" &&
    identity.scopes.includes("table_schema") &&
    identity.scopes.includes("table_read");
  async function load() {
    const run = ++request.current;
    try {
      const [g, t] = await Promise.all([
        getRelationshipGraph(ws, token),
        listTables(ws, token),
      ]);
      if (!mounted.current || run !== request.current) return;
      setGraph(g);
      setTables(t);
      setLive("Graph updates connected");
      setError("");
    } catch (e) {
      if (!mounted.current || run !== request.current) return;
      if (e instanceof ApiError && e.status === 401) {
        onUnauthorized();
        return;
      }
      if (e instanceof ApiError && [403, 404].includes(e.status)) {
        setGraph({ occurrences: [], relationships: [] });
        setDetail(null);
        setMode("inspect");
      }
      setError(message(e));
      setLive("Graph updates interrupted. Displayed data may be out of date.");
    } finally {
      if (mounted.current && run === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await load();
      if (!stopped) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      stopped = true;
      mounted.current = false;
      request.current++;
      clearTimeout(timer);
    };
  }, [ws, token]);
  const occurrence = graph.occurrences.find((o) => o.id === selection),
    relation = graph.relationships.find((r) => r.id === selection);
  useEffect(() => {
    let stopped = false;
    if (!occurrence) {
      setDetail(null);
      return;
    }
    setDetail((old) => (old?.table.id === occurrence.table_id ? old : null));
    Promise.all([
      getTable(ws, occurrence.table_id, token),
      getPermissions(ws, occurrence.table_id, token),
    ])
      .then(([table, rights]) => {
        if (!stopped) setDetail({ table, rights });
      })
      .catch((e) => {
        if (!stopped) {
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
          else {
            setDetail(null);
            setError(message(e));
          }
        }
      });
    return () => {
      stopped = true;
    };
  }, [selection, graph, ws, token]);
  const shownIds = new Set(
    graph.occurrences
      .filter(
        (o) => !search || o.name.toLowerCase().includes(search.toLowerCase()),
      )
      .map((o) => o.id),
  );
  const visible = {
    occurrences: graph.occurrences.filter((o) => shownIds.has(o.id)),
    relationships: graph.relationships.filter(
      (r) =>
        shownIds.has(r.parent_occurrence) && shownIds.has(r.child_occurrence),
    ),
  };
  function select(id: string) {
    setSelection(id);
    setMode("inspect");
    setNotice("");
  }
  function saved(id?: string) {
    if (id) setSelection(id);
    setMode("inspect");
    setEpoch((v) => v + 1);
    setNotice("Graph changes saved.");
    void load();
  }
  const [advanced, showAdvanced] = useState(false);
  if (!advanced)
    return (
      <RelationshipBrowser
        {...{
          session,
          graph,
          tables,
          canSchema,
          loading,
          error,
          live,
          initialDiagram,
          manage,
        }}
        reload={load}
        advanced={() => showAdvanced(true)}
        unauthorized={onUnauthorized}
      />
    );
  return (
    <section className="studio-workspace" aria-label="Live relationship graph">
      <div className="studio-toolbar">
        <div>
          <h2>Relationships</h2>
          <p>
            {graph.occurrences.length} occurrences ·{" "}
            {graph.relationships.length} relationships
          </p>
        </div>
        <div className="toolbar-actions">
          <button
            className="quiet"
            onClick={() => {
              select("");
              showAdvanced(false);
            }}
          >
            Back to relationships
          </button>
          <button className="quiet" onClick={() => void load()}>
            Reload graph
          </button>
          {canSchema && (
            <>
              <button
                className="quiet"
                onClick={() => {
                  setMode("occurrence");
                  setEpoch((v) => v + 1);
                }}
              >
                Add table occurrence
              </button>
              <button
                className="primary"
                disabled={graph.occurrences.length < 2}
                onClick={() => setMode("relationship")}
              >
                New relationship
              </button>
            </>
          )}
        </div>
      </div>
      <p className="live-table-status" role="status">
        {live}
      </p>
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="data-notice" role="status">
          {notice}
        </p>
      )}
      {loading ? (
        <p role="status">Loading relationships…</p>
      ) : (
        <div className="studio-columns">
          <div className="graph-main">
            <label className="graph-search">
              Find occurrences
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by occurrence name"
              />
            </label>
            {graph.occurrences.length === 0 ? (
              <div className="table-empty">
                <h3>No table occurrences yet.</h3>
                <p>
                  {canSchema
                    ? "Add an existing table to begin shaping your graph."
                    : "No occurrences are available with your current access."}
                </p>
              </div>
            ) : visible.occurrences.length === 0 ? (
              <p>No occurrences match this search.</p>
            ) : (
              <GraphDiagram
                graph={visible}
                selection={selection}
                onOccurrence={select}
                onRelationship={select}
              />
            )}
            {graph.occurrences.length > 0 &&
              graph.relationships.length === 0 && (
                <p className="permission-note">
                  No relationships yet. Add a second occurrence, then choose New
                  relationship.
                </p>
              )}
          </div>
          <div className="graph-inspector">
            {mode === "occurrence" && canSchema ? (
              <OccurrenceEditor
                key={"new" + epoch}
                session={session}
                tables={tables}
                suggestedX={40 + graph.occurrences.length * 300}
                onSaved={saved}
                onClose={() => setMode("inspect")}
                onUnauthorized={onUnauthorized}
              />
            ) : mode === "relationship" && canSchema ? (
              <RelationshipBuilder
                session={session}
                graph={graph}
                onSaved={() => saved()}
                onClose={() => setMode("inspect")}
                onUnauthorized={onUnauthorized}
              />
            ) : mode === "edit" && occurrence && detail?.rights.schema ? (
              <OccurrenceEditor
                key={occurrence.id + epoch}
                session={session}
                occurrence={occurrence}
                tables={tables}
                suggestedX={0}
                onSaved={saved}
                onClose={() => setMode("inspect")}
                onUnauthorized={onUnauthorized}
              />
            ) : relation ? (
              <section className="studio-panel">
                <p className="eyebrow">SELECTED RELATIONSHIP</p>
                <h3>{relation.name}</h3>
                <p>
                  {
                    graph.occurrences.find(
                      (o) => o.id === relation.parent_occurrence,
                    )?.name
                  }{" "}
                  →{" "}
                  {
                    graph.occurrences.find(
                      (o) => o.id === relation.child_occurrence,
                    )?.name
                  }
                </p>
                <p>
                  {relation.mirror_child_field
                    ? "Source relationship · Read only"
                    : relation.kind === "native"
                      ? "Native database reference"
                      : "Platform-owned link"}{" "}
                  · One to many
                </p>
                <p>
                  Each child has at most one parent in this relationship. Linked
                  records cannot be deleted until their references are removed.
                </p>
                <div className="panel-actions">
                  <button
                    className="quiet"
                    onClick={() => onOpenTable(relation.parent_table)}
                  >
                    Open parent table
                  </button>
                  <button
                    className="quiet"
                    onClick={() => onOpenTable(relation.child_table)}
                  >
                    Open child table
                  </button>
                </div>
                <p className="subtle">
                  Open a record to explore its related records.
                </p>
              </section>
            ) : occurrence ? (
              <section className="studio-panel">
                <p className="eyebrow">TABLE OCCURRENCE</p>
                <h3>{occurrence.name}</h3>
                {detail ? (
                  <>
                    <p>Table: {detail.table.name}</p>
                    <p>
                      {detail.table.mirror
                        ? `Source mirror · ${detail.table.mirror.state.replaceAll("_", " ")}`
                        : "Managed table"}{" "}
                      · {detail.table.fields.length} fields
                    </p>
                    <p className="subtle">
                      This occurrence shares the table’s records.
                    </p>
                    <ul className="field-summary">
                      <li>Record ID · unique parent key</li>
                      {detail.table.fields.map((f) => (
                        <li key={f.id}>
                          {f.name}{" "}
                          <span>
                            {f.kind.replaceAll("_", " ")}
                            {f.source_column ? " · source owned" : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="panel-actions">
                      <button
                        className="primary"
                        onClick={() => onOpenTable(occurrence.table_id)}
                      >
                        Open table
                      </button>
                      {detail.rights.schema && (
                        <button
                          className="quiet"
                          onClick={() => {
                            setMode("edit");
                            setEpoch((v) => v + 1);
                          }}
                        >
                          Edit name and position
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p role="status">Loading table details…</p>
                )}
              </section>
            ) : (
              <section className="studio-panel">
                <h3>Explore your model</h3>
                <p>
                  Select an occurrence or a relationship to inspect its role and
                  open its records.
                </p>
                {!canSchema && (
                  <p className="permission-note">
                    You can explore the graph. Schema access is required to
                    create relationships.
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
