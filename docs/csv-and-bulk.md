# CSV and bulk operations · P2-10

## Import records

Open a managed table in **Tables**, clear any selection and choose **CSV → Import CSV**. Studio reads the file locally. Match the headers to existing writable fields, review the first five rows and choose **Import records**. Names match without regard to case. Unmatched columns start as skipped. Map a destination only once. Studio checks all mapped rows before enabling import.

Imports append records. A matching name or external identifier does not update an existing record. Retrying the same uncertain command in the open dialog uses its original request ID. Starting a new import creates a separate batch. Check the table before resubmitting after closing a dialog or reloading.

[Desktop preview](evidence/p2-10/import-1440.png) · [Mobile preview](evidence/p2-10/import-390.png)

Use comma-separated UTF-8 with one unique, nonempty header per column. A leading byte-order mark is accepted. Quote commas, double quotes and line breaks. Double any embedded quote. Empty unquoted cells become null. Quoted empty strings preserve empty text. An empty line represents a null record in a one-column file. Other empty lines are ignored.

```csv
Project,Monthly budget,Active,Stage
"River, west",123.45,true,Planning
North ridge,0,false,Complete
```

| Destination | Input |
|---|---|
| Text | Up to 10,000 characters |
| Decimal, currency, percent | Plain decimal, no currency marks, thousands separators or percent signs. Use 25 for 25%. |
| Checkbox | true or false |
| Date | YYYY-MM-DD |
| Rating | 1 through 5 |
| Single selection | Existing option label |
| Multiple selections | JSON array of distinct option labels, for example `"[""North"",""West""]"` in CSV |
| UUID, collaborator | Canonical UUID. Collaborators must be active workspace members. |

File uploads use record details. Computed, linked and source-owned fields are excluded. CSV import cannot create mirror records. This workflow uses table permissions and does not inherit saved-view creation defaults.

## Edit or delete a selection

Select records beside their row numbers. The header checkbox selects the current page. Choose **Edit selected** to set one field across the selection or **Clear field** to set it to null. **Delete selected** requires separate confirmation. Restricted tables and mirrors do not allow bulk deletion. Writable local mirror fields can be edited.

Studio sends selected IDs and the revisions seen at selection. A stale revision, schema conflict, invalid value or protected relationship rolls back the entire operation. Reload and review the selection before retrying a conflict. One successful batch creates one audit event, outbox event and retry receipt. Recalculation uses the same durable queue as individual writes.

## Export CSV

- **CSV → Export CSV** reads all accessible fields and records for the table in one database snapshot.
- **Export selected CSV** requests only selected IDs and rechecks table access.
- **Export view page CSV** downloads only the visible columns and current filtered, sorted page already displayed in Studio. Group headings are omitted.

Exports include field names and values. Attachments export filenames only. Collaborators use IDs. Lists and related summaries use JSON. Formula errors are marked explicitly. Potential spreadsheet formulas in text or headers receive a leading apostrophe. This character remains on reimport. CSV is a data exchange format and does not preserve schema, permissions, link definitions or binary contents.

## Limits and API

A batch accepts 1–200 records. Both the input CSV and mapped JSON request must fit 256 KiB independently. Files may contain at most 100 columns. Table export stops with an error above 1,000 records or 8 MiB of serialized record data, without downloading a partial result. Grid selection covers one page of up to 100 records.

Under `/api/v1/workspaces/{workspace}/tables/{table}/records`, use `POST /batch` with `request_id`, `expected_version` and a `change` object. Its `operation` is `create` with `rows`, `update` with `targets` and `values`, `patch` with distinct `rows`, or `delete` with `targets`. Each target includes `id` and `expected_revision`. Values are keyed by field UUID. The response contains affected IDs. `GET /export` returns projected fields and records as JSON, optionally filtered by comma-separated UUIDs in `ids`. Studio handles CSV encoding.

For a grid patch, each row contains `id`, `expected_revision` and its own `values` map. Include a row with empty `values` to require a matching revision without updating that record. Fill down uses this for its source row. Supply unique IDs and at least one nonempty map. Only changed rows appear in the result and the update audit event. Retry an uncertain submission with the same request ID and payload.

Saved views use `POST /api/v1/workspaces/{workspace}/views/{view}/records/batch` with `request_id`, the view's `expected_version`, its `table_version` and the patch `rows`. The server checks view permissions, visible fields and current filter membership for every targeted record before committing. A record can leave the view after the update. Any rejected row rolls back the entire batch.

Run `npm run test:csv`, `npm run test:managed:browser`, `npm run test:acl` and `npm run test:relationships` against the development fixtures.
