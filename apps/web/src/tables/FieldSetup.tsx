import { useState } from "react";
import { Icon } from "@arcavin/themes/react";
import type { FieldView, FieldKind, FieldRules } from "@arcavin/api-client";
import { fieldTypes } from "./FieldKinds";
import { icons } from "./FieldKinds";
import { isRelated } from "./RelatedFieldEditor";
import { Choices } from "./FieldValues";
const categories: Record<string, FieldKind[]> = {
  Basic: ["text", "decimal", "checkbox", "date", "uuid"],
  Selection: ["single_select", "multi_select", "rating", "collaborator"],
  Financial: ["currency", "percent"],
  Content: ["attachment"],
  Relationships: ["linked_record", "lookup", "rollup", "count"],
  Calculated: ["formula"],
};
export const swatches = [
  "#94a7b6",
  "#eab463",
  "#51bb9b",
  "#b59aef",
  "#e78f98",
  "#63add8",
];
export function TypePicker({
  kind,
  locked,
  existing,
  set,
}: {
  kind: FieldKind;
  locked: boolean;
  existing: boolean;
  set: (k: FieldKind) => void;
}) {
  const [open, toggle] = useState(!existing),
    [q, search] = useState("");
  const list = Object.entries(categories)
    .map(([group, types]) => ({
      group,
      types: types.filter(
        (k) =>
          (!existing || k === kind || (k !== "formula" && !isRelated(k))) &&
          fieldTypes[k].toLowerCase().includes(q.trim().toLowerCase()),
      ),
    }))
    .filter((x) => x.types.length);
  return (
    <div className="fd-type">
      <span>Field type</span>
      <button
        className="quiet"
        aria-label="Field type"
        aria-expanded={open}
        disabled={locked}
        type="button"
        onClick={() => toggle(!open)}
      >
        <span className="fd-mark">{icons[kind]}</span>
        {fieldTypes[kind]}
        <Icon name="down" />
      </button>
      {open && (
        <div className="fd-picker">
          <input
            type="search"
            placeholder="Find a field type"
            aria-label="Find a field type"
            value={q}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const x = list[0]?.types[0];
                if (x) {
                  set(x);
                  toggle(false);
                  search("");
                }
              }
            }}
          />
          <div>
            {list.map(({ group, types }) => (
              <section key={group}>
                <small>{group}</small>
                {types.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="quiet"
                    data-kind={k}
                    aria-pressed={k === kind}
                    onClick={() => {
                      set(k);
                      toggle(false);
                      search("");
                    }}
                  >
                    <span className="fd-mark" aria-hidden="true">
                      {icons[k]}
                    </span>
                    {fieldTypes[k]}
                  </button>
                ))}
              </section>
            ))}
            {!list.length && <p>No matching field types.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function Settings({
  field,
  mirror,
  rules,
  set,
  text,
  update,
}: {
  field: FieldView;
  mirror: boolean;
  rules: FieldRules;
  set: (rules: FieldRules) => void;
  text: string;
  update: (s: string) => void;
}) {
  const k = field.kind;
  return (
    <>
      {!mirror &&
        k !== "attachment" &&
        (k !== "collaborator" || field.collaborators) && (
          <label>
            Default value
            {["checkbox", "rating", "single_select", "collaborator"].includes(
              k,
            ) ? (
              <select value={text} onChange={(e) => update(e.target.value)}>
                <option value="">None</option>
                {k === "checkbox" ? (
                  <>
                    <option value="true">Checked</option>
                    <option value="false">Unchecked</option>
                  </>
                ) : (
                  <Choices field={field} />
                )}
              </select>
            ) : k === "multi_select" ? (
              <select
                multiple
                value={text ? JSON.parse(text) : []}
                onChange={(e) => {
                  const values = Array.from(
                    e.target.selectedOptions,
                    (o) => o.value,
                  );
                  update(values.length ? JSON.stringify(values) : "");
                }}
              >
                {field.options.map((o, i) => (
                  <option key={i}>{o}</option>
                ))}
              </select>
            ) : (
              <input
                type={k === "date" ? "date" : "text"}
                value={text}
                placeholder="None"
                onChange={(e) => update(e.target.value)}
              />
            )}
          </label>
        )}
      {!mirror && (
        <label className="fd-check">
          <input
            type="checkbox"
            checked={rules.required}
            onChange={(e) => set({ ...rules, required: e.target.checked })}
          />
          Required
        </label>
      )}
      {!["multi_select", "attachment", "checkbox"].includes(k) && (
        <details open={!!rules.unique || !!rules.minimum || !!rules.maximum}>
          <summary>Additional validation</summary>
          <label className="fd-check">
            <input
              type="checkbox"
              checked={rules.unique}
              onChange={(e) => set({ ...rules, unique: e.target.checked })}
            />
            Unique values
          </label>
          {["date", "decimal", "percent", "rating", "currency"].includes(k) &&
            (["minimum", "maximum"] as const).map((bound) => (
              <label key={bound}>
                {bound === "minimum" ? "Minimum" : "Maximum"}
                <input
                  type={k === "date" ? "date" : "text"}
                  value={rules[bound] ?? ""}
                  onChange={(e) =>
                    set({ ...rules, [bound]: e.target.value || null })
                  }
                />
              </label>
            ))}
        </details>
      )}
      {rules.required && (
        <p>
          Every record must have a value. Defaults apply only to new records.
        </p>
      )}
    </>
  );
}
