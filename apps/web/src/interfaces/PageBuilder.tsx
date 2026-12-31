import { useRef } from "react";
import type { FieldView } from "@arcavin/api-client";
import { move, type PageLayout, type Section } from "./layout";
import "./page.css";

type OrderProps = {
  label: string;
  index: number;
  count: number;
  onMove: (to: number) => void;
};
function Order({ label, index, count, onMove }: OrderProps) {
  return (
    <>
      <button
        type="button"
        aria-label={"Move " + label + " up"}
        disabled={!index}
        onClick={() => onMove(index - 1)}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label={"Move " + label + " down"}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        ↓
      </button>
    </>
  );
}

type Props = {
  index: number;
  setIndex: (index: number) => void;
  page?: PageLayout | null;
  fields: FieldView[];
  onChange: (page?: PageLayout) => void;
};

export function PageBuilder({
  page,
  fields,
  onChange,
  index,
  setIndex,
}: Props) {
  const drag = useRef<string | undefined>(undefined);
  const sections = page?.sections ?? [];
  const at = Math.min(index, sections.length - 1);
  const section = sections[at];
  const names = new Map(fields.map((f) => [f.id, f.name]));
  const used = new Set(sections.flatMap((s) => s.fields));
  const remaining = fields.filter((f) => !used.has(f.id));
  if (!page || !section)
    return (
      <button
        className="quiet"
        onClick={() => {
          setIndex(0);
          onChange({
            position: "right",
            sections: [
              {
                heading: "Record details",
                columns: 1,
                fields: fields.map((f) => f.id),
              },
            ],
          });
        }}
      >
        Add record details
      </button>
    );
  function update(patch: Partial<Section>) {
    if (page)
      onChange({
        ...page,
        sections: sections.map((s, i) => (i === at ? { ...s, ...patch } : s)),
      });
  }
  function place(id: string, target: number, before?: string) {
    if (!page || !names.has(id) || id === before) return;
    onChange({
      ...page,
      sections: sections.map((s, i) => {
        const ids = s.fields.filter((f) => f !== id);
        if (i === target)
          ids.splice(before ? ids.indexOf(before) : ids.length, 0, id);
        return { ...s, fields: ids };
      }),
    });
    if (target >= 0) setIndex(target);
    drag.current = undefined;
  }
  return (
    <div className="pb-editor">
      <h3>Record details</h3>
      <label>
        Panel position
        <select
          value={page.position}
          onChange={(e) =>
            onChange({
              ...page,
              position: e.target.value as PageLayout["position"],
            })
          }
        >
          <option value="right">Right of records</option>
          <option value="left">Left of records</option>
          <option value="below">Below records</option>
        </select>
      </label>
      <div className="pb-sections" aria-label="Sections" role="group">
        {sections.map((s, i) => {
          const title = s.heading.trim() || "Section " + (i + 1);
          return (
            <div
              className="pb-row"
              key={i}
              onDragOver={(e) => {
                if (drag.current) e.preventDefault();
              }}
              onDrop={(e) => {
                if (drag.current) {
                  e.preventDefault();
                  place(drag.current, i);
                }
              }}
            >
              <button
                className="pb-name"
                aria-pressed={at === i}
                onClick={() => setIndex(i)}
              >
                {title} <small>({s.fields.length})</small>
              </button>
              <Order
                label={title}
                index={i}
                count={sections.length}
                onMove={(to) => {
                  onChange({ ...page, sections: move(sections, i, to) });
                  setIndex(to);
                }}
              />
            </div>
          );
        })}
        <button
          className="quiet"
          disabled={sections.length >= 16}
          onClick={() => {
            onChange({
              ...page,
              sections: [
                ...sections,
                {
                  heading: "Section " + (sections.length + 1),
                  columns: 1,
                  fields: [],
                },
              ],
            });
            setIndex(sections.length);
          }}
        >
          + Add section
        </button>
      </div>
      <label>
        Section heading
        <input
          id="pb-heading"
          maxLength={80}
          value={section.heading}
          onChange={(e) => update({ heading: e.target.value })}
        />
      </label>
      <label>
        Columns
        <select
          value={section.columns}
          onChange={(e) => update({ columns: Number(e.target.value) })}
        >
          <option value={1}>One</option>
          <option value={2}>Two</option>
        </select>
      </label>
      <strong>Section fields</strong>
      <p>Drag a field onto a section or use its placement controls.</p>
      {section.fields.map((id, i) => {
        const label = names.get(id)!;
        return (
          <div
            key={id}
            className="pb-field"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/plain", id);
              drag.current = id;
            }}
            onDragEnd={() => {
              drag.current = undefined;
            }}
            onDragOver={(e) => {
              if (drag.current) e.preventDefault();
            }}
            onDrop={(e) => {
              if (drag.current) {
                e.preventDefault();
                place(drag.current, at, id);
              }
            }}
          >
            <div className="pb-row">
              <span>{label}</span>
              <Order
                label={label}
                index={i}
                count={section.fields.length}
                onMove={(to) => update({ fields: move(section.fields, i, to) })}
              />
            </div>
            <select
              aria-label={"Place " + label}
              value=""
              onChange={(e) => place(id, Number(e.target.value))}
            >
              <option value="" disabled>
                Move field…
              </option>
              {sections.map(
                (s, n) =>
                  n !== at && (
                    <option value={n} key={n}>
                      {s.heading || "Section " + (n + 1)}
                    </option>
                  ),
              )}
              <option value="-1">Remove from details</option>
            </select>
          </div>
        );
      })}
      {remaining.length > 0 && (
        <select
          aria-label="Add field to section"
          value=""
          onChange={(e) => place(e.target.value, at)}
        >
          <option value="" disabled>
            + Add field
          </option>
          {remaining.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      )}
      <button
        className="quiet"
        onClick={() => {
          if (
            !window.confirm(
              "Remove this section from the layout? Source fields and records will stay intact.",
            )
          )
            return;
          onChange(
            sections.length === 1
              ? undefined
              : { ...page, sections: sections.filter((_, i) => i !== at) },
          );
          setIndex(Math.max(0, at - 1));
        }}
      >
        {sections.length === 1 ? "Remove record details" : "Remove section"}
      </button>
    </div>
  );
}
