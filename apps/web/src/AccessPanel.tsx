import { ActiveSessions } from "./ActiveSessions";
import { Brand } from "./Brand";
import { AccountForm } from "./AccountForms";
import { loadSection } from "./loadSection";
import { studioRequest, studioSession } from "@arcavin/api-client";
import {
  useRef,
  useState,
  useEffect,
  useImperativeHandle,
  type Ref,
} from "react";
import type { FormEvent } from "react";
import {
  ApiError,
  getIdentity,
  getWorkspace,
  renameWorkspace,
} from "@arcavin/api-client";
import type { IdentityView, WorkspaceView } from "@arcavin/api-client";

const People = loadSection(() => import("./People").then((m) => m.People));

export function AccessPanel({
  section,
  logout,
  onLogoutFailure,
  onSession,
  resume,
}: {
  section: string;
  logout: Ref<() => void>;
  onLogoutFailure: () => void;
  resume: boolean;
  onSession: (
    session: {
      token: string;
      identity: IdentityView;
      workspace?: string;
    } | null,
  ) => void;
}) {
  const visible = section === "people";
  // Once opened, keep invitation codes and in-progress account actions mounted across section changes.
  const [visited, setVisited] = useState(visible);
  useEffect(() => {
    if (visible) setVisited(true);
  }, [visible]);
  const token = useRef("");
  const request = useRef<AbortController | null>(null);
  const epoch = useRef(0);
  const [checking, setChecking] = useState(resume);
  const [draft, setDraft] = useState("");
  const [identity, setIdentity] = useState<IdentityView | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  useEffect(
    () => () => {
      epoch.current++;
      request.current?.abort();
      token.current = "";
    },
    [],
  );
  useEffect(() => {
    const current = epoch.current;
    if (resume)
      void studioSession("session")
        .then((key) => {
          if (current === epoch.current)
            return connect(undefined, key).finally(() => setChecking(false));
        })
        .catch(() => {
          if (current === epoch.current) setChecking(false);
        });
  }, [resume]);
  const [editing, setEditing] = useState(false);
  useImperativeHandle(logout, () => () => {
    if (!busy) void disconnect();
    else onLogoutFailure();
  });
  const browser = token.current.startsWith("session:");
  async function disconnect() {
    if (browser) {
      setBusy(true);
      try {
        await studioRequest("logout", token.current, {});
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) {
          setBusy(false);
          onLogoutFailure();
          setFailure(
            "Sign out was not confirmed. Check your connection and try again.",
          );
          return;
        }
      }
    }
    epoch.current++;
    request.current?.abort();
    token.current = "";
    setDraft("");
    setEditing(false);
    setVisited(false);
    setIdentity(null);
    setWorkspace(null);
    onSession(null);
    setName("");
    setBusy(false);
    setFailure("");
    setNotice(
      browser
        ? "Signed out."
        : "Disconnected. The token has been cleared from this page.",
    );
  }
  async function connect(event?: FormEvent, handle?: string) {
    event?.preventDefault();
    const candidate = handle || token.current || draft.trim();
    if (!candidate) return;
    const generation = ++epoch.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 5000);
    setBusy(true);
    setNotice("");
    setFailure("");
    setDraft("");
    try {
      const person = await getIdentity(candidate, controller.signal);
      const space = person.scopes.includes("workspace_read")
        ? await getWorkspace(person.workspace_id, candidate, controller.signal)
        : null;
      if (epoch.current !== generation) return;
      token.current = candidate;
      onSession({ token: candidate, identity: person, workspace: space?.name });
      setIdentity(person);
      setWorkspace(space);
      setName(space?.name ?? "");
      setNotice("Access confirmed by the server.");
    } catch (error) {
      if (epoch.current !== generation) return;
      if (error instanceof ApiError && error.status === 401) {
        token.current = "";
        onSession(null);
        setIdentity(null);
        setWorkspace(null);
        setName("");
      }
      setFailure(
        error instanceof ApiError
          ? error.message
          : "Could not confirm access. Check the connection and try again.",
      );
    } finally {
      window.clearTimeout(timer);
      if (epoch.current === generation) setBusy(false);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!workspace) return;
    const generation = ++epoch.current;
    setBusy(true);
    setNotice("");
    setFailure("");
    try {
      const updated = await renameWorkspace(
        workspace.id,
        name,
        workspace.version,
        token.current,
      );
      if (epoch.current !== generation) return;
      if (identity)
        onSession({ token: token.current, identity, workspace: updated.name });
      setWorkspace(updated);
      setName(updated.name);
      setNotice("Workspace name saved.");
    } catch (error) {
      if (epoch.current !== generation) return;
      if (error instanceof ApiError && error.status === 401) {
        token.current = "";
        onSession(null);
        setIdentity(null);
        setWorkspace(null);
        setName("");
      }
      setFailure(
        error instanceof ApiError
          ? error.message
          : "Could not save the workspace.",
      );
    } finally {
      if (epoch.current === generation) setBusy(false);
    }
  }
  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identity || !browser || busy) return;
    const display_name = String(
      new FormData(event.currentTarget).get("display_name") ?? "",
    ).trim();
    if (!display_name) {
      setFailure("Enter a display name.");
      return;
    }
    const run = ++epoch.current;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      await studioRequest("profile", token.current, {
        display_name,
        expected_name: identity.display_name,
      });
      if (epoch.current !== run) return;
      const next = { ...identity, display_name };
      setIdentity(next);
      onSession({
        token: token.current,
        identity: next,
        workspace: workspace?.name,
      });
      setEditing(false);
      setNotice("Display name saved.");
    } catch (e) {
      if (epoch.current !== run) return;
      if (e instanceof ApiError && e.status === 401) {
        onSession(null);
        setIdentity(null);
        token.current = "";
        setWorkspace(null);
        setEditing(false);
      }
      setFailure(
        e instanceof ApiError && e.status === 409
          ? "Your name changed elsewhere. Refresh access before editing again."
          : "Could not save your display name. Refresh access and try again.",
      );
    } finally {
      if (epoch.current === run) setBusy(false);
    }
  }
  const canManage =
    identity?.role === "owner" &&
    identity.scopes.includes("workspace_manage") &&
    identity.table_ids === null;
  if (checking) return <p role="status">Checking your session…</p>;
  return (
    <section className="access-panel" aria-labelledby="access-title">
      {identity ? (
        <>
          <h2 id="access-title">
            {section === "settings" ? (
              "Workspace details"
            ) : visible ? (
              "Manage access"
            ) : (
              <>Welcome, {identity.display_name}.</>
            )}
          </h2>
        </>
      ) : (
        <>
          <div className="login-brand">
            <Brand />
          </div>
          <h1 id="access-title">Welcome to Arcavin Studio</h1>
        </>
      )}
      {!identity ? (
        <>
          <AccountForm
            disabled={busy}
            onReady={(key) => void connect(undefined, key)}
          />
          {import.meta.env.DEV && (
            <details className="token-option">
              <summary>Use an API token</summary>
              <form onSubmit={connect}>
                <label htmlFor="access-token">Access token</label>
                <input
                  id="access-token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  required
                  maxLength={256}
                />
                <p className="access-hint">
                  Kept only in memory. Reloading or disconnecting clears your
                  access.
                </p>
                <button className="primary" disabled={busy || !draft.trim()}>
                  {busy ? "Connecting…" : "Connect"}
                </button>
              </form>
            </details>
          )}
        </>
      ) : (
        <>
          <div hidden={section !== "profile"}>
            {browser &&
              (editing ? (
                <form onSubmit={rename}>
                  <label htmlFor="profile-name">Display name</label>
                  <div className="access-edit">
                    <input
                      autoFocus
                      id="profile-name"
                      name="display_name"
                      required
                      maxLength={120}
                      defaultValue={identity.display_name}
                    />
                    <button className="primary" disabled={busy}>
                      Save name
                    </button>
                    <button
                      className="text-button"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  Edit name
                </button>
              ))}
            <div className="access-badges">
              <span>
                {identity.role === "viewer" ? "Read only" : identity.role}
              </span>
              <span>{identity.kind}</span>
            </div>
            <dl>
              <div>
                <dt>Workspace</dt>
                <dd>
                  {workspace?.name ?? "Not included in this token’s scope"}
                </dd>
              </div>
              <div>
                <dt>{browser ? "Session expires" : "Token expires"}</dt>
                <dd>{new Date(identity.expires_at).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Scope</dt>
                <dd>
                  {identity.table_ids
                    ? `${identity.table_ids.length} selected tables`
                    : "Workspace — limited by role and permissions"}
                </dd>
              </div>
            </dl>
          </div>
          <div hidden={section !== "settings"}>
            {workspace &&
              (canManage ? (
                <form onSubmit={save}>
                  <label htmlFor="workspace-name">Workspace name</label>
                  <div className="access-edit">
                    <input
                      id="workspace-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      maxLength={120}
                      required
                    />
                    <button className="primary" disabled={busy || !name.trim()}>
                      Save name
                    </button>
                  </div>
                </form>
              ) : (
                <p className="permission-note">
                  Your current access does not allow workspace settings changes.
                </p>
              ))}
          </div>
          <div hidden={section !== "profile" && section !== "settings"}>
            <div className="access-actions">
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void connect()}
              >
                Refresh access
              </button>
            </div>
            {browser && section === "profile" && (
              <details className="password-change">
                <summary>Change password</summary>
                <AccountForm
                  key={token.current}
                  token={token.current}
                  disabled={busy}
                  onReady={(key) => void connect(undefined, key)}
                />
              </details>
            )}
            {browser && section === "profile" && (
              <ActiveSessions key={token.current} token={token.current} />
            )}
          </div>
          <div hidden={!visible}>
            {(visible || visited) && browser && canManage && workspace && (
              <People
                key={token.current}
                token={token.current}
                ws={workspace.id}
              />
            )}
          </div>
        </>
      )}
      {failure && (
        <p role="alert" className="access-error">
          {failure}
        </p>
      )}
      {notice && (!visible || !identity) && (
        <p role="status" className="access-notice">
          {notice}
        </p>
      )}
    </section>
  );
}
