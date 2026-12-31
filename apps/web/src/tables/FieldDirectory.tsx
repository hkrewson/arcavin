import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@arcavin/themes/react";
import type { FieldView, ManagedTable } from "@arcavin/api-client";
import { fieldTypes } from "./FieldKinds";
import type { FieldAction } from "./SchemaPanel";
import type { usePersonalLayout } from "./PersonalLayout";
import { icons } from "./FieldKinds";
import "./fields.css";

export function FieldInfo({
  field,
  edit,
}: {
  field: FieldView;
  edit?: () => void;
}) {
  const [tip, set] = useState<DOMRect>();
  function clear() {
    set(undefined);
  }
  return field.description ? (
    <>
      <button
        type="button"
        className="quiet field-info"
        aria-label={
          (edit ? "Edit description for " : "Description for ") + field.name
        }
        aria-description={field.description}
        onMouseEnter={(e) => set(e.currentTarget.getBoundingClientRect())}
        onMouseLeave={clear}
        onFocus={(e) => set(e.currentTarget.getBoundingClientRect())}
        onBlur={clear}
        onClick={(e) =>
          edit ? edit() : set(e.currentTarget.getBoundingClientRect())
        }
        onKeyDown={(e) => {
          if (e.key === "Escape" && tip) {
            e.stopPropagation();
            e.preventDefault();
            clear();
          }
        }}
      >
        ⓘ
      </button>
      {tip && (
        <span
          role="tooltip"
          className="field-tip"
          style={{
            left: Math.max(6, Math.min(innerWidth - 286, tip.left - 32)),
            ...(tip.bottom > innerHeight / 2
              ? { bottom: innerHeight - tip.top + 4 }
              : { top: tip.bottom + 4 }),
          }}
        >
          {field.description}
        </span>
      )}
    </>
  ) : null;
}
export function origin(f: FieldView) {
  return f.source_column
    ? "Source"
    : f.related
      ? "Related"
      : f.kind === "formula"
        ? "Calculated"
        : "Local";
}
type Props = {
  layout: ReturnType<typeof usePersonalLayout>;
  table: ManagedTable;
  mode: "manage" | "fields";
  anchor: DOMRect;
  canSchema: boolean;
  close: () => void;
  change: (value: FieldAction) => void;
  preview: () => void;
};
export function FieldDirectory({
  layout,
  table,
  mode,
  anchor,
  canSchema,
  close,
  change,
  preview,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null),
    drag = useRef<string>("");
  const [query, search] = useState(""),
    [from, filter] = useState(""),
    [kind, type] = useState("");
  const manage = mode === "manage",
    title = manage ? "Manage fields" : "Fields",
    cols = layout.all;
  const fields = cols.map((c) =>
    table.fields.find((f) => f.id === c.field_id)!,
  );
  const matches = fields.filter(
    (f) =>
      f.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (!from || origin(f) === from) &&
      (!kind || f.kind === kind),
  );
  const visible = layout.fields.length;
  const pinCount = cols.filter((c) => c.pinned).length;
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    function place() {
      if (!manage && innerWidth > 650) {
        d.style.left =
          Math.max(8, Math.min(innerWidth - d.offsetWidth - 8, anchor.left)) +
          "px";
        d.style.top =
          Math.max(
            8,
            Math.min(innerHeight - d.offsetHeight - 8, anchor.bottom + 5),
          ) + "px";
      } else d.style.cssText = "";
    }
    const ob = new ResizeObserver(place);
    ob.observe(d);
    place();
    window.addEventListener("resize", place);
    d.querySelector("input")?.focus();
    return () => {
      ob.disconnect();
      window.removeEventListener("resize", place);
      d.close();
    };
  }, [anchor, manage]);
  function start(mode: FieldAction["mode"], f?: FieldView) {
    change({
      mode,
      anchor,
      index: f ? table.fields.indexOf(f) : table.fields.length,
      back: manage ? "manage" : "fields",
    });
  }
  function move(id: string, target?: FieldView) {
    const from = cols.findIndex((c) => c.field_id === id),
      to = fields.indexOf(target!);
    if (from < 0 || to < 0 || from === to) return;
    const a = [...cols];
    a.splice(to, 0, a.splice(from, 1)[0]!);
    void layout.save(a.map((c, i) => ({ ...c, pinned: cols[i]!.pinned })));
  }
  const add = canSchema && (
    <button className="quiet fd-accent" onClick={() => start("add")}>
      <Icon name="plus" />
      New field
    </button>
  );
  return (
    <dialog
      ref={ref}
      className={"fd " + (manage ? "fd-manager" : "fd-switch")}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="quiet" aria-label="Close fields" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className="fd-search">
          <input
            type="search"
            placeholder="Find a field"
            aria-label="Find a field"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {manage && (
            <>
              <select
                aria-label="Origin"
                value={from}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">All origins</option>
                {[...new Set(fields.map(origin))].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <select
                aria-label="Filter field type"
                value={kind}
                onChange={(e) => type(e.target.value)}
              >
                <option value="">All types</option>
                {[...new Set(fields.map((f) => f.kind))].map((x) => (
                  <option key={x} value={x}>
                    {fieldTypes[x]}
                  </option>
                ))}
              </select>
              {add}
            </>
          )}
        </div>
        {!manage && (
          <div className="fd-bulk">
            <small>
              {visible} of {fields.length} visible
            </small>
            <button
              className="quiet"
              disabled={layout.disabled || visible === fields.length}
              onClick={() =>
                void layout.save(cols.map((c) => ({ ...c, hidden: false })))
              }
            >
              Show all
            </button>
            <button
              className="quiet"
              disabled={layout.disabled || !matches.length}
              onClick={() =>
                void layout.save(
                  cols.map((c) => ({
                    ...c,
                    hidden: query
                      ? !matches.some((f) => f.id === c.field_id)
                      : c.field_id !== layout.fields[0]?.id,
                  })),
                )
              }
            >
              {query ? "Only matches" : "Keep first"}
            </button>
          </div>
        )}
        <div className="fd-list">
          {manage && (
            <div className="fd-cols">
              <span>Field name</span>
              <span>Type</span>
              <span>Origin</span>
              <span>Required</span>
              <span>Default</span>
            </div>
          )}
          {matches.map((f, i) => {
            const c = cols[fields.indexOf(f)]!;
            const info = (
              <FieldInfo
                field={f}
                edit={canSchema ? () => start("description", f) : undefined}
              />
            );
            const glyph = (
              <span
                className="fd-mark"
                aria-hidden="true"
                title={fieldTypes[f.kind]}
              >
                {icons[f.kind]}
              </span>
            );
            return manage ? (
              <div className="fd-entry" key={f.id}>
                <button
                  className="quiet fd-cols"
                  disabled={!canSchema}
                  onClick={() => start("edit", f)}
                >
                  <strong>{f.name}</strong>
                  <span>
                    {glyph}
                    {fieldTypes[f.kind]}
                  </span>
                  <span>{origin(f)}</span>
                  <span>
                    {origin(f) === "Local"
                      ? f.validation?.required
                        ? "Yes"
                        : "No"
                      : "—"}
                  </span>
                  <span>{String(f.default_value ?? "—")}</span>
                  <Icon name="right" />
                </button>
                {info}
              </div>
            ) : (
              <div
                className="fd-row"
                key={f.id}
                draggable={!layout.disabled}
                onDragStart={(e) => {
                  drag.current = f.id;
                  e.dataTransfer.setData("text/plain", f.name);
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => move(drag.current, f)}
                onDragEnd={() => (drag.current = "")}
              >
                <select
                  aria-label={"Move " + f.name}
                  title="Move to position"
                  disabled={layout.disabled}
                  value={f.id}
                  onChange={(e) =>
                    move(
                      f.id,
                      fields.find((x) => x.id === e.target.value),
                    )
                  }
                  onKeyDown={(e) => {
                    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                      e.preventDefault();
                      move(f.id, matches[i + (e.key === "ArrowUp" ? -1 : 1)]);
                    }
                  }}
                >
                  {fields.map((x, n) => (
                    <option key={x.id} value={x.id}>
                      {n + 1} · {x.name}
                    </option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    disabled={layout.disabled || (!c.hidden && visible === 1)}
                    checked={!c.hidden}
                    onChange={() =>
                      void layout.save(
                        cols.map((x) =>
                          x === c ? { ...x, hidden: !c.hidden } : x,
                        ),
                      )
                    }
                  />
                  {glyph}
                  <span>{f.name}</span>
                </label>
                {info}
                {f.source_column && (
                  <svg
                    aria-label="Source controlled"
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  >
                    <path d="M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3" />
                  </svg>
                )}
                <button
                  className="quiet"
                  aria-label={(c.pinned ? "Unpin " : "Pin ") + f.name}
                  aria-pressed={c.pinned}
                  disabled={layout.disabled || (!c.pinned && pinCount >= 3)}
                  onClick={() => layout.togglePin(f.id)}
                >
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill={c.pinned ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="1.7"
                  >
                    <path d="M16 3l5 5-3 1-5 6v4l-8-8h4l6-5zM9 15l-6 6" />
                  </svg>
                </button>
              </div>
            );
          })}
          {!matches.length && (
            <p>{fields.length ? "No matching fields." : "No fields yet."}</p>
          )}
        </div>
        {!manage && (
          <>
            <footer>
              {add}
              <button
                className="quiet"
                onClick={() => change({ mode: "manage", index: 0, anchor })}
              >
                <Icon name="fields" />
                Manage fields
              </button>
            </footer>
            {fields.length > 0 && (
              <button className="quiet" onClick={preview}>
                Use visible fields in a new view
              </button>
            )}
          </>
        )}
        <small>
          {manage
            ? "Field definitions apply to the entire table."
            : "Visibility, order and pins are personal. Hidden fields remain accessible in record details."}
        </small>
      </div>
    </dialog>
  );
}
