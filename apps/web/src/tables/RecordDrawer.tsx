import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button, Icon } from "@arcavin/themes/react";
import type { ManagedTable, RecordView } from "@arcavin/api-client";
import { recordLabel } from "../relationships/common";
import "./drawer.css";

export type Visit = {
  table: string;
  record: string;
  path: string;
  after?: string;
  relatedAfter?: string;
  link: string;
  left: number;
  top: number;
  scroll: number;
  drawerTop: number;
};
export function mayLeave(container: ParentNode | null) {
  if (
    container?.querySelector(
      '.if-drafts[aria-busy="true"],.publication[aria-busy="true"]',
    )
  )
    return false;
  if (
    container?.querySelector('.publication[data-dirty="true"]') &&
    !window.confirm("Discard audience changes?")
  )
    return false;
  if (container?.querySelector('.saved-views .view-builder[aria-busy="true"]'))
    return false;
  if (
    container?.querySelector('.saved-views .view-builder[data-dirty="true"]') &&
    !window.confirm("Discard unsaved view changes?")
  )
    return false;
  if (container?.querySelector(".auto-editor"))
    return window.confirm("Discard unsaved automation changes?");
  if (container?.querySelector('.if-drafts[data-dirty="true"]'))
    return window.confirm("Discard unsaved interface changes?");
  if (
    container?.querySelector(
      '.record-drawer[aria-busy=true],.record-drawer [aria-busy="true"]',
    )
  )
    return false;
  return (
    !container?.querySelector(
      '.entry-active[data-dirty=true],.record-drawer [data-dirty="true"]',
    ) || window.confirm("Discard unsaved record changes?")
  );
}
export function RecordDrawer({
  comments,
  related = true,
  table,
  record,
  rows,
  back,
  step,
  close,
  busy,
  children,
  error,
  notice,
}: {
  comments?: ReactNode;
  related?: boolean;
  table: Pick<ManagedTable, "fields" | "name" | "id">;
  record: RecordView | null;
  rows: RecordView[];
  back?: () => void;
  step: (record: RecordView) => void;
  close: () => void;
  busy: boolean;
  children: ReactNode;
  error: string;
  notice: string;
}) {
  const [discussion, setDiscussion] = useState(false);
  const [visited, visit] = useState(false);
  function show(value: boolean) {
    if (value) visit(true);
    setDiscussion(value);
  }
  const [wide, resize] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const index = rows.findIndex((r) => r.id === record?.id);
  useLayoutEffect(() => {
    const node = dialog.current!;
    const small = matchMedia("(max-width: 1100px)");
    function display() {
      const focused = document.activeElement;
      const restore =
        node.open && focused instanceof HTMLElement && node.contains(focused);
      if (node.open) node.close();
      if (wide || small.matches) node.showModal();
      else node.show();
      if (restore) {
        focused.focus({ preventScroll: true });
        focused.scrollIntoView({ block: "nearest" });
      }
    }
    display();
    small.addEventListener("change", display);
    return () => {
      small.removeEventListener("change", display);
      node.close();
    };
  }, [wide]);
  useLayoutEffect(() => {
    const node = dialog.current!;
    visit(false);
    show(false);
    node.scrollTop = 0;
    if (node.querySelector(".delete-confirm")) {
      jump(".delete-confirm button.quiet");
      return;
    }
    node
      .querySelector<HTMLElement>(".drawer-title")
      ?.focus({ preventScroll: true });
  }, [record?.id, table.id]);
  function jump(selector: string) {
    const target = dialog.current?.querySelector<HTMLElement>(selector);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    }
  }
  const name = record ? recordLabel(table, record) : "New record";
  return (
    <dialog
      ref={dialog}
      className={"record-drawer" + (wide ? " record-wide" : "")}
      aria-busy={busy}
      aria-label={table.name + " record"}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          if (!busy) close();
        }
      }}
    >
      <div className="drawer-head">
        <div className="drawer-line">
          {back && (
            <Button disabled={busy} icon="left" onClick={back}>
              Back
            </Button>
          )}
          <span className="drawer-table">
            <Icon name="table" />
            {table.name}
          </span>
          {index >= 0 && (
            <>
              <Button
                kind="quiet"
                icon="left"
                aria-label="Previous record"
                disabled={busy || index === 0}
                onClick={() => step(rows[index - 1]!)}
              />
              <span>
                {index + 1} / {rows.length}
              </span>
              <Button
                kind="quiet"
                icon="right"
                aria-label="Next record"
                disabled={busy || index === rows.length - 1}
                onClick={() => step(rows[index + 1]!)}
              />
            </>
          )}
          <button
            className="quiet record-resize"
            title={wide ? "Show side drawer" : "Expand record"}
            aria-label={wide ? "Show side drawer" : "Expand record"}
            onClick={() => resize(!wide)}
          >
            {wide ? "↙" : "⤢"}
          </button>
          <Button
            icon="close"
            kind="quiet"
            aria-label="Close drawer"
            disabled={busy}
            onClick={close}
          />
        </div>
        <div className="drawer-title" tabIndex={-1} title={name}>
          {name}
        </div>
        {record && related && (
          <div className="drawer-line">
            <Button
              kind="quiet"
              icon="fields"
              onClick={() => {
                show(false);
                requestAnimationFrame(() => jump(".record-editor"));
              }}
            >
              Fields
            </Button>
            <Button
              kind="quiet"
              icon="map"
              onClick={() => {
                show(false);
                requestAnimationFrame(() => jump(".related-panel"));
              }}
            >
              Related records
            </Button>
            {comments && (
              <button
                className="quiet"
                aria-expanded={discussion}
                onClick={() => {
                  show(!discussion);
                  if (!discussion)
                    requestAnimationFrame(() =>
                      jump(
                        ".record-comments textarea, .record-comments button",
                      ),
                    );
                }}
              >
                Comments
              </button>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="data-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="data-notice">
            {notice}
          </p>
        )}
      </div>
      <div className="record-body">
        <div hidden={!!comments && discussion && !wide}>{children}</div>
        {comments && <div hidden={!discussion}>{visited && comments}</div>}
      </div>
    </dialog>
  );
}
