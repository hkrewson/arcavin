// Contract only. Preserve command IDs when retrying an uncertain result.
/** @typedef {import("../index").Context} Context */

/** @param {Context} ctx @param {string} tableId @param {string} variableId */
export async function readRate(ctx, tableId, variableId) {
  const variables = await ctx.tables.byId(tableId).variables();
  const rate = variables.find((v) => v.id === variableId);
  if (rate?.kind !== "decimal" || typeof rate.value !== "string")
    throw Error("Decimal rate unavailable");
  return rate.value;
}

/** @param {Context} ctx @param {string} relationshipId @param {string} parentId */
export function firstChildren(ctx, relationshipId, parentId) {
  return ctx.relationships.query(relationshipId, {
    record_id: parentId,
    direction: "children",
    limit: 25,
  });
}

/** @param {Context} ctx @param {string} relationshipId @param {string} parentId @param {string} childId */
export function linkChild(ctx, relationshipId, parentId, childId) {
  return ctx.relationships.link(relationshipId, {
    parent_record: parentId,
    child_record: childId,
    request_id: ctx.requestId(`link/${relationshipId}/${parentId}/${childId}`),
  });
}
