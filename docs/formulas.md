# Formulas, variables and dependency tracking — P1-04

Implemented locally on 2026-12-17. Open a table and choose **Table settings → Formulas & variables** in Studio. Create variables, name a formula, insert references, choose a record and preview before saving. Calculated fields appear in the grid and as read-only outputs in the record editor.

```text
ROUND({Monthly cost} * (1 + $table.{Reserve rate}), 2)
{Subtotal} * $dataset.{Exchange rate}
{Quantity} * $global.{Default rate}
```

## Editing and preview · P2.5-06

In **Table settings → Formulas & variables**, search references and narrow the list to fields, table variables, dataset variables or global variables. Choose a numeric reference to insert it at the cursor. The preview shows the sample result and locally loaded values for the referenced fields and variables.

Choose **Preview formula** or press Ctrl+Enter or ⌘+Enter in the expression editor. Turn on **Live preview** to request a server preview after half a second without typing. It starts off and never saves automatically. Changing the expression or sample invalidates the previous preview. Only a valid response for the current draft enables saving with schema permission.

[Formula editing and preview](evidence/p2.5-06/formula.png)

## Formula tools · P2-05

In **Table settings → Formulas & variables**, start typing a function name, `{` for fields or `$` for variables. Press Ctrl+Space to open suggestions, ↑ or ↓ to select, Enter or Tab to insert and Escape to dismiss. Function insertion places the caret between the parentheses. The picker lists argument signatures and descriptions. Preview the expression with a sample record before saving.

**Dependencies** explores saved definitions in the current table. Pick a field or variable to see its inputs and the formulas that use it. Click a result to follow that reference without changing the draft. Indirect results show a shortest path distance and one intermediate reference. Related fields show the relationship and source details available to the reader. The explorer stops at the relationship boundary. It uses the permission-filtered schema and visible variables, so it only describes the part of the graph available to you.

[Autocomplete](evidence/p2-05/autocomplete.png) · [Dependency explorer](evidence/p2-05/dependencies.png)

## Language version 2

Migration 15 allows versions 1 and 2 to coexist. The server assigns the lowest version required by each expression. No existing definitions are rewritten. Use matching API and worker builds. Restore a pre-upgrade backup with the matching older binaries if a rollback is required.

```text
IF({Quantity} > 0, ROUND({Total} / {Quantity}, 2), 0)
COALESCE({Rate}, $table.{Default rate}, $global.{Default rate})
MAX(0, {Budget} - SUM({Materials}, {Labor}))
```

The functions below use numeric inputs, including counts, rollups and numeric parent lookups. Comparisons `=`, `!=`, `<`, `<=`, `>` and `>=` run after arithmetic, return 1 or 0, and propagate blanks. Functions ignore letter case. Use parentheses to make nested comparisons explicit.

| Function | Behavior |
|---|---|
| `IF(condition, yes, no)` | Evaluate only the selected branch. Zero and blank select the last argument. |
| `COALESCE(value, …)` | Stop at the first nonblank value. Zero counts as a value. |
| `ISBLANK(value)` | Return 1 for blank and 0 otherwise. |
| `SUM`, `AVERAGE`, `MIN`, `MAX` | Combine nonblank arguments. All blank returns blank. |
| `COUNT(value, …)` | Count nonblank arguments, including zero. Use a related count field to count records. |
| `ABS(value)`, `FLOOR(value)`, `CEIL(value)` | Absolute value, round toward negative infinity or round toward positive infinity. |
| `MOD(value, divisor)` | Remainder with the sign of the first argument. A zero divisor produces a division error for a nonblank value. |

Variable-length calls take 1–64 arguments. Errors in evaluated arguments propagate. Every argument participates in reference binding, permissions and cycle checks, even in a skipped branch. For example, `IF(0, {Self}, 1)` cannot reference its own field.

## Language version 1

The authoritative parser and evaluator live in `crates/formula`, independently of PostgreSQL and the UI. Supported expressions are decimal literals, parentheses, unary minus/plus, arithmetic `+ - * /`, decimal field/formula references, decimal variable references and `ROUND(expression, places)`. ROUND places must be an integer constant from -18 through 18. References use exact names; the picker escapes braces and backslashes with a backslash. Explicit variable scopes avoid shadowing ambiguity.

Compilation binds names to stable UUIDs in a versioned AST. Rendering uses current names, so renaming a field or variable updates displayed expressions without rebinding dependencies. Invalid syntax, unknown references, unsupported types and direct/transitive cycles are rejected before an active definition is replaced. There is no SQL or JavaScript evaluation.

Decimals travel as strings, with up to 20 integer and 18 fractional digits. Arithmetic uses exact rational intermediates. Final results round to 18 fractional places, with ties away from zero; ROUND uses the same tie rule. A dependent formula consumes the rounded output of its predecessor. Division by zero and overflow are explicit errors, not zero. For ordinary arithmetic, null inputs propagate null and errors in referenced formulas propagate `dependency_error`. Record responses expose `formula_errors`, `formula_revisions` and `variable_revisions` alongside values.

Expressions are bounded to 4,096 bytes, 512 tokens, 256 parser nodes and AST depth 32. Intermediate numerators and denominators are bounded to 4,096 bits. Formula fields count toward the existing 100-field table limit. These are resource limits, not throughput guarantees.

## Variables and datasets

Variables are typed nullable literals: decimal, text or boolean. Arithmetic accepts only numeric references. Scope and type are immutable; name and value updates require the current variable revision.

- Table variables are visible within their table.
- Dataset variables are shared by tables in that dataset.
- Workspace-global variables are visible throughout that workspace.

Variables are shared configuration visible to readers in their scope, not a secret store. Creating/editing table variables requires table-schema authority. Dataset/global changes also require workspace management authority. Formula changes require table-schema authority; readers may preview expressions against records they can read.

Each workspace has a default dataset. Authorized users can create additional datasets and choose one when creating a managed table. Owners can [rename datasets and move tables](organization.md) when no formula depends on a dataset variable in the moving table. Dataset deletion remains deferred. Limits are 100 datasets and 1,000 variables per workspace.

## Evaluation and persistence

Formula fields are virtual: the physical PostgreSQL table contains base fields only. Record reads and write responses calculate formulas in dependency order. List/get/preview reads use a repeatable-read transaction; variables and definitions are loaded once for a calculation context. P1-05 now adds a durable derived cache; only a fully published current generation is served. Reads calculate directly while it is pending.

Editing a record, variable or formula refreshes the active Studio table. P1-05 now refreshes other open grids through authenticated polling and provides durable workers with generation fencing. Open editors preserve their drafts and require explicit reload. See [background processing](background-processing.md). Variable changes do not increment base-record revisions.

Migration 0003 adds datasets, variables, formula ASTs and dependency edges. Migration 0004 adapts stored P1-03 table-command receipts to the new dataset response shape. Formula/variable mutations use existing authorization, optimistic revisions, retry receipts, audit and outbox conventions. Formula definitions and dependency-edge replacement commit atomically. Failed event insertion rolls back the entire command. Formula outputs reject ordinary record writes, including null writes.

No field/variable deletion API is exposed; dependency foreign keys protect existing references. User scripts, derived variables, LET, dates, volatile functions and database execution pushdown remain later work.

## HTTP contracts

All routes below are relative to `/api/v1/workspaces/{workspace}` and require bearer authentication. Generated OpenAPI describes exact DTOs and errors.

| Route | Behavior |
|---|---|
| GET/POST `/datasets` | List/create dataset groups |
| GET/POST `/tables/{table}/variables` | List visible variables/create a scoped variable |
| PATCH `/tables/{table}/variables/{variable}` | Rename/change value using `expected_version` |
| POST `/tables/{table}/formulas/preview` | Compile and optionally evaluate for `record_id`; optional `field_id` previews replacement |
| PUT `/tables/{table}/formulas` | Create/replace using `request_id`, table `expected_version`, optional `field_id`, name and expression |
| GET `/tables/{table}/dependencies` | Read field/variable dependency IDs |

Preview returns a successful HTTP response with `valid: false` and a diagnostic for invalid expressions. A valid expression can still produce a runtime error for the sampled record. Saving invalid definitions returns a command error and preserves the active definition. Mutation retry IDs must be reused only for the identical command.

## Verification

`npm run test:formula` covers API semantics, exact values, rename safety, cycles, isolation, permissions, optimistic conflicts, transaction rollback and restart persistence. `npm run test:formula:browser` also exercises Studio against an isolated real Rust/PostgreSQL fixture. It includes the earlier identity and managed CRUD checks and cleans up its fixture. Unit/browser tests and [rendered evidence](evidence/p1-04/report.json) complement this integration suite. Production recovery guarantees and load certification remain outside this milestone.

## Troubleshooting a saved formula

Choose a record and a saved formula in the record drawer or formula panel. Select **Inspect saved formula**. Arcavin reads the current saved record, related values, variables and formulas together. It evaluates them without writing the record, changing cached values or triggering a recalculation job. Use **Preview formula** for an unsaved expression.

- Begin with the result beside the formula name. The numbered list shows inputs and intermediate values in evaluation order. A blank differs from zero.
- A variable shows its scope, value and revision. Compare that revision with the current variable before editing anything.
- For a dependency error, follow the referenced field to its upstream formula below. Look for the first operation that fails. For example, a zero divisor might need a corrected input or an explicit fallback such as `IF({Quantity} = 0, 0, {Cost} / {Quantity})` when zero is an appropriate business result.
- Lazy functions skip unused branches. Their text can appear in the enclosing expression, but they have no separate evaluated steps. Shared formula dependencies appear once. Related fields supply their resolved values at the relationship boundary.
- Intermediate fractions preserve exact arithmetic. The result beside the formula name uses the usual decimal conversion at the formula boundary. A downstream formula consumes that decimal result.
- **Refresh calculation** reads a new snapshot. If the record changed, reload the record before comparing values. **Hide steps** closes the report.

The read-only route is `GET /api/v1/workspaces/{workspace}/tables/{table}/records/{record}/formulas/{field}/trace`. It requires table read access and an accessible formula including its dependencies. A hidden formula returns the same unavailable response as a missing field. The report includes the record revision and at most 512 evaluated steps across formulas. If `truncated` is true, inspect an upstream formula separately.
