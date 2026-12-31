import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  cancelPairRefresh,
  changeMirrorPair,
  getRelationshipGraph,
  startPairRefresh,
  type mirrorPairs,
  type Relationship,
  type SyncHealth,
} from "@arcavin/api-client";
import { message, useCommands, type Session, type OpenTable } from "./common";
import { activeRun, diagnostic } from "./syncDiagnostics";

type Listing = Awaited<ReturnType<typeof mirrorPairs>>;
type Pair = Listing["pairs"][number];
type Change = Parameters<typeof changeMirrorPair>[1]["change"];
type Draft =
  | {
      action: "create";
      edge?: Relationship;
      parent?: SyncHealth;
      child?: SyncHealth;
    }
  | { action: "configure" | "unpair"; pair: Pair };
type Props = {
  session: Session;
  listing: Listing;
  items: SyncHealth[];
  stale: boolean;
  refresh: () => void;
  onUnauthorized: () => void;
  onOpenTable: OpenTable;
  history: (item: SyncHealth) => ReactNode;
};
const time = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : "None yet";
function schedule(h: SyncHealth) {
  const m = h.mirror;
  return [
    m.incremental ? "Incremental" : "Full snapshot",
    m.interval_minutes ? "Every " + m.interval_minutes + " min" : "Manual",
    !m.enabled
      ? "Paused"
      : m.next_run_at
        ? "Next · " + time(m.next_run_at)
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PairControls({
  session,
  listing,
  items,
  stale,
  refresh,
  onUnauthorized,
  onOpenTable,
  history,
}: Props) {
  const {
    token,
    identity: { workspace_id: ws },
  } = session;
  const [draft, setDraft] = useState<Draft>();
  const [edges, setEdges] = useState<Relationship[]>();
  const [mode, setMode] = useState("");
  const [minutes, setMinutes] = useState("15");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<Listing>();
  const [inspect, setInspect] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLHeadingElement>(null);
  const command = useCommands();
  const [focusPair, setFocusPair] = useState<string>();
  const progress = useRef<HTMLDivElement>(null);
  const initiator = useRef<Element | null>(null);
  // Read the affected pair once its new status arrives. Polls must never
  // move focus after the user has continued to another control.
  useEffect(() => {
    if (!focusPair || busy || listing === waiting) return;
    if (
      !stale &&
      !error &&
      (document.activeElement === document.body ||
        document.activeElement === initiator.current)
    ) {
      progress.current?.focus();
    }
    setFocusPair(undefined);
  }, [focusPair, busy, listing, waiting, stale, error]);
  const locked = stale || busy || listing === waiting;
  const byId = new Map(items.map((h) => [h.table_id, h]));
  const available = (id: string) => {
    const h = byId.get(id);
    return (
      h &&
      !h.pair_id &&
      h.source_enabled &&
      h.mirror.schedule_transfer !== "large" &&
      !activeRun(h.mirror.state) &&
      h.mirror.published_run_id
    );
  };
  const options = edges?.filter(
    (e) =>
      e.mirror_parent_field &&
      e.mirror_child_field &&
      e.parent_table !== e.child_table &&
      available(e.parent_table) &&
      available(e.child_table) &&
      byId.get(e.parent_table)?.mirror.source_id ===
        byId.get(e.child_table)?.mirror.source_id,
  );
  useEffect(() => {
    if (draft) editor.current?.focus();
  }, [draft?.action]);
  function begin(next?: Draft) {
    setError("");
    setNotice("");
    setDraft(next);
    const interval =
      next && next.action !== "create" ? next.pair.interval_minutes : null;
    setMode(next?.action === "create" ? "" : interval ? "shared" : "manual");
    setMinutes(String(interval ?? 15));
    if (!next) heading.current?.focus();
  }
  async function create() {
    begin({ action: "create" });
    setEdges(undefined);
    try {
      setEdges((await getRelationshipGraph(ws, token)).relationships);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else setError(message(e));
    }
  }
  async function act(
    key: unknown,
    run: (request_id: string) => Promise<unknown>,
    success: string,
    pairId?: string,
  ) {
    if (locked) return;
    if (pairId) {
      initiator.current = document.activeElement;
      setFocusPair(pairId);
    } else heading.current?.focus();
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await command(["pair", ws, key], run);
      setDraft(undefined);
      setInspect("");
      setNotice(success);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onUnauthorized();
      else if (e instanceof ApiError && e.status === 409) {
        setDraft(undefined);
        setError(
          "The pair, schedules or active run changed. Review the latest settings before trying again.",
        );
      } else
        setError(
          e instanceof ApiError && e.status === 403
            ? "Check owner access and both mirror grants. You can unpair to renew access."
            : message(e),
        );
    } finally {
      setBusy(false);
      setWaiting(listing);
      refresh();
    }
  }
  function change(change: Change, success: string) {
    void act(
      change,
      (request_id) => changeMirrorPair(ws, { request_id, change }, token),
      success,
    );
  }
  const parent =
    draft?.action === "create"
      ? draft.parent
      : draft && byId.get(draft.pair.parent_table);
  const child =
    draft?.action === "create"
      ? draft.child
      : draft && byId.get(draft.pair.child_table);
  const outdated =
    draft &&
    (draft.action === "create"
      ? !!draft.edge &&
        (!options?.some((e) => e.id === draft.edge?.id) ||
          [parent, child].some(
            (h) =>
              h && byId.get(h.table_id)?.mirror.version !== h.mirror.version,
          ))
      : !listing.pairs.some(
          (p) => p.id === draft.pair.id && p.version === draft.pair.version,
        ) || [parent, child].some((h) => !h || activeRun(h.mirror.state)));
  function save() {
    if (!draft || outdated || !parent || !child || locked) return;
    if (draft.action === "unpair") {
      change(
        {
          action: "unpair",
          id: draft.pair.id,
          expected_version: draft.pair.version,
        },
        "Mirrors unpaired. Both individual schedules remain paused.",
      );
      return;
    }
    if (!listing.enabled || !mode) return;
    const cadence =
      mode === "manual"
        ? { mode: "manual" as const }
        : { mode: "shared" as const, interval_minutes: Number(minutes) };
    if (draft.action === "create" && draft.edge)
      change(
        {
          action: "create",
          relationship_id: draft.edge.id,
          parent_version: parent.mirror.version,
          child_version: child.mirror.version,
          cadence,
        },
        "Mirrors paired. Both individual schedules are paused.",
      );
    else if (draft.action === "configure")
      change(
        {
          action: "configure",
          id: draft.pair.id,
          expected_version: draft.pair.version,
          cadence,
        },
        mode === "manual"
          ? "Shared schedule paused. Manual refresh is available."
          : "Shared schedule saved.",
      );
  }
  return (
    <section className="pair-panel" aria-label="Mirror pairs">
      <div className="source-tools">
        <h3 ref={heading} tabIndex={-1}>
          Mirror pairs
        </h3>
        {listing.enabled && !draft && (
          <button
            className="quiet"
            disabled={locked}
            onClick={() => void create()}
          >
            Pair mirrors
          </button>
        )}
      </div>
      {!listing.enabled ? (
        <p>
          Pairing is off. You can cancel an active refresh or unpair these
          mirrors.
        </p>
      ) : (
        !listing.pairs.length &&
        !draft && (
          <p>
            Publish two related mirrors together with one manual refresh or
            shared schedule.
          </p>
        )
      )}
      <div role="status" aria-atomic="true">
        {busy && !focusPair ? "Updating pair…" : notice}
      </div>
      {error && (
        <p role="alert" className="data-error">
          {error}
        </p>
      )}
      {draft && (
        <form
          className="sync-item"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h4 tabIndex={-1} ref={editor}>
            {draft.action === "create"
              ? "Review schedules"
              : draft.action === "unpair"
                ? "Unpair mirrors"
                : "Edit shared schedule"}
          </h4>
          {draft.action === "create" &&
            (!options ? (
              !error && <p role="status">Checking relationships…</p>
            ) : options.length || draft.edge ? (
              <label>
                Reviewed relationship
                <select
                  value={draft.edge?.id ?? ""}
                  onChange={(e) => {
                    const edge = options.find((x) => x.id === e.target.value);
                    setDraft({
                      action: "create",
                      edge,
                      parent: edge && byId.get(edge.parent_table),
                      child: edge && byId.get(edge.child_table),
                    });
                  }}
                >
                  <option value="">Choose two mirrors</option>
                  {options.map((e) => (
                    <option key={e.id} value={e.id}>
                      {byId.get(e.parent_table)?.name} →{" "}
                      {byId.get(e.child_table)?.name} · {e.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                No eligible relationships. Choose two published, idle standard
                mirrors from the same source with a reviewed relationship. Check
                source access and transfer size in each table.
              </p>
            ))}
          {parent && child && (
            <>
              <div className="sync-status">
                {[parent, child].map((h, i) => (
                  <div key={h.table_id}>
                    <strong>
                      {i ? "Child" : "Parent"} · {h.name}
                    </strong>
                    <span>
                      {h.source_name} · {h.mirror.source_table.table}
                    </span>
                    <span>{schedule(h)}</span>
                  </div>
                ))}
              </div>
              {draft.action === "unpair" ? (
                <p>
                  The shared schedule will end. Both tables keep their data and
                  saved settings. Resume each separately in its sync settings.
                </p>
              ) : (
                <>
                  <p>
                    {draft.action === "create"
                      ? "Both individual schedules will pause. "
                      : "Both individual schedules stay paused. "}
                    Each refresh publishes both mirrors together using their
                    saved methods.
                  </p>
                  <div className="pair-fields">
                    <label>
                      Pair schedule
                      <select
                        required
                        value={mode}
                        onChange={(e) => setMode(e.target.value)}
                      >
                        <option disabled value="">
                          Choose a schedule
                        </option>
                        <option value="manual">Manual only</option>
                        <option value="shared">Shared interval</option>
                      </select>
                    </label>
                    {mode === "shared" && (
                      <label>
                        Interval in minutes
                        <input
                          type="number"
                          required
                          min={1}
                          max={1440}
                          step={1}
                          value={minutes}
                          onChange={(e) => setMinutes(e.target.value)}
                        />
                      </label>
                    )}
                  </div>
                  {mode === "shared" && (
                    <p>
                      The next refresh is due one interval after saving. Choose
                      1 to 1,440 minutes.
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {outdated && (
            <p role="alert">
              Settings changed. Close this preview and review the latest
              schedules.
            </p>
          )}
          <div className="sync-actions">
            {parent && child && (
              <button
                className="primary"
                disabled={
                  locked ||
                  outdated ||
                  (draft.action !== "unpair" && (!mode || !listing.enabled))
                }
              >
                {draft.action === "unpair"
                  ? "Confirm unpair"
                  : draft.action === "create"
                    ? "Confirm pairing"
                    : "Save pair schedule"}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              className="quiet"
              onClick={() => begin()}
            >
              Close preview
            </button>
          </div>
        </form>
      )}
      {listing.pairs.map((pair) => {
        const a = byId.get(pair.parent_table),
          b = byId.get(pair.child_table);
        if (!a || !b || a.pair_id !== pair.id || b.pair_id !== pair.id)
          return (
            <p key={pair.id} role="status">
              Pair membership changed. Refresh Synchronization to review both
              members.
            </p>
          );
        const active = activeRun(a.mirror.state) || activeRun(b.mirror.state);
        const run =
          a.latest_pair_run_id && a.latest_pair_run_id === b.latest_pair_run_id
            ? a.latest_pair_run_id
            : undefined;
        const retry =
          run && ["failed", "cancelled"].includes(a.mirror.state)
            ? run
            : undefined;
        const label = a.name + " + " + b.name;
        function start(saved: boolean) {
          const body = {
            id: pair.id,
            expected_version: pair.version,
            use_saved_methods: saved,
            retry_pair_run_id: retry,
          };
          void act(
            ["refresh", body],
            (request_id) =>
              startPairRefresh(ws, { ...body, request_id }, token),
            "",
            pair.id,
          );
        }
        return (
          <article key={pair.id} className="sync-item" aria-label={label}>
            <div className="source-tools">
              <h4>{label}</h4>
              <strong className="sync-badge">
                {pair.interval_minutes
                  ? "Every " + pair.interval_minutes + " min"
                  : "Manual only"}
              </strong>
            </div>
            <p className="sync-contact">
              {a.source_name}
              {pair.next_run_at &&
                listing.enabled &&
                " · Next refresh " + time(pair.next_run_at)}
              {pair.missed_intervals > 0 &&
                " · Skipped intervals " + pair.missed_intervals}
            </p>
            <div
              role="status"
              aria-atomic="true"
              aria-live="polite"
              tabIndex={-1}
              ref={focusPair === pair.id ? progress : undefined}
            >
              {run &&
                label +
                  " · " +
                  (a.progress?.scheduled ? "Scheduled" : "Manual") +
                  " refresh " +
                  a.mirror.state.replaceAll("_", " ")}
            </div>
            <div className="sync-status">
              {[a, b].map((h, i) => (
                <div key={h.table_id}>
                  <strong>
                    {i ? "Child" : "Parent"} · {h.name}
                  </strong>
                  <span>{schedule(h)}</span>
                  <span>Last publication · {time(h.mirror.published_at)}</span>
                  <span>Source capture · {time(h.mirror.captured_at)}</span>
                  {h.mirror.state === "failed" && (
                    <span>{diagnostic(h.latest_error)[0]}</span>
                  )}
                  <div className="sync-actions">
                    <button
                      className="quiet"
                      aria-expanded={inspect === h.table_id}
                      onClick={() =>
                        setInspect(inspect === h.table_id ? "" : h.table_id)
                      }
                    >
                      Inspect {h.name}
                    </button>
                    <button
                      className="quiet"
                      aria-label={"Open table " + h.name}
                      onClick={() => onOpenTable(h.table_id)}
                    >
                      Open table
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {inspect === a.table_id || inspect === b.table_id ? (
              <section key={inspect}>
                <h5>Run history · {byId.get(inspect)?.name}</h5>
                {history(inspect === a.table_id ? a : b)}
              </section>
            ) : null}
            {pair.schedule_blocked_reason && (
              <p role="alert">
                Shared schedule blocked. Check the source and both grants. To
                renew access, unpair, save each table’s sync settings and pair
                again.
              </p>
            )}
            {retry && a.mirror.state === "failed" && (
              <p>
                Both previous publications are retained.{" "}
                {diagnostic(a.latest_error)[1]} Inspect each member for details.
                Unpair before changing individual settings.
              </p>
            )}
            {!draft && (
              <div className="sync-actions">
                {active ? (
                  <button
                    className="quiet"
                    disabled={locked || !run}
                    onClick={(event) => {
                      if (!run) return;
                      if (
                        !window.confirm(
                          "Cancel both reads? The previous publications and shared schedule will stay in place.",
                        )
                      ) {
                        event.currentTarget.focus();
                        return;
                      }
                      void act(
                        ["cancel", run],
                        (request_id) =>
                          cancelPairRefresh(
                            ws,
                            { request_id, pair_run_id: run },
                            token,
                          ),
                        "",
                        pair.id,
                      );
                    }}
                  >
                    Cancel pair refresh
                  </button>
                ) : (
                  <>
                    {listing.enabled && (
                      <>
                        <button
                          className="primary"
                          disabled={locked}
                          onClick={() => start(true)}
                        >
                          {retry ? "Retry pair" : "Refresh pair"}
                        </button>
                        {(a.mirror.incremental || b.mirror.incremental) && (
                          <button
                            className="quiet"
                            disabled={locked}
                            onClick={() => start(false)}
                          >
                            Full refresh of both
                          </button>
                        )}
                        <button
                          className="quiet"
                          disabled={locked}
                          onClick={() => begin({ action: "configure", pair })}
                        >
                          Edit pair schedule
                        </button>
                      </>
                    )}
                    <button
                      className="quiet"
                      disabled={locked}
                      onClick={() => begin({ action: "unpair", pair })}
                    >
                      Unpair
                    </button>
                  </>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
