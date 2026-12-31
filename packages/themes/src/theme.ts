const light = {
  canvas: "#f6f7fb",
  surface: "#ffffff",
  ink: "#1e2339",
  muted: "#5a647a",
  line: "#dee2ec",
  control: "#788980",
  hover: "#eff2f8",
  accent: "#1658c7",
  pressed: "#143b98",
  "on-accent": "#ffffff",
  focus: "#1658c7",
  selection: "#e3eeff",
  success: "#106247",
  "success-bg": "#def3e9",
  info: "#24599a",
  "info-bg": "#e6efff",
  warn: "#80500a",
  "warn-bg": "#fff1ce",
  danger: "#a12b3c",
  "danger-bg": "#ffe7eb",
  secondary: "#6240a3",
  "secondary-bg": "#efe9ff",
};
type Palette = typeof light;
const dark: Palette = {
  canvas: "#10131e",
  surface: "#181c2a",
  ink: "#f5f6fc",
  muted: "#aeb6ca",
  line: "#33394c",
  control: "#81968b",
  hover: "#24293d",
  accent: "#8cbaff",
  pressed: "#c2deff",
  "on-accent": "#091831",
  focus: "#8cbaff",
  selection: "#1a3157",
  success: "#9ce3c9",
  "success-bg": "#204738",
  info: "#b1cfff",
  "info-bg": "#253e61",
  warn: "#ffda93",
  "warn-bg": "#4c391d",
  danger: "#ffb6c1",
  "danger-bg": "#522b35",
  secondary: "#d6beff",
  "secondary-bg": "#3f315c",
};

const fonts = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif',
  serif: "ui-serif, Georgia, serif",
  mono: "ui-monospace, monospace",
};
const shadows = {
  none: "none",
  subtle: "0 6px 24px #10261c24",
  strong: "0 10px 32px #0005",
};
const defaults = {
  typography: { fontFamily: "system" as keyof typeof fonts, fontSize: 14 },
  layout: {
    radius: 7,
    panelRadius: 12,
    gridRowHeight: 36,
    spacing: 4,
    sidebarWidth: 215,
  },
  effects: { shadow: "subtle" as keyof typeof shadows },
  icons: { stroke: 1.7, size: 17 },
};
type Tokens = typeof defaults;
export type ThemeDefinition = {
  schemaVersion: 1;
  id: string;
  name: string;
  author?: string;
  extends?: string;
  tokens?: { [K in keyof Tokens]?: Partial<Tokens[K]> };
  light?: Partial<Palette>;
  dark?: Partial<Palette>;
};
export type Appearance = "light" | "dark" | "system";
export type Density = "compact" | "standard" | "comfortable";

const classic = "arcavin-classic";
const builtins: ThemeDefinition[] = [
  { schemaVersion: 1, id: classic, name: "Classic", light, dark },
  {
    schemaVersion: 1,
    id: "arcavin-graphite",
    name: "Graphite",
    tokens: {
      layout: { radius: 4, panelRadius: 7 },
      effects: { shadow: "none" },
    },
    light: {
      canvas: "#f4f5f6",
      ink: "#202329",
      muted: "#505660",
      line: "#d8dbe0",
      hover: "#eaecf0",
      control: "#767d89",
      accent: "#323740",
      pressed: "#181b21",
      focus: "#454b58",
      selection: "#e3e6eb",
    },
    dark: {
      canvas: "#151619",
      surface: "#212329",
      ink: "#fafafa",
      muted: "#bfc2ca",
      line: "#40444d",
      hover: "#32353b",
      accent: "#e1e3e9",
      pressed: "#ffffff",
      "on-accent": "#191b20",
      focus: "#c7ccd7",
      selection: "#393e49",
    },
  },
  {
    schemaVersion: 1,
    id: "arcavin-indigo",
    name: "Indigo",
    tokens: { layout: { radius: 10, panelRadius: 16 } },
    light: {
      canvas: "#f6f6ff",
      ink: "#22243f",
      muted: "#575a77",
      line: "#dedff1",
      hover: "#eeefff",
      control: "#787f9b",
      accent: "#4945be",
      pressed: "#35318c",
      focus: "#5445c4",
      selection: "#e8e8ff",
    },
    dark: {
      canvas: "#141528",
      surface: "#20213b",
      ink: "#f3f3ff",
      muted: "#c2c3e0",
      line: "#414462",
      hover: "#323454",
      accent: "#babaff",
      pressed: "#d7d7ff",
      "on-accent": "#22204d",
      focus: "#c1baff",
      selection: "#383966",
    },
  },
  {
    schemaVersion: 1,
    id: "arcavin-high-contrast",
    name: "High Contrast",
    tokens: {
      layout: { radius: 2, panelRadius: 4, gridRowHeight: 40 },
      typography: { fontSize: 16 },
      icons: { stroke: 2.2, size: 19 },
      effects: { shadow: "none" },
    },
    light: {
      canvas: "#ffffff",
      surface: "#ffffff",
      ink: "#000000",
      muted: "#121212",
      line: "#383838",
      control: "#000000",
      hover: "#e2ecff",
      accent: "#00288c",
      pressed: "#000000",
      focus: "#760075",
      selection: "#c1f5df",
    },
    dark: {
      canvas: "#000000",
      surface: "#000000",
      ink: "#ffffff",
      muted: "#ffffff",
      line: "#cecece",
      control: "#ffffff",
      hover: "#203645",
      accent: "#ffed70",
      pressed: "#ffffff",
      "on-accent": "#000000",
      focus: "#52faff",
      selection: "#004a42",
    },
  },
];
export const themeChoices = builtins.map(({ id, name }) => ({ id, name }));

export class ThemeError extends Error {}
function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new ThemeError("Invalid theme value at " + field);
}
function object(
  value: unknown,
  keys: string[],
  path: string,
): asserts value is Record<string, unknown> {
  check(
    value !== null &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype,
    path,
  );
  for (const k of Object.keys(value)) check(keys.includes(k), path + "." + k);
}
const ranges: Record<string, [number, number]> = {
  fontSize: [14, 18],
  radius: [0, 16],
  panelRadius: [0, 24],
  gridRowHeight: [36, 52],
  spacing: [4, 6],
  sidebarWidth: [192, 276],
  stroke: [1.5, 2.5],
  size: [16, 22],
};
export function themeTokenRange(key: string): readonly [number, number] {
  check(Object.hasOwn(ranges, key), key);
  return [...ranges[key]!];
}
function identifier(v: unknown): asserts v is string {
  check(typeof v === "string" && /^[a-z][a-z0-9-]{0,62}$/.test(v), "id");
}
function validate(value: unknown): asserts value is ThemeDefinition {
  object(
    value,
    [
      "schemaVersion",
      "id",
      "name",
      "author",
      "extends",
      "tokens",
      "light",
      "dark",
    ],
    "definition",
  );
  check(value.schemaVersion === 1, "schemaVersion");
  identifier(value.id);
  for (const key of ["name", "author"]) {
    if (key === "author" && !Object.hasOwn(value, key)) continue;
    const v = value[key];
    check(
      typeof v === "string" &&
        v.trim() &&
        v.length <= 80 &&
        !/[\x00-\x1f\x7f]/.test(v),
      key,
    );
  }
  if ("extends" in value) identifier(value.extends);
  for (const mode of ["light", "dark"]) {
    if (!(mode in value)) continue;
    const palette = value[mode];
    object(palette, Object.keys(light), mode);
    for (const [key, v] of Object.entries(palette))
      check(
        typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v),
        mode + "." + key,
      );
  }
  if (!("tokens" in value)) return;
  object(value.tokens, Object.keys(defaults), "tokens");
  for (const [group, overrides] of Object.entries(value.tokens)) {
    object(overrides, Object.keys(defaults[group as keyof Tokens]), group);
    for (const [key, v] of Object.entries(overrides)) {
      if (key === "fontFamily" || key === "shadow") {
        check(
          typeof v === "string" &&
            Object.hasOwn(key === "fontFamily" ? fonts : shadows, v),
          group + "." + key,
        );
      } else {
        const [min, max] = ranges[key]!;
        check(
          typeof v === "number" &&
            Number.isFinite(v) &&
            v >= min &&
            v <= max &&
            (key === "stroke" || Number.isInteger(v)),
          group + "." + key,
        );
      }
    }
  }
}
function luminance(color: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => {
    const x = parseInt(color.slice(i * 2 + 1, i * 2 + 3), 16) / 255;
    return sum + w * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  }, 0);
}
function contrast(p: Palette, mode: string) {
  const warnings: string[] = [];
  function pair(a: keyof Palette, b: keyof Palette, min = 4.5) {
    const x = luminance(p[a]),
      y = luminance(p[b]);
    const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    const label = mode + " " + a + " / " + b + " (" + ratio.toFixed(2) + ":1)";
    if (ratio < min) throw new ThemeError("Low contrast: " + label);
    if (ratio < min + 0.25) warnings.push(label);
  }
  for (const bg of ["surface", "canvas", "hover", "selection"] as const) {
    pair("ink", bg);
    pair("muted", bg);
    pair("accent", bg);
    pair("focus", bg, 3);
  }
  for (const tone of [
    "success",
    "warn",
    "info",
    "secondary",
    "danger",
  ] as const)
    pair(tone, `${tone}-bg`);
  pair("on-accent", "accent");
  pair("on-accent", "pressed");
  pair("danger", "surface");
  pair("danger", "canvas");
  pair("control", "surface", 3);
  return warnings;
}
export function resolveTheme(id: string, custom: readonly unknown[] = []) {
  identifier(id);
  check(Array.isArray(custom) && custom.length <= 128, "catalog");
  const catalog = new Map(builtins.map((t) => [t.id, t]));
  for (const entry of custom) {
    validate(entry);
    check(
      !entry.id.startsWith("arcavin-") && !catalog.has(entry.id),
      "reserved or duplicate id",
    );
    catalog.set(entry.id, entry);
  }
  const chain: ThemeDefinition[] = [];
  const seen = new Set<string>();
  let current = id;
  while (true) {
    const item = catalog.get(current);
    if (!item) throw new ThemeError("Missing theme: " + current);
    if (seen.has(current)) throw new ThemeError("Theme inheritance cycle");
    check(chain.length < 12, "inheritance depth");
    chain.unshift(item);
    seen.add(current);
    if (current === classic) break;
    current = item.extends ?? classic;
  }
  const tokens = structuredClone(defaults),
    palettes = { light: { ...light }, dark: { ...dark } };
  for (const entry of chain) {
    for (const k of Object.keys(tokens) as (keyof Tokens)[])
      Object.assign(tokens[k], entry.tokens?.[k]);
    Object.assign(palettes.light, entry.light);
    Object.assign(palettes.dark, entry.dark);
  }
  const warnings = [
    ...contrast(palettes.light, "light"),
    ...contrast(palettes.dark, "dark"),
  ];
  return { id, name: catalog.get(id)!.name, tokens, ...palettes, warnings };
}
export function safeTheme(id: string, custom: readonly unknown[] = []) {
  try {
    return { theme: resolveTheme(id, custom), error: null };
  } catch (e) {
    if (!(e instanceof ThemeError)) throw e;
    return { theme: resolveTheme(classic), error: e.message };
  }
}

export function themeVariables(
  theme: ReturnType<typeof resolveTheme>,
  mode: "light" | "dark",
  density: Density,
) {
  const { typography, layout, effects, icons } = theme.tokens;
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(theme[mode])) vars["--" + k] = v;
  for (const step of [1, 2, 3, 4, 5, 6, 8])
    vars["--space-" + step] = step * layout.spacing + "px";
  const base = typography.fontSize;
  const sizes = {
    caption: base - 2,
    small: base - 1,
    body: base,
    section: base + 4,
    title: base + 12,
    radius: layout.radius,
    "panel-radius": layout.panelRadius,
    "sidebar-width": layout.sidebarWidth,
    "icon-size": icons.size,
    row:
      layout.gridRowHeight +
      { compact: 0, standard: 8, comfortable: 16 }[density],
  };
  for (const [k, v] of Object.entries(sizes)) vars["--" + k] = v + "px";
  vars["--icon-stroke"] = String(icons.stroke);
  vars["--font"] = fonts[typography.fontFamily];
  vars["--shadow"] = shadows[effects.shadow];
  vars["--scrim"] = mode === "dark" ? "#050c0bc4" : "#0d211d55";
  return vars;
}

export function builtinDefinitions() {
  return structuredClone(builtins);
}

// A standalone copy carries both palettes and needs no custom ancestors.
export function portableTheme(
  id: string,
  custom: readonly ThemeDefinition[] = [],
  copyId = id.startsWith("arcavin-") ? id.slice(6) + "-copy" : id,
): ThemeDefinition {
  const { name, light, dark, tokens } = resolveTheme(id, custom);
  const author = custom.find((t) => t.id === id)?.author;
  const copy: ThemeDefinition = {
    schemaVersion: 1,
    id: copyId,
    name,
    ...(author ? { author } : {}),
    tokens,
    light,
    dark,
  };
  resolveTheme(copyId, [copy]);
  return copy;
}

export function readTheme(
  text: string,
  custom: readonly ThemeDefinition[] = [],
): ThemeDefinition {
  let entry: unknown;
  try {
    entry = JSON.parse(text);
  } catch {
    throw new ThemeError("Choose a valid JSON file.");
  }
  validate(entry);
  // Validate the original document before assigning any local identity.
  resolveTheme(entry.id, [...custom.filter((t) => t.id !== entry.id), entry]);
  return entry;
}
