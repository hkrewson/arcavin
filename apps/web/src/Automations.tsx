import { PreparationTemplate, PreparationPreview } from "./Preparation";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  ApiError,
  automations,
  getTable,
  listTables,
  type Automation,
  type AutomationRun,
  type TableView,
  type FieldView,
} from "@arcavin/api-client";
import { Conditions } from "./ViewBuilder";
import "./views.css";
import "./automations.css";

type Definition = Automation["definition"];
type Draft = Pick<Automation, "version" | "definition"> & { id?: string };
const triggers: Record<Definition["trigger"], string> = {
  created: "Record created",
  updated: "Record updated",
  deleted: "Record deleted",
  interval: "Recurring schedule",
  manual: "Manual",
};
const when = (s: string) => new Date(s).toLocaleString();
function triggerText(d: Definition) {
  return d.trigger === "interval"
    ? "Every " + d.interval_minutes + " min"
    : triggers[d.trigger];
}
export function Automations({
  ws,
  token,
  onUnauthorized,
}: {
  ws: string;
  token: string;
  onUnauthorized: () => void;
}) {
  const api = useMemo(() => automations(ws, token), [ws, token]);
  const [rules, setRules] = useState<Automation[]>(),
    [tables, setTables] = useState<TableView[]>([]),
    [selected, select] = useState(""),
    [runs, setRuns] = useState<AutomationRun[]>(),
    [draft, setDraft] = useState<Draft>(),
    [fields, setFields] = useState<FieldView[]>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [offline, setOffline] = useState(false),
    [refresh, reload] = useState(0);
  const retry = useRef({ intent: "", id: "" });
  const logout = useRef(onUnauthorized);
  logout.current = onUnauthorized;
  const active = rules?.find((r) => r.id === selected) ?? rules?.[0];
  const tableId = draft?.definition.table_id;
  const mirrored = (id: string) => tables.find((t) => t.id === id)?.mirrored;
  useEffect(() => {
    let stopped = false,
      timer: number;
    async function poll() {
      try {
        const [list, all] = await Promise.all([
          api.list(),
          listTables(ws, token),
        ]);
        const current = list.find((r) => r.id === selected) ?? list[0];
        const history = current ? await api.runs(current.id) : [];
        if (stopped) return;
        setTables(all);
        setRules(list);
        setRuns(history);
        setOffline(false);
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          logout.current();
          return;
        }
        setOffline(true);
      }
      if (!stopped) timer = window.setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [ws, token, selected, refresh, api]);
  useEffect(() => {
    setFields(undefined);
    if (!tableId) return;
    let stopped = false;
    getTable(ws, tableId, token)
      .then((t) => {
        if (!stopped)
          setFields(t.fields.filter((f) => !f.related && f.kind !== "formula"));
      })
      .catch((e) => {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 401) logout.current();
        else setError("Unable to load fields. Reopen the editor to retry.");
      });
    return () => {
      stopped = true;
    };
  }, [ws, tableId, token]);
  function choose(id: string) {
    setRuns(undefined);
    select(id);
    setError("");
    reload((n) => n + 1);
  }
  async function submit(item: Draft, run = false) {
    if (busy) return;
    const intent = JSON.stringify([
      item.id,
      item.version,
      run ? null : item.definition,
    ]);
    if (retry.current.intent !== intent)
      retry.current = { intent, id: crypto.randomUUID() };
    const body = {
      request_id: retry.current.id,
      expected_version: item.version,
    };
    setBusy(true);
    setError("");
    try {
      const result =
        run && item.id
          ? await api.start(item.id, body)
          : await api.save({
              ...body,
              id: item.id,
              definition: item.definition,
            });
      retry.current.intent = "";
      setDraft(undefined);
      choose(item.id ?? result.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) logout.current();
      else
        setError(
          e instanceof ApiError && e.status === 409
            ? "Name already used or version changed. Check the name or reopen the latest rule."
            : e instanceof ApiError && e.status === 400
              ? "Check the trigger and condition values."
              : "Unable to confirm the request. Retry to check its result.",
        );
    } finally {
      setBusy(false);
    }
  }
  const d = draft?.definition;
  function patch(partial: Partial<Definition>) {
    if (draft)
      setDraft({ ...draft, definition: { ...draft.definition, ...partial } });
  }
  const tableName = (id: string) =>
    tables.find((t) => t.id === id)?.name ?? "Unavailable table";
  return (
    <section className="automations" aria-label="Workspace automations">
      <div className="auto-bar">
        <span>
          Log matches, send signed webhooks or run isolated JavaScript.
        </span>
        {!draft && (
          <button
            className="primary"
            disabled={busy || !tables.length}
            onClick={() => {
              setError("");
              setDraft({
                version: 0,
                definition: {
                  name: "",
                  enabled: true,
                  table_id: tables[0]!.id,
                  trigger: tables[0]!.mirrored ? "manual" : "created",
                  conditions: [],
                },
              });
            }}
          >
            New automation
          </button>
        )}
      </div>
      {offline && (
        <p role="alert">Unable to refresh. Retrying in five seconds.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {draft && d ? (
        <form
          className="auto-editor view-builder"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(draft);
          }}
        >
          <fieldset disabled={busy}>
            <h3>{draft.id ? "Edit automation" : "New automation"}</h3>
            <div className="builder-row">
              <label>
                Name
                <input
                  required
                  maxLength={120}
                  value={d.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              <label>
                Table
                <select
                  value={d.table_id}
                  onChange={(e) =>
                    patch({
                      table_id: e.target.value,
                      script: d.script
                        ? {
                            ...d.script,
                            read_fields: [],
                            write_fields: [],
                            dry_run: true,
                          }
                        : null,
                      conditions: [],
                      ...(mirrored(e.target.value) && d.trigger !== "interval"
                        ? { trigger: "manual" as const }
                        : {}),
                    })
                  }
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.dataset_name ? t.dataset_name + " / " : ""}
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Trigger
                <select
                  disabled={!!d.script?.preparation}
                  value={d.trigger}
                  onChange={(e) => {
                    const trigger = e.target.value as Definition["trigger"];
                    patch({
                      trigger,
                      script: trigger === "deleted" ? null : d.script,
                      interval_minutes: trigger === "interval" ? 60 : null,
                      conditions: trigger === "deleted" ? [] : d.conditions,
                    });
                  }}
                >
                  {Object.entries(triggers)
                    .filter(
                      ([k]) =>
                        !mirrored(d.table_id) ||
                        ["manual", "interval"].includes(k),
                    )
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </label>
              {d.trigger === "interval" && (
                <label>
                  Every (minutes)
                  <input
                    type="number"
                    required
                    min={1}
                    max={43200}
                    value={d.interval_minutes ?? ""}
                    onChange={(e) =>
                      patch({
                        interval_minutes: Number(e.target.value) || null,
                      })
                    }
                  />
                </label>
              )}
            </div>
            <section>
              {mirrored(d.table_id) && (
                <p>
                  Mirrors support manual and scheduled counts on the latest
                  locally stored snapshot.
                </p>
              )}
              {d.trigger === "deleted" ? (
                <p>Every deletion matches. Deleted values are unavailable.</p>
              ) : (
                <>
                  <h3>Match all conditions</h3>
                  <Conditions
                    filters={d.conditions}
                    eligible={fields ?? []}
                    patch={({ filters }) => patch({ conditions: filters })}
                    add="Add condition"
                  />
                  <p>
                    {["manual", "interval"].includes(d.trigger)
                      ? "Each run counts matching records in the table."
                      : "Conditions check the triggering revision. Later changes skip the run."}
                  </p>
                </>
              )}
            </section>
            <section>
              <h3>On match</h3>
              <div className="builder-row">
                <label>
                  Action
                  <select
                    value={
                      d.script?.preparation
                        ? "prepare"
                        : d.script
                          ? "script"
                          : d.webhook
                            ? "webhook"
                            : "log"
                    }
                    onChange={(e) =>
                      patch({
                        ...(e.target.value === "prepare"
                          ? {
                              trigger: "manual" as const,
                              interval_minutes: null,
                            }
                          : {}),
                        script:
                          e.target.value === "script" ||
                          e.target.value === "prepare"
                            ? {
                                ...(e.target.value === "prepare"
                                  ? { preparation: true }
                                  : {}),
                                source:
                                  'return "Matched " + ctx.records.length + " records";',
                                read_fields: [],
                                write_fields: [],
                                dry_run: true,
                              }
                            : null,
                        webhook:
                          e.target.value === "webhook"
                            ? {
                                destination: "",
                                secret_ref: "",
                                max_attempts: 3,
                              }
                            : null,
                      })
                    }
                  >
                    <option value="prepare">Prepare data</option>
                    <option value="log">Log only</option>
                    <option value="webhook">Send webhook</option>
                    {d.trigger !== "deleted" && (
                      <option value="script">Run JavaScript</option>
                    )}
                  </select>
                </label>
                {d.webhook && (
                  <>
                    <label>
                      Destination alias
                      <input
                        required
                        pattern="[a-z][a-z0-9\-]{0,47}"
                        maxLength={48}
                        placeholder="inventory"
                        value={d.webhook.destination}
                        onChange={(e) =>
                          patch({
                            webhook: {
                              ...d.webhook!,
                              destination: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    <label>
                      Signing key reference
                      <input
                        required
                        pattern="[a-z][a-z0-9\-]{0,47}"
                        maxLength={48}
                        placeholder="inventory-signing"
                        value={d.webhook.secret_ref}
                        onChange={(e) =>
                          patch({
                            webhook: {
                              ...d.webhook!,
                              secret_ref: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    <label>
                      Maximum attempts
                      <select
                        value={d.webhook.max_attempts}
                        onChange={(e) =>
                          patch({
                            webhook: {
                              ...d.webhook!,
                              max_attempts: Number(e.target.value),
                            },
                          })
                        }
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n === 1 ? "1 (no retries)" : n}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>
              {d.script && (
                <ScriptEditor
                  action={d.script}
                  fields={fields ?? []}
                  mirror={!!mirrored(d.table_id)}
                  change={(script) => patch({ script })}
                />
              )}
              {d.webhook && (
                <>
                  <p>
                    Use the aliases configured on the delivery worker. Never
                    enter a URL or secret. Use lowercase letters, digits and
                    hyphens, starting with a letter.
                  </p>
                  <p>
                    Each match sends IDs, trigger, time and count. Record values
                    stay in Arcavin. Saving cancels pending deliveries. A request
                    already sent may still arrive.
                  </p>
                </>
              )}
            </section>
            <div className="auto-bar">
              <label>
                <input
                  type="checkbox"
                  checked={d.enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />{" "}
                Enabled
              </label>
              <button
                className="quiet"
                type="button"
                onClick={() => {
                  setDraft(undefined);
                  setError("");
                }}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={
                  !fields ||
                  !d.name.trim() ||
                  (!!d.script?.preparation && !d.script.write_fields.length)
                }
                type="submit"
              >
                Save automation
              </button>
            </div>
            <p>
              Saving assigns your authority to this rule, cancels queued runs
              and restarts any schedule.
            </p>
          </fieldset>
        </form>
      ) : !rules ? (
        <p>Loading automations…</p>
      ) : !active ? (
        <p>
          {tables.length
            ? "No automations yet. Choose a table and trigger to get started."
            : "Create a managed table to get started."}
        </p>
      ) : (
        <div className="auto-grid">
          <div aria-label="Rules" role="group">
            {rules.map((r) => (
              <button
                key={r.id}
                className="auto-rule"
                disabled={busy}
                aria-pressed={r.id === active.id}
                onClick={() => choose(r.id)}
              >
                <strong>{r.definition.name}</strong>
                <small>
                  {r.definition.enabled ? triggerText(r.definition) : "Paused"}{" "}
                  ·{" "}
                  {(r.id === active.id ? runs?.[0]?.state : null) ??
                    r.latest_state ??
                    "No runs"}
                </small>
              </button>
            ))}
          </div>
          <article>
            <h2>{active.definition.name}</h2>
            <p>
              {tableName(active.definition.table_id)} ·{" "}
              {triggerText(active.definition)} ·{" "}
              {active.definition.conditions.length === 1
                ? "1 condition"
                : (active.definition.conditions.length || "No") + " conditions"}
            </p>
            <p>
              {active.definition.enabled ? "Enabled" : "Paused"} · Version{" "}
              {active.version} ·{" "}
              {active.credential === "token" ? "API token" : "Workspace owner"}
              {active.next_run_at && " · Next run " + when(active.next_run_at)}
            </p>
            {active.definition.script && (
              <p>
                {active.definition.script.preparation
                  ? "Data preparation"
                  : "JavaScript"}{" "}
                · {active.definition.script.dry_run ? "Dry run" : "Live"} · Read{" "}
                {active.definition.script.read_fields.length} ·{" "}
                {active.definition.script.preparation ? "Preview" : "Write"}{" "}
                {active.definition.script.write_fields.length}
              </p>
            )}
            {active.definition.webhook && (
              <p>
                Webhook · {active.definition.webhook.destination} · Key
                reference {active.definition.webhook.secret_ref} · Attempts
                allowed {active.definition.webhook.max_attempts}
              </p>
            )}
            <div className="auto-bar">
              {active.definition.enabled &&
                ["interval", "manual"].includes(active.definition.trigger) && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => submit(active, true)}
                  >
                    {active.definition.webhook
                      ? "Run and send on match"
                      : active.definition.script?.dry_run
                        ? "Run preview"
                        : active.definition.script?.write_fields.length
                          ? "Run and apply updates"
                          : "Run now"}
                  </button>
                )}
              <button
                className="quiet"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setDraft(active);
                }}
              >
                Edit
              </button>
              <button
                className="quiet"
                disabled={busy}
                onClick={() =>
                  submit({
                    ...active,
                    definition: {
                      ...active.definition,
                      enabled: !active.definition.enabled,
                    },
                  })
                }
              >
                {active.definition.enabled ? "Pause" : "Resume"}
              </button>
            </div>
            <h3>Run history</h3>
            {!runs ? (
              <p>Refreshing…</p>
            ) : !runs.length ? (
              <p>No runs yet.</p>
            ) : (
              runs.map((r) => (
                <details key={r.id}>
                  <summary>
                    <strong>{r.state}</strong> · {r.origin} ·{" "}
                    {when(r.created_at)}{" "}
                    {r.matches != null &&
                      " · " +
                        r.matches +
                        (r.matches === 1 ? " match" : " matches")}{" "}
                    {r.delivery && " · Webhook " + r.delivery}
                    {r.reason && " · " + r.reason.replaceAll("_", " ")}
                  </summary>
                  <p>
                    Version {r.version} · Run {r.id}
                  </p>
                  {r.script_dry_run != null && (
                    <p>
                      {r.script_dry_run
                        ? "Proposed updates"
                        : "Applied updates"}{" "}
                      · {r.script_updates}{" "}
                      {r.script_message && " · " + r.script_message}
                    </p>
                  )}
                  {r.preview && !offline && <PreparationPreview run={r} />}
                  {r.delivery && (
                    <p>
                      Destination {r.destination} · Attempts {r.attempts}
                      {r.http_status && " · HTTP " + r.http_status}
                      {r.delivery_reason &&
                        " · " + r.delivery_reason.replaceAll("_", " ")}
                      {r.delivery_at && " · Updated " + when(r.delivery_at)}
                      {r.delivery === "retry" &&
                        r.due_at &&
                        " · Retry " + when(r.due_at)}
                      {r.delivery === "pending" &&
                        " · Waiting for delivery worker"}
                    </p>
                  )}
                  {r.scheduled_at && <p>Scheduled {when(r.scheduled_at)}</p>}
                  {r.finished_at && <p>Finished {when(r.finished_at)}</p>}
                  {r.record_id && (
                    <p>
                      Record {r.record_id} · Event {r.event_id}
                    </p>
                  )}
                </details>
              ))
            )}
          </article>
        </div>
      )}
    </section>
  );
}

type Script = NonNullable<Definition["script"]>;
function ScriptEditor({
  action,
  fields,
  mirror,
  change,
}: {
  action: Script;
  fields: FieldView[];
  mirror: boolean;
  change: (a: Script) => void;
}) {
  const { read_fields: read, write_fields: write } = action;
  const allowed = fields.filter(
    (f) =>
      ![
        "attachment",
        "collaborator",
        "linked_record",
        "count",
        "rollup",
        "lookup",
        "formula",
      ].includes(f.kind),
  );
  function toggle(list: string[], id: string) {
    return list.includes(id) ? list.filter((n) => n !== id) : [...list, id];
  }
  return (
    <div className="script-editor">
      {action.preparation && (
        <PreparationTemplate
          fields={allowed}
          apply={(source, from, to) =>
            change({
              ...action,
              source,
              read_fields: [...new Set([from, to])],
              write_fields: [to],
              dry_run: true,
            })
          }
        />
      )}
      {action.preparation && !write.length && (
        <p>Select Read and Preview for at least one local output field.</p>
      )}
      <h3>Field access · {read.length} of 16</h3>
      <p>
        Only matching records are available. More than 25 matches stops the run.
        Narrow the conditions to reduce the set.
      </p>
      {allowed.map((f) => (
        <div key={f.id} className="script-field">
          <span>{f.name}</span>
          <label>
            <input
              type="checkbox"
              aria-label={"Read " + f.name}
              checked={read.includes(f.id)}
              disabled={!read.includes(f.id) && read.length >= 16}
              onChange={() =>
                change({
                  ...action,
                  dry_run: true,
                  read_fields: toggle(read, f.id),
                  write_fields: write.filter((id) => id !== f.id),
                })
              }
            />{" "}
            Read
          </label>
          {(!mirror || action.preparation) &&
            !f.read_only &&
            !f.source_column && (
              <label>
                <input
                  type="checkbox"
                  aria-label={
                    (action.preparation ? "Preview " : "Write ") + f.name
                  }
                  checked={write.includes(f.id)}
                  disabled={!read.includes(f.id)}
                  onChange={() =>
                    change({
                      ...action,
                      dry_run: true,
                      write_fields: toggle(write, f.id),
                    })
                  }
                />{" "}
                {action.preparation ? "Preview" : "Write"}
              </label>
            )}
          {read.includes(f.id) && (
            <code>
              ctx.fields[{read.indexOf(f.id)}] · {f.id}
            </code>
          )}
        </div>
      ))}
      {read
        .filter((id) => !allowed.some((f) => f.id === id))
        .map((id) => (
          <button
            key={id}
            type="button"
            className="quiet"
            onClick={() =>
              change({
                ...action,
                dry_run: true,
                read_fields: toggle(read, id),
                write_fields: write.filter((x) => x !== id),
              })
            }
          >
            Remove unavailable field {id}
          </button>
        ))}
      <label>
        JavaScript
        <textarea
          spellCheck={false}
          required
          rows={7}
          maxLength={16384}
          value={action.source}
          onChange={(e) =>
            change({ ...action, source: e.target.value, dry_run: true })
          }
        />
      </label>
      <details>
        <summary>Script examples and limits</summary>
        <p>
          Use synchronous JavaScript. The isolated runner has no network or file
          access. Return a short message for owner history. Keep sensitive
          values out of messages.
        </p>
        <pre>
          {
            'const table = ctx.tables.byId(ctx.tableId);\nfor (const row of table.query()) {\n  // Choose a writable text field first.\n  table.update(row.id, { [ctx.writable[0]]: "Reviewed" });\n}\nreturn "Checked " + ctx.records.length;'
          }
        </pre>
        <p>
          Field positions follow selection order. Use stable field IDs in saved
          code when revising access. Requires a running script worker.
        </p>
      </details>
      <label>
        <input
          type="checkbox"
          disabled={!!action.preparation}
          checked={action.dry_run}
          onChange={(e) => change({ ...action, dry_run: e.target.checked })}
        />{" "}
        Dry run
      </label>
      <p>
        {action.dry_run
          ? "Validate proposed changes without saving records."
          : write.length
            ? "Matching runs can change records. All updates commit together."
            : "No record updates allowed."}{" "}
        Editing code or field access restores dry run.
      </p>
    </div>
  );
}
