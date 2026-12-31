use super::*;
use std::collections::HashSet;

async fn editable(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<(Relationship, ManagedTable, ManagedTable), ServiceError> {
    let r = get_relationship(tx, ws, id).await?;
    if r.mirror_child_field.is_some() {
        return Err(ServiceError::Forbidden);
    }
    let (p, c) = tables(
        tx,
        actor,
        ws,
        r.parent_table,
        r.child_table,
        if r.kind == RelationshipKind::Platform {
            Action::TableWrite
        } else {
            Action::TableRead
        },
        Action::TableWrite,
    )
    .await?;
    if r.kind == RelationshipKind::Native
        && !c
            .fields
            .iter()
            .any(|f| Some(f.id) == r.child_field && !f.read_only && f.source_column.is_none())
    {
        return Err(ServiceError::Forbidden);
    }
    Ok((r, p, c))
}

fn assigned(r: &Relationship, row: &RecordView, occupied: &HashSet<Uuid>) -> bool {
    if let Some(f) = r.child_field {
        row.values
            .get(&f.0.to_string())
            .is_none_or(|v| !v.is_null())
    } else {
        occupied.contains(&row.id.0)
    }
}

pub async fn candidates(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: CandidateQuery,
) -> Result<CandidatePage, ServiceError> {
    if input.query.chars().count() > 120 || input.query.contains('\0') {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let (r, p, c) = editable(&mut tx, a, ws, id).await?;
    let children = matches!(input.direction, Direction::Children);
    let (origin, target) = if children { (&p, &c) } else { (&c, &p) };
    let current = records::raw_record(&mut tx, origin, input.record_id).await?;
    if current.source.as_ref().is_some_and(|s| !s.present) {
        return Err(ServiceError::Conflict);
    }
    let page = records::page(&mut tx, target, input.after, 100).await?;
    let mut occupied = HashSet::new();
    if r.kind == RelationshipKind::Platform {
        let ids = if children {
            page.records.iter().map(|v| v.id.0).collect()
        } else {
            vec![current.id.0]
        };
        occupied = sqlx::query_scalar::<_, Uuid>(
            "SELECT child_record FROM metadata.platform_links
             WHERE relationship_id=$1 AND child_record=ANY($2)",
        )
        .bind(id)
        .bind(ids)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();
    }
    if !children && assigned(&r, &current, &occupied) {
        return Err(ServiceError::Conflict);
    }
    let needle = search::normalize(input.query.trim());
    let mut records = vec![];
    for row in page.records {
        if row.source.as_ref().is_some_and(|s| !s.present)
            || children && assigned(&r, &row, &occupied)
        {
            continue;
        }
        let key = row.id.0.to_string();
        let label = target
            .fields
            .iter()
            .filter(|f| f.kind == FieldKind::Text)
            .find_map(|f| {
                row.values
                    .get(&f.id.0.to_string())?
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or(&key);
        let detail = if needle.is_empty() || key.contains(&needle) {
            None
        } else {
            let Some(hit) = target.fields.iter().find_map(|f| {
                search::excerpt(&search::label(f, &row), &needle)
                    .map(|s| format!("{} · {}", f.name, s))
            }) else {
                continue;
            };
            Some(hit)
        };
        records.push(LinkCandidate {
            id: row.id,
            revision: row.revision,
            label: label.chars().take(160).collect(),
            detail,
        });
    }
    Ok(CandidatePage {
        records,
        next_cursor: page.next_cursor,
    })
}

pub async fn edit_links(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    mut input: LinkBatch,
) -> Result<BatchResult, ServiceError> {
    if !(1..=100).contains(&input.children.len()) {
        return Err(ServiceError::InvalidInput);
    }
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "relationship.edit_links",
        &(ws, id, &input),
    )
    .await?;
    let (r, p, c) = editable(&mut cmd.tx, &cmd.actor, ws, id).await?;
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    input.children.sort_by_key(|v| v.id.0);
    if input.children.windows(2).any(|w| w[0].id == w[1].id) {
        return Err(ServiceError::InvalidInput);
    }
    let parent = input.parent.id;
    let mut locks = vec![(p.id.0, parent.0)];
    locks.extend(input.children.iter().map(|v| (c.id.0, v.id.0)));
    locks.sort_unstable();
    locks.dedup();
    for (table, record) in locks {
        links::lock_record(&mut cmd.tx, TableId(table), RecordId(record)).await?
    }
    let origin = records::raw_record(&mut cmd.tx, &p, parent).await?;
    if origin.revision != input.parent.expected_revision
        || input.linked && origin.source.is_some_and(|s| !s.present)
    {
        return Err(ServiceError::Conflict);
    }
    let mut ids = vec![];
    let mut revisions = vec![];
    let mut history = history::Changes::default();
    for child in input.children {
        let row = records::raw_record(&mut cmd.tx, &c, child.id).await?;
        if row.revision != child.expected_revision
            || input.linked && row.source.is_some_and(|s| !s.present)
        {
            return Err(ServiceError::Conflict);
        }
        if let Some(field) = r.child_field {
            let key = field.0.to_string();
            let (prior, next) = if input.linked {
                (json!(null), json!(parent))
            } else {
                (json!(parent), json!(null))
            };
            if row.values.get(&key) != Some(&prior) {
                return Err(ServiceError::Conflict);
            }
            let values = std::collections::BTreeMap::from([(key, next)]);
            history
                .update(&mut cmd.tx, &c, child.id, row.revision, &values)
                .await?;
            revisions.push(row.revision + 1);
        } else {
            let statement = if input.linked {
                sqlx::query(
                    "INSERT INTO metadata.platform_links(relationship_id,parent_record,child_record)
                     VALUES($1,$2,$3) ON CONFLICT(relationship_id,child_record) DO NOTHING",
                )
            } else {
                sqlx::query(
                    "DELETE FROM metadata.platform_links
                     WHERE relationship_id=$1 AND parent_record=$2 AND child_record=$3",
                )
            };
            let result = statement
                .bind(id)
                .bind(parent.0)
                .bind(child.id.0)
                .execute(&mut *cmd.tx)
                .await?;
            if result.rows_affected() != 1 {
                return Err(ServiceError::Conflict);
            }
        }
        ids.push(child.id);
    }
    if r.kind == RelationshipKind::Native {
        history.save(&mut cmd, &c).await?;
        arcavin_metadata::event(
            &mut cmd.tx,
            &cmd.actor,
            "record.batch",
            c.id.0,
            json!({
                "table_id": c.id, "operation": "update", "record_ids": ids,
                "count": ids.len(), "revisions": revisions
            }),
        )
        .await?;
    }
    links::link_event(&mut cmd.tx, &cmd.actor, &r).await?;
    let details = json!({"parent_record":parent,"child_records":ids});
    cmd.finish(
        BatchResult { ids },
        if input.linked {
            "relationship.linked"
        } else {
            "relationship.unlinked"
        },
        id,
        details,
    )
    .await
}
