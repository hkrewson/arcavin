use super::*;
use chrono::{DateTime, Utc};

#[derive(Serialize, ToSchema)]
pub struct Recipient {
    id: Uuid,
    name: String,
    selected: bool,
}
#[derive(Serialize, ToSchema)]
pub struct Release {
    revision: i64,
    version: Option<i64>,
    operation: String,
    released_at: DateTime<Utc>,
}
#[derive(Serialize, ToSchema)]
pub struct Publishing {
    latest: i64,
    people: Vec<Recipient>,
    groups: Vec<Recipient>,
    history: Vec<Release>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case", tag = "action", deny_unknown_fields)]
pub enum PublicationAction {
    Publish {
        version: i64,
        people: Vec<Uuid>,
        groups: Vec<Uuid>,
    },
    Audience {
        people: Vec<Uuid>,
        groups: Vec<Uuid>,
    },
    Rollback {
        version: i64,
    },
    Unpublish,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PublicationChange {
    pub request_id: Uuid,
    expected_revision: i64,
    change: PublicationAction,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct PublicationReceipt {
    revision: i64,
    version: Option<i64>,
}

async fn own(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    draft: Uuid,
) -> Result<i64, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceManage)?;
    // The audience directory has the same scope ceiling as ACL administration.
    if !Action::ALL.iter().all(|scope| a.scopes.contains(scope)) {
        return Err(ServiceError::Forbidden);
    }
    arcavin_metadata::access::lock(tx, ws, false).await?;
    sqlx::query_scalar("SELECT version FROM metadata.interface_drafts WHERE id=$1 AND workspace_id=$2 AND view_id=$3 AND principal_id=$4 FOR UPDATE")
      .bind(draft).bind(ws.0).bind(view).bind(a.principal_id.0).fetch_optional(&mut **tx).await?.ok_or(ServiceError::NotFound)
}
async fn recipients(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    draft: Uuid,
    groups: bool,
) -> Result<Vec<Recipient>, ServiceError> {
    let rows=if groups{
        sqlx::query("SELECT g.id,g.name,a.group_id IS NOT NULL selected FROM metadata.access_groups g LEFT JOIN metadata.interface_audience a ON a.group_id=g.id AND a.draft_id=$2 WHERE g.workspace_id=$1 ORDER BY lower(g.name),g.id")
    }else{
        sqlx::query("SELECT p.id,p.display_name AS name,a.principal_id IS NOT NULL selected FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id LEFT JOIN metadata.interface_audience a ON a.principal_id=p.id AND a.draft_id=$2 WHERE m.workspace_id=$1 AND p.kind='human' AND (NOT p.disabled OR a.principal_id IS NOT NULL) ORDER BY lower(p.display_name),p.id")
    }.bind(ws.0).bind(draft).fetch_all(&mut **tx).await?;
    rows.iter()
        .map(|r| {
            Ok(Recipient {
                id: r.try_get("id")?,
                name: r.try_get("name")?,
                selected: r.try_get("selected")?,
            })
        })
        .collect()
}
pub async fn publishing(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    draft: Uuid,
) -> Result<Publishing, ServiceError> {
    let mut tx = pool.begin().await?;
    let a = arcavin_metadata::locked_actor(&mut tx, a).await?;
    let latest = own(&mut tx, &a, ws, view, draft).await?;
    let rows = sqlx::query(
        "SELECT * FROM metadata.interface_releases WHERE draft_id=$1 ORDER BY revision DESC",
    )
    .bind(draft)
    .fetch_all(&mut *tx)
    .await?;
    let history = rows
        .iter()
        .map(|r| {
            Ok(Release {
                revision: r.try_get("revision")?,
                version: r.try_get("version")?,
                operation: r.try_get("operation")?,
                released_at: r.try_get("released_at")?,
            })
        })
        .collect::<Result<_, ServiceError>>()?;
    let people = recipients(&mut tx, ws, draft, false).await?;
    let groups = recipients(&mut tx, ws, draft, true).await?;
    tx.commit().await?;
    Ok(Publishing {
        latest,
        people,
        groups,
        history,
    })
}

async fn audience(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    draft: Uuid,
    people: &[Uuid],
    groups: &[Uuid],
) -> Result<(), ServiceError> {
    if !(1..=500).contains(&(people.len() + groups.len())) {
        return Err(ServiceError::InvalidInput);
    }
    sqlx::query("DELETE FROM metadata.interface_audience WHERE draft_id=$1")
        .bind(draft)
        .execute(&mut **tx)
        .await?;
    let changed=sqlx::query("INSERT INTO metadata.interface_audience(workspace_id,draft_id,principal_id,group_id)
      SELECT m.workspace_id,$2,p.id,NULL::uuid FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id
        WHERE m.workspace_id=$1 AND p.id=ANY($3) AND p.kind='human' AND NOT p.disabled
      UNION ALL SELECT workspace_id,$2,NULL::uuid,id FROM metadata.access_groups WHERE workspace_id=$1 AND id=ANY($4)")
      .bind(ws.0).bind(draft).bind(people).bind(groups).execute(&mut **tx).await?;
    if changed.rows_affected() != (people.len() + groups.len()) as u64 {
        return Err(ServiceError::InvalidInput);
    }
    Ok(())
}
async fn permitted(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    table: &ManagedTable,
    visible: &HashSet<Uuid>,
    layout: &InterfaceLayout,
) -> Result<bool, ServiceError> {
    if !dashboard::allowed(tx, a, table, visible, &layout.panels).await?
        || !layout.visual_allowed(table, visible)
        || !layout.allowed(visible)
        || validate_blocks(&layout.summaries, table, visible).is_err()
    {
        return Ok(false);
    }
    if layout.paths().is_empty() {
        return Ok(true);
    }
    let graph = relationships::graph_in(tx, a, a.workspace_id).await?;
    Ok(layout.paths_allowed(Some(&graph), table.id, visible))
}
pub async fn publish(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    draft: Uuid,
    input: PublicationChange,
) -> Result<PublicationReceipt, ServiceError> {
    use PublicationAction::*;
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "interface.publish",
        &(ws, view, draft, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    let scope = if matches!(input.change, Unpublish) {
        None
    } else {
        Some(projection(&mut cmd.tx, &cmd.actor, ws, view).await?)
    };
    let latest = own(&mut cmd.tx, &cmd.actor, ws, view, draft).await?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    let (revision,current)=sqlx::query_as::<_,(i64,Option<i64>)>("SELECT revision,version FROM metadata.interface_releases WHERE draft_id=$1 ORDER BY revision DESC LIMIT 1")
      .bind(draft).fetch_optional(&mut *cmd.tx).await?.unwrap_or((0,None));
    if revision != input.expected_revision {
        return Err(ServiceError::Conflict);
    }
    let (op, version) = match &input.change {
        Publish {
            version,
            people,
            groups,
        } if *version == latest => {
            audience(&mut cmd.tx, ws, draft, people, groups).await?;
            ("publish", Some(*version))
        }
        Audience { people, groups } if current.is_some() => {
            audience(&mut cmd.tx, ws, draft, people, groups).await?;
            ("audience", current)
        }
        Rollback { version } if current.is_some() && current != Some(*version) => {
            sqlx::query("SELECT 1 FROM metadata.interface_releases WHERE draft_id=$1 AND version=$2 AND operation='publish' LIMIT 1")
              .bind(draft).bind(version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::InvalidInput)?;
            ("rollback", Some(*version))
        }
        Unpublish if current.is_some() => {
            sqlx::query("DELETE FROM metadata.interface_audience WHERE draft_id=$1")
                .bind(draft)
                .execute(&mut *cmd.tx)
                .await?;
            ("unpublish", None)
        }
        _ => return Err(ServiceError::Conflict),
    };
    if let (Some(v), Some((table, visible, _, _))) = (version, scope) {
        let saved: sqlx::types::Json<InterfaceLayout> = sqlx::query_scalar(
            "SELECT layout FROM metadata.interface_versions WHERE draft_id=$1 AND version=$2",
        )
        .bind(draft)
        .bind(v)
        .fetch_one(&mut *cmd.tx)
        .await?;
        if !permitted(&mut cmd.tx, &cmd.actor, &table, &visible, &saved).await? {
            return Err(ServiceError::Forbidden);
        }
    }
    let revision = revision + 1;
    sqlx::query("INSERT INTO metadata.interface_releases(draft_id,revision,version,operation) VALUES($1,$2,$3,$4)").bind(draft).bind(revision).bind(version).bind(op).execute(&mut *cmd.tx).await?;
    cmd.finish(
        PublicationReceipt { revision, version },
        "interface.publication_changed",
        draft,
        serde_json::json!({"revision":revision,"version":version,"operation":op,"view_id":view}),
    )
    .await
}

// Resolve membership and projection at read time. Never return the private draft head.
pub async fn published(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
) -> Result<Vec<InterfaceVersion>, ServiceError> {
    let mut tx = pool.begin().await?;
    let a = arcavin_metadata::locked_actor(&mut tx, a).await?;
    let (table, visible, _, _) = projection(&mut tx, &a, ws, view).await?;
    let result = releases(&mut tx, &a, view, &table, &visible, None).await?;
    tx.commit().await?;
    Ok(result)
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PublicationRef {
    pub id: Uuid,
    pub version: i64,
}

impl PublicationRef {
    pub(crate) async fn resolve(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        actor: &Actor,
        view: Uuid,
        table: &ManagedTable,
        visible: &HashSet<Uuid>,
    ) -> Result<InterfaceLayout, ServiceError> {
        let current = releases(tx, actor, view, table, visible, Some(self.id))
            .await?
            .pop()
            .ok_or(ServiceError::Forbidden)?;
        if current.version != self.version {
            return Err(ServiceError::Conflict);
        }
        current.layout.ok_or(ServiceError::Forbidden)
    }
}

async fn releases(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    view: Uuid,
    table: &ManagedTable,
    visible: &HashSet<Uuid>,
    draft: Option<Uuid>,
) -> Result<Vec<InterfaceVersion>, ServiceError> {
    let ws = a.workspace_id;
    let rows=sqlx::query("SELECT d.id,v.name,v.layout,r.version,r.released_at
      FROM metadata.interface_drafts d
      JOIN LATERAL (SELECT version,released_at FROM metadata.interface_releases WHERE draft_id=d.id ORDER BY revision DESC LIMIT 1) r ON true
      JOIN metadata.interface_versions v ON v.draft_id=d.id AND v.version=r.version
      JOIN metadata.principals p ON p.id=d.principal_id AND NOT p.disabled
      JOIN metadata.memberships m ON m.workspace_id=d.workspace_id AND m.principal_id=p.id AND m.role='owner'
      WHERE d.workspace_id=$1 AND d.view_id=$2 AND ($4::uuid IS NULL OR d.id=$4) AND EXISTS (
        SELECT 1 FROM metadata.interface_audience x WHERE x.draft_id=d.id AND
        (x.principal_id=$3 OR EXISTS(SELECT 1 FROM metadata.group_members g WHERE g.workspace_id=$1 AND g.group_id=x.group_id AND g.principal_id=$3)))
      ORDER BY lower(v.name),d.id").bind(ws.0).bind(view).bind(a.principal_id.0).bind(draft).fetch_all(&mut **tx).await?;
    let mut result = Vec::new();
    for r in rows {
        let layout: sqlx::types::Json<InterfaceLayout> = r.try_get("layout")?;
        if permitted(tx, a, table, visible, &layout).await? {
            result.push(InterfaceVersion {
                id: r.try_get("id")?,
                version: r.try_get("version")?,
                name: r.try_get("name")?,
                layout: Some(layout.0),
                saved_at: r.try_get("released_at")?,
            });
        }
    }
    Ok(result)
}
