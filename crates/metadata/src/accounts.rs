mod factor;
use crate::identity::{new_secret, token_hash};
use crate::*;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
pub use factor::{Challenge, Proof, SignIn};
use serde::{Deserialize, Serialize};
use std::path::Path;
use utoipa::ToSchema;

type ResultOf<T> = Result<T, ServiceError>;
type Tx<'a> = Transaction<'a, Postgres>;
fn username(raw: &str) -> ResultOf<String> {
    let name = raw.trim().to_ascii_lowercase();
    if !(3..=64).contains(&name.len())
        || !name.as_bytes()[0].is_ascii_alphanumeric()
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(ServiceError::InvalidInput);
    }
    Ok(name)
}
fn strong(v: &str) -> bool {
    (15..=256).contains(&v.chars().count())
        && v.trim().chars().count() >= 15
        && v.chars().any(|c| !v.starts_with(c))
}
fn encode(value: &str) -> ResultOf<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| ServiceError::Unavailable)?;
    Argon2::default()
        .hash_password_with_salt(value.as_bytes(), &bytes)
        .map(|h| h.to_string())
        .map_err(|_| ServiceError::Unavailable)
}
fn matches_password(value: &str, encoded: &str) -> bool {
    PasswordHash::new(encoded).is_ok_and(|h| {
        Argon2::default()
            .verify_password(value.as_bytes(), &h)
            .is_ok()
    })
}
async fn work<T: Send + 'static>(
    task: impl FnOnce() -> ResultOf<T> + Send + 'static,
) -> ResultOf<T> {
    static LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let permit = LIMIT.try_acquire().map_err(|_| ServiceError::Unavailable)?;
    tokio::task::spawn_blocking(move || {
        let _guard = permit;
        task()
    })
    .await
    .map_err(|_| ServiceError::Unavailable)?
}
async fn ready(pool: &PgPool) -> ResultOf<()> {
    if !schema_ready(pool).await {
        return Err(ServiceError::Unavailable);
    }
    Ok(())
}
async fn limit(pool: &PgPool, key: &str) -> ResultOf<()> {
    // Fixed bucket space prevents unbounded inserts for made-up names.
    let bucket = &token_hash(key)[..4];
    let n:i32=sqlx::query_scalar("INSERT INTO metadata.login_limits AS l VALUES($1,1,now()+interval '5 minutes') ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN l.until_at<=now() THEN 1 ELSE least(l.attempts+1,11) END,until_at=CASE WHEN l.until_at<=now() THEN excluded.until_at ELSE l.until_at END RETURNING attempts").bind(bucket).fetch_one(pool).await?;
    if n > 10 {
        return Err(ServiceError::Unauthenticated);
    }
    Ok(())
}
async fn revoke(tx: &mut Tx<'_>, id: Uuid) -> ResultOf<()> {
    sqlx::query("UPDATE metadata.access_tokens SET revoked_at=now() WHERE principal_id=$1 AND revoked_at IS NULL").bind(id).execute(&mut **tx).await?;
    Ok(())
}
async fn grant_code(tx: &mut Tx<'_>, id: Uuid) -> ResultOf<String> {
    let code = new_secret()?.replace("avm_", "avc_");
    sqlx::query("INSERT INTO metadata.accounts(principal_id,code_hash,code_until) VALUES($1,$2,now()+interval '30 minutes') ON CONFLICT(principal_id) DO UPDATE SET code_hash=excluded.code_hash,code_until=excluded.code_until").bind(id).bind(token_hash(&code)).execute(&mut **tx).await?;
    Ok(code)
}
// Available only to the deployment operator through arcavin-admin.
pub async fn owner_code(pool: &PgPool, path: &Path) -> ResultOf<()> {
    use std::io::Write;
    #[cfg(unix)]
    use std::os::unix::fs::OpenOptionsExt;
    ready(pool).await?;
    let mut tx = pool.begin().await?;
    let owners:Vec<(Uuid,Uuid)>=sqlx::query_as("SELECT m.workspace_id,p.id FROM metadata.memberships m JOIN metadata.principals p ON m.principal_id=p.id WHERE m.role='owner' AND p.kind='human' AND NOT p.disabled FOR UPDATE").fetch_all(&mut *tx).await?;
    let [(ws, id)] = owners.as_slice() else {
        return Err(ServiceError::Conflict);
    };
    let code = grant_code(&mut tx, *id).await?;
    sqlx::query("INSERT INTO metadata.audit_events(id,workspace_id,event_type,resource_id) VALUES(gen_random_uuid(),$1,'account.owner_code',$2)").bind(ws).bind(id).execute(&mut *tx).await?;
    let mut opts = std::fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    opts.mode(0o600);
    let mut file = opts.open(path).map_err(|_| ServiceError::Unavailable)?;
    writeln!(file, "{code}")
        .and_then(|_| file.sync_all())
        .map_err(|_| ServiceError::Unavailable)?;
    tx.commit().await?;
    Ok(())
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Login {
    proof: Option<Proof>,
    username: String,
    password: String,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Claim {
    proof: Option<Proof>,
    username: String,
    password: String,
    code: String,
}
pub struct Session {
    pub secret: String,
    pub id: Uuid,
}
async fn session(mut tx: Tx<'_>, id: Uuid, action: &str) -> ResultOf<Session> {
    let (workspace,role):(Uuid,String)=sqlx::query_as("SELECT workspace_id,role FROM metadata.memberships m JOIN metadata.principals p ON m.principal_id=p.id WHERE p.id=$1 AND NOT disabled AND kind='human' FOR SHARE").bind(id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    let role = Role::parse(&role).ok_or(ServiceError::Forbidden)?;
    let scopes: Vec<_> = Action::ALL
        .iter()
        .copied()
        .filter(|a| arcavin_policy::role_allows(role, *a))
        .collect();
    let token = Uuid::new_v4();
    let secret = new_secret()?.replace("avm_", "avs_");
    sqlx::query("INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,session_seen,expires_at) VALUES($1,$2,$3,'Studio session',$4,$5,now(),now()+interval '7 days')").bind(token).bind(workspace).bind(id).bind(token_hash(&secret)).bind(scopes.iter().map(|a|a.as_str()).collect::<Vec<_>>()).execute(&mut *tx).await?;
    let actor = Actor {
        principal_id: PrincipalId(id),
        workspace_id: WorkspaceId(workspace),
        token_id: TokenId(token),
        role,
        scopes,
        table_ids: None,
    };
    event(&mut tx, &actor, action, id, serde_json::json!({})).await?;
    tx.commit().await?;
    Ok(Session { secret, id: token })
}
pub async fn login(pool: &PgPool, input: Login) -> ResultOf<SignIn> {
    ready(pool).await?;
    let name = username(&input.username).map_err(|_| ServiceError::Unauthenticated)?;
    limit(pool, &name).await?;
    let entry:Option<(Uuid,String)>=sqlx::query_as("SELECT principal_id,password_hash FROM metadata.accounts JOIN metadata.principals ON id=principal_id WHERE username=$1 AND NOT disabled AND password_hash IS NOT NULL").bind(&name).fetch_optional(pool).await?;
    let digest = entry.as_ref().map(|(_, h)| h.clone());
    let valid = work(move || match digest {
        Some(h) => Ok(matches_password(&input.password, &h)),
        None => {
            encode(&input.password)?;
            Ok(false)
        }
    })
    .await?;
    let (id, hash) = entry
        .filter(|_| valid)
        .ok_or(ServiceError::Unauthenticated)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT principal_id FROM metadata.accounts WHERE principal_id=$1 AND password_hash=$2 FOR UPDATE").bind(id).bind(hash).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    if let Some(c) = factor::verify(&mut tx, id, &name, None, input.proof).await? {
        tx.commit().await?;
        return Ok(SignIn::Pending(c));
    }
    sqlx::query("UPDATE metadata.login_limits SET attempts=0 WHERE bucket=$1")
        .bind(&token_hash(&name)[..4])
        .execute(&mut *tx)
        .await?;
    session(tx, id, "account.login").await.map(SignIn::Complete)
}
pub async fn claim(pool: &PgPool, input: Claim) -> ResultOf<SignIn> {
    ready(pool).await?;
    let name = username(&input.username)?;
    if !strong(&input.password) {
        return Err(ServiceError::InvalidInput);
    }
    let hash = token_hash(input.code.trim());
    let id: Uuid = sqlx::query_scalar(
        "SELECT principal_id FROM metadata.accounts WHERE code_hash=$1 AND code_until>now()",
    )
    .bind(&hash)
    .fetch_optional(pool)
    .await?
    .ok_or(ServiceError::Unauthenticated)?;
    limit(pool, &hash).await?;
    let encoded = if input.proof.is_some() {
        Some(work(move || encode(&input.password)).await?)
    } else {
        None
    };
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT principal_id FROM metadata.accounts WHERE principal_id=$1 AND code_hash=$2 AND code_until>clock_timestamp() AND (username IS NULL OR username=$3) FOR UPDATE").bind(id).bind(&hash).bind(&name).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    if let Some(c) = factor::verify(&mut tx, id, &name, Some(hash.clone()), input.proof).await? {
        tx.commit().await?;
        return Ok(SignIn::Pending(c));
    }
    sqlx::query("UPDATE metadata.accounts SET username=$1,password_hash=$2,code_hash=NULL,code_until=NULL WHERE principal_id=$3 AND code_hash=$4 AND code_until>clock_timestamp() AND (username IS NULL OR username=$1) RETURNING principal_id").bind(&name).bind(encoded).bind(id).bind(hash).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    sqlx::query("UPDATE metadata.principals SET display_name=$1 WHERE id=$2")
        .bind(name)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    revoke(&mut tx, id).await?;
    session(tx, id, "account.claimed")
        .await
        .map(SignIn::Complete)
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProfileEdit {
    display_name: String,
    expected_name: String,
}

pub async fn rename_self(pool: &PgPool, a: &Actor, input: ProfileEdit) -> ResultOf<()> {
    let name = input.display_name.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    let id = a.principal_id.0;
    sqlx::query(
        "UPDATE metadata.principals SET display_name=$1
         WHERE id=$2 AND kind='human' AND display_name=$3 RETURNING id",
    )
    .bind(name)
    .bind(id)
    .bind(input.expected_name)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ServiceError::Conflict)?;
    let actor = locked_actor(&mut tx, a).await?;
    event(
        &mut tx,
        &actor,
        "account.renamed",
        id,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn logout(pool: &PgPool, a: &Actor) -> ResultOf<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE metadata.access_tokens SET revoked_at=now() WHERE id=$1 AND session_seen IS NOT NULL").bind(a.token_id.0).execute(&mut *tx).await?;
    event(
        &mut tx,
        a,
        "account.logout",
        a.principal_id.0,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ChangePassword {
    current: String,
    password: String,
}
pub async fn change(pool: &PgPool, a: &Actor, input: ChangePassword) -> ResultOf<Session> {
    if !strong(&input.password) || input.current == input.password {
        return Err(ServiceError::InvalidInput);
    }
    let id = a.principal_id.0;
    let (name,old):(String,String)=sqlx::query_as("SELECT username,password_hash FROM metadata.accounts WHERE principal_id=$1 AND password_hash IS NOT NULL").bind(id).fetch_optional(pool).await?.ok_or(ServiceError::Unauthenticated)?;
    limit(pool, &name).await?;
    let (old, new) = work(move || {
        if !matches_password(&input.current, &old) {
            return Err(ServiceError::Unauthenticated);
        }
        Ok((old, encode(&input.password)?))
    })
    .await?;
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE metadata.accounts SET password_hash=$1,challenge=NULL,challenge_until=NULL,code_hash=NULL,code_until=NULL WHERE principal_id=$2 AND password_hash=$3 RETURNING principal_id").bind(new).bind(id).bind(old).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Unauthenticated)?;
    locked_actor(&mut tx, a).await?;
    revoke(&mut tx, id).await?;
    session(tx, id, "account.password_changed").await
}
#[derive(Serialize, ToSchema)]
pub struct User {
    id: Uuid,
    name: String,
    username: Option<String>,
    role: String,
    disabled: bool,
    configured: bool,
    grants: std::collections::BTreeMap<String, Vec<String>>,
}
pub async fn users(pool: &PgPool, a: &Actor) -> ResultOf<Vec<User>> {
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, a).await?;
    require(&actor, actor.workspace_id, Action::WorkspaceManage)?;
    let rows=sqlx::query("SELECT p.id,p.display_name,c.username,m.role,p.disabled,c.password_hash IS NOT NULL AS configured,coalesce((SELECT jsonb_object_agg(g.table_id,g.actions) FROM metadata.table_grants g WHERE g.workspace_id=m.workspace_id AND g.principal_id=p.id),'{}') AS grants FROM metadata.memberships m JOIN metadata.principals p ON m.principal_id=p.id LEFT JOIN metadata.accounts c ON c.principal_id=p.id WHERE m.workspace_id=$1 AND p.kind='human' ORDER BY p.display_name,p.id").bind(a.workspace_id.0).fetch_all(&mut *tx).await?;
    rows.iter()
        .map(|r| {
            Ok(User {
                id: r.try_get("id")?,
                name: r.try_get("display_name")?,
                username: r.try_get("username")?,
                role: r.try_get("role")?,
                disabled: r.try_get("disabled")?,
                configured: r.try_get("configured")?,
                grants: r.try_get::<sqlx::types::Json<_>, _>("grants")?.0,
            })
        })
        .collect()
}
#[derive(Deserialize, ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum Manage {
    Invite { username: String, role: Role },
    Reset { id: Uuid },
    Suspend { id: Uuid },
    Enable { id: Uuid },
    SetRole { id: Uuid, role: Role },
    SignOut { id: Uuid },
}
#[derive(Serialize, ToSchema)]
pub struct Receipt {
    code: Option<String>,
}
pub async fn manage(pool: &PgPool, a: &Actor, input: Manage) -> ResultOf<Receipt> {
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, a).await?;
    require(&actor, actor.workspace_id, Action::WorkspaceManage)?;
    let ws = actor.workspace_id.0;
    let mut code = None;
    let (id, action) = match input {
        Manage::Invite {
            username: raw,
            role,
        } => {
            if role == Role::Owner {
                return Err(ServiceError::Forbidden);
            }
            let name = username(&raw)?;
            let id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO metadata.principals(id,display_name,kind) VALUES($1,$2,'human')",
            )
            .bind(id)
            .bind(&name)
            .execute(&mut *tx)
            .await?;
            sqlx::query("INSERT INTO metadata.memberships VALUES($1,$2,$3)")
                .bind(ws)
                .bind(id)
                .bind(role.as_str())
                .execute(&mut *tx)
                .await?;
            sqlx::query("INSERT INTO metadata.accounts(principal_id,username) VALUES($1,$2)")
                .bind(id)
                .bind(name)
                .execute(&mut *tx)
                .await?;
            code = Some(grant_code(&mut tx, id).await?);
            (id, "account.invited")
        }
        Manage::Reset { id }
        | Manage::Enable { id }
        | Manage::Suspend { id }
        | Manage::SignOut { id }
        | Manage::SetRole { id, .. } => {
            let disabled:bool=sqlx::query_scalar("SELECT disabled FROM metadata.principals p JOIN metadata.memberships m ON m.principal_id=p.id WHERE p.id=$1 AND m.workspace_id=$2 AND m.role<>'owner' AND p.kind='human' AND (SELECT count(*) FROM metadata.memberships WHERE principal_id=p.id)=1 FOR UPDATE OF p,m").bind(id).bind(ws).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Forbidden)?;
            revoke(&mut tx, id).await?;
            let action = match input {
                Manage::Reset { .. } if !disabled => {
                    code = Some(grant_code(&mut tx, id).await?);
                    sqlx::query(
                        "UPDATE metadata.accounts SET password_hash=NULL WHERE principal_id=$1",
                    )
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                    "account.reset"
                }
                Manage::Suspend { .. } | Manage::Enable { .. } => {
                    let suspend = matches!(input, Manage::Suspend { .. });
                    sqlx::query("UPDATE metadata.principals SET disabled=$2 WHERE id=$1")
                        .bind(id)
                        .bind(suspend)
                        .execute(&mut *tx)
                        .await?;
                    sqlx::query("UPDATE metadata.accounts SET code_hash=NULL,code_until=NULL WHERE principal_id=$1").bind(id).execute(&mut *tx).await?;
                    if suspend {
                        "account.suspended"
                    } else {
                        "account.enabled"
                    }
                }
                Manage::SetRole { role, .. } if role != Role::Owner => {
                    sqlx::query("UPDATE metadata.memberships SET role=$3 WHERE workspace_id=$1 AND principal_id=$2").bind(ws).bind(id).bind(role.as_str()).execute(&mut *tx).await?;
                    sqlx::query("UPDATE metadata.table_grants SET actions=array_remove(actions,'table_write') WHERE workspace_id=$1 AND principal_id=$2").bind(ws).bind(id).execute(&mut *tx).await?;
                    "account.role_changed"
                }
                Manage::SignOut { .. } => "account.revoked",
                _ => return Err(ServiceError::Forbidden),
            };
            (id, action)
        }
    };
    event(&mut tx, &actor, action, id, serde_json::json!({})).await?;
    tx.commit().await?;
    Ok(Receipt { code })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials() {
        assert!(username("a").is_err());
        assert_eq!(username("Alex_1").unwrap(), "alex_1");
        assert!(username("name@host").is_err());
        assert!(!strong("short"));
        let value = "a correct test phrase!";
        // Generated with argon2 0.5.3 and a fixed test salt before the upgrade.
        let previous = "$argon2id$v=19$m=19456,t=2,p=1$dGVzdC1sZWdhY3ktc2FsdA$acuEqVB8+i/4AvENtqG+DjiB8EndS4Snlmscg9s3YJw";
        assert!(matches_password(value, previous));
        assert!(!matches_password("invalid", previous));
        let hash = encode(value).unwrap();
        assert_ne!(hash, encode(value).unwrap());
        assert!(hash.starts_with("$argon2id$"));
        assert!(matches_password(value, &hash));
        assert!(!matches_password("invalid", &hash));
        assert!(strong(value));
    }
}

#[derive(Serialize, ToSchema, sqlx::FromRow)]
pub struct ActiveAccess {
    pub id: Uuid,
    pub label: String,
    pub person: String,
    pub browser: bool,
    pub current: bool,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub last_used_at: Option<chrono::DateTime<chrono::Utc>>,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct RevokeAccess {
    id: Uuid,
}

pub async fn active_access(pool: &PgPool, a: &Actor) -> ResultOf<Vec<ActiveAccess>> {
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, a).await?;
    let rows=sqlx::query_as("SELECT t.id,t.label,p.display_name AS person,t.session_seen IS NOT NULL AS browser,t.id=$4 AS current,t.created_at,
 least(t.expires_at,t.session_seen+interval '12 hours') AS expires_at,coalesce(t.session_seen,t.last_used_at) AS last_used_at
 FROM metadata.access_tokens t JOIN metadata.principals p ON t.principal_id=p.id
 WHERE t.workspace_id=$1 AND (t.principal_id=$2 OR $3) AND t.revoked_at IS NULL AND NOT p.disabled AND t.schedule_table IS NULL AND t.expires_at>clock_timestamp() AND (t.session_seen IS NULL OR t.session_seen>clock_timestamp()-interval '12 hours')
 ORDER BY t.created_at DESC").bind(actor.workspace_id.0).bind(actor.principal_id.0).bind(actor.role==Role::Owner).bind(actor.token_id.0).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(rows)
}
pub async fn end_access(pool: &PgPool, a: &Actor, input: RevokeAccess) -> ResultOf<()> {
    let mut tx = pool.begin().await?;
    let actor = locked_actor(&mut tx, a).await?;
    sqlx::query("UPDATE metadata.access_tokens SET revoked_at=clock_timestamp() WHERE workspace_id=$1 AND (principal_id=$2 OR $3) AND id=$4 AND id<>$5 AND schedule_table IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING id").bind(actor.workspace_id.0).bind(actor.principal_id.0).bind(actor.role==Role::Owner).bind(input.id).bind(actor.token_id.0).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Forbidden)?;
    event(
        &mut tx,
        &actor,
        "account.access_revoked",
        input.id,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
