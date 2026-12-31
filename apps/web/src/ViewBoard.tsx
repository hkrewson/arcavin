import { cardFields, preference } from "./BoardSettings";
import { useRef, useState } from "react";
import { Overlay, Button } from "@arcavin/themes/react";
import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { formatted } from "./tables/FieldValues";
import { filterIssue } from "./tables/contextDefaults";
import { ruleIssue, writable } from "./tables/csv";
import "./board.css";

export type LaneValue = string | boolean | null;
type Picked = { id: string; revision: number };
type Props = {
  page: ViewPage;
  fields: FieldView[];
  embedded?: { title: FieldView; details: FieldView[] };
  lane: FieldView;
  activeRecord?: string;
  disabled: boolean;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
  create?: (value: LaneValue, trigger: HTMLElement) => void;
  paginate: (pages: number[]) => void;
  move?: (row: RecordView, value: LaneValue) => Promise<boolean>;
};

export function ViewBoard({
  page,
  fields,
  lane,
  embedded,
  activeRecord,
  disabled,
  open,
  create,
  move,
  paginate,
}: Props) {
  const [pending, choose] = useState<Picked & { to: number }>();
  const drag = useRef<Picked | null>(null);
  const [over, highlight] = useState<number>();
  const summary = page.board;
  const total = summary?.counts.reduce((sum, n) => sum + n, 0) ?? 0;
  const cards = page.page.records;
  const values: LaneValue[] =
    lane.kind === "checkbox" ? [false, true] : [...lane.options];
  values.push(null);
  const buckets = new Map<unknown, RecordView[]>();
  for (const row of cards) {
    const value = row.values[lane.id] ?? null;
    if (!buckets.has(value)) buckets.set(value, []);
    buckets.get(value)!.push(row);
  }
  const lanes = values.flatMap((value, index) => {
    const rows = buckets.get(value) ?? [];
    const valid =
      !filterIssue(lane, value, page.layout) && !ruleIssue(lane, value);
    const count = summary?.counts[index] ?? rows.length;
    const current = summary?.pages[index] ?? 0;
    if (!valid && !count) return [];
    const name =
      value === null
        ? lane.options.includes("Unassigned")
          ? "Unassigned (blank)"
          : "Unassigned"
        : formatted(lane, value);
    return [
      {
        index,
        value,
        name,
        rows,
        count,
        current,
        allowed: !!move && !embedded && writable(lane) && valid,
      },
    ];
  });
  const destinations = lanes.filter((l) => l.allowed);
  const config = embedded ? undefined : preference(page);
  const { title, details } = embedded ?? cardFields(fields, lane, config);
  function text(row: RecordView, f: FieldView) {
    return (
      row.formula_errors?.[f.id]?.replaceAll("_", " ") ??
      formatted(f, row.values[f.id])
    );
  }
  function label(row: RecordView) {
    return title && row.values[title.id] != null && text(row, title).trim()
      ? text(row, title)
      : "Record " + row.id.slice(0, 8);
  }
  const selected = cards.find((r) => r.id === pending?.id);
  const destination = lanes.find((l) => l.index === pending?.to);
  function propose(item: Picked, to: number) {
    if (disabled) return;
    const row = cards.find((r) => r.id === item.id);
    if (!row || values[to] === (row.values[lane.id] ?? null)) return;
    choose({ ...item, to });
  }
  return (
    <section
      data-compact={!!config?.compact}
      className="view-board"
      aria-label="Record board"
    >
      <p className="board-note">
        {summary
          ? total.toLocaleString() +
            (total === 1 ? " record in this view." : " records in this view.")
          : "Counts reflect this page."}{" "}
        {embedded
          ? "Select a card to inspect the record."
          : !writable(lane)
            ? "This lane field is read only."
            : destinations.length > 1
              ? "Drag a card or choose Move to change " + lane.name + "."
              : "The view filters or field rules limit available lanes."}
      </p>
      <div
        className="board-track"
        role="region"
        aria-label="Board lanes"
        tabIndex={0}
      >
        {lanes.map((l) => {
          const changePage = (delta: number) => {
            if (!summary) return;
            const pages = [...summary.pages];
            pages[l.index] = l.current + delta;
            paginate(pages);
          };
          const canDrop = l.allowed && !disabled;
          const alternatives = destinations.length > Number(l.allowed);
          return (
            <section
              key={l.index}
              aria-label={l.name}
              className="board-lane"
              data-over={over === l.index}
              onDragOver={(e) => {
                if (drag.current && canDrop) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  highlight(l.index);
                }
              }}
              onDragLeave={(e) => {
                if (
                  !(e.relatedTarget instanceof Node) ||
                  !e.currentTarget.contains(e.relatedTarget)
                )
                  highlight(undefined);
              }}
              onDrop={(e) => {
                e.preventDefault();
                highlight(undefined);
                if (canDrop && drag.current) propose(drag.current, l.index);
                drag.current = null;
              }}
            >
              <div className="board-top">
                <div className="board-heading">
                  <h3>{l.name}</h3>
                  <span>{l.count.toLocaleString()}</span>
                  {create && page.can_create && l.allowed && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={disabled}
                      title={"Add record to " + l.name}
                      aria-label={"Add record to " + l.name}
                      onClick={(e) => create(l.value, e.currentTarget)}
                    >
                      +
                    </button>
                  )}
                </div>
                {summary && l.count > summary.size && (
                  <div className="board-pager">
                    <button
                      type="button"
                      className="quiet"
                      aria-label={"Previous page in " + l.name}
                      disabled={disabled || !l.current}
                      onClick={() => changePage(-1)}
                    >
                      ←
                    </button>
                    <span aria-live="polite">
                      {l.current * summary.size + 1}–
                      {l.current * summary.size + l.rows.length} of {l.count}
                    </span>
                    <button
                      type="button"
                      className="quiet"
                      aria-label={"Next page in " + l.name}
                      disabled={
                        disabled || (l.current + 1) * summary.size >= l.count
                      }
                      onClick={() => changePage(1)}
                    >
                      →
                    </button>
                  </div>
                )}
              </div>
              {!l.rows.length && <p className="board-empty">No cards</p>}
              {l.rows.map((row) => {
                const name = label(row);
                const item = { id: row.id, revision: row.revision };
                return (
                  <article
                    className="board-card"
                    key={row.id}
                    draggable={alternatives && !disabled}
                    onDragStart={(e) => {
                      drag.current = item;
                      e.dataTransfer.setData(
                        "application/x-arcavin-card",
                        "move",
                      );
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      drag.current = null;
                      highlight(undefined);
                    }}
                  >
                    <button
                      className="board-open"
                      aria-pressed={
                        activeRecord === undefined
                          ? undefined
                          : activeRecord === row.id
                      }
                      type="button"
                      disabled={disabled}
                      aria-label={"Open " + name}
                      onClick={(e) => open(row, undefined, e.currentTarget)}
                    >
                      <strong>{name}</strong>
                      {details
                        .filter(
                          (f) =>
                            !config?.hide_empty ||
                            !!row.formula_errors?.[f.id] ||
                            (row.values[f.id] != null &&
                              row.values[f.id] !== ""),
                        )
                        .map((f) => (
                          <span key={f.id}>
                            <small>{f.name}</small>
                            <span>{text(row, f)}</span>
                          </span>
                        ))}
                    </button>
                    {alternatives && (
                      <button
                        className="quiet board-move"
                        type="button"
                        disabled={disabled}
                        aria-label={"Move " + name}
                        onClick={() => propose(item, -1)}
                      >
                        Move →
                      </button>
                    )}
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
      {!lanes.length && <p>No lanes match the current filters.</p>}
      {pending && (
        <Overlay
          title="Move card"
          close={() => {
            if (!disabled) choose(undefined);
          }}
        >
          {!selected || selected.revision !== pending.revision ? (
            <p role="alert">
              This record changed or left the view. Close and review the board.
            </p>
          ) : (
            <>
              <p className="board-title">{label(selected)}</p>
              <p>
                Current lane ·{" "}
                {
                  lanes.find(
                    (l) => l.value === (selected.values[lane.id] ?? null),
                  )?.name
                }
              </p>
              <label className="board-select">
                Move to
                <select
                  disabled={disabled}
                  value={pending.to}
                  onChange={(e) =>
                    choose({ ...pending, to: Number(e.target.value) })
                  }
                >
                  <option value={-1} disabled>
                    Choose a lane
                  </option>
                  {destinations
                    .filter(
                      (l) => l.value !== (selected.values[lane.id] ?? null),
                    )
                    .map((l) => (
                      <option key={l.index} value={l.index}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </label>
              <p>
                Only {lane.name} will change. The saved sort order may place
                this card on a different page.
              </p>
              <Button
                disabled={disabled || !destination?.allowed}
                onClick={async () => {
                  if (
                    destination?.allowed &&
                    move &&
                    (await move(selected, destination.value))
                  )
                    choose(undefined);
                }}
              >
                Confirm move
              </Button>
            </>
          )}
          <Button
            kind="quiet"
            disabled={disabled}
            onClick={() => choose(undefined)}
          >
            Cancel
          </Button>
        </Overlay>
      )}
    </section>
  );
}
