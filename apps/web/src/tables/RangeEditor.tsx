import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import {
  ApiError,
  batchRecords,
  patchViewRecords,
  type RecordView,
  type FieldView,
} from "@arcavin/api-client";
import type { SearchScope } from "./AllPages";
import type { useGridRange } from "./GridRange";
import {
  rangePlan,
  type Bounds,
  type Operation,
  type RangePlan,
} from "./rangePlan";
import { writable } from "./csv";
import { formatted } from "./FieldValues";
import "./batch.css";

type Preview = { plan: RangePlan; id: string; context: string };
export function useRangeEditor(
  rows: RecordView[],
  fields: FieldView[],
  scope: SearchScope,
  tableVersion: number | undefined,
  range: ReturnType<typeof useGridRange>,
  enabled: boolean,
  done: (message: string) => void,
) {
  const [preview, set] = useState<Preview>();
  const context = JSON.stringify([
    scope.ws,
    scope.target,
    scope.version,
    tableVersion,
    fields.map((f) => [f.id, f.read_only]),
    rows.map((r) => r.id),
  ]);
  const allowed =
    enabled && tableVersion !== undefined && fields.some(writable);
  const box = range.bounds;
  function start(operation: Operation, bounds: Bounds, input?: string) {
    if (!allowed || scope.disabled) return;
    let plan: RangePlan;
    try {
      plan = rangePlan(rows, fields, operation, bounds, input);
    } catch (e) {
      plan = { operation, issue: (e as Error).message, cells: [], patches: [] };
    }
    set({ plan, id: crypto.randomUUID(), context });
  }
  useEffect(() => {
    if (preview && preview.context !== context) set(undefined);
  }, [preview, context]);
  return {
    paste(e: ClipboardEvent, y: number, x: number) {
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      e.preventDefault();
      start(
        "Paste",
        box ?? { top: y, bottom: y, left: x, right: x },
        e.clipboardData.getData("text/plain"),
      );
    },
    actions: allowed && box && (
      <>
        <button
          className="quiet"
          disabled={scope.disabled || box.top === box.bottom}
          onClick={() => start("Fill down", box)}
        >
          Fill down
        </button>
        <button
          className="quiet"
          disabled={scope.disabled || box.left === box.right}
          onClick={() => start("Fill right", box)}
        >
          Fill right
        </button>
      </>
    ),
    dialog: preview && preview.context === context && (
      <Review
        key={preview.id}
        plan={preview.plan}
        close={() => set(undefined)}
        disabled={!allowed || scope.disabled}
        stale={preview.plan.patches.some(
          (p) =>
            !rows.some(
              (r) => r.id === p.id && r.revision === p.expected_revision,
            ),
        )}
        apply={async () => {
          const base = {
            request_id: preview.id,
            expected_version: scope.version,
          };
          const patches = preview.plan.patches;
          if ("table_id" in scope.target)
            await batchRecords(scope.ws, scope.target.table_id, scope.token, {
              ...base,
              change: { operation: "patch", rows: patches },
            });
          else
            await patchViewRecords(
              scope.ws,
              scope.target.view_id,
              scope.token,
              { ...base, table_version: tableVersion!, rows: patches },
            );
          range.clear();
          set(undefined);
          done(preview.plan.operation + " applied.");
        }}
        unauthorized={scope.unauthorized}
      />
    ),
  };
}

function value(field: FieldView, v: unknown) {
  if (v == null) return <em>Blank</em>;
  if (v === "") return <em>Empty text</em>;
  return field.kind === "attachment" ||
    field.related ||
    field.kind === "collaborator"
    ? formatted(field, v)
    : Array.isArray(v)
      ? JSON.stringify(v)
      : String(v);
}

function Review({
  plan,
  close,
  apply,
  disabled,
  stale,
  unauthorized,
}: {
  plan: RangePlan;
  close: () => void;
  apply: () => Promise<void>;
  disabled: boolean;
  stale: boolean;
  unauthorized: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, working] = useState(false),
    [error, fail] = useState(""),
    [blocked, block] = useState(false),
    [offset, page] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const invalid = plan.cells.filter((c) => c.error);
  const changes = plan.cells.filter((c) => c.changed);
  const list = [...invalid, ...changes];
  const issue =
    plan.issue || (stale ? "Records changed. Close and preview again." : error);
  const stop =
    disabled ||
    busy ||
    blocked ||
    !!plan.issue ||
    stale ||
    !!invalid.length ||
    !changes.length;
  async function save() {
    if (stop) return;
    working(true);
    try {
      await apply();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return unauthorized();
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        block(true);
        fail(
          e.status === 409
            ? "Records or settings changed. Refresh and preview again."
            : e.status === 403 || e.status === 404
              ? "Access or record availability changed. Refresh before editing."
              : e.status === 400
                ? e.message
                : "The server rejected the selection. Check values and permissions.",
        );
      } else
        fail(
          "Save unconfirmed. Retry this preview or refresh to check the records.",
        );
    } finally {
      working(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="batch-dialog range-preview"
      aria-labelledby="range-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <h2 id="range-title">{plan.operation} preview</h2>
      <p>
        {changes.length} changes across{" "}
        {new Set(changes.map((c) => c.row)).size} records · {invalid.length}{" "}
        invalid · {plan.cells.length - list.length} unchanged
      </p>
      {invalid.length > 0 && (
        <p role="alert">
          Fix all invalid cells before applying. No records have changed.
        </p>
      )}
      {issue && <p role="alert">{issue}</p>}
      {!!list.length && (
        <div
          className="range-list"
          key={offset}
          tabIndex={0}
          role="region"
          aria-label="Changes"
        >
          {list.slice(offset, offset + 40).map((c) => (
            <div key={c.row + c.field.id}>
              <strong>
                Row {c.row} · {c.field.name}
              </strong>
              <span>{value(c.field, c.before)}</span>
              <span>
                →{" "}
                {c.error ? String(c.after ?? "Blank") : value(c.field, c.after)}
              </span>
              {c.error && <b>{c.error}</b>}
            </div>
          ))}
        </div>
      )}
      <footer>
        {list.length > 40 && (
          <>
            <button
              className="quiet"
              disabled={!offset}
              onClick={() => page(offset - 40)}
            >
              Previous
            </button>
            {offset + 1}–{Math.min(offset + 40, list.length)} of {list.length}
            <button
              className="quiet"
              disabled={offset + 40 >= list.length}
              onClick={() => page(offset + 40)}
            >
              Next
            </button>
          </>
        )}
        <button className="quiet" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={stop} onClick={() => void save()}>
          {busy ? "Applying…" : "Apply changes"}
        </button>
      </footer>
    </dialog>
  );
}
