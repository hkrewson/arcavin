# SEC-03B · Arcavin container hardening

## Release contract

The [release workflow](../.github/workflows/ci.yml) saves the three images once. It checks the default user, matches each CycloneDX image ID to the vulnerability report, and includes the three inventories in the checksum manifest alongside the three tested archives. Integration uses the same bundle by artifact ID.

Only the publication job receives package, OIDC and attestation write permissions. It stages each tested Linux amd64 image under a run-specific registry tag, takes the manifest digest from the push and checks its configuration digest against the scanned inventory. It uses [GitHub artifact attestations](https://github.com/actions/attest) to sign two statements about that exact image name and digest.

- SLSA build provenance identifies the workflow and source revision.
- CycloneDX identifies the detected components. A scanner cannot guarantee complete coverage of code statically linked into executables. Retain the lockfile checks and review Node and Rust runtime updates separately.

The job verifies both signatures before assigning the version tag to that manifest. Never deploy a staging tag. A failed job can leave partial packages. Require successful publication for all three roles and the same source commit before deployment.

## Verify a release

Use a reviewed checkout and a recent authenticated GitHub CLI with [attestation verification](https://cli.github.com/manual/gh_attestation_verify) and registry read access. Match the expected full commit to the approved revision independently. Scheduled and manually dispatched alphas use the main branch ref. A tag-triggered release uses its full tag ref. Use the workflow summary's three manifest digests.

```sh
export ARCAVIN_REVISION="$(git rev-parse HEAD)"
export ARCAVIN_SOURCE_REF=refs/heads/main
export ARCAVIN_IMAGE="ghcr.io/hkrewson/arcavin-server@sha256:${SERVER_SHA256:?}"
export STUDIO_IMAGE="ghcr.io/hkrewson/arcavin-studio@sha256:${STUDIO_SHA256:?}"
export SCRIPT_IMAGE="ghcr.io/hkrewson/arcavin-script-runner@sha256:${RUNNER_SHA256:?}"
node ops/homelab/verify-image.mjs
```

Keep these variables exported when using the deployment scripts. The [verifier](../ops/homelab/verify-image.mjs) requires the repository, workflow, hosted runner, ref, commit, role and subject digest to match. The lab launcher checks resolved images before initialization, restoration and startup. The Agent launcher checks the server image. Missing evidence or unavailable verification blocks these operations. Raw Docker commands and direct Compose access remain privileged operator capabilities outside this check.

For local source rehearsals leave the release variables unset and use locally built, unqualified Arcavin image names. Deploy the Compose and runtime changes together. Existing unsigned releases require their original scripts and recovery material. Never mix an older shell launcher with a new shell-free image. The isolated rollback rehearsal has a compatibility override for older fixtures.

## Runtime controls and residual risk

The server and runner use a pinned Debian 13 distroless runtime. A compiled launcher reads the mounted credential and executes a fixed set of application commands. Readiness and resource probes, recovery tests and socket checks no longer require a shell in the server or runner. The runner retains Node, libatomic with package metadata, and locked production modules. Studio removes unused nginx modules and tools. Its HTTPS readiness check runs via BusyBox.

Trivy checks all three Dockerfiles. The [deployment policy](../scripts/ci/deployment-policy.mjs) evaluates the rendered primary and Agent templates including optional profiles. It checks non-root users, read-only filesystems, dropped capabilities, privilege escalation restrictions, network isolation and writable mounts. PostgreSQL retains a separate bootstrap process on the internal network. Recheck operator overrides and third-party images separately.

The January 2 local ARM64 comparison used the December 31 07:08 UTC database, beyond the 48-hour monitoring limit. No critical or fixable high matches appeared. Studio had no high findings. Server and runner each retained one unfixed high package match for [CVE-2026-146838](https://security-tracker.debian.org/tracker/CVE-2026-146838). Both contain the glibc conversion modules. Neither image contained the affected yi_US locale or a locale archive. No application request for the affected encodings or conversion functions was found. Exposure appears limited in the default configuration. This is not a suppression. The release maintainer should review a fresh scan and patched base availability by January 3, 2027 and again on changes to locale or native dependencies.

## Evidence to retain

Run the policy tests, scan the built archives and run the disposable recovery rehearsal. Retain the GitHub run, image digests, verified statements and deployment checks. A test branch cannot prove hosted signing. Before closing this item, verify all three published digests and confirm a rejected unsigned or substituted digest. The previous alpha.89 server digest failed verification when GitHub returned no matching provenance.
