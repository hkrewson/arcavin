// Disposable development PKI only. CA private key never mounts into a service.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  constants,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
const openssl = (...args) =>
  execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] });
export const fingerprint = (cert) =>
  createHash("sha256")
    .update(openssl("x509", "-in", cert, "-outform", "DER"))
    .digest("hex");
export function issueIdentity(
  root,
  name,
  server = false,
  hostname = "agent-gateway",
) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  openssl(
    "req",
    "-new",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    join(dir, `${name}.key`),
    "-out",
    join(dir, `${name}.csr`),
    "-subj",
    `/CN=arcavin-${name}`,
  );
  writeFileSync(
    join(dir, "extensions.cnf"),
    `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=${server ? "serverAuth" : "clientAuth"}\n${server ? `subjectAltName=DNS:${hostname},DNS:localhost,IP:127.0.0.1\n` : ""}`,
    { mode: 0o600 },
  );
  openssl(
    "x509",
    "-req",
    "-in",
    join(dir, `${name}.csr`),
    "-CA",
    join(root, "authority/ca.crt"),
    "-CAkey",
    join(root, "authority/ca.key"),
    "-CAcreateserial",
    "-out",
    join(dir, `${name}.crt`),
    "-days",
    "7",
    "-sha256",
    "-extfile",
    join(dir, "extensions.cnf"),
  );
  copyFileSync(join(root, "authority/ca.crt"), join(dir, "ca.crt"));
  chmodSync(join(dir, `${name}.key`), 0o600);
  writeFileSync(
    join(dir, "identity.pem"),
    Buffer.concat([
      readFileSync(join(dir, `${name}.crt`)),
      readFileSync(join(dir, `${name}.key`)),
    ]),
    { mode: 0o600 },
  );
  return { dir, fingerprint: fingerprint(join(dir, `${name}.crt`)) };
}
export function createPki(root, hostname = "agent-gateway") {
  mkdirSync(join(root, "authority"), { recursive: true, mode: 0o700 });
  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    join(root, "authority/ca.key"),
    "-out",
    join(root, "authority/ca.crt"),
    "-days",
    "30",
    "-sha256",
    "-subj",
    "/CN=Arcavin local development CA",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign",
  );
  chmodSync(join(root, "authority/ca.key"), 0o600);
  issueIdentity(root, "server", true, hostname);
  return issueIdentity(root, "agent");
}
export function writeAgentConfig(
  dir,
  serverUrl,
  enrollment,
  extraSources = [],
) {
  if (enrollment !== "") {
    if (typeof enrollment !== "string" || !/^ave_[0-9a-f]{64}$/.test(enrollment))
      throw Error("Invalid enrollment token");
    writeFileSync(join(dir, "enrollment.token"), enrollment + "\n", {
      mode: 0o600,
      flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    });
  }
  writeFileSync(
    join(dir, "source.url"),
    "postgres://arcavin_source_reader:local-reader-only@source:5432/source_fixture\n",
    { mode: 0o600 },
  );
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify(
      {
        server_url: serverUrl,
        ca_file: "/agent/ca.crt",
        identity_file: "/agent/identity.pem",
        enrollment_file: "/agent/enrollment.token",
        sources: [
          {
            name: "fixture-postgres",
            database_url_file: "/agent/source.url",
            allow_plaintext: true,
            tables: [{ schema: "public", table: "inventory" }],
          },
          ...extraSources,
        ],
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
}
