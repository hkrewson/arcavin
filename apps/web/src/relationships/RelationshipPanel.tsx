import { useState, useEffect, useRef } from "react";
import {
  getRelationshipGraph,
  getTable,
  listTables,
  connectTables,
  manageRelationship,
  managedCommand,
  ApiError,
  type Relationship,
  type TableView,
  type ManagedTable,
  type ManageRelationship,
} from "@arcavin/api-client";
import { type Session, message, useCommands } from "./common";
import { ConnectForm } from "./ConnectForm";
export type RelationshipTool = {
  table?: string;
  id?: string;
  create?: boolean;
};
export const origin = (r: Relationship) =>
  r.mirror_child_field
    ? "Managed by source"
    : r.kind === "native"
      ? "Database reference"
      : "Managed by Arcavin";
export function RelationshipPanel({
  session,
  tool,
  close,
  open,
  add,
  diagram,
  unauthorized,
}: {
  session: Session;
  tool: RelationshipTool;
  close: (changed: boolean) => void;
  open: (id: string) => void;
  add: (id: string, path: string) => void;
  diagram: (id: string) => void;
  unauthorized: () => void;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const dialog = useRef<HTMLDialogElement>(null),
    command = useCommands();
  const [tables, catalog] = useState<TableView[]>([]),
    [rows, list] = useState<Relationship[]>(),
    [id, select] = useState(tool.id || ""),
    [create, start] = useState(!!tool.create),
    [pair, load] = useState<ManagedTable[]>([]),
    [task, act] = useState(""),
    [name, rename] = useState(""),
    [description, describe] = useState(""),
    [confirmation, confirm] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [changed, mark] = useState(false),
    [epoch, bump] = useState(0);
  const r = rows?.find((item) => item.id === id),
    table = (key?: string) => tables.find((t) => t.id === key)?.name;
  const canCreate =
    identity.role === "owner" &&
    identity.scopes.includes("table_schema") &&
    identity.scopes.includes("table_read");
  const manage =
    canCreate &&
    !identity.table_ids &&
    identity.scopes.length === 5 &&
    !r?.mirror_child_field;
  function problem(e: unknown) {
    if (e instanceof ApiError && e.status === 401) unauthorized();
    else
      fail(
        e instanceof ApiError && e.status === 409
          ? "The table changed, a name is in use, or another item depends on this relationship. Check dependencies and reload."
          : message(e),
      );
  }
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([getRelationshipGraph(ws, token, id), listTables(ws, token)])
      .then(([g, t]) => {
        if (active) {
          list(
            g.relationships.filter(
              (x) =>
                !tool.table ||
                [x.parent_table, x.child_table].includes(tool.table),
            ),
          );
          catalog(t);
        }
      })
      .catch((e) => active && problem(e));
    return () => {
      active = false;
    };
  }, [ws, token, epoch, id]);
  useEffect(() => {
    let active = true;
    load([]);
    if (r)
      Promise.all(
        [...new Set([r.parent_table, r.child_table])].map((t) =>
          getTable(ws, t, token),
        ),
      )
        .then((p) => active && load(p))
        .catch((e) => active && problem(e));
    return () => {
      active = false;
    };
  }, [r, ws, token]);
  function reset() {
    act("");
    confirm("");
    fail("");
  }
  function inspect(key: string) {
    reset();
    select(key);
    load([]);
    dialog.current?.querySelector("h2")?.focus();
  }
  async function run(fn: () => Promise<string>) {
    wait(true);
    fail("");
    try {
      const next = await fn();
      mark(true);
      start(false);
      list(undefined);
      inspect(next);
      bump((v) => v + 1);
    } catch (e) {
      problem(e);
    } finally {
      wait(false);
    }
  }
  function edit(change: ManageRelationship["change"]) {
    if (!r) return;
    const body = { id: r.id, expected_version: r.version, change };
    return run(async () => {
      await command(body, (request_id) =>
        manageRelationship(ws, { ...body, request_id }, token),
      );
      return change.action === "remove" ? "" : r.id;
    });
  }
  const fields = pair.flatMap((t) =>
    t.fields
      .filter((f) => f.related?.spec.relationship_id === id)
      .map((f) => ({ t, f })),
  );
  function leave() {
    if (!busy) close(changed);
  }
  return (
    <dialog
      ref={dialog}
      className="rel-panel"
      aria-labelledby="rel-title"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <header className="rel-line">
        {(create || id) && (
          <button
            className="quiet"
            disabled={busy}
            aria-label="Back to relationships"
            onClick={() => {
              start(false);
              inspect("");
            }}
          >
            ←
          </button>
        )}
        <h2 tabIndex={-1} id="rel-title">
          {create ? "New relationship" : r?.name || "Relationships"}
        </h2>
        <button
          className="quiet"
          disabled={busy}
          aria-label="Close relationships"
          onClick={leave}
        >
          ×
        </button>
      </header>
      <fieldset className="rel-form" disabled={busy}>
        {create ? (
          <ConnectForm
            ws={ws}
            token={token}
            initial={tool.table}
            busy={busy}
            unauthorized={unauthorized}
            cancel={() => {
              reset();
              start(false);
            }}
            save={(plan) =>
              run(
                async () =>
                  (
                    await command(plan, (request_id) =>
                      connectTables(ws, { ...plan, request_id }, token),
                    )
                  ).id,
              )
            }
          />
        ) : !rows ? (
          <p role="status">Loading relationships…</p>
        ) : !id ? (
          <>
            <div className="rel-line">
              <strong>
                {table(tool.table) || "All tables"} · {rows.length}
              </strong>
              {canCreate && (
                <button className="primary" onClick={() => start(true)}>
                  New relationship
                </button>
              )}
            </div>
            {!rows.length && <p>No relationships yet.</p>}
            {rows.map((x) => (
              <button
                className="quiet rel-item"
                key={x.id}
                onClick={() => inspect(x.id)}
              >
                <strong>{x.name}</strong>
                <span>
                  {table(x.parent_table)} (one) → {table(x.child_table)} (many)
                  · {origin(x)}
                </span>
              </button>
            ))}
          </>
        ) : !r ? (
          <p>Relationship unavailable.</p>
        ) : (
          <>
            <div className="rel-line">
              <span>
                {origin(r)}
                {r.link_count != null && " · " + r.link_count + " links"}
              </span>
              <button
                className="quiet"
                onClick={() => {
                  leave();
                  diagram(id);
                }}
              >
                Show in diagram
              </button>
            </div>
            {r.description && <p>{r.description}</p>}
            {[r.parent_table, r.child_table].map((key, i) => {
              const t = pair.find((t) => t.id === key),
                ref = i
                  ? r.mirror_child_field || r.child_field
                  : r.mirror_parent_field;
              return (
                <div key={i} className="rel-line rel-border">
                  <span>
                    {i ? "Many" : "One"} ·{" "}
                    {ref
                      ? t?.fields.find((f) => f.id === ref)?.name || "Reference"
                      : i
                        ? "Linked records"
                        : "Record ID"}
                  </span>
                  <button
                    className="quiet"
                    onClick={() => {
                      leave();
                      open(key);
                    }}
                  >
                    {table(key)} ↗
                  </button>
                </div>
              );
            })}
            {!pair.length ? (
              <p role="status">Loading fields…</p>
            ) : (
              <>
                {manage && !task && (
                  <button
                    className="quiet"
                    onClick={() => {
                      act("edit");
                      rename(r.name);
                      describe(r.description || "");
                    }}
                  >
                    Edit relationship
                  </button>
                )}
                {task === "edit" && (
                  <>
                    <label>
                      Relationship name
                      <input
                        maxLength={120}
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                      />
                    </label>
                    <label>
                      Description
                      <textarea
                        value={description}
                        maxLength={280}
                        onChange={(e) => describe(e.target.value)}
                      />
                    </label>
                    <div className="rel-line">
                      <button className="quiet" onClick={reset}>
                        Cancel
                      </button>
                      <button
                        className="primary"
                        disabled={!name.trim()}
                        onClick={() =>
                          edit({
                            action: "edit",
                            name: name.trim(),
                            description,
                          })
                        }
                      >
                        Save changes
                      </button>
                    </div>
                  </>
                )}
                <h3>Related fields · {fields.length}</h3>
                {fields.map(({ t, f }) => {
                  const remove = task === "remove" + f.id,
                    editing = task === f.id;
                  function change() {
                    const suffix =
                        "/fields/" + f.id + (remove ? "/delete" : ""),
                      body = {
                        expected_version: t.version,
                        ...(!remove ? { name: name.trim() } : {}),
                      };
                    return run(async () => {
                      await command([t.id, suffix, body], (request_id) =>
                        managedCommand(
                          ws,
                          t.id,
                          suffix,
                          remove ? "POST" : "PATCH",
                          { ...body, request_id },
                          token,
                        ),
                      );
                      return id;
                    });
                  }
                  return (
                    <div className="rel-border" key={f.id}>
                      <strong>{f.name}</strong> · {t.name} ·{" "}
                      {f.kind.replace("_", " ")}
                      {manage && !task && (
                        <div className="rel-line">
                          <button
                            className="quiet"
                            onClick={() => {
                              act(f.id);
                              rename(f.name);
                            }}
                          >
                            Rename
                          </button>
                          <button
                            className="quiet"
                            onClick={() => act("remove" + f.id)}
                          >
                            Remove field
                          </button>
                        </div>
                      )}
                      {(editing || remove) && (
                        <>
                          {editing ? (
                            <label>
                              Field name
                              <input
                                value={name}
                                onChange={(e) => rename(e.target.value)}
                              />
                            </label>
                          ) : (
                            <p>
                              Remove this field? The relationship and records
                              will remain.
                            </p>
                          )}
                          <div className="rel-line">
                            <button className="quiet" onClick={reset}>
                              Cancel
                            </button>
                            <button
                              className="primary"
                              disabled={editing && !name.trim()}
                              onClick={change}
                            >
                              {remove ? "Confirm removal" : "Save name"}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
                {canCreate &&
                  !task &&
                  pair.map((t) => (
                    <button
                      key={t.id}
                      className="quiet"
                      onClick={() => {
                        leave();
                        add(
                          t.id,
                          id +
                            (t.id === r.parent_table ? ":children" : ":parent"),
                        );
                      }}
                    >
                      Add field in {t.name}
                    </button>
                  ))}
                {manage &&
                  r.link_count != null &&
                  (!task ? (
                    <button
                      className="quiet rel-danger"
                      onClick={() => act("delete")}
                    >
                      Remove relationship
                    </button>
                  ) : (
                    task === "delete" && (
                      <>
                        <p>
                          Remove {fields.length} related fields and disconnect{" "}
                          {r.link_count} links? Records and stored reference
                          values will remain. Remove any dependent views or
                          reports first.
                        </p>
                        <label>
                          Type {r.name} to confirm
                          <input
                            autoComplete="off"
                            value={confirmation}
                            onChange={(e) => confirm(e.target.value)}
                          />
                        </label>
                        <div className="rel-line">
                          <button className="quiet" onClick={reset}>
                            Cancel
                          </button>
                          <button
                            className="quiet rel-danger"
                            disabled={confirmation !== r.name}
                            onClick={() =>
                              edit({
                                action: "remove",
                                fields: fields.map(({ f }) => f.id),
                                confirmation,
                                links: r.link_count!,
                              })
                            }
                          >
                            Confirm removal
                          </button>
                        </div>
                      </>
                    )
                  ))}
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </dialog>
  );
}
