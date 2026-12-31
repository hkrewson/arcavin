# ADR 0002 — Initial identity and metadata boundary

Status: accepted implementation default for P1-02, 2026-12-16.

Use opaque bearer credentials for the initial human and service identity flows. Store only digests of random 256-bit secrets, expire every credential, support immediate server revocation and keep browser credentials in memory. This gives the initial UI/API/MCP foundation one authorization path without prematurely building password or SSO infrastructure. Production identity UX and owner recovery remain later work.

Keep stable UUIDs and policy decisions in separate Rust crates. Authorization is the intersection of workspace membership role, token scopes, optional token table restrictions and table grants. Owners may administer their workspace, editors may read/write granted tables, and viewers may only read granted tables. Unknown or absent permissions deny access.

Run embedded SQLx migrations through a separate administrative executable/role. The application role has only supported metadata DML grants, with no schema creation. Managed metadata and the eventual managed records share PostgreSQL transaction boundaries so that data changes, audit and outbox can commit together.

Use a real version-checked workspace rename as the first mutation. Recheck authentication within each mutation transaction and hold authorization row locks through commit. Table/record command services must extend this convention in P1-03; HTTP, future MCP and automation adapters must not duplicate or weaken it.

Consequences: token-only sign-in is intentionally basic, reload requires reconnecting, roles are fixed, and database administrators remain trusted. JavaScript execution, external connectors, row/field policies and outbox processing are not part of this milestone.
