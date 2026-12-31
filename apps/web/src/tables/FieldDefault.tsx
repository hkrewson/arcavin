import { useState } from "react";
import type { FieldView, ManagedTable } from "@arcavin/api-client";
import { Choices } from "./FieldValues";
import { parse, ruleIssue } from "./csv";
import type { SchemaCommand } from "./SchemaPanel";

export function FieldDefault({
  table,
  field,
  command,
  close,
  error,
}: {
  table: ManagedTable;
  field: FieldView;
  command: SchemaCommand;
  close: () => void;
  error: string;
}) {
  const current = field.default_value;
  const [text, set] = useState(String(current ?? ""));
  const [items, select] = useState<string[]>(
    Array.isArray(current) ? current : [],
  );
  const [submitted, submit] = useState(false);
  let value: unknown, issue: string | undefined;
  try {
    value = parse(
      field,
      field.kind === "multi_select" ? JSON.stringify(items) : text,
    );
    issue = ruleIssue(field, value);
  } catch (e) {
    issue = (e as Error).message;
  }
  async function save(next: unknown) {
    submit(true);
    if (
      await command("/fields/" + field.id + "/default", "PUT", {
        expected_version: table.version,
        value: next,
      })
    )
      close();
  }
  const unique = field.validation?.unique;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!issue && !unique) void save(value);
      }}
    >
      <p>
        New records start with this value for {field.name}. Filters, groups and
        linked parents can supply a different value. Existing records stay
        unchanged.
      </p>
      {unique ? (
        <p>Remove the uniqueness rule before setting a shared default.</p>
      ) : field.kind === "multi_select" ? (
        <fieldset className="default-options">
          <legend>Default choices</legend>
          {field.options.map((option) => (
            <label key={option}>
              <input
                type="checkbox"
                checked={items.includes(option)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...items, option]
                      : items.filter((i) => i !== option),
                  )
                }
              />
              {option}
            </label>
          ))}
        </fieldset>
      ) : (
        <label>
          Default value
          {["single_select", "collaborator", "checkbox", "rating"].includes(
            field.kind,
          ) ? (
            <select value={text} onChange={(e) => set(e.target.value)}>
              <option disabled value="">
                Choose a value
              </option>
              {field.kind === "checkbox" ? (
                <>
                  <option value="true">Checked</option>
                  <option value="false">Unchecked</option>
                </>
              ) : (
                <Choices field={field} />
              )}
            </select>
          ) : field.kind === "text" ? (
            <textarea
              maxLength={10000}
              value={text}
              onChange={(e) => set(e.target.value)}
            />
          ) : (
            <input
              type={field.kind === "date" ? "date" : "text"}
              maxLength={100}
              value={text}
              onChange={(e) => set(e.target.value)}
            />
          )}
        </label>
      )}
      {field.kind === "text" && text === "" && !unique && (
        <p>Saving empty text differs from leaving the field blank.</p>
      )}
      {issue && !unique && <p className="data-error">{issue}</p>}
      {submitted && error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      <div className="field-actions">
        {current != null && (
          <button
            type="button"
            className="quiet"
            onClick={() => void save(null)}
          >
            Clear default
          </button>
        )}
        {!unique && (
          <button className="primary" disabled={!!issue}>
            Save default
          </button>
        )}
      </div>
    </form>
  );
}
