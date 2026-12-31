import { useLayoutEffect, useRef, useState } from "react";
import type { FieldView, RecordView } from "@arcavin/api-client";
import { formatted } from "./FieldValues";
import { spreadsheetText } from "./csv";
export function RowMenu({
  row,
  fields,
  table,
  trigger,
  x,
  y,
  close,
  open,
  history,
  duplicate,
  remove,
}: {
  row: RecordView;
  fields: FieldView[];
  table: string;
  trigger: HTMLElement;
  x: number;
  y: number;
  close: () => void;
  open: () => void;
  history: () => void;
  duplicate?: () => void;
  remove?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, warn] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.style.left =
      Math.max(6, Math.min(x, innerWidth - node.offsetWidth - 8)) + "px";
    node.style.top =
      Math.max(6, Math.min(y, innerHeight - node.offsetHeight - 8)) + "px";
    return () => node.close();
  }, [x, y]);
  function run(action?: () => void) {
    ref.current?.close();
    close();
    trigger.focus({ preventScroll: true });
    action?.();
  }
  async function copy(link = false) {
    try {
      const text = link
        ? location.origin +
          location.pathname +
          "#record=" +
          table +
          "/" +
          row.id
        : fields
            .map((f) => {
              const v = row.values[f.id];
              if (v == null) return "";
              const raw = formatted(f, v);
              return spreadsheetText(
                raw,
                ["decimal", "currency", "percent"].includes(f.kind),
              ).replace(/[\t\r\n]/g, " ");
            })
            .join("\t");
      await navigator.clipboard.writeText(text);
      run();
    } catch {
      warn(true);
    }
  }
  return (
    <dialog
      ref={ref}
      className="record-pop"
      aria-label="Record actions"
      onCancel={(e) => {
        e.preventDefault();
        run();
      }}
      onClick={(e) => {
        if (e.target === ref.current) run();
      }}
    >
      <button onClick={() => run(open)}>Open record</button>
      {duplicate && (
        <button onClick={() => run(duplicate)}>Duplicate record</button>
      )}
      <button onClick={() => void copy()}>Copy record</button>
      <button onClick={() => void copy(true)}>Copy record link</button>
      <button onClick={() => run(history)}>Record history</button>
      {remove && (
        <button className="danger" onClick={() => run(remove)}>
          Delete record
        </button>
      )}
      {error && <span role="alert">Clipboard unavailable</span>}
    </dialog>
  );
}
