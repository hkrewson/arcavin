# Arcavin

Arcavin connects tables, records and their relationships in a shared workspace.

## Language

**Table occurrence**:
A named appearance of a table in a relationship context. Multiple occurrences share the same records.
_Avoid_: table copy, duplicate table

**Relationship**:
A named association between two table occurrences, with explicit parent and child roles and an enforcement policy.
_Avoid_: graph line

**Native relationship**:
A relationship whose parent references are enforced by the database that contains both tables.

**Platform link**:
A relationship association owned by Arcavin, connecting stable record identities without changing the source's data model.
_Avoid_: cross-host foreign key

**Mirror**:
A managed copy of source-owned records, with local enrichment and provenance from the last complete published snapshot.

**Absent record**:
A retained mirrored record that was not present in the latest complete source snapshot. Its identity and local enrichment remain intact.
