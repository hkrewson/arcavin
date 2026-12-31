import { RunProgress, retryTransfer } from "./RunProgress";
import { activeRun, diagnostic } from "./syncDiagnostics";
import { MirrorEvolution } from "./MirrorEvolution";
import { ScheduleSummary, eligibility } from "./ScheduleSummary";
import { SyncOptions } from "./SyncOptions";
import { useEffect, useId, useRef, useState } from "react";
import {
  ApiError,
  configureMirror,
  schedulePreview,
  type SchedulePreview,
  type ScheduleTransfer,
  startSync,
  cancelSync,
  listSyncRuns,
  getTable,
} from "@arcavin/api-client";
import type { ManagedTable, SyncRun } from "@arcavin/api-client";
import { message, useCommands } from "./common";
import type { Session } from "./common";
export function MirrorControls({
  session,
  table,
  onSaved,
  onUnauthorized,
}: {
  session: Session;
  table: ManagedTable;
  onSaved: () => void;
  onUnauthorized: () => void;
}) {
  const [open, setOpen] = useState(false),
    [base, setBase] = useState(table.mirror!),
    [size, setSize] = useState<ScheduleTransfer>(
      table.mirror!.schedule_transfer ?? "standard",
    ),
    [preview, setPreview] = useState<SchedulePreview>(),
    [previewError, setPreviewError] = useState(false),
    [enabled, setEnabled] = useState(table.mirror!.enabled),
    [incremental, setIncremental] = useState(!!table.mirror!.incremental),
    [interval, setInterval] = useState(
      String(table.mirror!.interval_minutes ?? ""),
    ),
    [runs, setRuns] = useState<SyncRun[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const command = useCommands();
  const [runFilter, setRunFilter] = useState("");
  const [historyError, setHistoryError] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const progress = useRef<HTMLElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [cancelRun, setCancelRun] = useState<string>();
  const cancelHint = useId();
  const latest = runs[0];
  const running = latest && activeRun(latest.state);
  const confirming = running && cancelRun === latest.id;
  function keepRunning() {
    setCancelRun(undefined);
    cancelButton.current?.focus();
  }
  async function act(action: "cancel" | "retry" | "full" | "incremental") {
    if (busy || historyError || !loaded) return;
    if (action === "cancel" && !confirming) return;
    setCancelRun(undefined);
    // The action button can disappear or become disabled on the next render.
    if (progress.current?.contains(document.activeElement))
      progress.current.focus();
    const ws = session.identity.workspace_id;
    const retry =
      action === "retry" && latest
        ? {
            run_id: latest.id,
            expected_version: base.version,
            full_snapshot: false,
          }
        : undefined;
    const transfer =
      action === "retry"
        ? retryTransfer(latest?.progress)
        : action === "cancel"
          ? undefined
          : action;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await command(
        ["sync", table.id, action, latest?.id, base.version],
        (request_id) =>
          action === "cancel" && latest
            ? cancelSync(ws, table.id, latest.id, request_id, session.token)
            : startSync(
                ws,
                table.id,
                request_id,
                session.token,
                retry,
                transfer,
              ),
      );
      setRuns((old) => [result, ...old.filter((r) => r.id !== result.id)]);
      setNotice(
        action === "cancel"
          ? "Sync cancelled. The last publication is unchanged."
          : "Sync queued.",
      );
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else
        setError(
          e instanceof ApiError && e.code === "unsupported_transfer"
            ? e.message
            : e instanceof ApiError && e.status === 409
              ? "The run or settings changed. Review the latest status before trying again."
              : message(e),
        );
    } finally {
      setBusy(false);
      setEpoch((n) => n + 1);
    }
  }
  const filtered = runs.filter(
    (r) =>
      !runFilter ||
      (runFilter === "failed"
        ? r.state === "failed"
        : runFilter === "scheduled"
          ? r.scheduled
          : !r.scheduled),
  );
  const modern = base.schedule_transfer !== undefined;
  const ws = session.identity.workspace_id;
  const saved =
    preview && preview.mirror.version >= table.mirror!.version
      ? preview.mirror
      : table.mirror!;
  const stale = base.version !== saved.version;
  const paired = preview?.paired || (running && !!latest.pair_run_id);
  const requiresLarge = enabled && !!interval && size === "large";
  const unavailable =
    modern &&
    (!preview ||
      previewError ||
      (requiresLarge && eligibility(preview, size, incremental) !== "ready"));
  useEffect(() => {
    if (!open || !modern || busy) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await schedulePreview(ws, table.id, session.token);
        if (!stopped) {
          setPreview(next);
          setPreviewError(false);
        }
      } catch (e) {
        if (!stopped) {
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
          else setPreviewError(true);
        }
      }
      if (!stopped) timer = setTimeout(refresh, 15000);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, modern, busy, ws, table.id, session.token, latest?.state]);
  async function current() {
    const check = modern
      ? await schedulePreview(ws, table.id, session.token)
      : undefined;
    const mirror = check
      ? check.mirror
      : (await getTable(ws, table.id, session.token)).mirror;
    if (!mirror) throw new Error("Mirror unavailable");
    setPreview(check);
    setPreviewError(false);
    return { mirror, check };
  }
  function resetDraft(next: typeof base) {
    setBase(next);
    setEnabled(next.enabled);
    setIncremental(!!next.incremental);
    setInterval(String(next.interval_minutes ?? ""));
    setSize(next.schedule_transfer ?? "standard");
  }
  async function reload() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      resetDraft((await current()).mirror);
      setNotice("Latest sync settings loaded.");
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await listSyncRuns(
          session.identity.workspace_id,
          table.id,
          session.token,
        );
        if (!stopped) {
          setRuns(next);
          if (next[0]?.state !== "queued")
            setNotice((old) => (old === "Sync queued." ? "" : old));
          setLoaded(true);
          setHistoryError(false);
        }
      } catch (e) {
        if (!stopped) {
          if (e instanceof ApiError && e.status === 401) onUnauthorized();
          else {
            setHistoryError(true);
            if (e instanceof ApiError && [403, 404].includes(e.status))
              setRuns([]);
          }
        }
      }
      if (!stopped) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open, table.id, session.token, epoch, table.mirror?.state]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || stale || unavailable) return;
    setNotice("");
    setBusy(true);
    setError("");
    try {
      const { mirror: fresh, check } = await current();
      const body = {
        ...(check && {
          schedule_transfer: interval ? size : ("standard" as const),
          run_guard: { active_run_id: check.active_run_id ?? null },
        }),
        expected_version: base.version,
        enabled,
        incremental,
        interval_minutes: interval ? Number(interval) : null,
      };

      if (fresh.version !== base.version) {
        setError("Sync settings changed. Reload sync settings before saving.");
        onSaved();
        return;
      }
      if (
        check &&
        requiresLarge &&
        eligibility(check, size, incremental) !== "ready"
      )
        return;
      if (
        (check
          ? check.active_run_id
          : ["queued", "extracting", "staged"].includes(fresh.state)) &&
        !window.confirm(
          "Cancel the active sync and apply these settings? The last complete publication will be retained.",
        )
      )
        return;
      const next = await command(
        ["mirror-settings", table.id, body],
        (request_id) =>
          configureMirror(
            session.identity.workspace_id,
            table.id,
            { ...body, request_id },
            session.token,
          ),
      );
      resetDraft(next);
      setPreview(undefined);
      setNotice(
        next.enabled === base.enabled
          ? "Sync settings saved."
          : next.enabled
            ? "Synchronization resumed."
            : "Synchronization paused.",
      );
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else if (e instanceof ApiError && e.status === 409) {
        setError(
          e.code === "unsupported_transfer"
            ? e.message
            : "The active run or settings changed. Reload sync settings and review before saving.",
        );
        onSaved();
      } else setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="mirror-controls"
      open={open}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) setCancelRun(undefined);
      }}
    >
      <summary>Sync settings and run history</summary>
      <div className="studio-panel">
        <section
          ref={progress}
          tabIndex={-1}
          aria-label="Sync progress"
          className="sync-progress"
        >
          <span role="status" aria-atomic="true" className="visually-hidden">
            {latest &&
              [
                latest.scheduled ? "Scheduled sync" : "Manual sync",
                latest.progress &&
                  (latest.progress.large_transfer
                    ? "large transfer"
                    : "standard transfer"),
                latest.incremental ? "incremental" : "full snapshot",
                latest.state.replaceAll("_", " "),
                latest.progress?.attempt &&
                  "attempt " + latest.progress.attempt,
                latest.error &&
                  diagnostic(latest.error, latest.progress?.large_transfer)[0],
              ]
                .filter(Boolean)
                .join(", ")}
          </span>
          {latest && (
            <>
              <strong>
                {latest.scheduled ? "Scheduled" : "Manual"} ·{" "}
                {latest.state.replaceAll("_", " ")}
              </strong>
              {latest.progress && <RunProgress progress={latest.progress} />}
              {latest.error && (
                <p>
                  {diagnostic(
                    latest.error,
                    latest.progress?.large_transfer,
                  ).join(" · ")}
                </p>
              )}
            </>
          )}
          {paired ? (
            <p>
              Paired mirror. Manage both mirrors in Synchronization.
            </p>
          ) : (
            <div className="source-tools">
              {running ? (
                <div
                  className="sync-confirm"
                  onKeyDown={(event) => {
                    if (confirming && event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      keepRunning();
                    }
                  }}
                >
                  <button
                    type="button"
                    className="quiet"
                    disabled={busy || historyError}
                    ref={cancelButton}
                    aria-expanded={!!confirming}
                    aria-describedby={confirming ? cancelHint : undefined}
                    onClick={() => {
                      if (confirming) keepRunning();
                      else {
                        cancelButton.current?.focus();
                        setCancelRun(latest.id);
                      }
                    }}
                  >
                    {confirming ? "Keep syncing" : "Cancel sync"}
                  </button>
                  {confirming && (
                    <>
                      <p role="status" id={cancelHint}>
                        Cancel this sync? The last publication and schedule will
                        stay in place.
                      </p>
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy || historyError}
                        onClick={() => void act("cancel")}
                      >
                        Confirm cancellation
                      </button>
                    </>
                  )}
                </div>
              ) : (
                table.mirror!.enabled && (
                  <>
                    {latest?.state === "failed" && (
                      <button
                        type="button"
                        className="primary"
                        disabled={
                          busy ||
                          historyError ||
                          base.version !== table.mirror!.version
                        }
                        onClick={() => void act("retry")}
                      >
                        Retry sync
                      </button>
                    )}
                    <button
                      className="quiet"
                      type="button"
                      disabled={busy || !loaded || historyError}
                      onClick={() => void act("full")}
                    >
                      Start large full snapshot
                    </button>
                    {table.mirror!.published_run_id && (
                      <button
                        className="quiet"
                        type="button"
                        disabled={busy || !loaded || historyError}
                        onClick={() => void act("incremental")}
                      >
                        Start large incremental sync
                      </button>
                    )}
                  </>
                )
              )}
            </div>
          )}
          {!paired && !running && table.mirror!.enabled && (
            <p>
              Each large transfer button starts one run. Sync now uses standard
              limits and the saved sync method. Neither changes the schedule.
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {error && (
            <p role="alert" className="data-error">
              {error}
            </p>
          )}
        </section>
        {!paired && (
          <form onSubmit={save}>
            <h4>Saved schedule</h4>
            <p>
              {!saved.enabled && "Synchronization paused · "}
              {saved.interval_minutes ? (
                <>
                  {saved.schedule_transfer === "large" ? "Large" : "Standard"} ·{" "}
                  {saved.incremental ? "Incremental" : "Full snapshot"} · Every{" "}
                  {saved.interval_minutes} min
                  {saved.enabled && (
                    <>
                      <br />
                      {saved.next_run_at
                        ? "Next scheduled run · " +
                          new Date(saved.next_run_at).toLocaleString()
                        : "Schedule paused"}
                    </>
                  )}
                </>
              ) : (
                "Manual runs only"
              )}
            </p>
            {!error && stale && (
              <p role="alert">
                Sync settings changed. Reload sync settings before saving.
              </p>
            )}
            <fieldset disabled={busy}>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />{" "}
                Synchronization enabled
              </label>
              <p>
                Clear this checkbox and save to pause sync. Check it again and
                save to resume with the selected settings.
              </p>
              <SyncOptions
                label="Scheduled interval in minutes"
                incremental={incremental}
                setIncremental={setIncremental}
                interval={interval}
                setInterval={setInterval}
              />
              {modern && (
                <>
                  <label>
                    Scheduled transfer size
                    <select
                      disabled={!interval}
                      value={interval ? size : "standard"}
                      onChange={(e) =>
                        setSize(e.target.value as ScheduleTransfer)
                      }
                    >
                      <option value="standard">Standard</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                  <div className="schedule-preview">
                    {stale ? (
                      <span role="status">
                        Reload to preview the latest schedule.
                      </span>
                    ) : previewError ? (
                      <span role="status">
                        Schedule preview unavailable. Retrying…
                      </span>
                    ) : preview ? (
                      <ScheduleSummary
                        {...{ preview, enabled, interval, size, incremental }}
                      />
                    ) : (
                      <span role="status">Checking schedule eligibility…</span>
                    )}
                  </div>
                </>
              )}
              <p>
                Changing settings cancels an active run. The last complete
                publication is retained.
              </p>
              <button className="primary" disabled={stale || unavailable}>
                {enabled === base.enabled
                  ? "Save sync settings"
                  : enabled
                    ? "Resume sync"
                    : "Pause sync"}
              </button>
              <button
                className="quiet"
                type="button"
                onClick={() => void reload()}
              >
                Reload sync settings
              </button>
            </fieldset>
          </form>
        )}
        <section className="sync-history">
          <h4>Recent runs</h4>
          <select
            aria-label="Filter sync runs"
            value={runFilter}
            onChange={(e) => setRunFilter(e.target.value)}
          >
            <option value="">All recent runs</option>
            <option value="failed">Failed</option>
            <option value="scheduled">Scheduled</option>
            <option value="manual">Manual</option>
          </select>
          {historyError && (
            <p role="alert">
              Run history is unavailable or out of date. Retrying…
            </p>
          )}
          {filtered.length === 0 ? (
            !historyError && (
              <p>{runs.length ? "No matching runs." : "No runs yet."}</p>
            )
          ) : (
            <ul className="field-summary">
              {filtered.slice(0, 10).map((r) => (
                <li key={r.id}>
                  {r.state.replaceAll("_", " ")} ·{" "}
                  {new Date(r.created_at).toLocaleString()}
                  <span>
                    {r.scheduled ? "Scheduled" : "Manual"} ·{" "}
                    {r.progress?.large_transfer ? "Large transfer" : "Standard"}{" "}
                    · {r.incremental ? "Incremental" : "Full snapshot"} ·{" "}
                    {r.progress
                      ? `${r.progress.elapsed_seconds}s · ${r.progress.rows_received.toLocaleString()} ${r.progress.rows_received === 1 ? "row" : "rows"} received`
                      : `${r.record_count ?? "—"} source records`}
                    {r.conflict_record_id && (
                      <>
                        <br />
                        First conflicting record ·{" "}
                        <code>{r.conflict_record_id}</code>
                      </>
                    )}
                    {r.inserted_count != null && (
                      <>
                        <br />
                        {r.inserted_count} new · {r.updated_count} updated ·{" "}
                        {r.unchanged_count} unchanged · {r.absent_count} newly
                        absent
                      </>
                    )}
                    {r.error
                      ? ` · ${diagnostic(r.error, r.progress?.large_transfer).join(" · ")}`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {open && !paired && (
          <MirrorEvolution
            key={table.id + ":" + table.version + ":" + table.mirror!.version}
            session={session}
            table={table}
            onUnauthorized={onUnauthorized}
            busy={busy || base.version !== table.mirror!.version}
            saved={(next) => {
              setPreview(undefined);
              setBase(next);
              setNotice(
                next.state === "queued"
                  ? "Mapping saved. Full sync queued."
                  : "Source relationships added.",
              );
              onSaved();
            }}
          />
        )}
      </div>
    </details>
  );
}
