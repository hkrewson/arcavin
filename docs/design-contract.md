# UI/UX design contract

Direction selected by user: a simple, clean, modern interface with a light, compact grid and contextual panels.

Product surface: a daily-use relational data workspace. Primary job: edit records and understand how fields, formulas, variables and linked data interact. Primary action: change a field and see a traceable computed result. Secondary actions: configure formulas, change variables, explore relationships, review sync and automation.

Hierarchy: persistent workspace navigation → dataset/table context → view toolbar → editable grid → contextual formula panel. Quiet warm-white canvas, dark ink, teal selection, amber for pending/stale states. Compact typography and restrained borders. Distinctive interaction: stable curly-bracket references appear both as insertable tokens and readable expressions.

Design intent: a friendly, easy-to-use workspace with a grid-first layout and progressively revealed controls. Multi-host support requires visible table mode/source metadata; data integrity requires current/stale/error feedback and change previews.

Target viewports: 1440x900 and 390x844. Desktop keeps table and inspector side-by-side; narrow screens stack the inspector below a horizontally scrollable grid. Navigation wraps without losing controls. All actions use labeled native controls, visible focus, keyboard reachability, and no required animation. Long names wrap in detail panels; tables keep a bounded horizontal scroll surface.

Relationship graph: inspectable table occurrences and edges, field-port or selector-based relationship creation, logical/native distinction and self-reference through a second occurrence. Physical schema mutation, arbitrary predicates, draggable layout and zoom are future work.

Mockup interactions: editable costs; field-token insertion; formula validation/save/cancel; stable-reference field rename; table/global variable changes and immediate recalculation; read-only source state; simulated sync loading/failure/retry; empty filtered view; relationship interface; simulated automation dry run; recovery checklist. No external connections, actual script execution, actual backups or persistent writes. Formula subset is arithmetic, ROUND, field references and table/global variables. All records reset on reload.

| State | Trigger | Feedback | Safe next action |
|---|---|---|---|
| Loading | Run simulated sync | Pending progress message and disabled duplicate run | Wait for mock result |
| Empty | Active-only filter with no matching search | No matching records | Clear filters |
| Error | Invalid formula or simulated source failure | Specific error, active formula retained | Fix expression / retry sync |
| Partial | Remote offline | Last observed data marked stale | Review connection / retry |
| Success | Save valid formula or variable | Updated results and status message | Continue editing |
| Permission | Select source-owned mirror | Read-only inputs and source explanation | Return to managed table |

Evidence is recorded in mockup/evidence. The rendered checks cover a prototype only; they do not establish production accessibility or backend security.


## P1-01 application surface

The React foundation is separate from the richer static mockup described above. Its current job is to establish and inspect a real server/storage connection while clearly showing that table creation is not yet available. Primary action: check/retry connection. Hierarchy: workspace navigation, connection status, empty-workspace state, connection details. Retain the quiet light palette and visible keyboard focus from the concept.

Target viewports: 1440x900 and 390x844. Navigation becomes a compact top row on narrow screens; content and status wrap without document overflow. Native buttons provide accessible actions; no animation is required. Loading disables duplicate refresh; network/contract errors offer retry; database outages show a partial state; a successful request shows actual server and storage metadata. The empty workspace is intentional. Permission UI is not applicable yet because identity and data editing are not implemented; no mutation controls are presented.

Rendered evidence and verification for this implemented surface live in `docs/evidence/p1-01/`. Contract-intercepted browser tests exercise edge cases, while live captures verify the actual React → Rust → PostgreSQL path.

## P1-02 Access surface

Show the standalone sign-in form before revealing Studio navigation. Keep API token entry collapsed. Signed-in owners can rename their workspace in Access. Show role, identity kind, expiry and table scope. Native password/name fields have visible labels. Keep token entry out of screenshots and browser persistence. Disconnect clears local access; errors distinguish invalid credentials, denied operations, stale revisions and storage failure. Viewer identities see a permission explanation instead of a save control. Signed-in desktop and mobile screens retain the quiet palette and stacked layout. Evidence lives in `docs/evidence/p1-02/`.

## P1-03 managed table surface

Purpose: create small managed datasets and accurately edit typed records. Primary action: add/edit a record. Hierarchy: workspace navigation → table chooser and schema actions → compact data grid → contextual record form. A simple, clean, modern interface uses restrained borders, compact rows, field-type hints and progressively revealed schema forms. Use the existing green/neutral palette and native labeled controls. No new visual library is required.

Target viewports: 1440x900 and 390x844. Desktop places the record form beside the grid; mobile stacks it beneath a bounded horizontal grid scroll area. Long names wrap without widening the document. Decimal inputs are text with decimal input hints, avoiding binary-number conversion. Null has an explicit control and is distinct from empty text, zero and unchecked.

Loading preserves structure and disables duplicate commands. Empty tables invite field/record creation when allowed. Error keeps the draft and offers retry; conflicts require reloading the latest record before resaving. Partial loading failures retain an explicit error rather than presenting stale records as current. Success shows saved values/revisions. Permissions hide schema/write controls and explain read-only access. Delete requires an explicit in-context confirmation. Table/field deletion, type conversion, formula/link fields and rich grid shortcuts remain later work.

## P1-04 formulas and scoped variables

Arcavin Studio gains a contextual Formulas & variables panel beside the table workflow. The user's curly-bracket preference drives visible, insertable reference buttons and expressions rendered from stable IDs. Primary action: preview a decimal formula against a selected record, then save its valid definition. The panel shows explicit diagnostics, dependency references and scoped literal variables. Formula cells and record-detail outputs are read-only; calculation errors are visible and distinct from null/zero.

Desktop 1440x900: two columns for the editor and variables/dependencies. Mobile 390x844: stack those columns; wrap long references within the panel. Preserve native labeled controls, keyboard insertion, visible focus and existing quiet palette. A preview is never computed by a second JavaScript interpreter. Unsupported input types are indicated through disabled picker entries. Loading disables duplicate previews; empty variables invite creation; invalid drafts retain the active definition; network failures offer retry; successful previews show an exact value or explicit null/error; reader access offers preview but no configuration writes. Separate-client push updates remain P1-05 and the panel states that other-session changes require reload.

## P1-05 live table surface

Keep the grid/editor hierarchy and compact neutral/green palette. Add a wrapping status line below the table toolbar for live connection and background calculation state. At 1440x900 and 390x844, status text and draft-preservation notices must fit without horizontal document overflow. Avoid animation and frequent announcement of unchanged status. Live grid refresh must preserve unsaved record/schema/formula drafts; permission loss must remove the data and editor.

Loading says connecting; empty tables still receive a generation; interrupted requests mark displayed data as potentially out of date and retry; pending or retrying background work explicitly retains current on-read results; success says connected/current; revoked access clears the session or table. Evidence lives in `docs/evidence/p1-05/`.

## P1-07 source mirrors

Keep the existing compact table toolbar and contextual record editor. Owners can request a sync; source-owned records cannot be added or deleted manually. Mirror status explains the last publication and retained data on failure. Source fields render as labelled read-only outputs; local fields retain normal controls. Absent records show last-seen provenance in their detail panel. At 1440x900 and 390x844, notices wrap and the grid scroll remains contained. Connection/mirror setup remains API/CLI until the richer Studio milestone. Evidence lives in `docs/evidence/p1-07/`.

## P1-09 live Studio relationships

Purpose: connect tables and work with related records without leaving Studio. Primary actions: inspect a relationship, review/apply a new definition, and create a child in its parent context. Keep the existing quiet green/neutral palette, compact typography and labelled native controls. Use a bounded diagram with labelled occurrence nodes and native/platform line styles; provide the same selection through an accessible relationship list. The contextual inspector shows endpoint roles and delete behavior before any write. Layout editing uses explicit coordinates and save, avoiding a drag-only interaction.

At 1440x900, graph/list and inspector sit beside each other; at 390x844, they stack and only the diagram scrolls horizontally. Related-record panels sit below record details, retain source provenance and distinguish native references from platform links. Controls use names and record labels rather than requiring raw identifiers. Loading preserves headings; empty states offer the next permitted action; errors retain drafts and offer retry; partial connection failure marks displayed data stale; success confirms persisted changes; permission loss clears inaccessible content and hides writes. Polls must not overwrite drafts or permit responses from a previous selection to populate the current one. Verify real server workflows, two-client updates, keyboard access, desktop/mobile layout, and accessibility scans in `docs/evidence/p1-09/`.
