# P5-11 · Phase 5 deployment acceptance

## Scope

The candidate includes personal grid layouts and migration 39. The preceding release uses migration 38. The agent protocol is unchanged. Only disposable projects receive test writes, permission changes and simulated outages.

## Acceptance results

| Exercise | Observed result |
| --- | --- |
| Search | A generated table held 10,001 records. The API returned one distinct boundary match on each of 101 pages. Following the last cursor opened the intended record. Compiled Studio also crossed all 101 pages and focused that record. |
| Concurrent edits | Two principals submitted different edits to the same 100 rows with matching initial revisions. One request succeeded and the other returned 409. Every row contained the winning value with one revision increment. Only one history entry appeared. |
| Retry and undo | After restarting the API, replay returned the original receipt. Grouped undo restored all 100 values. Retrying undo left their revisions unchanged. |
| Personal layouts | Two simultaneous saves against version zero produced one winner. Preferences survived the API restart and remained private. Hidden and revoked fields could not be saved or retrieved. |
| Browser interaction | Keyboard range selection, a two-row paste preview, commit, grouped undo and touch selection worked against the isolated API. Revoking table access cleared the open editor and grid. Touch used browser emulation. |
| Recovery | A database interruption returned unavailable and the API reconnected. The restore rejected corruption, a wrong key and an initialized target. A fresh restore preserved the personal layout, links and edit history. A formula returned 24 before undo and 15 after undo. Replaying the undo preserved that result. |
| External actions | Restored automation and publishing remained paused. A separate script and fresh test agent operated without restarting prior deliveries. |

The targeted browser run passed 69 checks across Chromium, Firefox and WebKit. The complete Chromium run passed 84 checks. These runs overlap and use simulated API responses. The compiled Studio exercise above uses the real Rust server and PostgreSQL. The formula, relationship, access and migration integration suites also passed. The synthetic restore reached verified HTTPS reads and writes in 13 seconds on the test machine. This excludes off-host transfer, review and reopening external connections.

## Homelab release record

Alpha 56 passed deployment acceptance on the server with migration 39. The previous API on schema 38 and the candidate API on schema 39 returned matching mirror quality reports on separate restores. Workspace row and history fingerprints matched. The isolated candidate saved and retrieved a private layout. The rollback exercise ran only in disposable projects.

The live upgrade preserved the data fingerprint. All three mirrors reported no errors, with 92 present records and zero retained absences. The remote agent resumed polling. Studio assets matched the packaged build and readiness returned success. Unauthenticated GET and PUT requests to the layout endpoint returned 401. The encrypted off-host sets `20261230T050816Z` and `20261230T051433Z` were each downloaded, verified and restored in isolation before and after deployment respectively.

## Repeat the checks

Use a disposable development environment with the repository browser dependencies installed. Build the current API and the matching Studio and script runner images for the homelab rehearsal. Set the three image variables to those builds.

```sh
docker compose up -d --wait database source
docker compose build api
npm run check
npm run test:phase-five:browser
npm run test:acl
npm run test:formula
npm run test:relationships
npm run test:migrations
npm run test:responsive -- --grep 'personal grid layout|formula troubleshooting|linked record picker|contextual defaults|field validation|grid history|grid range|grid find|grid stays navigable|live permission revocation'
npm run test:browser
ARCAVIN_IMAGE="$CANDIDATE_IMAGE" STUDIO_IMAGE="$CANDIDATE_STUDIO" SCRIPT_IMAGE="$RUNNER_IMAGE" npm run test:homelab
```

Use `npm run test:phase-five` for the API-only large table, concurrency and restart checks. The harness generates its own credentials, creates the fixture in a fresh database and removes it when the run ends.

## Rollback rehearsal

Use an encrypted schema 38 archive and set `ARCAVIN_BACKUP_KEY` to the external key file. Run from the deployment root with both server images already available.

```sh
bash ops/homelab/rehearse-rollback.sh "$ARCHIVE" "$CANDIDATE_IMAGE" "$PREVIOUS_IMAGE" phase-five
```

The rehearsal uses two fresh projects. One restores and migrates the archive to 39. The other restores the same archive at 38 using the previous release. It verifies image identities, authenticated API access, quarantine, matching workspace rows, record history and mirror quality. Only the candidate receives a test preference. The isolated projects are removed on exit.

For a live rollback, stop new writes and external work, preserve the latest archive and assess any changes since the pre-upgrade backup. Restore the previous release and its matching database into a separate site. Verify access, records, history and mirror quality before switching traffic. Newer edits and personal layouts would be lost if the old archive replaced the current site without reconciliation. Keep external work paused until credentials, enrollment and outstanding deliveries have been reviewed.
