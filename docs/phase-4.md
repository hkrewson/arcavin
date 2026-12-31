# Phase 4 · Warehouse workflows and controlled publishing

The goal is to prepare data in Arcavin, see exactly what would change in another database, and apply only reviewed changes. Publishing data is separate from publishing a Studio interface. This proposed sequence follows [decision D10](decisions.md) on field ownership.

| Milestone | Work | Acceptance criterion |
| --- | --- | --- |
| P4-01 | Warehouse review | Trace renamed fields, keys and imported relationships using saved metadata. Explain refresh behavior without reading rows. |
| P4-02 | Record quality and reconciliation | Count present and retained rows, flag retained local values, check key coverage and identify unmatched links within access limits. |
| P4-03 | Reusable preparation workflows | Preview transformations with JavaScript, variables and linked lookups. Show before and after values without applying changes. |
| [P4-04](destinations.md) | Destination administration | Register a separate agent destination with explicit table and operation permissions, agent-local credentials and revocation. |
| [P4-05](publish-mappings.md) | Publish mappings | Version the source and destination keys, field ownership, allowed conversions and null handling. Block ambiguous ownership. |
| [P4-06](publish-previews.md) | Dry runs | Produce a reproducible plan with proposed inserts, updates, skips and conflicts. Block stale inputs and schema drift. |
| [P4-07](publish-reviews.md) | Approval and audit | Bind approval to a specific plan and actor. Invalidate on edits, expiration or permission changes. |
| [P4-08](postgres-pilot.md) | PostgreSQL pilot | Run manual inserts and updates against a disposable destination. Recheck target values in the transaction and verify results. |
| [P4-09](delivery-recovery.md) | Delivery and recovery | Reconcile ambiguous commits before retry. Test interruption, duplicate jobs, pause and recovery before enabling schedules. |
| [P4-10](outbound-connectors.md) | Additional destinations | Qualify MySQL and separately managed SQLite targets independently for locking, type fidelity and rollback. |
| [P4-11](phase-4-acceptance.md) | Deployment acceptance | Rehearse backup, restore with delivery paused, rollback, revocation and an operator walkthrough on representative data. |

Existing sources remain read-only. No milestone implicitly authorizes changes to a live external database. A missing source row never implies a destination delete. Automatic two-way synchronization and destructive operations require separate design decisions.

## P4-01 · Warehouse review

Open **Sources → Synchronization** and select **Warehouse review** on a mirror. The control requires workspace management, table schema and table read scopes. The server enforces access on both metadata requests.

1. Check the saved source key, refresh mode and imported parent or child links. Compare publication and freshness in the surrounding mirror card.
2. Search by field name, original column or type. Filter by origin to distinguish source values, local entries, calculated values and relationship fields. A renamed warehouse field still matches its original source column.
3. Choose **Refresh review** after local schema changes. A changed publication or mirror version reloads an open review on the next health update. If mappings disagree or access is restricted, the field list stays hidden.

This view uses the stored import schema and table definition. It cannot detect an upstream change since the last discovery, inspect excluded columns, verify record integrity or authorize a write. No migration, new credentials or agent restart is required for the review.

[Example review with synthetic data](evidence/p4-01/warehouse.png)

Run `npm run check`, `npm run test:browser` and `npm run test:responsive -- --grep 'warehouse review|sync health'`. The browser fixture covers a renamed key, a parent link, local and calculated fields, narrow layout, stale mappings and denied access.

## P4-02 · Data quality and reconciliation

Open **Sources → Synchronization → Warehouse review** on the child mirror and select **Check data quality**. For example, check Volumes to review references to Series. The check runs on demand against published warehouse data. It never starts an agent job, contacts the source, repairs a row or sends record values to Studio.

| Result | Interpretation |
| --- | --- |
| Present | Records present in the selected mirror's publication |
| Retained | Previously seen records absent from that publication |
| Retained with local values | Retained records with at least one non-null stored local field, including zero, false or an empty string. Calculated and relationship fields are excluded. |
| Missing keys | Present records with a null mapped primary key or missing warehouse row |
| Extra duplicates | Present records beyond one per distinct non-null primary key |
| Empty reference | Present child row with a null reference, which may be optional |
| Unmatched reference | Present child row with a non-null reference absent from the current parent rows. A retained parent cannot satisfy the link. |

Compare the latest successful publication times and source health before investigating unmatched references. Parent and child mirrors can publish at different times. A retained record can still hold important local notes. Refresh the review after mapping changes and select **Check again** after edits or a parent refresh. A clean report only describes the fields and links checked at the displayed time.

The owner-only route `GET /api/v1/workspaces/{workspace}/tables/{id}/sync/quality` requires unrestricted workspace management plus table read and schema scopes. Each check uses one repeatable-read transaction with a five-second timeout per statement. It returns counts, the selected publication ID and table version, parent publication IDs and a timestamp. Studio discards results if the selected publication or table version changed. A mirror awaiting its first publication returns HTTP 409. No schema migration is required.

[Example report with synthetic data](evidence/p4-02/quality.png)

Run the P4-01 browser checks plus `npm run test:sync` and `npm run test:connectors` with the current development API image and disposable fixtures. Coverage includes retained notes, returning rows, key damage, denied access, stale results, optional references and unresolved links.

## P4-03 · Reusable preparation workflows

A preparation is a named, manual, preview-only automation. It uses the [isolated JavaScript runner](scripts.md) and the same full-owner permissions as other scripts. It cannot publish, schedule a run or apply a proposed change.

### Prepare a display title

1. Open **Automations → New automation**, name the workflow and select a table. Choose **Prepare data** under **Action**. The trigger switches to Manual and Dry run stays checked.
2. Use conditions to select at most 25 rows. On a mirror, retained rows are excluded. For a large catalog, narrow the selection to a few titles before running.
3. Choose an input text field, a transformation and a local text field for the result. **Replace code and field access** generates editable JavaScript and selects just the fields it needs. An imported title can supply the input. Use a separate local field as the destination on a mirror.
4. Alternatively, select **Read** on each input and output and **Preview** on each local output. Write a JavaScript function body in the editor. At least one output is required. Examples of supported operations include trimming spaces and changing case.
5. Save the automation, choose **Run preview** and expand the matching entry in **Run history**. Repeat the run to evaluate current values. Each comparison identifies the record, its revision, the field and the proposed value. A proposed update can contain unchanged values, which are omitted from the comparison.

[Example comparison using synthetic data](evidence/p4-03/preparation.png)

### Storage and verification

The API uses a script with `preparation: true` and `dry_run: true` on a manual definition. The worker validates patches before saving a comparison. No record updates or external deliveries are issued. Ordinary script dry runs keep their existing count-only behavior.

Migration 29 stores one comparison per workflow. A successful comparison replaces the previous one. Editing or pausing the workflow clears it. History stops returning values after 15 minutes, and the script worker removes expired comparisons when it runs. Backups taken during that period may contain field values. Restore quarantine clears comparisons. Run counts and script messages remain in history, so keep sensitive values out of messages.

Run `npm run test:automations`, `npm run test:preparation`, `npm run test:migrations` and `npm run test:responsive -- --grep 'automation editor|automation schedule'` with the development API image rebuilt. The mirror fixture checks that a returned record can use an imported label to preview a local note while absent rows and all stored values stay unchanged.
