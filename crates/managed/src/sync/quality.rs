//! On-demand warehouse aggregates from one consistent publication snapshot.
use super::*;

#[derive(Serialize, ToSchema)]
pub struct LinkQuality {
    pub parent: TableId,
    pub child_column: String,
    pub parent_run_id: Option<Uuid>,
    pub empty: i64,
    pub unmatched: i64,
}

#[derive(Serialize, ToSchema)]
pub struct MirrorQuality {
    pub checked_at: DateTime<Utc>,
    pub published_run_id: Uuid,
    pub table_version: i64,
    pub present: i64,
    pub retained: i64,
    pub retained_with_local_values: i64,
    pub missing_keys: i64,
    pub duplicate_keys: i64,
    pub links: Vec<LinkQuality>,
}

pub async fn mirror_quality(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<MirrorQuality, ServiceError> {
    manage(actor, ws)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let table = load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let published_run_id = table
        .mirror
        .as_ref()
        .ok_or(ServiceError::NotFound)?
        .published_run_id
        .ok_or(ServiceError::Conflict)?;
    let raw: serde_json::Value = sqlx::query_scalar(
        "SELECT source_schema FROM metadata.mirrors WHERE workspace_id=$1 AND table_id=$2",
    )
    .bind(ws.0)
    .bind(id.0)
    .fetch_one(&mut *tx)
    .await?;
    let schema: DiscoveredTable =
        serde_json::from_value(raw).map_err(|_| ServiceError::Conflict)?;
    let keys = schema
        .columns
        .iter()
        .filter(|c| c.primary_key)
        .collect::<Vec<_>>();
    let [key] = keys.as_slice() else {
        return Err(ServiceError::Conflict);
    };
    let pk = column(
        table
            .fields
            .iter()
            .find(|f| f.source_column.as_ref() == Some(&key.name))
            .ok_or(ServiceError::Conflict)?
            .id,
    );
    let mut tests = vec!["FALSE".to_string()];
    for f in &table.fields {
        if f.source_column.is_none() && !f.kind.related() && f.kind != FieldKind::Formula {
            tests.push(format!("t.{} IS NOT NULL", column(f.id)));
        }
    }
    let local = tests.join(" OR ");
    // Dynamic identifiers come only from catalog UUIDs via physical() and column().
    let data = physical(id);
    let row=sqlx::query(sqlx::AssertSqlSafe(format!("SELECT now() AS checked_at,
        count(*) FILTER(WHERE m.present) AS present,
        count(*) FILTER(WHERE NOT m.present) AS retained,
        count(*) FILTER(WHERE NOT m.present AND ({local})) AS annotated,
        count(*) FILTER(WHERE m.present AND t.{pk} IS NULL) AS missing,
        count(t.{pk}) FILTER(WHERE m.present)-count(DISTINCT t.{pk}) FILTER(WHERE m.present) AS duplicates
        FROM metadata.mirror_records m LEFT JOIN {data} t ON t.id=m.record_id WHERE m.table_id=$1")))
        .bind(id.0).fetch_one(&mut *tx).await?;
    let mut links = Vec::new();
    let edges = sqlx::query(
        "SELECT parent_table,mirror_parent_field,mirror_child_field FROM metadata.relationships
        WHERE workspace_id=$1 AND child_table=$2 AND mirror_child_field IS NOT NULL ORDER BY id",
    )
    .bind(ws.0)
    .bind(id.0)
    .fetch_all(&mut *tx)
    .await?;
    for edge in edges {
        let parent = TableId(edge.try_get("parent_table")?);
        let peer = load_table(&mut tx, actor, ws, parent, Action::TableRead).await?;
        let child_id = FieldId(edge.try_get("mirror_child_field")?);
        let child_column = table
            .fields
            .iter()
            .find(|f| f.id == child_id)
            .and_then(|f| f.source_column.clone())
            .ok_or(ServiceError::Conflict)?;
        let fk = column(child_id);
        let parent_key = column(FieldId(edge.try_get("mirror_parent_field")?));
        let (empty,unmatched)=sqlx::query_as::<_,(i64,i64)>(sqlx::AssertSqlSafe(format!("SELECT
            count(*) FILTER(WHERE c.{fk} IS NULL),
            count(*) FILTER(WHERE c.{fk} IS NOT NULL AND p.k IS NULL)
            FROM {data} c JOIN metadata.mirror_records cm ON cm.table_id=$1 AND cm.present AND cm.record_id=c.id
            LEFT JOIN (SELECT DISTINCT t.{parent_key} AS k FROM {} t JOIN metadata.mirror_records pm
            ON pm.table_id=$2 AND pm.present AND pm.record_id=t.id) p ON p.k=c.{fk}",physical(parent))))
            .bind(id.0).bind(parent.0).fetch_one(&mut *tx).await?;
        links.push(LinkQuality {
            parent,
            child_column,
            parent_run_id: peer.mirror.and_then(|m| m.published_run_id),
            empty,
            unmatched,
        });
    }
    tx.commit().await?;
    Ok(MirrorQuality {
        checked_at: row.try_get("checked_at")?,
        published_run_id,
        table_version: table.version,
        present: row.try_get("present")?,
        retained: row.try_get("retained")?,
        retained_with_local_values: row.try_get("annotated")?,
        missing_keys: row.try_get("missing")?,
        duplicate_keys: row.try_get("duplicates")?,
        links,
    })
}
