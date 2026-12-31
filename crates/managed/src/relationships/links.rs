use super::*;
// Row locks serialize link creation with record deletion. The DELETE guard runs
// after acquiring the record lock, so its next statement sees committed links.
pub(crate) async fn lock_record(
    tx: &mut Transaction<'_, Postgres>,
    table: TableId,
    record: RecordId,
) -> Result<(), ServiceError> {
    let q = format!("SELECT id FROM {} WHERE id=$1 FOR UPDATE", physical(table));
    sqlx::query_scalar::<_, Uuid>(sqlx::AssertSqlSafe(q))
        .bind(record.0)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(())
}
pub(crate) async fn restrict_delete(
    tx: &mut Transaction<'_, Postgres>,
    table: TableId,
    record: RecordId,
) -> Result<(), ServiceError> {
    let referenced:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM metadata.platform_links l JOIN metadata.relationships r ON r.id=l.relationship_id WHERE (r.parent_table=$1 AND l.parent_record=$2) OR (r.child_table=$1 AND l.child_record=$2))").bind(table.0).bind(record.0).fetch_one(&mut **tx).await?;
    if referenced {
        Err(ServiceError::Conflict)
    } else {
        Ok(())
    }
}
async fn endpoints(
    tx: &mut Transaction<'_, Postgres>,
    p: &ManagedTable,
    c: &ManagedTable,
    parent: RecordId,
    child: RecordId,
    present: bool,
) -> Result<(), ServiceError> {
    let mut keys = vec![(p.id.0, parent.0), (c.id.0, child.0)];
    keys.sort();
    keys.dedup();
    for (t, r) in keys {
        lock_record(tx, TableId(t), RecordId(r)).await?;
    }
    for (t, r) in [(p, parent), (c, child)] {
        let row = records::raw_record(tx, t, r).await?;
        if present && row.source.is_some_and(|s| !s.present) {
            return Err(ServiceError::Conflict);
        }
    }
    Ok(())
}
pub(super) async fn link_event(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    r: &Relationship,
) -> Result<(), ServiceError> {
    for table in if r.parent_table == r.child_table {
        vec![r.parent_table]
    } else {
        let mut v = vec![r.parent_table, r.child_table];
        v.sort_by_key(|t| t.0);
        v
    } {
        arcavin_metadata::event(
            tx,
            a,
            "table.links_changed",
            table.0,
            json!({"relationship_id":r.id}),
        )
        .await?;
    }
    Ok(())
}
pub async fn set_link(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: LinkCommand,
    linked: bool,
) -> Result<LinkResult, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "link.set",
        &(ws, id, &input, linked),
    )
    .await?;
    let r = get_relationship(&mut cmd.tx, ws, id).await?;
    if r.mirror_child_field.is_some() {
        return Err(ServiceError::Forbidden);
    }
    if r.kind != RelationshipKind::Platform {
        return Err(ServiceError::InvalidInput);
    }
    let (p, c) = tables(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        r.parent_table,
        r.child_table,
        Action::TableWrite,
        Action::TableWrite,
    )
    .await?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    endpoints(
        &mut cmd.tx,
        &p,
        &c,
        input.parent_record,
        input.child_record,
        linked,
    )
    .await?;
    if linked {
        sqlx::query("INSERT INTO metadata.platform_links(relationship_id,parent_record,child_record) VALUES($1,$2,$3) ON CONFLICT(relationship_id,child_record) DO NOTHING").bind(id).bind(input.parent_record.0).bind(input.child_record.0).execute(&mut *cmd.tx).await?;
        let parent:Uuid=sqlx::query_scalar("SELECT parent_record FROM metadata.platform_links WHERE relationship_id=$1 AND child_record=$2").bind(id).bind(input.child_record.0).fetch_one(&mut *cmd.tx).await?;
        if parent != input.parent_record.0 {
            return Err(ServiceError::Conflict);
        }
    } else {
        sqlx::query("DELETE FROM metadata.platform_links WHERE relationship_id=$1 AND parent_record=$2 AND child_record=$3").bind(id).bind(input.parent_record.0).bind(input.child_record.0).execute(&mut *cmd.tx).await?;
    }
    link_event(&mut cmd.tx, &cmd.actor, &r).await?;
    cmd.finish(
        LinkResult {
            relationship_id: id,
            parent_record: input.parent_record,
            child_record: input.child_record,
            linked,
        },
        if linked {
            "relationship.linked"
        } else {
            "relationship.unlinked"
        },
        id,
        json!({"parent_record":input.parent_record,"child_record":input.child_record}),
    )
    .await
}
pub async fn create_related(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    mut input: CreateRelated,
) -> Result<RecordView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "relationship.create_related",
        &(ws, id, &input),
    )
    .await?;
    let r = get_relationship(&mut cmd.tx, ws, id).await?;
    if r.mirror_child_field.is_some() {
        return Err(ServiceError::Forbidden);
    }
    let (p, c) = tables(
        &mut cmd.tx,
        &cmd.actor,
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
    if c.mirror.is_some() {
        return Err(ServiceError::Forbidden);
    }
    records::check_write(&c, &input.values)?;
    if r.child_field
        .is_some_and(|key| !c.fields.iter().any(|f| f.id == key && !f.read_only))
    {
        return Err(ServiceError::Forbidden);
    }
    if let Some(mut v) = cmd.replay::<RecordView>().await? {
        records::redact(&c, &mut v);
        return Ok(v);
    }
    lock_record(&mut cmd.tx, p.id, input.parent_record).await?;
    if records::raw_record(&mut cmd.tx, &p, input.parent_record)
        .await?
        .source
        .is_some_and(|s| !s.present)
    {
        return Err(ServiceError::Conflict);
    }
    if let Some(field) = r.child_field {
        let key = field.0.to_string();
        let value = json!(input.parent_record);
        if input.values.get(&key).is_some_and(|v| v != &value) {
            return Err(ServiceError::InvalidInput);
        }
        input.values.insert(key, value);
    }
    let mut record = records::insert_record(&mut cmd.tx, &c, &input.values).await?;
    if r.kind == RelationshipKind::Platform {
        sqlx::query("INSERT INTO metadata.platform_links(relationship_id,parent_record,child_record) VALUES($1,$2,$3)").bind(id).bind(input.parent_record.0).bind(record.id.0).execute(&mut *cmd.tx).await?;
    }
    if r.kind == RelationshipKind::Platform || p.id == c.id {
        related::fill(&mut cmd.tx, &c, std::slice::from_mut(&mut record)).await?;
        record.formula_errors.clear();
        formulas::Calculation::load(&mut cmd.tx, &c)
            .await?
            .apply(&mut record);
        records::redact(&c, &mut record);
    }
    link_event(&mut cmd.tx, &cmd.actor, &r).await?;
    let record_id = record.id;
    cmd.finish(record,"record.created",record_id.0,json!({"table_id":c.id,"relationship_id":id,"parent_record":input.parent_record,"revision":1})).await
}
pub async fn related(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: RelatedQuery,
) -> Result<RecordPage, ServiceError> {
    let limit = input.limit.unwrap_or(100);
    if !(1..=200).contains(&limit) {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let r = get_relationship(&mut tx, ws, id).await?;
    let (p, c) = tables(
        &mut tx,
        a,
        ws,
        r.parent_table,
        r.child_table,
        Action::TableRead,
        Action::TableRead,
    )
    .await?;
    if r.child_field
        .is_some_and(|key| !c.fields.iter().any(|f| f.id == key))
    {
        return Err(ServiceError::NotFound);
    }
    let (origin, target, children) = match input.direction {
        Direction::Children => (&p, &c, true),
        Direction::Parent => (&c, &p, false),
    };
    let origin_record = records::raw_record(&mut tx, origin, input.record_id).await?;
    let (predicate, bound) = if let (Some(pk), Some(fk)) =
        (r.mirror_parent_field, r.mirror_child_field)
    {
        if !p.fields.iter().any(|f| f.id == pk) || !c.fields.iter().any(|f| f.id == fk) {
            return Err(ServiceError::NotFound);
        }
        let pairs = mirror_pairs(p.id, c.id, pk, fk);
        let (local, remote) = if children {
            ("parent_record", "child_record")
        } else {
            ("child_record", "parent_record")
        };
        (
            format!("id IN(SELECT {remote} FROM {pairs} links WHERE {local}=$1)"),
            Some(input.record_id.0),
        )
    } else if let Some(field) = r.child_field {
        if children {
            (format!("{}=$1", column(field)), Some(input.record_id.0))
        } else {
            let parent = origin_record
                .values
                .get(&field.0.to_string())
                .and_then(|v| v.as_str())
                .map(Uuid::parse_str)
                .transpose()
                .map_err(|_| ServiceError::Unavailable)?;
            ("id=$1".into(), parent)
        }
    } else {
        (
            format!(
                "id IN(SELECT {} FROM metadata.platform_links WHERE relationship_id='{}'::uuid AND {}=$1)",
                if children {
                    "child_record"
                } else {
                    "parent_record"
                },
                id,
                if children {
                    "parent_record"
                } else {
                    "child_record"
                }
            ),
            Some(input.record_id.0),
        )
    };
    let q = format!(
        "SELECT {} AS record FROM {} WHERE {predicate} AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        records::projection(target),
        physical(target.id)
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(bound)
        .bind(input.after)
        .bind(i64::from(limit) + 1)
        .fetch_all(&mut *tx)
        .await?;
    let mut rows = rows
        .into_iter()
        .map(records::decode)
        .collect::<Result<Vec<_>, _>>()?;
    let more = rows.len() > limit as usize;
    rows.truncate(limit as usize);
    jobs::calculate_or_cached(&mut tx, target, &mut rows).await?;
    let next_cursor = if more {
        rows.last().map(|r| r.id.0)
    } else {
        None
    };
    tx.commit().await?;
    Ok(RecordPage {
        records: rows,
        next_cursor,
    })
}
