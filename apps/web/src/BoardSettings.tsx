import { useState } from "react";
import { Overlay, Button } from "@arcavin/themes/react";
import {
  ApiError,
  saveBoardLayout,
  type BoardLayout,
  type ViewPage,
  type FieldView,
} from "@arcavin/api-client";
import { useCommands } from "./relationships/common";

export function preference(page: ViewPage) {
  return (
    page.board_layouts?.personal.layout ?? page.board_layouts?.shared.layout
  );
}
export function cardFields(
  fields: FieldView[],
  lane: FieldView,
  config?: BoardLayout | null,
) {
  const title =
    fields.find((f) => f.id === config?.title && f !== lane) ??
    fields.find((f) => f.kind === "text" && !config?.details.includes(f.id)) ??
    fields.find((f) => f !== lane && !config?.details.includes(f.id));
  const choices = fields.filter((f) => f !== title && f !== lane);
  const details = config
    ? config.details.flatMap((id) => choices.filter((f) => f.id === id))
    : choices.slice(0, 3);
  return { title, details };
}

export function BoardSettings({
  page,
  fields,
  lane,
  shared,
  ws,
  view,
  token,
  close,
  saved,
  unauthorized,
}: {
  page: ViewPage;
  fields: FieldView[];
  lane: FieldView;
  shared: boolean;
  ws: string;
  view: string;
  token: string;
  close: () => void;
  saved: (layout: BoardLayout | null | undefined) => void;
  unauthorized: () => void;
}) {
  const slot = shared ? page.board_layouts.shared : page.board_layouts.personal;
  const initial =
    slot.layout ?? (!shared ? page.board_layouts.shared.layout : null);
  const [version] = useState(slot.version);
  const [draft, set] = useState<BoardLayout>(() => {
    const axis =
      shared && initial
        ? (fields.find((f) => f.id === initial.lane) ?? lane)
        : lane;
    const { title, details } = cardFields(fields, axis, initial);
    return {
      lane: axis.id,
      title: initial && !initial.title ? null : (title?.id ?? null),
      details: details.map((f) => f.id),
      compact: initial?.compact ?? false,
      hide_empty: initial?.hide_empty ?? false,
      open_board: initial?.open_board ?? true,
    };
  });
  const [busy, wait] = useState(false),
    [error, report] = useState("");
  const command = useCommands();
  const axes = fields.filter(
    (f) => f.kind === "single_select" || f.kind === "checkbox",
  );
  const choices = fields.filter((f) => f.id !== draft.lane);
  const update = (change: Partial<BoardLayout>) =>
    set((d) => {
      const next = { ...d, ...change };
      if (next.title === next.lane) next.title = null;
      next.details = next.details.filter(
        (id) => id !== next.lane && id !== next.title,
      );
      return next;
    });
  async function commit(reset: boolean) {
    const layout = reset ? null : draft;
    const body = { expected_version: version, shared, reset, layout };
    wait(true);
    report("");
    try {
      await command(["board", view, body], (request_id) =>
        saveBoardLayout(ws, view, token, { ...body, request_id }),
      );
      saved(
        shared
          ? (page.board_layouts.personal.layout ?? layout)
          : (layout ?? page.board_layouts.shared.layout),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return unauthorized();
      report(
        e instanceof ApiError && e.status === 409
          ? "This layout changed elsewhere. Close and refresh before saving again."
          : "Save unconfirmed. Check your access and refresh the view.",
      );
      wait(false);
    }
  }
  const stale = version !== slot.version;
  return (
    <Overlay
      title={shared ? "Shared board layout" : "My board layout"}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="board-settings">
        <p>
          {shared
            ? "Applies to everyone without a personal layout."
            : "Only you will see these changes. Reset to follow the shared layout."}
        </p>
        <label>
          Lane field
          <select
            value={draft.lane}
            onChange={(e) => update({ lane: e.target.value })}
          >
            {axes.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Card title
          <select
            value={draft.title ?? ""}
            onChange={(e) => update({ title: e.target.value || null })}
          >
            <option value="">Automatic</option>
            {choices.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Card details · {draft.details.length} of 6</legend>
          {draft.details.map((id, i) => {
            const name = fields.find((f) => f.id === id)?.name;
            return (
              <div key={id} className="board-detail">
                <span>{name}</span>
                <button
                  className="quiet"
                  disabled={!i}
                  aria-label={"Move " + name + " up"}
                  onClick={() => {
                    const details = [...draft.details];
                    details.splice(i, 1);
                    details.splice(i - 1, 0, id);
                    update({ details });
                  }}
                >
                  ↑
                </button>
                <button
                  className="quiet"
                  aria-label={"Remove " + name}
                  onClick={() =>
                    update({ details: draft.details.filter((x) => x !== id) })
                  }
                >
                  Remove
                </button>
              </div>
            );
          })}
          <select
            aria-label="Add card detail"
            value=""
            disabled={draft.details.length >= 6}
            onChange={(e) =>
              update({ details: [...draft.details, e.target.value] })
            }
          >
            <option disabled value="">
              Add a field…
            </option>
            {choices
              .filter(
                (f) => f.id !== draft.title && !draft.details.includes(f.id),
              )
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </fieldset>
        {(
          [
            ["compact", "Compact cards"],
            ["hide_empty", "Hide empty details"],
            ["open_board", "Open this view as a board"],
          ] as const
        ).map(([key, text]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={draft[key]}
              onChange={(e) => update({ [key]: e.target.checked })}
            />
            {text}
          </label>
        ))}
        {(error || stale) && (
          <p role="alert">
            {stale
              ? "Layout changed. Reopen to review the latest version."
              : error}
          </p>
        )}
        <div className="board-actions">
          <Button
            kind="primary"
            disabled={busy || stale}
            onClick={() => commit(false)}
          >
            {shared ? "Save shared layout" : "Save my layout"}
          </Button>
          {!!slot.layout && (
            <Button
              kind="quiet"
              disabled={busy || stale}
              onClick={() => commit(true)}
            >
              {shared ? "Reset shared layout" : "Use shared layout"}
            </Button>
          )}
          <Button kind="quiet" disabled={busy} onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </Overlay>
  );
}
