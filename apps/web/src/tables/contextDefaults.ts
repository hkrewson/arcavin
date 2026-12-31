import type { FieldView, Layout } from "@arcavin/api-client";
import { scaled } from "./csv";
import type { CellValues } from "./RecordEditor";

export function seedValue(f: FieldView, defaults?: CellValues) {
  return defaults && Object.hasOwn(defaults, f.id)
    ? defaults[f.id]
    : (f.default_value ?? null);
}

export function filterIssue(f: FieldView, value: unknown, layout?: Layout) {
  for (const filter of layout?.filters ?? []) {
    if (filter.field !== f.id) continue;
    const operand = filter.value ?? "";
    const op = filter.op;
    if (op === "empty") {
      if (value != null) return "Leave this field blank to match the view.";
      continue;
    }
    if (value == null) return "This view needs a value here.";
    if (op === "filled") continue;
    if (op === "contains") {
      if (
        Array.isArray(value)
          ? !value.includes(operand)
          : !String(value).toLowerCase().includes(operand.toLowerCase())
      )
        return "This view requires “" + operand + "”.";
      continue;
    }
    const numeric = ["decimal", "percent", "rating", "currency"].includes(
      f.kind,
    );
    const canonical = (v: string) => {
      if (numeric) return scaled(v);
      if (f.kind === "uuid" || f.kind === "collaborator")
        return v.replace(/[{}-]/g, "").toLowerCase();
      return v;
    };
    if (
      numeric &&
      [String(value), operand].some(
        (v) => v.length > 1024 || !/^-?\d+(\.\d+)?$/.test(v),
      )
    )
      return "Enter a decimal number.";
    const left = canonical(String(value)),
      right = canonical(operand);
    const valid = {
      eq: left === right,
      ne: left !== right,
      gt: left > right,
      gte: left >= right,
      lt: left < right,
      lte: left <= right,
    };
    if (!valid[op]) {
      const label = {
        eq: "equal to",
        ne: "different from",
        gt: "greater than",
        gte: "at least",
        lt: "less than",
        lte: "at most",
      };
      return (
        "To match this view, use a value " + label[op] + " “" + operand + "”."
      );
    }
  }
}
