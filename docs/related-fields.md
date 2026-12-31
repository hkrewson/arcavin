# Related fields · P2-04

A project can show its services, their costs, a service count and a running total. All four fields can use the same relationship. Changes to the underlying records or links update the results.

## In Studio

1. Use **Relationships** to [connect the tables](relationships.md) or choose **New relationship** while adding the field. Studio creates the needed table occurrences automatically, including a second occurrence for a self-reference.
2. Open the project table. Choose **+** or insert a field from a header menu. Choose a field type and the relationship pointing toward the services.
3. For **Linked record**, choose a display field such as Name. Click the linked cell to open the relationship path, browse the complete list and manage associations with your existing permissions.
4. For **Lookup**, choose Cost. For **Rollup**, choose Cost and Sum. **Count** needs only the relationship. A formula such as `{Total cost} * 2` can use the resulting total.

[Rollup editor](evidence/p2-04/rollup.png) · [Grid and record details](evidence/p2-04/linked.png)

## Values and limits

| Kind | Result |
|---|---|
| `linked_record` | A preview of record IDs and labels. The display field is optional. Labels are limited to 120 characters. |
| `lookup` | A single parent value or a preview of child values. An unmatched parent returns null. |
| `count` | The full number of matched records, including records with missing values. An empty relationship returns zero. |
| `rollup` | Sum, average, minimum or maximum of all matched non-null numeric inputs. An empty set of inputs returns null. Averages round to 18 decimal places. |

Previews contain `total` and `items`. They show up to 20 matches ordered by record ID. Linked items have `id` and `label`. Child lookup items are scalar values. Counts and decimal aggregates use strings on the wire. Calculations include retained mirror records marked absent and are independent of the open grid's filters and pagination.

Each field traverses one relationship. Choose stored scalar inputs. Attachments, collaborators, multiple selections, formulas and other related fields cannot serve as targets. Formulas can reference counts, rollups and numeric parent lookups. Related fields are read-only and support renaming and repositioning. Their definitions are fixed after creation. Referenced input types are protected against conversion. Saved views can display or hide these fields. Filtering, sorting and grouping on them remain deferred.

## API and permissions

Use the existing table field creation endpoint with a fresh request ID, the current table version, a name, a kind and a `related` object. For a parent table aggregating its children, the object looks like this.

```json
{
  "relationship_id": "1271619e-87ac-4ee7-a564-cb83d613d678",
  "children": true,
  "target_field": "c74c26b2-ee0d-4947-856a-5ecb7a001abc",
  "operation": "sum"
}
```

Set `children` to false to follow the parent. Include `operation` only for rollups (`sum`, `average`, `min`, `max`). Omit `target_field` for counts. Stable IDs survive display name changes.

The caller needs access to both tables, the related field, the native reference when used, and any selected target field. A shared view alone cannot grant access to another table. Results and dependent formulas are removed when inputs become inaccessible. Change associations through the relationship commands. Direct record writes to derived fields are rejected.

Migration 14 stores definitions in `metadata.related_fields`. Back up before upgrading and verify a restore before cutover. Upgrade the API and worker together. Related changes invalidate dependent table calculations. Reads compute current results while background work catches up. Run `npm run test:relationships`, `npm run test:studio` and `npm run test:jobs` against an isolated development stack.
