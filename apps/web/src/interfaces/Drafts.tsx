import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  interfaceDrafts,
  type InterfaceVersion,
  type SaveInterface,
} from "@arcavin/api-client";
import type { Layout } from "./layout";

export type DraftSource = {
  ws: string;
  token: string;
  view: string;
  unauthorized: () => void;
};

type Edit = { base: InterfaceVersion; name: string; layout: Layout };

export function useDrafts(source: DraftSource, local: Layout) {
  const api = interfaceDrafts(source.ws, source.token, source.view);
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<InterfaceVersion[]>([]);
  const [edit, setEdit] = useState<Edit>();
  const [copy, setCopy] = useState<string>();
  const [history, setHistory] = useState<InterfaceVersion[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [older, setOlder] = useState(false);
  const last = useRef<{ key: string; body: SaveInterface } | undefined>(
    undefined,
  );
  const dirty = Boolean(
    copy?.trim() ||
    (edit &&
      (edit.name !== edit.base.name ||
        JSON.stringify(edit.layout) !== JSON.stringify(edit.base.layout))),
  );
  const current = edit?.layout ?? local;

  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function select(item?: InterfaceVersion) {
    if (item && !item.layout) return;
    setEdit(
      item?.layout
        ? { base: item, layout: item.layout, name: item.name }
        : undefined,
    );
    setCopy(undefined);
    setHistory(undefined);
    setError("");
    setMessage("");
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        source.unauthorized();
        return;
      }
      setError(
        err instanceof ApiError && err.status === 409
          ? "The draft changed, its name is taken or this view has 100 drafts. Save a copy under another name or reload the latest version."
          : err instanceof ApiError && err.status === 400
            ? "Check the name and visible fields before saving."
            : "Could not reach your drafts. Check your connection and access, then retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    api.list().then(
      (items) => {
        if (active) {
          setList(items);
          setLoading(false);
        }
      },
      (e) => {
        if (!active) return;
        setLoading(false);
        if (e instanceof ApiError && e.status === 401) source.unauthorized();
        else
          setError(
            "Private drafts are unavailable. Your browser layout is still available.",
          );
      },
    );
    return () => {
      active = false;
    };
  }, [source.ws, source.token, source.view]);

  function save() {
    const name = (copy ?? edit?.name ?? "").trim();
    const base = copy === undefined ? edit?.base : undefined;
    if (!name) return;
    void run(async () => {
      const input = {
        name,
        layout: current,
        id: base?.id ?? null,
        expected_version: base?.version ?? 0,
      };
      const key = JSON.stringify(input);
      if (last.current?.key !== key)
        last.current = {
          key,
          body: { ...input, request_id: crypto.randomUUID() },
        };
      const result = await api.save(last.current.body);
      last.current = undefined;
      const saved = {
        ...result,
        name,
        layout: current,
        saved_at: new Date().toISOString(),
      };
      setList((items) => [saved, ...items.filter((i) => i.id !== saved.id)]);
      select(saved);
      setMessage("Saved version " + result.version + ".");
    });
  }
  function reload() {
    if (dirty && !window.confirm("Discard unsaved interface changes?")) return;
    void run(async () => {
      const items = await api.list();
      setList(items);
      const latest = items.find((i) => i.id === edit?.base.id);
      select(latest?.layout ? latest : undefined);
    });
  }
  function versions(before?: number) {
    if (!edit) return;
    const id = edit.base.id;
    void run(async () => {
      const rows = await api.history(id, before);
      setHistory((prev) => (before ? [...(prev ?? []), ...rows] : rows));
      setOlder(rows.length === 25 && rows.at(-1)!.version > 1);
    });
  }
  const controls = (
    <section
      className="if-drafts"
      aria-label="Private drafts"
      aria-busy={busy}
      data-dirty={dirty}
    >
      <fieldset disabled={busy || loading} className="if-tools">
        <label>
          Layout
          <select
            aria-label="Layout"
            value={edit?.base.id ?? ""}
            onChange={(e) => {
              if (document.querySelector('.publication[aria-busy="true"]'))
                return;
              if (
                document.querySelector('.publication[data-dirty="true"]') &&
                !window.confirm("Discard audience changes?")
              )
                return;
              if (
                !dirty ||
                window.confirm("Discard unsaved interface changes?")
              )
                select(list.find((i) => i.id === e.target.value));
            }}
          >
            <option value="">This browser</option>
            {list.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.layout}>
                {item.name} · v{item.version}
                {!item.layout ? " · Fields unavailable" : ""}
              </option>
            ))}
          </select>
        </label>
        {edit && copy === undefined && (
          <>
            <label>
              Draft name
              <input
                maxLength={120}
                value={edit.name}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </label>
            <button
              className="primary"
              disabled={!dirty || !edit.name.trim()}
              onClick={save}
            >
              Save version
            </button>
            <button
              className="quiet"
              aria-expanded={!!history}
              onClick={() => (history ? setHistory(undefined) : versions())}
            >
              History
            </button>
          </>
        )}
        {copy === undefined ? (
          <button
            className="quiet"
            onClick={() => {
              setCopy("");
              setHistory(undefined);
              setError("");
              setMessage("");
            }}
          >
            {edit ? "Save a copy" : "Save as draft"}
          </button>
        ) : (
          <>
            <label>
              New draft name
              <input
                maxLength={120}
                value={copy}
                onChange={(e) => setCopy(e.target.value)}
              />
            </label>
            <button className="primary" disabled={!copy.trim()} onClick={save}>
              Create private draft
            </button>
            <button className="quiet" onClick={() => setCopy(undefined)}>
              Cancel
            </button>
          </>
        )}
        <button className="quiet" onClick={reload}>
          Reload drafts
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <p role="status">
        {dirty
          ? "Unsaved changes"
          : message ||
            (edit
              ? "Private draft · Version " + edit.base.version
              : "Only you can open drafts saved to your account.")}
      </p>
      {history && edit && (
        <section aria-label="Version history">
          <h3>Version history</h3>
          <p>
            Load a version to preview its layout with current records. Save it
            as a new version to restore it.
          </p>
          <ol>
            {history.map((row) => (
              <li key={row.version}>
                <strong>
                  v{row.version} · {row.name}
                </strong>
                <time dateTime={row.saved_at}>
                  {new Date(row.saved_at).toLocaleString()}
                </time>
                {row.layout ? (
                  <button
                    disabled={busy}
                    className="quiet"
                    onClick={() => {
                      if (
                        dirty &&
                        !window.confirm(
                          "Replace unsaved changes with this version?",
                        )
                      )
                        return;
                      if (row.layout)
                        setEdit({
                          ...edit,
                          name: row.name,
                          layout: row.layout,
                        });
                      setError("");
                      setMessage("Loaded version " + row.version + ".");
                    }}
                  >
                    Load v{row.version}
                  </button>
                ) : (
                  <span>Fields unavailable</span>
                )}
              </li>
            ))}
          </ol>
          {older && (
            <button
              className="quiet"
              disabled={busy}
              onClick={() => versions(history.at(-1)?.version)}
            >
              Older versions
            </button>
          )}
        </section>
      )}
    </section>
  );
  return {
    controls,
    unavailable: list.filter((item) => !item.layout),
    dirty,
    busy,
    edit,
    change: (layout: Layout) => {
      if (edit) setEdit({ ...edit, layout });
    },
  };
}
