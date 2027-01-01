import { fixtureFetch, readCredential, rehearsalOrigin, rehearsalSite } from "../../scripts/fixture-io.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createPki, writeAgentConfig } from "../../scripts/agent-pki.mjs";

const site = rehearsalSite(process.env.ARCAVIN_SITE);
const token = readCredential(site + "/access/owner.token");
let base = rehearsalOrigin() + "/api/v1";
async function api(path, body) {
  const response = await fixtureFetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(7000),
  });
  assert(response.ok, path + " returned " + response.status);
  return response.json();
}
async function waitFor(check) {
  for (let i = 0; i < 60; i++) {
    const result = await check();
    if (result) return result;
    await delay(500);
  }
  throw Error("Timed out waiting for agent or publication");
}
base += "/workspaces/" + (await api("/me")).workspace_id;
const name = "Acceptance remote";
if (process.argv[2] === "prepare") {
  const identity = createPki(site, "gateway");
  for (const file of ["server.crt", "server.key", "ca.crt"])
    copyFileSync(site + "/server/" + file, site + "/gateway/" + file);
  const issued = await api("/agents", {
    name,
    certificate_sha256: identity.fingerprint,
  });
  writeAgentConfig(site + "/agent", "https://gateway:8443/", issued.token);
} else {
  const agent = await waitFor(async () =>
    (await api("/agents")).find(
      (a) => a.name === name && a.enrolled_at && a.last_seen_at,
    ),
  );
  const source_id = await api("/sources", {
    agent_id: agent.id,
    name: "Remote inventory",
    local_name: "fixture-postgres",
  });
  const table = await api("/mirrors", {
    request_id: randomUUID(),
    name: "Remote inventory",
    source_id,
    source_table: { schema: "public", table: "inventory" },
  });
  const path = "/tables/" + table.id;
  const run = await api(path + "/sync", { request_id: randomUUID() });
  await waitFor(async () => {
    const current = (await api(path + "/sync/runs")).find(
      (r) => r.id === run.id,
    );
    assert(!["failed", "cancelled"].includes(current.state), current.error);
    return current.state === "published";
  });
  const records = (await api(path + "/records")).records;
  assert.equal(records.length, 2);
  assert(records.every((row) => row.source.present));
  assert(
    records.some((row) => Object.values(row.values).includes("fixture-host-a")),
  );
  console.log(
    "Separate agent project enrolled over mTLS and published two source records.",
  );
}
