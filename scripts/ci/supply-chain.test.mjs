import test from "node:test";
import assert from "node:assert/strict";
import { verify, checkCompose } from "../../ops/homelab/verify-image.mjs";
import { check } from "./deployment-policy.mjs";

const subject = "ghcr.io/hkrewson/arcavin-server";
const sha256 = "a".repeat(64);
const image = subject + "@sha256:" + sha256;
const commit = "b".repeat(40);
const ref = "refs/heads/main";

function fixture(edit = () => {}) {
  return (command, args) => {
    assert.equal(command, "gh");
    assert.equal(args[2], "oci://" + image);
    assert.ok(args.includes("--deny-self-hosted-runners"));
    for (const [option, value] of Object.entries({
      "--repo": "hkrewson/arcavin",
      "--signer-workflow": "hkrewson/arcavin/.github/workflows/ci.yml",
      "--source-digest": commit, "--source-ref": ref,
    })) assert.equal(args[args.indexOf(option) + 1], value);
    const predicateType = args[args.indexOf("--predicate-type") + 1];
    const statement = {
      predicateType, subject: [{ name: subject, digest: { sha256 } }],
      predicate: predicateType === "https://cyclonedx.org/bom" ?
        { bomFormat: "CycloneDX", components: [{}] } : { buildDefinition: {}, runDetails: {} },
    };
    edit(statement);
    return JSON.stringify([{ verificationResult: { statement } }]);
  };
}

test("requires signed provenance and inventory for the same workflow, revision and image", () => {
  const seen = [];
  verify("server", image, commit, ref, fixture(s => seen.push(s.predicateType)));
  assert.deepEqual(seen, ["https://slsa.dev/provenance/v1", "https://cyclonedx.org/bom"]);
  for (const edit of [
    s => { s.subject[0].digest.sha256 = "0".repeat(64); },
    s => { s.subject[0].name += "-other"; },
    s => { s.predicate.components = []; },
    s => { delete s.predicate.runDetails; },
  ]) assert.throws(() => verify("server", image, commit, ref, fixture(edit)), /missing signed/);
  assert.throws(() => verify("server", image, commit, ref, () => { throw Error("unsigned"); }), /unsigned/);
});

test("untrusted refs, mutable tags and substitutions fail before invoking gh", () => {
  let calls = 0;
  for (const [uri, branch] of [[subject + ":latest", ref], [image, "refs/heads/test"],
    [image.replace("hkrewson", "other"), ref], [image + "0", ref]]) {
    assert.throws(() => verify("server", uri, commit, branch, () => calls++));
  }
  assert.throws(() => checkCompose({ services: { api: { image }, worker: { image: "other:ci" } } }, {}));
  assert.equal(calls, 0);
});

test("reject privilege escalation, writable agent data and published agent ports", () => {
  const agent = { user: "10001:10001", read_only: true, cap_drop: ["ALL"],
    security_opt: ["no-new-privileges:true"], pids_limit: 128 };
  check({ services: { agent } }, true);
  for (const change of [{ user: "0" }, { cap_add: ["SYS_ADMIN"] }, { privileged: true },
    { ports: [{}] }, { volumes: [{ target: "/agent" }] }, { network_mode: "host" },
    { security_opt: [] }, { read_only: false }]) {
    assert.throws(() => check({ services: { agent: { ...agent, ...change } } }, true));
  }
});
