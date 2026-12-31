import type { CellValues } from "./tables/RecordEditor";
import { useEntry, type Entry } from "./tables/RecordEntry";
import { FieldInfo } from "./tables/FieldDirectory";
import { usePersonalLayout } from "./tables/PersonalLayout";
import { useRangeEditor } from "./tables/RangeEditor";
import { useGridRange } from "./tables/GridRange";
import type { SearchScope } from "./tables/AllPages";
import { useGridFind } from "./tables/GridFind";
import { useState, Fragment } from "react";
import type { FieldView, RecordView } from "@arcavin/api-client";
import { formatted } from "./tables/FieldValues";
import { display, icons } from "./tables/RecordGrid";
import { destination } from "./tables/gridKeys";
import { fieldTypes } from "./tables/SchemaPanel";

export function ViewGrid({
  entry,
  tableVersion,
  done,
  findHost,
  scope,
  rows,
  fields: source,
  group,
  open,
  add,
  busy,
}: {
  entry?: Entry;
  tableVersion: number;
  done: (text: string) => void;
  scope: SearchScope;
  findHost: HTMLElement | null;
  rows: RecordView[];
  fields: FieldView[];
  group?: FieldView;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
  add?: (row: RecordView, trigger: HTMLElement) => void;
  busy: boolean;
}) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const layout = usePersonalLayout(source, scope, findHost, busy);
  const { region, fields, sizes } = layout;
  const creation = useEntry(entry, fields, busy);
  const groups = new Map<string, RecordView[]>();
  for (const row of rows) {
    const key = group ? JSON.stringify(row.values[group.id] ?? null) : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const visibleRows = Array.from(groups).flatMap(([key, items]) =>
    collapsed.has(key) ? [] : items,
  );
  const rowIndex = new Map(visibleRows.map((row, i) => [row.id, i]));
  const range = useGridRange(visibleRows, fields, findHost, busy);
  const editor = useRangeEditor(
    visibleRows,
    fields,
    scope,
    tableVersion,
    range,
    !busy,
    done,
  );
  const find = useGridFind(visibleRows, fields, findHost, scope);
  let position = 0;
  return (
    <>
      {layout.tools}
      {find.controls}
      {range.trigger}
      <div
        onKeyDown={find.shortcut}
        ref={region}
        className="grid-scroll studio-scroll"
        style={{ scrollPaddingInlineStart: layout.inset + 2 }}
        tabIndex={0}
        role="region"
        aria-label="View records"
      >
        <table
          className="record-grid studio-grid"
          style={{ width: 72 + sizes.reduce((a, b) => a + b, 0) }}
        >
          <colgroup>
            <col style={{ width: 72 }} />
            {fields.map((f, i) => (
              <col key={f.id} style={{ width: sizes[i] }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" style={{ width: 72 }}>
                Record
              </th>
              {fields.map((f, i) => (
                <th scope="col" key={f.id} {...layout.pins[i]}>
                  <div className="view-column">
                    <span className="kind-icon" aria-hidden>
                      {icons[f.kind]}
                    </span>
                    <span title={f.name}>{f.name}</span>
                    <small>
                      {fieldTypes[f.kind]}
                      {f.read_only || f.source_column || f.kind === "formula"
                        ? " · read only"
                        : ""}
                    </small>
                  </div>
                  <FieldInfo field={f} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from(groups, ([key, items]) => {
              const first = items[0]!;
              const value = group && first.values[group.id];
              const start = position;
              position += items.length;
              const folded = collapsed.has(key);
              return (
                <Fragment key={key}>
                  {group && (
                    <tr className="view-group">
                      <th scope="row" colSpan={fields.length + 1}>
                        <div>
                          <button
                            className="view-fold"
                            aria-expanded={!folded}
                            disabled={creation.active}
                            onClick={() => {
                              const next = new Set(collapsed);
                              if (folded) next.delete(key);
                              else next.add(key);
                              setCollapsed(next);
                            }}
                          >
                            <span aria-hidden>{folded ? "▸" : "▾"}</span>{" "}
                            {group.name} ·{" "}
                            {value == null
                              ? "No value"
                              : formatted(group, value)}{" "}
                            <span>({items.length})</span>
                          </button>
                          {add && !group.read_only && !group.source_column && (
                            <button
                              className="quiet group-add"
                              disabled={busy}
                              onClick={(e) => add(first, e.currentTarget)}
                            >
                              + Add to group
                            </button>
                          )}
                        </div>
                      </th>
                    </tr>
                  )}
                  {!folded &&
                    items.map((row, i) => (
                      <tr key={row.id}>
                        <th scope="row">
                          <button
                            className="record-open"
                            disabled={busy}
                            aria-label={"Open record " + (start + i + 1)}
                            onClick={(e) =>
                              open(row, undefined, e.currentTarget)
                            }
                          >
                            {start + i + 1} ↗
                          </button>
                        </th>
                        {fields.map((f, x) => (
                          <td
                            key={f.id}
                            {...layout.pins[x]}
                            data-search-cell={row.id + ":" + f.id}
                            {...find.cell(row, f)}
                            {...range.cell(rowIndex.get(row.id)!, x)}
                            onPaste={(e) =>
                              editor.paste(e, rowIndex.get(row.id)!, x)
                            }
                            tabIndex={0}
                            onDoubleClick={(e) => {
                              if (
                                !range.active &&
                                !busy &&
                                e.target instanceof Element &&
                                !e.target.closest("button,a")
                              )
                                open(row, f.id, e.currentTarget);
                            }}
                            onKeyDown={(e) => {
                              if (busy || e.target !== e.currentTarget) return;
                              if (e.key === "Enter" || e.key === "F2") {
                                e.preventDefault();
                                open(row, f.id, e.currentTarget);
                                return;
                              }
                              const box = region.current!;
                              const lines = Array.from(
                                box.querySelectorAll(
                                  "tbody tr:not(.view-group,.entry-active,.entry-trigger)",
                                ),
                              );
                              const y = lines.indexOf(
                                e.currentTarget.parentElement!,
                              );
                              const dest = destination(
                                e.key,
                                y,
                                x,
                                lines.length,
                                fields.length,
                                e.shiftKey,
                                e.ctrlKey || e.metaKey,
                                Math.max(
                                  1,
                                  Math.floor(
                                    (box.clientHeight - 52) /
                                      e.currentTarget.offsetHeight,
                                  ),
                                ),
                              );
                              if (dest) {
                                e.preventDefault();
                                lines[dest[0]]
                                  ?.querySelectorAll("td")
                                  [dest[1]]?.focus();
                                range.move([y, x], dest, e);
                              }
                            }}
                          >
                            {display(f, row)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  {!folded &&
                    (!group ||
                      (!group.read_only &&
                        !group.source_column &&
                        !group.related &&
                        group.kind !== "formula")) &&
                    creation.row(
                      key,
                      group
                        ? ({ [group.id]: value ?? null } as CellValues)
                        : {},
                    )}
                </Fragment>
              );
            })}
            {!groups.size && creation.row()}
          </tbody>
        </table>
      </div>
      {creation.bar()}
      {range.summary(editor.actions)}
      {editor.dialog}
    </>
  );
}
