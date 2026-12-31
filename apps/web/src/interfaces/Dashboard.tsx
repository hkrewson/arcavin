import { ReportFreshness } from "../ReportFreshness";
import { useLinks } from "./LinkedFilters";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  openView,
  type DashboardPanel,
  type DashboardResult,
  type FieldView,
  type SavedReport,
  type ViewPage,
} from "@arcavin/api-client";
import { groupable, groupLabel } from "../GroupReport";
import { ReportDrill } from "../ReportDrill";
import { ReportChart, defaultStyle } from "../ReportChart";
import { periodLabel } from "../SeriesControls";
import type { DraftSource } from "./Drafts";
import { move } from "./layout";
import "./dashboard.css";

type Props = {
  source: DraftSource;
  fields: FieldView[];
  panels: DashboardPanel[];
};

export function DashboardPicker({
  snapshot,
  source,
  fields,
  panels,
  change,
}: Props & { snapshot: ViewPage; change: (panels: DashboardPanel[]) => void }) {
  const { ws, token, view } = source;
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [choice, setChoice] = useState("");
  const [failed, setFailed] = useState(false);
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => {
    let active = true;
    openView(ws, token, view, undefined, undefined, undefined, true)
      .then((page) => {
        if (active) {
          setFailed(false);
          setReports(page.reports?.items.filter((r) => r.config) ?? []);
        }
      })
      .catch((error) => {
        if (!active) return;
        setReports([]);
        setFailed(true);
        if (error instanceof ApiError && error.status === 401)
          latest.current.unauthorized();
      });
    return () => {
      active = false;
    };
  }, [ws, token, view, snapshot]);
  const dimensions = fields.filter(groupable);
  const selected = reports.find((r) => "report-" + r.id === choice);
  const field = dimensions.find((f) => "field-" + f.id === choice);
  function add() {
    const config = selected?.config ?? (field ? { group_by: field.id } : null);
    if (!config) return;
    const chart = selected?.config?.chart ?? {
      ...defaultStyle,
      metric: config.measure ? ("sum" as const) : ("records" as const),
    };
    change([
      ...panels,
      { config: { ...config, chart: { ...chart } }, wide: false },
    ]);
    setChoice("");
  }
  return (
    <section
      className="pb-editor dashboard-picker"
      aria-label="Dashboard settings"
    >
      <h3>Dashboard</h3>
      <p>
        Add charts above the record collection. Use summary blocks for key
        figures.
      </p>
      {panels.map((panel, i) => {
        const chart = panel.config.chart!;
        function update(patch: Partial<DashboardPanel>) {
          change(
            panels.map((item, n) => (n === i ? { ...item, ...patch } : item)),
          );
        }
        return (
          <div className="dashboard-control" key={i}>
            <div className="pb-row">
              <strong>Chart {i + 1}</strong>
              <button
                type="button"
                className="quiet"
                aria-label={"Move chart " + (i + 1) + " up"}
                disabled={!i}
                onClick={() => change(move(panels, i, i - 1))}
              >
                ↑
              </button>
              <button
                type="button"
                className="quiet"
                aria-label={"Move chart " + (i + 1) + " down"}
                disabled={i === panels.length - 1}
                onClick={() => change(move(panels, i, i + 1))}
              >
                ↓
              </button>
            </div>
            <label>
              Chart {i + 1} title
              <input
                maxLength={120}
                placeholder={
                  fields.find((f) => f.id === panel.config.group_by)?.name ??
                  "Automatic title"
                }
                value={chart.title}
                onChange={(e) =>
                  update({
                    config: {
                      ...panel.config,
                      chart: { ...chart, title: e.target.value },
                    },
                  })
                }
              />
            </label>
            <label>
              Chart {i + 1} style
              <select
                value={chart.style}
                onChange={(e) =>
                  update({
                    config: {
                      ...panel.config,
                      chart: {
                        ...chart,
                        style: e.target.value as typeof chart.style,
                      },
                    },
                  })
                }
              >
                <option value="bars">Bars</option>
                <option value="columns">Columns</option>
                {!panel.config.series && <option value="donut">Donut</option>}
              </select>
            </label>
            <div className="dashboard-actions">
              <label>
                <input
                  type="checkbox"
                  aria-label={"Full width chart " + (i + 1)}
                  checked={panel.wide}
                  onChange={(e) => update({ wide: e.target.checked })}
                />{" "}
                Full width
              </label>
              <button
                className="quiet"
                aria-label={"Remove chart " + (i + 1)}
                onClick={() => change(panels.filter((_, n) => n !== i))}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      {failed && <p role="alert">Reports unavailable. Retrying on refresh.</p>}
      <label>
        Chart source
        <select
          value={choice}
          disabled={panels.length >= 6}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">Choose a report or field</option>
          {!!reports.length && (
            <optgroup label="Saved reports">
              {reports.map((r) => (
                <option key={r.id} value={"report-" + r.id}>
                  {r.name} · {r.shared ? "Shared" : "Private"}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Record count by field">
            {dimensions.map((f) => (
              <option key={f.id} value={"field-" + f.id}>
                {f.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {selected && (
        <p>
          Adding this report copies its settings and chart title into the
          interface. Published viewers can see the copy. Changes to the original
          report stay separate.
        </p>
      )}
      <button
        className="quiet"
        onClick={add}
        disabled={(!selected && !field) || panels.length >= 6}
      >
        {panels.length === 6 ? "Six charts added" : "Add chart"}
      </button>
    </section>
  );
}

export function Dashboard({
  source,
  fields,
  panels,
  results,
}: Props & { results: DashboardResult[] }) {
  const { ws, token, view: id } = source;
  const { publication, revoke, filters, apply, picking } = useLinks();
  return (
    <section aria-label="Dashboard charts" className="dashboard-grid">
      {results.map(({ category, grouped }, i) => {
        const { wide, config } = panels[i]!;
        const grouping = {
          group_by: config.group_by,
          measure: config.measure ?? undefined,
          parent_relationship: config.parent_relationship ?? undefined,
          series: config.series ?? undefined,
        };
        return (
          <div
            className="dashboard-tile"
            data-wide={wide}
            key={i + JSON.stringify(config)}
          >
            {grouped.parent_relationship && (
              <ReportFreshness report={grouped} />
            )}
            <ReportDrill
              ws={ws}
              token={token}
              view={id}
              publication={publication}
              revoke={revoke}
              filters={filters}
              grouping={grouping}
              onUnauthorized={source.unauthorized}
            >
              <ReportChart
                onFilter={
                  picking && !grouped.parent_relationship && !grouped.series
                    ? (row) => apply(config.group_by, row.key ?? null)
                    : undefined
                }
                category={category.name}
                report={grouped}
                config={config.chart!}
                measure={fields.find((f) => f.id === config.measure)}
                label={(row) => {
                  if (grouped.parent_relationship && !row.parent_record)
                    return <em>Unmatched</em>;
                  if (grouped.series && row.key)
                    return periodLabel(row.key, grouped.series.period);
                  const duplicate =
                    row.parent_record &&
                    grouped.groups.some(
                      (g) =>
                        g.key === row.key &&
                        g.parent_record &&
                        g.parent_record !== row.parent_record,
                    );
                  return (
                    <>
                      {groupLabel(category, row.key)}
                      {duplicate && " · " + row.parent_record?.slice(-8)}
                    </>
                  );
                }}
              />
              {(grouped.parent_relationship || grouped.series) && (
                <small className="filter-note">
                  Follows page filters.{" "}
                  {grouped.series
                    ? "Time periods span dates"
                    : "Parent labels can repeat"}
                  , so select a label to inspect records only.
                </small>
              )}
              {grouped.truncated && (
                <p role="status">
                  Showing the 100 largest groups by record count.
                </p>
              )}
            </ReportDrill>
          </div>
        );
      })}
    </section>
  );
}
