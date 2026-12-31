import { Description, Path, ViewMenu, type TableNavigation } from "./ViewMenu";
import { ReportDrill } from "./ReportDrill";
import { SavedReports, type Selection } from "./SavedReports";
import {
  saveReport,
  type SavedReport,
  type ReportChange,
} from "@arcavin/api-client";
import type { ReportStyle } from "./ReportChart";
import type { GroupRequest } from "@arcavin/api-client";
import type { ChartOptions } from "./SummaryChart";
import { ViewSummaries } from "./ViewSummaries";
import { GalleryView, type GalleryOptions } from "./GalleryView";
import {
  TimelineView,
  timelineQuery,
  initialTimeline,
  type TimelineState,
} from "./TimelineView";
import { today } from "./civilDate";
import {
  agendaRows,
  CalendarView,
  windowFor,
  type CalendarState,
} from "./CalendarView";
import { BoardSettings, preference } from "./BoardSettings";
import { useSearchJump } from "./tables/AllPages";
import { downloadCsv } from "./tables/csv";
import { ViewBoard, type LaneValue } from "./ViewBoard";
import { ViewGrid } from "./ViewGrid";
import { RecordDrawer, mayLeave } from "./tables/RecordDrawer";
import { GridControls } from "./tables/GridControls";
import type { Controller } from "./appearance/useAppearance";
import { useState, useEffect, useRef } from "react";
import {
  ApiError,
  saveView,
  createInView,
  type SaveView,
  listViews,
  openView,
  updateInView,
  patchViewRecords,
  type RecordView,
  type ViewPage,
  type ViewName,
} from "@arcavin/api-client";
import { ViewBuilder, filterTitle } from "./ViewBuilder";
import { useCommands } from "./relationships/common";
import "./views.css";
import { type CellValue } from "./tables/FieldValues";
import { RecordEditor, type CellValues } from "./tables/RecordEditor";

export function Views({
  appearance,
  owner,
  initial,
  initialView,
  initialJump,
  nav,
  onViews,
  onTable,
  ws,
  token,
  onAccessChange,
  onUnauthorized,
}: {
  appearance: Controller;
  owner: boolean;
  initial: string;
  initialView: string;
  initialJump: string;
  nav: TableNavigation;
  onViews: (v: ViewName[]) => void;
  onTable: (id: string) => void;
  ws: string;
  token: string;
  onAccessChange: () => void;
  onUnauthorized: () => void;
}) {
  const [names, setNames] = useState<ViewName[]>([]),
    [selected, setSelected] = useState(initialView),
    [page, setPage] = useState<ViewPage | null>(null),
    [after, setAfter] = useState<string>(),
    [editing, setEditing] = useState<RecordView | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [loading, setLoading] = useState(true);
  const [builder, setBuilder] = useState<"new" | "edit" | null>(
    initial ? "new" : null,
  );
  const [creating, setCreating] = useState(false);
  const [groupSeed, setGroupSeed] = useState<string>();
  const [prefill, setPrefill] = useState<CellValues>();
  const [entryKey, setEntryKey] = useState(0);
  const [seed, setSeed] = useState<CellValues>({});
  const [notice, setNotice] = useState("");
  const [jump, setJump] = useState(initialJump);
  const root = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  function close() {
    if (busy || !mayLeave(root.current)) return;
    setError("");
    setCreating(false);
    setEditing(null);
    requestAnimationFrame(() => {
      const trigger = opener.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else
        root.current
          ?.querySelector<HTMLElement>('[aria-label="Saved view"]')
          ?.focus();
    });
  }
  function open(
    row: RecordView,
    field?: string,
    trigger?: HTMLElement,
    step = false,
  ) {
    if (busy || !mayLeave(root.current)) return;
    if (!step)
      opener.current = trigger ?? (document.activeElement as HTMLElement);
    setError("");
    setNotice("");
    setCreating(false);
    setEditing(row);
    if (field)
      requestAnimationFrame(() => {
        const area = root.current?.querySelector<HTMLElement>(
          '[data-record-field="' + field + '"]',
        );
        const target =
          area?.querySelector<HTMLElement>(
            "input:enabled,select:enabled,button:enabled",
          ) ?? area;
        target?.focus();
        target?.scrollIntoView({ block: "nearest" });
      });
  }
  function edit(section = "") {
    setJump(section);
    setError("");
    setNotice("");
    setBuilder("edit");
  }
  const [settings, configureBoard] = useState<"shared" | "personal" | null>(
    null,
  );
  const [summaryField, setSummaryField] = useState("");
  const [style, setStyle] = useState<ReportStyle>();
  const [grouping, setGrouping] = useState<GroupRequest>();
  const [chart, setChart] = useState<ChartOptions>();
  const [report, setReport] = useState<Selection>();
  const opening = useRef(false);
  const savedReport = useRef<{
    name: string;
    shared: boolean;
    version: number;
  } | null>(null);
  function clearReport() {
    setReport(undefined);
    opening.current = false;
    savedReport.current = null;
  }
  function loadReport(r?: SavedReport) {
    setReport(r && { id: r.id, version: r.version });
    const c = r?.config;
    setChart(undefined);
    setStyle(c?.chart ?? undefined);
    if (grouping || c) setLoading(true);
    setGrouping(
      c
        ? {
            group_by: c.group_by,
            series: c.series ?? undefined,
            measure: c.measure ?? undefined,
            parent_relationship: c.parent_relationship ?? undefined,
          }
        : undefined,
    );
  }
  async function submitReport(change: ReportChange, expected_version: number) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const version = await saveReport(ws, selected, token, {
        request_id: crypto.randomUUID(),
        change,
        expected_version,
      });
      if (change.operation === "save")
        savedReport.current = {
          name: change.name,
          shared: change.shared,
          version,
        };
      if (change.operation === "delete") loadReport();
      setNotice(
        change.operation === "prefer"
          ? "Report preference saved."
          : change.operation === "delete"
            ? "Report deleted."
            : "Report saved.",
      );
      setReload((n) => n + 1);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else
        setError(
          e instanceof ApiError && e.status === 409
            ? "Check for a duplicate name, a newer revision or the 100-report limit."
            : "Could not save this change. Check access and available fields.",
        );
      setReload((n) => n + 1);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const [summaries, setSummaries] = useState(false);
  const [gallery, setGallery] = useState<GalleryOptions>();
  const [timeline, setTimeline] = useState<TimelineState>();
  const [displayedTimeline, setDisplayedTimeline] = useState<TimelineState>();
  function showTimeline(next: TimelineState) {
    setGallery(undefined);
    setBoard(undefined);
    setCalendar(undefined);
    setLoading(true);
    if (!timeline) setPage(null);
    setTimeline(next);
  }
  const [displayedCalendar, setDisplayedCalendar] = useState<CalendarState>();
  const [calendar, setCalendar] = useState<CalendarState>();
  function showCalendar(next: CalendarState) {
    setGallery(undefined);
    setTimeline(undefined);
    setBoard(undefined);
    setLoading(true);
    if (!calendar) setPage(null);
    setCalendar(next);
  }
  const visited = useRef("");
  const [board, setBoard] = useState<{
    view: string;
    field: string;
    pages?: number[];
  }>();
  function switchBoard(field?: string) {
    setGallery(undefined);
    if (!field && !board && !calendar && !timeline) return;
    if (field === board?.field && selected === board?.view) return;
    setPage(null);
    setLoading(true);
    setCalendar(undefined);
    setTimeline(undefined);
    setBoard(field ? { view: selected, field } : undefined);
  }
  const command = useCommands();
  const signature = useRef("");
  useEffect(() => {
    let active = true,
      timeout: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const list = await listViews(ws, token);
        const view = selected ? list.find((v) => v.id === selected) : list[0];
        if (!active) return;
        setNames(list);
        onViews(list);
        if (builder === "new") return;
        onTable(view?.table_id ?? "");
        if (selected && !view) {
          setPage(null);
          setEditing(null);
          setCreating(false);
          setBuilder(null);
          setError(
            "This view could not be loaded. Check your access and connection.",
          );
          return;
        }
        if (!view || view.id !== selected) {
          setGallery(undefined);
          setPage(null);
          setEditing(null);
          setCreating(false);
          if (builder === "edit") setBuilder(null);
          setBoard(undefined);
          setCalendar(undefined);
          setTimeline(undefined);
          setChart(undefined);
          setGrouping(undefined);
          setStyle(undefined);
          clearReport();
          setSummaries(false);
          setSummaryField("");
          visited.current = "";
          setSelected(view?.id ?? "");
          setAfter(undefined);
          return;
        }
        const next = await openView(
          ws,
          token,
          view.id,
          after,
          board?.view === view.id ? board : undefined,
          calendar
            ? windowFor(calendar)
            : timeline
              ? timelineQuery(timeline)
              : undefined,
          summaries,
          grouping,
        );
        if (!active) return;
        if (visited.current !== view.id) {
          visited.current = view.id;
          const saved = preference(next);
          if (!next.needs_repair && !builder && !after) {
            const visible = next.fields.filter(
              (f) => !next.layout.hidden.includes(f.id),
            );
            const axis = visible.find((f) => f.id === view.display_field);
            if (view.display === "gallery") setGallery({});
            if (
              view.display === "board" &&
              axis &&
              ["single_select", "checkbox"].includes(axis.kind)
            ) {
              setBoard({ view: view.id, field: axis.id });
              return;
            }
            if (view.display === "calendar" && axis?.kind === "date") {
              showCalendar({
                field: axis.id,
                date: today(),
                week: false,
                unscheduled: false,
                agenda: 0,
              });
              return;
            }
            if (view.display === "timeline" && axis?.kind === "date") {
              showTimeline(
                initialTimeline([
                  axis,
                  ...visible.filter(
                    (f) => f.kind === "date" && f.id !== axis.id,
                  ),
                ]),
              );
              return;
            }
          }
          if (
            (!view.display || view.display === "grid") &&
            saved?.open_board &&
            !builder &&
            !after &&
            !next.needs_repair
          ) {
            setBoard({ view: view.id, field: saved.lane });
            return;
          }
        }
        if (
          board?.pages &&
          next.board &&
          next.board.pages.some((n, i) => n !== board.pages?.[i])
        ) {
          setBoard({ ...board, pages: next.board.pages });
        }
        const key = JSON.stringify([next.version, next.fields]);
        if (signature.current !== key) {
          configureBoard(null);
          setEditing(null);
          setCreating(false);
          if (builder === "edit") {
            setBuilder(null);
            setError(
              "The view changed. Reopen settings to review the latest layout.",
            );
          }
        }
        signature.current = key;
        setEditing((old) =>
          old && next.page.records.some((r) => r.id === old.id) ? old : null,
        );
        setDisplayedCalendar(calendar);
        setDisplayedTimeline(timeline);
        if (summaries && next.reports) {
          const lib = next.reports;
          const saved = savedReport.current;
          if (opening.current) {
            opening.current = false;
            const preferred = lib.items.find((r) => r.id === lib.preferred);
            if (preferred?.config) loadReport(preferred);
          } else if (saved) {
            savedReport.current = null;
            const match = lib.items.find(
              (r) => r.shared === saved.shared && r.name === saved.name,
            );
            setReport(match && { id: match.id, version: saved.version });
          } else if (report) {
            const current = lib.items.find((r) => r.id === report.id);
            if (!current) loadReport();
          }
        }
        setPage(next);
        onTable(next.table_id);
      } catch (err) {
        if (!active) return;
        configureBoard(null);
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setPage(null);
        if (err instanceof ApiError && [400, 403, 404].includes(err.status)) onAccessChange();
        if (err instanceof ApiError && [403, 404].includes(err.status)) {
          onTable("");
          setNames([]);
          onViews([]);
        }
        if (
          grouping &&
          err instanceof ApiError &&
          [400, 403, 404].includes(err.status)
        ) {
          setGrouping(undefined);
          setStyle(undefined);
        }
        if (
          (board || calendar || timeline) &&
          err instanceof ApiError &&
          [400, 403, 404].includes(err.status)
        ) {
          setBoard(undefined);
          setCalendar(undefined);
          setTimeline(undefined);
        }
        setEditing(null);
        setCreating(false);
        if (builder === "edit") setBuilder(null);
        setError(
          "This view could not be loaded. Check your access and connection.",
        );
      } finally {
        if (active) {
          setLoading(false);
          timeout = setTimeout(refresh, 7000);
        }
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [
    ws,
    token,
    selected,
    after,
    reload,
    builder,
    board,
    calendar,
    timeline,
    summaries,
    report,
    grouping,
  ]);
  function navigate(id: string, cursor?: string) {
    setError("");
    setNotice("");
    setCreating(false);
    setBuilder(null);
    setEditing(null);
    setPage(null);
    setLoading(true);
    setAfter(cursor);
    if (id !== selected) {
      setChart(undefined);
      setGrouping(undefined);
      setStyle(undefined);
      clearReport();
      setSummaries(false);
      setSummaryField("");
      setGallery(undefined);
      setTimeline(undefined);
      setBoard(undefined);
      setCalendar(undefined);
    }
    setSelected(id);
    setReload((n) => n + 1);
  }
  async function configure(data: Omit<SaveView, "request_id">) {
    setBusy(true);
    setError("");
    try {
      const saved = await command(["view", data], (request_id) =>
        saveView(ws, token, {
          personal: data.id ? !!activeView?.personal : !nav.manage,
          ...data,
          request_id,
        }),
      );
      navigate(saved.id);
      setNotice("View saved.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else
        setError(
          e instanceof ApiError && e.status === 409
            ? "The name is taken or the view has changed. Check the name and refresh."
            : "View not saved. Check the filters, columns and access.",
        );
    } finally {
      setBusy(false);
    }
  }
  async function save(values: CellValues, mode?: "inline" | "another") {
    if (
      !page ||
      busy ||
      (mode === "inline" && opened) ||
      (!mode && !creating && !editing)
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await command(
          ["update", selected, editing.id, editing.revision, values],
          (request_id) =>
            updateInView(ws, token, selected, editing.id, {
              request_id,
              expected_revision: editing.revision,
              values,
            }),
        );
      } else {
        await command(
          ["create", selected, page.version, values],
          (request_id) =>
            createInView(ws, token, selected, {
              request_id,
              expected_version: page.version,
              values,
            }),
        );
      }
      if (mode) {
        setReload((n) => n + 1);
        if (mode === "another") {
          setPrefill(undefined);
          setEntryKey((n) => n + 1);
        }
      } else navigate(selected);
      setNotice(creating || mode ? "Record created." : "Record saved.");
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else
        setError(
          e instanceof ApiError && e.status === 400 && creating
            ? "Check the field values. New records must match every filter."
            : "Save was not confirmed. Check your access and reload if the record changed.",
        );
    } finally {
      setBusy(false);
    }
  }

  const [findHost, setFindHost] = useState<HTMLDivElement | null>(null);
  const visible =
    page?.fields.filter((f) => !page.layout.hidden.includes(f.id)) ?? [];
  const group = page?.fields.find((f) => f.id === page.layout.group);
  const dates = visible.filter((f) => f.kind === "date");
  const axes = visible.filter(
    (f) => f.kind === "single_select" || f.kind === "checkbox",
  );
  const lane =
    board?.view === selected
      ? axes.find((f) => f.id === board.field)
      : undefined;
  async function moveRecord(row: RecordView, value: LaneValue) {
    const target = calendar ? dates.find((f) => f.id === calendar.field) : lane;
    if (!page || !target || busy || loading) return false;
    const body = {
      expected_version: page.version,
      table_version: page.table_version,
      rows: [
        {
          id: row.id,
          expected_revision: row.revision,
          values: { [target.id]: value },
        },
      ],
    };
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await command(
        [calendar ? "schedule" : "move-card", selected, body],
        (request_id) =>
          patchViewRecords(ws, selected, token, { ...body, request_id }),
      );
      if (calendar) {
        setNotice(
          value === null
            ? "Date cleared."
            : target.name + " changed to " + value + ".",
        );
        setCalendar({
          ...calendar,
          date: typeof value === "string" ? value : calendar.date,
          unscheduled: value === null,
          agenda: 0,
        });
      } else setNotice("Card moved.");
      setReload((n) => n + 1);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else {
        setError(
          e instanceof ApiError && e.status === 409
            ? calendar
              ? "The record or view changed. Review the refreshed calendar before scheduling again."
              : "The record or view changed. Review the refreshed board before moving again."
            : e instanceof ApiError && e.status === 400
              ? "The move violates a field rule. Check the destination value."
              : calendar
                ? "Schedule change unconfirmed. Refresh and check the date before retrying."
                : "Move unconfirmed. Check your access and the refreshed board.",
        );
        if (e instanceof ApiError && [403, 404].includes(e.status))
          setPage(null);
        setReload((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
    return true;
  }
  function beginCreate(
    row?: RecordView,
    trigger?: HTMLElement,
    contextSeed?: { field: string; value: LaneValue },
  ) {
    if (!page?.can_create) return;
    const defaults = { ...page.defaults } as CellValues;
    setGroupSeed(undefined);
    if (contextSeed && !Object.hasOwn(defaults, contextSeed.field)) {
      defaults[contextSeed.field] = contextSeed.value;
      setGroupSeed(contextSeed.field);
    }
    if (
      row &&
      group &&
      !group.read_only &&
      !group.source_column &&
      !Object.hasOwn(defaults, group.id)
    ) {
      defaults[group.id] = (row.values[group.id] ?? null) as CellValue;
      setGroupSeed(group.id);
    }
    opener.current = trigger ?? (document.activeElement as HTMLElement);
    setEditing(null);
    setPrefill(undefined);
    setSeed(defaults);
    setError("");
    setNotice("");
    setCreating(true);
  }
  const source = nav.tables.find(
    (t) =>
      t.id ===
      (names.find((v) => v.id === selected)?.table_id ??
        page?.table_id ??
        initial),
  );
  const activeView = names.find((n) => n.id === selected);
  const title = activeView?.name ?? "";
  const canEdit = !!activeView?.personal || nav.manage;
  const opened = !!editing || creating;
  const temporary =
    page && visible.length > 0 ? (
      <div className="vm-modes">
        <p>Temporary display</p>
        <button
          className="quiet"
          aria-pressed={!lane && !calendar && !timeline && !gallery}
          disabled={busy || opened}
          onClick={() => switchBoard()}
        >
          Grid
        </button>
        <button
          className="quiet"
          aria-pressed={!!gallery}
          disabled={busy || opened || loading}
          onClick={() => {
            if (gallery) return;
            switchBoard();
            setGallery({});
          }}
        >
          Gallery
        </button>
        {axes.length > 0 && (
          <button
            className="quiet"
            aria-pressed={!!lane}
            disabled={busy || opened}
            onClick={() =>
              switchBoard(
                lane?.id ??
                  preference(page)?.lane ??
                  axes.find((f) => f.id === group?.id)?.id ??
                  axes[0]!.id,
              )
            }
          >
            Board
          </button>
        )}
        {dates.length > 0 && (
          <button
            className="quiet"
            aria-pressed={!!calendar}
            disabled={busy || opened || loading}
            onClick={() => {
              if (!calendar)
                showCalendar({
                  field: dates[0]!.id,
                  date: today(),
                  week: false,
                  unscheduled: false,
                  agenda: 0,
                });
            }}
          >
            Calendar
          </button>
        )}
        {dates.length > 0 && (
          <button
            className="quiet"
            aria-pressed={!!timeline}
            disabled={busy || opened || loading}
            onClick={() => {
              if (!timeline)
                showTimeline(
                  initialTimeline(
                    dates,
                    visible.find((f) => f.id === group?.id),
                  ),
                );
            }}
          >
            Timeline
          </button>
        )}
      </div>
    ) : null;
  const pendingHit = useSearchJump(root, page, loading, setNotice);
  const field = (id: string) => page!.fields.find((f) => f.id === id)!;
  return (
    <section ref={root} className="saved-views">
      <h1 className="nav-sr">Saved views</h1>
      {source && (
        <>
          <div className="table-toolbar">
            <Path nav={nav} table={source} />
          </div>
          <div className="table-context">
            <h2>{source.name}</h2>
          </div>
          <ViewMenu
            temporary={temporary}
            key={source.id}
            nav={{
              ...nav,
              refreshViews: (list) => {
                setNames(list);
                onViews(list);
              },
            }}
            table={source}
            fields={page?.fields ?? []}
            page={page}
            views={(names.length ? names : nav.views).map((v) =>
              v.id === selected && !v.table_id
                ? { ...v, table_id: source.id }
                : v,
            )}
            selected={selected}
            disabled={busy || opened || !!builder || !page}
            editLayout={page && canEdit ? () => edit() : undefined}
            exportRows={
              page &&
              !calendar &&
              !timeline &&
              !page.needs_repair &&
              visible.length
                ? () => downloadCsv(title, visible, page.page.records)
                : undefined
            }
            onSelect={(id) => {
              if (id) navigate(id);
              else nav.openTable(source.id);
            }}
          />
        </>
      )}
      {!builder && (
        <div className="view-bar">
          {!source && activeView && <Description item={activeView} />}
          {(!source || (!initialView && !initial)) && !!names.length && (
            <label>
              Saved view{" "}
              <select
                aria-label="Saved view"
                value={selected}
                disabled={busy || opened}
                onChange={(e) => navigate(e.target.value)}
              >
                {names.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="quiet"
            disabled={busy || opened}
            onClick={() => navigate(selected, after)}
          >
            Refresh
          </button>
          {!source && owner && !opened && (
            <>
              {page && (
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => edit()}
                >
                  Edit view
                </button>
              )}
              {!source && (
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setNotice("");
                    setJump("");
                    setBuilder("new");
                  }}
                >
                  New view
                </button>
              )}
            </>
          )}
          {!source &&
            page &&
            !calendar &&
            !timeline &&
            !page.needs_repair &&
            visible.length > 0 && (
              <button
                className="quiet"
                disabled={busy || loading}
                onClick={() => downloadCsv(title, visible, page.page.records)}
              >
                {lane ? "Export visible cards CSV" : "Export view page CSV"}
              </button>
            )}
          {page?.can_create && (lane || calendar || gallery || timeline) && (
            <button
              className="primary"
              disabled={busy || opened}
              onClick={(e) => beginCreate(undefined, e.currentTarget)}
            >
              Add record
            </button>
          )}
        </div>
      )}
      {notice && (
        <p className="data-notice" role="status">
          {notice}
        </p>
      )}
      {page?.needs_repair && (
        <p role="alert">
          Some view settings are no longer valid. Edit the view to rebuild the
          layout. No records are shown until you save.
        </p>
      )}
      {builder && (
        <ViewBuilder
          jump={jump}
          ws={ws}
          token={token}
          busy={busy}
          initial={page?.table_id || initial || ""}
          current={
            builder === "edit" && page
              ? { id: selected, name: title, page }
              : undefined
          }
          cancel={() => {
            if (initial && !selected) {
              nav.openTable(initial);
              return;
            }
            setBuilder(null);
            setError("");
          }}
          personal={!!activeView?.personal}
          save={configure}
        />
      )}
      {error && !opened && <p role="alert">{error}</p>}
      {!builder && !names.length && !loading && !error && (
        <p>No saved views are available.</p>
      )}
      {loading && <p role="status">Loading views…</p>}
      {page && !builder && !page.needs_repair && (
        <div className="view-tools">
          <div className="view-summary">
            <button
              className="quiet"
              aria-expanded={summaries}
              disabled={busy || opened || loading}
              onClick={() => {
                setLoading(true);
                setChart(undefined);
                setGrouping(undefined);
                setStyle(undefined);
                clearReport();
                opening.current = !summaries;
                setSummaries(!summaries);
              }}
            >
              Summaries
            </button>
            {[
              [
                "filters",
                page.layout.filters.length
                  ? page.layout.filters
                      .map((r) => filterTitle(field(r.field), r))
                      .join(" · ")
                  : "Filter",
              ],
              ["order", group ? "Grouped by " + group.name : "Group"],
              [
                "order",
                page.layout.sorts.length
                  ? page.layout.sorts
                      .map(
                        (s) =>
                          field(s.field).name + (s.descending ? " ↓" : " ↑"),
                      )
                      .join(" · ")
                  : "Sort",
              ],
              [
                "columns",
                page.layout.hidden.length
                  ? page.layout.hidden.length + " hidden"
                  : "Columns",
              ],
            ]
              .filter(
                ([, text]) =>
                  !["Filter", "Group", "Sort", "Columns"].includes(text!),
              )
              .map(([id, text], i) =>
                canEdit && !opened ? (
                  <button
                    key={i}
                    className="quiet"
                    title={text}
                    onClick={() => edit(id)}
                  >
                    {text}
                  </button>
                ) : (
                  <span key={i}>{text}</span>
                ),
              )}
          </div>
          {visible.length > 0 && (
            <div
              role="group"
              aria-label="View display"
              className="view-summary"
            >
              {!source && (
                <details className="vm-temporary">
                  <summary>Customize</summary>
                  {temporary}
                </details>
              )}

              {calendar && (
                <label className="board-select">
                  Date field
                  <select
                    disabled={busy || opened || loading}
                    value={calendar.field}
                    onChange={(e) =>
                      showCalendar({
                        ...calendar,
                        field: e.target.value,
                        agenda: 0,
                      })
                    }
                  >
                    {dates.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {lane && (
                <label className="board-select">
                  Lanes by
                  <select
                    value={lane.id}
                    disabled={busy || opened}
                    onChange={(e) => switchBoard(e.target.value)}
                  >
                    {axes.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {lane && page.board_layouts && (
                <>
                  <button
                    className="quiet"
                    disabled={busy || opened}
                    onClick={() => configureBoard("personal")}
                  >
                    My layout
                  </button>
                  {owner && (
                    <button
                      className="quiet"
                      disabled={busy || opened}
                      onClick={() => configureBoard("shared")}
                    >
                      Shared layout
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {!lane && !calendar && !timeline && !gallery && (
            <>
              <div ref={setFindHost} />
              <GridControls appearance={appearance} view />
            </>
          )}
        </div>
      )}
      {summaries &&
        page &&
        !builder &&
        !page.needs_repair &&
        (page.summaries ? (
          <>
            {page.reports && (
              <SavedReports
                key={report?.id ?? "new"}
                library={page.reports}
                owner={owner}
                disabled={busy || opened || loading}
                selected={report}
                load={loadReport}
                grouping={grouping}
                style={style}
                submit={submitReport}
              />
            )}
            <ReportDrill
              key={selected}
              ws={ws}
              token={token}
              view={selected}
              grouping={grouping}
              onUnauthorized={onUnauthorized}
            >
              <ViewSummaries
                grouping={grouping}
                reportStyle={style}
                setReportStyle={setStyle}
                grouped={page.grouped}
                parents={page.report_parents}
                setGrouping={(next) => {
                  setLoading(true);
                  if (!next) setStyle(undefined);
                  else if (style && next.measure !== grouping?.measure)
                    setStyle({
                      ...style,
                      metric: next.measure ? "sum" : "records",
                    });
                  setGrouping(next);
                }}
                summary={page.summaries}
                chart={chart}
                setChart={setChart}
                board={page.board}
                filter={summaryField}
                setFilter={setSummaryField}
                fields={visible}
                disabled={busy || opened || loading}
              />
            </ReportDrill>
          </>
        ) : (
          !loading && (
            <p role="status">Summaries are unavailable on this server.</p>
          )
        ))}
      {page && lane && settings && (
        <BoardSettings
          page={page}
          fields={visible}
          lane={lane}
          shared={settings === "shared"}
          ws={ws}
          view={selected}
          token={token}
          close={() => configureBoard(null)}
          unauthorized={onUnauthorized}
          saved={(layout) => {
            configureBoard(null);
            setError("");
            setNotice(
              settings === "shared" && page.board_layouts.personal.layout
                ? "Shared layout saved. Your personal layout still applies."
                : "Board layout saved.",
            );
            if (layout && layout.lane !== lane.id) switchBoard(layout.lane);
            setReload((n) => n + 1);
          }}
        />
      )}
      {page && !builder && !page.needs_repair && (
        <div className="data-layout">
          <div className="grid-area">
            {gallery ? (
              <GalleryView
                options={gallery}
                group={visible.find((f) => f.id === page.layout.group)}
                change={setGallery}
                fields={visible}
                rows={page.page.records}
                disabled={busy || opened || loading}
                open={open}
              />
            ) : timeline ? (
              <TimelineView
                page={page}
                state={displayedTimeline ?? timeline}
                fields={visible}
                disabled={busy || opened || loading}
                change={showTimeline}
                open={open}
              />
            ) : calendar ? (
              <CalendarView
                page={page}
                state={displayedCalendar ?? calendar}
                fields={visible}
                disabled={busy || opened || loading}
                change={showCalendar}
                create={(date, trigger) =>
                  beginCreate(undefined, trigger, {
                    field: calendar.field,
                    value: date,
                  })
                }
                schedule={moveRecord}
                open={open}
              />
            ) : lane ? (
              <ViewBoard
                key={JSON.stringify([
                  selected,
                  page.version,
                  page.table_version,
                  lane.id,
                  after,
                  visible.map((f) => [f.id, f.read_only]),
                ])}
                page={page}
                fields={visible}
                lane={lane}
                disabled={busy || opened || loading}
                open={open}
                create={(value, trigger) =>
                  beginCreate(undefined, trigger, { field: lane.id, value })
                }
                move={moveRecord}
                paginate={(pages) => {
                  setLoading(true);
                  setBoard({ view: selected, field: lane.id, pages });
                }}
              />
            ) : (
              <>
                <button
                  type="button"
                  className="skip-grid"
                  onClick={(e) =>
                    e.currentTarget.parentElement
                      ?.querySelector<HTMLElement>(".grid-end")
                      ?.focus()
                  }
                >
                  Skip record grid
                </button>
                <ViewGrid
                  entry={
                    page.can_create
                      ? {
                          fields: page.fields,
                          defaults: page.defaults as CellValues,
                          layout: page.layout,
                          save: async (v) => !!(await save(v, "inline")),
                          expand: (v, t) => {
                            beginCreate(undefined, t);
                            if (Object.keys(v).length) setPrefill(v);
                          },
                        }
                      : undefined
                  }
                  tableVersion={page.table_version}
                  done={(text) => {
                    setNotice(text);
                    setReload((n) => n + 1);
                  }}
                  findHost={findHost}
                  scope={{
                    ws,
                    token,
                    version: page.version,
                    target: { view_id: selected },
                    unauthorized: onUnauthorized,
                    disabled: busy || opened || loading,
                    go(hit) {
                      pendingHit.current = hit;
                      navigate(selected, hit.after ?? undefined);
                    },
                  }}
                  key={
                    selected +
                    ":" +
                    page.version +
                    ":" +
                    after +
                    ":" +
                    visible.map((f) => f.id).join(",")
                  }
                  rows={page.page.records}
                  fields={visible}
                  group={group}
                  open={open}
                  add={page.can_create ? beginCreate : undefined}
                  busy={busy || opened}
                />
                {!page.page.records.length && (
                  <p>No records match this view.</p>
                )}
              </>
            )}
            {!lane && !calendar && !timeline && (
              <div
                className="view-bar grid-end"
                role="group"
                aria-label="View pages"
                tabIndex={-1}
              >
                <span>{page.page.records.length} on this page</span>
                <button
                  className="quiet"
                  disabled={busy || opened || !after}
                  onClick={() => navigate(selected)}
                >
                  First page
                </button>
                <button
                  className="quiet"
                  disabled={busy || opened || !page.page.next_cursor}
                  onClick={() =>
                    navigate(selected, page.page.next_cursor ?? undefined)
                  }
                >
                  Next page
                </button>
              </div>
            )}
          </div>
          {opened && (
            <RecordDrawer
              related={false}
              table={{ id: selected, name: title, fields: visible }}
              record={editing}
              rows={agendaRows(page)}
              busy={busy}
              error={error}
              notice=""
              close={close}
              step={(row) => open(row, undefined, undefined, true)}
            >
              <RecordEditor
                key={editing?.id ?? "new" + entryKey}
                onCancel={close}
                onAnother={
                  creating ? (v) => void save(v, "another") : undefined
                }
                prefill={creating ? prefill : undefined}
                defaults={creating ? seed : undefined}
                layout={page.layout}
                groupSeed={groupSeed}
                contextLabel={
                  lane
                    ? "Board lane"
                    : calendar
                      ? "Calendar date"
                      : "Selected group"
                }
                fields={page.fields}
                record={editing}
                busy={busy}
                canDelete={false}
                canWrite={page.fields.some(
                  (f) =>
                    !f.read_only && !f.source_column && f.kind !== "formula",
                )}
                onReload={() => {
                  if (mayLeave(root.current)) navigate(selected, after);
                }}
                onSave={save}
                onDelete={() => {}}
              />
            </RecordDrawer>
          )}
        </div>
      )}
    </section>
  );
}
