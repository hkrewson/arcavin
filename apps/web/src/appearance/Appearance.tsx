import { ThemeTools } from "./ThemeTools";
import { useState, type CSSProperties } from "react";
import { Button, Icon, Overlay, ThemeScope } from "@arcavin/themes/react";
import { themeVariables } from "@arcavin/themes";
import { keys, scopes, type Scope, type Controller } from "./useAppearance";
import "./appearance.css";

function Failure({ model: m }: { model: Controller }) {
  return (
    <div role="alert" className="ap-error">
      {m.failure}{" "}
      <Button disabled={m.pending} onClick={m.reload}>
        {m.dirty ? "Discard and reload" : "Reload"}
      </Button>
    </div>
  );
}
export function PreviewBar({
  model: m,
  settings,
  open,
}: {
  model: Controller;
  settings: boolean;
  open: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  if (!m.dirty) return null;
  return (
    <div className="ap-bar">
      <strong role="status">
        {m.compare ? "Saved appearance" : "Live preview"} · {scopes[m.scope]}
      </strong>
      <div className="ap-buttons">
        {!settings && (
          <Button kind="quiet" onClick={open}>
            Appearance
          </Button>
        )}
        <Button disabled={m.pending} onClick={m.toggle}>
          {m.compare ? "Show preview" : "Compare saved"}
        </Button>
        <Button disabled={m.pending} onClick={m.revert}>
          Revert
        </Button>
        <Button
          kind="primary"
          disabled={m.invalid || m.compare || m.pending || !!m.failure}
          onClick={() =>
            m.scope === "personal" ? void m.save() : setConfirm(true)
          }
        >
          {m.pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
      {m.failure && <Failure model={m} />}
      {confirm && (
        <Overlay
          title={"Save " + scopes[m.scope].toLowerCase() + "?"}
          close={() => setConfirm(false)}
        >
          <p>
            This changes the default for everyone in this {m.scope}. Individual
            overrides take priority.
          </p>
          <div className="ap-buttons">
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              kind="primary"
              onClick={() => {
                setConfirm(false);
                void m.save();
              }}
            >
              Save defaults
            </Button>
          </div>
        </Overlay>
      )}
    </div>
  );
}
const labels = { theme_id: "Theme", mode: "Appearance", density: "Density" };
function Comparison({ model: m }: { model: Controller }) {
  const changes = Object.keys(m.after).filter(
    (k) => m.before[k] !== m.after[k],
  );
  function show(value: string) {
    return (
      <span>
        {value.startsWith("#") && <i style={{ background: value }} />}
        {value}
      </span>
    );
  }
  return (
    <section className="ap-compare">
      <h2>Review changes</h2>
      <div className="ap-diff">
        <strong>Setting</strong>
        <strong>Saved</strong>
        <strong>Preview</strong>
      </div>
      {keys
        .filter(
          (k) =>
            m.saved[k] !== m.values[k] &&
            (m.saved[k] != null || m.values[k] != null),
        )
        .map((k) => {
          const format = (value: string) =>
            k === "theme_id" ? (m.resolve(value)?.theme.name ?? value) : value;
          return (
            <div key={k} className="ap-diff">
              <b>{labels[k]}</b>
              <span>
                {format(m.original[k])}
                {!m.saved[k] ? " (inherited)" : ""}
              </span>
              <span>
                {format(m.next[k])}
                {!m.values[k] ? " (inherited)" : ""}
              </span>
            </div>
          );
        })}
      {changes.length > 0 ? (
        <details open={changes.length <= 5}>
          <summary>
            {changes.length} visual {changes.length === 1 ? "value" : "values"}{" "}
            changed
          </summary>
          {changes.map((k) => (
            <div key={k} className="ap-diff">
              <code>{k.slice(2)}</code>
              {show(m.before[k]!)}
              {show(m.after[k]!)}
            </div>
          ))}
        </details>
      ) : (
        <p>
          The current visual values match. Saving changes which settings are
          inherited.
        </p>
      )}
    </section>
  );
}
export function AppearanceSettings({
  model: m,
  owner,
}: {
  model: Controller;
  owner: boolean;
}) {
  if (!m.preferences)
    return m.failure ? (
      <Failure model={m} />
    ) : (
      <p role="status">Loading appearance…</p>
    );
  const source =
    m.scope === "personal"
      ? "workspace"
      : m.scope === "workspace"
        ? "installation"
        : "system";
  function inherit(k: (typeof keys)[number]) {
    const value = m.inherited[k];
    return (
      <button
        type="button"
        className="ap-inherit"
        disabled={m.values[k] == null}
        onClick={() => m.change({ ...m.values, [k]: null })}
      >
        {m.values[k] == null ? "Inherited from" : "Use"} {source} ·{" "}
        {k === "theme_id" ? (m.resolve(value)?.theme.name ?? value) : value}
      </button>
    );
  }
  const { next } = m;
  const sample = m.compare ? m.original : next;
  return (
    <div className="appearance">
      <div className="ap-line">
        <p>
          {m.scope === "personal"
            ? "Changes follow your account across devices."
            : "Previewing these defaults ignores more specific preferences."}
        </p>
        {owner && (
          <select
            aria-label="Editing preferences for"
            disabled={m.dirty || m.pending}
            value={m.scope}
            onChange={(e) => m.switchScope(e.target.value as Scope)}
          >
            {(Object.keys(scopes) as Scope[])
              .filter((s) => s !== "personal")
              .map((s) => (
                <option value={s} key={s}>
                  {scopes[s]}
                </option>
              ))}
          </select>
        )}
      </div>
      {m.failure && !m.dirty && <Failure model={m} />}
      {m.notice && (
        <p role="status" className="ap-notice">
          {m.notice}
        </p>
      )}
      <fieldset disabled={m.pending} className="ap-options">
        <div className="ap-line">
          <div>
            <h2>Color mode</h2>
            {inherit("mode")}
          </div>
          <div className="r-choice" role="group" aria-label="Color mode">
            {(["light", "dark", "system"] as const).map((mode) => (
              <button
                key={mode}
                aria-pressed={mode === next.mode}
                onClick={() => m.change({ ...m.values, mode })}
              >
                <Icon
                  name={
                    mode === "system"
                      ? "grid"
                      : mode === "dark"
                        ? "moon"
                        : "sun"
                  }
                />
                {mode[0]!.toUpperCase() + mode.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <section>
          <div className="ap-line">
            <div>
              <h2>Theme</h2>
              {inherit("theme_id")}
            </div>
            <ThemeTools key={m.scope} model={m} owner={owner} />
          </div>
          <div className="ap-cards">
            {m.themes.choices
              .filter(
                (t) =>
                  t.scope === "builtin" ||
                  m.scope === "personal" ||
                  (m.scope === "workspace" && t.scope === "workspace"),
              )
              .map(({ theme, id, error, scope }) => {
                const chosen = id === next.theme_id;
                return (
                  <button
                    className="ap-card"
                    key={id}
                    disabled={!!error}
                    aria-pressed={chosen}
                    onClick={() => m.change({ ...m.values, theme_id: id })}
                  >
                    <span
                      className="ap-sample"
                      aria-hidden="true"
                      style={
                        themeVariables(
                          theme,
                          m.mode(next),
                          next.density,
                        ) as CSSProperties
                      }
                    >
                      <span className="ap-mini-side">
                        <b />
                        <b />
                        <b />
                      </span>
                      <span className="ap-mini-grid">
                        <b />
                        <span />
                        <span />
                        <span />
                      </span>
                    </span>
                    <span className="ap-label">
                      {error ? "Unavailable" : theme.name}
                      {chosen && <span aria-hidden="true">✓</span>}
                    </span>
                    {scope !== "builtin" && (
                      <small>
                        {scope} · {id.length > 24 ? id.slice(-8) : id}
                      </small>
                    )}
                  </button>
                );
              })}
          </div>
          {m.resolve(next.theme_id)?.theme.warnings.map((warning) => (
            <p key={warning}>Near the contrast limit · {warning}</p>
          ))}
          {m.invalid && (
            <p role="alert">
              This theme is unavailable. Select a valid theme to continue.
            </p>
          )}
        </section>
        <div className="ap-line">
          <div>
            <h2>Row density</h2>
            {inherit("density")}
          </div>
          <div className="r-choice" role="group" aria-label="Row density">
            {(["compact", "standard", "comfortable"] as const).map(
              (density) => (
                <button
                  key={density}
                  aria-pressed={next.density === density}
                  onClick={() => m.change({ ...m.values, density })}
                >
                  {density[0]!.toUpperCase() + density.slice(1)}
                </button>
              ),
            )}
          </div>
        </div>
        <ThemeScope
          className="ap-table"
          id={sample.theme_id}
          appearance={sample.mode}
          density={sample.density}
          custom={m.themes.custom}
        >
          <table className="r-table" aria-label="Sample projects">
            <thead>
              <tr>
                <th>Project</th>
                <th>Status</th>
                <th>Budget</th>
              </tr>
            </thead>
            <tbody>
              {["Spring collection", "Annual report", "Launch campaign"].map(
                (name, i) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>
                      <span
                        className="r-status"
                        data-tone={["info", "warn", "success"][i]}
                      >
                        {["In progress", "In review", "Complete"][i]}
                      </span>
                    </td>
                    <td>{["$12,400", "$6,200", "$15,000"][i]}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </ThemeScope>
        <div className="ap-line">
          <small>
            Sample projects · {(m.compare ? m.before : m.after)["--row"]} base
            rows
          </small>
          <Button
            disabled={keys.every((k) => !m.values[k])}
            onClick={() => m.change({})}
          >
            Reset to defaults
          </Button>
        </div>
      </fieldset>
      {m.dirty && <Comparison model={m} />}
    </div>
  );
}
