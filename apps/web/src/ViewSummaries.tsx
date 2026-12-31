import { defaultStyle, type ReportStyle } from "./ReportChart";
import { SummaryChart, type ChartOptions } from "./SummaryChart";
import { GroupReport, groupable } from "./GroupReport";
import type { FieldView, ViewPage, GroupRequest } from "@arcavin/api-client";
import "./summaries.css";

type Summary = NonNullable<ViewPage["summaries"]>;

function amount(field: FieldView, value?: string | null) {
  if (value == null) return "—";
  if (field.kind === "currency") return field.options[0] + " " + value;
  if (field.kind === "percent") return value + "%";
  return value;
}

export function ViewSummaries({
  reportStyle,
  setReportStyle,
  grouping,
  setGrouping,
  grouped,
  parents,
  chart,
  setChart,
  summary,
  board,
  filter,
  setFilter,
  fields,
  disabled,
}: {
  reportStyle: ReportStyle | undefined;
  setReportStyle: (style: ReportStyle | undefined) => void;
  grouping: GroupRequest | undefined;
  grouped: ViewPage["grouped"];
  parents: ViewPage["report_parents"];
  setGrouping: (group?: GroupRequest) => void;
  chart: ChartOptions | undefined;
  setChart: (next: ChartOptions | undefined) => void;
  summary: Summary;
  board: ViewPage["board"];
  filter: string;
  setFilter: (field: string) => void;
  fields: FieldView[];
  disabled: boolean;
}) {
  const stats = new Map(summary.fields.map((s) => [s.field, s]));
  const available = fields.filter((f) => stats.has(f.id));
  const dimensions = available.filter(groupable);
  const date = available.find((f) => f.kind === "date");
  const firstParent = parents?.[0];
  const initial = dimensions[0]
    ? { group_by: dimensions[0].id }
    : firstParent?.fields[0]
      ? {
          group_by: firstParent.fields[0].id,
          parent_relationship: firstParent.relationship,
        }
      : undefined;
  const selected = available.find((f) => f.id === filter);
  return (
    <section className="view-totals" aria-label="View summaries">
      <header>
        <div>
          <h2>
            {summary.records.toLocaleString()} matching{" "}
            {summary.records === 1 ? "record" : "records"}
          </h2>
          <p>
            Across all pages of this saved view.{" "}
            {chart
              ? "Each bar shows a share of matching records."
              : "Numeric calculations skip empty values."}
          </p>
        </div>
        {!!available.length && (
          <button
            className="quiet"
            title="Field coverage and category counts"
            aria-pressed={!!chart}
            disabled={disabled}
            onClick={() => {
              if (grouping) setGrouping(undefined);
              setChart(
                chart ? undefined : { choice: "filled", order: "original" },
              );
            }}
          >
            Chart
          </button>
        )}
        {initial && (
          <button
            className="quiet"
            aria-pressed={!!grouping && !reportStyle}
            disabled={disabled}
            onClick={() => {
              setChart(undefined);
              if (reportStyle) setReportStyle(undefined);
              else setGrouping(grouping ? undefined : initial);
            }}
          >
            Grouped measures
          </button>
        )}
        {initial && (
          <button
            className="quiet"
            aria-pressed={!!reportStyle}
            disabled={disabled}
            onClick={() => {
              setChart(undefined);
              if (!grouping) setGrouping(initial);
              setReportStyle(
                reportStyle
                  ? undefined
                  : {
                      ...defaultStyle,
                      metric: grouping?.measure ? "sum" : "records",
                    },
              );
            }}
          >
            Build chart
          </button>
        )}
        {date && (
          <button
            className="quiet"
            aria-pressed={!!grouping?.series}
            disabled={disabled}
            onClick={() => {
              setChart(undefined);
              if (grouping?.series) {
                setGrouping(undefined);
                return;
              }
              const measure = grouping?.measure;
              setGrouping({
                group_by: date.id,
                measure,
                series: { period: "month", periods: 12 },
              });
              setReportStyle({
                ...defaultStyle,
                order: "original",
                style: "columns",
                metric: measure ? "sum" : "records",
              });
            }}
          >
            Time series
          </button>
        )}
        {!!available.length && !chart && !grouping && (
          <label>
            Summary field
            <select
              disabled={disabled}
              value={selected?.id ?? ""}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All stored fields</option>
              {available.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {!!available.length && chart && (
        <SummaryChart
          config={chart}
          change={setChart}
          fields={available}
          summary={summary}
          board={board}
          disabled={disabled}
        />
      )}
      {grouping && (
        <GroupReport
          reportStyle={reportStyle}
          setReportStyle={setReportStyle}
          request={grouping}
          result={grouped}
          parents={parents}
          fields={available}
          change={setGrouping}
          disabled={disabled}
        />
      )}
      {!!available.length && !chart && !grouping && (
        <div
          className="summary-list"
          tabIndex={0}
          role="region"
          aria-label="Field totals"
        >
          {(selected ? [selected] : available).map((f) => {
            const s = stats.get(f.id)!;
            const metrics: [string, string][] = [
              ["Filled", s.filled.toLocaleString()],
              ["Empty", (summary.records - s.filled).toLocaleString()],
            ];
            if (s.checked != null)
              metrics.push(
                ["Checked", s.checked.toLocaleString()],
                ["Unchecked", (s.filled - s.checked).toLocaleString()],
              );
            if (["decimal", "currency", "rating", "percent"].includes(f.kind))
              metrics.push(
                ["Sum", amount(f, s.sum)],
                ["Average", amount(f, s.average)],
                ["Minimum", amount(f, s.minimum)],
                ["Maximum", amount(f, s.maximum)],
              );
            return (
              <div key={f.id} className="summary-field">
                <h3>{f.name}</h3>
                <dl>
                  {metrics.map(([metric, value]) => (
                    <div key={metric}>
                      <dt>{metric}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>
      )}
      {available.length < fields.length && (
        <p>Formulas and relationship fields are excluded.</p>
      )}
    </section>
  );
}
