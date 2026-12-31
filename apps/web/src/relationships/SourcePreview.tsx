import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  getSourceJob,
  previewSource,
  type DiscoveredTable,
  type SourceJob,
} from "@arcavin/api-client";
import type { Session } from "./common";
type RecordsPage = Extract<SourceJob["output"], { kind: "records" }>;
type Props = {
  item: DiscoveredTable;
  session: Session;
  source: string;
  disabled: boolean;
  fail: (e: unknown) => void;
};
type Request = { id: string; after: string | null; offset: number };

export function SourcePreview(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="quiet"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        Preview rows
      </button>
      {open && <PreviewDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function PreviewDialog({
  item,
  source,
  session,
  fail,
  close,
}: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {
    identity: { workspace_id: ws },
    token,
  } = session;
  const [request, setRequest] = useState<Request>(() => ({
    id: crypto.randomUUID(),
    after: null,
    offset: 0,
  }));
  const [page, setPage] = useState<RecordsPage>();
  const [error, setError] = useState("");
  const table = item.table;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = setTimeout(() => {
      controller.abort();
      setError("Preview timed out. Check the agent and try again.");
    }, 125000);
    function stop() {
      clearTimeout(deadline);
      clearTimeout(timer);
      controller.abort();
    }
    function failed(text: string) {
      stop();
      setError(text);
    }
    async function read(jobId?: string) {
      if (signal.aborted) return;
      try {
        const job = jobId
          ? await getSourceJob(ws, jobId, token, signal)
          : await previewSource(
              ws,
              source,
              table,
              request.after,
              request.id,
              token,
              signal,
              item.columns,
            );
        if (signal.aborted) return;
        if (job.source_id !== source || (jobId && job.id !== jobId))
          return failed("Unexpected preview result. Discover tables again.");
        if (job.status === "expired" || job.status === "cancelled")
          return failed("Preview expired or was cancelled.");
        if (job.status !== "complete") {
          timer = setTimeout(() => void read(job.id), jobId ? 1200 : 0);
          return;
        }
        const result = job.output;
        if (result?.kind === "error")
          return failed(
            {
              source_unavailable:
                "The source is unavailable. Check the connection.",
              source_denied:
                "The agent denied this read. Check access and the allowlist.",
              unsupported_schema:
                "The table is incompatible. Discover tables again.",
              result_too_large:
                "This sample exceeds the connector size limits.",
              query_timeout: "The source query timed out.",
            }[result.code],
          );
        if (
          result?.kind !== "records" ||
          result.table.schema !== table.schema ||
          result.table.table !== table.table ||
          result.primary_key !==
            item.columns.find((c) => c.primary_key)?.name ||
          result.rows.length > 10 ||
          result.rows.some(
            (row) =>
              Object.keys(row).length !== item.columns.length ||
              item.columns.some((c) => !Object.hasOwn(row, c.name)),
          )
        )
          return failed(
            "Preview differs from the selected table. Discover tables again.",
          );
        stop();
        setPage(result);
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          stop();
          close();
          fail(e);
          return;
        }
        failed("Could not load the preview. Check the connection and retry.");
      }
    }
    timer = setTimeout(() => void read(), 0);
    return stop;
  }, [ws, token, source, item, request]);
  function load(after: string | null, offset: number) {
    setPage(undefined);
    setError("");
    setRequest({ after, offset, id: crypto.randomUUID() });
  }
  return (
    <dialog
      ref={dialog}
      className="studio-panel agent-dialog source-preview"
      aria-labelledby="preview-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="preview-heading">
        <h3 id="preview-title">
          {table.schema}.{table.table}
        </h3>
        <button type="button" className="quiet" onClick={close}>
          Close preview
        </button>
      </div>
      <p>
        Read-only preview · Up to 10 rows per request. Each page reads the
        source again.
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <p role="status">Reading source rows…</p>
      ) : !page.rows.length ? (
        <p role="status">
          {request.after ? "No more rows." : "This table is empty."}
        </p>
      ) : (
        <>
          <p role="status">
            {page.rows.length === 1
              ? `Row ${request.offset + 1}`
              : `Rows ${request.offset + 1}–${request.offset + page.rows.length}`}{" "}
            · Ordered by {page.primary_key}
          </p>
          <div
            className="preview-scroll"
            tabIndex={0}
            role="region"
            aria-label="Source rows"
          >
            <table aria-label="Preview rows">
              <thead>
                <tr>
                  {item.columns.map((c) => (
                    <th scope="col" key={c.name}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((row, i) => (
                  <tr key={i}>
                    {item.columns.map((c) => {
                      const value = row[c.name];
                      return (
                        <td key={c.name}>
                          {value === null ? (
                            <em>NULL</em>
                          ) : value === "" ? (
                            <em>Empty string</em>
                          ) : (
                            value
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="agent-actions">
        {error && (
          <button
            type="button"
            className="quiet"
            onClick={() => load(request.after, request.offset)}
          >
            Retry preview
          </button>
        )}
        {request.after && (error || page) && (
          <button type="button" className="quiet" onClick={() => load(null, 0)}>
            First page
          </button>
        )}
        {page?.next_cursor && (
          <button
            type="button"
            className="primary"
            onClick={() =>
              load(page.next_cursor!, request.offset + page.rows.length)
            }
          >
            Next page
          </button>
        )}
      </div>
    </dialog>
  );
}
