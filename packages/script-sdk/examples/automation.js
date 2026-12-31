// Paste the body of either function in the automation editor.
/** @param {import("../index").AutomationContext} ctx */
export function countMatches(ctx) {
  return "Matched " + ctx.records.length + " records";
}

/** Select a writable text field first. Run in preview mode to check the count.
 * @param {import("../index").AutomationContext} ctx */
export function review(ctx) {
  const status = ctx.writable[0];
  if (!status) throw Error("Select a status field");
  const table = ctx.tables.byId(ctx.tableId);
  let count = 0;
  for (const row of table.query()) {
    if (row.values[status] === "Ready") {
      table.update(row.id, { [status]: "Reviewed" });
      count++;
    }
  }
  return "Ready for review: " + count;
}
