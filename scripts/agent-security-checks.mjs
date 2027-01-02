import { createPki, writeAgentConfig } from "./agent-pki.mjs";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "arcavin-cert-"));
const agent = join(root, "agent"),
  archive = join(root, "archive"),
  restored = join(root, "restored");
const key = join(root, "agent.key"),
  other = join(root, "manager.key");
const run = (args, selected = key) =>
  execFileSync(process.execPath, ["ops/homelab/agent-security.mjs", ...args], {
    stdio: "pipe",
    env: {
      ...process.env,
      ARCAVIN_AGENT_BACKUP_KEY: selected,
      ARCAVIN_BACKUP_KEY: other,
    },
  });
try {
  createPki(root);
  writeAgentConfig(
    agent,
    "https://agent-gateway:8443/",
    "ave_" + "a".repeat(64),
  );
  assert.throws(
    () => run(["check", agent]),
    (e) => e.status === 2 && e.stderr.toString().includes("expires"),
  );
  assert.throws(
    () => run(["check", join(root, "server"), "gateway"]),
    (e) => e.status === 2 && e.stderr.toString().includes("Gateway identity"),
  );
  run(["keygen", key]);
  run(["keygen", other]);
  assert.throws(() => run(["backup", agent, archive], other));
  run(["backup", agent, archive]);
  assert(!readFileSync(archive).includes("agent-gateway"));
  const wrong = join(root, "wrong.key");
  run(["keygen", wrong]);
  assert.throws(() => run(["restore", restored, archive], wrong));
  assert(!existsSync(restored));
  run(["restore", restored, archive]);
  assert.deepEqual(readdirSync(restored).sort(), ["ca.crt", "config.json"]);
  const config = readFileSync(join(restored, "config.json"), "utf8");
  assert(
    !config.includes("ave_" + "a".repeat(64)) &&
      !config.includes("local-reader-only"),
  );
  assert.equal(JSON.parse(config).server_url, "https://agent-gateway:8443");
  console.log(
    "Certificate warning, key separation, encrypted policy and offline recovery passed.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
