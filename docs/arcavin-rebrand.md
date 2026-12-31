# Arcavin local cutover and release checklist

**Decision** — Arcavin, Inward mark with the smaller arrow, electric blue. The local workspace now runs Arcavin. The checklist below remains a runbook for future deployments.

## Local cutover record

- Before editing, a private worktree snapshot, local state, database volumes and image archives were saved outside the checkout. The previous release upgraded a copy of the development database from migration 8 through 58. The import retained the clean Arcavin migration ledger. A separate encrypted restore matched all 64 checked tables with the agent paused.
- The local agent received a new certificate. One synthetic demo label and its derived copies were updated. The local Studio origin remains unchanged. On startup Studio carries forward scoped pins and interface layouts, preserving conflicting local values. Sign in again to establish a new session.
- Eight prior containers, 14 volumes, one network and 23 image tags and 91 untagged builds were retired with approval after recovery checks. Recovery archives contain private data and keys. Keep them separate from the checkout and release artifacts.
- Updated captures replace affected examples. OCR checked all 180 evidence images. Run `npm run test:brand -- --docker` after building to check files, distribution output, Compose and local Docker metadata. The scanner has a built-in positive control so it can run without a CI secret.
- No public host, Git remote or hosted edition was configured for this cutover. External routing, certificates, clients, publication and bookmarks require independent checks for each deployment. Browser preferences cannot cross origins automatically.

### Development owner access

Choose **Set up or recover** in Studio and use the single-use code in `.local/owner.code` within 30 minutes. To issue a replacement in the running development stack, run the following in the checkout.

```sh
docker compose run --rm -T --no-deps --user "$(id -u):$(id -g)" bootstrap owner-code /bootstrap/owner.code
```

See [Studio accounts](studio-accounts.md) for credential revocation and homelab recovery.


**Release condition** — Zero former product names in any case in first-party source, filenames, shipped assets, deployed resources or product-generated output. Test both a clean installation and a restored installation. Preserve user content, historical records, private recovery copies and required third-party notices intact. Keep recovery material outside the new checkout, build contexts and public downloads. Do not ship a compatibility alias or a migration guide containing the retired name.

## Baseline and naming contract

At planning time 981 non-ignored files included 446 text files with 1,789 matches (121 product case, 1,258 lowercase, 410 uppercase), 180 PNGs requiring inspection and three branded PNG filenames. The local Git checkout has no HEAD commit or configured remote. A tracked-only search would miss everything. Recount immediately before implementation.

| Use | Target |
| --- | --- |
| Product, UI, titles, docs | Arcavin, Arcavin Studio, Arcavin API, Arcavin Agent |
| Identifier, host label, checkout and repository slug | arcavin |
| Frontend packages and theme IDs | @arcavin/web, @arcavin/themes, arcavin-classic, arcavin-indigo |
| Rust crates, binaries and imports | arcavin-server, arcavin-agent-gateway, arcavin_domain |
| Environment, SQL, archive | ARCAVIN_*, arcavin_app, arcavin_migrator, arcavin_bootstrap, arcavin_source_reader, .arcavin |
| Compose projects and images | arcavin-dev, arcavin-lab-<site>, arcavin-dev-api, arcavin-homelab, arcavin-studio, arcavin-script-runner, arcavin-mcp |
| HTTP, browser and transfer | X-Arcavin-Studio, X-Arcavin-Signature, X-Arcavin-Timestamp, __Host-arcavin, application/x-arcavin-table, arcavin-snapshot-transfer |
| Optional edition labels | Arcavin Home and Arcavin Cloud only where the deployment explicitly selects an edition |

Use the casing convention of each language, including PascalCase, camelCase, snake_case and kebab-case. Preserve neutral service names, numeric UIDs, ports, API versions, third-party identifiers and route segments. Keep the neutral Arcavin name as the default. Do not assume ownership of a domain or advertise a hosted offering.

## 1. Establish a recovery point and a measurable baseline

- [ ] Snapshot the uncommitted worktree privately, including hidden project files. Verify recovery before editing. Record the current release inputs, image digests, database migration versions and checksums, feature flags and test results. Keep secrets out of reports.
- [ ] Use the pre-change API product field to capture the exact retired spelling in an external audit input. Run the built-in positive control and optionally supply the external audit input through RETIRED_PRODUCT. Keep the old literal out of the scanner and its fixtures. Prove that upper, lower, title, mixed-case, filename and encoded URL samples fail.
- [ ] Enumerate tracked and untracked files with git ls-files -co --exclude-standard -z. Separately inventory hidden and ignored deployment files, .local, environment files, caches, installed packages, generated outputs, symlinks, filesystem paths and external service settings. Record paths and counts without credential values.
- [ ] Inventory every Docker context in scope. The current local baseline includes eight named containers (one running worker and seven exited), 14 volumes, one network and eight matching image repositories. Include review/test projects, custom project overrides and all profiles. Map ownership by Compose labels, mounts and image IDs before retiring anything.

## 2. Rehearse data conversion before changing production

- [ ] Quiesce workers, agents, scheduled jobs, incoming writes and outbound deliveries on a rehearsal copy. Take encrypted backups of managed and fixture databases, server and agent state, configuration and keys. Verify checksums and restore into an isolated environment. Record row counts, IDs, permissions, queue state, schedules and sync cursors.
- [ ] Resolve the SQLx migration boundary first. 39 migration files reference the old identity. crates/metadata/src/lib.rs embeds migrations and checks versions, success flags and checksums. Editing deployed SQL in place will break readiness.
- [ ] Build a clean Arcavin database from the renamed migration chain and ops/postgres/managed.sql. Use an offline, version-checked importer for existing installations. Verify the source migration manifest against the frozen baseline. Upgrade older supported copies with the matching previous release first. Transfer data, sequences, managed schemas, generated tables, indexes, grants and ownership into the new database. Keep the fresh migration ledger. Never replace checksums or copy the source ledger over it.
- [ ] Convert system-owned role references, saved theme IDs, custom theme parents, workspace defaults and persisted system identifiers through explicit mappings. Leave user-defined text, external databases and audit history untouched. Verify tenant isolation, permissions, object counts, sequences, formula results, graph links, jobs and schema readiness. Repeat the restore from scratch and prove rollback.

## 3. Rename the build and runtime together

- [ ] Rename the checkout to arcavin before producing final builds so bind mounts, Compose working-directory labels, debug paths and source maps use the new path. Update workspace tooling, shell scripts, CI paths, caches and documentation links. Verify the real remote, package scope, registry and deployment destinations before publishing anything.
- [ ] Update Cargo workspace members, crate imports, command help, logging targets and all six executables (server, admin, worker, agent, agent-gateway, mcp). Update npm workspaces, themes, API client, script SDK, isolated script runner, Vite and Playwright settings. Regenerate lockfiles and API contracts with the project toolchains. Review diffs for unrelated dependency changes.
- [ ] Change Compose project and image names, profiles, Dockerfiles, OS users, entrypoints, health checks, init SQL, grants, connection URLs and application names. Update root and ops/homelab deployment paths, agent and remote-test YAML, CLI wrappers, backup schedules, log tags, NAS replication, retention and restore scripts.
- [ ] Update all environment readers, examples, overrides, CI secrets by key, service definitions, config directories, certificate paths and archive suffixes. Protect private files in both Git and Docker ignore rules before moving them. Migrate archives on copies and regenerate manifests. Verify encrypted restore, replication and retention against disposable data.
- [ ] Build from a clean context. Recreate dependency and compiler caches. Render Compose with all profiles and inspect sanitized results for implicit names, env keys, mounts, labels, commands and URLs. Rebuild the API, Studio, agent, MCP and runner artifacts, including test images. Scan final image metadata, filesystem, packaged executables and build layers.

## 4. Coordinate clients, credentials and external addresses

- [ ] Update the system endpoint, OpenAPI metadata, SDKs, MCP identity, HTTP and webhook headers, session cookies, drag types, agent snapshot capabilities and incremental transfer headers on both sides. Coordinate agent, gateway, worker and receiver upgrades. Test signed deliveries, retries and mixed-version rejection without duplicate sends.
- [ ] Inventory shortened token families separately (avm_, avc_, avs_, ave_). Define distinct replacement prefixes and update issuance, parsing, validation, length checks, redaction and fixtures together. Prove owner recovery first. Issue replacement credentials through supported flows, revoke stale sessions and reauthenticate. Never edit stored token hashes or rename secret values as text.
- [ ] Inventory actual DNS, reverse proxy, TLS names, bookmarks in managed docs, repository and registry links, client base URLs, webhook destinations, callbacks and monitoring endpoints. Provision verified new names and certificates before switchover. Update all producers of absolute URLs. Test address bars, redirects, Location headers, fragments, encoded query values, downloads, copied links and deep links. No links back to the retired host. Retire old routes after verifying the new ones.
- [ ] Export client preferences before any origin change. Remap interface and pin keys per workspace and principal. Test restoration at the new origin, where prior browser storage is unavailable. Preserve user-selected themes. Clear obsolete app caches and cookies at the previous origin during transition. Document manual updates for unmanaged bookmarks and clients.

## 5. Apply the visual identity and regenerate evidence

- [ ] Use the approved round-four Inward-Electric-blue light and dark SVGs. Store source marks and wordmarks in a shared asset location. Preserve the smaller arrow. Produce favicon and touch icons, tab and pinned icons, and any manifest assets. Check 16, 24 and 32 px, high contrast, accessible names and dark mode. Keep edition suffixes optional.
- [ ] Replace the single-letter placeholder in Navigation.tsx, AccessPanel.tsx and the gallery. Update apps/web/index.html and gallery.html, App.tsx dynamic titles, startup and error states, sign-in, settings, tooltips, dialogs, exports, print views, mockups and standalone previews. Use a shared title helper with the Arcavin suffix.
- [ ] Update README, glossary, repository guidance, content guidelines, runbooks, examples, tests, reports, release templates and evidence generators. Review all 180 PNGs visually, use OCR as a secondary check, regenerate affected screenshots from synthetic fixtures, rename the three branded evidence paths and verify every reference. Preserve original historical evidence privately and label new captures accurately.

## 6. Release gates and cutover

| Gate | Required result |
| --- | --- |
| Source and distribution | Case-insensitive scan returns zero first-party matches in paths, text, generated HTML, JS, CSS, maps, SVG metadata, PDFs, binaries, archives and unpacked packages. Check encoded and decoded forms. Inspect visual evidence separately. |
| Browser | Playwright checks raw HTML titles before startup and watches title changes through loading, login, navigation, reload, back/forward, sign-out, failures, gallery and direct links. Assert correct title and favicon, visible and accessible copy, address, links, requests and redirects in fresh and returning profiles across supported engines. |
| Runtime | Run clean and restored stacks with tools and agents, homelab profiles and optional runners. Test bootstrap, auth, role boundaries, themes, imports, sync, reports, webhooks, MCP, backup and restore. Run the complete .github/workflows/ci.yml suite. Restart and repeat readiness and persistence checks. |
| Operations | Inspect running and stopped containers, image tags, networks, volumes, Compose labels, mounts, health checks, process names, new logs and generated URLs. Confirm only one active scheduler and worker set per intended deployment. No stale first-party resources after retirement. |

- [ ] Add the source, built-output, browser and Docker checks to CI. Run the baseline and final scans with identical scope. Record counts, test runs and visual sign-off without exposing secrets.
- [ ] Schedule a write freeze, stop the prior stack including the worker, take a final verified backup and repeat the rehearsed conversion. Bring up Arcavin with outbound jobs paused. Check access, data parity, TLS, URLs and titles before switching traffic. Resume jobs once, then verify a new backup and restore.
- [ ] If a check fails before writes resume, isolate Arcavin and restore the previous deployment and routing from the verified recovery point. After new writes, freeze again and reconcile changes before rollback. Never point an older binary at the new schema.
- [ ] After sign-off and verified recovery, retire only inventoried prior containers, images, volumes, networks, caches, host paths and external endpoints. Obtain explicit approval for irreversible data removal. Avoid global pruning. Repeat the runtime and public URL scans after a full restart. Keep unresolved external items open until independently verified.
