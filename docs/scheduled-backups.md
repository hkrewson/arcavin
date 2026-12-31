# Scheduled backups

Run `ops/homelab/scheduled-backup.sh backup` as the deployment user from a site with a `./lab` wrapper and an absolute `ARCAVIN_BACKUP_KEY` path. The wrapper must honor `ARCAVIN_SITE` for isolated restore checks. Schedule every six hours and run `ops/homelab/scheduled-backup.sh restore-check` weekly between backups. Check exit status and monitor `.local/scheduled/history.log`. Another active run holds an exclusive lock and returns 75 to a second invocation.

Each UTC directory contains a database archive, a server configuration archive and a checksum manifest. A private executable at `~/.config/arcavin/export-agent` can supply an additional compressed tar archive on standard output. Restrict any remote export command to the backup host and a fixed list of configuration files. If the agent export fails, the database and server backup continue and the job reports failure. The last three local sets are retained independently of upload status.

## Remote copies

Install `smbprotocol==1.17.0` into a private Python virtual environment at `~/.config/arcavin/smb-env`. Use a dedicated account with read and create access confined to an existing backup directory. Store the password without a trailing newline in a mode 0600 file named `nas.password` in the same configuration directory. Add `nas.json` to enable replication.

```json
{"host":"storage.lan","share":"Backup","folder":"arcavin","user":"arcavin-backup"}
```

The uploader requires encrypted SMB and requests signing. It creates a new directory for each set, writes the manifest last and reads back every file against the local manifest. The weekly check downloads the latest set and uses a fresh isolated database to test restoration and credential quarantine. If the latest set is missing remotely, the check fails. Inspect incomplete transfers before retrying with a new backup.

## Destination retention

Store [nas-retention.py](../ops/homelab/nas-retention.py) outside the writable share in a directory controlled by the storage administrator. Use a restricted scheduler account with permission to manage this backup folder. Preview the policy first.

```sh
python3 /protected/nas-retention.py /path/to/Backup/arcavin
```

Schedule the same command with `--apply` daily, between ten minutes and eight hours after an expected backup. Review nonzero exits in the scheduler logs. The task keeps all copies from the last 24 hours plus the newest set in each of 14 daily, 8 weekly and 12 monthly periods in UTC. It stops on unexpected contents within a timestamped folder, an incomplete set, a missing agent archive in the latest set, or a latest set older than eight hours. It checks the latest and expiring sets against their manifests. Keep independent protected snapshots where available. A writable share alone does not guarantee deletion protection.

## Recovery

Keep a protected recovery copy of the 32-byte archive key separate from both servers. The key, backup account password and export key are excluded from the scheduled archives. Download a complete timestamped directory to a private location, check `sha256sum -c SHA256SUMS`, and use the [site recovery procedure](homelab.md) with `database.arcavin`. To review a configuration archive, decrypt into a new private file and require success before opening it.

```sh
set -eu
umask 077
review=$(mktemp -d)
node ops/homelab/archive.mjs decrypt "$ARCAVIN_BACKUP_KEY" /path/to/server.arcavin > "$review/server.tar.gz"
tar -tzf "$review/server.tar.gz"
```

Repeat for `agent.arcavin`. Configuration archives contain credentials. Reconcile credentials with the recovered database, re-enroll agents and review paused mirrors before resuming service. The source database itself is outside the agent configuration backup.
