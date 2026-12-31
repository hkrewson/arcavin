mod delivery;
pub use delivery::*;
mod review;
use super::*;
use arcavin_agent_protocol::Comparison;
pub use review::*;
use sqlx::types::Json;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PreviewRequest {
    pub request_id: Uuid,
    pub expected_version: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct PreviewTicket {
    pub id: Uuid,
}
#[derive(Serialize, ToSchema)]
pub struct Preview {
    pub digest: Option<String>,
    pub decision: Option<ReviewState>,
    pub id: Uuid,
    pub version: i64,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub compared_at: Option<chrono::DateTime<chrono::Utc>>,
    pub rows: Option<Vec<Proposal>>,
}
#[derive(Serialize, ToSchema)]
pub struct Proposal {
    key: String,
    action: Disposition,
    reason: String,
    changes: Vec<Difference>,
}
#[derive(Serialize, ToSchema, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
enum Disposition {
    Insert,
    Update,
    Skip,
    Conflict,
}
#[derive(Serialize, ToSchema)]
struct Difference {
    column: String,
    before: Option<String>,
    after: Option<String>,
}

type Cells = Vec<Option<String>>;
struct Snapshot {
    mapping: PublishMapping,
    request: Comparison,
    fingerprint: String,
    rows: Vec<Cells>,
}
async fn snapshot(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    version: i64,
) -> Result<Snapshot, ServiceError> {
    let row=sqlx::query("SELECT m.definition,d.offer,d.version,d.allow_insert,d.allow_update
 FROM metadata.destinations d JOIN metadata.agents a ON a.id=d.agent_id
 JOIN metadata.publish_mappings m ON m.destination_id=d.id AND m.workspace_id=d.workspace_id
 WHERE d.workspace_id=$1 AND d.id=$2 AND m.active AND m.version=$3 AND m.definition IS NOT NULL
 AND d.advertised AND a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL AND a.last_seen_at>now()-interval '60 seconds'
 FOR UPDATE OF d").bind(ws.0).bind(id).bind(version).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
    let mut mapping = row.try_get::<Json<PublishMapping>, _>("definition")?.0;
    let offer = row.try_get::<Json<DestinationOffer>, _>("offer")?.0;
    if mapping.destination_version != row.try_get::<i64, _>("version")?
        || !offer.verified
        || (mapping.insert && !row.try_get::<bool, _>("allow_insert")?)
        || (mapping.update && !row.try_get::<bool, _>("allow_update")?)
    {
        return Err(ServiceError::Conflict);
    }
    let table = load_table(tx, actor, ws, mapping.table_id, Action::TableRead).await?;
    if mapping.table_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let publication = if table.mirror.is_some() {
        Some(sqlx::query_scalar::<_,Uuid>("SELECT m.published_run_id FROM metadata.mirrors m
            JOIN metadata.sources s ON s.id=m.source_id AND s.workspace_id=m.workspace_id
            JOIN metadata.agents a ON a.id=s.agent_id AND a.workspace_id=s.workspace_id
            WHERE m.table_id=$1 AND m.enabled AND s.enabled AND m.last_error IS NULL
            AND m.published_run_id IS NOT NULL AND a.revoked_at IS NULL
            AND (s.max_age_minutes IS NULL OR (a.last_seen_at>now()-interval '60 seconds'
            AND s.file_modified_at BETWEEN now()-make_interval(mins=>s.max_age_minutes) AND now()+interval '60 seconds'
            AND m.captured_at>=now()-make_interval(mins=>s.max_age_minutes)))")
            .bind(table.id.0).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?)
    } else {
        None
    };
    if mapping.fields.iter().any(|f|table.fields.iter().any(|c|Some(c.id)==f.field_id && c.formula.is_some()))
        && !sqlx::query_scalar::<_,bool>("SELECT generation=completed_generation FROM metadata.calculation_jobs WHERE table_id=$1 FOR SHARE").bind(table.id.0).fetch_optional(&mut **tx).await?.unwrap_or(false){
        return Err(ServiceError::Conflict);
    }
    mapping
        .fields
        .sort_by_key(|f| f.owner != ColumnOwner::Match);
    let (n, expr, filter) = validate(tx, &table, &offer, &mapping).await?;
    if n > 100 {
        return Err(ServiceError::InvalidInput);
    }
    let sql = format!(
        "SELECT id,revision,ARRAY[{}] FROM {} {filter} ORDER BY id LIMIT 101",
        expr.iter()
            .map(|e| format!("left({e},4097)"))
            .collect::<Vec<_>>()
            .join(","),
        physical(table.id)
    );
    let raw = sqlx::query_as::<_, (Uuid, i64, Vec<Option<String>>)>(sqlx::AssertSqlSafe(sql))
        .fetch_all(&mut **tx)
        .await?;
    if raw.len() != n as usize {
        return Err(ServiceError::Conflict);
    }
    let bytes = serde_json::to_vec(&(publication, &raw)).map_err(|_| ServiceError::InvalidInput)?;
    if bytes.len() > 65536
        || raw
            .iter()
            .flat_map(|r| r.2.iter().flatten())
            .any(|s| s.len() > 4096)
    {
        return Err(ServiceError::InvalidInput);
    }
    let mut keys = vec![];
    let mut rows = vec![];
    for (_, _, cells) in raw {
        keys.push(cells[0].clone().ok_or(ServiceError::Conflict)?);
        rows.push(cells)
    }
    let columns = mapping.fields.iter().map(|f| f.column.clone()).collect();
    Ok(Snapshot {
        mapping,
        request: Comparison {
            offer,
            columns,
            keys,
        },
        fingerprint: arcavin_agents::hash(&bytes),
        rows,
    })
}

pub async fn start_preview(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: PreviewRequest,
) -> Result<PreviewTicket, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "publish.preview",
        &(ws, id, &input),
    )
    .await?;
    authorize(&cmd.actor, ws)?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let s = snapshot(&mut cmd.tx, &cmd.actor, ws, id, input.expected_version).await?;
    let ticket = PreviewTicket { id: Uuid::new_v4() };
    sqlx::query("DELETE FROM metadata.publish_previews WHERE destination_id=$1")
        .bind(id)
        .execute(&mut *cmd.tx)
        .await?;
    sqlx::query("INSERT INTO metadata.publish_previews(destination_id,mapping_version,destination_version,id,token,fingerprint,request) VALUES($1,$2,$3,$4,$5,$6,$7)")
 .bind(id).bind(input.expected_version).bind(s.mapping.destination_version).bind(ticket.id).bind(Uuid::new_v4()).bind(s.fingerprint).bind(Json(s.request)).execute(&mut *cmd.tx).await?;
    cmd.finish(
        ticket,
        "destination.preview",
        id,
        json!({"version":input.expected_version}),
    )
    .await
}

pub async fn get_preview(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    preview: Uuid,
) -> Result<Preview, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, a).await?;
    authorize(&actor, ws)?;
    read_plan(&mut tx, &actor, ws, id, preview).await
}
async fn read_plan(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    preview: Uuid,
) -> Result<Preview, ServiceError> {
    let row=sqlx::query("SELECT p.*,p.created_at+interval '10 minutes' expires_at FROM metadata.publish_previews p JOIN metadata.destinations d ON d.id=p.destination_id
 WHERE d.workspace_id=$1 AND p.destination_id=$2 AND p.id=$3 AND p.created_at>now()-interval '10 minutes'
 AND NOT EXISTS(SELECT FROM metadata.publish_controls c WHERE c.workspace_id=d.workspace_id AND c.relation_digest=d.offer->>'relation_digest' AND c.changed_at>=p.created_at)
 AND (p.result IS NOT NULL OR p.created_at>now()-interval '2 minutes')").bind(ws.0).bind(id).bind(preview).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
    let version = row.try_get("mapping_version")?;
    let s = snapshot(tx, actor, ws, id, version).await?;
    if s.fingerprint != row.try_get::<String, _>("fingerprint")? {
        return Err(ServiceError::Conflict);
    }
    let rows = if let Some(result) = row.try_get::<Option<Json<Option<Vec<Cells>>>>, _>("result")? {
        let mut target = BTreeMap::new();
        for cells in result.0.ok_or(ServiceError::Conflict)? {
            let key = cells
                .first()
                .cloned()
                .flatten()
                .ok_or(ServiceError::Conflict)?;
            if cells.len() != s.mapping.fields.len()
                || !s.request.keys.contains(&key)
                || target.insert(key, cells).is_some()
            {
                return Err(ServiceError::Conflict);
            }
        }
        Some(
            s.request
                .keys
                .into_iter()
                .zip(s.rows)
                .map(|(key, values)| {
                    let existing = target.get(&key);
                    propose(&s.mapping, key, &values, existing)
                })
                .collect(),
        )
    } else {
        None
    };
    let (digest, decision) = if rows.is_some() {
        let access: i64 = sqlx::query_scalar(
            "SELECT access_version FROM metadata.workspaces WHERE id=$1 FOR SHARE",
        )
        .bind(ws.0)
        .fetch_one(&mut **tx)
        .await?;
        let bytes = serde_json::to_vec(&(
            "publish-v1",
            ws,
            id,
            preview,
            version,
            access,
            &s.mapping,
            &s.fingerprint,
            row.try_get::<serde_json::Value, _>("result")?,
            &rows,
        ))
        .map_err(|_| ServiceError::Unavailable)?;
        let digest = arcavin_agents::hash(&bytes);
        let state = review::state(tx, actor, preview, &digest).await?;
        (Some(digest), state)
    } else {
        (None, None)
    };
    Ok(Preview {
        digest,
        decision,
        id: preview,
        version,
        expires_at: row.try_get("expires_at")?,
        compared_at: row.try_get("compared_at")?,
        rows,
    })
}
fn propose(m: &PublishMapping, key: String, values: &Cells, existing: Option<&Cells>) -> Proposal {
    use Disposition::*;
    let mut changes = vec![];
    for (i, f) in m.fields.iter().enumerate().skip(1) {
        if (values[i].is_none() && f.nulls == NullPolicy::Preserve)
            || (existing.is_some() && m.update && f.owner == ColumnOwner::InsertOnly)
        {
            continue;
        }
        let before = existing.and_then(|r| r[i].clone());
        if existing.is_none() || before != values[i] {
            changes.push(Difference {
                column: f.column.clone(),
                before,
                after: values[i].clone(),
            })
        }
    }
    let (action, reason) = match existing {
        None if !m.insert => (Conflict, "Missing key on an update-only destination"),
        None => (Insert, "New key"),
        Some(_) if changes.is_empty() => (Skip, "No owned changes"),
        Some(_) if !m.update => (
            Conflict,
            "Existing key differs on an insert-only destination",
        ),
        Some(_) => (Update, "Warehouse-owned changes"),
    };
    Proposal {
        key,
        action,
        reason: reason.into(),
        changes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixed_ownership_keeps_existing_insert_only_values_and_exact_decimals() {
        let field = |name: &str, owner, nulls| PublishField {
            field_id: Some(FieldId(Uuid::new_v4())),
            column: name.into(),
            target_type: "text".into(),
            owner,
            nulls,
        };
        let mapping = PublishMapping {
            destination_version: 1,
            table_id: TableId(Uuid::new_v4()),
            table_version: 1,
            insert: true,
            update: true,
            fields: vec![
                field("key", ColumnOwner::Match, NullPolicy::Reject),
                field("label", ColumnOwner::InsertOnly, NullPolicy::Reject),
                field("note", ColumnOwner::Warehouse, NullPolicy::Preserve),
                PublishField {
                    target_type: "numeric".into(),
                    ..field("amount", ColumnOwner::Warehouse, NullPolicy::Reject)
                },
            ],
        };
        let amount = "9007199254740993.00000001";
        let values = vec![
            Some("A".into()),
            Some("new".into()),
            None,
            Some(amount.into()),
        ];
        let mut existing = vec![
            Some("A".into()),
            Some("old".into()),
            Some("keep".into()),
            None,
        ];
        let update = propose(&mapping, "A".into(), &values, Some(&existing));
        assert_eq!(update.action, Disposition::Update);
        assert_eq!(update.changes.len(), 1);
        assert_eq!(update.changes[0].after.as_deref(), Some(amount));
        existing[3] = Some(amount.into());
        assert_eq!(
            propose(&mapping, "A".into(), &values, Some(&existing)).action,
            Disposition::Skip
        );
        let insert = propose(&mapping, "A".into(), &values, None);
        assert_eq!(insert.changes.len(), 2);
        assert_eq!(insert.changes[0].column, "label");
    }
}
