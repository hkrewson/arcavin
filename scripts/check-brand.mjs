// Audit the working tree too, including untracked files and generated releases.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, openSync, closeSync, fstatSync, constants } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const retired = /rym{2}a|\bry[mcse]_/i;
function matches(text) {
  for (let n = 0; n < 3; n++) {
    if (retired.test(text)) return true;
    const next = text.replace(/%([\da-f]{2})|\\u00([\da-f]{2})/gi,
      (_, url, escaped) => String.fromCharCode(parseInt(url ?? escaped, 16)));
    if (text === next) break;
    text = next;
  }
  return false;
}
const probe = process.env.RETIRED_PRODUCT ?? ["Ry", "mma"].join("");
for (const value of [probe, probe.toUpperCase(), probe.toLowerCase(), "file-" + probe.toLowerCase() + ".svg", probe.slice(0, 2).toUpperCase() + probe.slice(2).toLowerCase(), probe.slice(0, 2) + "%256d" + probe.slice(3)]) {
  assert(matches(value), "Brand scanner failed its positive control");
}
assert(!matches("Arcavin"));
const failures = new Set();
const scan = (label, content) => {
  if (matches(label) || matches(content)) failures.add(label);
};
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20 });
const paths = new Set(run("git", "ls-files", "-co", "--exclude-standard", "-z").split("\0").filter(Boolean));
for (const path of [...paths]) {
  if (path === "package.json" || path.endsWith("/package.json")) {
    const installed = path.slice(0, -"package.json".length) + "node_modules/.package-lock.json";
    if (existsSync(installed)) paths.add(installed);
  }
}
function include(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) include(path);
    else paths.add(path);
  }
}
for (const dir of ["apps/web/dist", "packages/themes/dist", ...readdirSync("mockup").map(n => join("mockup", n, "dist"))]) {
  if (existsSync(dir)) include(dir);
}
for (const path of paths) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (fstatSync(fd).isFile()) scan(path, readFileSync(fd, "latin1"));
  } catch (error) {
    if (!["ENOENT", "ELOOP"].includes(error.code)) throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
if (process.argv.includes("--docker")) {
  scan("Compose configuration", run("docker", "compose", "--profile", "*", "config"));
  for (const args of [
    ["ps", "-a", "--format", "{{.Names}} {{.Image}}"],
    ["image", "ls", "--format", "{{.Repository}}:{{.Tag}}"],
    ["network", "ls", "--format", "{{.Name}}"],
    ["volume", "ls", "-q"],
  ]) scan(args[0], run("docker", ...args));
  const ids = run("docker", "ps", "-aq", "--filter", "name=arcavin").trim().split(/\s+/).filter(Boolean);
  if (ids.length) scan("Container metadata", run("docker", "inspect", ...ids));
  const images = run("docker", "image", "ls", "-aq", "--no-trunc").trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < images.length; i += 50) {
    scan("Image entrypoints", run("docker", "image", "inspect", "--format",
      "{{json .Config.Entrypoint}}", ...images.slice(i, i + 50)));
  }
}
if (failures.size) throw Error("Retired identity found in " + [...failures].join(", "));
console.log("Arcavin identity checks passed across " + paths.size + " paths.");
