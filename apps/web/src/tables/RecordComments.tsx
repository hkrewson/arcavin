import { useEffect, useState } from "react";
import {
  ApiError,
  addComment,
  recordComments,
  type RecordComment,
} from "@arcavin/api-client";
import { useCommands } from "../relationships/common";

export function RecordComments({
  ws,
  table,
  record,
  token,
  write,
  unauthorized,
}: {
  ws: string;
  table: string;
  record: string;
  token: string;
  write: boolean;
  unauthorized: () => void;
}) {
  const [items, list] = useState<RecordComment[]>();
  const [body, type] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState("");
  const [refresh, reload] = useState(0);
  const command = useCommands();
  useEffect(() => {
    let active = true;
    list(undefined);
    warn("");
    recordComments(ws, table, record, token).then(
      (rows) => {
        if (active) list(rows);
      },
      (err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) unauthorized();
        else warn("Unable to load comments.");
      },
    );
    return () => {
      active = false;
    };
  }, [ws, table, record, token, refresh]);
  async function submit() {
    if (!body.trim() || busy) return;
    setBusy(true);
    warn("");
    try {
      await command([ws, table, record, body], (request_id) =>
        addComment(ws, table, record, token, { request_id, body }),
      );
      type("");
      reload((n) => n + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) unauthorized();
      else warn("Comment not confirmed. Check access and retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="record-comments"
      aria-label="Record comments"
      data-dirty={!!body.trim()}
      aria-busy={busy}
    >
      <h3>Comments</h3>
      {write && items && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea
            aria-label="Add a comment"
            placeholder="Add a comment"
            rows={3}
            maxLength={4000}
            disabled={busy}
            value={body}
            onChange={(e) => type(e.target.value)}
          />
          <button className="primary" disabled={busy || !body.trim()}>
            Post comment
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className="quiet"
        disabled={busy}
        onClick={() => reload((n) => n + 1)}
      >
        Refresh comments
      </button>
      {items?.length === 0 && <p>No comments yet.</p>}
      {items?.map((item) => (
        <article key={item.id}>
          <strong>{item.author}</strong> ·{" "}
          <time>{new Date(item.created_at).toLocaleString()}</time>
          <p>{item.body}</p>
        </article>
      ))}
      {items?.length === 100 && <small>Showing the latest 100 comments.</small>}
    </section>
  );
}
