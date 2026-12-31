import { unit, stamp, key, display, full, today } from "./civilDate";
import {
  CalendarSchedule,
  dateIssue,
  type ScheduleIntent,
} from "./CalendarSchedule";
import { writable } from "./tables/csv";
import { useRef, useState } from "react";
import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { formatted } from "./tables/FieldValues";
import "./calendar.css";

export type CalendarState = {
  field: string;
  date: string;
  week: boolean;
  unscheduled: boolean;
  agenda: number;
};
// Use UTC for civil-day arithmetic only. Local midnight can skip or repeat.
function month(time: number, step: number) {
  const d = new Date(time);
  d.setUTCMonth(d.getUTCMonth() + step, 1);
  return d.getTime();
}
export function windowFor(state: CalendarState) {
  const time = stamp(state.date);
  const base = state.week ? time : month(time, 0);
  const start = base - ((new Date(base).getUTCDay() + 6) % 7) * unit;
  const days = state.week
    ? 7
    : Math.ceil((month(time, 1) - start) / (7 * unit)) * 7;
  return {
    calendar: state.field,
    start: key(start),
    days,
    day: state.unscheduled ? days : (time - start) / unit,
    agenda: state.agenda,
  };
}
export function agendaRows(page: ViewPage) {
  const summary = page.calendar;
  if (!summary) return page.page.records;
  const date =
    summary.day === summary.counts.length - 1
      ? null
      : key(stamp(summary.start) + summary.day * unit);
  return page.page.records.filter(
    (row) => (row.values[summary.field] ?? null) === date,
  );
}
export function CalendarView({
  page,
  state,
  fields,
  heading: embeddedTitle,
  activeRecord,
  disabled,
  change,
  schedule,
  create,
  open,
}: {
  page: ViewPage;
  state: CalendarState;
  fields: FieldView[];
  heading?: FieldView;
  activeRecord?: string;
  disabled: boolean;
  change: (next: CalendarState) => void;
  schedule?: (row: RecordView, date: string | null) => Promise<boolean>;
  create?: (date: string, trigger: HTMLElement) => void;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
}) {
  const [pending, propose] = useState<ScheduleIntent>();
  const drag = useRef<ScheduleIntent | null>(null);
  const [dragHint, hint] = useState<string>();
  const [over, highlight] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const [cursor, focusDay] = useState<string>();
  const summary = page.calendar;
  if (!summary)
    return <p role="alert">Calendar data unavailable. Refresh the view.</p>;
  const { counts, size, day, agenda, field } = summary;
  const start = stamp(summary.start),
    days = counts.length - 1;
  const selected = start + day * unit;
  const focused = stamp(state.date);
  const count = counts[day] ?? 0;
  const dates = Array.from({ length: days }, (_, i) => start + i * unit);
  const now = today();
  const tabDate =
    cursor && dates.some((t) => key(t) === cursor) ? cursor : state.date;
  const buckets = new Map<string, RecordView[]>();
  for (const row of page.page.records) {
    const date = String(row.values[field] ?? "");
    if (!buckets.has(date)) buckets.set(date, []);
    buckets.get(date)!.push(row);
  }
  const title =
    embeddedTitle ??
    fields.find((f) => f.kind === "text") ??
    fields.find((f) => f.id !== field);
  function label(row: RecordView) {
    return (
      (title &&
        row.values[title.id] != null &&
        formatted(title, row.values[title.id]).trim()) ||
      "Record " + row.id.slice(0, 8)
    );
  }
  const update = (patch: Partial<CalendarState>) => {
    if (patch.date) focusDay(patch.date);
    const next = { ...state, unscheduled: false, agenda: 0, ...patch };
    if (
      !disabled &&
      /^[0-9]{4}-\d\d-\d\d$/.test(next.date) &&
      !next.date.startsWith("0000")
    )
      change(next);
  };
  const step = (n: number) => {
    const next = month(focused, n);
    update({
      date: key(
        state.week
          ? focused + n * 7 * unit
          : Math.min(next + focused - month(focused, 0), month(next, 1) - unit),
      ),
    });
  };
  const heading = state.week
    ? display(start, { month: "short", day: "numeric", year: "numeric" }) +
      " – " +
      display(start + 6 * unit, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : display(focused, { month: "long", year: "numeric" });
  const rows = agendaRows(page);
  const axis = fields.find((f) => f.id === field && f.kind === "date");
  if (!axis) return <p role="alert">The calendar date field is unavailable.</p>;
  const editable = !!schedule && !embeddedTitle && writable(axis);
  const selectedDate = key(selected);
  const createIssue =
    day === days ? undefined : dateIssue(page, axis, selectedDate);
  function intent(row: RecordView, destination: string | null): ScheduleIntent {
    return {
      id: row.id,
      revision: row.revision,
      viewVersion: page.version,
      tableVersion: page.table_version,
      field,
      destination,
    };
  }
  function draggable(row: RecordView) {
    return {
      draggable: editable && !disabled,
      onDragStart: (e: React.DragEvent) => {
        if (!editable || disabled) {
          e.preventDefault();
          return;
        }
        drag.current = intent(
          row,
          (row.values[field] ?? null) as string | null,
        );
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-arcavin-calendar", "schedule");
      },
      onDragEnd: () => {
        drag.current = null;
        hint(undefined);
        highlight(undefined);
      },
    };
  }
  function dropTarget(destination: string | null) {
    const target = destination ?? "unscheduled";
    const issue = dateIssue(page, axis!, destination);
    const allowed = () =>
      !disabled &&
      drag.current &&
      drag.current.destination !== destination &&
      !issue;
    return {
      "data-over": over === target,
      onDragOver: (e: React.DragEvent) => {
        if (drag.current) hint(issue);
        if (allowed()) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          highlight(target);
        }
      },
      onDragLeave: (e: React.DragEvent) => {
        if (
          !(e.relatedTarget instanceof Node) ||
          !e.currentTarget.contains(e.relatedTarget)
        ) {
          highlight(undefined);
          hint(undefined);
        }
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        if (allowed() && drag.current)
          propose({ ...drag.current, destination });
        drag.current = null;
        hint(undefined);
        highlight(undefined);
      },
    };
  }
  return (
    <section className="calendar-view" aria-label="Calendar view">
      <div className="cal-toolbar">
        <h2 aria-live="polite">{heading}</h2>
        <div className="cal-buttons">
          <button
            className="quiet"
            aria-label={state.week ? "Previous week" : "Previous month"}
            onClick={() => step(-1)}
            disabled={disabled}
          >
            ←
          </button>
          <button
            className="quiet"
            disabled={disabled}
            onClick={() => update({ date: today() })}
          >
            Today
          </button>
          <button
            className="quiet"
            aria-label={state.week ? "Next week" : "Next month"}
            onClick={() => step(1)}
            disabled={disabled}
          >
            →
          </button>
        </div>
        <input
          type="date"
          aria-label="Go to date"
          value={state.date}
          min="0001-01-01"
          max="9999-12-31"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.value) update({ date: e.target.value });
          }}
        />
        <div className="cal-buttons">
          {[false, true].map((week) => (
            <button
              className="quiet"
              key={String(week)}
              disabled={disabled}
              aria-pressed={week === state.week}
              onClick={() => update({ week })}
            >
              {week ? "Week" : "Month"}
            </button>
          ))}
        </div>
      </div>
      {editable && (
        <p className="cal-hint" role="status">
          {dragHint ??
            "Drag a record to a date or use the agenda to review a schedule change."}
        </p>
      )}
      <div className="cal-body">
        <div
          className="cal-grid"
          ref={grid}
          role="group"
          aria-label="Calendar days"
        >
          {dates.slice(0, 7).map((t) => (
            <span key={t} className="cal-weekday">
              {display(t, { weekday: "short" })}
            </span>
          ))}
          {dates.map((t, i) => {
            const date = key(t),
              n = counts[i] ?? 0,
              items = buckets.get(date) ?? [];
            return (
              <button
                type="button"
                key={date}
                className="cal-day"
                {...dropTarget(date)}
                aria-pressed={day === i}
                aria-current={date === now ? "date" : undefined}
                aria-label={
                  full(t) + ", " + n + (n === 1 ? " record" : " records")
                }
                aria-disabled={disabled}
                data-outside={!state.week && month(t, 0) !== month(focused, 0)}
                tabIndex={date === tabDate ? 0 : -1}
                onFocus={() => focusDay(date)}
                onKeyDown={(e) => {
                  const delta = (
                    {
                      ArrowRight: 1,
                      ArrowLeft: -1,
                      ArrowUp: -7,
                      ArrowDown: 7,
                    } as Record<string, number>
                  )[e.key];
                  if (!delta) return;
                  e.preventDefault();
                  const target =
                    grid.current?.querySelectorAll("button")[i + delta];
                  if (target) {
                    target.focus();
                  }
                }}
                onClick={() => update({ date })}
              >
                <span className="cal-number">
                  {new Date(t).getUTCDate()}
                  {n > 0 && <b>{n}</b>}
                </span>
                {items.slice(0, 2).map((r) => (
                  <span className="cal-chip" key={r.id} {...draggable(r)}>
                    {label(r)}
                  </span>
                ))}
              </button>
            );
          })}
        </div>
        <section className="cal-agenda" aria-label="Agenda">
          <button
            className="quiet"
            {...dropTarget(null)}
            aria-pressed={day === days}
            disabled={disabled}
            onClick={() => update({ unscheduled: day !== days })}
          >
            Unscheduled · {counts[days]}
          </button>
          <h3 aria-live="polite">
            {day === days ? "Unscheduled" : full(selected)}
          </h3>
          {editable &&
            create &&
            page.can_create &&
            day !== days &&
            (createIssue ? (
              <p>{createIssue}</p>
            ) : (
              <button
                className="quiet cal-create"
                disabled={disabled}
                onClick={(e) => create(selectedDate, e.currentTarget)}
              >
                + Add on this date
              </button>
            ))}
          {count > size && (
            <div className="cal-buttons">
              <button
                className="quiet"
                disabled={disabled || !agenda}
                aria-label="Previous agenda page"
                onClick={() =>
                  update({ unscheduled: day === days, agenda: agenda - 1 })
                }
              >
                ←
              </button>
              <span>
                {agenda * size + 1}–{agenda * size + rows.length} of {count}
              </span>
              <button
                className="quiet"
                disabled={disabled || (agenda + 1) * size >= count}
                aria-label="Next agenda page"
                onClick={() =>
                  update({ unscheduled: day === days, agenda: agenda + 1 })
                }
              >
                →
              </button>
            </div>
          )}
          {!rows.length && (
            <p>
              {day === days
                ? "No unscheduled records."
                : "No records on this date."}
            </p>
          )}
          <div
            className="cal-list"
            key={summary.start + "-" + day + "-" + agenda}
          >
            {rows.map((r) => (
              <div key={r.id} className="cal-entry">
                <button
                  {...draggable(r)}
                  className="quiet cal-open"
                  aria-pressed={
                    activeRecord === undefined
                      ? undefined
                      : activeRecord === r.id
                  }
                  disabled={disabled}
                  onClick={(e) => open(r, undefined, e.currentTarget)}
                >
                  {label(r)}
                </button>
                {editable && (
                  <button
                    className="quiet cal-schedule"
                    disabled={disabled}
                    aria-label={
                      (day === days ? "Schedule " : "Reschedule ") + label(r)
                    }
                    onClick={() =>
                      propose(
                        intent(r, day === days ? state.date : selectedDate),
                      )
                    }
                  >
                    {day === days ? "Schedule" : "Reschedule"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      {pending && schedule && (
        <CalendarSchedule
          intent={pending}
          page={page}
          field={axis}
          disabled={disabled}
          label={label}
          close={() => propose(undefined)}
          schedule={schedule}
        />
      )}
    </section>
  );
}
