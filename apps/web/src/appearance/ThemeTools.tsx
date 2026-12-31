import { useEffect, useRef, useState } from "react";
import { ApiError } from "@arcavin/api-client";
import {
  portableTheme,
  readTheme,
  safeTheme,
  type ThemeDefinition,
} from "@arcavin/themes";
import { Button, ThemeScope, ThemeControls, Icon } from "@arcavin/themes/react";
import type { Controller } from "./useAppearance";
import "./builder.css";

function download(theme: ThemeDefinition) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(theme, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  a.download = theme.id + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

type Draft = { definition: ThemeDefinition; version?: number };
function fresh(shared: boolean) {
  return (shared ? "shared-" : "theme-") + crypto.randomUUID();
}

export function ThemeTools({
  model: m,
  owner,
}: {
  model: Controller;
  owner: boolean;
}) {
  const [draft, start] = useState<Draft>();
  const [error, fail] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const selected = m.resolve(m.next.theme_id);
  if (!selected || selected.error) return null;
  const { id, scope, version, definition } = selected;
  const { custom } = m.themes;
  function create() {
    fail("");
    const shared = m.scope === "workspace";
    const newId = fresh(shared);
    const base =
      scope === "builtin" || scope === m.scope
        ? { schemaVersion: 1 as const, id: newId, extends: id }
        : portableTheme(id, custom, newId);
    start({
      definition: {
        ...base,
        name: (selected!.theme.name + " copy").slice(0, 80),
      },
    });
  }
  async function load(f: File) {
    fail("");
    try {
      if (f.size > 65536)
        throw Error("Choose a theme file smaller than 64 KB.");
      const source = readTheme(await f.text(), custom);
      const copyId = fresh(m.scope === "workspace");
      // Imported IDs never grant publication or overwrite an existing entry.
      const parent = m.resolve(source.extends ?? "arcavin-classic");
      const imported =
        parent?.scope === "builtin" || parent?.scope === m.scope
          ? { ...source, id: copyId }
          : portableTheme(
              source.id,
              [...custom.filter((t) => t.id !== source.id), source],
              copyId,
            );
      start({ definition: imported });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to read the theme.");
    }
  }
  return (
    <div className="ap-buttons">
      {m.scope !== "installation" && (
        <>
          <Button icon="plus" onClick={create}>
            {m.scope === "workspace" ? "Create shared theme" : "Create theme"}
          </Button>
          {scope !== "builtin" && (scope === "personal" || owner) && (
            <Button
              icon="edit"
              onClick={() => {
                fail("");
                start({ definition, version });
              }}
            >
              {scope === "workspace" ? "Edit shared theme" : "Edit theme"}
            </Button>
          )}
          <input
            hidden
            ref={file}
            type="file"
            aria-label="Theme JSON"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void load(f);
            }}
          />
          <Button onClick={() => file.current?.click()}>Import</Button>
        </>
      )}
      <Button onClick={() => download(portableTheme(id, custom))}>
        Export
      </Button>
      {error && <span role="alert">{error}</span>}
      {draft && (
        <Builder initial={draft} model={m} close={() => start(undefined)} />
      )}
    </div>
  );
}

function Builder({
  initial,
  model: m,
  close,
}: {
  initial: Draft;
  model: Controller;
  close: () => void;
}) {
  const [value, set] = useState(initial.definition);
  const [mode, palette] = useState(m.mode(m.next));
  const [failure, fail] = useState("");
  const [busy, pending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const shared = value.id.startsWith("shared-");
  const parent = value.extends ?? "arcavin-classic";
  const base = m.resolve(parent)!.theme;
  const custom = [...m.themes.custom.filter((t) => t.id !== value.id), value];
  const { theme, error } = safeTheme(value.id, custom);
  const editing = initial.version !== undefined;
  function cancel() {
    if (
      !busy &&
      (value === initial.definition ||
        window.confirm("Discard unsaved theme edits?"))
    )
      close();
  }
  async function save() {
    if (error || busy) return;
    if (
      shared &&
      !window.confirm(
        "Save this theme for everyone in the workspace? Changes also affect themes that inherit from it.",
      )
    )
      return;
    pending(true);
    try {
      await m.storeTheme(value, initial.version);
      close();
    } catch (e) {
      fail(
        e instanceof ApiError && e.status === 409
          ? "Theme changed elsewhere. Export your draft before reloading."
          : "Could not save. Check permissions, theme limits and dependent themes.",
      );
      pending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="builder-title"
      className="theme-builder"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <fieldset disabled={busy}>
        <header>
          <h2 id="builder-title">
            <Icon name="palette" /> Theme builder
          </h2>
          <Button
            kind="quiet"
            aria-label="Close builder"
            icon="close"
            onClick={cancel}
          />
        </header>
        <div className="tb-body">
          <div className="tb-controls">
            <div className="tb-meta">
              <label>
                Theme name
                <input
                  maxLength={80}
                  value={value.name}
                  onChange={(e) => set({ ...value, name: e.target.value })}
                />
              </label>
              <label>
                Based on
                <select
                  value={parent}
                  onChange={(e) => set({ ...value, extends: e.target.value })}
                >
                  {m.themes.choices
                    .filter(
                      (t) =>
                        t.id !== value.id &&
                        (t.scope === "builtin" ||
                          t.scope === (shared ? "workspace" : "personal")),
                    )
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.theme.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <ThemeControls
              value={value}
              base={base}
              mode={mode}
              onChange={set}
            />
          </div>
          <div className="tb-preview">
            <div className="ap-line">
              <strong>Live preview</strong>
              <div className="r-choice">
                {(["light", "dark"] as const).map((v) => (
                  <button
                    key={v}
                    aria-pressed={mode === v}
                    onClick={() => palette(v)}
                  >
                    <Icon name={v === "dark" ? "moon" : "sun"} />
                    {v === "dark" ? "Dark" : "Light"}
                  </button>
                ))}
              </div>
            </div>
            <ThemeScope
              className="tb-sample"
              id={error ? parent : value.id}
              custom={error ? m.themes.custom : custom}
              appearance={mode}
              density={m.next.density}
            >
              <div>
                <div className="ap-line">
                  <strong>
                    <Icon name="grid" /> Projects
                  </strong>
                  <span className="r-btn" data-kind="primary">
                    <Icon name="plus" /> New
                  </span>
                </div>
                <table className="r-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      "Spring collection",
                      "Annual report",
                      "Launch campaign",
                    ].map((title, i) => (
                      <tr key={title}>
                        <td>{title}</td>
                        <td>
                          <span
                            className="r-status"
                            data-tone={["info", "warn", "success"][i]}
                          >
                            {["In progress", "In review", "Complete"][i]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ThemeScope>
            <p>
              Editing the {mode} palette. Typography, layout and effects apply
              to both modes.
            </p>
            <p>Use ↶ to restore an inherited value.</p>
            {value.author && <p>Author · {value.author}</p>}
            {theme.warnings.map((w) => (
              <p role="status" key={w}>
                {w}
              </p>
            ))}
          </div>
        </div>
        <footer>
          {(error || failure) && (
            <div role="alert">
              {error ? error + ". Preview shows the base theme." : failure}
            </div>
          )}
          <span>{shared ? "Shared with workspace" : "Personal theme"}</span>
          <Button
            kind="quiet"
            disabled={!!error}
            onClick={() => download(portableTheme(value.id, custom))}
          >
            Export draft
          </Button>
          <Button onClick={cancel}>Cancel</Button>
          <Button kind="primary" disabled={!!error} onClick={save}>
            {editing ? "Update theme" : shared ? "Publish theme" : "Save theme"}
          </Button>
        </footer>
      </fieldset>
    </dialog>
  );
}
