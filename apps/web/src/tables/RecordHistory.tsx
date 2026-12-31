import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  recordHistory,
  undoChange,
  type RecordChange,
  type ManagedTable,
} from "@arcavin/api-client";

type Props = {
  table: ManagedTable;
  token: string;
  write: boolean;
  disabled: boolean;
  unauthorized: () => void;
  done: (text: string) => void;
  clear: () => void;
};
const states: Record<string, string> = {
  stale: "Record or schema changed",
  unsupported: "Undo unavailable for this edit",
  other_actor: "Only the original editor can undo",
  read_only: "Read only",
};
export function RecordHistory(props: Props) {
  const [open, set] = useState(false);
  return (
    <>
      <button
        className="quiet"
        aria-haspopup="dialog"
        disabled={props.disabled}
        onClick={() => set(true)}
      >
        Change history
      </button>
      {open && (
        <HistoryDialog
          {...props}
          key={JSON.stringify([
            props.table.id,
            props.table.version,
            props.table.fields.map((f) => [f.id, f.read_only]),
          ])}
          close={() => set(false)}
        />
      )}
    </>
  );
}

export function HistoryDialog({
  recordId,
  table,
  token,
  close,
  done,
  write,
  disabled,
  clear,
  unauthorized,
}: Props & { recordId?: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, list] = useState<RecordChange[]>(),
    [issue, fail] = useState(""),
    [saving, save] = useState(false);
  const [confirm, choose] = useState<{
    entry: RecordChange;
    request_id: string;
  }>();
  const [reload, refresh] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const auth = useRef(unauthorized);
  auth.current = unauthorized;
  useEffect(() => {
    let live = true;
    list(undefined);
    fail("");
    choose(undefined);
    recordHistory(table.workspace_id, table.id, token).then(
      (result) => {
        if (live)
          list(
            recordId
              ? result.filter((item) => item.record_ids.includes(recordId))
              : result,
          );
      },
      (e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) auth.current();
        else fail("History is unavailable. Check your access and refresh.");
      },
    );
    return () => {
      live = false;
    };
  }, [reload, table.id, table.workspace_id, token]);
  async function undo() {
    if (!confirm || !write || disabled || saving) return;
    save(true);
    fail("");
    try {
      await undoChange(table.workspace_id, table.id, token, {
        change_id: confirm.entry.id,
        request_id: confirm.request_id,
      });
      clear();
      close();
      done("Edit undone. Previous values restored.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        unauthorized();
        return;
      }
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        list(undefined);
        choose(undefined);
        fail(
          e.status === 409
            ? "A record or the table changed. No values were restored."
            : e.status === 400
              ? e.message + " No values were restored."
              : "Unable to undo. Check permissions and refresh history.",
        );
      } else
        fail(
          "Undo unconfirmed. Retry this request or refresh to check history.",
        );
    } finally {
      save(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="batch-dialog history-dialog"
      aria-labelledby="history-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <h2 id="history-title">
        {confirm ? "Undo this edit?" : "Change history"}
      </h2>
      <p>
        {confirm
          ? "Restore all changed fields together. This creates new record revisions and can trigger automations."
          : table.name +
            (recordId
              ? " · This record in the last 50 table edits"
              : " · Up to 50 recent edits from all pages")}
      </p>
      {issue && <p role="alert">{issue}</p>}
      {!issue && !items && <p role="status">Loading history…</p>}
      {items?.length === 0 && <p>No visible edits yet.</p>}
      {items?.length ? (
        <div
          className="history-list"
          key={confirm?.request_id}
          role="region"
          aria-label="Record edits"
          tabIndex={0}
        >
          {(confirm ? [confirm.entry] : items).map((item) => (
            <article key={item.id}>
              <strong>{item.actor}</strong> ·{" "}
              <time dateTime={item.changed_at}>
                {new Date(item.changed_at).toLocaleString()}
              </time>
              <p>
                {item.field_ids
                  .map(
                    (id) =>
                      table.fields.find((f) => f.id === id)?.name ??
                      "Unavailable field",
                  )
                  .join(", ")}
              </p>
              <details>
                <summary>
                  {item.record_ids.length}{" "}
                  {item.record_ids.length === 1 ? "record" : "records"}
                </summary>
                {item.record_ids.map((id) => (
                  <div key={id}>{id}</div>
                ))}
              </details>
              {!confirm &&
                (item.state === "available" && write ? (
                  <button
                    className="quiet"
                    disabled={disabled}
                    onClick={() =>
                      choose({ entry: item, request_id: crypto.randomUUID() })
                    }
                  >
                    Undo
                  </button>
                ) : (
                  <small>
                    {item.undone_at
                      ? "Undone · " + new Date(item.undone_at).toLocaleString()
                      : (states[item.state] ?? "Read only")}
                  </small>
                ))}
            </article>
          ))}
        </div>
      ) : null}
      <footer>
        {confirm ? (
          <>
            <button
              className="quiet"
              disabled={saving}
              onClick={() => {
                choose(undefined);
                refresh((n) => n + 1);
              }}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={disabled || saving || !write}
              onClick={() => void undo()}
            >
              {saving ? "Restoring…" : "Confirm undo"}
            </button>
          </>
        ) : (
          <>
            <button className="quiet" onClick={() => refresh((n) => n + 1)}>
              Refresh history
            </button>
            <button className="primary" onClick={close}>
              Close
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
