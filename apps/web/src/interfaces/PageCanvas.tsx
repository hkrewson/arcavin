import { DashboardActions, useDashboardSnapshot } from "./DashboardExport";
import { LinkedFilters, useLinks } from "./LinkedFilters";
import { Dashboard } from "./Dashboard";
import { VisualRecords, type Display } from "./VisualCollection";
import { agendaRows } from "../CalendarView";
import { Summaries } from "./Summaries";
import { ViewActions, RecordAction, writable } from "./RecordActions";
import { Collections, type Context } from "./Collections";
import { useEffect, useRef, useState } from "react";
import type { FieldView, RecordView, ViewPage } from "@arcavin/api-client";
import { formatted } from "../tables/FieldValues";
import type { Layout } from "./layout";

function value(row: RecordView, field: FieldView) {
  const error = row.formula_errors?.[field.id];
  return error
    ? error.replaceAll("_", " ")
    : formatted(field, row.values[field.id]);
}

export function PageCanvas({
  display,
  changeDisplay,
  pending,
  suspended,
  view,
  refresh,
  context,
  layout,
  onEditSection,
  fields,
  rows,
  editing,
}: {
  display: Display | undefined;
  changeDisplay: (d: Display) => void;
  pending: boolean;
  suspended: boolean;
  view: ViewPage;
  refresh: () => void;
  layout: Layout;
  context: Context;
  onEditSection: (index: number) => void;
  fields: FieldView[];
  rows: RecordView[];
  editing: boolean;
}) {
  const links = useLinks();
  const reporting =
    !suspended &&
    !links.pending &&
    !!(layout.panels?.length || layout.summaries?.length);
  const snapshot = useDashboardSnapshot(
    { source: context.source, view, layout },
    reporting,
  );
  const canvas = useRef<HTMLDivElement>(null);
  const previousFilters = useRef(links.filters);
  useEffect(() => {
    if (links.pending || previousFilters.current === links.filters) return;
    previousFilters.current = links.filters;
    if (document.activeElement === document.body) {
      canvas.current?.querySelector<HTMLElement>(".linked-filters")?.focus();
    }
  }, [links.pending, links.filters]);
  const panel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState("fit");
  const { title, details, mode, page } = layout;
  const byId = new Map(fields.map((f) => [f.id, f]));
  const heading = byId.get(title)!;
  const candidates = view.calendar ? agendaRows(view) : rows;
  const active = candidates.find((row) => row.id === selected) ?? candidates[0];
  const collection = useRef<HTMLDivElement>(null);
  function selectRecord(row: RecordView) {
    setSelected(row.id);
    if (!editing && panel.current) {
      panel.current.focus({ preventScroll: true });
      panel.current.scrollIntoView({ block: "nearest" });
    }
  }
  function values(row: RecordView, ids: string[], columns?: number) {
    return (
      <dl data-columns={columns}>
        {ids.map((id) => {
          const field = byId.get(id)!;
          return (
            <div key={id}>
              <dt>{field.name}</dt>
              <dd>{value(row, field)}</dd>
            </div>
          );
        })}
      </dl>
    );
  }
  if (links.pending) return <p role="status">Updating dashboard…</p>;
  return (
    <div className="pb-canvas" ref={canvas}>
      {layout.visual && !page && active && (
        <p aria-live="polite">Selected record · {value(active, heading)}</p>
      )}
      {!editing && !pending && (
        <ViewActions
          source={context.source}
          view={view}
          fields={fields}
          selected={page || layout.visual ? active : undefined}
          refresh={refresh}
        />
      )}
      {editing && (
        <div className="pb-previews" role="group" aria-label="Preview width">
          <strong>Preview</strong>
          {["fit", "tablet", "phone"].map((size) => (
            <button
              key={size}
              aria-pressed={preview === size}
              onClick={() => setPreview(size)}
            >
              {size === "fit" ? "Fit" : size === "tablet" ? "Tablet" : "Phone"}
            </button>
          ))}
        </div>
      )}
      <div className="pb-viewport" data-size={editing ? preview : "fit"}>
        {reporting &&
          (!snapshot ? (
            <p role="status">Loading dashboard…</p>
          ) : snapshot.data ? (
            <DashboardActions
              view={view}
              layout={layout}
              source={context.source}
              snapshot={snapshot.data}
            />
          ) : (
            <p role="alert">
              Dashboard unavailable. Check fields and access. Retrying on
              refresh.
            </p>
          ))}
        {!suspended && (!!layout.panels?.length || !!links.filters.length) && (
          <LinkedFilters
            fields={fields}
            excluded={
              !layout.panels?.some(
                (p) => !p.config.series && !p.config.parent_relationship,
              )
            }
          />
        )}
        {snapshot?.data && !!layout.summaries?.length && (
          <Summaries
            blocks={layout.summaries}
            fields={fields}
            results={snapshot.data.summaries}
          />
        )}
        {snapshot?.data && !!layout.panels?.length && (
          <Dashboard
            source={context.source}
            fields={fields}
            results={snapshot.data.charts}
            panels={layout.panels}
          />
        )}
        <div className="pb-page" data-position={page?.position}>
          <div className="pb-collection" ref={collection}>
            {layout.visual ? (
              <VisualRecords
                activeRecord={active?.id ?? ""}
                fields={fields}
                layout={layout}
                page={view}
                disabled={pending || suspended}
                display={display}
                change={changeDisplay}
                open={selectRecord}
              />
            ) : rows.length === 0 ? (
              <p>No records match this view.</p>
            ) : (
              <ul
                className="if-records"
                data-mode={mode}
                aria-label="Interface records"
              >
                {rows.map((row) => {
                  const label = value(row, heading) || "Untitled";
                  return (
                    <li
                      key={row.id}
                      data-selected={page && active?.id === row.id}
                    >
                      <h3>
                        {page ? (
                          <button
                            aria-pressed={active?.id === row.id}
                            ref={active?.id === row.id ? trigger : undefined}
                            onClick={() => {
                              setSelected(row.id);
                              if (
                                !editing &&
                                panel.current &&
                                (panel.current.getBoundingClientRect().top >
                                  window.innerHeight - 100 ||
                                  panel.current.getBoundingClientRect().bottom <
                                    0)
                              ) {
                                panel.current.focus({ preventScroll: true });
                                panel.current.scrollIntoView({
                                  block: "start",
                                });
                              }
                            }}
                          >
                            {label}
                          </button>
                        ) : (
                          label
                        )}
                      </h3>
                      {details.length > 0 && values(row, details)}
                      {!editing &&
                        !page &&
                        fields.some(writable) &&
                        row.source?.present !== false && (
                          <RecordAction
                            kind="edit"
                            record={row}
                            source={context.source}
                            fields={fields.filter(writable)}
                            label="Edit record"
                            description={label}
                            saved={refresh}
                            refresh={refresh}
                          />
                        )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {page && (
            <section
              ref={panel}
              tabIndex={-1}
              className="pb-detail"
              aria-label="Record details"
            >
              <div className="pb-title">
                <span>Selected record</span>
                <h3 aria-live="polite">
                  {active
                    ? value(active, heading) || "Untitled"
                    : "No record selected"}
                </h3>
              </div>
              {page.sections.map((section, i) =>
                section.fields.length || editing ? (
                  <section key={i}>
                    <h4>
                      {section.heading.trim() || "Section " + (i + 1)}
                      {editing && (
                        <button
                          className="pb-edit"
                          aria-label={"Edit section " + (i + 1)}
                          onClick={() => onEditSection(i)}
                        >
                          Edit
                        </button>
                      )}
                    </h4>
                    {section.fields.length ? (
                      active ? (
                        values(active, section.fields, section.columns)
                      ) : (
                        <p>No values to display.</p>
                      )
                    ) : (
                      <p>Move fields into this section to display them here.</p>
                    )}
                  </section>
                ) : null,
              )}
              {active && page.collections?.length ? (
                <Collections
                  context={context}
                  record={active.id}
                  parentLabel={String(value(active, heading) || "Untitled")}
                  present={active.source?.present !== false}
                  links={page.collections}
                />
              ) : null}
              {!editing && active && (
                <button
                  className="quiet pb-back"
                  onClick={() => {
                    const back = layout.visual
                      ? collection.current?.querySelector<HTMLElement>(
                          ".board-open[aria-pressed=true],.cal-open[aria-pressed=true],.tl-row[aria-pressed=true],.gallery-card[aria-pressed=true]",
                        )
                      : trigger.current;
                    back?.focus();
                    back?.scrollIntoView({ block: "center" });
                  }}
                >
                  Back to records
                </button>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
