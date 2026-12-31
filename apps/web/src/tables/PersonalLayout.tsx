import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Button, Overlay } from "@arcavin/themes/react";
import {
  ApiError,
  getGridLayout,
  saveGridLayout,
  type GridColumn,
  type GridLayout,
  type FieldView,
} from "@arcavin/api-client";
import type { SearchScope } from "./AllPages";
import "./personal.css";

function move(list: GridColumn[], from: number, to: number) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
const clamp = (n: number) => Math.min(580, Math.max(110, Math.round(n)));
export function usePersonalLayout(
  source: FieldView[],
  scope: SearchScope,
  host: HTMLElement | null,
  blocked: boolean,
) {
  const { ws, target, token } = scope;
  const view = "view_id" in target;
  const key = JSON.stringify([ws, target, source.map((f) => f.id)]);
  const [saved, setSaved] = useState<GridLayout>();
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [draft, edit] = useState<GridColumn[]>();
  const [preview, resizePreview] = useState<GridColumn[]>();
  const [retry, reload] = useState(0);
  const [width, measure] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const active = useRef(0);
  const refresh = () => reload((n) => n + 1);
  useEffect(() => {
    const node = region.current;
    if (!node) return;
    const observer = new ResizeObserver(() => measure(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const request = new AbortController();
    setSaved(undefined);
    setProblem("");
    edit(undefined);
    resizePreview(undefined);
    setSaving(false);
    getGridLayout(
      ws,
      target,
      token,
      AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
    )
      .then((layout) => {
        if (!request.signal.aborted) setSaved(layout);
      })
      .catch((e) => {
        if (request.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) scope.unauthorized();
        else setProblem("Could not load your layout.");
      });
    return () => {
      request.abort();
      active.current++;
    };
  }, [key, token, retry]);
  const byId = new Map(source.map((f) => [f.id, f]));
  const existing = (saved?.columns ?? []).filter((c) => byId.has(c.field_id));
  const known = new Set(existing.map((c) => c.field_id));
  const defaults = source.map((f, i) => ({
    field_id: f.id,
    width: view ? 174 : 184,
    pinned: i === 0,
  }));
  const all: GridColumn[] = preview ?? [
    ...existing,
    ...defaults
      .filter((c) => !known.has(c.field_id))
      .map((c) => ({ ...c, pinned: !existing.length && c.pinned })),
  ];
  const shown = all.filter((c) => !c.hidden);
  const columns = shown.length ? shown : all;
  const fields = columns.map((c) => byId.get(c.field_id)!);
  const sizes = columns.map((c) => c.width);
  const disabled = blocked || saving || !saved || !!problem;
  async function save(next: GridColumn[]) {
    if (!saved || disabled) return;
    if (
      next.length === defaults.length &&
      next.every(
        (c, i) =>
          c.field_id === defaults[i]!.field_id &&
          !c.hidden &&
          c.width === defaults[i]!.width &&
          c.pinned === defaults[i]!.pinned,
      )
    )
      next = [];
    const run = active.current;
    setSaving(true);
    resizePreview(next.length ? next : defaults);
    try {
      const version = await saveGridLayout(ws, target, token, {
        request_id: crypto.randomUUID(),
        expected_version: saved.version,
        columns: next,
      });
      if (run === active.current) {
        setSaved({ version, columns: next });
        edit(undefined);
      }
    } catch (e) {
      if (run !== active.current) return;
      if (e instanceof ApiError && e.status === 401) scope.unauthorized();
      else
        setProblem(
          e instanceof ApiError && e.status === 409
            ? "Another session changed this layout."
            : "Could not confirm the layout change.",
        );
      edit(undefined);
    } finally {
      if (run === active.current) {
        resizePreview(undefined);
        setSaving(false);
      }
    }
  }
  function resize(index: number, w: number, temporary = false) {
    const next = all.map((c) =>
      c === columns[index] ? { ...c, width: clamp(w) } : c,
    );
    if (temporary) resizePreview(next);
    else void save(next);
  }
  function reorder(from: number, to: number) {
    if (from === to) return;
    const ordered = move(
      all,
      all.indexOf(columns[from]!),
      all.indexOf(columns[to]!),
    );
    void save(ordered.map((c, i) => ({ ...c, pinned: all[i]!.pinned })));
  }
  const heading = view ? 72 : 102;
  let offset = heading;
  const pins = columns.map((c) => {
    if (!c.pinned || width < 640 || offset + c.width > width - 240) {
      offset = Infinity;
      return {};
    }
    const left = offset;
    offset += c.width;
    return {
      "data-frozen": "true",
      style: { "--pin-left": left + "px" } as CSSProperties,
    };
  });
  const inset = sizes.reduce(
    (sum, w, i) => sum + (pins[i]?.style ? w : 0),
    heading,
  );
  const pinnedCount = draft?.filter((d) => d.pinned).length ?? 0;
  const tools =
    host &&
    createPortal(
      <>
        <Button
          kind="quiet"
          disabled={blocked || saving || (!saved && !problem)}
          onClick={() => (problem ? refresh() : edit(all))}
        >
          {problem ? "Retry layout" : saving ? "Saving layout…" : "My layout"}
        </Button>
        {problem && (
          <span role="alert" className="personal-issue">
            {problem}
          </span>
        )}
        {draft && (
          <Overlay
            title="My layout"
            close={() => {
              if (!saving) edit(undefined);
            }}
          >
            <section className="personal-layout">
              <p>
                Only you see these changes in this {view ? "view" : "table"}.
                Pin up to three columns. Pins pause when space is limited.
              </p>
              <div className="personal-columns">
                {draft.map((c, i) => {
                  const name = byId.get(c.field_id)!.name;
                  const count = pinnedCount;
                  return (
                    <div key={c.field_id} className="personal-row">
                      <strong>{name}</strong>
                      <label>
                        <input
                          type="checkbox"
                          checked={c.pinned}
                          disabled={saving || (!c.pinned && count >= 3)}
                          aria-label={"Pin " + name}
                          onChange={() => {
                            const next = move(
                              draft,
                              i,
                              c.pinned ? count - 1 : count,
                            );
                            edit(
                              next.map((d) =>
                                d === c ? { ...d, pinned: !d.pinned } : d,
                              ),
                            );
                          }}
                        />{" "}
                        Pin
                      </label>
                      <label>
                        <input
                          type="number"
                          min="110"
                          max="580"
                          aria-label={"Width of " + name}
                          value={c.width || ""}
                          disabled={saving}
                          onChange={(e) =>
                            edit(
                              draft.map((d) =>
                                d === c
                                  ? { ...d, width: Number(e.target.value) }
                                  : d,
                              ),
                            )
                          }
                        />{" "}
                        px
                      </label>
                      {([-1, 1] as const).map((dir) => (
                        <button
                          type="button"
                          key={dir}
                          className="quiet"
                          disabled={
                            saving || draft[i + dir]?.pinned !== c.pinned
                          }
                          aria-label={
                            "Move " + name + (dir < 0 ? " left" : " right")
                          }
                          onClick={() => edit(move(draft, i, i + dir))}
                        >
                          {dir < 0 ? "←" : "→"}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
              <small>
                Widths range from 110 to 580 px. Pinned columns appear first.
              </small>
              <div className="panel-actions">
                <Button
                  disabled={
                    saving ||
                    draft.some(
                      (c) =>
                        !Number.isInteger(c.width) ||
                        clamp(c.width) !== c.width,
                    )
                  }
                  onClick={() => void save(draft)}
                >
                  Save layout
                </Button>
                <Button
                  kind="quiet"
                  disabled={saving}
                  onClick={() => void save([])}
                >
                  Reset layout
                </Button>
                <Button
                  kind="quiet"
                  disabled={saving}
                  onClick={() => edit(undefined)}
                >
                  Cancel
                </Button>
              </div>
            </section>
          </Overlay>
        )}
      </>,
      host,
    );
  return {
    all,
    save,
    fields,
    togglePin(id: string) {
      const i = all.findIndex((c) => c.field_id === id),
        c = all[i];
      if (!c) return;
      const count = all.filter((x) => x.pinned).length;
      if (!c.pinned && count >= 3) return;
      void save(
        move(all, i, c.pinned ? count - 1 : count).map((x) =>
          x === c ? { ...x, pinned: !c.pinned } : x,
        ),
      );
    },
    sizes,
    resize,
    reorder,
    tools,
    disabled,
    region,
    pins,
    inset,
  };
}
