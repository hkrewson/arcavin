import { HistoryDialog } from "./RecordHistory";
import { BatchDialog, type Mode } from "./BatchTools";
import { useEntry, copyValues, type Entry } from "./RecordEntry";
import { RowMenu } from "./RowMenu";
import { FieldDirectory, FieldInfo } from "./FieldDirectory";
import { Icon } from "@arcavin/themes/react";
import type { FieldShortcut } from "../ViewMenu";
import { usePersonalLayout } from "./PersonalLayout";
import { useRangeEditor } from "./RangeEditor";
import { useGridRange } from "./GridRange";
import type { SearchScope } from "./AllPages";
import { useGridFind } from "./GridFind";
import { destination } from "./gridKeys";
import { createPortal } from "react-dom";
import { BatchTools } from "./BatchTools";
import { parse, ruleIssue } from "./csv";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FieldView, ManagedTable, RecordView } from "@arcavin/api-client";
import {
  FieldDialog,
  fieldTypes,
  type FieldAction,
  type SchemaCommand,
} from "./SchemaPanel";
import type { CellValues } from "./RecordEditor";
import { Choices, formatted, fileValue, Download } from "./FieldValues";
import "./grid.css";

import { icons } from "./FieldKinds";
export { icons } from "./FieldKinds";
type Draft = { field: string; row: RecordView; value: string; dirty: boolean };
type Props = {
  resumeAdd?: (trigger: HTMLElement) => void;
  entry?: Entry;
  requestDelete: (row: RecordView, trigger: HTMLElement) => void;
  initialFields?: { current: "manage" | "add" | { path: string } | undefined };
  fieldHost: HTMLElement | null;
  settingsHost: HTMLElement | null;
  owner: boolean;
  shortcut: { current: FieldShortcut | null };
  scope: SearchScope;
  tools: HTMLElement | null;
  table: ManagedTable;
  rows: RecordView[];
  busy: boolean;
  write: boolean;
  canSchema: boolean;
  token: string;
  done: (notice: string, keepPage?: boolean) => void;
  unauthorized: () => void;
  open: (r: RecordView, path?: string, trigger?: HTMLElement) => void;
  schema: SchemaCommand;
  error: string;
  formula: (id: string, position?: number, name?: string) => void;
  update: (row: RecordView, values: CellValues) => Promise<boolean>;
};

export function display(field: FieldView, row: RecordView) {
  const v = row.values[field.id],
    error = row.formula_errors?.[field.id];
  if (error)
    return <span className="formula-error">{error.replaceAll("_", " ")}</span>;
  if (v == null || v === "")
    return (
      <span className="null-cell">{v === "" ? "Empty text" : "No value"}</span>
    );
  if (fileValue(v)) return <Download file={v} />;
  const tint = (o: string) => {
    const background = field.option_colors?.[field.options.indexOf(o)];
    return background ? <i className="fd-dot" style={{ background }} /> : null;
  };
  if (field.kind === "multi_select" && Array.isArray(v))
    return (
      <span className="multi-pills" title={formatted(field, v)}>
        {v.map((o) => (
          <span className="select-cell" key={o}>
            {tint(o)}
            {o}
          </span>
        ))}
      </span>
    );
  if (typeof v === "boolean")
    return (
      <span className="grid-check" aria-label={v ? "Checked" : "Unchecked"}>
        {v ? "☑" : "☐"}
      </span>
    );
  return (
    <span
      className={
        field.kind === "single_select"
          ? "select-cell"
          : ["decimal", "currency", "percent", "formula"].includes(field.kind)
            ? "decimal-cell"
            : ""
      }
    >
      {field.kind === "single_select" && tint(String(v))}
      {formatted(field, v)}
    </span>
  );
}
export function RecordGrid({
  resumeAdd,
  entry,
  requestDelete,
  initialFields,
  fieldHost,
  settingsHost,
  owner,
  shortcut,
  scope,
  tools,
  done,
  unauthorized,
  token,
  table,
  rows,
  busy,
  write,
  canSchema,
  open,
  schema,
  formula,
  error,
  update,
}: Props) {
  const [selection, setSelection] = useState<RecordView[]>([]);
  const rowIds = new Set(rows.map((row) => row.id));
  const selected = selection.filter((r) => rowIds.has(r.id));
  const selectedIds = new Set(selected.map((row) => row.id));
  const all = rows.length > 0 && selected.length === rows.length;
  const grid = useRef<HTMLTableElement>(null);
  const [popup, setPopup] = useState<FieldAction>();
  const [draft, setDraft] = useState<Draft>();
  const layout = usePersonalLayout(table.fields, scope, tools, busy || !!draft);
  const { fields, sizes, resize } = layout;
  const creation = useEntry(entry, fields, busy || !!draft);
  const [actions, showActions] = useState<{
    row: RecordView;
    trigger: HTMLElement;
    x: number;
    y: number;
  }>();
  const [history, showHistory] = useState<string>();
  const [batch, setBatch] = useState<Mode>();
  const common = {
    table,
    token,
    selected,
    write,
    disabled: busy || !!draft,
    clear: () => setSelection([]),
    done,
    unauthorized,
  };
  function launch(
    mode: FieldAction["mode"],
    node: HTMLElement,
    index = table.fields.length,
  ) {
    if (!busy && !draft)
      setPopup({ mode, index, anchor: node.getBoundingClientRect() });
  }
  useEffect(() => {
    if (!busy && fieldHost && initialFields?.current) {
      const mode = initialFields.current;
      initialFields.current = undefined;
      if (typeof mode === "object") {
        if (canSchema)
          setPopup({
            mode: "add",
            path: mode.path,
            index: table.fields.length,
            anchor: fieldHost.getBoundingClientRect(),
          });
      } else if (mode === "manage" || canSchema) launch(mode, fieldHost);
    }
  }, [fieldHost, busy, canSchema, initialFields]);
  const current = layout.all.find(
    (c) => c.field_id === table.fields[popup?.index ?? -1]?.id,
  );
  const quick: FieldShortcut = (f, a) => {
    setPopup(undefined);
    shortcut.current?.(
      f,
      a,
      layout.all.filter((c) => c.hidden).map((c) => c.field_id),
    );
  };
  const popupIndex = fields.findIndex(
    (f) => f.id === table.fields[popup?.index ?? -1]?.id,
  );
  const range = useGridRange(rows, fields, tools, busy || !!draft);
  const editor = useRangeEditor(
    rows,
    fields,
    scope,
    table.version,
    range,
    write && !busy && !draft,
    (text) => done(text, true),
  );
  const find = useGridFind(rows, fields, tools, {
    ...scope,
    disabled: scope.disabled || !!draft,
  });
  // The input owns its text. Keep the latest edit for blur and keyboard commits
  // without reconciling every row on each keystroke.
  const edit = useRef<Draft | undefined>(undefined);
  const [warning, setWarning] = useState("");
  const [target, setTarget] = useState<number>();
  const dragging = useRef<number | undefined>(undefined);
  const committing = useRef(false);
  const [restoreEditor, setRestoreEditor] = useState(false);
  // A failed save may resolve before React re-enables the draft input.
  useLayoutEffect(() => {
    if (!restoreEditor || busy) return;
    setRestoreEditor(false);
    if (draft)
      grid.current
        ?.querySelector<HTMLElement>(".editing :is(input,select)")
        ?.focus();
  }, [restoreEditor, busy, draft]);
  const writable = (f: FieldView) =>
    write && !f.read_only && !f.source_column && f.kind !== "formula";
  function fitColumn(i: number) {
    const field = fields[i]!;
    const node = grid.current;
    if (!node) return;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return;
    const style = getComputedStyle(node.querySelector("td") ?? node);
    context.font = style.fontSize + " " + style.fontFamily;
    const content = rows.map(
      (r) =>
        context.measureText(
          (
            r.formula_errors?.[field.id] ?? formatted(field, r.values[field.id])
          ).slice(0, 256),
        ).width + 44,
    );
    context.font = "600 " + style.fontSize + " " + style.fontFamily;
    resize(
      i,
      Math.ceil(
        Math.max(
          context.measureText(field.name).width + 78,
          context.measureText(fieldTypes[field.kind]).width + 62,
          ...content,
        ),
      ),
    );
  }
  function fieldMenu(i: number, fromCell = false) {
    const button =
      grid.current?.querySelectorAll<HTMLButtonElement>(".column-name")[i];
    if (!button || busy || draft) return;
    if (!fromCell) button.focus();
    setPopup({
      mode: "menu",
      index: table.fields.indexOf(fields[i]!),
      anchor: button.getBoundingClientRect(),
    });
  }
  function focus(y: number, x: number) {
    grid.current?.tBodies[0]?.rows[y]?.cells[x + 1]?.focus();
  }
  function toggleRow(row: RecordView) {
    setSelection(
      selectedIds.has(row.id)
        ? selected.filter((r) => r.id !== row.id)
        : [...selected, row],
    );
  }
  function start(f: FieldView, row: RecordView, initial?: string) {
    if (busy || draft || committing.current || !writable(f)) return;
    setWarning("");
    if (f.kind === "multi_select" || f.kind === "attachment") {
      open(row);
      return;
    }
    edit.current = {
      row,
      field: f.id,
      value: initial ?? String(row.values[f.id] ?? ""),
      dirty: initial != null,
    };
    setDraft(edit.current);
  }
  async function commit(
    row: RecordView,
    values: CellValues,
    move?: [number, number],
  ) {
    if (committing.current || busy) return;
    for (const f of fields) {
      if (!Object.hasOwn(values, f.id)) continue;
      const problem = ruleIssue(f, values[f.id]);
      if (problem) {
        setWarning(f.name + " · " + problem);
        return;
      }
    }
    committing.current = true;
    setWarning("");
    try {
      if (await update(row, values)) {
        setDraft(undefined);
        if (move) requestAnimationFrame(() => focus(...move));
      } else if (draft) {
        setRestoreEditor(true);
      }
    } finally {
      committing.current = false;
    }
  }
  return (
    <>
      {tools && createPortal(<BatchTools {...common} />, tools)}
      {warning && (
        <p role="alert" className="data-error">
          {warning}
        </p>
      )}
      {fieldHost &&
        createPortal(
          <>
            <button
              disabled={busy || !!draft}
              className="quiet"
              onClick={(e) => launch("fields", e.currentTarget)}
            >
              <Icon name="fields" />
              Fields · {fields.length}
            </button>
            {canSchema && (
              <button
                disabled={busy || !!draft}
                className="quiet fd-new"
                onClick={(e) => launch("add", e.currentTarget)}
              >
                <Icon name="plus" />
                New field
              </button>
            )}
          </>,
          fieldHost,
        )}
      {settingsHost &&
        createPortal(
          <button
            className="quiet"
            disabled={busy || !!draft}
            onClick={(e) => launch("manage", e.currentTarget)}
          >
            <Icon name="fields" />
            Manage fields
          </button>,
          settingsHost,
        )}
      {layout.tools}
      {find.controls}
      {range.trigger}
      <div
        onKeyDown={find.shortcut}
        className="grid-scroll studio-scroll"
        ref={layout.region}
        style={{ scrollPaddingInlineStart: layout.inset + 2 }}
        role="region"
        tabIndex={0}
        aria-label={table.name + " records"}
      >
        <table
          ref={grid}
          className="record-grid studio-grid"
          style={{
            width:
              102 + sizes.reduce((a, b) => a + b, 0) + (canSchema ? 50 : 0),
          }}
        >
          <caption className="visually-hidden">
            {table.name} records. Use arrows to navigate, Enter to edit or save,
            Escape to cancel and Delete to clear. Alt and Down opens field
            options. Shift and Space selects a row.
          </caption>
          <colgroup>
            <col style={{ width: 102 }} />
            {fields.map((f, i) => (
              <col key={f.id} style={{ width: sizes[i] }} />
            ))}
            {canSchema && <col style={{ width: 50 }} />}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">
                <input
                  type="checkbox"
                  aria-label="Select all records on this page"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = selected.length > 0 && !all;
                  }}
                  disabled={busy || !rows.length}
                  onChange={() => setSelection(all ? [] : rows)}
                />
                Record
              </th>
              {fields.map((f, i) => (
                <th
                  key={f.id}
                  scope="col"
                  {...layout.pins[i]}
                  className={target === i ? "drop-column" : ""}
                  onDragOver={(e) => {
                    if (dragging.current != null) {
                      e.preventDefault();
                      setTarget(i);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragging.current;
                    setTarget(undefined);
                    dragging.current = undefined;
                    if (from != null) layout.reorder(from, i);
                  }}
                >
                  <button
                    className="column-name"
                    disabled={busy}
                    title={f.name + " · " + fieldTypes[f.kind]}
                    aria-haspopup="dialog"
                    draggable={!layout.disabled}
                    onDragStart={(e) => {
                      dragging.current = i;
                      e.dataTransfer.setData("text/plain", f.name);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      dragging.current = undefined;
                      setTarget(undefined);
                    }}
                    onClick={() => fieldMenu(i)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown" || e.key === "F2") {
                        e.preventDefault();
                        fieldMenu(i);
                      }
                      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                        e.preventDefault();
                        grid.current
                          ?.querySelectorAll<HTMLButtonElement>(".column-name")
                          [i + (e.key === "ArrowRight" ? 1 : -1)]?.focus();
                      }
                    }}
                  >
                    <span className="kind-icon" aria-hidden="true">
                      {icons[f.kind]}
                    </span>
                    <span>{f.name}</span>
                    <span aria-hidden="true">⌄</span>
                    <small>
                      {fieldTypes[f.kind]}
                      {f.validation?.required && " · required"}
                      {f.validation?.unique && " · unique"}
                      {f.source_column
                        ? " · source"
                        : f.read_only
                          ? " · read only"
                          : ""}
                    </small>
                  </button>
                  <FieldInfo
                    field={f}
                    edit={
                      canSchema
                        ? () =>
                            setPopup({
                              mode: "description",
                              index: table.fields.indexOf(f),
                              anchor: grid.current!.getBoundingClientRect(),
                            })
                        : undefined
                    }
                  />
                  <span
                    className="resize-grip"
                    tabIndex={0}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={"Resize column " + (i + 1)}
                    aria-valuenow={sizes[i]}
                    aria-valuemin={110}
                    aria-valuemax={580}
                    onKeyDown={(e) => {
                      if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                        e.preventDefault();
                        resize(
                          i,
                          sizes[i]! + (e.key === "ArrowRight" ? 16 : -16),
                        );
                      }
                    }}
                    onDoubleClick={() => resize(i, 184)}
                    onPointerDown={(e) => {
                      if (layout.disabled) return;
                      const grip = e.currentTarget;
                      const x = e.clientX;
                      let width = sizes[i]!;
                      grip.setPointerCapture(e.pointerId);
                      grip.onpointermove = (ev) => {
                        if (grip.hasPointerCapture(ev.pointerId))
                          resize(i, (width = sizes[i]! + ev.clientX - x), true);
                      };
                      grip.onlostpointercapture = () => {
                        grip.onpointermove = null;
                        resize(i, width);
                      };
                    }}
                  />
                </th>
              ))}
              {canSchema && (
                <th scope="col">
                  <button
                    className="add-column"
                    aria-label="Add field at end"
                    title="Add field"
                    disabled={busy}
                    onClick={(e) =>
                      setPopup({
                        mode: "add",
                        index: table.fields.length,
                        anchor: e.currentTarget.getBoundingClientRect(),
                      })
                    }
                  >
                    +
                  </button>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, y) => (
              <tr
                key={row.id}
                onContextMenu={(e) => {
                  if (
                    busy ||
                    draft ||
                    creation.active ||
                    (e.target as HTMLElement).closest("input,select,a")
                  )
                    return;
                  e.preventDefault();
                  showActions({
                    row,
                    trigger: e.currentTarget.querySelector("button")!,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                className={selectedIds.has(row.id) ? "picked" : undefined}
              >
                <th scope="row" className="record-rail">
                  <span>{y + 1}</span>
                  <div>
                    <input
                      type="checkbox"
                      aria-label={"Select record " + (y + 1)}
                      checked={selectedIds.has(row.id)}
                      disabled={busy}
                      onChange={() => toggleRow(row)}
                    />
                    <button
                      className="record-open"
                      data-open-row={row.id}
                      disabled={busy}
                      onClick={(e) => open(row, undefined, e.currentTarget)}
                      aria-label={"Open record " + (y + 1)}
                    >
                      <span aria-hidden="true" title="Expand record">
                        ↗
                      </span>
                    </button>
                    <button
                      aria-label={"Record actions " + (y + 1)}
                      disabled={busy || !!draft || creation.active}
                      onClick={(e) => {
                        const b = e.currentTarget.getBoundingClientRect();
                        showActions({
                          row,
                          trigger: e.currentTarget,
                          x: b.left,
                          y: b.bottom,
                        });
                      }}
                    >
                      ⋯
                    </button>
                  </div>
                </th>
                {fields.map((f, x) => {
                  const cell =
                    draft?.field === f.id &&
                    draft.row.id === row.id &&
                    writable(f)
                      ? draft
                      : undefined;
                  function finish(move?: [number, number]) {
                    const latest = edit.current;
                    if (
                      !cell ||
                      !latest ||
                      latest.row.id !== cell.row.id ||
                      latest.field !== cell.field ||
                      committing.current
                    )
                      return;
                    if (
                      !latest.dirty ||
                      (latest.value === String(latest.row.values[f.id] ?? "") &&
                        (latest.row.values[f.id] != null || f.kind !== "text"))
                    ) {
                      setDraft(undefined);
                      if (move) requestAnimationFrame(() => focus(...move));
                      return;
                    }
                    try {
                      void commit(
                        latest.row,
                        {
                          [f.id]:
                            latest.value === "" && f.kind !== "text"
                              ? null
                              : parse(f, latest.value),
                        },
                        move,
                      );
                    } catch (err) {
                      setWarning((err as Error).message);
                      requestAnimationFrame(() =>
                        grid.current
                          ?.querySelector<HTMLElement>(".editing input")
                          ?.focus(),
                      );
                    }
                  }
                  const props = cell
                    ? {
                        autoFocus: true,
                        "aria-label": "Edit " + f.name,
                        "aria-invalid": !!warning || undefined,
                        defaultValue: cell.value,
                        disabled: busy,
                        onChange: (
                          e: React.ChangeEvent<
                            HTMLInputElement | HTMLSelectElement
                          >,
                        ) => {
                          if (warning) setWarning("");
                          edit.current = {
                            ...cell,
                            dirty: true,
                            value: e.target.value,
                          };
                        },
                        onBlur: () => finish(),
                      }
                    : null;
                  return (
                    <td
                      key={f.id}
                      {...layout.pins[x]}
                      data-search-cell={row.id + ":" + f.id}
                      {...find.cell(row, f)}
                      {...range.cell(y, x)}
                      tabIndex={cell ? -1 : 0}
                      className={cell ? "editing" : ""}
                      title={writable(f) ? undefined : "Read only"}
                      onFocus={(e) => {
                        if (e.target === e.currentTarget)
                          e.currentTarget.scrollIntoView({
                            block: "nearest",
                            inline: "nearest",
                          });
                      }}
                      onPointerUp={(e) => {
                        if (
                          e.pointerType === "touch" &&
                          !range.active &&
                          !cell &&
                          !(e.target as HTMLElement).closest("button,a")
                        )
                          start(f, row);
                      }}
                      onDoubleClick={(e) => {
                        if (
                          !range.active &&
                          !cell &&
                          !(e.target as HTMLElement).closest("button,a")
                        )
                          start(f, row);
                      }}
                      onPaste={(e) => {
                        if (!cell) editor.paste(e, y, x);
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.defaultPrevented)
                          return;
                        const move = (key: string) =>
                          destination(
                            key,
                            y,
                            x,
                            rows.length,
                            fields.length,
                            e.shiftKey,
                            e.metaKey || e.ctrlKey,
                            Math.max(
                              1,
                              Math.floor(
                                ((grid.current?.parentElement?.clientHeight ??
                                  0) -
                                  54) /
                                  e.currentTarget.offsetHeight,
                              ),
                            ),
                          );

                        if (cell) {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setDraft(undefined);
                            setWarning("");
                            const td = e.currentTarget;
                            requestAnimationFrame(() => td.focus());
                          }
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            finish(
                              e.key === "Enter"
                                ? move(e.shiftKey ? "ArrowUp" : "ArrowDown")
                                : (move("Tab") ?? [y, x]),
                            );
                          }
                          return;
                        }
                        if (e.target !== e.currentTarget || busy || draft)
                          return;
                        if (e.altKey && e.key === "ArrowDown") {
                          e.preventDefault();
                          fieldMenu(x, true);
                          return;
                        }
                        if (e.altKey) return;
                        const step = move(e.key);
                        if (step) {
                          e.preventDefault();
                          focus(...step);
                          range.move([y, x], step, e);
                          return;
                        }
                        if (e.ctrlKey || e.metaKey) return;
                        if (e.key === " " && e.shiftKey) {
                          e.preventDefault();
                          toggleRow(row);
                          return;
                        }
                        if (
                          e.key === "Enter" &&
                          e.currentTarget.querySelector("button")
                        ) {
                          e.preventDefault();
                          e.currentTarget.querySelector("button")?.click();
                          return;
                        }
                        if (!writable(f)) return;
                        if (e.key === "Enter" || e.key === "F2") {
                          e.preventDefault();
                          start(f, row);
                        } else if (
                          e.key === "Delete" ||
                          e.key === "Backspace"
                        ) {
                          e.preventDefault();
                          void commit(row, { [f.id]: null });
                        } else if (e.key === " " && f.kind === "checkbox") {
                          e.preventDefault();
                          void commit(row, {
                            [f.id]: row.values[f.id] !== true,
                          });
                        } else if (
                          e.key.length === 1 &&
                          [
                            "text",
                            "decimal",
                            "currency",
                            "percent",
                            "uuid",
                          ].includes(f.kind)
                        ) {
                          e.preventDefault();
                          start(f, row, e.key);
                        }
                      }}
                    >
                      {cell && props ? (
                        [
                          "checkbox",
                          "rating",
                          "collaborator",
                          "single_select",
                        ].includes(f.kind) ? (
                          <select {...props}>
                            <option value="">No value</option>
                            {f.kind === "checkbox" ? (
                              <>
                                <option value="true">Checked</option>
                                <option value="false">Unchecked</option>
                              </>
                            ) : (
                              <Choices field={f} />
                            )}
                          </select>
                        ) : (
                          <input
                            {...props}
                            type={f.kind === "date" ? "date" : "text"}
                            maxLength={10000}
                          />
                        )
                      ) : f.kind === "linked_record" && f.related ? (
                        <button
                          className="linked-cell"
                          disabled={busy}
                          title={formatted(f, row.values[f.id])}
                          onClick={(e) =>
                            open(
                              row,
                              f.related!.spec.relationship_id +
                                ":" +
                                (f.related!.spec.children
                                  ? "children"
                                  : "parent"),
                              e.currentTarget,
                            )
                          }
                        >
                          <span aria-hidden="true">↗ </span>
                          {formatted(f, row.values[f.id])}
                        </button>
                      ) : (
                        display(f, row)
                      )}
                    </td>
                  );
                })}
                {canSchema && <td />}
              </tr>
            ))}
          </tbody>
          <tfoot>{creation.row("", {}, canSchema)}</tfoot>
        </table>
      </div>
      {resumeAdd && (
        <div className="entry-bar">
          <button disabled={busy} onClick={(e) => resumeAdd(e.currentTarget)}>
            Add record
          </button>
        </div>
      )}
      {(!selected.length || creation.active) &&
        creation.bar(!table.restricted ? setBatch : undefined)}
      {batch && entry && (
        <BatchDialog
          {...common}
          mode={batch}
          close={() => setBatch(undefined)}
        />
      )}
      {history && (
        <HistoryDialog
          {...common}
          key={history}
          recordId={history}
          close={() => showHistory(undefined)}
        />
      )}
      {actions && (
        <RowMenu
          {...actions}
          fields={fields}
          table={table.id}
          close={() => showActions(undefined)}
          open={() => open(actions.row, undefined, actions.trigger)}
          history={() => showHistory(actions.row.id)}
          duplicate={
            entry && !table.restricted
              ? () =>
                  entry.expand(
                    copyValues(table.fields, actions.row),
                    actions.trigger,
                  )
              : undefined
          }
          remove={
            entry && !table.restricted
              ? () => requestDelete(actions.row, actions.trigger)
              : undefined
          }
        />
      )}
      {range.summary(editor.actions)}
      {editor.dialog}
      {popup && (popup.mode === "fields" || popup.mode === "manage") ? (
        <FieldDirectory
          key={popup.mode}
          mode={popup.mode}
          layout={layout}
          anchor={popup.anchor}
          table={table}
          canSchema={canSchema}
          change={setPopup}
          close={() => setPopup(undefined)}
          preview={() => quick(fields[0]!, "Fields")}
        />
      ) : (
        popup && (
          <FieldDialog
            owner={owner}
            shortcut={quick}
            pinned={!!current?.pinned}
            pin={
              current &&
              !layout.disabled &&
              (current.pinned || layout.all.filter((c) => c.pinned).length < 3)
                ? () => {
                    layout.togglePin(current.field_id);
                    setPopup(undefined);
                  }
                : undefined
            }
            hide={
              current && !layout.disabled && fields.length > 1
                ? () => {
                    void layout.save(
                      layout.all.map((c) =>
                        c === current ? { ...c, hidden: true } : c,
                      ),
                    );
                    setPopup(undefined);
                  }
                : undefined
            }
            unauthorized={unauthorized}
            token={token}
            key={popup.mode + popup.index + ":" + table.version}
            action={popup}
            table={table}
            busy={busy}
            canSchema={canSchema}
            change={setPopup}
            close={() =>
              setPopup(
                popup.back
                  ? { ...popup, mode: popup.back, back: undefined }
                  : undefined,
              )
            }
            command={schema}
            formula={formula}
            error={error}
            fitWidth={() => fitColumn(popupIndex)}
            resetWidth={() => resize(popupIndex, 184)}
          />
        )
      )}
    </>
  );
}
