import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FieldView, RecordView, Layout } from "@arcavin/api-client";
import { Icon } from "@arcavin/themes/react";
import { Choices, formatted, type CellValue } from "./FieldValues";
import { seedValue, filterIssue } from "./contextDefaults";
import { writable, parse, ruleIssue } from "./csv";
import type { CellValues } from "./RecordEditor";
import "./records.css";

export type Entry = {
  fields: FieldView[];
  defaults?: CellValues;
  layout?: Layout;
  save: (values: CellValues) => Promise<boolean>;
  expand: (values: CellValues, trigger: HTMLElement) => void;
};
export function copyValues(fields: FieldView[], row: RecordView): CellValues {
  return Object.fromEntries(
    fields
      .filter(writable)
      .map((f) => [f.id, (row.values[f.id] ?? null) as CellValue]),
  );
}
export function useEntry(
  entry: Entry | undefined,
  fields: FieldView[],
  busy: boolean,
) {
  const [draft, set] = useState<{
    key: string;
    base: CellValues;
    values: CellValues;
    dirty: boolean;
  }>();
  const [issue, warn] = useState("");
  const pending = useRef(false),
    line = useRef<HTMLTableRowElement>(null),
    start = useRef<HTMLButtonElement>(null);
  let lastGroup: { key: string; seed: CellValues } | undefined;
  const [more, show] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const editable = (f: FieldView) => writable(f) && f.kind !== "multi_select";
  function focus(id?: string) {
    requestAnimationFrame(() => {
      const row = line.current;
      const cell = row?.querySelector<HTMLElement>(
        id ? '[data-entry="' + id + '"]' : "[data-entry]",
      );
      cell?.focus();
      cell?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  // A save disables the row. Wait for React to commit the enabled inputs.
  const resumeEntry = useRef(false);
  useLayoutEffect(() => {
    if (busy || !resumeEntry.current) return;
    resumeEntry.current = false;
    if (draft) focus();
  }, [draft, busy, issue]);
  function begin(
    trigger: HTMLElement,
    key = lastGroup?.key,
    seed: CellValues = lastGroup?.seed ?? {},
    id?: string,
  ) {
    if (!entry || busy) return;
    if (draft) {
      focus();
      return;
    }
    const base = Object.fromEntries(
      entry.fields
        .filter(writable)
        .map((f) => [
          f.id,
          seedValue(f, { ...seed, ...entry.defaults }) as CellValue,
        ]),
    );
    if (
      key === undefined ||
      !fields.some(editable) ||
      matchMedia("(max-width:700px)").matches
    ) {
      entry.expand(seed, trigger);
      return;
    }
    warn("");
    set({ key, base, values: base, dirty: false });
    focus(id);
  }
  function cancel() {
    set(undefined);
    warn("");
    requestAnimationFrame(() => start.current?.focus());
  }
  async function commit(again = false) {
    if (!draft || !entry || busy || pending.current) return;
    if (!draft.dirty) {
      if (!again) set(undefined);
      return;
    }
    for (const f of entry.fields) {
      if (!Object.hasOwn(draft.values, f.id)) continue;
      const v = draft.values[f.id];
      try {
        if (typeof v === "string") parse(f, v);
        const error = ruleIssue(f, v) ?? filterIssue(f, v, entry.layout);
        if (error) throw Error(error);
      } catch (e) {
        warn(f.name + " · " + (e as Error).message);
        focus(f.id);
        return;
      }
    }
    pending.current = true;
    try {
      if (await entry.save(draft.values)) {
        warn("");
        if (again) {
          resumeEntry.current = true;
          set({ ...draft, dirty: false, values: draft.base });
        } else set(undefined);
      } else {
        resumeEntry.current = true;
        warn("Record not saved. Check the values and retry.");
      }
    } finally {
      pending.current = false;
    }
  }
  useEffect(() => {
    function away(e: PointerEvent) {
      if (!(e.target instanceof Element)) return;
      if (!menu.current?.contains(e.target)) show(false);
      if (
        draft &&
        !line.current?.contains(e.target) &&
        !e.target.closest(".entry-bar,dialog,.entry-trigger") &&
        e.button === 0
      )
        void commit();
    }
    function shortcut(e: KeyboardEvent) {
      if (e.key === "Escape" && more) {
        show(false);
        start.current?.focus();
      }
      if (
        e.altKey &&
        e.key === "Enter" &&
        entry &&
        start.current &&
        !busy &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        begin(start.current);
      }
    }
    if (!entry) return;
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", shortcut);
    };
  });
  function row(key = "", seed: CellValues = {}, extra = false) {
    if (!entry) return null;
    lastGroup = { key, seed };
    if (!draft || draft.key !== key)
      return (
        <tr className="entry-trigger">
          <th scope="row">
            <button
              disabled={busy}
              title="Add row (Alt + Enter)"
              aria-label="Add row"
              onClick={(e) => begin(e.currentTarget, key, seed)}
            >
              ＋
            </button>
          </th>
          {fields.map((f, i) => (
            <td
              key={f.id}
              onClick={(e) =>
                begin(
                  e.currentTarget,
                  key,
                  seed,
                  editable(f) ? f.id : undefined,
                )
              }
            >
              {i === 0 ? "Add record…" : ""}
            </td>
          ))}
          {extra && <td />}
        </tr>
      );
    return (
      <tr
        ref={line}
        className="entry-active"
        data-dirty={draft.dirty}
        onKeyDown={(e) => {
          if (
            e.nativeEvent.isComposing ||
            (e.target instanceof HTMLButtonElement && e.key !== "Escape")
          )
            return;
          if (e.key === "Enter") {
            e.preventDefault();
            void commit(true);
          }
          if (
            e.key === "Tab" &&
            !e.shiftKey &&
            e.target ===
              Array.from(
                line.current?.querySelectorAll("[data-entry]") ?? [],
              ).at(-1)
          ) {
            e.preventDefault();
            menu.current
              ?.querySelector<HTMLButtonElement>("button:enabled")
              ?.focus();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          }
        }}
      >
        <th scope="row">
          <button
            aria-label="Expand draft"
            disabled={busy}
            onClick={(e) => {
              entry.expand(draft.values, start.current ?? e.currentTarget);
              set(undefined);
              warn("");
            }}
          >
            ↗
          </button>
        </th>
        {fields.map((f) => {
          const v = draft.values[f.id];
          function change(value: CellValue) {
            warn("");
            set({
              ...draft!,
              dirty: true,
              values: { ...draft!.values, [f.id]: value },
            });
          }
          const attrs = {
            "aria-label": "New record · " + f.name,
            "data-entry": f.id,
            disabled: busy,
            value: String(v ?? ""),
          };
          return (
            <td key={f.id}>
              {!editable(f) ? (
                v == null ? (
                  ""
                ) : (
                  formatted(f, v)
                )
              ) : [
                  "single_select",
                  "checkbox",
                  "rating",
                  "collaborator",
                ].includes(f.kind) ? (
                <select
                  {...attrs}
                  onChange={(e) =>
                    change(e.target.value ? parse(f, e.target.value) : null)
                  }
                >
                  <option value="">—</option>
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
                  {...attrs}
                  type={f.kind === "date" ? "date" : "text"}
                  onChange={(e) => change(e.target.value || null)}
                />
              )}
            </td>
          );
        })}
        {extra && <td />}
      </tr>
    );
  }
  function bar(batch?: (mode: "Import CSV" | "Add multiple records") => void) {
    if (!entry) return null;
    return (
      <div className="entry-bar" ref={menu}>
        {draft ? (
          <>
            <button
              className="primary"
              disabled={busy || !draft.dirty}
              onClick={() => void commit()}
            >
              Save row
            </button>
            <button className="quiet" disabled={busy} onClick={cancel}>
              Cancel
            </button>
            {issue && <span role="alert">{issue}</span>}
          </>
        ) : (
          <>
            <button
              className="entry-plus"
              ref={start}
              disabled={busy}
              aria-label="Start new row"
              title="Add row (Alt + Enter)"
              onClick={(e) => begin(e.currentTarget)}
            >
              ＋
            </button>
            <button
              disabled={busy}
              onClick={(e) => entry.expand({}, e.currentTarget)}
            >
              Add record
            </button>
            <button
              disabled={busy}
              aria-label="More ways to add"
              aria-expanded={more}
              onClick={() => show(!more)}
            >
              <Icon name="down" />
            </button>
            {more && (
              <div className="record-pop" onClick={() => show(false)}>
                <button onClick={() => begin(start.current!)}>Add row</button>
                <button onClick={() => entry.expand({}, start.current!)}>
                  Open record form
                </button>
                {batch && (
                  <>
                    <button onClick={() => batch("Add multiple records")}>
                      Add multiple records
                    </button>
                    <button onClick={() => batch("Import CSV")}>
                      Import CSV
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }
  return { row, bar, active: !!draft };
}
