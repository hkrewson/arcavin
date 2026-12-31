import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  openView,
  ApiError,
  type DrillRequest,
  type ViewPage,
  type PublicationRef,
  type LinkedFilter,
  type GroupRequest,
} from "@arcavin/api-client";
import { display } from "./tables/RecordGrid";
import "./report-drill.css";

type Selection = {
  publication?: PublicationRef;
  revoke?: () => void;
  filters?: LinkedFilter[];
  opener: HTMLButtonElement;
  request: DrillRequest;
  label: ReactNode;
  grouping?: GroupRequest;
};
const DrillContext = createContext<((selection: Selection) => void) | null>(
  null,
);

export function DrillButton({
  children,
  mark,
  field,
  measured,
  stretch = false,
  label = children,
}: {
  children: ReactNode;
  mark?: string | null;
  field?: string;
  measured?: boolean;
  stretch?: boolean;
  label?: ReactNode;
}) {
  const open = useContext(DrillContext);
  if (!open || !mark) return <>{children}</>;
  return (
    <button
      type="button"
      className={stretch ? "drill-link stretch" : "drill-link"}
      aria-haspopup="dialog"
      title="Show contributing records"
      onClick={(event) =>
        open({
          opener: event.currentTarget,
          request: { drill: mark, drill_field: field, measured },
          label,
        })
      }
    >
      {children}
    </button>
  );
}

export function ReportDrill({
  children,
  publication,
  revoke,
  filters,
  ws,
  token,
  view,
  grouping,
  onUnauthorized,
}: {
  children: ReactNode;
  publication?: PublicationRef;
  revoke?: () => void;
  filters?: LinkedFilter[];
  ws: string;
  token: string;
  view: string;
  grouping?: GroupRequest;
  onUnauthorized: () => void;
}) {
  const [selected, select] = useState<Selection>();
  return (
    <DrillContext.Provider
      value={(selection) =>
        select({
          ...selection,
          publication,
          revoke,
          filters,
          grouping: selection.request.drill_field ? undefined : grouping,
        })
      }
    >
      {children}
      {selected && (
        <Contributors
          ws={ws}
          token={token}
          view={view}
          selection={selected}
          close={() => {
            select(undefined);
            requestAnimationFrame(() =>
              selected.opener.focus({ preventScroll: true }),
            );
          }}
          onUnauthorized={onUnauthorized}
        />
      )}
    </DrillContext.Provider>
  );
}

function Contributors({
  ws,
  token,
  view,
  selection,
  close,
  onUnauthorized,
}: {
  ws: string;
  token: string;
  view: string;
  selection: Selection;
  close: () => void;
  onUnauthorized: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<ViewPage>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await openView(
          ws,
          token,
          view,
          history.at(-1),
          undefined,
          undefined,
          false,
          selection.grouping,
          selection.request,
          selection.filters,
          selection.publication,
        );
        if (!active) return;
        if (result.needs_repair) throw Error();
        setPage(result);
        timer = setTimeout(load, 7000);
      } catch (e) {
        if (!active) return;
        setPage(undefined);
        if (
          selection.publication &&
          e instanceof ApiError &&
          [403, 404].includes(e.status)
        )
          selection.revoke?.();
        if (e instanceof ApiError && e.status === 401) {
          unauthorized.current();
          return;
        }
        setError(
          e instanceof ApiError && e.status === 409
            ? "The result changed. Return to the report and select it again."
            : "These records are unavailable. Check the view and your access.",
        );
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ws, token, view, history, selection, retry]);
  const fields =
    page?.fields.filter((f) => !page.layout.hidden.includes(f.id)) ?? [];
  const next = page?.page.next_cursor;
  function move(stack: string[]) {
    dialog.current?.focus();
    setHistory(stack);
    setPage(undefined);
    setError("");
  }
  return (
    <dialog
      className="report-drill"
      ref={dialog}
      aria-label="Contributing records"
      onCancel={close}
    >
      <header>
        <h2>Contributing records</h2>
        <button className="quiet" onClick={close}>
          Back to report
        </button>
      </header>
      {error ? (
        <div role="alert">
          {error}{" "}
          <button
            onClick={() => {
              move([]);
              setRetry((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : !page ? (
        <p role="status">Loading records…</p>
      ) : (
        <>
          <p>
            <strong>{selection.label}</strong> ·{" "}
            {selection.request.measured
              ? "With a numeric value"
              : "All matching records"}{" "}
            · Read only
          </p>
          {page.page.records.length ? (
            <div
              className="drill-table"
              tabIndex={0}
              role="region"
              aria-label="Record values"
            >
              <table>
                <thead>
                  <tr>
                    {fields.map((f) => (
                      <th scope="col" key={f.id}>
                        {f.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {page.page.records.map((row) => (
                    <tr key={row.id}>
                      {fields.map((f) => (
                        <td key={f.id}>{display(f, row)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p role="status">No matching records remain.</p>
          )}
          <footer>
            <button
              className="quiet"
              disabled={!history.length}
              onClick={() => move(history.slice(0, -1))}
            >
              Previous records
            </button>
            <span role="status">
              Page {history.length + 1} · {page.page.records.length} shown
            </span>
            <button
              className="quiet"
              disabled={!next}
              onClick={() => next && move([...history, next])}
            >
              Next records
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
