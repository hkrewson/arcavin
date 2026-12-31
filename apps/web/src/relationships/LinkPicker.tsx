import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  linkCandidates,
  type LinkCandidate,
} from "@arcavin/api-client";
import "./picker.css";

export function LinkPicker({
  ws,
  token,
  relationship,
  record,
  children,
  busy,
  cancel,
  commit,
  denied,
}: {
  ws: string;
  token: string;
  relationship: string;
  record: string;
  children: boolean;
  busy: boolean;
  cancel: () => void;
  commit: (items: LinkCandidate[]) => void;
  denied: (e: ApiError) => void;
}) {
  const [query, setQuery] = useState("");
  const [after, go] = useState<string>();
  const [next, more] = useState<string>();
  const [items, list] = useState<LinkCandidate[]>([]);
  const [selected, pick] = useState<LinkCandidate[]>([]);
  const [loading, wait] = useState(true);
  const [error, fail] = useState("");
  const [retry, reload] = useState(0);
  const handle = useRef(denied);
  handle.current = denied;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    list([]);
    more(undefined);
    fail("");
    wait(true);
    async function search() {
      let cursor = after;
      try {
        do {
          const page = await linkCandidates(
            ws,
            relationship,
            token,
            {
              record_id: record,
              direction: children ? "children" : "parent",
              query: query.trim(),
              after: cursor,
            },
            AbortSignal.any([signal, AbortSignal.timeout(8000)]),
          );
          if (signal.aborted) return;
          cursor = page.next_cursor ?? undefined;
          if (page.records.length || !cursor) {
            list(page.records);
            more(cursor);
            return;
          }
        } while (!signal.aborted);
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          pick([]);
          handle.current(e);
          return;
        }
        fail(
          e instanceof ApiError && e.status === 409
            ? "This record changed or already has a parent. Refresh the relationship."
            : "Search failed. Try again.",
        );
      } finally {
        if (!signal.aborted) wait(false);
      }
    }
    const timer = setTimeout(() => void search(), query ? 240 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ws, token, record, relationship, children, query, after, retry]);
  function remove(id: string) {
    pick(selected.filter((item) => item.id !== id));
  }
  return (
    <section
      className="link-picker"
      aria-label="Choose records"
      data-dirty={!!selected.length}
    >
      <label>
        Search available {children ? "children" : "parents"}
        <input
          ref={input}
          type="search"
          maxLength={120}
          placeholder="Search all pages by value or ID"
          disabled={busy}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            go(undefined);
          }}
        />
      </label>
      <p>
        Only available records are shown. Remove an existing parent before
        assigning another.
      </p>
      {error ? (
        <div role="alert">
          {error}{" "}
          <button className="quiet" onClick={() => reload(retry + 1)}>
            Retry search
          </button>
        </div>
      ) : (
        <p role="status">
          {loading
            ? "Searching…"
            : items.length
              ? items.length + " available on this page"
              : "No available matches."}
        </p>
      )}
      {!!items.length && (
        <div className="link-matches">
          {items.map((item) => {
            const checked = selected.some((row) => row.id === item.id);
            return (
              <label key={item.id}>
                <input
                  type={children ? "checkbox" : "radio"}
                  name={children ? undefined : "link-parent"}
                  checked={checked}
                  disabled={busy || (!checked && selected.length >= 100)}
                  onChange={() =>
                    checked
                      ? remove(item.id)
                      : pick(children ? [...selected, item] : [item])
                  }
                />
                <span>
                  <strong>{item.label}</strong> · {item.id.slice(0, 8)}
                  {item.detail && <small>{item.detail}</small>}
                </span>
              </label>
            );
          })}
        </div>
      )}
      <div className="panel-actions">
        {after && (
          <button
            className="quiet"
            disabled={busy || loading}
            onClick={() => go(undefined)}
          >
            First matches
          </button>
        )}
        {next && (
          <button
            className="quiet"
            disabled={busy || loading}
            onClick={() => go(next)}
          >
            Next matches
          </button>
        )}
      </div>
      {selected.length > 0 && (
        <div className="link-selection">
          <strong>
            {selected.length} selected{children ? " of 100" : ""}
          </strong>
          <div>
            {selected.map((row) => (
              <button
                key={row.id}
                className="quiet"
                aria-label={"Remove " + row.label + " from selection"}
                disabled={busy}
                onClick={() => remove(row.id)}
              >
                {row.label} · {row.id.slice(0, 8)} ×
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="panel-actions">
        <button
          className="primary"
          disabled={busy || loading || !!error || !selected.length}
          onClick={() => commit(selected)}
        >
          {selected.length > 1
            ? "Link " + selected.length + " records"
            : "Confirm link"}
        </button>
        <button className="quiet" disabled={busy} onClick={cancel}>
          Cancel link
        </button>
      </div>
    </section>
  );
}
