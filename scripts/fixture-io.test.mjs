import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { fixtureFetch, fixtureId, readCredential, rehearsalSite } from "./fixture-io.mjs";

test("fixture credentials are bounded, private and specific to their purpose", t => {
  const root = mkdtempSync(join(tmpdir(), "fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "owner");
  const token = "avm_" + "a".repeat(64);
  writeFileSync(path, token + "\n", { mode: 0o600 });
  assert.equal(readCredential(path), token);
  assert.throws(() => readCredential(path, "avc"));
  symlinkSync(path, path + ".link");
  assert.throws(() => readCredential(path + ".link"));
  chmodSync(path, 0o644);
  assert.throws(() => readCredential(path));
  chmodSync(path, 0o600);
  writeFileSync(path, token + "\nextra");
  assert.throws(() => readCredential(path));
});

test("fixture identifiers and rehearsal paths have fixed shapes", () => {
  assert.throws(() => fixtureId("../tables"));
  assert.throws(() => rehearsalSite("main"));
  assert.throws(() => rehearsalSite("test-123456789abc/../other"));
  assert.equal(rehearsalSite("restore-123456789abc"), ".local/lab-restore-123456789abc");
});

test("local requests reject external destinations and redirects", async t => {
  assert.throws(() => fixtureFetch("https://127.0.0.1@example.test"));
  assert.throws(() => fixtureFetch("https://example.test"));
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    res.writeHead(307, { Location: "/second" }).end();
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  await assert.rejects(fixtureFetch("http://127.0.0.1:" + server.address().port, {redirect: "follow"}));
  assert.deepEqual(hits, ["/"]);
});
