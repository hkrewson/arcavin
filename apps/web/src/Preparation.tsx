import { useState, useEffect } from "react";
import type { AutomationRun, FieldView } from "@arcavin/api-client";

export function PreparationTemplate({
  fields,
  apply,
}: {
  fields: FieldView[];
  apply: (source: string, from: string, to: string) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [operation, setOperation] = useState("trim");
  const inputs = fields.filter((f) => f.kind === "text");
  const targets = inputs.filter((f) => !f.source_column && !f.read_only);
  const expression =
    operation === "upper"
      ? "value.trim().toUpperCase()"
      : operation === "lower"
        ? "value.trim().toLowerCase()"
        : "value.trim()";
  return (
    <section className="prep-template">
      <h3>Prepare data · Preview only</h3>
      <p>
        Choose a text transformation or write your own JavaScript. For mirrors,
        only current rows are included. A preview never changes records. The
        latest comparison is available to owners for 15 minutes and may be
        included in backups.
      </p>
      <div className="builder-row">
        <label>
          Input text
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Choose field</option>
            {inputs.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Transformation
          <select
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
          >
            <option value="trim">Trim spaces</option>
            <option value="upper">Trim and uppercase</option>
            <option value="lower">Trim and lowercase</option>
          </select>
        </label>
        <label>
          Preview in
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose local field</option>
            {targets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="quiet"
          disabled={
            !inputs.some((f) => f.id === from) ||
            !targets.some((f) => f.id === to)
          }
          onClick={() =>
            apply(
              `const table = ctx.tables.byId(ctx.tableId);
const input = "${from}";
const output = "${to}";
for (const row of table.query()) {
  const value = row.values[input];
  if (typeof value === "string") {
    table.update(row.id, { [output]: ${expression} });
  }
}
return "Checked " + ctx.records.length;`,
              from,
              to,
            )
          }
        >
          Replace code and field access
        </button>
      </div>
      {!targets.length && <p>Add a local text field to use a text template.</p>}
    </section>
  );
}

export function PreparationPreview({ run }: { run: AutomationRun }) {
  const expires = Date.parse(run.preview_expires_at ?? "");
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!Number.isFinite(expires)) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [expires]);
  if (!run.preview || expired || !(expires > Date.now())) return null;
  const changes = run.preview;
  const records = new Set(changes.map((c) => c.record_id)).size;
  return (
    <section className="prep-preview" aria-label="Proposed field changes">
      <h3>
        {changes.length
          ? changes.length +
            " field " +
            (changes.length === 1 ? "change" : "changes") +
            " · " +
            records +
            (records === 1 ? " record" : " records")
          : "No values would change"}
      </h3>
      <p>
        Preview only · Expires at {new Date(expires).toLocaleTimeString()}.
        Values reflect this run.
      </p>
      {changes.map((c) => (
        <div className="prep-change" key={c.record_id + c.field_id}>
          <strong>{c.field_name}</strong>
          <small>
            Record {c.record_id} · Revision {c.revision}
          </small>
          <div>
            <b>Before</b>
            <code>{JSON.stringify(c.before)}</code>
          </div>
          <div>
            <b>After</b>
            <code>{JSON.stringify(c.after)}</code>
          </div>
        </div>
      ))}
    </section>
  );
}
