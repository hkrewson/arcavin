import { useState } from "react";
import type { DiscoveredTable } from "@arcavin/api-client";
import "./catalog.css";

function qualified({ table }: DiscoveredTable) {
  return table.schema + "." + table.table;
}

export function TableBrowser({
  tables,
  selected,
  batch,
  disabled,
  choose,
  more,
}: {
  tables: DiscoveredTable[];
  batch?: number[];
  selected?: DiscoveredTable;
  disabled: boolean;
  choose: (index: number) => void;
  more?: () => void;
}) {
  const [schema, setSchema] = useState(""),
    [search, setSearch] = useState(""),
    [ready, setReady] = useState(false);
  const term = search.trim().toLowerCase();
  const schemas = [...new Set(tables.map((t) => t.table.schema))];
  const rows = tables
    .map((t, i) => ({ t, i }))
    .filter(
      ({ t }) =>
        (!schema || schema === t.table.schema) &&
        (!ready || t.readable) &&
        (!term ||
          qualified(t).toLowerCase().includes(term) ||
          t.columns.some((c) => c.name.toLowerCase().includes(term))),
    );
  return (
    <div className="catalog">
      <label>
        Search loaded tables
        <input
          type="search"
          value={search}
          placeholder="Schema, table or column"
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="agent-actions">
        <select
          aria-label="Filter by schema"
          value={schema}
          onChange={(e) => setSchema(e.target.value)}
        >
          <option value="">All schemas</option>
          {schemas.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={ready}
            onChange={(e) => setReady(e.target.checked)}
          />
          Ready only
        </label>
      </div>
      <p role="status">
        {rows.length} of {tables.length} loaded{" "}
        {tables.length === 1 ? "table" : "tables"}
        {more ? " · More available" : ""}
      </p>
      <div className="catalog-list">
        {rows.map(({ t, i }) => (
          <button
            key={i}
            disabled={
              disabled ||
              (!!batch &&
                (!t.readable || (batch.length >= 12 && !batch.includes(i))))
            }
            aria-label={qualified(t)}
            aria-describedby={"catalog-description-" + i}
            aria-pressed={batch ? batch.includes(i) : t === selected}
            onClick={() => choose(i)}
          >
            <strong>
              {batch && (
                <span aria-hidden="true">
                  {batch.includes(i) ? "✓ " : "＋ "}
                </span>
              )}
              {qualified(t)}
            </strong>
            <span id={"catalog-description-" + i}>
              {t.columns.length} {t.columns.length === 1 ? "column" : "columns"}{" "}
              ·{" "}
              {t.unsupported_columns?.length
                ? "Some columns excluded"
                : t.readable
                  ? "Ready to import"
                  : "Unsupported"}
            </span>
          </button>
        ))}
      </div>
      {!rows.length && <p>No loaded tables match these filters.</p>}
      {more && (
        <button className="quiet" disabled={disabled} onClick={more}>
          Load more tables
        </button>
      )}
    </div>
  );
}
export function TableDetails({
  item,
  postgres,
}: {
  item: DiscoveredTable;
  postgres: boolean;
}) {
  const keys = item.columns.filter((c) => c.primary_key);
  const reason = !item.columns.length
    ? "Column details unavailable. Check the table structure and column limit."
    : keys.length !== 1 ||
        !keys[0] ||
        keys[0].nullable ||
        !(postgres ? ["uuid", "int2", "int4", "int8"] : ["int8"]).includes(
          keys[0].data_type,
        )
      ? "Requires a single " +
        (postgres ? "UUID or integer" : "non-null integer") +
        " primary key."
      : "One or more column types are unsupported.";
  return (
    <section aria-label="Selected table" className="catalog-details">
      <strong>{qualified(item)}</strong>
      {!item.readable && <p role="status">Cannot import. {reason}</p>}
      {!item.readable && !!item.columns.length && (
        <ul className="field-summary">
          {item.columns.map((c) => (
            <li key={c.name}>
              {c.name}
              <span>
                {c.primary_key ? "Primary key · " : ""}
                {c.data_type}
                {c.nullable ? " · nullable" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
