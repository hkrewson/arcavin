# P3-10 · Isolated JavaScript actions

## Run a first script

1. As a full workspace owner, open **Automations → New automation**. Choose a table and **Manual**. Use conditions to narrow the selection to at most 25 records.
2. Under **On match**, choose **Run JavaScript**. Start with no field access. Keep **Dry run** checked, save, then choose **Run preview**.
3. Expand the run in history. The default script returns a count. An empty result skips execution. A queued script needs the opt-in worker described below.
4. To try a change, grant **Read** and **Write** on a local text field. Paste the following example. Run another preview and inspect the proposed count. Clearing **Dry run** and saving authorizes future matching runs to commit changes. A live run reads current records again. A preview does not reserve the rows.

```js
const table = ctx.tables.byId(ctx.tableId);
const status = ctx.writable[0];
if (!status) throw Error("Select a writable status field");
let count = 0;
for (const row of table.query()) {
  if (row.values[status] === "Ready") {
    table.update(row.id, { [status]: "Reviewed" });
    count++;
  }
}
return "Ready for review " + count;
```

[Editor example](evidence/p3-10/script.png) · [Typed SDK](../packages/script-sdk/index.d.ts) · [Checked examples](../packages/script-sdk/examples/automation.js)

For reusable manual transformations with before-and-after comparisons, see [Prepare data](phase-4.md#p4-03--reusable-preparation-workflows).

## Scope and limits

Scripts are synchronous function bodies. Use `ctx.records`, `ctx.fields`, `ctx.writable`, `ctx.tableId`, `ctx.trigger`, `ctx.runId` and `ctx.dryRun`. The IDs in both field lists follow selection order. Prefer stable UUIDs when the script depends on specific field meanings. Studio resets dry run when code or field access changes. Store no secrets in code or return messages. Full owners can see both in Studio and backups.

The injected table exposes `query()`, `get(id)` and `update(id, values)`. It can access only the selected table and matched rows. A record trigger receives its single matching revision. Manual and interval rules receive the complete matching set ordered by ID. Mirrored records are read-only. Deletes, formulas, relationship fields, attachments and collaborators are excluded. Field values preserve exact decimals as strings and use null for empty cells. No imports, async SDK, file access, network APIs, database sessions or secrets are provided to the script.

| Resource | Limit |
|---|---|
| Source | 16 KiB |
| Read fields | 16, with write access limited to a subset |
| Records | 25, at most one proposed patch per record |
| Total input including source | 128 KiB |
| Output including updates | 16 KiB |
| Returned message | 512 UTF-8 bytes |
| Guest heap and stack | 8 MiB and 256 KiB |
| Execution | 200 ms guest interruption deadline, 1.5 s child process timeout and 3 s worker exchange deadline |

Oversized inputs fail without truncation. The runner starts a fresh child process for each request and evaluates the body in QuickJS compiled to WebAssembly. The runner has a read-only root filesystem, no network interface beyond loopback, no database credentials and no container management socket. Its only shared directory is a private Unix socket directory. A separate Rust script worker connects to the database and treats runner output as an untrusted proposal.

The worker locks the authorization and rule version, checks field permissions and the triggering revision, then validates each returned patch against the original selection. It supplies the original revisions to the ordinary update path. An invalid patch or revision conflict rolls back the entire batch. Dry runs validate without applying updates. Record audit events carry the run ID, preventing recursive automation triggers while preserving calculation invalidation. The result and all updates commit together. If the transaction is interrupted, the queue can replay the script. A terminal failure requires a new run. The history records the version, time, outcome, diagnostic code and, on success, the message, mode and proposed or applied count.

## Enable the runner

Build both images with `npm run build:homelab`. Apply migration 28 before enabling. The standard worker schedules rules, but only the script worker claims script runs. Keep the script profile disabled until the environment is ready. Starting the profile processes queued work, so review pending live rules first.

For an existing site, create `.local/lab-main/script-ipc` with mode 0700 owned by the deployment account. Use the matching site name for another site. Fresh sites create this directory during preparation. Set `SCRIPT_IMAGE` to the matching runner image if using a release tag. From the deployment directory run

```sh
./lab compose --profile scripts up -d --wait script-runner script-worker
./lab compose --profile scripts ps script-runner script-worker
```

For a source checkout, use `ops/homelab/lab.sh` as the wrapper. Stop both services before an upgrade or restore. Restores cancel queued work and pause rules. Review permissions and script source before resuming. The runner stores no persistent state.

Run `npm run test:automations` with a rebuilt development API and the development database running. The suite builds the runner image, uses an isolated database and checks scoped reads, event handling, missing permissions, resource limits, rollback, dry runs and loop prevention. The homelab rehearsal also tests the two-service profile after restoration.
