// Run on the agent host. A recovery kit contains only an endpoint, public CA
// certificate and source policy. Restoring it always requires fresh enrollment.
import { X509Certificate, randomBytes, timingSafeEqual } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  statSync,
  realpathSync,
  mkdirSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [action, dir, archive] = process.argv.slice(2);
const file = (name) => join(dir, name);
const read = (name) => readFileSync(file(name), "utf8");
const cert = (name) => new X509Certificate(read(name));
const path = (name) => {
  if (!/^\/agent\/[\w.-]+$/.test(name) || [".", ".."].includes(name.slice(7)))
    throw Error("Invalid agent path");
  return name.slice(7);
};
function check(certificate, label) {
  const now = Date.now();
  if (
    now < certificate.validFromDate.getTime() ||
    now >= certificate.validToDate.getTime()
  )
    throw Error("Certificate outside its validity period");
  if (certificate.validToDate.getTime() - now <= 30 * 86400000) {
    console.error(
      label +
        " expires " +
        certificate.validToDate.toISOString() +
        ". Rotate within 30 days.",
    );
    process.exitCode = 2;
  }
}
function policy(input) {
  const url = new URL(input.server_url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Unexpected gateway origin");
  const names = (list) =>
    list?.map((name) => {
      if (typeof name !== "string") throw Error();
      return name;
    });
  return {
    server_url: url.origin,
    ca_file: "/agent/ca.crt",
    identity_file: "/agent/identity.pem",
    enrollment_file: "/agent/enrollment.token",
    sources: (input.sources ?? []).map((s) => ({
      name: s.name,
      connector: s.connector,
      schemas: names(s.schemas),
      tables: s.tables?.map(({ schema, table }) => ({ schema, table })),
      database_url_file: s.database_url_file,
      database_file: s.database_file,
      reader_policy: s.reader_policy
        ? {
            operations: names(s.reader_policy.operations),
            columns: names(s.reader_policy.columns),
            max_rows: s.reader_policy.max_rows,
            max_bytes: s.reader_policy.max_bytes,
          }
        : undefined,
    })),
  };
}
function main() {
  process.umask(0o077);
  if (action === "keygen") {
    writeFileSync(dir, randomBytes(32), { mode: 0o600, flag: "wx" });
    return;
  }
  if (action === "check") {
    if (!archive) {
      const input = JSON.parse(read("config.json"));
      check(cert(path(input.identity_file)), "Agent identity");
      check(cert(path(input.ca_file)), "Gateway CA");
    } else {
      check(cert("server.crt"), "Gateway identity");
      check(cert("ca.crt"), "Agent CA");
    }
    return;
  }
  if (!["backup", "restore"].includes(action) || !archive) throw Error();
  const key = realpathSync(process.env.ARCAVIN_AGENT_BACKUP_KEY);
  const data = readFileSync(key);
  if (data.length !== 32 || (statSync(key).mode & 0o077) !== 0) throw Error();
  if (
    process.env.ARCAVIN_BACKUP_KEY &&
    timingSafeEqual(data, readFileSync(process.env.ARCAVIN_BACKUP_KEY))
  )
    throw Error();
  const backup = action === "backup";
  let input;
  if (backup) {
    const root = realpathSync(dir) + sep;
    if (key.startsWith(root) || resolve(archive).startsWith(root))
      throw Error();
    const config = JSON.parse(read("config.json"));
    input = JSON.stringify({
      config: policy(config),
      ca: cert(path(config.ca_file)).toString(),
    });
  }
  const run = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./archive.mjs", import.meta.url)),
      backup ? "encrypt" : "decrypt",
      key,
      archive,
    ],
    { input: input ?? "", maxBuffer: 1024 * 1024 },
  );
  if (run.status !== 0) throw Error();
  if (!backup) {
    const bundle = JSON.parse(run.stdout.toString());
    const config = policy(bundle.config),
      ca = new X509Certificate(bundle.ca);
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(file("ca.crt"), ca.toString(), { flag: "wx" });
    writeFileSync(file("config.json"), JSON.stringify(config, null, 2), {
      flag: "wx",
    });
    console.log(
      "Offline policy restored. Reprovision credentials and enroll a new identity.",
    );
  }
}
try {
  main();
} catch {
  console.error(
    "Agent security check failed. Verify paths, certificates, archive and private key permissions.",
  );
  process.exitCode = 1;
}
