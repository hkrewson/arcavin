import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { CalendarView, windowFor, type CalendarState } from "../CalendarView";
import {
  TimelineView,
  initialTimeline,
  timelineQuery,
  type TimelineState,
} from "../TimelineView";
import { ViewBoard } from "../ViewBoard";
import { GalleryView } from "../GalleryView";
import { today } from "../civilDate";
import type { Layout } from "./layout";

export type Visual = NonNullable<Layout["visual"]>;
export type Display =
  | { kind: "board"; field: string; pages?: number[] }
  | { kind: "calendar"; state: CalendarState }
  | { kind: "timeline"; state: TimelineState };

export function initialDisplay(
  visual: Visual | undefined,
  fields: FieldView[],
): Display | undefined {
  switch (visual?.kind) {
    case "board":
      return { kind: "board", field: visual.lane };
    case "calendar":
      return {
        kind: "calendar",
        state: {
          field: visual.date,
          date: today(),
          week: false,
          unscheduled: false,
          agenda: 0,
        },
      };
    case "timeline":
      return {
        kind: "timeline",
        state: {
          ...initialTimeline(fields),
          from: visual.start,
          finish: visual.finish ?? "",
        },
      };
    default:
      return undefined;
  }
}
export function period(display?: Display) {
  if (display?.kind === "calendar") return windowFor(display.state);
  if (display?.kind === "timeline") return timelineQuery(display.state);
  return undefined;
}

export function VisualPicker({
  fields,
  visual,
  change,
}: {
  fields: FieldView[];
  visual?: Visual;
  change: (next: Visual) => void;
}) {
  const lanes = fields.filter(
    (f) => f.kind === "single_select" || f.kind === "checkbox",
  );
  const dates = fields.filter((f) => f.kind === "date");
  const covers = fields.filter((f) => f.kind === "attachment");
  const option = (f: FieldView) => (
    <option value={f.id} key={f.id}>
      {f.name}
    </option>
  );
  function choice(label: string, item: Visual) {
    return (
      <button
        type="button"
        className="quiet"
        aria-pressed={visual?.kind === item.kind}
        onClick={() => {
          if (visual?.kind !== item.kind) change(item);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <>
      {choice("Gallery", { kind: "gallery", cover: covers[0]?.id ?? null })}
      {!!lanes.length && choice("Board", { kind: "board", lane: lanes[0]!.id })}
      {!!dates.length &&
        choice("Calendar", { kind: "calendar", date: dates[0]!.id })}
      {!!dates.length &&
        choice("Timeline", {
          kind: "timeline",
          start: dates[0]!.id,
          finish: dates[1]?.id ?? null,
        })}
      {visual?.kind === "gallery" && !!covers.length && (
        <label>
          Cover image
          <select
            value={visual.cover ?? ""}
            onChange={(e) =>
              change({ ...visual, cover: e.target.value || null })
            }
          >
            <option value="">None</option>
            {covers.map(option)}
          </select>
        </label>
      )}
      {visual?.kind === "board" && (
        <label>
          Board lane
          <select
            value={visual.lane}
            onChange={(e) => change({ ...visual, lane: e.target.value })}
          >
            {lanes.map(option)}
          </select>
        </label>
      )}
      {visual?.kind === "calendar" && (
        <label>
          Calendar date
          <select
            value={visual.date}
            onChange={(e) => change({ ...visual, date: e.target.value })}
          >
            {dates.map(option)}
          </select>
        </label>
      )}
      {visual?.kind === "timeline" && (
        <>
          <label>
            Start date
            <select
              value={visual.start}
              onChange={(e) =>
                change({
                  ...visual,
                  start: e.target.value,
                  finish:
                    visual.finish === e.target.value
                      ? null
                      : (visual.finish ?? null),
                })
              }
            >
              {dates.map(option)}
            </select>
          </label>
          <label>
            End date
            <select
              value={visual.finish ?? ""}
              onChange={(e) =>
                change({ ...visual, finish: e.target.value || null })
              }
            >
              <option value="">Milestones only</option>
              {dates.filter((f) => f.id !== visual.start).map(option)}
            </select>
          </label>
        </>
      )}
    </>
  );
}

export function VisualRecords({
  activeRecord,
  layout,
  fields,
  page,
  display,
  change,
  open,
  disabled,
}: {
  activeRecord: string;
  layout: Layout;
  fields: FieldView[];
  page: ViewPage;
  display?: Display;
  change: (next: Display) => void;
  disabled: boolean;
  open: (row: RecordView, field?: string, trigger?: HTMLElement) => void;
}) {
  const visual = layout.visual;
  const heading = fields.find((f) => f.id === layout.title)!;
  const details = layout.details.flatMap((id) =>
    fields.filter((f) => f.id === id),
  );
  const shared = { activeRecord, fields, page, disabled, open };
  if (visual?.kind === "gallery")
    return (
      <GalleryView
        group={undefined}
        activeRecord={activeRecord}
        embedded
        rows={page.page.records}
        fields={fields}
        disabled={disabled}
        open={open}
        options={{
          title: layout.title,
          details: layout.details,
          cover: visual.cover ?? "",
        }}
      />
    );
  if (display?.kind === "board") {
    const lane = fields.find((f) => f.id === display.field)!;
    return (
      <ViewBoard
        {...shared}
        embedded={{ title: heading, details }}
        lane={lane}
        paginate={(pages) => change({ ...display, pages })}
      />
    );
  }
  if (display?.kind === "calendar")
    return (
      <CalendarView
        {...shared}
        heading={heading}
        state={display.state}
        change={(state) => change({ ...display, state })}
      />
    );
  if (display?.kind === "timeline")
    return (
      <TimelineView
        {...shared}
        heading={heading}
        state={display.state}
        change={(state) => change({ ...display, state })}
      />
    );
  return null;
}
