import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function check({ services, networks }, remote) {
  const apps = remote ? ["agent"] :
    ["admin", "api", "worker", "gateway", "dispatcher", "script-worker", "script-runner", "studio"];
  const expected = remote ? apps : [...apps, "database"];
  assert.deepEqual(Object.keys(services).sort(), expected.sort(), "review changed service inventory");
  for (const name of apps) {
    const s = services[name];
    assert.equal(s.user, "10001:10001", name);
    assert.equal(s.read_only, true, name);
    assert.deepEqual(s.cap_drop, ["ALL"], name);
    assert.deepEqual(s.security_opt, ["no-new-privileges:true"], name);
    assert.ok(s.pids_limit > 0 && s.pids_limit <= 256, name);
    assert.ok(!s.privileged && !s.cap_add?.length && !s.devices?.length &&
      !s.pid && !s.ipc && !s.volumes_from && !s.use_api_socket, name);
    for (const mount of s.volumes ?? []) {
      assert.ok(!mount.source?.includes("docker.sock"), name);
      if (!mount.read_only) {
        assert.ok((name === "admin" && mount.target === "/access") ||
          (name === "script-runner" && mount.target === "/ipc"), name);
      }
    }
    if (name === "script-runner") {
      assert.equal(s.network_mode, "none");
      assert.ok(!s.networks && s.mem_limit && s.cpus && s.volumes.length === 1);
    } else assert.ok(!s.network_mode, name);
    if (["api", "admin", "worker", "script-worker"].includes(name))
      assert.deepEqual(Object.keys(s.networks), ["private"], name);
    for (const port of s.ports ?? []) {
      assert.ok(["studio", "gateway"].includes(name) && port.host_ip === "127.0.0.1", name);
    }
  }
  if (!remote) {
    assert.equal(networks.private.internal, true);
    assert.ok(!services.database.ports && !services.database.privileged);
    assert.deepEqual(Object.keys(services.database.networks), ["private"]);
    assert.match(services.database.image, /@sha256:[0-9a-f]{64}$/);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of ["compose", "agent"]) {
    const data = execFileSync("docker", ["compose", "--env-file", "/dev/null",
      "-f", "ops/homelab/" + file + ".yaml", "--profile", "*", "config", "--format", "json"],
    { env: { ...process.env, RUN_UID: "10001", RUN_GID: "10001", SITE: "/nonexistent/site",
      AGENT_DIR: "/nonexistent/agent", STUDIO_BIND: "", GATEWAY_BIND: "" } });
    check(JSON.parse(data), file === "agent");
  }
}
