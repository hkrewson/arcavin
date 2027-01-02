import { fixtureFetch, fixtureId, readCredential } from "./fixture-io.mjs";
// Provisions only the local synthetic source. Owner credentials never leave localhost.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, constants } from "node:fs";
import { resolve } from "node:path";
import { createPki, fingerprint, writeAgentConfig } from "./agent-pki.mjs";
for (const file of ["dev-gateway.sql", "gateway.sql"]) {
  execFileSync("docker", [
    "compose", "exec", "-T", "database", "psql", "-X", "-U",
    "arcavin_bootstrap", "-d", "arcavin", "-v", "ON_ERROR_STOP=1",
  ], { input: readFileSync("ops/postgres/" + file) });
}
const root = resolve(".local/agents"),
  base = `http://127.0.0.1:${process.env.ARCAVIN_API_PORT || 8080}`;
const owner = readCredential(".local/owner.token");
async function api(path, method = "GET", body) {
  const r = await fixtureFetch(base + "/api/v1" + path, {
    method,
    headers: {
      Authorization: `Bearer ${owner}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok)
    throw Error(
      `Local setup request failed (${r.status}); inspect agent configuration.`,
    );
  return r.status === 204 ? undefined : r.json();
}
try {
  if (!existsSync(root + "/agent/identity.pem")) createPki(root);
  const cert = fingerprint(root + "/agent/agent.crt");
  const me = await api("/me"),
    ws = `/workspaces/${me.workspace_id}`;
  const agents = await api(ws + "/agents");
  let agent = agents.find((a) => a.name === "Development agent");
  let token = existsSync(root + "/agent/enrollment.token")
    ? readCredential(root + "/agent/enrollment.token", "ave")
    : "";
  if (agent) {
    if (agent.certificate_sha256 !== cert || agent.revoked_at)
      throw Error(
        "Existing development identity differs or is revoked; explicit rotation/re-enrollment is required.",
      );
  } else {
    const issued = await api(ws + "/agents", "POST", {
      name: "Development agent",
      certificate_sha256: cert,
    });
    agent = { id: issued.agent_id };
    token = issued.token;
  }
  writeAgentConfig(root + "/agent", "https://agent-gateway:8443/", token);
  const env = {
    ...process.env,
    ARCAVIN_LOCAL_UID: String(process.getuid()),
    ARCAVIN_LOCAL_GID: String(process.getgid()),
  };
  execFileSync(
    "docker",
    ["compose", "--profile", "agents", "up", "-d", "agent-gateway", "agent"],
    { env, stdio: "inherit" },
  );
  let ready = false;
  for (let i = 0; i < 40; i++) {
    const a = (await api(ws + "/agents")).find((a) => a.id === agent.id);
    if (a?.enrolled_at && a?.last_seen_at) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready)
    throw Error(
      "Agent enrollment timed out. Check certificate validity and enrollment expiry.",
    );
  const sources = await api(ws + "/sources");
  let source = sources.find(
    (s) => s.agent_id === agent.id && s.local_name === "fixture-postgres",
  );
  if (!source) {
    const id = await api(ws + "/sources", "POST", {
      agent_id: agent.id,
      name: "Development PostgreSQL",
      local_name: "fixture-postgres",
    });
    source = { id };
  }
  writeFileSync(
    root + "/fixture.json",
    JSON.stringify(
      {
        workspace_id: fixtureId(me.workspace_id),
        agent_id: fixtureId(agent.id),
        source_id: fixtureId(source.id),
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600, flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW },
  );
  console.log(
    "Development agent enrolled over mTLS. Synthetic PostgreSQL source registered. IDs are in .local/agents/fixture.json; private keys and enrollment token remain in .local.",
  );
} catch (e) {
  console.error(e.message.replaceAll(owner, "[REDACTED]"));
  process.exitCode = 1;
}
