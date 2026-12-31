import type { FieldView, RecordView } from "@arcavin/api-client";
export function parse(f: FieldView, value: string) {
  if (value.includes("\0")) throw Error("NUL characters are not supported.");
  if (f.kind === "text" && Array.from(value).length > 10000)
    throw Error("Text exceeds 10,000 characters.");
  if (
    f.kind === "date" &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value.startsWith("0000") ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)
  )
    throw Error("Use a valid YYYY-MM-DD date.");
  if (f.kind === "attachment") throw Error("Choose a file in record details.");
  if (f.kind === "multi_select") {
    const items: unknown = JSON.parse(value);
    if (
      !Array.isArray(items) ||
      !items.length ||
      new Set(items).size !== items.length ||
      items.some((x) => !f.options.includes(x))
    )
      throw Error("Paste a list of existing options.");
    return items as string[];
  }
  if (f.kind === "collaborator" && !Object.hasOwn(f.collaborators ?? {}, value))
    throw Error("Choose a workspace member.");
  if (f.kind === "rating" && !/^[1-5]$/.test(value))
    throw Error("Choose a rating from 1 to 5.");
  if (f.kind === "checkbox") {
    if (!/^(true|false)$/i.test(value))
      throw Error("Paste true or false for a checkbox.");
    return value.toLowerCase() === "true";
  }
  if (f.kind === "single_select" && !f.options.includes(value))
    throw Error("Choose an existing option.");
  if (
    ["decimal", "currency", "percent"].includes(f.kind) &&
    !/^-?\d+(\.\d+)?$/.test(value)
  )
    throw Error("Enter a decimal number.");
  if (["decimal", "currency", "percent"].includes(f.kind)) {
    const [whole = "", fraction = ""] = value.replace(/^-/, "").split(".");
    if (
      value.length > 100 ||
      whole.replace(/^0+/, "").length > 20 ||
      fraction.replace(/0+$/, "").length > 18
    )
      throw Error("Use up to 20 integer and 18 fractional digits.");
  }
  if (
    f.kind === "uuid" &&
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
  )
    throw Error("Enter a valid UUID.");
  return value;
}

export function writable(f: FieldView) {
  return (
    !f.read_only &&
    !f.source_column &&
    !f.related &&
    ![
      "attachment",
      "formula",
      "linked_record",
      "count",
      "rollup",
      "lookup",
    ].includes(f.kind)
  );
}
// Bare empty cells represent null. Quoted empty cells preserve empty text.
function parseDelimited(input: string, separator: "," | "\t") {
  const tsv = separator === "\t";
  const source = input.replace(/^\uFEFF/, "");
  if (source.includes("\0"))
    throw Error("Use a UTF-8 CSV without NUL characters.");
  const rows: (string | null)[][] = [];
  let row: (string | null)[] = [],
    cell = "",
    quoted = false,
    closed = false;
  const endField = () => {
    if (row.length >= 100) throw Error("Use at most 100 columns.");
    row.push(closed || cell !== "" ? cell : null);
    cell = "";
    closed = false;
  };
  const endRow = (lineBreak = false) => {
    if (
      row.length ||
      closed ||
      cell !== "" ||
      (lineBreak && (tsv || rows[0]?.length === 1))
    ) {
      endField();
      if (rows.length >= (tsv ? 200 : 201))
        throw Error("Import up to 200 records at once.");
      if (rows[0] && row.length !== rows[0].length)
        throw Error("Column count differs at row " + (rows.length + 1) + ".");
      rows.push(row);
      row = [];
    }
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (source[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === separator) endField();
    else if (ch === "\n" || ch === "\r") {
      endRow(true);
      if (ch === "\r" && source[i + 1] === "\n") i++;
    } else if (closed)
      throw Error(
        "Unexpected text after a closing quote at row " +
          (rows.length + 1) +
          ".",
      );
    else if (ch === '"' && cell === "") quoted = true;
    else if (!tsv && ch === '"')
      throw Error("Unexpected quote at CSV row " + (rows.length + 1) + ".");
    else cell += ch;
  }
  if (quoted) throw Error("The last quoted value is incomplete.");
  endRow();
  return rows;
}

export function parseTsv(input: string) {
  if (!input) throw Error("The clipboard is empty.");
  if (new Blob([input]).size > 256 * 1024)
    throw Error("Paste up to 256 KiB at once.");
  return parseDelimited(input, "\t");
}

export function parseCsv(input: string) {
  const rows = parseDelimited(input, ",");
  if (rows.length < 2) throw Error("Include a header and at least one record.");
  const headers = rows.shift()!.map((h) => h?.trim() ?? "");
  if (
    headers.includes("") ||
    new Set(headers.map((h) => h.toLowerCase())).size !== headers.length
  )
    throw Error("Give every CSV column a unique, non-empty header.");
  return { headers, rows };
}
export function quote(value: unknown, numeric = false) {
  if (value == null) return "";
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  text = spreadsheetText(text, numeric);
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csvText(fields: FieldView[], records: RecordView[]) {
  const lines = [fields.map((f) => quote(f.name)).join(",")];
  for (const row of records) {
    lines.push(
      fields
        .map((f) => {
          const v = row.values[f.id];
          if (row.formula_errors?.[f.id])
            return quote("#ERROR " + row.formula_errors[f.id]);
          if (
            f.kind === "attachment" &&
            v &&
            typeof v === "object" &&
            "name" in v
          )
            return quote(v.name);
          return quote(
            v,
            ["decimal", "currency", "percent", "rating"].includes(f.kind) &&
              /^-?\d+(\.\d+)?$/.test(String(v)),
          );
        })
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
export function downloadCsv(
  name: string,
  fields: FieldView[],
  rows: RecordView[],
) {
  downloadCsvText(name,csvText(fields,rows));
}
export function downloadCsvText(name:string, text:string){
  const file = new Blob([text], {
    type: "text/csv;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name.replace(/[^\p{L}\p{N} ._-]/gu, "_") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function spreadsheetText(text: string, numeric: boolean) {
  if (!numeric && /^[\s\u0000-\u001f]*[=+@\-＝＋－＠]|^[\t\r\n]/u.test(text))
    text = "'" + text;
  return text;
}

// Keep the same 18 fractional places as managed numeric storage.
export function scaled(value: string) {
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return BigInt(
    (value.startsWith("-") ? "-" : "") +
      whole +
      fraction.slice(0, 18).padEnd(18, "0"),
  );
}
export function ruleIssue(
  field: FieldView,
  value: unknown,
): string | undefined {
  const rules = field.validation;
  if (!rules) return;
  if (value == null || (field.kind === "text" && !String(value).trim())) {
    return rules.required ? "A value is required." : undefined;
  }
  const text = String(value);
  if (rules.minimum != null || rules.maximum != null) {
    if (
      field.kind !== "date" &&
      (!/^-?\d+(\.\d+)?$/.test(text) || text.length > 100)
    )
      return "Enter a decimal number.";
    const compare = (v: string) => (field.kind === "date" ? v : scaled(v));
    if (rules.minimum != null && compare(text) < compare(rules.minimum))
      return "Minimum allowed is " + rules.minimum + ".";
    if (rules.maximum != null && compare(text) > compare(rules.maximum))
      return "Maximum allowed is " + rules.maximum + ".";
  }
}
export function uniqueKey(field: FieldView, value: unknown) {
  if (!field.validation?.unique || value == null) return;
  if (["decimal", "currency", "percent", "rating"].includes(field.kind))
    return scaled(String(value)).toString();
  return field.kind === "uuid" ? String(value).toLowerCase() : String(value);
}
