import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ApiError,
  searchGrid,
  type SearchHit,
  type FieldView,
} from "@arcavin/api-client";
import { Button } from "@arcavin/themes/react";

export type SearchScope = {
  ws: string;
  token: string;
  target: { table_id: string } | { view_id: string };
  version: number;
  unauthorized: () => void;
  go: (hit: SearchHit) => void;
  disabled: boolean;
};

// Resolve the hit against newly loaded cells so deleted or inaccessible records
// cannot cause a jump to a different row at the old position.
export function useSearchJump(
  root: RefObject<HTMLElement | null>,
  page: unknown,
  loading: boolean,
  notice: (text: string) => void,
) {
  const pending = useRef<SearchHit | null>(null);
  useEffect(() => {
    if (loading || !pending.current) return;
    const hit = pending.current;
    pending.current = null;
    const cell = root.current?.querySelector<HTMLElement>(
      'td[data-search-cell="' + hit.record_id + ":" + hit.field_id + '"]',
    );
    if (cell) cell.focus();
    else if (page) notice("This match is no longer visible. Search again.");
  }, [page, loading, root, notice]);
  return pending;
}

export function AllPages({
  scope,
  fields,
  query,
  column,
  onClose,
}: {
  scope: SearchScope;
  fields: FieldView[];
  query: string;
  column: string;
  onClose: () => void;
}) {
  const { ws, token, target, version } = scope;
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [more, setMore] = useState<string>();
  const [after, setAfter] = useState<string>();
  const [running, setRunning] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const output = useRef<HTMLDivElement>(null);
  const unauthorized = useRef(scope.unauthorized);
  unauthorized.current = scope.unauthorized;
  const table_id = "table_id" in target ? target.table_id : undefined;
  const view_id = "view_id" in target ? target.view_id : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const seen = new Set<string>();
    let cursor = after;
    setRunning(true);
    setError(false);
    setHits([]);
    setMore(undefined);
    async function scan() {
      try {
        while (!controller.signal.aborted) {
          if (cursor) {
            if (seen.has(cursor)) throw new Error("Repeated cursor");
            seen.add(cursor);
          }
          const result = await searchGrid(
            ws,
            token,
            {
              table_id,
              view_id,
              version,
              query,
              field_id: column || undefined,
              after: cursor,
            },
            AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          );
          if (controller.signal.aborted) return;
          cursor = result.next_cursor ?? undefined;
          if (result.hits.length || !cursor) {
            setHits(result.hits);
            setMore(cursor);
            setRunning(false);
            if (output.current) output.current.scrollTop = 0;
            return;
          }
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        setError(true);
        setRunning(false);
        if (e instanceof ApiError && e.status === 401) unauthorized.current();
      }
    }
    queueMicrotask(() => void scan());
    return () => controller.abort();
  }, [ws, token, table_id, view_id, version, query, column, after, retry]);
  const names = new Map(fields.map((f) => [f.id, f.name]));
  const visible = hits.filter((h) => names.has(h.field_id));
  return (
    <section className="search-pages" aria-label="All pages">
      <div className="search-actions">
        <strong>All pages</strong>
        <span role="status">
          {running
            ? "Searching…"
            : error
              ? "Search interrupted. Check access or reload."
              : visible.length
                ? visible.length +
                  " matching record" +
                  (visible.length === 1 ? "" : "s") +
                  " in this batch"
                : after
                  ? "No more matches"
                  : "No matches"}
        </span>
        {more && (
          <Button kind="quiet" onClick={() => setAfter(more)}>
            Next results
          </Button>
        )}
        {!running && (after || error) && (
          <Button
            kind="quiet"
            onClick={() => {
              setAfter(undefined);
              setRetry((n) => n + 1);
            }}
          >
            Start over
          </Button>
        )}
        <Button kind="quiet" onClick={onClose}>
          {running ? "Cancel search" : "This page only"}
        </Button>
      </div>
      <div ref={output} className="search-hits">
        {visible.map((hit) => (
          <button
            key={hit.record_id}
            className="quiet"
            disabled={scope.disabled}
            onClick={() => scope.go(hit)}
          >
            <strong>{names.get(hit.field_id)}</strong>
            <span>{hit.excerpt}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
