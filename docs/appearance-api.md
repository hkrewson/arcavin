# Appearance persistence · P2.5-02B

Migration 19 stores custom definitions, past revisions and preferences in PostgreSQL. The [portable package](../packages/themes/README.md) contains the theme engine, tokens and optional React controls. It has no connection to Arcavin accounts or storage. The [gallery](studio-design-system.md) still uses disposable local state. Use [User menu → Personal preferences](appearance.md) in Studio for live preview and saved choices.

## API

Paths below are relative to `/api/v1`. Use an authenticated Studio session with its existing same-origin headers, or an unrestricted human owner token with workspace read and management scopes. Service accounts and table-limited tokens cannot use this API. Session users with viewer and editor roles can manage their own preferences and personal themes. Workspace management is required to publish or change shared definitions and defaults. Installation settings additionally require the sole active human owner, matching the current owner recovery model.

| Method and path | Request and result |
|---|---|
| GET /themes | Built-in, shared and personal entries. Each entry contains definition, version and scope. |
| GET /themes/{id} | One visible entry. Built-ins have version zero. |
| POST /themes/validate | Check a raw [version 1 definition](theme-engine.md) and affected descendants without saving. Returns contrast warnings. |
| POST /themes | Create a raw definition. Returns its stored entry. |
| PATCH /themes/{id} | Replace the definition using `{definition, expected_version}`. The ID must match. |
| GET /themes/{id}/history | Up to 20 prior definitions, newest first. Shared history is restricted to managers. |
| DELETE /themes/{id}?expected_version=N | Remove an unreferenced definition and archive its last version. Success returns 204. |
| GET /me/appearance | Returns installation, workspace and personal layers plus effective values. |
| PUT /me/appearance | Replace the signed-in member's personal layer. |
| PUT /appearance/workspace | Replace current workspace defaults. |
| PUT /appearance/installation | Replace installation defaults. |

All other successful operations return 200. Preference writes take `{expected_version, values}`. Read the version from the target layer. Version zero indicates no existing preference. Omitting a property or setting it to null clears that override. An empty values object restores inheritance. A stale version or a referenced delete returns 409. Missing entries return 404. Invalid definitions return 400. Reload current values before reconciling a conflict.

Each setting resolves independently, starting with Classic, system appearance and compact density. Installation defaults override these values, followed by workspace and then personal choices. Personal choices belong to the workspace membership and follow that account across sessions. Appearance mode accepts light, dark and system. Density accepts compact, standard and comfortable.

## Scope and history

- The `arcavin-` prefix is reserved for built-ins. The API reserves `validate` for validation.
- IDs beginning with `shared-` publish to the current workspace. Other custom IDs are private. Assign a fresh private ID when importing a shared document for personal editing.
- Each member can store 64 personal themes. Each workspace can store 64 shared themes. A custom definition may extend a built-in or another definition in its own scope. This keeps unpublished drafts from blocking shared changes.
- Installation defaults can reference built-ins. Workspace defaults can also reference shared themes. Personal overrides can reference any visible theme.
- To restore a historical revision, submit its definition with the current version using PATCH. After deletion, use POST with the archived definition. Archived revisions remain in the database after deletion. The API limits retrieval to 20 and does not purge older rows.
- The server serializes edits with reference checks and records audit events without copying the definition into the event. Both palettes and dependent themes must pass validation before a save commits.

## Client example

```ts
import { appearanceClient } from "@arcavin/api-client";

const api = appearanceClient(sessionHandle);
const current = await api.preferences();
const saved = await api.save("personal", {
  ...current.personal.values,
  mode: "dark",
}, current.personal.version);

const custom = (await api.list())
  .filter(item => item.scope !== "builtin")
  .map(item => item.definition);
```

Use the effective theme ID, mode and density from `saved.effective` with the custom array in ThemeScope. The engine supplies built-ins internally. Keep the [server snapshot](../contracts/themes-v1.json) synchronized with the package's `builtinDefinitions()` when changing built-ins.

## Verification

Run `npm run test:themes`, `npm run test:theme-package`, `npm run test:gallery` and `npm run check`. On a disposable development stack with current binaries run `npm run test:accounts` and `npm run test:migrations`. The account suite checks second-session reads, private namespace isolation, protected publication, rollback, invalid inheritance, competing updates and deletion safeguards.
