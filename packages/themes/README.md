# @arcavin/themes

The core is plain ESM with declaration files. It needs no UI framework, storage service or network access. Build with `npm run build --workspace @arcavin/themes` from the repository, then run `npm pack ./packages/themes/dist`. Install the resulting local archive in the consuming application. The React entry requires React 19 and a CSS-capable bundler.

```tsx
import { ThemeScope, Button } from '@arcavin/themes/react'
import '@arcavin/themes/styles.css'

export function Example() {
  return <ThemeScope id="arcavin-indigo" appearance="system" density="compact">
    <Button kind="primary">Save</Button>
  </ThemeScope>
}
```

For a different framework, apply the validated variables to a local container.

```js
import { safeTheme, themeVariables } from '@arcavin/themes'
const {theme,error} = safeTheme('arcavin-classic', [])
const variables = themeVariables(theme, 'light', 'standard')
for (const [key,value] of Object.entries(variables)) root.style.setProperty(key,value)
if (error) console.warn(error)
```

Add project-specific version 1 definitions to the second argument. Use a stable lowercase ID and set `extends` to a base theme ID. The host controls persistence and user identity.

## Visual editing and portable files

The React entry exports controlled editing fields. The host supplies a draft, its resolved parent, the palette being edited and a change handler. Wrap the controls in a ThemeScope and load the stylesheet. The active palette controls color edits. Other settings apply to both palettes.

```tsx
import { useState } from "react"
import { resolveTheme, type ThemeDefinition } from "@arcavin/themes"
import { ThemeControls, ThemeScope } from "@arcavin/themes/react"
import "@arcavin/themes/styles.css"

export function Editor() {
  const [draft, setDraft] = useState<ThemeDefinition>({
    schemaVersion: 1, id: "demo", name: "Demo", extends: "arcavin-indigo"
  })
  return <ThemeScope>
    <ThemeControls value={draft} base={resolveTheme(draft.extends ?? "arcavin-classic")}
      mode="light" onChange={setDraft} />
    <ThemeScope id={draft.id} custom={[draft]} appearance="light">Preview</ThemeScope>
  </ThemeScope>
}
```

Drafts can temporarily contain incomplete input. Validate with `resolveTheme` before saving. The framework-independent entry exports `readTheme(jsonText, catalog)` for validated imports and `portableTheme(id, catalog)` for a standalone definition with inherited values included. Serialize the latter with `JSON.stringify`. Assign a fresh local ID before inserting an import. Choose visibility and check permissions in the host.
