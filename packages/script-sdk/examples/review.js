// Contract only. The future host supplies ctx and the selected UUIDs.
/** @typedef {import("../index").Context} Context */

/** Review at most 100 matches. Filtering happens locally on each page.
 * @param {Context} ctx
 * @param {string} tableId
 * @param {string} statusId
 */
export async function planQueue(ctx, tableId, statusId) {
  const table = ctx.tables.byId(tableId);
  const field = (await table.schema()).fields.find((f) => f.id === statusId);
  if (!field || field.source_column || field.kind !== "text")
    throw Error("Choose a local text field");
  const plan = [];
  let after;
  do {
    const page = await table.query({ after, limit: 50 });
    for (const row of page.records) {
      if (row.values[statusId] !== "Ready" || row.source?.present === false)
        continue;
      plan.push({
        tableId,
        recordId: row.id,
        patch: {
          request_id: ctx.requestId(
            `queue/${tableId}/${row.id}/${statusId}/${row.revision}`,
          ),
          expected_revision: row.revision,
          values: { [statusId]: "Queued" },
        },
      });
      if (plan.length === 100) return plan;
    }
    after = page.next_cursor ?? undefined;
  } while (after);
  return plan;
}

/** Apply a reviewed plan sequentially. Each record commits separately.
 * @param {Context} ctx
 * @param {Awaited<ReturnType<typeof planQueue>>} plan
 */
export async function applyReviewed(ctx, plan) {
  const saved = [];
  for (const { tableId, recordId, patch } of plan) {
    saved.push(await ctx.tables.byId(tableId).update(recordId, patch));
  }
  return saved;
}
