import { RecordAction, writable } from "./RecordActions";
import { useState, useEffect, useRef } from "react";
import {
  ApiError,
  getRelationshipGraph,
  getTable,
  getPermissions,
  queryRelatedRecords,
  type FieldView,
  type RecordPage,
  type RelationshipGraph,
} from "@arcavin/api-client";
import { recordLabel } from "../relationships/common";
import { formatted } from "../tables/FieldValues";
import type { DraftSource } from "./Drafts";
import type { PageLayout } from "./layout";
import "./collections.css";

type Link = NonNullable<PageLayout["collections"]>[number];
type Path = Link & {
  native: boolean;
  foreign?: string | null;
  label: string;
  target: string;
  from: string;
  to: string;
};
type Graph = { paths: Path[]; error: boolean };
export type Context = {
  source: DraftSource;
  root: string;
  fields: FieldView[];
  graph?: Graph;
  allowCreate?: boolean;
};
const key = (link: Link) =>
  link.relationship_id + (link.children ? ":children" : ":parent");

function paths(graph: RelationshipGraph, root: string, fields: FieldView[]) {
  const names = new Map(graph.occurrences.map((o) => [o.id, o.name]));
  return graph.relationships.flatMap((r) => {
    if (
      (r.parent_table === root &&
        r.mirror_parent_field &&
        !fields.some((f) => f.id === r.mirror_parent_field)) ||
      (r.child_table === root &&
        r.mirror_child_field &&
        !fields.some((f) => f.id === r.mirror_child_field)) ||
      (r.child_table === root &&
        r.child_field &&
        !fields.some((f) => f.id === r.child_field))
    )
      return [];
    return [true, false].map((children) => {
      const from = children ? r.parent_table : r.child_table;
      const target = children ? r.child_table : r.parent_table;
      const origin = names.get(
        children ? r.parent_occurrence : r.child_occurrence,
      );
      const to =
        names.get(children ? r.child_occurrence : r.parent_occurrence) ??
        "Related";
      return {
        relationship_id: r.id,
        children,
        native: r.kind === "native",
        foreign: r.child_field,
        from,
        target,
        to,
        label:
          r.name +
          " · " +
          origin +
          " → " +
          to +
          " (" +
          (children ? "children" : "parent") +
          ")",
      };
    });
  });
}

export function useCollections(
  source: DraftSource,
  root: string,
  fields: FieldView[],
  enabled: boolean,
): Context {
  const [graph, setGraph] = useState<RelationshipGraph | null>();
  const { ws, token } = source;
  const unauthorized = useRef(source.unauthorized);
  unauthorized.current = source.unauthorized;
  useEffect(() => {
    if (!enabled) {
      setGraph(undefined);
      return;
    }
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await getRelationshipGraph(ws, token);
        if (live) setGraph(next);
      } catch (e) {
        if (!live) return;
        setGraph(null);
        if (e instanceof ApiError && e.status === 401) unauthorized.current();
      } finally {
        if (live) timer = setTimeout(refresh, 7000);
      }
    }
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ws, token, enabled]);
  return {
    source,
    root,
    fields,
    graph:
      graph === undefined
        ? undefined
        : { paths: graph ? paths(graph, root, fields) : [], error: !graph },
  };
}

export function CollectionPicker({
  context,
  page,
  change,
}: {
  context: Context;
  page: PageLayout;
  change: (page: PageLayout) => void;
}) {
  const links = page.collections ?? [];
  const options =
    context.graph?.paths.filter((r) => r.from === context.root) ?? [];
  function update(next: Link[]) {
    change({ ...page, collections: next.length ? next : undefined });
  }
  return (
    <div className="linked-picker">
      <h3>Linked collections</h3>
      {links.map((link, i) => (
        <div key={key(link)}>
          <span>
            {options.find((p) => key(p) === key(link))?.label ??
              "Unavailable path"}
          </span>
          <button
            className="quiet"
            aria-label={"Remove collection " + (i + 1)}
            onClick={() => update(links.filter((_, n) => n !== i))}
          >
            ×
          </button>
        </div>
      ))}
      {!context.graph ? (
        <p>Loading paths…</p>
      ) : context.graph.error ? (
        <p>Unable to load relationship paths.</p>
      ) : options.length === 0 ? (
        <p>
          No accessible paths from this table. Both tables need read access.
        </p>
      ) : (
        <label>
          Add collection
          <select
            value=""
            disabled={
              links.length >= 8 ||
              (links.length === options.length &&
                options.every((o) => links.some((l) => key(l) === key(o))))
            }
            onChange={(e) => {
              const path = options.find((o) => key(o) === e.target.value);
              if (path)
                update([
                  ...links,
                  {
                    relationship_id: path.relationship_id,
                    children: path.children,
                  },
                ]);
            }}
          >
            <option disabled value="">
              Choose a relationship
            </option>
            {options.map((o) => (
              <option
                key={key(o)}
                value={key(o)}
                disabled={links.some((l) => key(l) === key(o))}
              >
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function Collections({
  context,
  record,
  parentLabel,
  present,
  links,
}: {
  context: Context;
  record: string;
  parentLabel: string;
  present: boolean;
  links: Link[];
}) {
  if (!context.graph) return <p role="status">Loading paths…</p>;
  return (
    <>
      {links.map((link) => {
        const path = context.graph?.paths.find(
          (p) => p.from === context.root && key(p) === key(link),
        );
        return (
          <section
            className="linked-list"
            key={record + key(link)}
            aria-label={path?.label ?? "Unavailable collection"}
          >
            {path ? (
              <LinkedList
                context={context}
                path={path}
                record={record}
                depth={1}
                parentLabel={parentLabel}
                present={present}
              />
            ) : (
              <p>
                Collection unavailable. Check the relationship and table access.
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}

function LinkedList({
  context,
  path,
  record,
  parentLabel,
  present,
  depth,
}: {
  context: Context;
  path: Path;
  record: string;
  parentLabel: string;
  present: boolean;
  depth: number;
}) {
  const [data, setData] = useState<{
    fields: FieldView[];
    page: RecordPage;
    create: boolean;
  }>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [after, setAfter] = useState<string>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [next, setNext] = useState("");
  const { ws, token } = context.source;
  const unauthorized = useRef(context.source.unauthorized);
  unauthorized.current = context.source.unauthorized;
  const { relationship_id, children, target } = path;
  const allowCreate = !!context.allowCreate && children && present;
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const explore = useRef<HTMLSelectElement>(null);
  const focusId = useRef("");
  useEffect(() => {
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const [table, page] = await Promise.all([
          getTable(ws, target, token),
          queryRelatedRecords(
            ws,
            relationship_id,
            {
              direction: children ? "children" : "parent",
              record_id: record,
              after,
              limit: 25,
            },
            token,
          ),
        ]);
        if (!live) return;
        let create =
          allowCreate && !table.mirror && table.fields.some(writable);
        if (create && path.native)
          create = table.fields.some(
            (f) => f.id === path.foreign && writable(f),
          );
        if (create && !path.native) {
          try {
            create = (await getPermissions(ws, path.from, token)).write;
          } catch (e) {
            if (e instanceof ApiError && e.status === 401) throw e;
            create = false;
          }
        }
        if (!live) return;
        setData({ fields: table.fields, page, create });
        setError(false);
        setSelected((old) =>
          page.records.some((r) => r.id === old) ? old : "",
        );
      } catch (e) {
        if (!live) return;
        setData(undefined);
        setSelected("");
        setNext("");
        setError(true);
        if (e instanceof ApiError && e.status === 401) unauthorized.current();
      } finally {
        if (live) timer = setTimeout(load, 7000);
      }
    }
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    ws,
    token,
    target,
    relationship_id,
    children,
    record,
    after,
    retry,
    allowCreate,
    path.native,
    path.from,
    path.foreign,
  ]);
  function navigate(cursor?: string) {
    setSelected("");
    setNext("");
    setQuery("");
    setData(undefined);
    setAfter(cursor);
  }
  const fields =
    target === context.root
      ? (data?.fields.filter((f) =>
          context.fields.some((v) => v.id === f.id),
        ) ?? [])
      : (data?.fields ?? []);
  const rows = data?.page.records ?? [];
  const active = rows.find((r) => r.id === selected);
  const options = context.graph?.paths.filter((p) => p.from === target) ?? [];
  const hop = options.find((p) => key(p) === next);
  const matches = rows.filter((row) =>
    recordLabel({ fields }, row)
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <div className="linked-level">
      <h4>{path.label}</h4>
      {error ? (
        <p role="alert">
          Linked records unavailable.{" "}
          <button
            className="quiet"
            onClick={() => {
              setError(false);
              setRetry((n) => n + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading linked records…</p>
      ) : active ? (
        <>
          <button
            ref={back}
            className="quiet"
            onClick={() => {
              setSelected("");
              setNext("");
              requestAnimationFrame(() => trigger.current?.focus());
            }}
          >
            ← Back to {path.to}
          </button>
          <h5 aria-live="polite">{recordLabel({ fields }, active)}</h5>
          {active.source?.present === false && <p>Absent at source</p>}
          {hop ? (
            <>
              <button
                className="quiet"
                onClick={() => {
                  setNext("");
                  requestAnimationFrame(() => explore.current?.focus());
                }}
              >
                Return to details
              </button>
              <LinkedList
                key={key(hop) + active.id}
                context={context}
                record={active.id}
                parentLabel={recordLabel({ fields }, active)}
                present={active.source?.present !== false}
                path={hop}
                depth={depth + 1}
              />
            </>
          ) : (
            <>
              <dl>
                {fields.map((f) => (
                  <div key={f.id}>
                    <dt>{f.name}</dt>
                    <dd>
                      {active.formula_errors?.[f.id] ??
                        formatted(f, active.values[f.id])}
                    </dd>
                  </div>
                ))}
              </dl>
              {options.length > 0 && depth < 6 && (
                <label>
                  Explore from {path.to}
                  <select
                    ref={explore}
                    value=""
                    onChange={(e) => setNext(e.target.value)}
                  >
                    <option disabled value="">
                      Choose a relationship
                    </option>
                    {options.map((o) => (
                      <option key={key(o)} value={key(o)}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {depth === 6 && (
                <p>Return to an earlier record to explore another path.</p>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {allowCreate &&
            data.create &&
            fields.some((f) => writable(f) && f.id !== path.foreign) && (
              <RecordAction
                kind="child"
                relationship={relationship_id}
                parent={record}
                fields={fields.filter(
                  (f) => writable(f) && f.id !== path.foreign,
                )}
                label={"Add linked record"}
                description={path.to + " · Linked to " + parentLabel}
                source={context.source}
                saved={() => {
                  setAfter(undefined);
                  setQuery("");
                  setRetry((n) => n + 1);
                }}
              />
            )}
          {rows.length > 0 && children && (
            <label>
              Filter this page
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {!matches.length && (
            <p>
              {rows.length
                ? "No matching labels."
                : "No linked records on this page."}
            </p>
          )}
          {matches.map((row) => (
            <button
              className="linked-entry"
              key={row.id}
              ref={focusId.current === row.id ? trigger : undefined}
              onClick={() => {
                focusId.current = row.id;
                setSelected(row.id);
                requestAnimationFrame(() => back.current?.focus());
                setNext("");
              }}
            >
              {recordLabel({ fields }, row)}
              {row.source?.present === false ? " · Absent at source" : ""}
              <span aria-hidden="true">›</span>
            </button>
          ))}
          {(after || data.page.next_cursor) && (
            <div>
              <button
                className="quiet"
                disabled={!after}
                onClick={() => navigate()}
              >
                First linked page
              </button>
              <button
                className="quiet"
                disabled={!data.page.next_cursor}
                onClick={() => navigate(data.page.next_cursor ?? undefined)}
              >
                Next linked page
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
