import { useState } from "react";
import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { Button, Overlay } from "@arcavin/themes/react";
import { filterIssue } from "./tables/contextDefaults";
import { writable, ruleIssue } from "./tables/csv";

export type ScheduleIntent = {
  id: string;
  revision: number;
  tableVersion: number;
  viewVersion: number;
  field: string;
  destination: string | null;
};
export function dateIssue(
  page: ViewPage,
  field: FieldView,
  date: string | null,
) {
  if (!writable(field)) return "This date is read only.";
  if (
    date !== null &&
    (!/^\d{4}-\d\d-\d\d$/.test(date) || date.startsWith("0000"))
  )
    return "Choose a valid date.";
  return ruleIssue(field, date) ?? filterIssue(field, date, page.layout);
}

export function CalendarSchedule({
  intent,
  page,
  field,
  disabled,
  close,
  label,
  schedule,
}: {
  intent: ScheduleIntent;
  page: ViewPage;
  field: FieldView;
  disabled: boolean;
  close: () => void;
  label: (row: RecordView) => string;
  schedule: (row: RecordView, date: string | null) => Promise<boolean>;
}) {
  const [date, setDate] = useState(intent.destination ?? "");
  const [clear, setClear] = useState(intent.destination === null);
  const next = clear ? null : date;
  const row = page.page.records.find((r) => r.id === intent.id);
  const current = row?.values[field.id] ?? null;
  const stale =
    !row ||
    row.revision !== intent.revision ||
    field.id !== intent.field ||
    !writable(field) ||
    intent.viewVersion !== page.version ||
    intent.tableVersion !== page.table_version;
  const issue = dateIssue(page, field, next);
  const canClear = current !== null && !dateIssue(page, field, null);
  return (
    <Overlay
      title={current === null ? "Schedule record" : "Reschedule record"}
      close={() => {
        if (!disabled) close();
      }}
    >
      {stale ? (
        <p role="alert">
          The record, field or view changed. Close and review the calendar.
        </p>
      ) : (
        <div className="cal-confirm">
          <strong>{label(row)}</strong>
          <p>Only {field.name} will change.</p>
          <div className="cal-diff">
            <span>
              Current<strong>{String(current ?? "Unscheduled")}</strong>
            </span>
            <span aria-hidden="true">→</span>
            <span>
              Proposed
              <strong>{clear ? "Unscheduled" : date || "Choose a date"}</strong>
            </span>
          </div>
          <label>
            New date
            <input
              type="date"
              value={date}
              min={field.validation?.minimum ?? "0001-01-01"}
              max={field.validation?.maximum ?? "9999-12-31"}
              disabled={disabled || clear}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {canClear && (
            <label>
              <input
                type="checkbox"
                checked={clear}
                disabled={disabled}
                onChange={(e) => setClear(e.target.checked)}
              />
              Move to Unscheduled
            </label>
          )}
          {issue && <p role="alert">{issue}</p>}
        </div>
      )}
      <div className="cal-buttons">
        {!stale && (
          <Button
            kind="primary"
            disabled={disabled || !!issue || current === next}
            onClick={async () => {
              if (await schedule(row, next)) close();
            }}
          >
            Confirm change
          </Button>
        )}
        <Button kind="quiet" disabled={disabled} onClick={close}>
          Cancel
        </Button>
      </div>
    </Overlay>
  );
}
