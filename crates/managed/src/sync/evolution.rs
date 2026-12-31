//! Owner-reviewed, additive changes to already provisioned mirrors.
use super::*;
use arcavin_agent_protocol::ForeignKey;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, ToSchema)]
pub struct MirrorPeer {
    id: TableId,
    name: String,
    schema: DiscoveredTable,
}
#[derive(Serialize, ToSchema)]
pub struct ExistingMirrorLink {
    parent: TableId,
    child: TableId,
    child_column: String,
}
#[derive(Serialize, ToSchema)]
pub struct MirrorSchema {
    links: Vec<ExistingMirrorLink>,
    schema: DiscoveredTable,
    peers: Vec<MirrorPeer>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct EvolveMirror {
    pub request_id: Uuid,
    pub discovery_id: Uuid,
    pub expected_version: i64,
    pub expected_table_version: i64,
    pub columns: Vec<ImportColumn>,
    pub peer_id: Option<TableId>,
    pub relationships: Vec<ForeignKey>,
}

pub async fn mirror_schema(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<MirrorSchema, ServiceError> {
    manage(actor, ws)?;
    let rows=sqlx::query("SELECT m.table_id,t.name,m.source_schema FROM metadata.mirrors m
        JOIN metadata.catalog_tables t ON t.id=m.table_id
        JOIN metadata.mirrors anchor ON anchor.workspace_id=m.workspace_id AND anchor.source_id=m.source_id
        WHERE anchor.workspace_id=$1 AND anchor.table_id=$2 AND m.source_schema IS NOT NULL
        AND (m.table_id=$2 OR m.source_table<>anchor.source_table) ORDER BY t.name,m.table_id")
        .bind(ws.0).bind(id.0).fetch_all(pool).await?;
    let mut current = None;
    let mut peers = vec![];
    for row in rows {
        let table = TableId(row.try_get("table_id")?);
        let schema = serde_json::from_value(row.try_get("source_schema")?)
            .map_err(|_| ServiceError::Unavailable)?;
        if table == id {
            current = Some(schema)
        } else {
            peers.push(MirrorPeer {
                id: table,
                name: row.try_get("name")?,
                schema,
            })
        }
    }
    let links=sqlx::query_as::<_,(Uuid,Uuid,String)>("SELECT r.parent_table,r.child_table,f.source_column FROM metadata.relationships r JOIN metadata.catalog_fields f ON f.id=r.mirror_child_field AND f.table_id=r.child_table WHERE r.workspace_id=$1 AND (r.child_table=$2 OR r.parent_table=$2)")
        .bind(ws.0).bind(id.0).fetch_all(pool).await?.into_iter().map(|(parent,child,child_column)|ExistingMirrorLink{parent:TableId(parent),child:TableId(child),child_column}).collect();
    Ok(MirrorSchema {
        links,
        schema: current.ok_or(ServiceError::Conflict)?,
        peers,
    })
}

fn compatible(old: &DiscoveredTable, live: &DiscoveredTable) -> bool {
    old.table == live.table
        && (live.readable || !live.unsupported_columns.is_empty())
        && old.columns.iter().all(|c| {
            live.columns.iter().any(|n| {
                c.name == n.name
                    && c.data_type == n.data_type
                    && c.primary_key == n.primary_key
                    && !live.unsupported_columns.contains(&n.name)
            })
        })
}

async fn locked_schema(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    id: TableId,
    source: Uuid,
) -> Result<DiscoveredTable, ServiceError> {
    let value:serde_json::Value=sqlx::query_scalar("SELECT source_schema FROM metadata.mirrors WHERE workspace_id=$1 AND table_id=$2 AND source_id=$3 AND source_schema IS NOT NULL FOR UPDATE")
        .bind(ws.0).bind(id.0).bind(source).fetch_optional(&mut **tx).await?.ok_or(ServiceError::Conflict)?;
    serde_json::from_value(value).map_err(|_| ServiceError::Unavailable)
}

pub async fn evolve_mirror(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: EvolveMirror,
) -> Result<MirrorInfo, ServiceError> {
    let invalid = || ServiceError::InvalidInput;
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "mirror.evolve",
        &(ws, id, &input),
    )
    .await?;
    manage(&cmd.actor, ws)?;
    let source: Uuid = sqlx::query_scalar(
        "SELECT source_id FROM metadata.mirrors WHERE table_id=$1 AND workspace_id=$2",
    )
    .bind(id.0)
    .bind(ws.0)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let versions = source_lock(&mut cmd.tx, ws, source).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let job:serde_json::Value=sqlx::query_scalar("SELECT result FROM metadata.agent_jobs WHERE workspace_id=$1 AND source_id=$2 AND actor_id=$3 AND id=$4 AND status='complete' AND expires_at>now()")
        .bind(ws.0).bind(source).bind(cmd.actor.principal_id.0).bind(input.discovery_id).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    let Output::Relationships {
        tables,
        foreign_keys,
    } = serde_json::from_value(job).map_err(|_| invalid())?
    else {
        return Err(invalid());
    };
    if tables.len() != 1 + usize::from(input.peer_id.is_some())
        || input.peer_id == Some(id)
        || input.relationships.len() > 100
    {
        return Err(invalid());
    }
    if !input.relationships.is_empty() {
        sqlx::query(
            "SELECT pg_advisory_xact_lock(hashtextextended('relationships:' || $1::uuid::text,0))",
        )
        .bind(ws.0)
        .execute(&mut *cmd.tx)
        .await?;
    }
    let mut schema = locked_schema(&mut cmd.tx, ws, id, source).await?;
    let live = &tables[0];
    let mut table =
        catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    let mirror = table.mirror.as_ref().ok_or(ServiceError::NotFound)?;
    if !mirror.enabled
        || mirror.version != input.expected_version
        || table.version != input.expected_table_version
        || matches!(mirror.state.as_str(), "queued" | "extracting" | "staged")
        || !compatible(&schema, live)
    {
        return Err(ServiceError::Conflict);
    }
    let cols = input
        .columns
        .iter()
        .map(|m| m.source.clone())
        .collect::<Vec<_>>();
    if !arcavin_agent_protocol::valid_projection(&cols)
        || !schema
            .columns
            .iter()
            .all(|c| cols.iter().any(|n| n.name == c.name))
    {
        return Err(invalid());
    }
    let mut labels = table
        .fields
        .iter()
        .filter(|f| f.source_column.is_none())
        .map(|f| f.name.to_lowercase())
        .collect::<BTreeSet<_>>();
    let mut renamed = false;
    for entry in &input.columns {
        let name = validate_name(&entry.name)?;
        let c = &entry.source;
        if !labels.insert(name.to_lowercase())
            || !live.columns.contains(c)
            || live.unsupported_columns.contains(&c.name)
        {
            return Err(invalid());
        }
        storage::kind(&c.data_type)?;
        if let Some(field) = table
            .fields
            .iter_mut()
            .find(|f| f.source_column.as_ref() == Some(&c.name))
            && field.name != name
        {
            sqlx::query("UPDATE metadata.catalog_fields SET name=$1,version=version+1 WHERE table_id=$2 AND id=$3").bind(&name).bind(id.0).bind(field.id.0).execute(&mut *cmd.tx).await?;
            field.name = name;
            renamed = true;
        }
    }
    let added = cols.len() - schema.columns.len();
    let changed = renamed || added > 0 || cols.iter().any(|c| !schema.columns.contains(c));
    if !changed && input.relationships.is_empty() {
        return Err(invalid());
    }
    if changed {
        if storage::diverged(&mut cmd.tx, id).await?.is_some() {
            return Err(ServiceError::Conflict);
        }
        schema.columns = cols;
        sqlx::query(
            "UPDATE metadata.mirrors SET column_mapping=$2,version=version+1 WHERE table_id=$1",
        )
        .bind(id.0)
        .bind(sqlx::types::Json(&input.columns))
        .execute(&mut *cmd.tx)
        .await?;
        storage::provision(&mut cmd.tx, &mut table, &schema).await?;
        if added > 0 {
            // Include missing records too. Their new columns are initially null.
            let digest = storage::warehouse_digest(&mut cmd.tx, id).await?;
            sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE metadata.mirror_records m SET warehouse_hash={digest} FROM {} w WHERE m.table_id=$1 AND m.record_id=w.id",physical(id)))).bind(id.0).execute(&mut *cmd.tx).await?;
        }
        let run = queue(&mut cmd.tx, &cmd.actor, id, versions, false).await?;
        sqlx::query("UPDATE metadata.sync_runs SET incremental=false WHERE id=$1")
            .bind(run.id)
            .execute(&mut *cmd.tx)
            .await?;
    }
    if !input.relationships.is_empty() {
        let mut unique = BTreeSet::new();
        for edge in &input.relationships {
            if !foreign_keys.contains(edge)
                || !unique.insert(edge)
                || (edge.parent != schema.table && edge.child != schema.table)
            {
                return Err(invalid());
            }
        }
        let mut endpoints = vec![(schema.table, table)];
        if let Some(peer) = input.peer_id {
            let other = locked_schema(&mut cmd.tx, ws, peer, source).await?;
            if !compatible(&other, &tables[1]) {
                return Err(ServiceError::Conflict);
            }
            endpoints.push((
                other.table,
                catalog::load_table(&mut cmd.tx, &cmd.actor, ws, peer, Action::TableSchema).await?,
            ));
        }
        link(&mut cmd, ws, endpoints, &input.relationships).await?;
    }
    let result = info(&mut cmd.tx, id).await?.ok_or(ServiceError::NotFound)?;
    cmd.finish(
        result,
        "table.mirror_evolved",
        id.0,
        json!({"added":added,"renamed":renamed,"relationships":input.relationships.len()}),
    )
    .await
}

async fn link(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    endpoints: Vec<(TableRef, ManagedTable)>,
    edges: &[ForeignKey],
) -> Result<(), ServiceError> {
    let (mut nodes,links):(i64,i64)=sqlx::query_as("SELECT (SELECT count(*) FROM metadata.occurrences WHERE workspace_id=$1),(SELECT count(*) FROM metadata.relationships WHERE workspace_id=$1)").bind(ws.0).fetch_one(&mut *cmd.tx).await?;
    let mut created = BTreeMap::new();
    for (source, table) in endpoints {
        if !edges
            .iter()
            .any(|e| e.child == source || e.parent == source)
        {
            continue;
        }
        let existing:Option<Uuid>=sqlx::query_scalar("SELECT id FROM metadata.occurrences WHERE workspace_id=$1 AND table_id=$2 ORDER BY id LIMIT 1").bind(ws.0).bind(table.id.0).fetch_optional(&mut *cmd.tx).await?;
        let node = if let Some(node) = existing {
            node
        } else {
            let node =
                batch_import::occurrence(cmd, ws, table.id, &table.name, nodes as usize).await?;
            nodes += 1;
            node
        };
        created.insert(source, (table, node));
    }
    if nodes as usize + edges.iter().filter(|e| e.child == e.parent).count() > 1000
        || links as usize + edges.len() > 1000
    {
        return Err(ServiceError::InvalidInput);
    }
    for edge in edges {
        let child = &created
            .get(&edge.child)
            .ok_or(ServiceError::InvalidInput)?
            .0;
        let parent = &created
            .get(&edge.parent)
            .ok_or(ServiceError::InvalidInput)?
            .0;
        let duplicate:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM metadata.relationships r JOIN metadata.catalog_fields f ON f.table_id=r.child_table AND f.id=r.mirror_child_field WHERE r.child_table=$1 AND r.parent_table=$2 AND f.source_column=$3)")
            .bind(child.id.0).bind(parent.id.0).bind(&edge.child_column).fetch_one(&mut *cmd.tx).await?;
        if duplicate {
            return Err(ServiceError::Conflict);
        }
    }
    batch_import::connect(cmd, ws, &created, edges, nodes as usize).await?;
    Ok(())
}
