import { AllPages, type SearchScope } from "./AllPages";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@arcavin/themes/react";
import type { FieldView, RecordView } from "@arcavin/api-client";
import { formatted } from "./FieldValues";

function label(field: FieldView, row: RecordView) {
  const error = row.formula_errors?.[field.id];
  if (error) return error.replaceAll("_", " ");
  const value = row.values[field.id];
  if (value == null) return "No value";
  if (value === "") return "Empty text";
  if (typeof value === "boolean") return value ? "Checked" : "Unchecked";
  return formatted(field, value);
}

const normalize = (value: string) => value.normalize("NFC").toLowerCase();
const key = (row: RecordView, field: FieldView) => row.id + ":" + field.id;

// Callers supply the rendered row order and the authorized column projection.
export function useGridFind(
  rows: RecordView[],
  fields: FieldView[],
  host: HTMLElement | null,
  scope: SearchScope,
) {
  const [across, expand] = useState(false);
  const [open, show] = useState(false);
  const [query, search] = useState("");
  const [column, restrict] = useState("");
  const [cursor, point] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const current = useRef<HTMLTableCellElement>(null);
  const needle = normalize(query.trim());
  const matches = new Set<string>();
  if (open && !across && needle) {
    const scope = column ? fields.filter((f) => f.id === column) : fields;
    for (const row of rows)
      for (const field of scope) {
        if (normalize(label(field, row)).includes(needle))
          matches.add(key(row, field));
      }
  }
  const ids = Array.from(matches);
  const index = Math.max(0, ids.indexOf(cursor));
  const active = ids[index];
  useLayoutEffect(() => {
    if (active)
      current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  function start(from: HTMLElement) {
    origin.current = from;
    show(true);
    input.current?.select();
  }
  function close(jump = false) {
    const target = jump ? current.current : origin.current;
    expand(false);
    show(false);
    search("");
    restrict("");
    point("");
    (target?.isConnected ? target : trigger.current)?.focus();
  }
  function step(by: number) {
    if (ids.length) point(ids[(index + by + ids.length) % ids.length]!);
  }
  function shortcut(e: KeyboardEvent<HTMLElement>) {
    if (
      e.defaultPrevented ||
      !(e.target instanceof HTMLElement) ||
      e.target.closest("input,select,textarea,[contenteditable]")
    )
      return;
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === "f"
    ) {
      e.preventDefault();
      start(e.target);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }
  return {
    shortcut,
    cell(row: RecordView, field: FieldView) {
      if (!matches.size) return;
      const id = key(row, field);
      if (active === id) return { "data-find": "current", ref: current };
      if (matches.has(id)) return { "data-find": "match" };
    },
    controls: (
      <>
        {host &&
          createPortal(
            <button
              className="quiet"
              title="Find on this page"
              type="button"
              ref={trigger}
              aria-expanded={open}
              onClick={(e) => (open ? close() : start(e.currentTarget))}
            >
              Find
            </button>,
            host,
          )}
        {open && (
          <div
            className="grid-find"
            role="search"
            aria-label="Find on this page"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
              if (e.target === input.current && e.key === "Enter") {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              }
            }}
          >
            <input
              ref={input}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              aria-label={across ? "Search all pages" : "Find on this page"}
              placeholder="Find on this page"
              value={query}
              onChange={(e) => {
                expand(false);
                search(e.target.value);
                point("");
              }}
            />
            <select
              aria-label="Search column"
              value={column}
              onChange={(e) => {
                expand(false);
                restrict(e.target.value);
                point("");
              }}
            >
              <option value="">All visible fields</option>
              {fields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            {!across && (
              <>
                <span role="status" aria-label="Matches on this page">
                  {!needle
                    ? "This page"
                    : ids.length
                      ? index + 1 + " of " + ids.length
                      : "No matches"}
                </span>
                <Button
                  kind="quiet"
                  disabled={!active}
                  aria-label="Previous match"
                  onClick={() => step(-1)}
                >
                  ↑
                </Button>
                <Button
                  kind="quiet"
                  disabled={!active}
                  aria-label="Next match"
                  onClick={() => step(1)}
                >
                  ↓
                </Button>
                <Button
                  kind="quiet"
                  disabled={!active}
                  onClick={() => close(true)}
                >
                  Go to cell
                </Button>
                <Button
                  kind="quiet"
                  disabled={
                    !needle || scope.disabled || query.trim().length > 120
                  }
                  onClick={() => expand(true)}
                >
                  Search all pages
                </Button>
              </>
            )}
            {query.trim().length > 120 && (
              <span>Use up to 120 characters for all pages.</span>
            )}
            <Button
              kind="quiet"
              aria-label="Close find"
              onClick={() => close()}
            >
              ×
            </Button>
            {across && (
              <AllPages
                key={fields.map((f) => f.id).join(",")}
                fields={fields}
                scope={{
                  ...scope,
                  go(hit) {
                    close();
                    scope.go(hit);
                  },
                }}
                column={column}
                query={query.trim()}
                onClose={() => {
                  expand(false);
                  input.current?.focus();
                }}
              />
            )}
          </div>
        )}
      </>
    ),
  };
}
