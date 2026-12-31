# Visual relationship graph

Required feature added 2026-12-16. Companion: Relationships tab in the [mockup](../mockup/index.html).

## Purpose

The graph is both a model explorer and a relationship authoring surface. It feeds linked-record fields, lookup/rollup paths and interface contexts. It is not merely a diagram exported from SQL foreign keys.

Three distinct objects:

1. Physical/logical table: stable identity, source, mode, columns and ownership.
2. Table occurrence: a named appearance of that table in a relationship context, with its own position and optional context filters; no duplicate records.
3. Relationship entity: stable identity, endpoints, ordered key pairs, cardinality, conditions, storage/enforcement policy, permissions, revision and write behavior.

Example: Services may appear as both “Services” and “Parent service.” A self-reference joins `Parent service.id` to `Services.parent_service_id` without copying a table. Another example is Contacts appearing as “Requester” and “Approver” for the same task. Named table occurrences make each relationship role explicit, including self-references, while sharing the underlying records.

## Relationship categories

| Category | Storage/enforcement | Editing |
|---|---|---|
| Native constraint | Real foreign key/junction table within a compatible database | Schema permission and checked migration needed |
| Platform link | Platform-owned link records between stable identities, potentially across hosts | Authorize both endpoints; reconcile missing source records |
| Query relationship | Predicate-based association, e.g. date range or matching attributes | Read-only traversal by default; cannot infer an unambiguous write |

One-to-one, one-to-many, many-to-many, self-reference and composite-key joins belong in the model. Begin authoring with equality relationships and explicit keys. Many-to-many creation can create a first-class junction entity with its own fields, such as quantity, role or effective dates. Its creation is a separate schema operation, not an invisible side effect of drawing a line.

Graph cycles in the schema are legitimate. Formula dependency cycles are rejected. Relationship traversal chooses an explicit path and bounded depth; multiple paths are not resolved by guessing. Occurrences help make paths legible but do not grant new permissions or guarantee an acyclic data model.

## Explore mode

Nodes display occurrence name, base table, source/host, table mode and key fields. Edges show cardinality, enforcement and health. Use text/line style in addition to color. Selecting an edge shows fields, conditions, ownership, missing-record counts, freshness and dependent formulas/interfaces. Users can move nodes, pan/zoom, search, collapse fields and focus on immediate neighbors in the eventual implementation.

Filters should allow physical constraints, logical links and calculation dependencies to be inspected separately. Calculation edges are a distinct optional overlay, not relationship definitions. A second list/tree representation supports keyboard and screen-reader navigation.

## Build mode

Select a source field and destination field via ports or accessible selectors. Review inferred types and cardinality, name the relationship, choose enforcement, and inspect existing-data validation. Composite keys have ordered matching pairs. UI must not infer uniqueness from a tiny sample.

Review before apply:

- Existing duplicates, nulls and orphan records.
- Proposed physical changes versus platform-only metadata.
- Constraint creation/validation costs and source capabilities.
- Delete behavior; restrict by default, no automatic cascading across hosts.
- Whether relationship-context record creation is allowed and which keys are filled.
- Formula and interface dependencies affected by changing an existing relation.

Apply uses version checks, an audit entry and the schema migration workflow. Backend validation is authoritative. External source discovery imports observed foreign keys as versioned definitions, detecting drift without overwriting curated graph context. The HTTP API handles graph authoring. MCP supports graph inspection and one-hop traversal with the same read checks.

## Relationship context and auto-entry

Creating a child from a project panel can set its project key through the selected relationship. One-to-many links with an explicit unique parent are suitable for this. A query relation such as `invoice.date BETWEEN project.start AND project.end` does not determine a unique date and cannot silently populate one. Many-to-many “Add related” creates a link/junction row, optionally creating a record only through an explicit action. Permissions and target validations apply independently of what is visible in the graph.

## Mockup scope

Implemented: graph nodes/fields, a native relationship example, selectable relationship details, field-port and dropdown authoring, basic type/identity checks, a logical external link, a second Services occurrence for self-reference, and many-to-many metadata with an explicit junction requirement. Created definitions exist only in browser memory. The list below the canvas is keyboard-accessible; scrolling exposes the graph on smaller displays.

Not implemented: real FK discovery, data validation, physical junction tables, drag layout, zoom, persistence, arbitrary predicates, composite keys, actual schema mutations or backend permission checks. The related-record screen demonstrates Projects → Services; it does not dynamically execute newly drawn relationships. These limits are visible in the UI.

## P1-08 implementation update

Occurrences/layout, immutable one-to-many definitions, checked native UUID constraints, platform associations, scoped traversal and atomic contextual record creation are now persistent API/CLI features. P1-09 now exposes live Studio graph authoring and related-record panels; see [Studio workflows](studio-workflows.md). The original mockup remains a separate browser-only concept. See [implemented relationships](relationships.md) for precise limits and verification.
