import { Destinations } from "./Destinations";
import { useEffect, useState, useRef } from "react";
import {
  ApiError,
  listAgents,
  listSources,
  type AgentView,
  type SourceView,
} from "@arcavin/api-client";

import type { Session } from "./common";
import { AgentDialog, enrolled, type AdminAction } from "./AgentDialog";
import "./agents.css";

function state(a: AgentView) {
  if (a.revoked_at) return "Revoked";
  if (!a.enrolled_at)
    return a.enrollment_expires_at &&
      Date.parse(a.enrollment_expires_at) <= Date.now()
      ? "Token expired"
      : "Awaiting enrollment";
  return a.last_seen_at && Date.now() - Date.parse(a.last_seen_at) < 60000
    ? "Recent poll"
    : "No recent poll";
}

export function AgentAdmin({
  importTables,
  connection,
  session,
  onUnauthorized,
  renderImport,
}: {
  session: Session;
  importTables?: boolean;
  connection?: string;
  onUnauthorized: () => void;

  renderImport: (
    sources: SourceView[],
    initial: string,
    agents: AgentView[],
  ) => React.ReactNode;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [sources, setSources] = useState<SourceView[]>([]);
  const [tab, setTab] = useState(
    importTables ? "Import tables" : "Connections",
  );
  const [action, setAction] = useState<AdminAction>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [scope, setScope] = useState("");
  const [host, setHost] = useState("");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [initial, setInitial] = useState("");
  const [denied, setDenied] = useState(false);
  const seq = useRef(0);
  const preset = useRef(connection);
  function fail(e: unknown) {
    if (e instanceof ApiError && e.status === 401) {
      onUnauthorized();
      return;
    }
    if (e instanceof ApiError && e.status === 403) {
      setDenied(true);
      setAgents([]);
      setSources([]);
      setAction(undefined);
    }
    setError(
      "Could not load agent and connection details. Check your access and refresh.",
    );
  }
  async function refresh(background = false) {
    const run = ++seq.current;
    if (!background) setLoading(true);
    setError("");
    try {
      const [a, s] = await Promise.all([
        listAgents(ws, token),
        listSources(ws, token),
      ]);
      if (run !== seq.current) return;
      setAgents(a);
      setSources(s);
      if (preset.current) {
        const current = s.find((v) => v.id === preset.current);
        if (current) setFilter(current.name);
        else setError("The connection is unavailable.");
        preset.current = undefined;
      }
      setDenied(false);
    } catch (e) {
      if (run === seq.current) fail(e);
    } finally {
      if (run === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      seq.current++;
    };
  }, [token, ws]);
  useEffect(() => {
    if (tab !== "Connections" || action || denied || loading) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [tab, action, denied, loading, token, ws]);
  function navigate(name: string, id = "") {
    setInitial(id);
    setHost("");
    setScope("");
    setFilter("");
    setTab(name);
    setStatus("");
  }
  const byId = new Map(agents.map((a) => [a.id, a]));
  const usable = sources.map((s) => ({
    ...s,
    enabled: s.enabled && enrolled(byId.get(s.agent_id)),
  }));
  const term = filter.trim().toLowerCase();
  const connections = sources.filter(
    (s) =>
      (!host || s.agent_id === host) &&
      (!scope ||
        (scope === "disabled"
          ? !s.enabled
          : scope === "enabled"
            ? s.enabled
            : scope === "attention"
              ? s.registration === "changed" ||
                s.registration === "missing" ||
                (s.enabled &&
                  (!byId.get(s.agent_id) ||
                    state(byId.get(s.agent_id)!) !== "Recent poll"))
              : s.connector === scope)) &&
      [s.name, s.local_name, s.connector, byId.get(s.agent_id)?.name].some(
        (v) => v?.toLowerCase().includes(term),
      ),
  );
  const matching = agents.filter(
    (a) =>
      (!scope || state(a) === scope) && a.name.toLowerCase().includes(term),
  );
  const agentTab = tab === "Agents";
  return (
    <div className="agent-admin">
      <div className="agent-nav">
        {[
          "Connections",
          "Agents",
          ...(identity.scopes.includes("table_write") &&
          identity.scopes.includes("table_schema") &&
          identity.scopes.includes("table_read")
            ? ["Destinations"]
            : []),
          "Import tables",
        ].map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => navigate(name)}
          >
            {name}
          </button>
        ))}
        <button
          className="quiet"
          disabled={loading}
          onClick={() => {
            setInitial("");
            setStatus("");
            void refresh();
          }}
        >
          Refresh
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status">Loading connections…</p>
      ) : denied || error ? null : tab === "Destinations" ? (
        <Destinations session={session} onUnauthorized={onUnauthorized} />
      ) : tab === "Import tables" ? (
        renderImport(usable, initial, agents)
      ) : (
        <>
          <div className="studio-toolbar">
            <div>
              <h2>{agentTab ? "Agent identities" : "Database connections"}</h2>
              <p>
                {agentTab
                  ? "Recent poll means the agent contacted the gateway within the last minute. Refresh to update."
                  : "Connect through an enrolled agent. Database credentials stay on its host."}
              </p>
            </div>
            {agentTab ? (
              <button
                className="primary"
                onClick={() => setAction({ kind: "Register agent" })}
              >
                Register agent
              </button>
            ) : agents.some(enrolled) ? (
              <button
                className="primary"
                onClick={() => setAction({ kind: "Add connection" })}
              >
                Add connection
              </button>
            ) : (
              <button className="primary" onClick={() => navigate("Agents")}>
                Manage agents
              </button>
            )}
          </div>
          <div className="source-tools">
            <input
              className="agent-search"
              type="search"
              aria-label="Search agents and connections"
              placeholder={
                agentTab
                  ? "Search agents"
                  : "Search connections, aliases or agents"
              }
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {!agentTab && (
              <select
                aria-label="Filter by agent"
                value={host}
                onChange={(e) => setHost(e.target.value)}
              >
                <option value="">All agents</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label={agentTab ? "Agent status" : "Connection filter"}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="">
                {agentTab ? "All statuses" : "All connections"}
              </option>
              {agentTab
                ? [
                    "Recent poll",
                    "No recent poll",
                    "Awaiting enrollment",
                    "Token expired",
                    "Revoked",
                  ].map((x) => <option key={x}>{x}</option>)
                : Object.entries({
                    enabled: "Enabled",
                    disabled: "Disabled",
                    attention: "No recent agent poll",
                    postgresql: "PostgreSQL",
                    mysql: "MySQL",
                    sqlite: "SQLite",
                  }).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
            </select>
            <span>
              {agentTab ? matching.length : connections.length} of{" "}
              {agentTab ? agents.length : sources.length}{" "}
              {agentTab ? "agents" : "connections"}
            </span>
          </div>
          {agentTab
            ? matching.map((a) => (
                <article
                  aria-label={a.name}
                  key={a.id}
                  className="studio-panel agent-row"
                >
                  <div>
                    <h3>{a.name}</h3>
                    <span
                      className="agent-state"
                      data-recent={state(a) === "Recent poll"}
                    >
                      {state(a)}
                    </span>
                    <p>
                      {a.revoked_at
                        ? "Revoked " + new Date(a.revoked_at).toLocaleString()
                        : a.enrolled_at
                          ? "Last contact · " +
                            (a.last_seen_at
                              ? new Date(a.last_seen_at).toLocaleString()
                              : "Unknown")
                          : a.enrollment_expires_at
                            ? "Token expiry · " +
                              new Date(a.enrollment_expires_at).toLocaleString()
                            : "Awaiting a certificate"}
                    </p>
                    <details>
                      <summary>Identity and connections</summary>
                      <p>Agent ID · {a.id}</p>
                      <p>Certificate SHA-256</p>
                      <code>{a.certificate_sha256}</code>
                      <p>
                        Connections ·{" "}
                        {sources
                          .filter((s) => s.agent_id === a.id)
                          .map((s) => s.name)
                          .join(", ") || "None"}
                      </p>
                    </details>
                  </div>
                  {!a.revoked_at && (
                    <div className="agent-actions">
                      <button
                        className="quiet"
                        onClick={() => {
                          navigate("Connections");
                          setHost(a.id);
                        }}
                      >
                        View connections
                      </button>
                      {enrolled(a) && (
                        <button
                          className="quiet"
                          onClick={() =>
                            setAction({ kind: "Add connection", agentId: a.id })
                          }
                        >
                          Add connection
                        </button>
                      )}
                      <button
                        className="quiet"
                        onClick={() =>
                          setAction({ kind: "Rotate enrollment", agent: a })
                        }
                      >
                        Rotate enrollment
                      </button>
                      <button
                        className="agent-remove"
                        onClick={() =>
                          setAction({ kind: "Revoke agent", agent: a })
                        }
                      >
                        Revoke agent
                      </button>
                    </div>
                  )}
                </article>
              ))
            : connections.map((s) => {
                const a = byId.get(s.agent_id);
                const available = enrolled(a);
                const paused =
                  s.registration === "missing" || s.registration === "changed";
                return (
                  <article
                    className="studio-panel agent-row"
                    aria-label={s.name}
                    key={s.id}
                  >
                    <div>
                      <h3>{s.name}</h3>
                      <span
                        className="agent-state"
                        data-recent={
                          s.enabled && !!a && state(a) === "Recent poll"
                        }
                      >
                        {s.registration === "missing"
                          ? "Removed from agent"
                          : s.registration === "changed"
                            ? "Destination changed"
                            : !s.enabled
                              ? "Disabled"
                              : available
                                ? "Enabled"
                                : "Agent unavailable"}
                      </span>
                      <p>
                        {
                          {
                            postgresql: "PostgreSQL",
                            mysql: "MySQL",
                            sqlite: "SQLite",
                          }[s.connector]
                        }{" "}
                        · {a?.name ?? "Unknown agent"} ·{" "}
                        {a ? state(a) : "Unavailable"}
                      </p>
                      <p>
                        {s.registration &&
                          s.registration !== "manual" &&
                          "Agent configured · "}
                        Local alias · <code>{s.local_name}</code>
                      </p>
                      {paused && (
                        <p>
                          Existing mirrors are paused. Restore the original
                          destination and enable this connection, or use a new
                          alias for a different database.
                        </p>
                      )}
                    </div>
                    <div className="agent-actions">
                      <button
                        className="quiet"
                        disabled={!available && s.enabled}
                        onClick={() =>
                          setAction({ kind: "Rename connection", source: s })
                        }
                      >
                        Rename
                      </button>
                      <button
                        className="quiet"
                        disabled={paused || (!available && !s.enabled)}
                        onClick={() =>
                          setAction({
                            kind: s.enabled
                              ? "Disable connection"
                              : "Enable connection",
                            source: s,
                          })
                        }
                      >
                        {s.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        className="primary"
                        disabled={!available || !s.enabled}
                        onClick={() => navigate("Import tables", s.id)}
                      >
                        Test connection
                      </button>
                    </div>
                  </article>
                );
              })}
          {!(agentTab ? matching.length : connections.length) && (
            <p>
              {term || scope || host
                ? "No matching results."
                : agentTab
                  ? "Register a signed client certificate to enroll your first agent."
                  : "No connections yet. Enroll an agent and register a local database alias."}
            </p>
          )}
          <details className="studio-panel">
            <summary>Host setup</summary>
            <ol>
              <li>
                Install the signed client identity and gateway CA on the host.
                Verify the client certificate’s SHA-256 fingerprint before
                registering it.
              </li>
              <li>
                Store the one-time token in the file configured by{" "}
                <code>enrollment_file</code>. Restrict access to the agent
                operator and start the agent.
              </li>
              <li>
                Configure a read-only database connection or file and an
                explicit table or schema allowlist on that host. For automatic
                registration, set <code>ARCAVIN_AUTO_REGISTER_SOURCES=true</code>{" "}
                and define sources in the agent environment. Recreate the agent
                after environment changes.
              </li>
              <li>
                Refresh Connections to see sources advertised by the agent. For
                manual sources, add the matching local alias. Test connection
                runs read-only discovery.
              </li>
            </ol>
          </details>
        </>
      )}
      {action && (
        <AgentDialog
          action={action}
          agents={agents}
          sources={sources}
          session={session}
          denied={fail}
          close={() => setAction(undefined)}
          done={(msg, connections) => {
            setAction(undefined);
            if (connections) navigate("Connections");
            setStatus(msg);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
