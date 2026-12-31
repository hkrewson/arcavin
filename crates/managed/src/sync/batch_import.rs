use super::*;
use arcavin_agent_protocol::ForeignKey;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct BatchTable {
    pub source_table: TableRef,
    pub name: String,
    pub columns: Vec<ImportColumn>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MirrorBatch {
    pub request_id: Uuid,
    pub source_id: Uuid,
    pub discovery_id: Uuid,
    pub dataset_id: Option<DatasetId>,
    pub incremental: bool,
    pub interval_minutes: Option<i32>,
    pub tables: Vec<BatchTable>,
    pub relationships: Vec<ForeignKey>,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct MirrorBatchResult {
    pub table_ids: Vec<TableId>,
    pub relationship_ids: Vec<Uuid>,
}

pub(super) async fn occurrence(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    table: TableId,
    name: &str,
    index: usize,
) -> Result<Uuid, ServiceError> {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO metadata.occurrences(id,workspace_id,table_id,name,x,y) VALUES($1,$2,$3,$4,$5,$6)")
 .bind(id).bind(ws.0).bind(table.0).bind(name).bind(40+(index%3) as i32*330).bind(40+(index/3) as i32*300).execute(&mut *cmd.tx).await?;
    Ok(id)
}
pub async fn import_batch(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: MirrorBatch,
) -> Result<MirrorBatchResult, ServiceError> {
    let invalid = || ServiceError::InvalidInput;
    let mut cmd =
        Command::begin(pool, actor, input.request_id, "mirror.batch", &(ws, &input)).await?;
    manage(&cmd.actor, ws)?;
    let versions = source_lock(&mut cmd.tx, ws, input.source_id).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let job:serde_json::Value=sqlx::query_scalar("SELECT result FROM metadata.agent_jobs WHERE workspace_id=$1 AND source_id=$2 AND actor_id=$3 AND id=$4 AND status='complete' AND expires_at>now()")
 .bind(ws.0).bind(input.source_id).bind(cmd.actor.principal_id.0).bind(input.discovery_id).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    let Output::Relationships {
        tables,
        foreign_keys,
    } = serde_json::from_value(job).map_err(|_| invalid())?
    else {
        return Err(invalid());
    };
    if !(2..=12).contains(&tables.len())
        || tables.len() != input.tables.len()
        || input.tables.iter().map(|t| t.columns.len()).sum::<usize>() > 300
        || input.relationships.len() > 100
    {
        return Err(invalid());
    }
    let mut names = BTreeSet::new();
    let mut seen = BTreeSet::new();
    for edge in &input.relationships {
        if !foreign_keys.contains(edge) || !seen.insert(edge) {
            return Err(invalid());
        }
    }
    let extras = input
        .relationships
        .iter()
        .filter(|k| k.child == k.parent)
        .count();
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .execute(&mut *cmd.tx)
        .await?;
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('relationships:' || $1::uuid::text,0))",
    )
    .bind(ws.0)
    .execute(&mut *cmd.tx)
    .await?;
    let (nodes,edges):(i64,i64)=sqlx::query_as("SELECT (SELECT count(*) FROM metadata.occurrences WHERE workspace_id=$1),(SELECT count(*) FROM metadata.relationships WHERE workspace_id=$1)").bind(ws.0).fetch_one(&mut *cmd.tx).await?;
    if nodes as usize + tables.len() + extras > 1000
        || edges as usize + input.relationships.len() > 1000
    {
        return Err(invalid());
    }
    let mut result = MirrorBatchResult {
        table_ids: vec![],
        relationship_ids: vec![],
    };
    let mut created = BTreeMap::new();
    for entry in input.tables {
        let name = validate_name(&entry.name)?;
        if !names.insert(name.to_lowercase()) || created.contains_key(&entry.source_table) {
            return Err(invalid());
        }
        let original = tables
            .iter()
            .find(|t| t.table == entry.source_table)
            .ok_or_else(invalid)?;
        if (!original.readable && original.unsupported_columns.is_empty())
            || entry.columns.iter().any(|c| {
                !original.columns.contains(&c.source)
                    || original.unsupported_columns.contains(&c.source.name)
            })
        {
            return Err(invalid());
        }
        let schema = DiscoveredTable {
            table: entry.source_table.clone(),
            readable: true,
            unsupported_columns: vec![],
            columns: entry.columns.iter().map(|c| c.source.clone()).collect(),
        };
        let mut table = insert_mirror(
            &mut cmd,
            ws,
            CreateMirror {
                schedule_transfer: None,
                request_id: input.request_id,
                name: name.clone(),
                source_table: entry.source_table.clone(),
                source_id: input.source_id,
                dataset_id: input.dataset_id,
                incremental: Some(input.incremental),
                interval_minutes: input.interval_minutes,
                columns: Some(entry.columns),
            },
        )
        .await?;
        storage::provision(&mut cmd.tx, &mut table, &schema).await?;
        let node = occurrence(
            &mut cmd,
            ws,
            table.id,
            &name,
            nodes as usize + created.len(),
        )
        .await?;
        queue(&mut cmd.tx, &cmd.actor, table.id, versions, false).await?;
        arcavin_metadata::event(
            &mut cmd.tx,
            &cmd.actor,
            "table.mirror_created",
            table.id.0,
            json!({"batch":input.request_id,"occurrence":node}),
        )
        .await?;
        result.table_ids.push(table.id);
        created.insert(entry.source_table, (table, node));
    }
    result.relationship_ids = connect(
        &mut cmd,
        ws,
        &created,
        &input.relationships,
        nodes as usize + created.len(),
    )
    .await?;
    cmd.finish(
        result,
        "mirror.batch_created",
        input.request_id,
        json!({"tables":created.len(),"relationships":input.relationships.len()}),
    )
    .await
}

pub(super) async fn connect(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    created: &BTreeMap<TableRef, (ManagedTable, Uuid)>,
    edges: &[ForeignKey],
    next: usize,
) -> Result<Vec<Uuid>, ServiceError> {
    let invalid = || ServiceError::InvalidInput;
    let mut ids = vec![];
    let field = |table: &ManagedTable, name: &str| {
        table
            .fields
            .iter()
            .find(|f| f.source_column.as_deref() == Some(name))
            .map(|f| f.id.0)
            .ok_or_else(invalid)
    };
    let mut index = next;
    for edge in edges {
        let (parent, p) = created.get(&edge.parent).ok_or_else(invalid)?;
        let (child, c) = created.get(&edge.child).ok_or_else(invalid)?;
        let id = Uuid::new_v4();
        let label = format!("{} · {}", child.name, edge.child_column);
        let label = if label.chars().count() > 120
            || edges
                .iter()
                .any(|e| e != edge && e.child == edge.child && e.child_column == edge.child_column)
        {
            format!("{} · {}", label.chars().take(80).collect::<String>(), id)
        } else {
            label
        };
        let target = if p == c {
            index += 1;
            occurrence(cmd, ws, parent.id, &format!("Parent · {}", id), index - 1).await?
        } else {
            *p
        };
        sqlx::query("INSERT INTO metadata.relationships(id,workspace_id,name,parent_occurrence,child_occurrence,parent_table,child_table,kind,mirror_parent_field,mirror_child_field) VALUES($1,$2,$3,$4,$5,$6,$7,'platform',$8,$9)")
     .bind(id).bind(ws.0).bind(validate_name(&label)?).bind(target).bind(c).bind(parent.id.0).bind(child.id.0)
     .bind(field(parent,&edge.parent_column)?).bind(field(child,&edge.child_column)?).execute(&mut *cmd.tx).await?;
        ids.push(id);
    }
    Ok(ids)
}
