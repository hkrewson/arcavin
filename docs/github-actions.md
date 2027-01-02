# Arcavin CI and release images

The [workflow](../.github/workflows/ci.yml) runs on GitHub-hosted Linux x64 runners. It uses disposable services and has no homelab credentials or deployment step.

| Event | Checks | GHCR publication |
| --- | --- | --- |
| Branch push (except `dependabot/**`) or pull request | Code quality, browser tests and security | No |
| Monday at 07:17 UTC on the default branch | All checks plus production images, recovery rehearsal and integration suites | Next alpha if main has changed |
| Manual **Run workflow** | Same full run | Only with **Publish the next alpha** selected on main |
| Push a version tag such as `v0.1.0-alpha.89` or `v1.0.0` | Same full run with tag validation | Only after the required jobs pass |

## Weekly and on-demand alphas

The first automatic tag is `v0.1.0-alpha.89`. Each new main commit eligible at release time receives the next number above the largest existing alpha in this series. Weekly builds still validate unchanged code. The alpha job skips already tagged commits, checks for open code scanning alerts when CodeQL runs, and refuses to tag a stale main commit. Only this job requests contents write permission. Allow the workflow to create alpha tags under any tag rules.

The same workflow publishes the tested archives using the new tag. If publication fails after tagging, rerun the failed publication job while its artifact is available. Check all three package digests before deployment. Stable tags remain manual. The weekly workflow never deploys to a host.

## Repository setup

1. Enable Actions for the repository and allow the pinned GitHub actions. Keep normal workflow permissions read-only. Only the publication job requests package write access. The repository's GitHub token handles GHCR login. If the package names already exist, verify that the repository has write access to them.
2. Protect the default branch and restrict creation, updates and deletion of `v*` tags to release maintainers. Tag reviewed commits from the protected branch. The workflow runs from the tagged commit.
3. CodeQL runs on public repositories. For a private repository with code scanning available, enable advanced setup and set the Actions variable `CODEQL_ENABLED` to `true`. Avoid running a duplicate default setup. The job analyzes Rust, JavaScript and TypeScript, Python and workflow files. Review alerts in GitHub Security. A successful analysis means the scanner ran, and repository rules determine whether alerts block merges.
4. Select **Actions → Arcavin CI → Run workflow** to validate a full build without publishing. Review the scan summary and image reports. For branch protection, require the ordinary `quality` and `security` checks. The container and integration jobs only run on the full schedule described above.

## Checks and evidence

The workspace integration job runs [SEC-07](application-validation.md) against the packaged images. Review the image IDs and browser result in the integration log. The same job runs [SEC-08](incident-response.md) owner and agent drills and checks the offline operator commands using a local logger fixture.

- Rust formatting, Clippy with warnings denied, workspace tests, API contract drift, TypeScript, Studio production build, browser tests, CSV, themes, accessibility, performance and Python operator tests run on ordinary changes.
- Actionlint and ShellCheck check the workflow and CI scripts. Gitleaks scans the checked-out history with redaction. Trivy checks locked Cargo and npm dependencies including development dependencies. Both npm lockfiles also receive an npm audit. High or critical dependency findings fail the check.
- The image job builds the server, Studio and isolated script runner. It saves each image once, scans the saved archive and generates a CycloneDX software bill of materials. The [image policy](../scripts/ci/image-policy.mjs) blocks every critical finding and every high finding with a published fix. Unfixed highs remain visible in the job summary and JSON reports. Counts are per affected package and can include the same advisory in multiple packages. Scanner failures or missing operating system inventories also block publication.
- Image reports and inventories are kept for 14 days. The tested archives are kept for two days. Integration and publication download the same artifact by ID and verify SHA-256 checksums before loading. Rerun the full workflow if the archives have expired.
- The recovery exercise covers crash recovery, encrypted restore, isolated scripts and remote import. Three [integration suites](../scripts/ci/integration.sh) cover workspace behavior, scheduled synchronization and paired refreshes. Run this script only on a disposable runner because it assigns development image tags and exercises a database outage.
- [Dependabot](../.github/dependabot.yml) checks for updates weekly. Review changes to the pinned tool URLs and archive checksums in [tool.sh](../scripts/ci/tool.sh) together.

## SEC-01 repository review

On 2027-01-01, the maintainer account enabled Dependabot alerts, automatic security updates, secret scanning and push protection for `hkrewson/arcavin`. Read-back confirmed all four settings and security updates were unpaused. Weekly version updates remain separate. Automatic security updates create proposals for review. No automatic merging was enabled.

At `9688163`, the open alert lists for Dependabot, secret scanning and CodeQL were empty. GitHub did not provide historical secret scan completion status. Gitleaks 8.30.1 found no leaks across all 17 commits in the local refs. This is a point-in-time check. Image findings remain tracked separately under SEC-02 and SEC-03B.

## Image names

For a repository named `OWNER/arcavin`, the workflow lowercases the owner and publishes the following names, preserving the leading `v` in each version.

| Image | Deployment variable |
| --- | --- |
| `ghcr.io/owner/arcavin-server:v1.0.0` | `ARCAVIN_IMAGE` |
| `ghcr.io/owner/arcavin-studio:v1.0.0` | `STUDIO_IMAGE` |
| `ghcr.io/owner/arcavin-script-runner:v1.0.0` | `SCRIPT_IMAGE` |

The server image includes the API, worker, admin, agent, gateway and MCP binaries. No floating tags are updated. Registry pushes are separate operations. Confirm all three in the release summary before deploying a version.
