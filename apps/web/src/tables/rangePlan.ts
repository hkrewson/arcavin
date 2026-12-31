import type { FieldView, RecordView, RecordPatch } from "@arcavin/api-client";
import { parse, parseTsv, writable, ruleIssue, uniqueKey } from "./csv";

export type Bounds = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};
export type Operation = "Paste" | "Fill down" | "Fill right";
type Change = {
  row: number;
  field: FieldView;
  before: unknown;
  after: unknown;
  error?: string;
  changed: boolean;
};
export type RangePlan = {
  operation: Operation;
  patches: RecordPatch[];
  cells: Change[];
  issue?: string;
};

function raw(value: unknown) {
  return value == null
    ? null
    : Array.isArray(value)
      ? JSON.stringify(value)
      : String(value);
}

export function rangePlan(
  rows: RecordView[],
  fields: FieldView[],
  operation: Operation,
  box: Bounds,
  input?: string,
): RangePlan {
  const { top, left } = box;
  let { bottom, right } = box;
  const matrix = operation === "Paste" ? parseTsv(input ?? "") : undefined;
  const scalar = matrix?.length === 1 && matrix[0]?.length === 1;
  if (matrix && !scalar) {
    const height = matrix.length,
      width = matrix[0]?.length ?? 0;
    if (!width) throw Error("The clipboard is empty.");
    if (top === bottom && left === right) {
      bottom = top + height - 1;
      right = left + width - 1;
    } else if (bottom - top + 1 !== height || right - left + 1 !== width) {
      throw Error(
        "Match the selected dimensions or paste from one starting cell.",
      );
    }
  }
  if (bottom >= rows.length || right >= fields.length)
    throw Error(
      "The paste extends beyond this page or the visible fields. Choose a smaller range.",
    );
  let remaining = 256 * 1024;
  const seen = new Map<string, Change>();
  const cells: Change[] = [],
    patches: RecordPatch[] = [];
  for (let y = top; y <= bottom; y++) {
    const row = rows[y]!;
    const patch: RecordPatch = {
      id: row.id,
      expected_revision: row.revision,
      values: {},
    };
    patches.push(patch);
    for (let x = left; x <= right; x++) {
      if (
        (operation === "Fill down" && y === top) ||
        (operation === "Fill right" && x === left)
      )
        continue;
      const field = fields[x]!;
      const source = operation === "Fill right" ? fields[left]! : field;
      const value = matrix
        ? scalar
          ? matrix[0]![0]!
          : matrix[y - top]![x - left]!
        : raw((operation === "Fill down" ? rows[top]! : row).values[source.id]);
      remaining -= value?.length ?? 0;
      if (remaining < 0)
        throw Error("Expanded values exceed 256 KiB. Choose a smaller range.");
      const cell: Change = {
        row: y + 1,
        field,
        before: row.values[field.id] ?? null,
        after: value,
        changed: false,
      };
      cells.push(cell);
      try {
        if (!writable(field))
          throw Error("This field cannot be edited in a range.");
        if (!matrix && !writable(source))
          throw Error("Use an editable field as the fill source.");
        cell.after = value == null ? null : parse(field, value);
        const issue = ruleIssue(field, cell.after);
        if (issue) throw Error(issue);
        const unique = uniqueKey(field, cell.after);
        if (unique !== undefined) {
          const key = field.id + ":" + unique;
          const previous = seen.get(key);
          if (previous || operation === "Fill down") {
            const message = "This value must be unique.";
            if (previous) {
              previous.error = message;
              previous.changed = false;
            }
            throw Error(message);
          }
          seen.set(key, cell);
        }
        cell.changed =
          JSON.stringify(cell.after) !== JSON.stringify(cell.before);
        if (cell.changed) patch.values[field.id] = cell.after;
      } catch (e) {
        cell.error =
          e instanceof SyntaxError
            ? "Use a JSON list of existing options."
            : (e as Error).message;
      }
    }
  }
  const issue =
    new Blob([JSON.stringify(patches)]).size > 256 * 1024 - 256
      ? "The request exceeds 256 KiB. Choose a smaller range."
      : undefined;
  return { operation, patches, cells, issue };
}
