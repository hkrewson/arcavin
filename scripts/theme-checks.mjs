import assert from "node:assert/strict";
import {
  builtinDefinitions,
  readTheme,
  portableTheme,
  resolveTheme,
  safeTheme,
  themeVariables,
  themeChoices,
  ThemeError,
} from "../packages/themes/src/theme.ts";

import base from "../docs/examples/forest.json" with { type: "json" };
import serverDefaults from "../contracts/themes-v1.json" with { type: "json" };
assert.deepEqual(builtinDefinitions(), serverDefaults);
const child = {
  schemaVersion: 1,
  id: "night",
  name: "Night",
  extends: "forest",
  tokens: { layout: { radius: 3 } },
  dark: { accent: "#a0ead1" },
};
const definitions = [child, base];
const snapshot = structuredClone(definitions);
const effective = resolveTheme(child.id, definitions);
assert.equal(effective.light.accent, base.light.accent);
assert.equal(effective.dark.accent, child.dark.accent);
assert.equal(effective.light.canvas, resolveTheme("arcavin-indigo").light.canvas);
assert.equal(effective.tokens.layout.radius, 3);
assert.equal(effective.tokens.layout.panelRadius, 16);
const vars = themeVariables(effective, "dark", "standard");
assert.equal(vars["--row"], "46px");
assert.match(vars["--font"], /serif/);
assert.equal(vars["--accent"], child.dark.accent);
effective.tokens.layout.radius = 0;
effective.light.accent = "red";
assert.deepEqual(definitions, snapshot);
assert.equal(resolveTheme(child.id, definitions).tokens.layout.radius, 3);
const classic = resolveTheme("arcavin-classic");
assert.equal(themeChoices.length, 4);
for (const { id } of themeChoices) {
  for (const mode of ["light", "dark"]) {
    const values = themeVariables(resolveTheme(id), mode, "compact");
    assert.deepEqual(
      Object.keys(values),
      Object.keys(themeVariables(classic, mode, "compact")),
    );
    assert(
      Object.values(values).every((v) => typeof v === "string" && v.length),
    );
  }
}
const bad = [
  null,
  [],
  { schemaVersion: 2 },
  { name: "" },
  { id: "arcavin-classic" },
  { id: "bad id" },
  { extends: "unknown" },
  { extends: "forest" },
  { css: "body{}" },
  { light: { accent: "red" } },
  { light: { extra: "#ffffff" } },
  { light: { ink: "#ffffff" } },
  { dark: { focus: "#1b2623" } },
  { light: { danger: "#ffffff" } },
  { dark: { "warn-bg": "#ffda93" } },
  { tokens: { layout: { radius: -1 } } },
  { tokens: { layout: { spacing: Infinity } } },
  { tokens: { layout: { sidebarWidth: 1 } } },
  { tokens: { icons: { stroke: 0 } } },
  { tokens: { typography: { fontSize: 0 } } },
  { tokens: { effects: { shadow: "url(example)" } } },
  { tokens: { typography: { fontFamily: "constructor" } } },
  { tokens: { scripts: {} } },
  { tokens: { layout: null } },
  { tokens: JSON.parse('{"__proto__":{"label":"demo"}}') },
];
function rejects(id, list) {
  assert.throws(() => resolveTheme(id, list), ThemeError);
  const fallback = safeTheme(id, list);
  assert(fallback.error);
  assert.deepEqual(fallback.theme, classic);
}
for (const patch of bad) {
  const entry =
    patch === null || Array.isArray(patch) ? patch : { ...base, ...patch };
  rejects(entry?.id ?? "forest", [entry]);
}
rejects("forest", [base, base]);
rejects("night", [child, { ...base, extends: "night" }]);
rejects("missing", []);
rejects(
  "t0",
  Array.from({ length: 12 }, (_, i) => ({
    ...base,
    id: "t" + i,
    extends: i === 11 ? "arcavin-classic" : "t" + (i + 1),
  })),
);
assert(
  resolveTheme("forest", [
    { ...base, extends: "arcavin-classic", light: { control: "#949494" } },
  ]).warnings.length,
);
console.log(
  "Theme inheritance, variants, validation, warnings and recovery passed.",
);

const standalone = portableTheme(child.id, definitions);
assert.equal(standalone.extends, undefined);
const imported = readTheme(JSON.stringify(standalone));
assert.deepEqual(
  resolveTheme(imported.id, [imported]),
  resolveTheme(child.id, definitions),
);
for (const builtin of builtinDefinitions()) {
  const copy = portableTheme(builtin.id);
  assert.deepEqual(
    resolveTheme(copy.id, [copy]).dark,
    resolveTheme(builtin.id).dark,
  );
}
for (const text of [
  "{",
  '{"__proto__":{}}',
  JSON.stringify({ ...child, extends: "missing" }),
  JSON.stringify({ ...base, css: "invalid" }),
  JSON.stringify({ ...base, dark: { accent: "#111111" } }),
]) {
  assert.throws(() => readTheme(text), ThemeError);
}
console.log("Portable theme round trips and import validation passed.");
