# Theme engine · P2.5-02A

The [gallery](studio-design-system.md) uses the [engine](../packages/themes/src/theme.ts) and [ThemeScope](../packages/themes/src/ThemeScope.tsx). Change the theme and Light, Dark or System while editing the same example records. The gallery starts in Classic Light for repeatable comparisons. System follows changes to the device preference. Choices last until reload. Studio application migration and saved preferences are separate milestones.

| Theme | ID | Character |
|---|---|---|
| [Classic](evidence/p2.5-02/light-1440.png) | arcavin-classic | Forest accents and soft neutral surfaces |
| [Graphite](evidence/p2.5-02/arcavin-graphite.png) | arcavin-graphite | Neutral surfaces, tighter corners and flat panels |
| [Indigo](evidence/p2.5-02/arcavin-indigo.png) | arcavin-indigo | Violet accents, tinted surfaces and rounded panels |
| [High Contrast](evidence/p2.5-02/arcavin-high-contrast.png) | arcavin-high-contrast | Strong borders, larger text, heavier icons and taller rows |

## Using a theme

```tsx
import { Button, ThemeScope } from "@arcavin/themes/react";
import "@arcavin/themes/styles.css";

<ThemeScope id="arcavin-indigo" appearance="system" density="compact">
  <Button kind="primary">Save</Button>
</ThemeScope>
```

Pass an array of parsed theme definitions as `custom` and choose one by ID. Nested scopes allow an independent preview without changing the surrounding document. Replace the array when editing a draft. Components use semantic variables such as `--surface`, `--ink`, `--accent` and `--selection`. Selection stays independent of success and error meanings. Use `useThemeVariables()` inside the scope to inspect the actual CSS values for a comparison.

## Version 1 document

[Forest](examples/forest.json) is an executable test fixture. A definition requires numeric `schemaVersion` 1, a stable `id` and a display `name`. Optional properties are `author`, `extends`, `tokens`, `light` and `dark`. IDs start with a lowercase ASCII letter and contain at most 63 lowercase letters, digits or hyphens. Built-ins reserve `arcavin-`. Names and authors allow up to 80 characters.

Resolution starts at Classic, then applies each ancestor and the selected definition in order. Each group merges by key. Omitted values inherit, including new defaults added in compatible releases. Missing parents, cycles, duplicate IDs, unknown keys and unsupported versions are errors. The engine accepts up to 128 custom entries and 12 levels including Classic. It validates the structure of all supplied entries and checks both resolved palettes for the selected ID. Validate each saved theme and affected descendant before publishing changes to a shared parent.

| Group | Allowed overrides |
|---|---|
| typography | fontFamily is system, serif or mono. fontSize is 14–18 px. |
| layout | radius 0–16, panelRadius 0–24, gridRowHeight 36–52, spacing 4–6 and sidebarWidth 192–276, all in whole pixels. |
| effects | shadow is none, subtle or strong. |
| icons | stroke 1.5–2.5 and integer size 16–22. |
| light and dark | Six-digit hexadecimal colors prefixed with # for the palette keys defined in the engine. |

Standard adds 8 px to the base grid height. Comfortable adds 16 px. Narrow galleries enforce a 42 px minimum. The 14 px body scale produces 12, 13, 14, 18 and 26 px text sizes. Changes to the base size shift the whole scale together.

## Validation and recovery

Use `resolveTheme` for strict validation of parsed JSON. It throws `ThemeError` for unsupported definitions. Use `safeTheme` for display. A failed resolution returns the protected Classic defaults and a diagnostic. ThemeScope displays that diagnostic and preserves density and appearance. Theme data cannot specify arbitrary CSS, scripts or asset URLs.

The engine checks selected text pairs against 4.5:1 and focus and control pairs against 3:1. Ratios within 0.25 above the floor generate warnings on the resolved theme. These tests cover specific token combinations. They cannot establish accessibility for every rendered component. The [appearance API](appearance-api.md) validates again before storing definitions.

Run `npm run test:themes` and `npm run test:gallery`. The first covers the JSON fixture, multi-level merges, invalid input, recovery and warnings. The second checks all built-ins, live system changes and preservation of selection at 1440 and 390 px. Run `npm run check` for contracts, types and the production build.
