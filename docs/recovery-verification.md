# Local recovery verification before P1-10

The homelab build and recovery rehearsal passed on a single Docker host using PostgreSQL 17.12 and nginx 1.30.9. The [runbook](homelab.md) describes installation, upgrade and recovery. Reproduce with `npm run build:homelab` followed by `npm run test:homelab`.

The rehearsal creates two disposable Compose projects with separate volumes, passwords and TLS certificates. It backs up the first project, stops it, restores into a new database in the second, and exercises the restored HTTPS API. Cleanup removes both test projects and their private files.

| Check | Observed result |
|---|---|
| Release build | API contract check, TypeScript checks, static Studio build and container builds passed. |
| Network | Only the configured loopback HTTPS port was published. Studio assets and API were reachable with certificate verification. Unauthenticated identity requests returned 401. |
| Archive | A modified archive and a wrong key were rejected. Restore to an initialized site was refused. A fresh target accepted the original encrypted archive. |
| Identity | The prior token returned 401. The new owner could read and create records. |
| Managed data | A decimal input and table variable produced the same formula value of 15 after recovery. The graph matched, both relationship paths returned the same child and an orphan insert returned 409. |
| Warehouse | A synthetic prior publication and an absent source row remained accessible. The staged run and active agent job were cancelled. Staging was empty, agent enrollment cleared and scheduling disabled. |
| Worker | Pending calculation leases were released. The restarted worker completed the outstanding generations and the number of sync runs stayed unchanged during the check. |

The records, formula and relationships were created through the HTTPS API. The interrupted import and leased work were constructed in SQL for repeatability. The remote Compose definition passed configuration validation. This rehearsal did not exercise a physical second host, perform an off-host transfer, establish recovery time or data loss targets, or test a future migration. Perform those checks against the intended deployment before relying on it for valuable data.
