import { createContext, useContext, useState } from "react";
import type {
  FieldView,
  LinkedFilter,
  PublicationRef,
} from "@arcavin/api-client";
import { groupable, groupLabel } from "../GroupReport";

export const Links = createContext<{
  publication?: PublicationRef;
  revoke: () => void;
  filters: LinkedFilter[];
  change: (next: LinkedFilter[]) => void;
  picking: boolean;
  pick: (value: boolean) => void;
  pending: boolean;
}>({
  revoke: () => {},
  filters: [],
  change: () => {},
  picking: false,
  pick: () => {},
  pending: false,
});

export function useLinks() {
  const state = useContext(Links);
  function apply(field: string, value: string | null) {
    state.change([
      ...state.filters.filter((f) => f.field !== field),
      { field, value },
    ]);
  }
  return { ...state, apply };
}

export function LinkedFilters({
  fields,
  excluded,
}: {
  fields: FieldView[];
  excluded: boolean;
}) {
  const { filters, change, pick, picking, apply, pending } = useLinks();
  const [id, choose] = useState("");
  const [value, setValue] = useState("");
  const options = fields.filter(groupable);
  const field = options.find((f) => f.id === id);
  const choices =
    field?.kind === "checkbox"
      ? ["true", "false"]
      : field?.kind === "single_select"
        ? field.options
        : null;
  const full = filters.length >= 6;
  return (
    <section
      className="linked-filters"
      tabIndex={-1}
      aria-label="Linked filters"
    >
      <div>
        <strong>Filters</strong>
        <select
          aria-label="Filter dashboard by"
          value={field?.id ?? ""}
          disabled={pending || full}
          onChange={(e) => {
            choose(e.target.value);
            setValue("");
            pick(false);
          }}
        >
          <option value="">Choose a field</option>
          {options.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        {(!excluded || picking) && (
          <button
            type="button"
            className="quiet"
            disabled={pending || full}
            aria-pressed={picking}
            onClick={() => {
              choose("");
              pick(!picking);
            }}
          >
            {picking ? "Cancel selection" : "Filter by chart"}
          </button>
        )}
        {!!filters.length && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              choose("");
              change([]);
            }}
          >
            Reset filters
          </button>
        )}
      </div>
      {field && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(field.id, value);
            choose("");
          }}
        >
          <label>
            {field.name} equals{" "}
            {choices ? (
              <select
                required
                aria-label="Filter value"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              >
                <option value="">Choose a value</option>
                {choices.map((v) => (
                  <option key={v} value={v}>
                    {groupLabel(field, v)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Filter value"
                type={field.kind === "date" ? "date" : "text"}
                required={field.kind !== "text"}
                maxLength={4096}
                pattern={
                  ["decimal", "currency", "percent", "rating"].includes(
                    field.kind,
                  )
                    ? "-?[0-9]{1,20}([.][0-9]{1,18})?"
                    : undefined
                }
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
          </label>
          <button disabled={pending}>
            {field.kind === "text" && !value
              ? "Match empty text"
              : "Apply filter"}
          </button>
          <button
            type="button"
            className="quiet"
            disabled={pending}
            onClick={() => {
              apply(field.id, null);
              choose("");
            }}
          >
            Match blank
          </button>
        </form>
      )}
      {!!filters.length && (
        <div>
          {filters.map((f) => {
            const item = fields.find((x) => x.id === f.field);
            return (
              <button
                type="button"
                className="quiet linked-chip"
                key={f.field}
                onClick={() => change(filters.filter((x) => x !== f))}
              >
                Remove{" "}
                {item ? (
                  <>
                    {item.name} · {groupLabel(item, f.value)}
                  </>
                ) : (
                  "unavailable filter"
                )}{" "}
                ×
              </button>
            );
          })}
        </div>
      )}
      <small role="status">
        {pending
          ? "Updating dashboard…"
          : full
            ? "Six filters applied. Remove one to add another."
            : picking
              ? "Select a category label to filter this page."
              : "Filters apply to charts, summaries and records in this view."}
      </small>
    </section>
  );
}
