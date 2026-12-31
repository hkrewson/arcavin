import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  registerAgent,
  rotateAgent,
  revokeAgent,
  createSource,
  configureSource,
  type AgentView,
  type SourceView,
  type EnrollmentIssued,
} from "@arcavin/api-client";
import type { Session } from "./common";

export type AdminAction =
  | { kind: "Register agent" }
  | { kind: "Rotate enrollment" | "Revoke agent"; agent: AgentView }
  | { kind: "Add connection"; agentId?: string }
  | {
      kind: "Rename connection" | "Disable connection" | "Enable connection";
      source: SourceView;
    };

export function enrolled(a?: AgentView) {
  return !!a?.enrolled_at && !a.revoked_at;
}
const looksPrivate = (name: string) =>
  /(:\/\/|password\s*=|(?:postgres(?:ql)?|mysql|sqlite):|-----begin |ave_)/i.test(
    name,
  );
export function AgentDialog({
  action,
  session,
  agents,
  sources,
  close,
  done,
  denied,
}: {
  action: AdminAction;
  session: Session;
  agents: AgentView[];
  sources: SourceView[];
  close: () => void;
  done: (message: string, connections: boolean) => void;
  denied: (e: ApiError) => void;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(true);
  const agent = "agent" in action ? action.agent : undefined;
  const source = "source" in action ? action.source : undefined;
  const [name, setName] = useState(source?.name ?? "");
  const [fingerprint, setFingerprint] = useState("");
  const [connector, setConnector] =
    useState<SourceView["connector"]>("postgresql");
  const [alias, setAlias] = useState("");
  const [agentId, setAgentId] = useState(
    action.kind === "Add connection" ? (action.agentId ?? "") : "",
  );
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<EnrollmentIssued>();
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState("");
  const [expired, setExpired] = useState(false);
  const enrollment =
    action.kind === "Register agent" || action.kind === "Rotate enrollment";
  const create = action.kind === "Add connection";
  const naming =
    create ||
    action.kind === "Rename connection" ||
    action.kind === "Register agent";
  const impacted = agent ? sources.filter((s) => s.agent_id === agent.id) : [];
  const cert = fingerprint.trim().replaceAll(":", "").toLowerCase();
  const valid =
    (!naming || !!name.trim()) &&
    (!enrollment || /^[a-f0-9]{64}$/.test(cert)) &&
    (!create || (agentId && alias.trim())) &&
    (!agent || confirm === agent.name);
  useEffect(() => {
    active.current = true;
    dialog.current?.showModal();
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!issued) return;
    const timer = setTimeout(() => {
      setIssued(undefined);
      setExpired(true);
    }, issued.expires_in_seconds * 1000);
    return () => clearTimeout(timer);
  }, [issued]);
  function dismiss() {
    if (busy) return;
    if (issued || expired)
      done(
        "Enrollment updated. Refresh to check the agent’s first poll.",
        false,
      );
    else close();
  }
  async function submit() {
    if (!valid || busy) return;
    if ((naming && looksPrivate(name)) || looksPrivate(alias)) {
      setError(
        "Use a display name and local alias only. Keep credentials and connection URLs on the agent host.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (enrollment) {
        const result = agent
          ? await rotateAgent(
              ws,
              agent.id,
              { certificate_sha256: cert, expected_version: agent.version },
              token,
            )
          : await registerAgent(
              ws,
              { name: name.trim(), certificate_sha256: cert },
              token,
            );
        if (active.current) setIssued(result);
        return;
      }
      if (agent) await revokeAgent(ws, agent, token);
      else if (create)
        await createSource(
          ws,
          {
            connector,
            agent_id: agentId,
            name: name.trim(),
            local_name: alias.trim(),
          },
          token,
        );
      else if (source)
        await configureSource(
          ws,
          source.id,
          {
            expected_version: source.version,
            enabled:
              action.kind === "Rename connection"
                ? source.enabled
                : !source.enabled,
            ...(naming ? { name: name.trim() } : {}),
          },
          token,
        );
      if (active.current)
        done(agent ? "Agent revoked." : "Connection saved.", !agent);
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        denied(e);
        return;
      }
      setError(
        e instanceof ApiError && e.status === 409
          ? "That name, alias or certificate may already be registered, or the configuration changed. Close and refresh before retrying."
          : e instanceof ApiError && e.status === 400
            ? "Check the supplied values. Use a certificate fingerprint and names only."
            : "Could not confirm the change. Close and refresh first. If the enrollment token was lost, rotate the enrollment.",
      );
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function copyToken() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopy("Copied. Clear the clipboard after transferring the token.");
    } catch {
      setCopy("Clipboard unavailable. Reveal the token to copy it manually.");
    }
  }
  return (
    <dialog
      className="studio-panel agent-dialog"
      ref={dialog}
      aria-labelledby="agent-action"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <h3 id="agent-action">
        {issued || expired ? "One-time enrollment" : action.kind}
      </h3>
      {issued ? (
        <>
          <p>
            For <strong>{agent?.name ?? name}</strong>. Place this token in the
            agent’s private enrollment file and start the agent. It expires in{" "}
            {Math.floor(issued.expires_in_seconds / 60)} minutes and cannot be
            retrieved after closing.
          </p>
          <code className="agent-secret">
            {visible ? issued.token : "••••••••••••••••"}
          </code>
          <div className="agent-actions">
            <button className="quiet" onClick={() => setVisible(!visible)}>
              {visible ? "Hide token" : "Reveal token"}
            </button>
            <button className="quiet" onClick={() => void copyToken()}>
              Copy token
            </button>
            <button className="primary" onClick={dismiss}>
              Done
            </button>
          </div>
          <p role="status">{copy}</p>
        </>
      ) : expired ? (
        <>
          <p>Token expired. Rotate enrollment to issue a new one.</p>
          <button className="quiet" onClick={dismiss}>
            Close
          </button>
        </>
      ) : (
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy}>
            {create && (
              <>
                <label>
                  Database type
                  <select
                    value={connector}
                    onChange={(e) =>
                      setConnector(e.target.value as SourceView["connector"])
                    }
                  >
                    <option value="postgresql">PostgreSQL</option>
                    <option value="mysql">MySQL</option>
                    <option value="sqlite">SQLite</option>
                  </select>
                </label>
                <p>
                  {connector === "sqlite"
                    ? "Mount the database file read-only on the agent. Use main and a single integer primary key."
                    : connector === "mysql"
                      ? "Use a SELECT-only account over verified TLS and InnoDB tables with a signed integer primary key."
                      : "Use a read-only account over verified TLS and tables with a single UUID or integer primary key."}{" "}
                  Configure allowed tables or schemas on the agent. Never paste
                  credentials here.
                </p>
                <label>
                  Enrolled agent
                  <select
                    required
                    value={agentId}
                    onChange={(e) => setAgentId(e.target.value)}
                  >
                    <option value="">Select an agent</option>
                    {agents.filter(enrolled).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {naming && (
              <label>
                {enrollment ? "Agent name" : "Connection name"}
                <input
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {create && (
              <label>
                Local source alias
                <input
                  required
                  placeholder="warehouse-source"
                  maxLength={120}
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                />
              </label>
            )}
            {agent && (
              <>
                <p>
                  {enrollment
                    ? "Rotation immediately disconnects the current identity. Use the same fingerprint to reissue a lost token or enter the replacement certificate’s fingerprint."
                    : "Revocation permanently blocks this agent."}{" "}
                  Pending and running requests will be cancelled.
                </p>
                <p>
                  Affected connections ·{" "}
                  {impacted.map((s) => s.name).join(", ") || "None"}
                </p>
              </>
            )}
            {enrollment && (
              <>
                <p>
                  Use the SHA-256 fingerprint of the agent’s signed client
                  certificate. Keep its private key on the host.
                </p>
                <label>
                  Certificate SHA-256
                  <input
                    required
                    maxLength={95}
                    value={fingerprint}
                    onChange={(e) => setFingerprint(e.target.value)}
                    placeholder="64 hexadecimal digits"
                  />
                </label>
                {agent && (
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setFingerprint(agent.certificate_sha256)}
                  >
                    Use current fingerprint
                  </button>
                )}
              </>
            )}
            {agent && (
              <label>
                Type {agent.name} to confirm
                <input
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
            )}
            {source && (
              <p>
                {source.name} · {source.local_name}.{" "}
                {action.kind === "Disable connection"
                  ? "Disabling cancels pending and running requests. Mirror schedules remain configured. Existing records are retained."
                  : action.kind === "Rename connection"
                    ? "The agent and its local alias stay the same."
                    : "The agent can resume reads for this connection."}
              </p>
            )}
            {error && (
              <p role="alert" className="data-error">
                {error}
              </p>
            )}
            <div className="agent-actions">
              <button type="button" className="quiet" onClick={dismiss}>
                Cancel
              </button>
              <button
                className={
                  action.kind === "Revoke agent" ||
                  action.kind === "Disable connection"
                    ? "agent-danger"
                    : "primary"
                }
                disabled={!valid}
              >
                {busy ? "Saving…" : action.kind}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </dialog>
  );
}
