# P2.75-09 · Read-only catalog acceptance

Use a separate reporting database when the live SQLite application uses a write-ahead log. Only the host exporter reads the application database. The agent sees a limited projection. The warehouse retains imported records in normal backups.

## Prepare the host

1. Confirm permission to mirror the selected columns and review who can access the destination dataset. Run `python3 -B ops/homelab/test_catalog_snapshot.py` with disposable data first.
2. Create a dedicated reporting directory (0700) readable by the agent UID. Run the [exporter](../ops/homelab/catalog_snapshot.py) on the source host with access to the live database and its WAL files.

   ```sh
   umask 077
   mkdir -p reporting
   python3 -I agent/catalog_snapshot.py "$SOURCE_DB" reporting
   ```

   Copy the exporter to the indicated agent directory before running it. Use a single writer with a nonblocking file lock. Schedule the same command every 15 minutes and log failures locally. One read transaction captures both tables. The exporter checks row counts, types, page counts and foreign keys before replacing the file. Empty tables and tables over 1,000 rows stop publication. The agent also enforces its transfer size limit.
3. Mount only `./reporting:/reports:ro` in the agent. Mount the directory so atomic replacements are visible. Add these entries to the private agent environment file and recreate the agent.

   ```dotenv
   ARCAVIN_AUTO_REGISTER_SOURCES=true
   ARCAVIN_SOURCE_BOOKS_TYPE=sqlite
   ARCAVIN_SOURCE_BOOKS_NAME="Book catalog"
   ARCAVIN_SOURCE_BOOKS_FILE=/reports/catalog.sqlite
   ARCAVIN_SOURCE_BOOKS_TABLES=main.Series,main.Volume
   # Requires migration 24 and a matching agent
   ARCAVIN_SOURCE_BOOKS_MAX_AGE_MINUTES=35
   ```

## Verify and operate

- In **Sources**, test the advertised connection. Expect exactly Series (Id, Name, Pages) and Volume (Id, Name, Pages, SeriesId). Import both together and confirm the read-only Volume.SeriesId → Series.Id relationship. Use incremental transfer.
- Compare ordered rows across the live source, reporting file and present mirror records. For each table, order by numeric Id, encode names as lowercase UTF-8 hex, join the listed values with pipes and rows with LF without a trailing newline. Compare SHA-256 digests privately. Check every volume joins exactly once. If the source changed during the check, repeat after the next refresh.
- Exercise a scheduled run with unchanged input. Check inserted, updated and absent counts are zero. Set both schedules to 15 minutes. Check file modification time independently of **Synchronization**. A successful sync can read a stale file after an exporter failure. Two independent intervals can add about 30 minutes of lag. The mirrors publish separately.
- After migration 24, confirm both schedules show **Owner grant** and the reporting file is fresh. If a session expired before migration, save the schedules again as an authorized owner. Verify the next runs. See [sync recovery](inward-sync.md).
- Back up the agent environment, exporter, launch script and Compose configuration with the encrypted agent archive. After recovery, verify the source path, regenerate the report, restore the host timer and check permissions before starting the agent. Rehearse database recovery in isolation. The original application needs its own backups.
- To suspend the feed, set both mirrors to manual and stop the host timer. Retain the mirrors and review data retention separately.

## First acceptance run

All selected values matched for 35 series and 55 volumes. All 55 references resolved. Each table totaled 48,143 pages. A scheduled refresh replaced the reporting file and the scheduled incremental run reported 90 unchanged records across the two mirrors. Live source records were left untouched. Invalid data and changed input were exercised only on fixtures.

## Expand existing catalog mirrors

The default exporter still projects three series fields and four volume fields. To include all current columns from those two tables, review the schema on the source host first. The expanded copy may include private folder paths and external identifiers. Check the warehouse audience and backup destination.

```sh
umask 077
mkdir -m 700 review
python3 -I agent/catalog_snapshot.py "$SOURCE_DB" review --describe >review/columns.json
```

Read the manifest before approving it. Retain a reviewed copy with the encrypted agent configuration. Never regenerate the approval in the timer. Test in the private review directory first.

```sh
python3 -I agent/catalog_snapshot.py "$SOURCE_DB" review --approved review/columns.json
```

Under the same writer lock, update the scheduled command to use the reporting directory and the approved manifest. If the backup captures only the launcher, embed the reviewed JSON in a quoted here-document and pass `--approved /dev/stdin`. A change to the set of names or declared types stops publication and leaves the last report in place. Review future changes before updating the approval. Unsupported types, oversized text and invalid records also stop publication.

Open each existing mirror in **Tables → Sync settings and run history → Review source schema**. Choose **Select all** and verify the additions, existing names and relationships before **Apply mapping and sync**. Wait for both full publications. Compare all values by source ID, including nulls and empty strings. INTEGER fields map to decimal, TEXT stays text and REAL uses round-trip decimal text because the SQLite reader supports integer and text storage. Verify relationship coverage, schedule, freshness and the next incremental run. The live application database stays read-only to this workflow.

### Expanded projection acceptance

The two existing mirrors gained 41 and 24 fields respectively. A scheduled run with the corrected reader restored 68 empty strings across 34 series records. All 3,080 values matched across the source, reporting file and warehouse for 35 series with 44 columns and 55 volumes with 28 columns. All 55 references resolved. The 15-minute schedule and 35-minute freshness limit stayed in place.
