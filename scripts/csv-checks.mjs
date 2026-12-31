import assert from "node:assert/strict";
import { csvText, parseCsv, parseTsv, parse, ruleIssue, uniqueKey } from "../apps/web/src/tables/csv.ts";
assert.deepEqual(parseCsv('Project\r\n\r\n""\r\n').rows, [[null], [""]]);
const fixture = parseCsv(
  '\uFEFFName,Note,Units\r\n"North, west","a""b\r\nc",0\r\n"",,12',
);
assert.deepEqual(fixture.rows, [
  ["North, west", 'a"b\r\nc', "0"],
  ["", null, "12"],
]);
for (const bad of [
  "",
  "a,A\n1,2",
  "a,b\n1",
  'a\n"broken',
  'a\n"closed"x',
  'a\nb"c',
  "n\n" + "a\n".repeat(201),
])
  assert.throws(() => parseCsv(bad));
const fields = [
  { id: "t", kind: "text", name: "=title" },
  { id: "n", kind: "decimal", name: "Budget" },
];
const output = csvText(fields, [
  { values: { t: "  =1+1", n: "-9007199254740993.25" } },
  { values: { t: '"a,b"\ntext', n: null } },
]);
assert.deepEqual(parseCsv(output), {
  headers: ["'=title", "Budget"],
  rows: [
    ["'  =1+1", "-9007199254740993.25"],
    ['"a,b"\ntext', null],
  ],
});
assert.throws(() => parse({ kind: "date" }, "2026-02-29"));
assert.throws(() => parse(fields[1], "1e20"));
assert.equal(parse({ kind: "checkbox" }, "false"), false);
console.log(
  "CSV syntax, field values, precision and spreadsheet escaping passed.",
);

assert.deepEqual(parseTsv('1\t""\t\n2\t"a\tb"\t"c""d"\n'), [["1", "", null], ["2", "a\tb", 'c"d']]);
assert.deepEqual(parseTsv("1\r\n\r\n3"), [["1"], [null], ["3"]]);
for (const input of ["", "a\tb\nc", '"unfinished', "a".repeat(262145), "x\n".repeat(201), "x\t".repeat(100)]) {
  assert.throws(() => parseTsv(input));
}

const bounded = {kind:"decimal",validation:{minimum:"-0.5",maximum:"9007199254740993.01",unique:true}};
assert.equal(ruleIssue(bounded,"9007199254740993.01"),undefined);
assert.match(ruleIssue(bounded,"9007199254740993.010000000000000001"),/Maximum/);
assert.match(ruleIssue(bounded,"-0.500000000000000001"),/Minimum/);
assert.equal(uniqueKey(bounded,"-0.000"),uniqueKey(bounded,"0"));
assert.match(ruleIssue({kind:"text",validation:{required:true}},"  "),/required/);
assert.equal(ruleIssue({kind:"checkbox",validation:{required:true}},false),undefined);
