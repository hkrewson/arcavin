# JavaScript automation SDK

Studio injects the synchronous `AutomationContext` from [index.d.ts](index.d.ts). Paste a function body from [automation.js](examples/automation.js) into **Automations → On match → Run JavaScript**. The runtime accepts a function body without imports or exports.

```js
const table = ctx.tables.byId(ctx.tableId);
return "Matched " + table.query().length + " records";
```

The table contains at most 25 matching records and only the fields you select. `table.update(id, values)` stages one patch per record. The Rust worker validates the proposals and records a count in dry run mode. Live updates commit atomically against the original revisions. See [execution limits and deployment](../../docs/scripts.md).

## Proposed extended SDK

The older asynchronous `Context` declarations and the next two examples describe future capabilities. They are type-checked separately from the injected runtime. Pagination, relationships, variables and custom request IDs are unavailable in the isolated action.

[Review and update](examples/review.js) reads pages of 50 records, filters locally, and prepares up to 100 conditional updates. Pass a local text field ID for status. The returned plan is the dry run. Inspect the table, record IDs, current revisions and proposed values before applying it.

```js
const plan = await planQueue(ctx, tableId, statusId);
// Save the reviewed plan in the logical run before applying any changes.
const saved = await applyReviewed(ctx, plan);
```

Each row has an independent transaction. If the connection fails after some rows commit, resume with the same saved plan, principal and request IDs. Identical retries can return stored receipts. For a revision conflict, read the affected row again and review a fresh plan. Never silently replace a stale revision. Stop on permission or validation errors. Keep exact decimals as strings and use null for an empty cell.

[Relationships and variables](examples/relationships.js) reads a decimal variable by stable ID, lists a parent's children and links an existing child through a platform relationship. The proposed host supplies a UUID from ctx.requestId for each distinct operation in a run. The server still checks both endpoints, field ownership and token scope.

Run `npm run typecheck -w @arcavin/script-sdk` to check the JavaScript against the declarations and generated API shapes. Type checking cannot verify runtime permissions or guarantee script isolation.
