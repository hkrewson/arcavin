import { DrillButton } from "./ReportDrill";
export type ChartOptions = { choice: string; order: string };
import type { FieldView, ViewPage } from "@arcavin/api-client";

type Bar = { field: string; mark: string; label: string; count: number };
const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});

export function SummaryChart({
  config: { choice, order },
  change,
  summary,
  fields,
  board,
  disabled,
}: {
  config: ChartOptions;
  change: (next: ChartOptions) => void;
  summary: NonNullable<ViewPage["summaries"]>;
  fields: FieldView[];
  board: ViewPage["board"];
  disabled: boolean;
}) {
  const total = summary.records;
  const stats = new Map(summary.fields.map((s) => [s.field, s]));
  const options = [
    { id: "filled", name: "Filled by field" },
    { id: "empty", name: "Empty by field" },
    ...fields
      .filter(
        (f) =>
          stats.get(f.id)?.checked != null ||
          (f.kind === "single_select" && board?.field === f.id),
      )
      .map((f) => ({ id: f.id, name: "Records by " + f.name })),
  ];
  const active = options.find((o) => o.id === choice) ?? options[0]!;
  const field = fields.find((f) => f.id === active.id);
  let bars: Bar[];
  if (field) {
    const metric = stats.get(field.id)!;
    if (metric.checked != null) {
      bars = [
        {
          field: field.id,
          mark: "checked",
          label: "Checked",
          count: metric.checked,
        },
        {
          field: field.id,
          mark: "unchecked",
          label: "Unchecked",
          count: metric.filled - metric.checked,
        },
        {
          field: field.id,
          mark: "empty",
          label: "Blank",
          count: total - metric.filled,
        },
      ];
    } else {
      const counts = board?.counts;
      if (
        !counts ||
        counts.length !== field.options.length + 1 ||
        counts.reduce((a, b) => a + b, 0) !== total
      ) {
        return (
          <p role="status">
            Category counts are unavailable. Refresh the view.
          </p>
        );
      }
      bars = counts.map((count, i) => ({
        field: field.id,
        mark:
          i === field.options.length
            ? "empty"
            : "option-" + field.version + "-" + i,
        label:
          field.options[i] ??
          (field.options.includes("Blank") ? "Blank (no value)" : "Blank"),
        count,
      }));
    }
  } else {
    bars = fields.map((f) => {
      const filled = stats.get(f.id)!.filled;
      return {
        field: f.id,
        mark: active.id,
        label: f.name,
        count: active.id === "filled" ? filled : total - filled,
      };
    });
  }
  if (order !== "original")
    bars.sort((a, b) =>
      order === "high" ? b.count - a.count : a.count - b.count,
    );
  return (
    <div className="summary-chart">
      <div className="chart-controls">
        <label>
          Chart measure
          <select
            value={active.id}
            disabled={disabled}
            onChange={(e) => change({ choice: e.target.value, order })}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bar order
          <select
            value={order}
            disabled={disabled}
            onChange={(e) => change({ choice, order: e.target.value })}
          >
            <option value="original">View order</option>
            <option value="high">Largest first</option>
            <option value="low">Smallest first</option>
          </select>
        </label>
      </div>
      {!total ? (
        <p role="status">No matching records to chart.</p>
      ) : (
        <div
          role="region"
          aria-label={active.name}
          className="summary-list"
          tabIndex={0}
        >
          <ul>
            {bars.map(({ label, count, field, mark }, i) => (
              <li key={i}>
                <span>
                  <DrillButton
                    stretch
                    mark={count ? mark : null}
                    field={field}
                    label={active.name + " · " + label}
                  >
                    {label}
                  </DrillButton>
                </span>
                <span className="chart-track" aria-hidden="true">
                  <span style={{ width: (count / total) * 100 + "%" }} />
                </span>
                <strong>{count.toLocaleString()}</strong>
                <span>{percent.format(count / total)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
