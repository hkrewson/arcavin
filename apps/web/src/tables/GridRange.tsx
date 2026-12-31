import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import type { FieldView, RecordView } from "@arcavin/api-client";
import type { Position } from "./gridKeys";
import { formatted } from "./FieldValues";
import { spreadsheetText } from "./csv";

function clipboardValue(field: FieldView, row: RecordView) {
  const v = row.values[field.id],
    error = row.formula_errors?.[field.id];
  if (error) return "#ERROR " + error.replaceAll("_", " ");
  if (v == null) return "";
  if (
    field.related ||
    field.kind === "attachment" ||
    field.kind === "collaborator"
  )
    return formatted(field, v);
  if (field.kind === "multi_select") return JSON.stringify(v);
  return String(v);
}

function encodeCell(field: FieldView, row: RecordView) {
  const text = clipboardValue(field, row);
  const numeric =
    [
      "decimal",
      "currency",
      "percent",
      "rating",
      "count",
      "rollup",
      "formula",
    ].includes(field.kind) && /^-?\d+(\.\d+)?$/.test(text);
  const safe = spreadsheetText(text, numeric);
  return /["\t\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

type Range = { anchor: Position; end: Position; order: string };
export function useGridRange(
  rows: RecordView[],
  fields: FieldView[],
  host: HTMLElement | null,
  disabled: boolean,
) {
  const [selection, set] = useState<Range>();
  const [mode, toggle] = useState(false);
  const [message, say] = useState("");
  const drag = useRef<number | null>(null);
  const focused = useRef<Position | null>(null);
  const order = JSON.stringify([
    rows.map((r) => r.id),
    fields.map((f) => f.id),
  ]);
  const range = selection?.order === order ? selection : undefined;
  const [ay, ax] = range?.anchor ?? [-1, -1];
  const [ey, ex] = range?.end ?? [-1, -1];
  const top = Math.min(ay, ey),
    bottom = Math.max(ay, ey),
    left = Math.min(ax, ex),
    right = Math.max(ax, ex);
  const count = range ? (bottom - top + 1) * (right - left + 1) : 0;
  const active = count > 1 || mode;
  function clear() {
    drag.current = null;
    set(undefined);
    toggle(false);
    say("");
  }
  useEffect(() => {
    focused.current = null;
    clear();
  }, [order]);
  useEffect(() => {
    const stop = () => {
      drag.current = null;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);
  function extend(anchor: Position, end: Position) {
    say("");
    set({ order, anchor, end });
  }
  function move(from: Position, to: Position, e: KeyboardEvent) {
    if (e.shiftKey && e.key !== "Tab") extend(range?.anchor ?? from, to);
    else clear();
  }
  function text() {
    return rows
      .slice(top, bottom + 1)
      .map((row) =>
        fields
          .slice(left, right + 1)
          .map((field) => encodeCell(field, row))
          .join("\t"),
      )
      .join("\n");
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      say("Copied");
    } catch {
      say(
        "Clipboard unavailable. Focus a selected cell and use Ctrl or ⌘ + C.",
      );
    }
  }
  function cell(y: number, x: number) {
    const inside = range && y >= top && y <= bottom && x >= left && x <= right;
    const pos: Position = [y, x];
    return {
      "data-pick": mode || undefined,
      "data-range":
        inside && active
          ? [
              y === top ? "top" : "",
              y === bottom ? "bottom" : "",
              x === left ? "left" : "",
              x === right ? "right" : "",
            ].join(" ")
          : undefined,
      onFocusCapture: (e: React.FocusEvent<HTMLTableCellElement>) => {
        if (e.target === e.currentTarget) {
          focused.current = pos;
          if (!inside && range && drag.current === null) set(undefined);
        }
      },
      onPointerDown: (e: PointerEvent<HTMLTableCellElement>) => {
        if (
          disabled ||
          e.button !== 0 ||
          !e.isPrimary ||
          (e.target as HTMLElement).closest("input,select,textarea,button,a")
        )
          return;
        if (e.pointerType === "touch") {
          if (!mode) clear();
          return;
        }
        const anchor = range?.anchor ?? (mode ? pos : (focused.current ?? pos));

        e.preventDefault();
        drag.current = e.pointerId;
        e.currentTarget.focus({ preventScroll: true });
        extend(e.shiftKey || mode ? anchor : pos, pos);
      },
      onPointerUpCapture: (e: PointerEvent<HTMLTableCellElement>) => {
        if (!disabled && mode && e.pointerType === "touch" && e.isPrimary) {
          e.currentTarget.focus({ preventScroll: true });
          extend(range?.anchor ?? pos, pos);
        }
      },
      onPointerEnter: (e: PointerEvent<HTMLTableCellElement>) => {
        if (
          disabled ||
          drag.current !== e.pointerId ||
          !(e.buttons & 1) ||
          !range
        )
          return;
        extend(range.anchor, pos);
        e.currentTarget.focus();
      },
      onKeyDownCapture: (e: KeyboardEvent<HTMLTableCellElement>) => {
        if (e.target !== e.currentTarget || !active) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          clear();
        } else if (
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          (["Backspace", "Delete", "Enter", "F2"].includes(e.key) ||
            (e.key.length === 1 && !(e.shiftKey && e.key === " ")))
        ) {
          e.preventDefault();
          e.stopPropagation();
          say("Clear the range to edit one cell.");
        }
      },
      onCopy: (e: ClipboardEvent<HTMLTableCellElement>) => {
        if ((e.target as HTMLElement).closest("input,textarea,select")) return;
        e.preventDefault();
        e.clipboardData.setData(
          "text/plain",
          inside && active
            ? text()
            : fields[x]!.kind === "collaborator"
              ? String(rows[y]!.values[fields[x]!.id] ?? "")
              : clipboardValue(fields[x]!, rows[y]!),
        );
        if (inside && active) say("Copied");
      },
    };
  }
  return {
    cell,
    move,
    active,
    trigger:
      host &&
      createPortal(
        <button
          type="button"
          className="quiet"
          aria-pressed={mode}
          disabled={disabled || !rows.length || !fields.length}
          onClick={() => {
            clear();
            toggle(!mode);
          }}
        >
          Select cells
        </button>,
        host,
      ),
    bounds: range && active ? { top, bottom, left, right } : undefined,
    clear,
    summary: (actions?: React.ReactNode) =>
      active && (
        <div className="range-tools">
          <span role="status">
            {count
              ? bottom -
                top +
                1 +
                " × " +
                (right - left + 1) +
                " · " +
                count +
                (count === 1 ? " cell" : " cells")
              : "Choose the first cell, then the opposite corner."}
            {message && " · " + message}
          </span>
          <button
            className="quiet"
            disabled={!count || disabled}
            onClick={() => void copy()}
          >
            Copy range
          </button>
          {actions}
          <button className="quiet" onClick={clear}>
            Clear range
          </button>
        </div>
      ),
  };
}
