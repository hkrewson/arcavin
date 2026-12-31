# P6-11 · Phase 6 deployment acceptance

## Release boundary

P6-10 adds board, calendar, timeline and gallery configurations to saved interfaces. The candidate and preceding release both use migration 40. Existing agents can reconnect without reenrollment. The separate SQLite reader correction requires replacing the agent image on hosts that read SQLite.

## Evidence

| Exercise | Observed result |
| --- | --- |
| Filtered data | An isolated workspace held 10,002 rows. The saved filter excluded one. The board returned 5,001 and 5,000 records across two lanes, with zero blanks. The last independently requested lane pages held 21 cards. Calendar agenda page 401 and timeline page 201 included the same final record. The summary totaled 50,015,001. |
| Concurrent scheduling | Two requests tried different dates at one revision. One succeeded and one returned 409. After API restart the row held the winning date with one revision increment. |
| Publication | The board survived restart for an authorized viewer. Withdrawing the lane field removed the published interface for that viewer and the API rejected direct board access. Separate checks covered all four displays and publication rollback. |
| Browser coverage | All 94 Chromium tests passed. All 51 selected responsive checks passed across Chromium, Firefox and WebKit. The WebKit case with two full accessibility scans needed a longer test budget. No assertions were removed. |
| Interaction | Compiled Studio opened a card by emulated touch and closed the editor with Escape. Automated accessibility checks on the 390 × 844 board reported no violations under the selected rules. These checks do not cover physical devices or screen reader usability. |
| Recovery | Isolated recovery checked external work quarantine, script execution, links and new writes. An encrypted pre-upgrade copy started with the candidate API, then the previous API on the same isolated database. Both reported ready. All three mirrors passed the candidate quality checks. |
| Cutover | A second encrypted archive captured the stopped writers. Data fingerprints matched across restart. The HTTPS entry point and interface, gallery and view assets matched the staged build. The remote agent resumed polling. |

## Repeat the checks

Use disposable databases and the candidate binaries. Run the [visual workflow checks](phase-6.md) and the following commands from the project root.

```sh
npm run check
npm run test:phase-six
npm run test:phase-six:browser
npm run test:acl
npm run test:browser
npm run test:responsive -- --grep 'interface builder|saved view (summaries|board|timeline|calendar|gallery)'
python3 -B ops/homelab/test_catalog_snapshot.py
docker compose run --rm --no-deps rust cargo test --locked -p arcavin-connectors
```

Build or explicitly pin the candidate API, Studio and script images before running `npm run test:homelab`. Check the image tags before accepting a rehearsal. The browser matrix uses fixtures. The compiled browser and restart checks use real isolated databases.

## Operational checks

1. Restore the encrypted database to a separate, quarantined site. Check migration 40, mirror quality and agent isolation. Exercise the prior API there before switching production. Keep the prior images and the backup.
2. Wait for idle synchronization, stop writers, capture a final backup and compare data before reopening writes. Verify HTTPS, asset hashes, service health, agent contact and scheduled publications.
3. If startup fails before new writes, return to the previous images after verifying schema compatibility. Earlier Studio versions may not display newly published visual configurations. Use a separate restore and reconcile later writes if data recovery is necessary.
4. For [expanded catalog mirrors](source-acceptance.md), check the exporter and agent independently. Test empty text separately from null. After replacing an older reader, synchronize again and compare actual values by source ID. A successful transfer alone cannot establish fidelity.
