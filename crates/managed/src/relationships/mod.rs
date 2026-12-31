//! Occurrences, checked native constraints and platform-owned one-to-many associations.
mod editing;
mod management;
pub use management::*;
mod links;
pub use editing::*;
mod models;
use crate::*;
pub use links::*;
pub use models::*;
use serde_json::json;
fn occurrence(r: &sqlx::postgres::PgRow) -> Result<Occurrence, ServiceError> {
    Ok(Occurrence {
        id: r.try_get("id")?,
        table_id: TableId(r.try_get("table_id")?),
        name: r.try_get("name")?,
        x: r.try_get("x")?,
        y: r.try_get("y")?,
        version: r.try_get("version")?,
    })
}
pub(crate) fn relationship(r: &sqlx::postgres::PgRow) -> Result<Relationship, ServiceError> {
    Ok(Relationship {
        description: r.try_get("description")?,
        link_count: None,
        mirror_parent_field: r
            .try_get::<Option<Uuid>, _>("mirror_parent_field")?
            .map(FieldId),
        mirror_child_field: r
            .try_get::<Option<Uuid>, _>("mirror_child_field")?
            .map(FieldId),
        cardinality: "one_to_many".into(),
        parent_key: "record_id".into(),
        delete_behavior: "restrict".into(),
        id: r.try_get("id")?,
        name: r.try_get("name")?,
        parent_occurrence: r.try_get("parent_occurrence")?,
        child_occurrence: r.try_get("child_occurrence")?,
        parent_table: TableId(r.try_get("parent_table")?),
        child_table: TableId(r.try_get("child_table")?),
        kind: serde_json::from_value(json!(r.try_get::<String, _>("kind")?))
            .map_err(|_| ServiceError::Unavailable)?,
        child_field: r.try_get::<Option<Uuid>, _>("child_field")?.map(FieldId),
        version: r.try_get("version")?,
    })
}
async fn get_occurrence(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<Occurrence, ServiceError> {
    occurrence(
        &sqlx::query("SELECT * FROM metadata.occurrences WHERE workspace_id=$1 AND id=$2")
            .bind(ws.0)
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?,
    )
}
pub(crate) async fn get_relationship(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<Relationship, ServiceError> {
    relationship(
        &sqlx::query("SELECT * FROM metadata.relationships WHERE workspace_id=$1 AND id=$2")
            .bind(ws.0)
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?,
    )
}
fn position(x: i32, y: i32) -> Result<(), ServiceError> {
    if i64::from(x).abs() > 100000 || i64::from(y).abs() > 100000 {
        Err(ServiceError::InvalidInput)
    } else {
        Ok(())
    }
}
// Canonical catalog order, including self references, prevents opposite-edge deadlocks.
async fn tables(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    ws: WorkspaceId,
    p: TableId,
    c: TableId,
    pa: Action,
    ca: Action,
) -> Result<(ManagedTable, ManagedTable), ServiceError> {
    if p == c {
        let action = if pa == Action::TableSchema || ca == Action::TableSchema {
            Action::TableSchema
        } else if pa == Action::TableWrite || ca == Action::TableWrite {
            Action::TableWrite
        } else {
            Action::TableRead
        };
        let t = catalog::load_table(tx, a, ws, p, action).await?;
        return Ok((t.clone(), t));
    }
    if p.0 < c.0 {
        let parent = catalog::load_table(tx, a, ws, p, pa).await?;
        let child = catalog::load_table(tx, a, ws, c, ca).await?;
        Ok((parent, child))
    } else {
        let child = catalog::load_table(tx, a, ws, c, ca).await?;
        let parent = catalog::load_table(tx, a, ws, p, pa).await?;
        Ok((parent, child))
    }
}
pub async fn create_occurrence(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: CreateOccurrence,
) -> Result<Occurrence, ServiceError> {
    position(input.x, input.y)?;
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "occurrence.create",
        &(ws, &input),
    )
    .await?;
    catalog::load_table(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        input.table_id,
        Action::TableSchema,
    )
    .await?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    // Serialize the workspace cap without depending on process-local counts.
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('relationships:' || $1::uuid::text,0))",
    )
    .bind(ws.0)
    .execute(&mut *cmd.tx)
    .await?;
    let n: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.occurrences WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if n >= 1000 {
        return Err(ServiceError::InvalidInput);
    }
    let r=sqlx::query("INSERT INTO metadata.occurrences(id,workspace_id,table_id,name,x,y) VALUES($1,$2,$3,$4,$5,$6) RETURNING *").bind(Uuid::new_v4()).bind(ws.0).bind(input.table_id.0).bind(validate_name(&input.name)?).bind(input.x).bind(input.y).fetch_one(&mut *cmd.tx).await?;
    let result = occurrence(&r)?;
    let id = result.id;
    cmd.finish(
        result,
        "occurrence.created",
        id,
        json!({"table_id":input.table_id}),
    )
    .await
}
pub async fn update_occurrence(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: UpdateOccurrence,
) -> Result<Occurrence, ServiceError> {
    position(input.x, input.y)?;
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "occurrence.update",
        &(ws, id, &input),
    )
    .await?;
    let old = get_occurrence(&mut cmd.tx, ws, id).await?;
    catalog::load_table(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        old.table_id,
        Action::TableSchema,
    )
    .await?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let r=sqlx::query("UPDATE metadata.occurrences SET name=$1,x=$2,y=$3,version=version+1 WHERE id=$4 AND version=$5 RETURNING *").bind(validate_name(&input.name)?).bind(input.x).bind(input.y).bind(id).bind(input.expected_version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    cmd.finish(
        occurrence(&r)?,
        "occurrence.updated",
        id,
        json!({"table_id":old.table_id}),
    )
    .await
}
async fn prepare(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    ws: WorkspaceId,
    input: &CreateRelationship,
) -> Result<(ManagedTable, ManagedTable, RelationshipReview), ServiceError> {
    if input.parent_occurrence == input.child_occurrence {
        return Err(ServiceError::InvalidInput);
    }
    let p = get_occurrence(tx, ws, input.parent_occurrence).await?;
    let c = get_occurrence(tx, ws, input.child_occurrence).await?;
    let (p, c) = tables(
        tx,
        a,
        ws,
        p.table_id,
        c.table_id,
        Action::TableSchema,
        Action::TableSchema,
    )
    .await?;
    let (orphans, nulls) = match input.kind {
        RelationshipKind::Platform => {
            if input.child_field.is_some() {
                return Err(ServiceError::InvalidInput);
            }
            (0, 0)
        }
        RelationshipKind::Native => {
            if p.mirror.is_some() || c.mirror.is_some() {
                return Err(ServiceError::InvalidInput);
            }
            let f = c
                .fields
                .iter()
                .find(|f| {
                    Some(f.id) == input.child_field
                        && f.kind == FieldKind::Uuid
                        && f.source_column.is_none()
                })
                .ok_or(ServiceError::InvalidInput)?;
            let q = format!(
                "SELECT count(*) FILTER(WHERE c.{} IS NOT NULL AND p.id IS NULL),count(*) FILTER(WHERE c.{} IS NULL) FROM {} c LEFT JOIN {} p ON p.id=c.{}",
                column(f.id),
                column(f.id),
                physical(c.id),
                physical(p.id),
                column(f.id)
            );
            sqlx::query_as::<_, (i64, i64)>(sqlx::AssertSqlSafe(q))
                .fetch_one(&mut **tx)
                .await?
        }
    };
    let review = RelationshipReview {
        valid: orphans == 0,
        parent_version: p.version,
        child_version: c.version,
        orphan_count: orphans,
        null_count: nulls,
        parent_key: "record_id".into(),
        cardinality: "one_to_many".into(),
        delete_behavior: "restrict".into(),
    };
    Ok((p, c, review))
}
pub async fn review(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: CreateRelationship,
) -> Result<RelationshipReview, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let a = arcavin_metadata::locked_actor(&mut tx, a).await?;
    let (_, _, review) = prepare(&mut tx, &a, ws, &input).await?;
    tx.commit().await?;
    Ok(review)
}
pub async fn create(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: CreateRelationship,
) -> Result<Relationship, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "relationship.create",
        &(ws, &input),
    )
    .await?;
    let (p, c, review) = prepare(&mut cmd.tx, &cmd.actor, ws, &input).await?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    apply(cmd, ws, input, p, c, review, None).await
}
async fn apply(
    mut cmd: Command<'_>,
    ws: WorkspaceId,
    input: CreateRelationship,
    p: ManagedTable,
    c: ManagedTable,
    review: RelationshipReview,
    plan: Option<ConnectionPlan>,
) -> Result<Relationship, ServiceError> {
    if p.version != input.expected_parent_version
        || c.version != input.expected_child_version
        || !review.valid
    {
        return Err(ServiceError::Conflict);
    }
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('relationships:' || $1::uuid::text,0))",
    )
    .bind(ws.0)
    .execute(&mut *cmd.tx)
    .await?;
    let n: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.relationships WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if n >= 1000 {
        return Err(ServiceError::InvalidInput);
    }
    let id = Uuid::new_v4();
    let r=sqlx::query("INSERT INTO metadata.relationships(id,workspace_id,name,parent_occurrence,child_occurrence,parent_table,child_table,kind,child_field) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *").bind(id).bind(ws.0).bind(validate_name(&input.name)?).bind(input.parent_occurrence).bind(input.child_occurrence).bind(p.id.0).bind(c.id.0).bind(input.kind.as_str()).bind(input.child_field.map(|f|f.0)).fetch_one(&mut *cmd.tx).await?;
    if input.kind == RelationshipKind::Native {
        sqlx::query("SELECT metadata.provision_relationship($1)")
            .bind(id)
            .execute(&mut *cmd.tx)
            .await?;
    }
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(c.id.0)
        .execute(&mut *cmd.tx)
        .await?;
    arcavin_metadata::event(
        &mut cmd.tx,
        &cmd.actor,
        "table.relationship_created",
        c.id.0,
        json!({"relationship_id":id}),
    )
    .await?;
    let mut result = relationship(&r)?;
    if let Some(plan) = plan {
        management::finish_plan(&mut cmd, ws, &mut result, plan).await?;
    }
    cmd.finish(
        result,
        "relationship.created",
        id,
        json!({"parent_table":p.id,"child_table":c.id}),
    )
    .await
}
pub async fn graph(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    impact: Option<Uuid>,
) -> Result<RelationshipGraph, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceRead)?;
    let mut tx = pool.begin().await?;
    let mut result = graph_in(&mut tx, a, ws).await?;
    if a.role == Role::Owner
        && a.table_ids.is_none()
        && Action::ALL.iter().all(|v| a.scopes.contains(v))
        && let Some(r) = result
            .relationships
            .iter_mut()
            .find(|r| Some(r.id) == impact && r.mirror_child_field.is_none())
    {
        r.link_count = Some(management::count_links(&mut tx, r).await?);
    }
    tx.commit().await?;
    Ok(result)
}

pub(crate) async fn graph_in(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    ws: WorkspaceId,
) -> Result<RelationshipGraph, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceRead)?;
    let rows = sqlx::query(
        "SELECT * FROM metadata.occurrences WHERE workspace_id=$1 ORDER BY table_id,id",
    )
    .bind(ws.0)
    .fetch_all(&mut **tx)
    .await?;
    let mut occurrences = Vec::new();
    let mut visible = std::collections::HashSet::new();
    for row in rows {
        let o = occurrence(&row)?;
        match catalog::load_table(tx, a, ws, o.table_id, Action::TableRead).await {
            Ok(table) => {
                visible.extend(table.fields.iter().map(|f| f.id));
                occurrences.push(o)
            }
            Err(ServiceError::NotFound | ServiceError::Forbidden) => {}
            Err(e) => return Err(e),
        }
    }
    let rows =
        sqlx::query("SELECT * FROM metadata.relationships WHERE workspace_id=$1 ORDER BY id")
            .bind(ws.0)
            .fetch_all(&mut **tx)
            .await?;
    let mut relationships = Vec::new();
    for row in rows {
        let r = relationship(&row)?;
        if r.mirror_parent_field.is_none_or(|id| visible.contains(&id))
            && r.mirror_child_field.is_none_or(|id| visible.contains(&id))
            && r.child_field.is_none_or(|id| visible.contains(&id))
            && occurrences.iter().any(|o| o.id == r.parent_occurrence)
            && occurrences.iter().any(|o| o.id == r.child_occurrence)
        {
            relationships.push(r)
        }
    }

    Ok(RelationshipGraph {
        occurrences,
        relationships,
    })
}

// Build a read-only association from the current published rows of both mirrors.
// Only internal catalog UUIDs enter SQL identifiers.
pub(crate) fn mirror_pairs(parent: TableId, child: TableId, pk: FieldId, fk: FieldId) -> String {
    format!(
        "(SELECT p.id AS parent_record,c.id AS child_record FROM {} p JOIN {} c ON p.{}=c.{}
 JOIN metadata.mirror_records pm ON pm.table_id='{}'::uuid AND pm.record_id=p.id AND pm.present
 JOIN metadata.mirror_records cm ON cm.table_id='{}'::uuid AND cm.record_id=c.id AND cm.present)",
        physical(parent),
        physical(child),
        column(pk),
        column(fk),
        parent.0,
        child.0
    )
}
