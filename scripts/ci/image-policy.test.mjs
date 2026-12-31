import assert from "node:assert/strict";
import test from "node:test";
import { evaluate } from "./image-policy.mjs";

const scan = (...Vulnerabilities) => evaluate({
  ArtifactType: "container_image",
  Results: [
    { Class: "os-pkgs", Packages: [{ Name: "sample" }] },
    { Class: "lang-pkgs", Vulnerabilities },
  ],
});

test("critical findings always block, including without a fix", () => {
  for (const FixedVersion of [undefined, "2.0"]) {
    assert.equal(scan({ Severity: "CRITICAL", FixedVersion }).blocked, true);
  }
});

test("unfixed highs stay visible and a fixable high blocks", () => {
  const high = { Severity: "HIGH" };
  assert.deepEqual(scan(high), { critical: 0, fixable: 0, unfixed: 1, blocked: false });
  assert.equal(scan(high, { ...high, FixedVersion: "1.1" }).blocked, true);
  assert.equal(scan().blocked, false);
});

test("an empty report cannot pass", () => {
  assert.throws(() => evaluate({ ArtifactType: "container_image", Results: [] }));
});
