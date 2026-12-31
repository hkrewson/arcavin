# Phase 3 · Interfaces and automation

The aim is to turn a saved view into a focused workspace, then automate repeatable work using the same access rules. The sequence below is proposed. Outward database synchronization remains a separate phase.

| Milestone | Deliverable | Acceptance check |
|---|---|---|
| [P3-01](#p3-01--personal-interfaces) | Personal card and list layouts over saved views | Reopen a layout and lose access without exposing hidden data |
| [P3-02](#p3-02--private-drafts) | Server-backed interface definitions, named drafts and version history | Open the same draft on two devices and detect competing edits |
| [P3-03](#p3-03--visual-page-builder) | Visual page builder with sections, record details and field ordering | Rearrange a page and preview narrow and wide layouts |
| [P3-04](#p3-04--linked-collections) | Relationship exploration with linked lists, occurrence paths and selection filters | Select a parent to inspect permitted children, including self-relations |
| [P3-05](#p3-05--record-forms) | Forms, contextual defaults and authorized record actions | Create a child in context and handle conflicts without losing edits |
| [P3-06](#p3-06--view-summaries) | Summary blocks, charts and formula-backed indicators | Compare aggregates against the entire authorized result across pages |
| [P3-07](#p3-07--publishing-and-rollback) | Publishing, audience permissions and rollback | Publish to groups or users without widening underlying data access |
| [P3-08](#p3-08--automations) | Durable automation triggers, schedules, conditions and run history | Replay events without duplicate effects or unbounded loops |
| [P3-09](#p3-09--webhooks) | Webhook actions, secret references and delivery controls | Test signed delivery, retries and restricted destinations |
| [P3-10](scripts.md) | Isolated JavaScript runner, SDK examples and integration APIs | Enforce time, memory, data and network limits and audit each run |
| [P3-11](phase-3-acceptance.md) | Deployment acceptance | Verify recovery with automation paused, permission changes, performance and accessibility |

## P3-01 · Personal interfaces

Open **Interfaces** while signed in. Pick a source view, choose **Customize**, then select Cards or List, a record title and detail fields. **Done** closes the controls. **Reset layout** uses the first visible field as the title and restores the other visible fields. Use **Go to Views** to manage the source.

This first version provides one read-only layout per account, workspace and view in the current browser profile. Changes save immediately. Clearing site storage removes these preferences. A storage failure leaves the preview usable until navigation. The layout stores only the mode and field identifiers. It excludes record data, credentials, names and formulas. Browser storage is shared by people with access to the browser profile.

Studio uses the existing saved-view list and page endpoints. The view controls available fields, record order, filtering and pagination. Hidden fields are excluded even when a table owner can read them. Each refresh resolves references against the current projection. A renamed field keeps its place. An unavailable title falls back to the first visible field. A failed or revoked read clears the result when detected. Studio checks again seven seconds after each completed refresh. The displayed count covers the current page only.

Use **Save as draft** to copy a browser layout to your account. See [publishing and rollback](#p3-07--publishing-and-rollback) to share a saved version.

### Local verification

The [desktop preview](evidence/p3-01/interfaces-1440.png) and [narrow preview](evidence/p3-01/interfaces-320.png) use synthetic records. Run `npm run test:browser` and `npm run test:responsive` to exercise the layout controls, keyboard-accessible form labels, hidden columns, saved preferences, pagination and revocation. The isolated `npm run test:formula:browser` workflow also opens an interface with a view-only account, checks that no table requests occur and revokes the grant while the interface is open.

## P3-02 · Private drafts

1. Open **Interfaces** and choose a source view. **This browser** still saves layout changes locally. Existing layouts stay on the device until you choose **Save as draft**, enter a name and select **Create private draft**.
2. On another device, sign in with the same account, choose the same view and pick the draft under **Layout**. Choose **Customize** to edit it. **Done** closes the controls. **Save version** records the new name and layout on the server.
3. Open **History** and choose **Load v1** or another available version to preview the old layout against today's records. **Save version** appends it as the newest version. Record values never roll back.
4. If someone using the same account saved another version first, **Save a copy** preserves your work under a new name. **Reload drafts** loads the latest saved state after you confirm discarding edits.

The editor retains unsaved changes in memory during a temporary connection failure and hides the preview until access is confirmed again. Loss of access or a change in the source field projection closes the editor. Save before changing the source. Removing the saved view permanently removes its drafts and history. Revoking access prevents reads and writes while preserving saved versions.

[Version history example](evidence/p3-02/history.png) · [API and storage](api-contracts.md#private-interface-drafts)

### Verification

Run `npm run test:formula:browser` against the isolated test environment to check private ownership, field restrictions, concurrent saves, request replay, reopening, history, restoring and revoked access. The browser suites cover narrow and wide screens, inaccessible versions, temporary connection failure and unsaved changes. Deployment requires migration 20 and matching server and Studio builds.

## P3-03 · Visual page builder

A page combines a record collection and an optional detail panel. Both use the same saved view. Select a record by its title to display its fields. Changing the selection leaves the record and layout untouched. When the current selection leaves the page, the preview uses the first available record.

1. Open **Interfaces**, choose a source and select **Customize**. Keep just the fields you want on each card or list row.
2. Choose **Add record details**. The first section starts with all fields visible in the source view, including fields omitted from the cards. Choose left, right or below for the panel.
3. Choose **Add section** and give it a heading. Set one or two columns. Select a section or use **Edit** in the preview to adjust its contents.
4. Drag a field onto a section name or onto another field in the same section to place it before that field. The **Move field** menu and arrow buttons also support touch and keyboard controls. Removed fields return to **Add field**. Removing a section leaves the underlying records and fields intact.
5. Use **Fit**, **Tablet** or **Phone** to check the available width. Tablet and phone cap the preview at 768 and 375 pixels respectively. Below 650 pixels the detail panel follows the collection. Each two-column section stacks when its panel is narrower than 330 pixels.
6. **Done** hides the editor. Personal layouts save in the browser. For private drafts use **Save version** to retain the page on the server. The preview width and selected record remain temporary.

A page supports up to 16 sections. Empty sections are visible during editing. Relationship traversal and record editing are separate milestones.

See the [desktop builder](evidence/p3-03/page-desktop.png) and [phone details](evidence/p3-03/page-phone.png). The fixtures use synthetic project records. The responsive browser suite checks field placement, section order, active selection, narrow layouts and keyboard navigation. The isolated saved-view workflow verifies page persistence and loading a collection-only version with a view-only account.

## P3-04 · Linked collections

1. Open **Interfaces**, choose a source view and select **Customize**. Add record details if the page has no detail panel.
2. Under **Linked collections**, use **Add collection** to choose a relationship and direction. The occurrence names distinguish roles even when both ends use the same table. A page can include eight distinct paths. Use **Save version** for a named draft.
3. Select a record in the main list. Each collection follows that selection automatically. **Filter this page** narrows child labels on the current page of up to 25 records. Use **Next linked page** or **First linked page** to move between pages.
4. Open a linked record and choose **Explore from** to follow another relationship, up to six steps deep. **Return to details** closes the next step. **Back** returns to the list with its filter intact. Changing the main selection starts a new exploration.

Relationship exploration requires direct read access to both tables. A view grant alone still allows the original collection and detail sections. When a path returns to the source table, Studio limits displayed fields to the source view. On other tables it uses readable table fields. The saved view filters the starting records. Linked records follow the selected relationship and can fall outside that view.

[Builder with two roles for the same table](evidence/p3-04/linked-collections.png) · [Layout contract](api-contracts.md#interface-page-layout)

## P3-05 · Record forms

Open **Interfaces**, select a source view and finish customizing the layout with **Done**. Studio generates forms from the writable fields visible in the source view. The form includes visible fields even when a card omits them. Formula, related, mirrored source and read-only fields stay out of the inputs.

- **Add record** starts with the saved view’s unambiguous equality defaults. The server supplies hidden defaults and checks all filters before committing. If the view definition changes, reopen the form for the new defaults.
- **Add to group** also copies the selected record’s group value when a detail panel is present and the group is visible, writable and unconstrained by an equality default.
- **Edit record** opens the selected record, or an individual card on pages without a detail panel. Only changed values are sent. A newer revision pauses saving for review. Choosing **Keep my edits** brings untouched fields up to date. Review overlapping edits before saving again.
- **Add linked record** opens a child form for the parent at that step. Studio shows the parent label and omits the native parent key. The server creates the child and assigns the key or platform link in one transaction. The linked form uses the child table’s permissions. Filters on the starting view do not apply to a different table.

The server checks permissions on every write. A platform link requires write access at both ends. A native relationship requires a readable parent and write access to the child table and foreign key. Mirrored targets cannot receive new records. There is no delete action in Interfaces.

If a response is interrupted, retry the unchanged request in the open form to reuse its request ID. Draft inputs are temporary. Closing the form, losing access or leaving the page can discard them. A newly created record may appear on a different page because of sorting or pagination.

[Example form with group and view defaults](evidence/p3-05/context-form.png)

## P3-06 · View summaries

Open **Interfaces → Customize → Add summary**. Choose a block type, select an eligible field and use the arrows to arrange up to eight blocks above the records. Summaries work with cards or lists, independently of the record detail panel. Local layouts keep the selection in this browser. Save a named draft version to reuse it on another device.

- **Record count** includes every record matching the saved view, across all pages.
- **Sum**, **Average**, **Minimum** and **Maximum** accept decimal, currency, percent, rating and formula fields. They exclude blanks and formula errors. Each block reports how many records contributed and how many calculations failed. A dash means no values contributed. Formula results use the existing decimal precision and report overflow explicitly.
- **Bar chart** counts records by text, single selection, checkbox, rating or date. It shows the ten largest groups, with remaining records combined under **Other groups**. Blank values count as a group. Labels and counts are readable independently of bar width.

[Preview summary blocks and a chart](evidence/p3-06/summaries.png)

Studio refreshes summaries alongside the saved view. Record selection and pagination do not narrow the result. Linked child collections have their own scope and are excluded. A failed summary request clears the displayed results and the next refresh tries again.

### API and verification

`POST /api/v1/workspaces/{workspace}/views/{view}/summaries` accepts `expected_version` and a nonempty `blocks` array. Each block has a `kind` and, except for `count`, a visible field UUID in `field`. The response preserves the request order. The server rechecks the caller, view grants, field projection and saved filters. A changed view version returns 409. Hidden fields cannot be requested as metrics or grouping keys.

All blocks in one response share a repeatable-read snapshot. The record page is a separate request and can reflect a different instant during concurrent edits. Formula indicators use the regular calculation path in batches of 128 records. Large formula views may take longer than direct numeric aggregates. There is no additional database migration. Upgrade Studio and server together before saving summary layouts.

Run `npm run test:acl` against the matching development image for filtered totals, projection checks, formula batches, group counts and draft persistence. Run `npm run test:browser -- -g "interface builder"` for editing, responsive layout and recovery.

## P3-07 · Publishing and rollback

A publication shares a saved layout with signed-in workspace members. Its records and summaries follow the current saved view. Publishing never adds data permissions. Before publishing, review the draft name, section headings and other text that recipients will see.

1. As a workspace owner, open **Interfaces**, choose the source view and select your named draft under **Layout**. Save any pending changes.
2. Choose **Manage publication**. Select people or groups, then choose **Publish version**. A person can qualify directly or through any selected group. Selecting a group includes future members. Select yourself to see the released layout alongside your personal layouts.
3. Recipients open the same view and choose **Published interface**. They can use permitted record actions. Layout customization stays with the author. **Personal layouts** returns to their own work.
4. Save a new draft version to prepare changes privately. Publish it when ready. **Save audience** updates who can open the current release independently of the draft version.
5. Under **Publication history**, choose **Roll back** and confirm the version. This moves the live layout to an earlier release and retains the current audience. It leaves the private draft, source records, view filters and access rules unchanged.
6. **Unpublish** removes the live layout and clears its audience. Republishing requires a new audience selection. Removing the source view deletes its drafts, releases and audience.

[Publishing panel and release history](evidence/p3-07/publication.png)

A recipient needs the view, all referenced fields and any required relationship paths. If access changes, the next request applies the new permissions. An already open interface normally refreshes within seven seconds. A disabled publisher or loss of workspace ownership suspends distribution. Restoring that status can resume it. Unpublish before transferring responsibility for an interface.

The first release supports up to 500 selected people and groups per layout. Only an owner with full workspace scopes can manage their own releases. Migration 25 starts with no publications. Existing drafts stay private.

Run `npm run test:acl` with the matching development API image for publication, draft isolation, membership changes, access constraints, stale writes and rollback. Run `npm run test:browser -- -g "interface builder"` to exercise the Studio workflow. See [publication API](api-contracts.md#interface-publications).

## P3-08 · Automations

A full workspace owner can open **Administration → Automations** to see rules and their recent runs. The default Log only action evaluates conditions and records results without sending messages or changing records.

1. Choose **New automation**, give it a unique name and select a table.
2. Choose **Record created**, **Record updated** or **Record deleted** to observe managed record writes. A bulk change produces one run per affected record. Deletion has no field conditions because the values are gone.
3. Alternatively, choose **Manual** or **Recurring schedule** to count matches across the table. These also work with local mirrors, including retained rows marked absent at the source. A run neither requests a new snapshot nor confirms source freshness. Mirror imports do not generate record triggers.
4. Choose **Add condition** for each required comparison. All conditions must match. Up to 16 can use the supported saved-view operators and stable field IDs. Formula and relationship fields are excluded. An unconditional record trigger counts its event even if the row later changes. A conditional run skips a missing or newer revision.
5. Save the rule. **Run now** queues a count for an enabled manual or recurring rule without moving the schedule. Expand a history item for the run ID, rule version, timing and applicable record and event IDs. The latest 100 runs refresh about every five seconds while open. Older history remains in the database.
6. Use **Pause** before maintenance. Saving, pausing or resuming increments the version and cancels queued work for the previous version. Saving an enabled schedule starts a fresh interval. A missed interval produces one catch-up run for the most recent due time and preserves the original cadence.

### Execution and recovery

A rule saved in a signed-in browser session runs under the owner who last saved it and survives logout. A rule saved with an API token remains tied to that token. The worker checks the owner and any bound token again before evaluation. Revocation or loss of authority produces a failed run. Another full owner can review and save the rule under their own authority.

Migration 26 enqueues record runs in the original write transaction. The scheduler records its slot and advances the next due time atomically. A worker locks a queued run through evaluation and result storage. A crash before commit leaves the job queued. Completed evaluations have no external effects. Failures recorded in history are terminal. Repeated event delivery cannot add another run for the same rule, event and record. Events carrying an automation run ID are ignored.

The homelab restore procedure pauses rules and cancels queued work. Check ownership, conditions and mirror status before resuming. A resumed rule starts a new interval.

Use `npm run test:automations` with the rebuilt development API and database to exercise replay, concurrent workers, batch writes, schedule recovery, stale revisions, cancellation and permissions. The accounts, sync and homelab suites cover logout, mirror counts and restore quarantine. [Studio run history](evidence/p3-08/automations.png) uses fixture data.

## P3-09 · Webhooks

Open **Automations → Edit → On match** and select **Send webhook**. Enter the destination alias and signing key reference provided by the operator. Choose one to five attempts, including the first request. Existing rules remain **Log only**. Saving changes cancels pending sends for the previous version. A request already in flight may still arrive.

**Run and send on match** is a real delivery. Test with a disposable route before using an operational endpoint. A scheduled or manual count sends one notification when at least one row matches. A record event sends one notification per matched run. Skipped, failed and cancelled evaluations never enqueue delivery.

Expand a run to inspect delivery separately from evaluation. A matched rule can have a failed delivery. The history shows the destination alias, attempt count, latest HTTP status or diagnostic, and next retry time where applicable. The dispatcher runs separately and is disabled by default. Pending runs wait for it. When processing resumes, runs created more than 24 hours ago expire.

See the [action editor](evidence/p3-09/webhook.png), [dispatcher setup](webhooks.md) and [API contract](api-contracts.md#webhook-actions). The automation test exercises a disposable HTTPS receiver with independent signature verification, concurrent workers, transient and permanent responses, expiry, revocation and destination restrictions.
