import { BatchImport } from "./BatchImport";
import {
  Destination,
  ImportFields,
  fieldProblem,
  type FieldChoice,
} from "./ImportFields";
import { SourcePreview } from "./SourcePreview";
import { SyncOptions } from "./SyncOptions";
import { useMemo, useEffect, useRef, useState } from "react";
import {
  ApiError,
  discoverSource,
  getSourceJob,
  createMirror,
} from "@arcavin/api-client";
import { TableBrowser, TableDetails } from "./TableBrowser";
import type { AgentView, SourceView, DiscoveredTable } from "@arcavin/api-client";
import { AgentAdmin } from "./AgentAdmin";
import { message, useCommands } from "./common";
import type { Session, OpenTable } from "./common";
type Props = {
  initialDataset?: string;
  connection?: string;
  session: Session;
  onUnauthorized: () => void;
  onOpenTable: OpenTable;
};
export function SourcesWorkspace(props: Props) {
  const { identity } = props.session;
  if (
    identity.role !== "owner" ||
    identity.table_ids !== null ||
    !identity.scopes.includes("workspace_manage")
  )
    return (
      <p className="permission-note">
        Workspace owner access is required to manage agents and connections.
      </p>
    );
  return (
    <AgentAdmin
      importTables={!!props.initialDataset}
      connection={props.connection}
      session={props.session}
      onUnauthorized={props.onUnauthorized}
      renderImport={(sources, initial, agents) => (
        <SourceImport
          {...props}
          sources={sources}
          agents={agents}
          initial={initial}
        />
      )}
    />
  );
}
function SourceImport({
  initialDataset,
  session,
  onUnauthorized,
  onOpenTable,
  sources,
  agents,
  initial,
}: Props & { sources: SourceView[]; agents: AgentView[]; initial: string }) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [source, setSource] = useState(initial),
    [tables, setTables] = useState<DiscoveredTable[]>([]),
    [next, setNext] = useState<DiscoveredTable["table"]>(),
    [batch, setBatch] = useState<number[]>(),
    [submitting, setSubmitting] = useState(false),
    [selected, setSelected] = useState(""),
    [dataset, setDataset] = useState(initialDataset || ws),
    [fields, setFields] = useState<FieldChoice[]>([]),
    [name, setName] = useState(""),
    [incremental, setIncremental] = useState(true),
    [interval, setInterval] = useState(""),
    [job, setJob] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [denied, setDenied] = useState(false);
  const chosen = selected === "" ? undefined : tables[Number(selected)];
  const columns = useMemo(
    () =>
      fields
        .filter((f) => f.included)
        .map(({ source, name }) => ({ source, name: name.trim() })),
    [fields],
  );
  const projected = useMemo(
    () => chosen && { ...chosen, columns: columns.map((c) => c.source) },
    [chosen, columns],
  );
  const problem = fieldProblem(fields);
  const active = useRef(true),
    command = useCommands();
  function fail(e: unknown) {
    if (!active.current) return;
    if (e instanceof ApiError && e.status === 401) onUnauthorized();
    else {
      setError(message(e));
      if (e instanceof ApiError && [403, 404].includes(e.status)) {
        setBatch(undefined);
        setTables([]);
        setJob("");
        setDenied(true);
      }
    }
  }
  useEffect(() => {
    active.current = true;
    const timer = initial ? setTimeout(() => void discover(), 0) : undefined;
    return () => {
      active.current = false;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (!job) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const expires = Date.now() + 125000;
    async function poll() {
      try {
        const result = await getSourceJob(ws, job, token);
        if (stopped) return;
        if (result.status === "complete") {
          setJob("");
          setStatus("");
          if (result.source_id !== source) {
            setError("Unexpected discovery result. Refresh and retry.");
            return;
          }
          if (result.output?.kind === "discovery") {
            const page = result.output.tables.map((t) => ({
              ...t,
              readable: t.readable || !!t.unsupported_columns?.length,
            }));
            const seen = new Set(
              tables.map((t) =>
                JSON.stringify([t.table.schema, t.table.table]),
              ),
            );
            setTables([
              ...tables,
              ...page.filter(
                (t) =>
                  !seen.has(JSON.stringify([t.table.schema, t.table.table])),
              ),
            ]);
            setNext(result.output.next_table ?? undefined);
            setStatus(
              page.length || tables.length
                ? "Source tables discovered."
                : "Connection succeeded. No tables were returned. Check the allowlist.",
            );
          } else
            setError(
              result.output?.kind === "error"
                ? {
                    source_unavailable:
                      "Connection failed. Check the host, TLS settings and database credentials on the agent.",
                    source_denied:
                      "Source access denied. Check the local alias, allowlist and read-only database permissions.",
                    unsupported_schema: "The database schema is unsupported.",
                    result_too_large:
                      "Discovery exceeded the response limit. Narrow the allowlist.",
                    query_timeout: "The database did not respond in time.",
                  }[result.output.code]
                : "Source discovery failed. Refresh and retry.",
            );
          return;
        }
        if (
          ["expired", "cancelled"].includes(result.status) ||
          Date.now() > expires
        ) {
          setJob("");
          setError(
            "Discovery did not complete. Check the agent connection and retry.",
          );
          return;
        }
        setStatus("Discovering source tables…");
      } catch (e) {
        if (!stopped) {
          fail(e);
          setJob("");
        }
        return;
      }
      if (!stopped) timer = setTimeout(poll, 1500);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job, ws, token]);
  async function discover(after?: DiscoveredTable["table"]) {
    if (!source) return;
    setBusy(true);
    setStatus("");
    setError("");
    if (!after) {
      setBatch(undefined);
      setTables([]);
      setNext(undefined);
      setSelected("");
      setFields([]);
      setDataset(initialDataset || ws);
      setName("");
    }
    try {
      const result = await command(["discover", source, after], (request_id) =>
        discoverSource(ws, source, request_id, token, after),
      );
      if (active.current) setJob(result.id);
    } catch (e) {
      fail(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function importTable(e: React.FormEvent) {
    e.preventDefault();
    const table = chosen;
    if (!table?.readable || !columns.length || problem || busy || job) return;
    setBusy(true);
    setError("");
    const body = {
      name,
      source_id: source,
      source_table: table.table,
      columns,
      dataset_id: dataset,
      incremental,
      interval_minutes: interval ? Number(interval) : null,
    };
    try {
      const result = await command(["mirror", body], (request_id) =>
        createMirror(ws, { ...body, request_id }, token),
      );
      if (active.current) onOpenTable(result.id);
    } catch (e) {
      fail(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <section className="studio-workspace" aria-label="Source imports">
      <div className="studio-toolbar">
        <div>
          <h2>Bring source data into your workspace</h2>
          <p>
            Import through a connected agent. Source credentials stay on that
            host.
          </p>
        </div>
      </div>
      {denied ? (
        <p className="permission-note">
          Source access changed. Refresh to check permissions.
        </p>
      ) : sources.length === 0 ? (
        <div className="table-empty">
          <h3>No configured sources yet.</h3>
          <p>
            Enroll an agent and register its local source configuration before
            importing. Use Agents and Connections to get started.
          </p>
        </div>
      ) : (
        <div className="studio-columns import-layout">
          <section className="studio-panel">
            <h3>Choose a source</h3>
            <label>
              Configured source
              <select
                disabled={submitting || busy || !!job}
                value={source}
                onChange={(e) => {
                  setSource(e.target.value);
                  setNext(undefined);
                  setName("");
                  setInterval("");
                  setIncremental(true);
                  setBatch(undefined);
                  setTables([]);
                  setSelected("");
                  setFields([]);
                  setDataset(initialDataset || ws);
                  setStatus("");
                  setError("");
                }}
              >
                <option value="">Choose a source</option>
                {agents.map((a) => (
                  <optgroup key={a.id} label={a.name}>
                    {sources
                      .filter((s) => s.agent_id === a.id)
                      .map((s) => (
                        <option key={s.id} value={s.id} disabled={!s.enabled}>
                          {s.name}
                          {s.enabled ? "" : " · disabled"}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button
              className="primary"
              disabled={submitting || !source || busy || !!job}
              onClick={() => void discover()}
            >
              Discover tables
            </button>
            {!error && status && <p role="status">{status}</p>}
            {job && (
              <button
                className="quiet"
                onClick={() => {
                  setJob("");
                  setStatus(
                    "Stopped waiting. The read-only discovery request may still finish.",
                  );
                }}
              >
                Stop waiting
              </button>
            )}
            {tables.length > 0 && (
              <>
                <div
                  className="batch-modes"
                  role="group"
                  aria-label="Import mode"
                >
                  <button
                    className="quiet"
                    disabled={submitting || busy || !!job}
                    aria-pressed={!batch}
                    onClick={() => setBatch(undefined)}
                  >
                    One table
                  </button>
                  <button
                    className="quiet"
                    disabled={submitting || busy || !!job}
                    aria-pressed={!!batch}
                    onClick={() => {
                      if (!batch)
                        setBatch(chosen?.readable ? [Number(selected)] : []);
                    }}
                  >
                    Multiple tables
                  </button>
                </div>
                {batch && (
                  <p role="status">
                    {batch.length} of 12 selected
                    {batch.length < 2 && " · Choose at least two tables."}
                  </p>
                )}
                <TableBrowser
                  batch={batch}
                  tables={tables}
                  selected={chosen}
                  disabled={submitting || busy || !!job}
                  more={next ? () => void discover(next) : undefined}
                  choose={(i) => {
                    if (batch) {
                      setBatch(
                        batch.includes(i)
                          ? batch.filter((n) => n !== i)
                          : [...batch, i],
                      );
                      return;
                    }
                    if (String(i) !== selected) {
                      setSelected(String(i));
                      setFields(
                        (tables[i]?.columns ?? []).map((source) => ({
                          source,
                          name: source.name,
                          blocked: !!tables[i]?.unsupported_columns?.includes(
                            source.name,
                          ),
                          included: !tables[i]?.unsupported_columns?.includes(
                            source.name,
                          ),
                        })),
                      );
                      setDataset(initialDataset || ws);
                      setName(tables[i]?.readable ? tables[i].table.table : "");
                      setInterval("");
                      setIncremental(true);
                    }
                  }}
                />
              </>
            )}
          </section>
          {batch ? (
            <BatchImport
              initialDataset={initialDataset}
              key={source}
              session={session}
              source={source}
              tables={batch.map((i) => tables[i]!)}
              fail={fail}
              open={onOpenTable}
              submitting={submitting}
              lock={setSubmitting}
              disabled={busy || !!job}
            />
          ) : (
            <form className="studio-panel" onSubmit={importTable}>
              <h3>Create a source mirror</h3>
              {chosen ? (
                <TableDetails
                  item={chosen}
                  postgres={
                    sources.find((s) => s.id === source)?.connector ===
                    "postgresql"
                  }
                />
              ) : (
                <p>Choose a table to inspect its columns and primary key.</p>
              )}
              {projected?.readable && (
                <fieldset disabled={submitting || busy || !!job}>
                  <ImportFields
                    key={selected}
                    fields={fields}
                    change={setFields}
                    problem={problem}
                  />
                  <SourcePreview
                    key={JSON.stringify([source, projected.table])}
                    item={projected}
                    session={session}
                    source={source}
                    disabled={submitting || busy || !!job}
                    fail={fail}
                  />
                </fieldset>
              )}
              <fieldset disabled={!chosen?.readable || busy || !!job}>
                <label>
                  Mirror name
                  <input
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                {chosen?.readable && (
                  <Destination
                    session={session}
                    value={dataset}
                    change={setDataset}
                  />
                )}
                <SyncOptions
                  label="Sync interval in minutes"
                  incremental={incremental}
                  setIncremental={setIncremental}
                  interval={interval}
                  setInterval={setInterval}
                />
                <p>
                  Complete snapshots are limited to 1,000 rows and 512 KiB.
                  Source fields are read only; local fields remain editable.
                </p>
                <button
                  className="primary"
                  disabled={
                    selected === "" ||
                    !!problem ||
                    !columns.length ||
                    !name.trim() ||
                    !identity.scopes.includes("table_schema") ||
                    !identity.scopes.includes("table_read")
                  }
                >
                  Create mirror
                </button>
              </fieldset>
              <p className="subtle">
                After creation, choose Sync now in the table to import the first
                snapshot.
              </p>
            </form>
          )}
        </div>
      )}
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
