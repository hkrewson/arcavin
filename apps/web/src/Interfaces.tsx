import { Links } from "./interfaces/LinkedFilters";
import { DashboardPicker } from "./interfaces/Dashboard";
import {
  VisualPicker,
  initialDisplay,
  period,
  type Display,
} from "./interfaces/VisualCollection";
import { PublishingPanel } from "./interfaces/Publishing";
import { SummaryPicker } from "./interfaces/Summaries";
import { writable } from "./interfaces/RecordActions";
import { useCollections, CollectionPicker } from "./interfaces/Collections";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  listViews,
  interfaceDrafts,
  type LinkedFilter,
  type InterfaceVersion,
  openView,
  type ViewPage,
  type ViewName,
  type FieldView,
} from "@arcavin/api-client";
import { useDrafts, type DraftSource } from "./interfaces/Drafts";
import { mayLeave } from "./tables/RecordDrawer";
import { PageCanvas } from "./interfaces/PageCanvas";
import { PageBuilder } from "./interfaces/PageBuilder";
import { resolveLayout, type Layout } from "./interfaces/layout";
import "./interfaces/layout.css";

type Props = {
  canPublish: boolean;
  ws: string;
  principal: string;
  token: string;
  onAccessChange: () => void;
  onUnauthorized: () => void;
  showViews: () => void;
};

export function Interfaces({
  canPublish,
  ws,
  principal,
  token,
  onAccessChange,
  onUnauthorized,
  showViews,
}: Props) {
  const [views, setViews] = useState<ViewName[]>();
  const [source, setSource] = useState("");
  const [releases, setReleases] = useState<InterfaceVersion[]>([]);
  const [verified, setVerified] = useState<string>();
  const [publication, selectPublication] = useState("");
  const [display, setDisplay] = useState<Display>();
  const [loaded, setLoaded] = useState<Display>();
  const [filters, setFilters] = useState<LinkedFilter[]>([]);
  const [applied, setApplied] = useState(filters);
  const [picking, pick] = useState(false);
  function changeFilters(next: LinkedFilter[]) {
    if (!mayLeave(document)) return;
    pick(false);
    setCursor(undefined);
    setDisplay((d) =>
      d?.kind === "board"
        ? { kind: "board", field: d.field }
        : d?.kind === "calendar"
          ? { ...d, state: { ...d.state, agenda: 0 } }
          : d?.kind === "timeline"
            ? { ...d, state: { ...d.state, page: 0 } }
            : undefined,
    );
    setFilters(next);
  }
  const [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<ViewPage>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const list = await listViews(ws, token);
        if (!active) return;
        setViews(list);
        if (!source) {
          if (list[0]) setSource(list[0].id);
          setError("");
          return;
        }
        if (!list.some((view) => view.id === source)) {
          onAccessChange();
          setPage(undefined);
          setReleases([]);
          setError(
            "This view is no longer available. Choose another saved view.",
          );
          return;
        }
        // Only commit refreshed records alongside a current audience check.
        const published = await interfaceDrafts(ws, token, source)
          .published()
          .catch((e) => {
            if (e instanceof ApiError && e.status === 401) throw e;
            return [];
          });
        if (!active) return;
        const release = published.find(
          (item) => item.id === publication && item.layout,
        );
        if (publication && !release) {
          onAccessChange();
          setReleases(published.filter((item) => item.layout));
          setVerified(undefined);
          setError("");
          return;
        }
        const result = await openView(
          ws,
          token,
          source,
          display ? undefined : cursor,
          display?.kind === "board" ? display : undefined,
          period(display),
          false,
          undefined,
          undefined,
          filters,
          release ? { id: release.id, version: release.version } : undefined,
        );
        if (active) {
          setReleases(published.filter((item) => item.layout));
          setVerified(publication);
          setApplied(filters);
          setLoaded(display);
          setPage(result);
          setError("");
        }
      } catch (e) {
        if (!active) return;
        // Preserve the mounted editor through a transient outage, but clear
        // record values immediately. Access failures discard the whole view.
        if (!(e instanceof ApiError) || e.status >= 500 || e.status === 0) {
          setPage(
            (old) =>
              old && { ...old, page: { records: [], next_cursor: null } },
          );
          setError("Connection interrupted. Reconnect to resume editing.");
          return;
        }
        if ([403, 404].includes(e.status)) onAccessChange();
        if (publication && [403, 404, 409].includes(e.status)) {
          setReleases((items) =>
            items.filter((item) => item.id !== publication),
          );
          setVerified(undefined);
          return;
        }
        setPage(undefined);
        setReleases([]);
        if (e.status === 401) {
          unauthorized.current();
          return;
        }
        setError("Unable to open this view. Check your access and connection.");
      } finally {
        if (active) timer = setTimeout(refresh, 7000);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [source, cursor, ws, token, retry, display, filters, publication]);

  function navigate(id: string, after?: string) {
    if (id !== source) {
      if (!mayLeave(document)) return;
      setDisplay(undefined);
      setLoaded(undefined);
      setFilters([]);
      pick(false);
      selectPublication("");
      setPage(undefined);
    }
    if (id !== source || !page) setError("");
    setCursor(after);
    setSource(id);
    setRetry((x) => x + 1);
  }
  const fields =
    page?.fields.filter((f) => !page.layout.hidden.includes(f.id)) ?? [];
  const selectedRelease = releases.find((item) => item.id === publication);
  const selected = views?.find((v) => v.id === source);
  return (
    <section className="interfaces" aria-label="Interface builder">
      <div className="if-tools">
        {views?.length ? (
          <label>
            Source view
            <select
              value={selected?.id ?? ""}
              onChange={(e) => navigate(e.target.value)}
            >
              {!selected && (
                <option value="" disabled>
                  Choose a view
                </option>
              )}
              {views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          className="quiet"
          onClick={() => {
            if (mayLeave(document)) showViews();
          }}
        >
          Go to Views
        </button>
        {page && (
          <span>
            {fields.some(writable) ? "Record actions available" : "Read only"}
          </span>
        )}
      </div>
      {error && (
        <div role="alert">
          {error}{" "}
          {!!filters.length && (
            <button onClick={() => changeFilters([])}>Reset filters</button>
          )}
          <button
            className="quiet"
            onClick={() => {
              setDisplay(undefined);
              navigate(source);
            }}
          >
            Retry from start
          </button>
        </div>
      )}
      {(!error || page) &&
        (views?.length === 0 ? (
          <p>
            Create a saved view or request access to one to start designing an
            interface.
          </p>
        ) : !page ? (
          <p role="status">Loading interface…</p>
        ) : page.needs_repair ? (
          <p role="alert">Repair this source in Views before using it here.</p>
        ) : !fields.length ? (
          <p>This view has no visible fields.</p>
        ) : (
          <Links.Provider
            value={{
              filters,
              change: changeFilters,
              pick,
              picking,
              pending: applied !== filters || verified !== publication,
              publication: selectedRelease
                ? { id: selectedRelease.id, version: selectedRelease.version }
                : undefined,
              revoke: () => {
                if (publication) {
                  onAccessChange();
                  setReleases((items) =>
                    items.filter((item) => item.id !== publication),
                  );
                  setVerified(undefined);
                }
              },
            }}
          >
            <Directory
              releases={releases}
              publication={publication}
              selectPublication={(id) => {
                setCursor(undefined);
                selectPublication(id);
                if (filters.length) changeFilters([]);
                else pick(false);
              }}
              display={display}
              loaded={loaded}
              setDisplay={setDisplay}
              canPublish={canPublish}
              refresh={() => setRetry((x) => x + 1)}
              suspended={Boolean(error)}
              key={JSON.stringify([source, fields.map((f) => f.id)])}
              source={{ ws, token, view: source, unauthorized: onUnauthorized }}
              storageKey={`arcavin.interface.v1.${ws}.${principal}.${source}`}
              fields={fields}
              page={page}
              name={selected?.name ?? ""}
            />
          </Links.Provider>
        ))}
      {verified === publication &&
        applied === filters &&
        !display &&
        (cursor || page?.page.next_cursor) && (
          <div className="if-tools">
            <button
              className="quiet"
              disabled={!cursor}
              onClick={() => {
                setDisplay(undefined);
                navigate(source);
              }}
            >
              First page
            </button>
            <button
              className="quiet"
              disabled={!page?.page.next_cursor}
              onClick={() =>
                navigate(source, page?.page.next_cursor ?? undefined)
              }
            >
              Next page
            </button>
          </div>
        )}
    </section>
  );
}

function Directory({
  releases,
  publication,
  selectPublication,
  display,
  loaded,
  setDisplay,
  canPublish,
  refresh,
  suspended,
  source,
  storageKey,
  fields,
  page,
  name,
}: {
  releases: InterfaceVersion[];
  publication: string;
  selectPublication: (id: string) => void;
  display: Display | undefined;
  loaded: Display | undefined;
  setDisplay: (next: Display | undefined) => void;
  canPublish: boolean;
  refresh: () => void;
  suspended: boolean;
  source: DraftSource;
  storageKey: string;
  fields: FieldView[];
  page: ViewPage;
  name: string;
}) {
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return resolveLayout(
        JSON.parse(localStorage.getItem(storageKey) ?? "null"),
        fields,
      );
    } catch {
      return resolveLayout(null, fields);
    }
  });
  const [editing, setEditing] = useState(false);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const drafts = useDrafts(source, resolveLayout(layout, fields));
  const shared = {
    selected: publication,
    select: selectPublication,
    items: releases,
    item: releases.find((item) => item.id === publication),
  };
  const current = resolveLayout(
    shared.selected ? shared.item?.layout : (drafts.edit?.layout ?? layout),
    fields,
  );
  const { title, details, mode, visual } = current;
  const visualKey = JSON.stringify(visual);
  useEffect(() => {
    setDisplay(initialDisplay(visual ?? undefined, fields));
  }, [visualKey, setDisplay]);
  const ready =
    visual?.kind === "board"
      ? loaded?.kind === "board" && loaded.field === visual.lane
      : visual?.kind === "calendar"
        ? loaded?.kind === "calendar" && loaded.state.field === visual.date
        : visual?.kind === "timeline"
          ? loaded?.kind === "timeline" &&
            loaded.state.from === visual.start &&
            loaded.state.finish === (visual.finish ?? "")
          : !loaded;
  const context = useCollections(
    source,
    page.table_id,
    fields,
    !!current.page && (editing || !!current.page.collections?.length),
  );

  function change(next: Layout) {
    if (drafts.busy || shared.selected) return;
    if (drafts.edit) {
      drafts.change(next);
      return;
    }
    setLayout(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setNotice("Layout saved in this browser.");
    } catch {
      setNotice("Browser storage unavailable. Changes are temporary.");
    }
  }
  return (
    <div className="if-directory" hidden={suspended}>
      <div className="if-tools">
        <h2>{name}</h2>
        <span>{page.page.records.length} on this page</span>
        <button
          className="primary"
          disabled={!!shared.selected}
          aria-expanded={editing}
          aria-controls="if-design"
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Done" : "Customize"}
        </button>
      </div>
      {(shared.items.length > 0 || shared.selected) && (
        <div className="if-tools">
          <label>
            Published interface
            <select
              value={shared.selected}
              disabled={drafts.dirty || drafts.busy}
              onChange={(e) => {
                if (!mayLeave(document)) return;
                setEditing(false);
                shared.select(e.target.value);
              }}
            >
              <option value="">Personal layouts</option>
              {shared.selected && !shared.item && (
                <option value={shared.selected}>Unavailable</option>
              )}
              {shared.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · v{item.version}
                </option>
              ))}
            </select>
          </label>
          {shared.selected && (
            <span>Published layout · Record permissions still apply</span>
          )}
        </div>
      )}
      {!shared.selected && drafts.controls}
      {!shared.selected &&
        canPublish &&
        !drafts.edit &&
        drafts.unavailable.length > 0 && (
          <details>
            <summary>Manage drafts with unavailable fields</summary>
            {drafts.unavailable.map((draft) => (
              <div key={draft.id}>
                <strong>{draft.name}</strong>
                <PublishingPanel
                  source={source}
                  draft={draft}
                  blocked={true}
                  refresh={refresh}
                />
              </div>
            ))}
          </details>
        )}
      {!shared.selected && canPublish && drafts.edit && (
        <PublishingPanel
          key={drafts.edit.base.id + ":" + drafts.edit.base.version}
          source={source}
          draft={drafts.edit.base}
          blocked={drafts.busy || drafts.dirty}
          refresh={refresh}
        />
      )}
      {shared.selected && !shared.item ? (
        <p role="alert">
          This publication is unavailable. Check your access or return to
          personal layouts.
        </p>
      ) : (
        <div className="if-body" data-edit={editing}>
          <aside
            inert={drafts.busy}
            id="if-design"
            hidden={!editing}
            aria-label="Layout settings"
          >
            {editing && !suspended && (
              <DashboardPicker
                snapshot={page}
                source={source}
                fields={fields}
                panels={current.panels ?? []}
                change={(panels) => change({ ...current, panels })}
              />
            )}
            <h3>Record collection</h3>

            <div className="if-modes">
              {(["cards", "list"] as const).map((m) => (
                <button
                  className="quiet"
                  key={m}
                  aria-pressed={!visual && m === mode}
                  onClick={() => change({ ...current, visual: null, mode: m })}
                >
                  {m === "cards" ? "Cards" : "List"}
                </button>
              ))}
              <VisualPicker
                fields={fields}
                visual={visual ?? undefined}
                change={(next) => change({ ...current, visual: next })}
              />
            </div>
            {visual && (
              <p>
                Select a record to inspect details. Record changes use
                authorized forms outside the builder.
              </p>
            )}
            <label>
              Record title
              <select
                value={title}
                onChange={(e) => {
                  const next = e.target.value;
                  change({
                    ...current,
                    title: next,
                    details: details.includes(next)
                      ? details.map((id) => (id === next ? title : id))
                      : [title, ...details],
                  });
                }}
              >
                {fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend>Detail fields</legend>
              {fields
                .filter((f) => f.id !== title)
                .map((f) => (
                  <label key={f.id}>
                    <input
                      type="checkbox"
                      checked={details.includes(f.id)}
                      onChange={(e) =>
                        change({
                          ...current,
                          details: e.target.checked
                            ? [...details, f.id]
                            : details.filter((id) => id !== f.id),
                        })
                      }
                    />
                    {f.name}
                  </label>
                ))}
              {fields.length === 1 && (
                <p>Only the title field is visible in this view.</p>
              )}
            </fieldset>
            {current.page && (
              <CollectionPicker
                page={current.page}
                context={context}
                change={(page) => change({ ...current, page })}
              />
            )}
            <SummaryPicker
              blocks={current.summaries ?? []}
              fields={fields}
              change={(summaries) => change({ ...current, summaries })}
            />
            <PageBuilder
              index={sectionIndex}
              setIndex={setSectionIndex}
              page={current.page}
              fields={fields}
              onChange={(page) => change({ ...current, page })}
            />
            <button
              className="quiet"
              onClick={() => change(resolveLayout(null, fields))}
            >
              Reset layout
            </button>
            <p role="status">
              {drafts.edit
                ? "Save a version to keep your changes."
                : notice || "Changes save automatically in this browser."}
            </p>
          </aside>
          {ready ? (
            <PageCanvas
              display={loaded}
              changeDisplay={setDisplay}
              pending={display !== loaded}
              key={shared.selected + ":" + (shared.item?.version ?? "")}
              suspended={suspended}
              view={page}
              refresh={refresh}
              context={{ ...context, allowCreate: !editing && !suspended }}
              onEditSection={(index) => {
                setSectionIndex(index);
                requestAnimationFrame(() =>
                  document.getElementById("pb-heading")?.focus(),
                );
              }}
              fields={fields}
              rows={page.page.records}
              layout={current}
              editing={editing}
            />
          ) : (
            <p role="status">Loading collection…</p>
          )}
        </div>
      )}
    </div>
  );
}
