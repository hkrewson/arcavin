import { useState } from "react";
import {
  ApiError,
  previewValidation,
  type FieldView,
  type FieldRules,
  type ManagedTable,
  type ValidationReport,
} from "@arcavin/api-client";
import type { SchemaCommand } from "./SchemaPanel";

export function FieldValidation({
  table,
  field,
  token,
  command,
  close,
  error,
  unauthorized,
}: {
  table: ManagedTable;
  field: FieldView;
  token: string;
  command: SchemaCommand;
  close: () => void;
  error: string;
  unauthorized: () => void;
}) {
  const [rules, set] = useState<FieldRules>(
    field.validation ?? { required: false, unique: false },
  );
  const [report, show] = useState<ValidationReport>();
  const [working, checking] = useState(false),
    [issue, fail] = useState(""),
    [submitted, submit] = useState(false);
  function change(next: Partial<FieldRules>) {
    set({ ...rules, ...next });
    show(undefined);
    fail("");
    submit(false);
  }
  const range = ["date", "decimal", "rating", "percent", "currency"].includes(
    field.kind,
  );
  const unique = !["multi_select", "checkbox", "attachment"].includes(
    field.kind,
  );
  async function scan() {
    checking(true);
    fail("");
    submit(false);
    show(undefined);
    try {
      show(await previewValidation(table, field.id, token, rules));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) unauthorized();
      else
        fail(
          e instanceof ApiError && e.status === 400
            ? field.default_value != null
              ? "Check the limits and make sure the field default satisfies these rules."
              : "Check both limits. The minimum must be at or below the maximum."
            : e instanceof ApiError
              ? e.message
              : "Unable to check records. Please retry.",
        );
    } finally {
      checking(false);
    }
  }
  async function save() {
    if (!report || report.invalid || working) return;
    submit(true);
    if (
      await command("/fields/" + field.id + "/validation", "PUT", {
        expected_version: table.version,
        rules,
      })
    )
      close();
    else show(undefined);
  }
  return (
    <form
      className="rule-form"
      onSubmit={(e) => {
        e.preventDefault();
        void scan();
      }}
    >
      <p>Check all records before applying these rules to {field.name}.</p>
      <fieldset disabled={working}>
        <label>
          <input
            type="checkbox"
            checked={rules.required}
            disabled={!!table.mirror}
            onChange={(e) => change({ required: e.target.checked })}
          />
          Required
        </label>
        {table.mirror && (
          <p>New mirror records need to allow blank local fields.</p>
        )}
        {unique && (
          <>
            <label>
              <input
                type="checkbox"
                disabled={field.default_value != null}
                checked={rules.unique}
                onChange={(e) => change({ unique: e.target.checked })}
              />
              Unique values
            </label>
            <p>
              {field.default_value != null &&
                "Clear the field default to enable uniqueness. "}
              Multiple blank values are allowed unless required.
              {field.kind === "text" ? " Text is case-sensitive." : ""}
            </p>
          </>
        )}
        {range &&
          (["minimum", "maximum"] as const).map((key) => (
            <label key={key}>
              {key === "minimum" ? "Minimum" : "Maximum"} (inclusive)
              <input
                type={field.kind === "date" ? "date" : "text"}
                value={rules[key] ?? ""}
                placeholder={field.kind === "rating" ? "1 to 5" : "No limit"}
                onChange={(e) => change({ [key]: e.target.value || null })}
              />
            </label>
          ))}
        {field.validation && (
          <button
            className="quiet"
            type="button"
            onClick={() =>
              change({
                required: false,
                unique: false,
                minimum: null,
                maximum: null,
              })
            }
          >
            Clear rules
          </button>
        )}
        {report && (
          <div role="status" className="rule-report">
            <strong>
              {report.invalid} of {report.total} records need changes
            </strong>
            {report.invalid > 0 && (
              <>
                <p>
                  {report.missing} missing · {report.duplicates} with duplicate
                  values · {report.outside} outside limits
                </p>
                <details>
                  <summary>Example record IDs</summary>
                  {report.examples.map((id) => (
                    <p key={id}>{id}</p>
                  ))}
                </details>
                <p>
                  Correct the records or adjust the rules, then check again.
                </p>
              </>
            )}
          </div>
        )}
        {(issue || (submitted && error)) && (
          <p role="alert" className="data-error">
            {issue || error}
          </p>
        )}
        <div className="field-actions">
          <button className="quiet" type="submit">
            {working ? "Checking…" : "Check records"}
          </button>
          <button
            className="primary"
            type="button"
            disabled={!report || report.invalid > 0}
            onClick={() => void save()}
          >
            Apply rules
          </button>
        </div>
      </fieldset>
    </form>
  );
}
