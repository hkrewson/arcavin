# Studio interface audit · P2.5-01

**Recommendation** — Make the current table and its permitted views the center of Studio. Keep the active dataset, record and filter context visible as people work. Use a simple, clean, modern interface to support a friendly, easy-to-use workspace.

[Open the interactive study](../mockup/studio/index.html) locally in a browser. The single file contains synthetic data, styles and behavior. It makes no network requests and stores no changes after reload. The earlier [concept](../mockup/index.html) remains separate.

## Evidence and limits

This is a design review of the Phase 2 React implementation and existing desktop and phone captures. It covers the current components and their interaction paths. No authenticated production session or user interviews were used. Findings about confusion and effort are hypotheses to test. The new captures show the study. No live application code, authorization or database behavior changed.

| Area and evidence | Finding | Recommendation and test |
|---|---|---|
| Navigation · [App](../apps/web/src/App.tsx) and [phone overview](evidence/p2-06/390.png) | Seven destinations precede the workspace on a phone. Navigating between the catalog, Tables and Views changes the main component. | **First** — Display the dataset path and table list together. On phones open navigation on demand. Returning from a related record should restore focus and scroll position. |
| Grid · [table workspace](../apps/web/src/TableWorkspace.tsx) and [import](evidence/p2-10/import-1440.png) | The global page heading, table picker, schema actions, import and export controls compete with the table heading for vertical space. | **First** — Give the grid the remaining viewport. Keep New record prominent. Put infrequent transfers in a table menu and reveal bulk tools on selection. Preserve import mapping and preview. |
| Saved views · [Views](../apps/web/src/Views.tsx) and [grouping](evidence/p2-03/grouped.png) | Table editing and saved views render different grids. View-specific writes and hidden columns matter for access. | **First** — Share presentation and keyboard controls. Keep view reads and writes on the authorized view endpoints. Verify a view-only user cannot reveal restricted fields through search, sorting, summaries, exports, record drawers or table navigation. |
| Editing · [record grid](../apps/web/src/tables/RecordGrid.tsx) and [field menu](evidence/p2-01/field-menu.png) | Existing header actions, keyboard edits and resizing already serve frequent tasks. A drawer for every change would slow repeated edits. | **First** — Preserve the header menu, trailing +, clipboard, Enter, F2, Tab and Escape. Compare the study's small editor with in-cell editing. Prefer in-cell edits for short values and a drawer for the whole record. |
| Formulas · [authoring](evidence/p2-05/autocomplete.png) | Formula editing, variable creation and dependency exploration share a large surface. Their scope and consequences differ. | **Next** — Start from the field. Keep field insertion and a sample result together. Reveal dependency details on demand. Before saving a shared variable show its scope and affected fields. |
| Relationships · [graph](evidence/p1-09/graph-desktop.png) and [related records](evidence/p1-09/related-mobile.png) | Occurrences, edges, list and inspector all support graph authoring. A quick linked-record lookup needs less space. | **Next** — Let users follow a link and return to the same view. Keep the full graph for authoring, including occurrence identity, direction and native versus platform links. Preserve the accessible list. |
| Administration · [sources](evidence/p2-08/mysql-1440.png), [access](../apps/web/src/Permissions.tsx) and [agent actions](../apps/web/src/relationships/AgentDialog.tsx) | Connection, Access and Sources sit beside everyday data work. Revocation can affect multiple sources. Server connectivity and data freshness have different meanings. | **Before rollout** — Group administration by purpose and permissions. Keep last successful publication, stale data, retry and write restrictions at the table. Preserve impact review and explicit confirmation for destructive actions. |
| Small screens · [import](evidence/p2-10/import-390.png) | Toolbar wrapping and horizontal data scrolling compete for space. | **Before rollout** — Pin the identifying field, provide labeled controls and keep dialogs within the viewport. Test zoom, touch, hardware keyboard, screen reader navigation and the on-screen keyboard on real devices. |

## Try the study

| Task | Expected behavior | Desktop / phone |
|---|---|---|
| Choose **In review**, then **New record**. Enter a project name and budget. | Status starts at In review. Saving adds one matching record and updates the total. Change to By lead to regroup. | [Grid](evidence/p2.5-01/projects-1440.png) / [Grid](evidence/p2.5-01/projects-390.png) |
| Open a project name, then follow a client chip from the grid. | The record opens in a drawer. The client lists other projects. Choose one to edit it. | [Drawer](evidence/p2.5-01/record-1440.png) / [Drawer](evidence/p2.5-01/record-390.png) |
| Click a field name and insert a field on either side. Scroll to the trailing **+**, choose **Reserve formula** and set 15%. Rename Budget to Estimate. | A budget of 7,200 produces 1,080. Open the result again to see `{Estimate}` and the same result. Change the table variable to recalculate every reserve field. | [Formula](evidence/p2.5-01/formula-1440.png) / [Formula](evidence/p2.5-01/formula-390.png) |
| Open **Relationships**, then Clients or Team. | Follow the one-to-many connections into a list and open a project. On narrow screens the cards stack. | [Map](evidence/p2.5-01/map-1440.png) / [Map](evidence/p2.5-01/map-390.png) |

The study uses one dataset, 18 initial projects, six clients and five leads. Phone layouts start with status beside the project name. This is a design choice for testing. Production should respect user-defined field order. Views are presets. Field hiding is local presentation. The reserve template uses a single numeric input and a shared percentage. Built-in types are fixed and new fields support limited conversions. Graph authoring, account management, sync operations, full formula parsing, concurrent edits and access enforcement remain outside this study.

## Validation and handoff

Run `node mockup/studio/verify.mjs` with the repository browser prerequisites. Set `ARCAVIN_CHROMIUM_PATH` for an existing browser executable if needed. The script refreshes the eight captures and exercises both viewport sizes, including filter defaults, linked navigation, field insertion, search, formula recalculation, rename, grouping, sorting, hiding and reset. It fails on external requests or uncaught page errors.

Before implementing the shared grid, compare the same tasks in current Studio and the study with disposable records. Record time to first visible editable cell, actions to create a matching record, lost focus, wrong-table edits and whether a person can explain the scope of a variable. Include a view-only account in a real test environment. Browser walkthroughs establish behavior. They do not measure user preference or establish accessibility conformance.

**Decision for P2.5-02** — Start with compact rows, quiet separators, labeled status colors, a persistent table path and one primary action. Define focus, error, selected, pending, read-only and stale states alongside the visual tokens. Test the grid and drawer together before extending the pattern to administration.
