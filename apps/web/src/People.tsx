import { Permissions } from "./Permissions";
import { useEffect, useState, type FormEvent } from "react";
import {
  listTables,
  changeAccess,
  directory,
  type Directory,
  studioRequest,
  type UserCommand,
  type StudioUser,
} from "@arcavin/api-client";
import { Username } from "./AccountForms";
export function People({ token, ws }: { token: string; ws: string }) {
  const [data, setData] = useState<Directory | null>(null);
  const [users, setUsers] = useState<StudioUser[]>([]),
    [tables, setTables] = useState<Awaited<ReturnType<typeof listTables>>>([]);
  const [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [groups, setGroups] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const visible = users.filter(
    (u) =>
      [u.name, u.username, u.role].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase()),
      ) &&
      (!status ||
        status ===
          (u.disabled ? "suspended" : u.configured ? "active" : "pending")),
  );
  async function load() {
    const [people, list, acl] = await Promise.all([
      studioRequest<StudioUser[]>("users", token),
      listTables(ws, token),
      directory(ws, token),
    ]);
    setUsers(people);
    setTables(list);
    setData(acl);
  }
  useEffect(() => {
    void load().catch(() => setError("Could not load the user directory."));
  }, [token, ws]);
  async function apply(change: UserCommand | (() => Promise<void>)) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCode("");
    try {
      if (typeof change === "function") await change();
      else {
        const result = await studioRequest<{ code?: string }>(
          "users",
          token,
          change,
        );
        setCode(result.code ?? "");
      }
      setNotice("Changes saved.");
      await load();
    } catch {
      setError(
        "Could not confirm the change. Refresh before retrying. Usernames must be unique.",
      );
    } finally {
      setBusy(false);
    }
  }
  function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void apply({
      operation: "invite",
      username: String(data.get("username")),
      role: data.get("role") === "editor" ? "editor" : "viewer",
    });
  }
  function confirmAction(command: UserCommand, message: string) {
    if (window.confirm(message)) void apply(command);
  }
  return (
    <section className="people">
      <h3>People &amp; permissions</h3>
      <div className="account-tabs" role="group" aria-label="Manage access">
        <button
          aria-pressed={!groups}
          disabled={busy || !!code}
          onClick={() => setGroups(false)}
        >
          Accounts
        </button>
        <button
          aria-pressed={groups}
          disabled={busy || !!code}
          onClick={() => setGroups(true)}
        >
          Groups and rules
        </button>
      </div>
      {!groups && (
        <>
          <p>
            New users start with no table access. Viewers can read granted
            tables. Editors can also edit records where allowed.
          </p>
          <form onSubmit={invite} className="invite">
            <Username />
            <label>
              Role
              <select name="role">
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
            </label>
            <button disabled={busy || !!code} className="primary">
              Create invitation
            </button>
          </form>
        </>
      )}
      {error && (
        <p className="access-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {code && (
        <div className="permission-note">
          <strong>One-time code · valid for 30 minutes</strong>
          <p>
            Share privately with the intended user. They’ll need their username
            and this code under Set up or recover.
          </p>
          <input
            readOnly
            aria-label="Invitation or recovery code"
            value={code}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button className="text-button" onClick={() => setCode("")}>
            Dismiss code
          </button>
        </div>
      )}
      <fieldset disabled={busy || !!code}>
        {groups && data && (
          <Permissions
            data={data}
            users={users}
            tables={tables}
            token={token}
            ws={ws}
            save={(change) => void apply(() => changeAccess(ws, token, change))}
          />
        )}
        {!groups && (
          <>
            <h3>Individual accounts</h3>
            <div className="account-filters">
              <input
                type="search"
                aria-label="Find accounts"
                placeholder="Find a person or role"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                aria-label="Account status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="pending">Awaiting setup</option>
                <option value="suspended">Suspended</option>
              </select>
              <span>
                {visible.length} of {users.length} accounts
              </span>
            </div>
            {!visible.length && data && <p>No matching accounts.</p>}
            {visible.map((u) => (
              <details key={u.id}>
                <summary>
                  {u.username ?? u.name} · {u.role}{" "}
                  <span>
                    {u.disabled
                      ? "Suspended"
                      : u.configured
                        ? "Active"
                        : "Awaiting setup"}
                  </span>
                </summary>
                {u.role === "owner" ? (
                  <p>
                    Full workspace access. Owner recovery requires access to the
                    server.
                  </p>
                ) : (
                  <>
                    <div className="people-actions">
                      <button
                        onClick={() =>
                          confirmAction(
                            {
                              operation: u.disabled ? "enable" : "suspend",
                              id: u.id,
                            },
                            u.disabled
                              ? "Enable this user?"
                              : "Suspend this user and revoke their credentials?",
                          )
                        }
                      >
                        {u.disabled ? "Enable" : "Suspend"}
                      </button>
                      {!u.disabled && (
                        <>
                          <button
                            onClick={() =>
                              confirmAction(
                                { operation: "reset", id: u.id },
                                "Revoke passwords, sessions, tokens and prior codes, then issue a new code?",
                              )
                            }
                          >
                            Reset access
                          </button>
                          <button
                            onClick={() =>
                              confirmAction(
                                { operation: "sign_out", id: u.id },
                                "Revoke all sessions and API tokens?",
                              )
                            }
                          >
                            Revoke sessions &amp; tokens
                          </button>
                          <button
                            onClick={() =>
                              confirmAction(
                                {
                                  operation: "set_role",
                                  id: u.id,
                                  role:
                                    u.role === "viewer" ? "editor" : "viewer",
                                },
                                "Change role, clear write grants and revoke all sessions and tokens?",
                              )
                            }
                          >
                            Make {u.role === "viewer" ? "editor" : "viewer"}
                          </button>
                        </>
                      )}
                    </div>
                    {!u.disabled &&
                      tables.map((t) => {
                        const actions = u.grants[t.id] ?? [];
                        return (
                          <label className="grant" key={t.id}>
                            {t.name}
                            <select
                              value={
                                !(t.id in u.grants)
                                  ? "inherit"
                                  : actions.includes("table_write")
                                    ? "write"
                                    : actions.includes("table_read")
                                      ? "read"
                                      : "none"
                              }
                              onChange={(e) => {
                                const value = e.target.value;
                                void apply(() =>
                                  changeAccess(ws, token, {
                                    operation: "rule",
                                    principal_id: u.id,
                                    table_id: t.id,
                                    level:
                                      value === "inherit"
                                        ? null
                                        : value === "none"
                                          ? 0
                                          : value === "read"
                                            ? 1
                                            : 2,
                                  }),
                                );
                              }}
                            >
                              <option value="inherit">
                                Inherit from groups
                              </option>
                              <option value="none">No access</option>
                              <option value="read">Read</option>
                              {u.role === "editor" && (
                                <option value="write">Read and edit</option>
                              )}
                            </select>
                          </label>
                        );
                      })}
                  </>
                )}
              </details>
            ))}
          </>
        )}
      </fieldset>
    </section>
  );
}
