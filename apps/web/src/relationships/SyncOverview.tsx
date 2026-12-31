import { PairControls } from "./PairControls";
import { RunProgress, retryTransfer } from "./RunProgress";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  syncHealth,
  mirrorPairs,
  startSync,
  listSyncRuns,
  type SyncHealth,
  type SyncRun,
  type ManagedTable,
} from "@arcavin/api-client";
import { message, useCommands, type OpenTable, type Session } from "./common";
import "./agents.css";
import "./sync.css";
import { WarehouseReview } from "./WarehouseReview";
import { activeRun, category, guidance, diagnostic } from "./syncDiagnostics";

type Mirror = NonNullable<ManagedTable["mirror"]>;
function time(value?: string | null) {
  return value ? new Date(value).toLocaleString() : "No publication yet";
}
export function MirrorStatus({
  mirror: m,
  late,
  paired = m.paired??false,
  table = false,
  write = false,
}: {
  mirror: Mirror;
  late?: boolean;
  paired?: boolean;
  table?: boolean;
  write?: boolean;
}) {
  const failed = m.state === "failed";
  const check = paired ? null : m.schedule_check;
  const blocked = check?.blocked_reason;
  const missed = check?.missed_intervals ?? 0;
  const active = activeRun(m.state);
  const overdue =
    late ??
    (m.enabled &&
      !!m.next_run_at &&
      Date.parse(m.next_run_at) < Date.now() &&
      !active);
  const schedule = paired
    ? "Paired"
    : !m.enabled
      ? table
        ? "Individual sync paused"
        : "Disabled"
      : !m.interval_minutes
        ? "Manual only"
        : !m.next_run_at
          ? "Schedule paused"
          : "Every " + m.interval_minutes + " min";
  if(table&&m.state==="published"&&!m.last_error&&!blocked&&!overdue&&!missed&&(m.enabled||paired)){
    return <div className="mirror-line"><span>{paired?"Paired sync":schedule}</span><span>Synced {time(m.published_at)}</span><span>Source fields are read only.</span></div>
  }
  return (
    <div
      className="sync-status"
      data-warning={
        failed ||
        !!blocked ||
        !!m.last_error ||
        overdue ||
        (!m.enabled && !paired)
      }
    >
      <div>
        <strong>Source mirror · {m.state.replaceAll("_", " ")}</strong>
        <span>
          Saved method · {m.incremental ? "Incremental" : "Full snapshot"}
        </span>
      </div>
      <div>
        <strong>Last publication</strong>
        <span>{time(m.published_at)}</span>
      </div>
      <div>
        <strong>
          {schedule}
          {m.enabled && m.interval_minutes
            ? m.schedule_transfer === "large"
              ? " · Large"
              : " · Standard"
            : ""}
        </strong>
        <span>
          {m.enabled && m.interval_minutes && m.next_run_at
            ? (overdue ? "Overdue · " : blocked ? "Next check · " : "Next · ") +
              time(m.next_run_at)
            : paired
              ? "Individual schedule paused"
              : !m.enabled && !table
                ? "No individual runs scheduled"
                : ""}
        </span>
      </div>
      {check && (blocked || missed > 0) && (
        <p>
          <strong>
            {blocked ? "Schedule blocked" : "Skipped intervals"} ·{" "}
            {missed.toLocaleString()}{" "}
            {missed === 1 ? "interval missed" : "intervals missed"}
          </strong>
          {blocked ? (
            <>
              No run started for the slot due {time(check.due_at)}.{" "}
              {diagnostic(blocked).join(" · ")}
            </>
          ) : (
            <>
              One run started for the slot due {time(check.due_at)}. Later
              elapsed slots were skipped without queuing extra runs.
            </>
          )}
        </p>
      )}
      {table && failed && (
        <p>
          Last sync failed
          {m.last_error && !blocked
            ? " · " + diagnostic(m.last_error)[0]
            : ""}.{" "}
          {m.published_at
            ? "Previous data is retained."
            : "No data has been published."}{" "}
          {blocked
            ? "Check run history for the failure details."
            : diagnostic(m.last_error)[1]}
        </p>
      )}
      {table && !failed && !active && !blocked && m.last_error && (
        <p>{diagnostic(m.last_error).join(" · ")}</p>
      )}
      {table && (
        <p>
          Source fields are read only.{" "}
          {write
            ? "You can edit writable local fields."
            : "You have read-only access."}
        </p>
      )}
    </div>
  );
}

const size = 8;
type Props = {
  session: Session;
  onOpenTable: OpenTable;
  onUnauthorized: () => void;
};
function History({
  session,
  item,
  onUnauthorized,
}: {
  session: Session;
  item: SyncHealth;
  onUnauthorized: () => void;
}) {
  const [runs, setRuns] = useState<SyncRun[]>(),
    [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setError(false);
    listSyncRuns(session.identity.workspace_id, item.table_id, session.token)
      .then((data) => {
        if (active) setRuns(data);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) onUnauthorized();
        setRuns(undefined);
        setError(true);
      });
    return () => {
      active = false;
    };
  }, [session.token, item.table_id, item.latest_run_id, item.mirror.state]);
  if (error)
    return <p role="alert">History unavailable. Close and reopen to retry.</p>;
  if (!runs) return <p role="status">Loading run history…</p>;
  if (!runs.length) return <p>No runs yet.</p>;
  return (
    <ol
      className="sync-log"
      tabIndex={0}
      aria-label={"Run history for " + item.name}
    >
      {runs.map((r) => (
        <li key={r.id}>
          <strong>
            {r.state.replaceAll("_", " ")} · {time(r.created_at)}
          </strong>
          <span>{r.scheduled ? "Scheduled" : "Manual"}</span>
          {r.progress ? (
            <RunProgress
              progress={
                (r.id === item.latest_run_id && item.progress) || r.progress
              }
            />
          ) : (
            <span>{r.incremental ? "Incremental" : "Full snapshot"}</span>
          )}
          {r.inserted_count != null && (
            <span>
              {r.inserted_count} new · {r.updated_count} updated ·{" "}
              {r.unchanged_count} unchanged · {r.absent_count} newly absent
            </span>
          )}
          {r.error && (
            <span>
              {diagnostic(r.error, r.progress?.large_transfer).join(" · ")}
            </span>
          )}
          {r.conflict_record_id && (
            <span>
              First conflicting record · <code>{r.conflict_record_id}</code>
            </span>
          )}
          {r.pair_run_id && <small>Pair run · {r.pair_run_id}</small>}
          <small>Run · {r.id}</small>
        </li>
      ))}
    </ol>
  );
}
const filters = [
  "All",
  "Needs attention",
  "In progress",
  "Published",
  "Waiting",
  "Disabled",
];
export function SyncOverview({ session, onOpenTable, onUnauthorized }: Props) {
  const {
    token,
    identity: { workspace_id: ws },
  } = session;
  const [items, setItems] = useState<SyncHealth[]>(),
    [stale, setStale] = useState(false),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("All"),
    [offset, setOffset] = useState(0),
    [review, setReview] = useState(""),
    [history, setHistory] = useState(""),
    [pending, setPending] = useState(""),
    [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [epoch, setEpoch] = useState(0);
  const command = useCommands();
  const [pairs, setPairs] = useState<Awaited<ReturnType<typeof mirrorPairs>>>();
  const [pairError, setPairError] = useState(false);
  const canManage = session.identity.scopes.includes("table_schema");
  const canReview =
    canManage &&
    session.identity.scopes.includes("workspace_manage") &&
    session.identity.scopes.includes("table_read");
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      let delay = 15000;
      try {
        const [data, listing] = await Promise.all([
          syncHealth(ws, token, abort.signal),
          canReview
            ? mirrorPairs(ws, token, abort.signal).catch((e) => {
                if (e instanceof ApiError && e.status === 401) throw e;
                return null;
              })
            : undefined,
        ]);
        if (abort.signal.aborted) return;
        if (data.some((h) => activeRun(h.mirror.state))) delay = 3000;
        setItems(data);
        setPairError(listing === null);
        setPairs(listing ?? undefined);
        setStale(false);
      } catch (e) {
        if (abort.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) {
          onUnauthorized();
          return;
        }
        if (e instanceof ApiError && [403, 404].includes(e.status)) {
          setItems(undefined);
          setHistory("");
          setReview("");
        }
        setStale(true);
      }
      timer = setTimeout(poll, delay);
    }
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [ws, token, epoch]);
  const heading = useRef<HTMLHeadingElement>(null);
  async function retry(item: SyncHealth, full: boolean) {
    const run = item.latest_run_id;
    if (!run || pending || stale) return;
    heading.current?.focus();
    setPending(item.table_id);
    setNotice("");
    setError("");
    try {
      const retry = {
        run_id: run,
        expected_version: item.mirror.version,
        full_snapshot: full,
      };
      const queued = await command(
        ["recover", item.table_id, retry],
        (request_id) =>
          startSync(
            ws,
            item.table_id,
            request_id,
            token,
            retry,
            retryTransfer(item.progress, full),
          ),
      );
      setNotice(
        item.name +
          " · Retry queued. The previous publication stays available until the new run succeeds.",
      );
      setItems((old) =>
        old?.map((h) =>
          h.table_id === item.table_id
            ? {
                ...h,
                latest_run_id: queued.id,
                latest_run_at: queued.created_at,
                progress: queued.progress,
                mirror: { ...h.mirror, state: "queued" },
              }
            : h,
        ),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else
        setError(
          e instanceof ApiError && e.code === "unsupported_transfer"
            ? e.message
            : e instanceof ApiError && e.status === 409
              ? "The run or settings changed. Review the latest status before retrying."
              : message(e),
        );
    } finally {
      setPending("");
      setEpoch((v) => v + 1);
    }
  }
  const matches = (items ?? []).filter((h) =>
    [
      h.name,
      h.dataset_name,
      h.source_name,
      h.agent_name,
      h.mirror.source_table.schema + "." + h.mirror.source_table.table,
    ].some((n) => n?.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const filtered = matches.filter(
    (h) => filter === "All" || category(h) === filter,
  );
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((filtered.length - 1) / size) * size),
  );
  return (
    <section className="sync-overview">
      <h1 ref={heading} tabIndex={-1}>
        Synchronization
      </h1>
      <button className="quiet" onClick={()=>setEpoch(v=>v+1)}>Refresh</button>
      <p>
        Updates every 3 seconds during a run and every 15 seconds otherwise.
        Agent contact shows when the agent last checked in. Last publication
        shows when data reached the mirror.
      </p>
      {stale && (
        <p role="alert">
          Health information is unavailable or out of date. Retry controls are
          paused until the next refresh.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!items ? (
        !stale && <p role="status">Checking mirrors…</p>
      ) : !items.length ? (
        <p>No mirrors yet. Choose Sources → Import tables to create one.</p>
      ) : (
        <>
          {pairError && (
            <p role="alert">
              Pair settings unavailable. Refresh Synchronization to try again.
            </p>
          )}
          {pairs && (pairs.enabled || pairs.pairs.length > 0) && (
            <PairControls
              session={session}
              listing={pairs}
              items={items}
              stale={stale}
              refresh={() => setEpoch((v) => v + 1)}
              onUnauthorized={onUnauthorized}
              onOpenTable={onOpenTable}
              history={(item) => (
                <History
                  session={session}
                  item={item}
                  onUnauthorized={onUnauthorized}
                />
              )}
            />
          )}
          <div className="source-tools">
            <input
              type="search"
              className="agent-search"
              aria-label="Find mirrors"
              placeholder="Mirror, dataset, source or agent"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
            />
            <span>
              {filtered.length} of {items.length} mirrors
            </span>
          </div>
          <div
            role="group"
            aria-label="Filter by sync health"
            className="sync-filters"
          >
            {filters.map((label) => (
              <button
                className="quiet"
                key={label}
                aria-pressed={filter === label}
                onClick={() => {
                  setFilter(label);
                  setOffset(0);
                }}
              >
                {label} ·{" "}
                {label === "All"
                  ? matches.length
                  : matches.filter((h) => category(h) === label).length}
              </button>
            ))}
          </div>
          {!filtered.length && <p>No matching mirrors.</p>}
          {filtered.slice(start, start + size).map((h) => {
            const m = h.mirror,
              status = category(h);
            const incremental = h.progress?.incremental ?? m.incremental;
            const canRetry =
              canManage &&
              m.enabled &&
              m.state === "failed" &&
              h.latest_run_id &&
              h.source_enabled &&
              h.agent_status === "recent";
            return (
              <article
                key={h.table_id}
                aria-label={h.name}
                className="sync-item"
              >
                <div className="source-tools">
                  <div>
                    <h3>{h.name}</h3>
                    <span>
                      {h.dataset_name} · {h.source_name} ·{" "}
                      {m.source_table.schema}.{m.source_table.table}
                    </span>
                  </div>
                  <strong
                    className="sync-badge"
                    data-attention={status === "Needs attention"}
                  >
                    {status}
                  </strong>
                </div>
                <MirrorStatus
                  mirror={m}
                  paired={!!h.pair_id}
                  late={h.overdue}
                />
                {h.progress && <RunProgress progress={h.progress} />}
                {h.schedule_authorization &&
                  h.schedule_authorization !== "none" && (
                    <p className="sync-contact">
                      Schedule access ·{" "}
                      {h.schedule_authorization === "durable"
                        ? "Owner grant"
                        : h.schedule_authorization === "token"
                          ? "API token"
                          : h.schedule_authorization === "session"
                            ? "Studio session"
                            : "Unavailable"}
                    </p>
                  )}
                {h.max_age_minutes != null && (
                  <p className="sync-contact">
                    Reporting file · {h.source_freshness.replaceAll("_", " ")} ·{" "}
                    {h.file_modified_at
                      ? "Modified " + time(h.file_modified_at)
                      : "No timestamp"}
                    {" · Limit " + h.max_age_minutes + " min"}
                  </p>
                )}
                <p className="sync-contact">
                  {h.agent_name} ·{" "}
                  {h.last_seen_at
                    ? "Last poll " + time(h.last_seen_at)
                    : "No poll recorded"}
                  {h.latest_run_at && " · Latest run " + time(h.latest_run_at)}
                </p>
                {guidance(h).map(([title, detail]) => (
                  <p className="sync-advice" key={title}>
                    <strong>{title}</strong> · {detail}
                  </p>
                ))}
                {m.state === "failed" && (
                  <p>
                    {m.published_at
                      ? "Previous publication retained."
                      : "No publication yet."}
                  </p>
                )}
                <div className="sync-actions">
                  <button
                    className="quiet"
                    onClick={() => onOpenTable(h.table_id)}
                  >
                    Open table
                  </button>
                  {canManage && (
                    <button
                      className="quiet"
                      aria-expanded={history === h.table_id}
                      onClick={() =>
                        setHistory(history === h.table_id ? "" : h.table_id)
                      }
                    >
                      {history === h.table_id ? "Hide history" : "Run history"}
                    </button>
                  )}
                  {canReview && (
                    <button
                      className="quiet"
                      disabled={stale}
                      aria-expanded={!stale && review === h.table_id}
                      onClick={() =>
                        setReview(review === h.table_id ? "" : h.table_id)
                      }
                    >
                      {review === h.table_id
                        ? "Close review"
                        : "Warehouse review"}
                    </button>
                  )}
                  {canRetry && (
                    <>
                      <button
                        className="primary"
                        disabled={!!pending || stale}
                        onClick={() => void retry(h, false)}
                      >
                        {pending === h.table_id ? "Requesting…" : "Retry sync"}
                      </button>
                      {incremental && (
                        <button
                          className="quiet"
                          disabled={!!pending || stale}
                          onClick={() => void retry(h, true)}
                        >
                          Retry full snapshot
                        </button>
                      )}
                    </>
                  )}
                </div>
                {canRetry && incremental && (
                  <p>
                    A full retry checks every row once. It preserves incremental
                    settings and conflict checks.
                  </p>
                )}
                {canReview && !stale && review === h.table_id && (
                  <WarehouseReview
                    key={[ws, h.table_id, m.version, m.published_run_id].join(
                      "/",
                    )}
                    session={session}
                    item={h}
                    onUnauthorized={onUnauthorized}
                  />
                )}
                {canManage && history === h.table_id && (
                  <History
                    session={session}
                    item={h}
                    onUnauthorized={onUnauthorized}
                  />
                )}
              </article>
            );
          })}
          {filtered.length > size && (
            <div className="source-tools">
              <button
                className="quiet"
                disabled={!start}
                onClick={() => setOffset(start - size)}
              >
                Previous mirrors
              </button>
              <button
                className="quiet"
                disabled={start + size >= filtered.length}
                onClick={() => setOffset(start + size)}
              >
                Next mirrors
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
