import { DependencyTrace, useDependencyTrace } from "./TimelineDependencies";
import { Fragment, type CSSProperties } from "react";
import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { display, full, key, stamp, today, unit } from "./civilDate";
import { formatted } from "./tables/FieldValues";
import "./timeline.css";

export type TimelineState = {
  from: string;
  finish: string;
  group: string;
  dependency: string;
  anchor: string;
  days: number;
  issues: boolean;
  page: number;
};
const groupable = (f: FieldView) =>
  ["text", "checkbox", "single_select"].includes(f.kind);
export function initialTimeline(
  dates: FieldView[],
  group?: FieldView,
): TimelineState {
  return {
    from: dates[0]!.id,
    dependency: "",
    finish: dates[1]?.id ?? "",
    group: group && groupable(group) ? group.id : "",
    anchor: today(),
    days: 28,
    issues: false,
    page: 0,
  };
}
export function timelineQuery(state: TimelineState) {
  const time = stamp(state.anchor);
  return {
    timeline: state.from,
    ...(state.dependency ? { dependency: state.dependency } : {}),
    ...(state.finish ? { finish: state.finish } : {}),
    ...(state.group ? { timeline_group: state.group } : {}),
    start: key(time - ((new Date(time).getUTCDay() + 6) % 7) * unit),
    days: state.days,
    issues: state.issues,
    timeline_page: state.page,
  };
}
const short = (t: number) => display(t, { month: "short", day: "numeric" });
const dated = (t: number) =>
  display(t, { month: "short", day: "numeric", year: "numeric" });
const pct = (value: number) => 100 * value + "%";
export function TimelineView({
  state,
  page,
  fields,
  heading,
  activeRecord,
  disabled,
  change,
  open,
}: {
  state: TimelineState;
  page: ViewPage;
  fields: FieldView[];
  heading?: FieldView;
  activeRecord?: string;
  disabled: boolean;
  change: (next: TimelineState) => void;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
}) {
  const summary = page.timeline;
  const graph = summary?.dependencies ?? undefined;
  const trace = useDependencyTrace(graph);
  if (!summary)
    return <p role="alert">Timeline data unavailable. Refresh the view.</p>;
  const dates = fields.filter((f) => f.kind === "date");
  const group = fields.find((f) => f.id === state.group);
  const title =
    heading ??
    fields.find((f) => f.kind === "text" && f !== group) ??
    fields.find((f) => f.kind === "text") ??
    fields.find((f) => f.id !== state.from && f.id !== state.finish);
  const start = stamp(timelineQuery(state).start),
    days = state.days,
    end = start + (days - 1) * unit;
  const current = (stamp(today()) - start) / unit;
  const issues = summary.missing + summary.reversed;
  const total = state.issues ? issues : summary.matches;
  const step = days === 7 ? 1 : 7;
  const ticks = Array.from(
    { length: days / step },
    (_, i) => start + i * step * unit,
  );
  const update = (patch: Partial<TimelineState>) => {
    const next = { ...state, page: 0, ...patch };
    if (
      !disabled &&
      /^\d{4}-\d\d-\d\d$/.test(next.anchor) &&
      !next.anchor.startsWith("0000")
    )
      change(next);
  };
  const move = (n: number) =>
    update({ anchor: key(stamp(state.anchor) + days * n * unit) });
  const options = (list: FieldView[]) =>
    list.map((f) => (
      <option key={f.id} value={f.id}>
        {f.name}
      </option>
    ));
  const rows = page.page.records;
  return (
    <section className="timeline" aria-label="Timeline view">
      {!heading && (
        <div className="tl-controls">
          <label>
            Start field
            <select
              disabled={disabled}
              value={state.from}
              onChange={(e) =>
                update({
                  from: e.target.value,
                  finish:
                    state.finish === e.target.value ? state.from : state.finish,
                })
              }
            >
              {options(dates)}
            </select>
          </label>
          <label>
            End field
            <select
              disabled={disabled}
              value={state.finish}
              onChange={(e) => update({ finish: e.target.value })}
            >
              <option value="">Milestones only</option>
              {options(dates.filter((f) => f.id !== state.from))}
            </select>
          </label>
          <label>
            Group by
            <select
              disabled={disabled}
              value={state.group}
              onChange={(e) => update({ group: e.target.value })}
            >
              <option value="">None</option>
              {options(fields.filter(groupable))}
            </select>
          </label>
          {graph && (
            <label>
              Dependency
              <select
                value={state.dependency}
                disabled={disabled}
                onChange={(e) => {
                  trace.flip(false);
                  trace.focus("");
                  update({ dependency: e.target.value, page: summary.page });
                }}
              >
                <option value="">Off</option>
                {graph.choices.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {graph && (
        <DependencyTrace graph={graph} trace={trace} disabled={disabled} />
      )}
      <div className="tl-toolbar">
        <div className="tl-choice">
          <button
            className="quiet"
            aria-pressed={!state.issues}
            disabled={disabled}
            onClick={() => update({ issues: false })}
          >
            In range · {summary.matches}
          </button>
          <button
            className="quiet"
            aria-pressed={state.issues}
            disabled={disabled}
            onClick={() => update({ issues: true })}
          >
            Check dates · {issues}
          </button>
        </div>
        {!state.issues && (
          <>
            <div className="tl-choice">
              <button
                className="quiet"
                aria-label="Previous period"
                disabled={disabled}
                onClick={() => move(-1)}
              >
                ←
              </button>
              <button
                className="quiet"
                disabled={disabled}
                onClick={() => update({ anchor: today() })}
              >
                Today
              </button>
              <button
                className="quiet"
                aria-label="Next period"
                disabled={disabled}
                onClick={() => move(1)}
              >
                →
              </button>
            </div>
            <input
              aria-label="Go to date"
              type="date"
              disabled={disabled}
              value={state.anchor}
              min="0001-01-01"
              max="9999-12-31"
              onChange={(e) => update({ anchor: e.target.value })}
            />
            <label>
              Zoom
              <select
                disabled={disabled}
                value={days}
                onChange={(e) => update({ days: Number(e.target.value) })}
              >
                {[7, 28, 84].map((d) => (
                  <option value={d} key={d}>
                    {d === 7 ? "1 week" : d / 7 + " weeks"}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      <div className="tl-summary" aria-live="polite">
        <h2>
          {state.issues
            ? "Check dates across this view"
            : dated(start) + " – " + dated(end)}
        </h2>
        <span>
          {state.issues
            ? summary.missing + " missing · " + summary.reversed + " reversed"
            : "◆ Milestone · End dates included"}
        </span>
      </div>
      {rows.length === 0 ? (
        <p>
          {state.issues
            ? "All dates are complete and in order."
            : "No records overlap this period."}
        </p>
      ) : (
        <div
          key={[
            state.anchor,
            state.days,
            state.group,
            state.from,
            state.finish,
            state.issues,
            summary.page,
          ].join("/")}
          className="tl-scroll"
          role="region"
          aria-label="Timeline records"
          tabIndex={0}
        >
          <div
            className="tl-chart"
            data-issues={state.issues}
            style={{ "--ticks": ticks.length } as CSSProperties}
          >
            {!state.issues && (
              <div className="tl-axis">
                <strong className="tl-name">{title?.name ?? "Record"}</strong>
                <div className="tl-ticks">
                  {ticks.map((t) => (
                    <span key={t}>
                      {step === 1
                        ? display(t, { weekday: "short", day: "numeric" })
                        : short(t)}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {rows.map((row, i) => {
              const name =
                (title &&
                  row.values[title.id] != null &&
                  formatted(title, row.values[title.id]).trim()) ||
                "Record " + row.id.slice(0, 8);
              const flags = trace.flags.get(row.id);
              const flag = flags?.size ? Array.from(flags).join(" · ") : "";
              const a = row.values[state.from] as string | null;
              const b = state.finish
                ? (row.values[state.finish] as string | null)
                : a;
              const left = a ? stamp(a) : NaN,
                right = b ? stamp(b) : NaN;
              const duration = (right - left) / unit + 1;
              const milestone = duration === 1;
              const first = Math.max(0, (left - start) / unit),
                last = Math.min(days, (right - start) / unit + 1);
              const reason =
                !a && !b
                  ? "No date"
                  : !a
                    ? "Missing start"
                    : !b
                      ? "Missing end"
                      : "End before start";
              const dateLabel =
                a?.slice(0, 4) === b?.slice(0, 4) ? short : dated;
              const range = state.issues
                ? [a ?? "—", ...(state.finish ? [b ?? "—"] : [])].join(" → ")
                : milestone
                  ? dated(left)
                  : dateLabel(left) +
                    " – " +
                    dateLabel(right) +
                    " · " +
                    duration +
                    " days";
              const groupValue = group ? row.values[group.id] : null;
              const showGroup =
                group &&
                (i === 0 || groupValue !== rows[i - 1]?.values[group.id]);
              const description = state.issues
                ? reason + " · " + range
                : milestone
                  ? "Milestone · " + full(left)
                  : full(left) +
                    " – " +
                    full(right) +
                    " · " +
                    duration +
                    " days";
              return (
                <Fragment key={row.id}>
                  {showGroup && (
                    <h3 className="tl-group">
                      <span>
                        {groupValue == null
                          ? "Unassigned"
                          : formatted(group, groupValue) || "Blank"}
                      </span>
                    </h3>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    className="tl-row"
                    aria-pressed={
                      activeRecord === undefined
                        ? undefined
                        : activeRecord === row.id
                    }
                    data-traced={trace.selected?.id === row.id}
                    aria-label={
                      name + " · " + description + (flag ? " · " + flag : "")
                    }
                    title={name + " · " + description}
                    onClick={(e) => open(row, undefined, e.currentTarget)}
                  >
                    <span className="tl-name">
                      <strong>{name}</strong>
                      <small>{range}</small>
                      {flag && <small className="dep-flag">{flag}</small>}
                    </span>
                    {state.issues ? (
                      <span className="tl-problem">{reason}</span>
                    ) : (
                      <span className="tl-track">
                        {current >= 0 && current < days && (
                          <span
                            className="tl-now"
                            style={{ left: pct((current + 0.5) / days) }}
                          />
                        )}
                        {milestone ? (
                          <span
                            className="tl-point"
                            style={{ left: pct((first + 0.5) / days) }}
                          />
                        ) : (
                          <span
                            className="tl-bar"
                            data-before={left < start}
                            data-after={right > end}
                            style={{
                              left: pct(first / days),
                              width: pct((last - first) / days),
                            }}
                          />
                        )}
                      </span>
                    )}
                  </button>
                </Fragment>
              );
            })}
          </div>
        </div>
      )}
      {total > summary.size && (
        <div className="tl-pager">
          <span>
            {summary.page * summary.size + 1}–
            {summary.page * summary.size + rows.length} of {total}
          </span>
          <button
            className="quiet"
            disabled={disabled || summary.page === 0}
            onClick={() => update({ page: summary.page - 1 })}
          >
            Previous page
          </button>
          <button
            className="quiet"
            disabled={disabled || (summary.page + 1) * summary.size >= total}
            onClick={() => update({ page: summary.page + 1 })}
          >
            Next page
          </button>
        </div>
      )}
    </section>
  );
}
