import { useEffect, useState, useRef } from "react";
import {
  ApiError,
  exportDashboard,
  type DashboardExport,
  type ViewPage,
  type LinkedFilter,
  type PublicationRef,
} from "@arcavin/api-client";
import { downloadCsvText, quote } from "../tables/csv";
import { publicationLabel } from "../ReportFreshness";
import { useLinks } from "./LinkedFilters";
import type { DraftSource } from "./Drafts";
import type { Layout } from "./layout";

type Inputs = { source: DraftSource; view: ViewPage; layout: Layout };
function dashboardCsv(
  data: DashboardExport,
  { view, layout }: Inputs,
  filters: LinkedFilter[],
  publication?: PublicationRef,
) {
  const name = (id?: string | null) =>
    view.fields.find((f) => f.id === id)?.name ?? "";
  const f = data.freshness;
  const rows: unknown[][] = [
    [
      "Panel",
      "Title",
      "Field",
      "Category",
      "Metric",
      "Value",
      "Records",
      "Notes",
      "Checked UTC",
      "Source captured UTC",
      "Mirror published UTC",
    ],
  ];
  function row(...cells: unknown[]) {
    rows.push([...cells, f.checked_at, f.captured_at, f.published_at]);
  }
  row(
    "Source",
    f.mirrored ? "Mirror" : "Managed table",
    "",
    "",
    "View version",
    view.version,
    "",
    data.charts.some((c) => c.grouped.paired_publication != null)
      ? "Paired mirror"
      : f.paused
        ? "Paused"
        : f.state,
  );
  if (publication)
    row(
      "Publication",
      publication.id,
      "",
      "",
      "Version",
      publication.version,
      "",
      "",
    );
  for (const filter of filters)
    row(
      "Filter",
      "",
      name(filter.field),
      "",
      "Equals",
      filter.value,
      "",
      kind(filter.value),
    );
  function kind(value?: string | null) {
    return value == null ? "Blank" : value === "" ? "Empty text" : "";
  }
  data.summaries.forEach((summary, index) => {
    const block = layout.summaries![index]!;
    const panel = "Summary " + (index + 1);
    const field = name(block.field);
    if (block.kind === "bars") {
      for (const bar of summary.bars)
        row(
          panel,
          "",
          field,
          bar.label,
          "Records",
          bar.count,
          bar.count,
          kind(bar.label),
        );
      if (summary.other || !summary.bars.length)
        row(
          panel,
          "",
          field,
          "",
          "Records",
          summary.other,
          summary.other,
          "Other groups",
        );
    } else
      row(
        panel,
        "",
        field,
        "",
        block.kind,
        summary.value,
        summary.records,
        [
          summary.included + " included",
          summary.errors + " errors",
          summary.calculation_pending
            ? "Calculated live while the cache updates"
            : "",
          summary.overflow ? "Overflow" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
  });
  data.charts.forEach(({ category, grouped }, index) => {
    const chart = layout.panels![index]!.config.chart!;
    const panel = "Chart " + (index + 1);
    const metric = [chart.metric, name(grouped.measure)]
      .filter(Boolean)
      .join(" · ");
    const title = chart.title || category.name;
    // Keep each chart's participating mirrors together, even for an empty result.
    if (grouped.parent_relationship) {
      for (const mirror of grouped.mirrors ?? []) {
        rows.push([
          panel,
          title,
          mirror.name,
          "",
          mirror.parent ? "Parent mirror" : "Base mirror",
          "",
          "",
          grouped.paired_publication != null ? publicationLabel(grouped) : "",
          f.checked_at,
          mirror.captured_at,
          mirror.published_at,
        ]);
      }
    }
    if (!grouped.groups.length)
      row(
        panel,
        title,
        category.name,
        "",
        metric,
        null,
        0,
        "No matching records",
      );
    for (const group of grouped.groups) {
      const value =
        chart.metric === "records"
          ? group.records
          : chart.metric === "range"
            ? group.range
            : group.values?.[chart.metric];
      const notes = [
        grouped.parent_relationship ? (group.parent_record ?? "Unmatched") : "",
        kind(group.key),
        grouped.series?.period,
        grouped.truncated ? "Top 100 groups only" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      row(
        panel,
        title,
        category.name,
        group.key,
        metric,
        value,
        group.records,
        notes,
      );
    }
  });
  return (
    "\uFEFF" +
    rows
      .map((r) =>
        r
          .map((v, i) =>
            quote(
              v,
              i === 5 && r[0] !== "Filter" && /^-?\d+(\.\d+)?$/.test(String(v)),
            ),
          )
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}

function dashboardRequest(
  { view, layout }: Inputs,
  publication: PublicationRef | undefined,
  filters: LinkedFilter[],
) {
  return {
    dashboard: {
      expected_version: view.version,
      publication,
      filters,
      panels: layout.panels ?? [],
    },
    blocks: layout.summaries ?? [],
  };
}

// Each dashboard poll uses the same authorized snapshot query as a fresh CSV.
export function useDashboardSnapshot(props: Inputs, enabled: boolean) {
  const { publication, filters, revoke } = useLinks();
  const { view, source } = props;
  const { ws, view: id, token } = source;
  const request = dashboardRequest(props, publication, filters);
  const key = JSON.stringify([ws, id, request, view.freshness?.published_at]);
  const [state, setState] = useState<{
    key: string;
    token: string;
    data?: DashboardExport;
  }>();
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const data = await exportDashboard(ws, token, id, request);
        if (!active) return;
        if (
          data.charts.length !== request.dashboard.panels.length ||
          data.summaries.length !== request.blocks.length
        )
          throw Error("Incomplete dashboard");
        // A new base publication between the page and dashboard reads will
        // arrive with the next view poll. Keep the matching snapshot until then.
        if (
          view.freshness?.mirrored &&
          view.freshness.published_at !== data.freshness.published_at
        )
          return;
        setState({ key, token, data });
      } catch (error) {
        if (!active) return;
        setState({ key, token });
        if (error instanceof ApiError) {
          if (error.status === 401) latest.current.unauthorized();
          else if (publication && [403, 404, 409].includes(error.status))
            revoke();
        }
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [enabled, key, view, token, ws, id]);
  return enabled && state?.key === key && state.token === token
    ? state
    : undefined;
}

export function DashboardActions(
  props: Inputs & { snapshot: DashboardExport },
) {
  const { source } = props;
  const { publication, filters, revoke } = useLinks();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = dashboardRequest(props, publication, filters);
  const key = JSON.stringify([source.ws, source.view, request]);
  const active = useRef(0);
  useEffect(() => {
    setMessage("");
    setBusy(false);
    return () => {
      active.current++;
    };
  }, [key, source.token]);
  async function download() {
    const id = ++active.current;
    setBusy(true);
    setMessage("");
    try {
      const result = await exportDashboard(
        source.ws,
        source.token,
        source.view,
        request,
      );
      if (id !== active.current) return;
      downloadCsvText(
        "Dashboard",
        dashboardCsv(result, props, filters, publication),
      );
      setMessage(
        result.charts.some((c) => c.grouped.truncated)
          ? "CSV ready. Some charts include only the 100 largest groups."
          : "CSV ready.",
      );
    } catch (e) {
      if (id !== active.current) return;
      if (e instanceof ApiError && e.status === 401) source.unauthorized();
      else if (
        e instanceof ApiError &&
        [403, 404, 409].includes(e.status) &&
        publication
      )
        revoke();
      else
        setMessage(
          "Export unavailable. Check your access and refresh the dashboard.",
        );
    } finally {
      if (id === active.current) setBusy(false);
    }
  }
  const f = props.snapshot.freshness;
  const paired = props.snapshot.charts.some(
    (c) => c.grouped.paired_publication != null,
  );
  const date = (value?: string | null) =>
    value ? new Date(value).toLocaleString() : "Unavailable";
  return (
    <div className="dashboard-actions dashboard-export">
      <small>
        {!f ? (
          "Source freshness unavailable"
        ) : f.mirrored ? (
          <>
            Source captured {date(f.captured_at)} · Published{" "}
            {date(f.published_at)} ·{" "}
            {paired
              ? "Paired mirror"
              : f.paused
                ? "Sync paused"
                : f.state?.replaceAll("_", " ")}
          </>
        ) : (
          <>Managed records · Checked {date(f.checked_at)}</>
        )}
      </small>
      <button
        type="button"
        className="quiet"
        disabled={busy}
        onClick={download}
        title="Download chart groups and summaries with the current filters"
      >
        {busy ? "Preparing CSV…" : "Export dashboard CSV"}
      </button>
      {message && <small role="status">{message}</small>}
    </div>
  );
}
