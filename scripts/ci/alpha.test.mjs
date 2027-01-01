import { test } from "node:test";
import assert from "node:assert/strict";
import { nextAlpha } from "./alpha.mjs";

test("number only the current alpha series and skip commits already tagged", () => {
  const tag = (name, sha = "old") => ({ name, commit: {sha} });
  const tags = [tag("v0.1.0"), tag("v0.2.0-alpha.300"), tag("v0.1.0-alpha.999x")];
  assert.equal(nextAlpha(tags, "new"), "v0.1.0-alpha.89");
  tags.push(tag("v0.1.0-alpha.100"), tag("v0.1.0-alpha.99", "previous"));
  assert.equal(nextAlpha(tags, "new"), "v0.1.0-alpha.101");
  assert.equal(nextAlpha(tags, "previous"), null);
});
