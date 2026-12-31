import { ReportFreshness } from "./ReportFreshness";
import { DrillButton } from "./ReportDrill";
import { SeriesControls, periodLabel } from "./SeriesControls";
import { ReportChart, type ReportStyle } from "./ReportChart";
import type { FieldView, GroupRequest, ViewPage } from "@arcavin/api-client";

const numeric = (f: FieldView) =>
  ["decimal", "percent", "currency", "rating"].includes(f.kind);
export const groupable = (f: FieldView) =>
  numeric(f) ||
  ["text", "single_select", "checkbox", "date", "uuid"].includes(f.kind);

export function groupLabel(
  field: Pick<FieldView, "kind" | "options">,
  key?: string | null,
) {
  if (key == null) return <em>Blank</em>;
  if (key === "") return <em>Empty text</em>;
  if (field.kind === "checkbox")
    return key === "true" ? "Checked" : "Unchecked";
  if (field.kind === "percent") return key + "%";
  if (field.kind === "currency") return field.options[0] + " " + key;
  return key;
}

export function GroupReport({
  reportStyle,
  setReportStyle,
  request,
  result,
  parents = [],
  fields,
  change,
  disabled,
}: {
  reportStyle: ReportStyle | undefined;
  setReportStyle: (style: ReportStyle) => void;
  request: GroupRequest;
  result: ViewPage["grouped"];
  parents: ViewPage["report_parents"];
  fields: FieldView[];
  change: (next: GroupRequest) => void;
  disabled: boolean;
}) {
  const dimensions = fields.filter(groupable);
  const measures = fields.filter(numeric);
  const parent = parents.find(
    (p) => p.relationship === request.parent_relationship,
  );
  const labels = request.parent_relationship
    ? (parent?.fields ?? [])
    : dimensions;
  const group = labels.find((f) => f.id === request.group_by);
  const repeated = new Set<string | null | undefined>();
  const seen = new Set<string | null | undefined>();
  for (const row of result?.groups ?? []) {
    if (!row.parent_record) continue;
    if (seen.has(row.key)) repeated.add(row.key);
    seen.add(row.key);
  }
  const value = measures.find((f) => f.id === request.measure);
  const ready =
    group &&
    (!request.measure || value) &&
    result?.group_by === group.id &&
    result.series?.period === request.series?.period &&
    result.series?.periods === request.series?.periods &&
    (result.series?.time_zone ?? null) ===
      (request.series?.time_zone ?? null) &&
    (result.parent_relationship ?? undefined) === request.parent_relationship &&
    (result.measure ?? undefined) === request.measure;
  const rowLabel = (row: NonNullable<ViewPage["grouped"]>["groups"][number]) =>
    group && (
      <>
        {" "}
        {parent && !row.parent_record ? (
          <em>Unmatched</em>
        ) : request.series && row.key ? (
          periodLabel(row.key, request.series.period)
        ) : (
          groupLabel(group, row.key)
        )}
        {row.parent_record && repeated.has(row.key) && (
          <small className="report-record" title={row.parent_record}>
            {" "}
            · {row.parent_record.slice(-8)}
          </small>
        )}
      </>
    );
  return (
    <div className="summary-chart group-report">
      <div className="chart-controls">
        {!!parents.length && (
          <label>
            Group source
            <select
              disabled={disabled}
              value={request.parent_relationship ?? ""}
              onChange={(e) => {
                const next = parents.find(
                  (p) => p.relationship === e.target.value,
                );
                const first = next
                  ? (next.fields.find((f) => f.kind === "text") ??
                    next.fields[0])
                  : dimensions[0];
                if (first)
                  change({
                    group_by: first.id,
                    ...(next ? { parent_relationship: next.relationship } : {}),
                    ...(request.measure ? { measure: request.measure } : {}),
                  });
              }}
            >
              {!!dimensions.length && <option value="">This view</option>}
              {parents.map((p) => (
                <option key={p.relationship} value={p.relationship}>
                  {p.parent} · {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {parent ? "Parent label" : "Group records by"}
          <select
            value={request.group_by}
            disabled={disabled}
            onChange={(e) =>
              change({
                ...request,
                series: undefined,
                group_by: e.target.value,
              })
            }
          >
            {labels.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        {!parent && group?.kind === "date" && (
          <SeriesControls
            series={request.series}
            disabled={disabled}
            change={(series) => change({ ...request, series })}
          />
        )}
        <label>
          Numeric measure
          <select
            value={request.measure ?? ""}
            disabled={disabled}
            onChange={(e) =>
              change(
                e.target.value
                  ? { ...request, measure: e.target.value }
                  : {
                      group_by: request.group_by,
                      series: request.series,
                      ...(parent
                        ? { parent_relationship: parent.relationship }
                        : {}),
                    },
              )
            }
          >
            <option value="">Record count only</option>
            {measures.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {ready && <ReportFreshness report={result} />}
      {!ready ? (
        <p role="status">
          {disabled
            ? "Calculating groups…"
            : "Grouped measures unavailable. Refresh the view."}
        </p>
      ) : !result.groups.length ? (
        <p role="status">
          {request.series
            ? "No matching dates. Choose Current period to display an empty calendar."
            : "No matching records to group."}
        </p>
      ) : (
        <>
          {request.series && (
            <p>
              <strong>
                {result.groups
                  .reduce((sum, row) => sum + row.records, 0)
                  .toLocaleString()}{" "}
                records in this window
              </strong>
              {" · "}
              {result.groups.filter((row) => !row.records).length} empty
              periods. Dates stay as entered. Undated records are excluded.{" "}
              {request.series.time_zone &&
                "The time zone sets the current period. "}
              A dash means no measurement. A zero is a measured value.
            </p>
          )}
          {parent && (
            <p>
              Each matching record counts once. Unmatched records have no unique
              parent in scope.
            </p>
          )}
          {result.truncated && (
            <p role="status">
              Showing the 100 largest groups by record count. Narrow the view
              filters to see smaller groups.
            </p>
          )}
          {reportStyle ? (
            <ReportChart
              config={reportStyle}
              change={setReportStyle}
              report={result}
              category={
                parent ? parent.parent + " · " + group.name : group.name
              }
              measure={value}
              label={rowLabel}
            />
          ) : (
            <>
              <div
                className="summary-list"
                role="region"
                aria-label="Grouped results"
                tabIndex={0}
              >
                <table>
                  <caption>
                    {value
                      ? value.name +
                        (value.kind === "currency"
                          ? " (" + value.options[0] + ")"
                          : value.kind === "percent"
                            ? " (%)"
                            : "") +
                        " by "
                      : "Records by "}
                    {parent && parent.parent + " · "}
                    {group.name}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{group.name}</th>
                      <th scope="col">Records</th>
                      {value &&
                        [
                          "Filled",
                          "Sum",
                          "Average",
                          "Minimum",
                          "Maximum",
                          "Range",
                        ].map((title) => (
                          <th scope="col" key={title}>
                            {title}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.groups.map((row) => (
                      <tr
                        key={
                          parent
                            ? (row.parent_record ?? "unmatched")
                            : JSON.stringify(row.key)
                        }
                      >
                        <th scope="row">
                          <DrillButton mark={row.drill}>
                            {rowLabel(row)}
                          </DrillButton>
                        </th>
                        <td>
                          {row.records
                            ? row.records.toLocaleString()
                            : "No records"}
                        </td>
                        {value && (
                          <>
                            <td>
                              <DrillButton
                                mark={row.values?.filled ? row.drill : null}
                                label={rowLabel(row)}
                                measured
                              >
                                {row.values?.filled.toLocaleString() ?? "—"}
                              </DrillButton>
                            </td>
                            {[
                              row.values?.sum,
                              row.values?.average,
                              row.values?.minimum,
                              row.values?.maximum,
                              row.range,
                            ].map((v, i) => (
                              <td key={i}>{v ?? "—"}</td>
                            ))}
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {value && (
                <p>
                  Range is maximum minus minimum. A dash means no numeric
                  values.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
