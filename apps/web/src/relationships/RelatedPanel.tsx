import { LinkPicker } from "./LinkPicker";
import { Icon } from "@arcavin/themes/react";
import { mayLeave, type Visit } from "../tables/RecordDrawer";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  getRelationshipGraph,
  getTable,
  getPermissions,
  queryRelatedRecords,
  editLinks,
  type LinkCandidate,
  createRelatedRecord,
  getRecord,
} from "@arcavin/api-client";
import type {
  ManagedTable,
  RecordView,
  RelationshipGraph,
  RecordPage,
  PermissionsView,
} from "@arcavin/api-client";
import { RecordEditor } from "../tables/RecordEditor";
import type { CellValues } from "../tables/RecordEditor";
import { message, recordLabel, useCommands } from "./common";
import type { Session } from "./common";
const empty: RecordPage = { records: [], next_cursor: null };
export function RelatedPanel({
  initialPath,
  restore,
  session,
  table,
  record,
  onOpenTable,
  onReferenceChange,
  onUnauthorized,
}: {
  initialPath?: string;
  restore?: Visit;
  session: Session;
  table: ManagedTable;
  record: RecordView;
  onReferenceChange: (row: RecordView) => void;
  onOpenTable: (
    table: string,
    record: string,
    path: string,
    after?: string,
  ) => void;
  onUnauthorized: () => void;
}) {
  const { token, identity } = session,
    ws = identity.workspace_id;
  const [graph, setGraph] = useState<RelationshipGraph>({
      occurrences: [],
      relationships: [],
    }),
    [graphLoading, setGraphLoading] = useState(true),
    [choice, setChoice] = useState(initialPath ?? ""),
    [target, setTarget] = useState<ManagedTable | null>(null),
    [rights, setRights] = useState<{
      origin: PermissionsView;
      target: PermissionsView;
    } | null>(null),
    [page, setPage] = useState<RecordPage>(empty),
    [linkIssue, setLinkIssue] = useState(""),
    [pickerRevision, setPickerRevision] = useState(record.revision),
    [linking, setLinking] = useState(false),
    [creating, setCreating] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [confirm, setConfirm] = useState<RecordView | null>(null),
    [originPresent, setOriginPresent] = useState(
      record.source?.present !== false,
    );
  const panel = useRef<HTMLElement>(null);
  const resumed = useRef(false);
  const after = useRef<string | undefined>(undefined),
    seq = useRef(0),
    active = useRef(true),
    busyRef = useRef(false),
    currentRecord = useRef(record);
  busyRef.current = busy;
  const command = useCommands();
  const [relationId, direction] = choice.split(":");
  const relation = graph.relationships.find((r) => r.id === relationId);
  const children = direction === "children";
  const targetId = relation
    ? children
      ? relation.child_table
      : relation.parent_table
    : "";
  const options = graph.relationships.flatMap((r) => [
    ...(r.parent_table === table.id
      ? [{ value: r.id + ":children", label: r.name + " · children" }]
      : []),
    ...(r.child_table === table.id
      ? [{ value: r.id + ":parent", label: r.name + " · parent" }]
      : []),
  ]);
  const first = options[0]?.value;
  useEffect(() => {
    if (!choice && first) setChoice(first);
  }, [first]);
  function fail(e: unknown) {
    if (!active.current) return;
    if (e instanceof ApiError && e.status === 401) {
      onUnauthorized();
      return;
    }
    setError(message(e));
    if (e instanceof ApiError && [403, 404].includes(e.status)) {
      setTarget(null);
      setRights(null);
      setPage(empty);
      setCreating(false);
      setLinking(false);
      setConfirm(null);
    }
  }
  useEffect(() => {
    active.current = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await getRelationshipGraph(ws, token);
        if (!stopped) setGraph(next);
      } catch (e) {
        if (!stopped) fail(e);
      }
      if (!stopped) {
        setGraphLoading(false);
        timer = setTimeout(poll, 5000);
      }
    }
    void poll();
    return () => {
      stopped = true;
      active.current = false;
      seq.current++;
      clearTimeout(timer);
    };
  }, [ws, token]);
  async function load() {
    if (!relation || !targetId) return;
    const run = ++seq.current;
    try {
      const [t, origin, tr, records, current] = await Promise.all([
        getTable(ws, targetId, token),
        getPermissions(ws, table.id, token),
        getPermissions(ws, targetId, token),
        queryRelatedRecords(
          ws,
          relation.id,
          {
            record_id: record.id,
            direction: children ? "children" : "parent",
            after: after.current,
          },
          token,
        ),
        getRecord(ws, table.id, record.id, token),
      ]);
      if (!active.current || run !== seq.current) return;
      setTarget(t);
      setRights({ origin, target: tr });
      setPage(records);
      currentRecord.current = current;
      setOriginPresent(current.source?.present !== false);
      setError("");
      const associationAllowed =
        relation.kind === "platform"
          ? tr.write && origin.write
          : children
            ? tr.write
            : origin.write;
      if (!associationAllowed) {
        setLinking(false);
        setConfirm(null);
      }
      if (
        !tr.write ||
        (relation.kind === "platform" && !origin.write) ||
        current.source?.present === false
      )
        setCreating(false);
    } catch (e) {
      if (run === seq.current) fail(e);
    } finally {
      if (active.current && run === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    seq.current++;
    after.current =
      !resumed.current && choice === restore?.path
        ? restore?.relatedAfter
        : undefined;
    setPage(empty);
    setTarget(null);
    setRights(null);
    setLinkIssue("");
    setCreating(false);
    setLinking(false);
    setConfirm(null);
    setError("");
    setLoading(!!relation);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!busyRef.current) await load();
      if (!stopped) timer = setTimeout(poll, 3000);
    }
    if (relation) void poll();
    return () => {
      stopped = true;
      seq.current++;
      clearTimeout(timer);
    };
  }, [relationId, direction, targetId]);
  // A filtered graph is authoritative: remove data when either endpoint becomes hidden.
  useEffect(() => {
    if (choice && !relation) {
      seq.current++;
      setTarget(null);
      setRights(null);
      setPage(empty);
      setCreating(false);
      setLinking(false);
      setConfirm(null);
    }
  }, [graph, choice]);
  useEffect(() => {
    if (
      !initialPath ||
      !relation ||
      choice !== initialPath ||
      loading ||
      !target ||
      resumed.current
    )
      return;
    const el = panel.current;
    if (!el) return;
    resumed.current = true;
    const drawer = el.closest("dialog");
    const link = Array.from(
      el.querySelectorAll<HTMLElement>("[data-linked-id]"),
    ).find((node) => node.dataset.linkedId === restore?.link);
    if (restore && drawer && link) {
      drawer.scrollTop = restore.drawerTop;
      link.focus({ preventScroll: true });
    } else {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "start" });
    }
  }, [choice, initialPath, relation, loading, target, restore]);
  const nativeReference = (children ? target : table)?.fields.find(
    (f) => f.id === relation?.child_field,
  );
  const writableAssociation =
    !relation?.mirror_child_field &&
    (relation?.kind === "platform"
      ? !!rights?.origin.write && !!rights?.target.write
      : !!nativeReference &&
        !nativeReference.read_only &&
        !nativeReference.source_column &&
        (children ? !!rights?.target.write : !!rights?.origin.write));
  const canCreate =
    children && writableAssociation && !target?.mirror && originPresent;
  const canPick =
    writableAssociation &&
    originPresent &&
    (children || page.records.length === 0);
  function startPicker() {
    if (!mayLeave(panel.current)) return;
    setNotice("");
    setLinkIssue("");
    setCreating(false);
    setConfirm(null);
    setPickerRevision(currentRecord.current.revision);
    setLinking(true);
  }
  async function create(values: CellValues) {
    if (!relation) return;
    setBusy(true);
    setError("");
    try {
      const body = { parent_record: record.id, values };
      await command(["related-create", relation.id, body], (request_id) =>
        createRelatedRecord(ws, relation.id, { ...body, request_id }, token),
      );
      setCreating(false);
      setNotice("Related record created.");
      after.current = undefined;
      await load();
    } catch (e) {
      fail(e);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function changeLinks(
    rows: Pick<LinkCandidate, "id" | "revision">[],
    linked: boolean,
  ) {
    if (!relation || !target || !rows.length || busy || !writableAssociation)
      return;
    if (
      relation.kind === "native" &&
      !children &&
      panel.current?.closest('.record-editor[data-dirty="true"]')
    ) {
      setLinkIssue(
        "Save or discard your field edits before changing this parent.",
      );
      return;
    }
    const origin = { id: record.id, expected_revision: pickerRevision };
    const chosen = rows.map((row) => ({
      id: row.id,
      expected_revision: row.revision,
    }));
    const body = {
      parent: children ? origin : chosen[0]!,
      children: children ? chosen : [origin],
      linked,
    };
    setBusy(true);
    setLinkIssue("");
    setNotice("");
    try {
      await command(["links", relation.id, body], (request_id) =>
        editLinks(ws, relation.id, token, { ...body, request_id }),
      );
      if (!active.current) return;
      setLinking(false);
      setConfirm(null);
      setNotice(
        linked
          ? rows.length === 1
            ? "Record linked."
            : rows.length + " records linked."
          : "Association removed. Both records are retained.",
      );
      after.current = undefined;
      await load();
      if (
        active.current &&
        relation.kind === "native" &&
        !children &&
        !panel.current
          ?.closest(".record-editor")
          ?.matches('[data-dirty="true"]')
      ) {
        onReferenceChange(currentRecord.current);
      }
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) fail(e);
      else
        setLinkIssue(
          e instanceof ApiError && e.status === 409
            ? "A record or association changed. No links were changed. Cancel and review the relationship again."
            : message(e),
        );
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-busy={busy}
      className="related-panel"
      aria-label="Related records"
    >
      <h3>Related records</h3>
      {graphLoading ? (
        <p role="status">Loading relationship paths…</p>
      ) : options.length === 0 ? (
        <p>No visible relationships for this table.</p>
      ) : (
        <>
          {options.length <= 4 && (
            <div
              role="group"
              className="rel-modes"
              aria-label="Choose relationship"
            >
              {options.map((o) => (
                <button
                  className="quiet"
                  type="button"
                  aria-pressed={choice === o.value}
                  disabled={busy}
                  key={o.value}
                  onClick={() => {
                    if (mayLeave(panel.current)) {
                      setChoice(o.value);
                      setNotice("");
                    }
                  }}
                >
                  {o.label
                    .replace(" · children", " · Many")
                    .replace(" · parent", " · One")}
                </button>
              ))}
            </div>
          )}
          <label className={options.length <= 4 ? "rel-select" : ""}>
            Relationship path
            <select
              disabled={busy}
              value={choice}
              onChange={(e) => {
                if (!mayLeave(panel.current)) return;
                setChoice(e.target.value);
                setNotice("");
              }}
            >
              <option value="">Choose a relationship</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {relation && (
            <>
              <p className="subtle">
                {children ? "Children" : "Parent"} ·{" "}
                {relation.mirror_child_field
                  ? "Source relationship · Read only"
                  : relation.kind === "native"
                    ? "Native reference"
                    : "Platform link"}
                {target ? ` · ${target.name}` : ""}
              </p>
              {loading ? (
                <p role="status">Loading related records…</p>
              ) : (
                target && (
                  <>
                    <div className="related-list">
                      {page.records.map((r) => (
                        <div key={r.id}>
                          <button
                            className="text-button"
                            disabled={busy}
                            data-linked-id={r.id}
                            onClick={() =>
                              onOpenTable(
                                target.id,
                                r.id,
                                choice,
                                after.current,
                              )
                            }
                          >
                            <Icon name="open" />
                            {recordLabel(target, r)}
                          </button>
                          {r.source?.present === false && (
                            <span className="readonly-badge">
                              Absent from source · retained
                            </span>
                          )}
                          {writableAssociation &&
                            !nativeReference?.validation?.required && (
                              <button
                                className="quiet"
                                disabled={busy}
                                onClick={() => {
                                  if (!mayLeave(panel.current)) return;
                                  setCreating(false);
                                  setLinking(false);
                                  setLinkIssue("");
                                  setPickerRevision(
                                    currentRecord.current.revision,
                                  );
                                  setConfirm(r);
                                }}
                              >
                                Remove association with {recordLabel(target, r)}
                              </button>
                            )}
                        </div>
                      ))}
                    </div>
                    {page.records.length === 0 && (
                      <p>No related records on this page.</p>
                    )}
                    <div className="panel-actions">
                      <button
                        className="quiet"
                        disabled={busy}
                        onClick={() => {
                          after.current = undefined;
                          void load();
                        }}
                      >
                        First related page
                      </button>
                      <button
                        className="quiet"
                        disabled={busy || !page.next_cursor}
                        onClick={() => {
                          after.current = page.next_cursor ?? undefined;
                          void load();
                        }}
                      >
                        Next related page
                      </button>
                    </div>
                    {confirm && (
                      <div className="review-box">
                        <p>
                          Remove this association with{" "}
                          {recordLabel(target, confirm)}? Both records will
                          remain.
                        </p>
                        <button
                          className="danger"
                          disabled={busy}
                          onClick={() => void changeLinks([confirm], false)}
                        >
                          Confirm removal
                        </button>
                        <button
                          className="quiet"
                          disabled={busy}
                          onClick={() => setConfirm(null)}
                        >
                          Keep association
                        </button>
                      </div>
                    )}
                    <div className="panel-actions">
                      {canCreate && (
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() => {
                            if (!mayLeave(panel.current)) return;
                            setConfirm(null);
                            setLinkIssue("");
                            setNotice("");
                            setCreating(true);
                            setLinking(false);
                          }}
                        >
                          Create related record
                        </button>
                      )}
                      {canPick && !linking && (
                        <button
                          className="quiet"
                          disabled={busy}
                          onClick={startPicker}
                        >
                          Link existing record
                        </button>
                      )}
                    </div>
                    {!originPresent && (
                      <p className="permission-note">
                        This source record is absent. Existing associations are
                        retained; new associations are unavailable.
                      </p>
                    )}
                    {linking && canPick && (
                      <LinkPicker
                        key={JSON.stringify([
                          choice,
                          target.version,
                          target.fields.map((f) => [f.id, f.read_only]),
                        ])}
                        ws={ws}
                        token={token}
                        record={record.id}
                        relationship={relation.id}
                        children={children}
                        busy={busy}
                        denied={fail}
                        cancel={() => {
                          setLinking(false);
                          setLinkIssue("");
                        }}
                        commit={(items) => void changeLinks(items, true)}
                      />
                    )}
                    {linkIssue && (
                      <p role="alert" className="data-error">
                        {linkIssue}
                      </p>
                    )}
                    {creating && canCreate && (
                      <div
                        className="related-create"
                        role="region"
                        aria-label="Create related record"
                      >
                        <p>
                          Parent: {recordLabel(table, record)}. The relationship
                          supplies its reference automatically.
                        </p>
                        <RecordEditor
                          fields={target.fields.filter(
                            (f) => f.id !== relation.child_field,
                          )}
                          record={null}
                          busy={busy}
                          canWrite={true}
                          onSave={(v) => void create(v)}
                          onClose={() => {
                            if (mayLeave(panel.current)) setCreating(false);
                          }}
                          onDelete={() => {}}
                          onReload={() => {}}
                        />
                      </div>
                    )}
                  </>
                )
              )}
            </>
          )}
        </>
      )}
      {error && (
        <p className="data-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="data-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
