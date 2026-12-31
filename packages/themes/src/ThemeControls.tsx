import type { ThemeDefinition, resolveTheme } from "./theme.js";
import { themeTokenRange } from "./theme.js";
import { useState } from "react";

const labels: Record<string, string> = {
  fontSize: "Text size",
  fontFamily: "Typeface",
  radius: "Corner radius",
  panelRadius: "Panel radius",
  gridRowHeight: "Base row height",
  spacing: "Spacing",
  sidebarWidth: "Sidebar width",
  size: "Icon size",
  stroke: "Stroke",
  shadow: "Panel shadow",
};
const choices: Record<string, string[]> = {
  fontFamily: ["system", "serif", "mono"],
  shadow: ["none", "subtle", "strong"],
};
type Base = ReturnType<typeof resolveTheme>;
type Group = keyof Base["tokens"];

export function ThemeControls({
  value,
  base,
  mode,
  onChange,
}: {
  value: ThemeDefinition;
  base: Base;
  mode: "light" | "dark";
  onChange: (value: ThemeDefinition) => void;
}) {
  const [tab, setTab] = useState("Colors");
  const overrides = value[mode] ?? {};
  function color(key: string, v?: string) {
    const palette: Record<string, string> = { ...overrides };
    if (v === undefined) delete palette[key];
    else palette[key] = v;
    onChange({ ...value, [mode]: palette });
  }
  function token(group: Group, key: string, v?: string | number) {
    const fields: Record<string, string | number> = {
      ...value.tokens?.[group],
    };
    if (v === undefined) delete fields[key];
    else fields[key] = v;
    onChange({ ...value, tokens: { ...value.tokens, [group]: fields } });
  }
  function reset(label: string, active: boolean, fn: () => void) {
    return (
      <button
        type="button"
        aria-label={"Reset " + label}
        title="Restore inherited value"
        disabled={!active}
        onClick={fn}
      >
        ↶
      </button>
    );
  }
  return (
    <div className="r-editor">
      <div className="r-choice">
        {["Colors", "Typography", "Layout", "Effects & icons"].map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "Colors" ? (
        <div className="r-swatches">
          {Object.entries(base[mode])
            .sort(([a], [b]) => Number(b === "accent") - Number(a === "accent"))
            .map(([key, fallback]) => {
              const k = key as keyof typeof overrides,
                hex = overrides[k] ?? fallback;
              const label =
                key.charAt(0).toUpperCase() + key.slice(1).replace("-", " ");
              return (
                <div key={mode + key}>
                  <input
                    aria-label={label + " picker"}
                    type="color"
                    value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback}
                    onChange={(e) => color(key, e.target.value)}
                  />
                  <label>
                    {label}
                    <input
                      aria-label={label + " hex"}
                      spellCheck={false}
                      maxLength={7}
                      value={hex}
                      onChange={(e) => color(key, e.target.value)}
                    />
                  </label>
                  {reset(label, overrides[k] !== undefined, () => color(key))}
                </div>
              );
            })}
        </div>
      ) : (
        (Object.keys(base.tokens) as Group[])
          .filter((g) => tab.toLowerCase().includes(g))
          .map((group) => (
            <div className="r-sliders" key={group}>
              {Object.entries(base.tokens[group]).map(([key, fallback]) => {
                const override = (
                  value.tokens?.[group] as
                    Record<string, string | number> | undefined
                )?.[key];
                const current = override ?? fallback,
                  label = labels[key]!;
                return (
                  <div key={key}>
                    <label>
                      {label}
                      {choices[key] ? (
                        <select
                          value={current}
                          onChange={(e) => token(group, key, e.target.value)}
                        >
                          {choices[key].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      ) : (
                        <>
                          <input
                            type="range"
                            aria-label={label}
                            min={themeTokenRange(key)[0]}
                            max={themeTokenRange(key)[1]}
                            step={key === "stroke" ? 0.1 : 1}
                            value={current}
                            onChange={(e) =>
                              token(group, key, e.target.valueAsNumber)
                            }
                          />
                          <output>
                            {current}
                            {key === "stroke" ? "" : " px"}
                          </output>
                        </>
                      )}
                    </label>
                    {reset(label, override !== undefined, () =>
                      token(group, key),
                    )}
                  </div>
                );
              })}
            </div>
          ))
      )}
    </div>
  );
}
