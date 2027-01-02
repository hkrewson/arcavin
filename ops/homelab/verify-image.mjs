import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repo = "hkrewson/arcavin";
const variables = { server: "ARCAVIN_IMAGE", studio: "STUDIO_IMAGE", "script-runner": "SCRIPT_IMAGE" };
export function verify(name, image, revision, ref, run = execFileSync) {
  assert.ok(Object.hasOwn(variables, name), "unknown image");
  const subject = "ghcr.io/" + repo + "-" + name;
  assert.ok(image?.startsWith(subject + "@sha256:") &&
    /^[a-f0-9]{64}$/.test(image.slice(subject.length + 8)), "expected a pinned Arcavin image");
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.match(ref, /^refs\/(heads\/main|tags\/v[0-9]+\.[0-9]+\.[0-9]+(-[\w.-]+)?)$/);
  const digest = image.split(":")[1];
  for (const type of ["https://slsa.dev/provenance/v1", "https://cyclonedx.org/bom"]) {
    const verified = JSON.parse(run("gh", [
      "attestation", "verify", "oci://" + image, "--repo", repo, "--deny-self-hosted-runners",
      "--signer-workflow", repo + "/.github/workflows/ci.yml",
      "--source-digest", revision, "--source-ref", ref, "--predicate-type", type, "--format", "json",
    ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 }));
    assert.ok(verified.some(({ verificationResult: { statement: s } }) =>
      s.predicateType === type && s.subject.some(item =>
        item.name === subject && item.digest.sha256 === digest) &&
      (type === "https://cyclonedx.org/bom" ?
        s.predicate.bomFormat === "CycloneDX" && s.predicate.components?.length > 0 :
        !!s.predicate.buildDefinition && !!s.predicate.runDetails)), "missing signed evidence for " + image);
  }
}

// A local build uses an unqualified Docker name. Never accept a registry
// fallback or a different server image for workers and admin.
export function checkCompose({ services }, env, run) {
  const images = new Map();
  for (const [service, config] of Object.entries(services)) {
    if (service === "database") continue;
    const role = ["studio", "script-runner"].includes(service) ? service : "server";
    if (images.has(role)) assert.equal(config.image, images.get(role), "mixed role images");
    images.set(role, config.image);
  }
  assert.ok(images.has("server"));
  for (const [name, image] of images) {
    if (/^arcavin-[a-z0-9._-]+:[a-zA-Z0-9._-]+$/.test(image) && !env.ARCAVIN_REVISION) {
      // Require a locally built image to exist before Compose can pull a name.
      (run ?? execFileSync)("docker", ["image", "inspect", "--format", "{{.Id}}", image]);
      continue;
    }
    verify(name, image, env.ARCAVIN_REVISION, env.ARCAVIN_SOURCE_REF, run);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--compose") {
    checkCompose(JSON.parse(readFileSync(0, "utf8")), process.env);
  } else {
    const { ARCAVIN_REVISION, ARCAVIN_SOURCE_REF } = process.env;
    for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(variables)) {
      const image = process.env[variables[name]];
      verify(name, image, ARCAVIN_REVISION, ARCAVIN_SOURCE_REF);
      console.log("Verified", image);
    }
  }
}
