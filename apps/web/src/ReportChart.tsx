import { DrillButton } from "./ReportDrill";
import type { FieldView, ViewPage } from "@arcavin/api-client";
import type { ReactNode } from "react";
import "./report-chart.css";

type Report = NonNullable<ViewPage["grouped"]>;
type Group = Report["groups"][number];
const metrics = {
  records: "Record count",
  filled: "Filled count",
  sum: "Sum",
  average: "Average",
  minimum: "Minimum",
  maximum: "Maximum",
  range: "Range",
};
type Metric = keyof typeof metrics;
export type ReportStyle = {
  style: "bars" | "columns" | "donut";
  metric: Metric;
  order: "original" | "high" | "low" | "label";
  title: string;
  showValues: boolean;
};
export const defaultStyle: ReportStyle = {
  style: "bars",
  metric: "records",
  order: "high",
  title: "",
  showValues: true,
};

function metricValue(row: Group, metric: Metric) {
  if (!row.records) return null;
  if (metric === "records") return String(row.records);
  if (metric === "range") return row.range ?? null;
  return row.values?.[metric]?.toString() ?? null;
}

// Match the PostgreSQL decimal strings at a common scale. Only the bounded
// coordinates used for drawing may lose precision.
function scaled(s: string, digits: number) {
  const [integer, fraction = ""] = s.split(".");
  return BigInt(integer + fraction.padEnd(digits, "0"));
}
function position(value: bigint, span: bigint) {
  return span === 0n ? 0 : Number((value * 1000000n) / span) / 10000;
}

export function ReportChart({
  report,
  measure,
  category,
  config,
  change,
  onFilter,
  label,
}: {
  report: Report;
  measure: FieldView | undefined;
  category: string;
  config: ReportStyle;
  change?: (style: ReportStyle) => void;
  onFilter?: (row: Group) => void;
  label: (row: Group) => ReactNode;
}) {
  const { showValues, title } = config;
  const order = report.series ? "original" : config.order;
  const style =
    report.series && config.style === "donut" ? "columns" : config.style;
  const metric = measure ? config.metric : "records";
  const count = metric === "records" || metric === "filled";
  const unit = count
    ? ""
    : measure?.kind === "currency"
      ? " " + measure.options[0]
      : measure?.kind === "percent"
        ? "%"
        : "";
  const heading =
    (metric === "records"
      ? "Records"
      : metrics[metric] + " of " + measure?.name) +
    " by " +
    category;
  const data = report.groups.map((row, sector) => ({
    sector,
    row,
    text: metricValue(row, metric),
  }));
  const digits = Math.max(
    0,
    ...data.map((d) => d.text?.split(".")[1]?.length ?? 0),
  );
  const points = data.map(({ row, text, sector }) => ({
    sector,
    row,
    text,
    n: text == null ? null : scaled(text, digits),
  }));
  if (order !== "original")
    points.sort((a, b) => {
      if (order === "label")
        return (a.row.key ?? "").localeCompare(b.row.key ?? "", undefined, {
          numeric: true,
        });
      if (a.n === b.n) return 0;
      if (a.n == null) return 1;
      if (b.n == null) return -1;
      return (a.n < b.n ? -1 : 1) * (order === "low" ? 1 : -1);
    });
  let min = 0n,
    max = 0n,
    total = 0n;
  const plotted = points.flatMap((p) => (p.n === null ? [] : [p.n]));
  for (const n of plotted) {
    if (n < min) min = n;
    if (n > max) max = n;
    total += n;
  }
  const span = max - min;
  const zero = position(-min, span);
  function incompatible() {
    if (report.series && !plotted.length) return;
    if (!plotted.length)
      return "No numeric values for these groups. Choose another measure or record count.";
    if (style !== "donut") return;
    if (report.truncated)
      return "A donut needs every group. Narrow the view filters or use bars.";
    if (
      !count &&
      (metric !== "sum" ||
        measure?.kind === "percent" ||
        measure?.kind === "rating")
    )
      return "A donut needs a count or an additive sum. Use bars to compare this measure.";
    if (min < 0n)
      return "A donut cannot show negative values. Choose bars or columns.";
    if (total === 0n)
      return "A donut needs a positive total. Choose bars or columns.";
    if (points.length > 10)
      return "A donut supports up to 10 groups. Narrow the view filters or choose bars.";
  }
  const issue = incompatible();
  let offset = 0n;
  const slices = points.map((p) => {
    const start = style === "donut" && !issue ? position(offset, total) : 0;
    offset += p.n ?? 0n;
    return {
      ...p,
      start,
      end: style === "donut" && !issue ? position(offset, total) : 0,
    };
  });
  const color = (i: number) => "var(--sector-" + i + ")";
  const update = (patch: Partial<ReportStyle>) =>
    change?.({ ...config, ...patch });
  return (
    <section
      className="report-chart"
      aria-label={change ? "Chart builder" : title.trim() || heading}
    >
      {change && (
        <div className="chart-controls">
          <label>
            Calculation
            <select
              value={metric}
              onChange={(e) => update({ metric: e.target.value as Metric })}
            >
              {Object.entries(metrics).map(([k, v]) => (
                <option
                  key={k}
                  value={k}
                  disabled={!measure && k !== "records"}
                >
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Chart style
            <select
              value={style}
              onChange={(e) =>
                update({ style: e.target.value as ReportStyle["style"] })
              }
            >
              <option value="bars">Horizontal bars</option>
              <option value="columns">Columns</option>
              {!report.series && <option value="donut">Donut</option>}
            </select>
          </label>
          <label>
            Chart order
            <select
              disabled={!!report.series}
              value={order}
              onChange={(e) =>
                update({ order: e.target.value as ReportStyle["order"] })
              }
            >
              <option value="original">
                {report.series ? "Chronological" : "Report order"}
              </option>
              <option value="high">Largest first</option>
              <option value="low">Smallest first</option>
              <option value="label">Category name</option>
            </select>
          </label>
          <label>
            Chart title
            <input
              type="text"
              maxLength={120}
              placeholder={heading}
              value={title}
              onChange={(e) => update({ title: e.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={showValues}
              onChange={(e) => update({ showValues: e.target.checked })}
            />
            Show values
          </label>
          <button
            type="button"
            className="quiet"
            onClick={() =>
              change({ ...defaultStyle, metric: measure ? "sum" : "records" })
            }
          >
            Reset chart
          </button>
        </div>
      )}
      {change && !measure && (
        <p>Choose a numeric measure to compare sums, averages or ranges.</p>
      )}
      <figure aria-label={change ? "Chart preview" : title.trim() || heading}>
        <figcaption>{title.trim() || heading}</figcaption>
        <p>
          {title.trim() ? heading + " · " : ""}
          {points.length} {points.length === 1 ? "group" : "groups"}
          {points.length !== plotted.length
            ? " · Dashes indicate missing values."
            : ""}
        </p>
        {issue ? (
          <p role="status">{issue}</p>
        ) : (
          <div
            className={"report-plot plot-" + style}
            role="region"
            aria-label="Chart values"
            tabIndex={0}
          >
            {style === "donut" && (
              <div
                className="plot-ring"
                aria-hidden="true"
                style={{
                  background:
                    "conic-gradient(" +
                    slices
                      .map(
                        (p) =>
                          color(p.sector) + " " + p.start + "% " + p.end + "%",
                      )
                      .join(",") +
                    ")",
                }}
              />
            )}
            <div className="plot-items" role="list">
              {slices.map(({ row, n, text, sector }) => {
                const at = position((n ?? 0n) - min, span);
                const length = Math.abs(at - zero) + "%";
                const from = Math.min(at, zero) + "%";
                const exact = !row.records
                  ? "No records"
                  : text === null
                    ? "—"
                    : text + unit;
                return (
                  <div
                    className="plot-item"
                    role="listitem"
                    key={row.parent_record ?? JSON.stringify(row.key)}
                    title={exact}
                  >
                    <span className="plot-label">
                      {onFilter ? (
                        <button
                          type="button"
                          className="drill-link stretch"
                          title="Filter dashboard"
                          onClick={() => onFilter(row)}
                        >
                          {label(row)}
                        </button>
                      ) : (
                        <DrillButton
                          stretch
                          mark={
                            metric === "records" || row.values?.filled
                              ? row.drill
                              : null
                          }
                          measured={metric !== "records"}
                        >
                          {label(row)}
                        </DrillButton>
                      )}
                    </span>
                    {style === "donut" ? (
                      <span
                        aria-hidden="true"
                        className="plot-dot"
                        style={{ background: color(sector) }}
                      />
                    ) : (
                      <div className="plot-track" aria-hidden="true">
                        <i
                          style={
                            style === "bars"
                              ? { left: zero + "%" }
                              : { bottom: zero + "%" }
                          }
                        />
                        <b
                          data-negative={n !== null && n < 0n}
                          style={
                            style === "bars"
                              ? { left: from, width: length }
                              : { bottom: from, height: length }
                          }
                        />
                      </div>
                    )}
                    <strong
                      className={
                        showValues || text === null ? "" : "plot-hidden"
                      }
                    >
                      {exact}
                      {style === "donut" && n !== null
                        ? " · " +
                          (
                            Number((n * 1000n + total / 2n) / total) / 10
                          ).toFixed(1) +
                          "%"
                        : ""}
                    </strong>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </figure>
    </section>
  );
}
