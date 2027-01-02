use crate::*;
use arcavin_policy::{Actor, role_allows};
use chrono::{Duration, Utc};
use sha2::{Digest, Sha256};
use sqlx::postgres::PgRow;

pub(crate) fn token_hash(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
pub(crate) fn new_secret() -> Result<String, ServiceError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| ServiceError::Unavailable)?;
    Ok(format!(
        "avm_{}",
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    ))
}
fn actor_from(row: &PgRow) -> Result<Actor, ServiceError> {
    Ok(Actor {
        principal_id: PrincipalId(row.try_get("principal_id")?),
        workspace_id: WorkspaceId(row.try_get("workspace_id")?),
        token_id: TokenId(row.try_get("id")?),
        role: Role::parse(&row.try_get::<String, _>("role")?).ok_or(ServiceError::Unavailable)?,
        scopes: row
            .try_get::<Vec<String>, _>("scopes")?
            .iter()
            .filter_map(|s| Action::parse(s))
            .collect(),
        table_ids: row
            .try_get::<Option<Vec<Uuid>>, _>("table_ids")?
            .map(|ids| ids.into_iter().map(TableId).collect()),
    })
}
macro_rules! actor_query { ($suffix:literal) => {concat!("SELECT t.id,t.principal_id,t.workspace_id,t.scopes,t.table_ids,t.expires_at,m.role,p.display_name,p.kind FROM metadata.access_tokens t JOIN metadata.memberships m ON (m.workspace_id,m.principal_id)=(t.workspace_id,t.principal_id) JOIN metadata.principals p ON p.id=t.principal_id WHERE t.revoked_at IS NULL AND t.expires_at > clock_timestamp() AND NOT p.disabled AND (t.session_seen IS NULL OR t.session_seen > clock_timestamp() - interval '12 hours')", $suffix)}; }

pub async fn authenticate(pool: &PgPool, token: &str) -> Result<Actor, ServiceError> {
    if token.len() != 68
        || !token.starts_with("avm_")
        || !token[4..]
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(ServiceError::Unauthenticated);
    }
    if !schema_ready(pool).await {
        return Err(ServiceError::Unavailable);
    }
    let row = sqlx::query(actor_query!(
        " AND t.schedule_table IS NULL AND t.session_seen IS NULL AND t.token_hash=$1"
    ))
    .bind(token_hash(token))
    .fetch_optional(pool)
    .await?
    .ok_or(ServiceError::Unauthenticated)?;
    let actor = actor_from(&row)?;
    sqlx::query("UPDATE metadata.access_tokens SET last_used_at=clock_timestamp() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at<now()-interval '5 minutes') AND revoked_at IS NULL").bind(actor.token_id.0).execute(pool).await?;
    Ok(actor)
}
// Re-check and hold token, identity and membership locks until the protected mutation commits.
pub async fn locked_actor(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
) -> Result<Actor, ServiceError> {
    locked_token_actor(tx, actor.token_id).await
}
pub async fn locked_token_actor(
    tx: &mut Transaction<'_, Postgres>,
    token: TokenId,
) -> Result<Actor, ServiceError> {
    let row = sqlx::query(actor_query!(
        " AND t.id=$1 AND t.schedule_table IS NULL FOR SHARE OF t,m,p"
    ))
    .bind(token.0)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::Unauthenticated)?;
    actor_from(&row)
}
/// Only the scheduler can use a grant, and only for its current mirror.
pub async fn locked_schedule_actor(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    table: Uuid,
) -> Result<Actor, ServiceError> {
    let row = sqlx::query(actor_query!(
        " AND t.id=$1 AND t.workspace_id=$2 AND t.principal_id=$3
        AND (t.schedule_table IS NULL OR t.schedule_table=$4)
        AND EXISTS(SELECT 1 FROM metadata.mirrors x WHERE x.table_id=$4 AND x.enabled
          AND x.interval_minutes IS NOT NULL AND x.token_id=t.id AND x.principal_id=t.principal_id
          AND x.workspace_id=t.workspace_id) FOR SHARE OF t,m,p"
    ))
    .bind(actor.token_id.0)
    .bind(actor.workspace_id.0)
    .bind(actor.principal_id.0)
    .bind(table)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::Unauthenticated)?;
    actor_from(&row)
}
/// Check a paused member's saved authority without enabling independent scheduling.
/// A durable grant remains confined to the table for which it was issued.
pub async fn locked_pair_grant(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    pair: Uuid,
    table: Uuid,
) -> Result<Actor, ServiceError> {
    let row = sqlx::query(actor_query!(
        " AND t.workspace_id=$1 AND (t.schedule_table IS NULL OR t.schedule_table=$3)
          AND EXISTS(SELECT FROM metadata.mirrors x WHERE x.workspace_id=t.workspace_id
            AND x.pair_id=$2 AND x.table_id=$3 AND x.token_id=t.id
            AND x.principal_id=t.principal_id AND NOT x.enabled AND x.schedule_transfer='standard')
          FOR SHARE OF t,m,p"
    ))
    .bind(ws.0)
    .bind(pair)
    .bind(table)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::Forbidden)?;
    actor_from(&row)
}

pub async fn identity(pool: &PgPool, actor: &Actor) -> Result<IdentityView, ServiceError> {
    let row = sqlx::query(actor_query!(" AND t.id=$1"))
        .bind(actor.token_id.0)
        .fetch_optional(pool)
        .await?
        .ok_or(ServiceError::Unauthenticated)?;
    let current = actor_from(&row)?;
    Ok(IdentityView {
        principal_id: current.principal_id,
        workspace_id: current.workspace_id,
        role: current.role,
        scopes: current.scopes,
        table_ids: current.table_ids,
        display_name: row.try_get("display_name")?,
        kind: if row.try_get::<String, _>("kind")? == "service" {
            PrincipalKind::Service
        } else {
            PrincipalKind::Human
        },
        expires_at: row.try_get("expires_at")?,
    })
}

pub async fn create_principal(
    pool: &PgPool,
    actor: &Actor,
    workspace: WorkspaceId,
    input: CreatePrincipal,
) -> Result<PrincipalView, ServiceError> {
    let name = validate_name(&input.display_name)?;
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, actor).await?;
    require(&actor, workspace, Action::WorkspaceManage)?;
    // Bootstrap and host recovery require one human owner.
    if matches!(input.kind, PrincipalKind::Human) && input.role == Role::Owner {
        return Err(ServiceError::Forbidden);
    }
    let id = PrincipalId::new();
    sqlx::query("INSERT INTO metadata.principals(id,display_name,kind) VALUES($1,$2,$3)")
        .bind(id.0)
        .bind(&name)
        .bind(input.kind.as_str())
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO metadata.memberships(workspace_id,principal_id,role) VALUES($1,$2,$3)",
    )
    .bind(workspace.0)
    .bind(id.0)
    .bind(input.role.as_str())
    .execute(&mut *tx)
    .await?;
    event(
        &mut tx,
        &actor,
        "principal.created",
        id.0,
        serde_json::json!({"role":input.role,"kind":input.kind}),
    )
    .await?;
    tx.commit().await?;
    Ok(PrincipalView {
        id,
        display_name: name,
        kind: input.kind,
        role: input.role,
    })
}

pub async fn issue_token(
    pool: &PgPool,
    actor: &Actor,
    workspace: WorkspaceId,
    input: IssueToken,
) -> Result<IssuedToken, ServiceError> {
    let label = validate_name(&input.label)?;
    if !(1..=720).contains(&input.expires_in_hours)
        || input.scopes.is_empty()
        || input.scopes.len() > 5
        || input
            .table_ids
            .as_ref()
            .is_some_and(|ids| ids.is_empty() || ids.len() > 100)
    {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, actor).await?;
    require(&actor, workspace, Action::WorkspaceManage)?;
    let role:Option<String>=sqlx::query_scalar("SELECT m.role FROM metadata.memberships m JOIN metadata.principals p ON p.id=m.principal_id WHERE m.workspace_id=$1 AND m.principal_id=$2 AND NOT p.disabled FOR SHARE OF m,p")
        .bind(workspace.0).bind(input.principal_id.0).fetch_optional(&mut *tx).await?;
    let role = role
        .and_then(|r| Role::parse(&r))
        .ok_or(ServiceError::NotFound)?;
    if input
        .scopes
        .iter()
        .any(|s| !actor.scopes.contains(s) || !role_allows(role, *s))
    {
        return Err(ServiceError::Forbidden);
    }
    if input.table_ids.is_some() && input.scopes.contains(&Action::WorkspaceManage) {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(ids) = &input.table_ids {
        for id in ids {
            let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2)").bind(workspace.0).bind(id.0).fetch_one(&mut *tx).await?;
            if !exists {
                return Err(ServiceError::NotFound);
            }
        }
    }
    let id = TokenId::new();
    let secret = new_secret()?;
    let expires_at = Utc::now() + Duration::hours(i64::from(input.expires_in_hours));
    sqlx::query("INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,table_ids,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(id.0).bind(workspace.0).bind(input.principal_id.0).bind(label).bind(token_hash(&secret)).bind(input.scopes.iter().map(|s|s.as_str()).collect::<Vec<_>>())
        .bind(input.table_ids.as_ref().map(|ids|ids.iter().map(|id|id.0).collect::<Vec<_>>())).bind(expires_at).execute(&mut *tx).await?;
    event(
        &mut tx,
        &actor,
        "token.issued",
        id.0,
        serde_json::json!({
            "principal_id": input.principal_id,
            "scopes": input.scopes,
            "table_ids": input.table_ids,
            "expires_at": expires_at
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(IssuedToken {
        id,
        token: secret,
        expires_at,
    })
}

pub async fn revoke_token(
    pool: &PgPool,
    actor: &Actor,
    workspace: WorkspaceId,
    id: TokenId,
) -> Result<(), ServiceError> {
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, actor).await?;
    require(&actor, workspace, Action::WorkspaceManage)?;
    let affected=sqlx::query("UPDATE metadata.access_tokens SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE workspace_id=$1 AND id=$2")
        .bind(workspace.0).bind(id.0).execute(&mut *tx).await?.rows_affected();
    if affected == 0 {
        return Err(ServiceError::NotFound);
    }
    event(
        &mut tx,
        &actor,
        "token.revoked",
        id.0,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn list_tokens(
    pool: &PgPool,
    actor: &Actor,
    workspace: WorkspaceId,
) -> Result<Vec<TokenView>, ServiceError> {
    require(actor, workspace, Action::WorkspaceManage)?;
    sqlx::query("SELECT id,principal_id,label,scopes,table_ids,expires_at,revoked_at FROM metadata.access_tokens WHERE workspace_id=$1 ORDER BY created_at,id")
        .bind(workspace.0).fetch_all(pool).await?.iter().map(|row|Ok(TokenView{
            id:TokenId(row.try_get("id")?),principal_id:PrincipalId(row.try_get("principal_id")?),label:row.try_get("label")?,
            scopes:row.try_get::<Vec<String>,_>("scopes")?.iter().filter_map(|s|Action::parse(s)).collect(),
            table_ids:row.try_get::<Option<Vec<Uuid>>,_>("table_ids")?.map(|ids|ids.into_iter().map(TableId).collect()),
            expires_at:row.try_get("expires_at")?,revoked_at:row.try_get("revoked_at")?,
        })).collect()
}

/// Offline admin-only initialization. File is create-new, 0600, and never written to logs.
pub async fn bootstrap(
    pool: &PgPool,
    path: &std::path::Path,
) -> Result<(), Box<dyn std::error::Error>> {
    use std::io::Write;
    #[cfg(unix)]
    use std::os::unix::fs::OpenOptionsExt;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(792403021)")
        .execute(&mut *tx)
        .await?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM metadata.workspaces")
        .fetch_one(&mut *tx)
        .await?;
    if count != 0 {
        return Err("Bootstrap refused: a workspace already exists. Use an existing owner to issue credentials.".into());
    }
    let workspace = WorkspaceId::new();
    let principal = PrincipalId::new();
    let token = TokenId::new();
    let secret = new_secret()?;
    sqlx::query("INSERT INTO metadata.workspaces(id,name) VALUES($1,'My workspace')")
        .bind(workspace.0)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO metadata.datasets(id,workspace_id,name) VALUES($1,$1,'Default dataset')",
    )
    .bind(workspace.0)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO metadata.principals(id,display_name,kind) VALUES($1,'Local owner','human')",
    )
    .bind(principal.0)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO metadata.memberships(workspace_id,principal_id,role) VALUES($1,$2,'owner')",
    )
    .bind(workspace.0)
    .bind(principal.0)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,expires_at) VALUES($1,$2,$3,'Initial owner',$4,$5,clock_timestamp()+interval '7 days')")
        .bind(token.0).bind(workspace.0).bind(principal.0).bind(token_hash(&secret)).bind(Action::ALL.iter().map(|s|s.as_str()).collect::<Vec<_>>()).execute(&mut *tx).await?;
    let actor = Actor {
        principal_id: principal,
        workspace_id: workspace,
        token_id: token,
        role: Role::Owner,
        scopes: Action::ALL.to_vec(),
        table_ids: None,
    };
    event(
        &mut tx,
        &actor,
        "workspace.bootstrapped",
        workspace.0,
        serde_json::json!({}),
    )
    .await?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let mut file = options.open(path)?;
    if let Err(e) = writeln!(file, "{secret}").and_then(|_| file.sync_all()) {
        let _ = std::fs::remove_file(path);
        return Err(e.into());
    }
    if let Err(e) = tx.commit().await {
        let _ = std::fs::remove_file(path);
        return Err(e.into());
    }
    Ok(())
}

pub async fn browser_actor(
    pool: &PgPool,
    secret: &str,
    expected: Option<Uuid>,
) -> Result<Actor, ServiceError> {
    if !secret.starts_with("avs_") || secret.len() != 68 {
        return Err(ServiceError::Unauthenticated);
    }
    if !schema_ready(pool).await {
        return Err(ServiceError::Unavailable);
    }
    let row = sqlx::query(actor_query!(
        " AND t.session_seen IS NOT NULL AND t.token_hash=$1 AND ($2::uuid IS NULL OR t.id=$2)"
    ))
    .bind(token_hash(secret))
    .bind(expected)
    .fetch_optional(pool)
    .await?
    .ok_or(ServiceError::Unauthenticated)?;
    let actor = actor_from(&row)?;
    sqlx::query("UPDATE metadata.access_tokens SET session_seen=clock_timestamp() WHERE id=$1 AND session_seen<now()-interval '5 minutes' AND revoked_at IS NULL").bind(actor.token_id.0).execute(pool).await?;
    Ok(actor)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn secrets_are_random_and_hash_only_is_persistable() {
        let a = new_secret().unwrap();
        let b = new_secret().unwrap();
        assert_ne!(a, b);
        assert_eq!(a.len(), 68);
        assert_eq!(token_hash(&a).len(), 64);
        assert!(!token_hash(&a).contains(&a));
    }
}
