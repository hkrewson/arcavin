//! Versioned appearance preferences and isolated theme catalogs.
mod validation;
use crate::{ServiceError, event, locked_actor, require};
use arcavin_domain::Action;
use arcavin_policy::Actor;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use std::sync::LazyLock;
use utoipa::ToSchema;
use uuid::Uuid;
type ResultOf<T> = Result<T, ServiceError>;
type Tx<'a> = Transaction<'a, Postgres>;
const CLASSIC: &str = "arcavin-classic";
fn builtins() -> &'static [Value] {
    static DATA: LazyLock<Vec<Value>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../../../contracts/themes-v1.json"))
            .expect("bundled theme definitions")
    });
    &DATA
}
#[derive(Serialize, ToSchema)]
pub struct Theme {
    pub definition: Value,
    pub version: i64,
    pub scope: String,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ThemeWrite {
    pub definition: Value,
    pub expected_version: i64,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ThemeVersion {
    pub expected_version: i64,
}
#[derive(Serialize, ToSchema)]
pub struct Validation {
    warnings: Vec<String>,
}
#[derive(Serialize, Deserialize, ToSchema, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct Appearance {
    theme_id: Option<String>,
    mode: Option<String>,
    density: Option<String>,
}
#[derive(Serialize, ToSchema, Default)]
pub struct Layer {
    version: i64,
    values: Appearance,
}
#[derive(Serialize, ToSchema)]
pub struct Preferences {
    installation: Layer,
    workspace: Layer,
    personal: Layer,
    effective: Appearance,
}
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AppearanceWrite {
    pub expected_version: i64,
    pub values: Appearance,
}

async fn begin<'a>(pool: &'a PgPool, actor: &Actor, write: bool) -> ResultOf<(Tx<'a>, Actor)> {
    let mut tx = pool.begin().await?;
    // Serialize rare catalog edits with changes to references and defaults.
    if write {
        sqlx::query("SELECT pg_advisory_xact_lock(72908319)")
            .execute(&mut *tx)
            .await?;
    }
    let a = locked_actor(&mut tx, actor).await?;
    require(&a, a.workspace_id, Action::WorkspaceRead)?;
    let authorized: bool = sqlx::query_scalar(
        "SELECT p.kind='human' AND (t.session_seen IS NOT NULL OR $2) FROM
        metadata.access_tokens t JOIN metadata.principals p ON p.id=t.principal_id WHERE
        t.id=$1",
    )
    .bind(a.token_id.0)
    .bind(require(&a, a.workspace_id, Action::WorkspaceManage).is_ok())
    .fetch_one(&mut *tx)
    .await?;
    if !authorized || a.table_ids.is_some() {
        return Err(ServiceError::Forbidden);
    }
    Ok((tx, a))
}
async fn catalog(tx: &mut Tx<'_>, a: &Actor) -> ResultOf<Vec<Theme>> {
    let mut items: Vec<_> = builtins()
        .iter()
        .map(|doc| Theme {
            definition: doc.clone(),
            version: 0,
            scope: "builtin".into(),
        })
        .collect();
    let rows = sqlx::query(
        "SELECT definition, version, principal_id IS NULL AS shared FROM metadata.themes
        WHERE workspace_id=$1 AND (principal_id=$2 OR principal_id IS NULL) ORDER BY
        theme_id",
    )
    .bind(a.workspace_id.0)
    .bind(a.principal_id.0)
    .fetch_all(&mut **tx)
    .await?;
    for row in rows {
        items.push(Theme {
            definition: row.try_get("definition")?,
            version: row.try_get("version")?,
            scope: if row.try_get("shared")? {
                "workspace"
            } else {
                "personal"
            }
            .into(),
        });
    }
    Ok(items)
}
pub async fn list(pool: &PgPool, a: &Actor) -> ResultOf<Vec<Theme>> {
    let (mut tx, a) = begin(pool, a, false).await?;
    catalog(&mut tx, &a).await
}
fn owner(a: &Actor, id: &str) -> ResultOf<Option<Uuid>> {
    if id.starts_with("arcavin-") {
        return Err(ServiceError::Forbidden);
    }
    if id.starts_with("shared-") {
        require(a, a.workspace_id, Action::WorkspaceManage)?;
        Ok(None)
    } else {
        Ok(Some(a.principal_id.0))
    }
}
pub async fn history(pool: &PgPool, a: &Actor, id: &str) -> ResultOf<Vec<Theme>> {
    let (mut tx, a) = begin(pool, a, false).await?;
    let user = owner(&a, id)?;
    let rows = sqlx::query(
        "SELECT definition, version FROM metadata.theme_history WHERE workspace_id=$1 AND
        principal_id IS NOT DISTINCT FROM $2 AND theme_id=$3 ORDER BY version DESC LIMIT
        20",
    )
    .bind(a.workspace_id.0)
    .bind(user)
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Theme {
                version: r.try_get("version")?,
                definition: r.try_get("definition")?,
                scope: if user.is_none() {
                    "workspace"
                } else {
                    "personal"
                }
                .into(),
            })
        })
        .collect()
}
pub async fn validate(pool: &PgPool, a: &Actor, doc: Value) -> ResultOf<Validation> {
    let id = validation::validate(&doc)?.to_owned();
    let mut items = list(pool, a).await?;
    items.retain(|t| t.definition["id"] != id);
    items.push(Theme {
        definition: doc,
        version: 0,
        scope: "draft".into(),
    });
    let warnings = validation::inspect(&items, &id)?;
    for t in &items {
        if t.version > 0 {
            validation::inspect(
                &items,
                t.definition["id"]
                    .as_str()
                    .ok_or(ServiceError::InvalidInput)?,
            )?;
        }
    }
    Ok(Validation { warnings })
}
pub async fn change(
    pool: &PgPool,
    a: &Actor,
    id: &str,
    version: i64,
    doc: Option<Value>,
) -> ResultOf<Option<Theme>> {
    let (mut tx, a) = begin(pool, a, true).await?;
    let principal = owner(&a, id)?;
    let ws = a.workspace_id.0;
    let mut items = catalog(&mut tx, &a).await?;
    let existing = items.iter().position(|t| t.definition["id"] == id);
    match existing {
        Some(i) if items[i].version != version => return Err(ServiceError::Conflict),
        None if version != 0 || doc.is_none() => return Err(ServiceError::NotFound),
        _ => {}
    }
    let scope = if principal.is_some() {
        "personal"
    } else {
        "workspace"
    };
    if let Some(i) = existing {
        items.remove(i);
        sqlx::query(
            "INSERT INTO metadata.theme_history(workspace_id, principal_id, theme_id, version,
        definition) SELECT workspace_id, principal_id, theme_id, version, definition FROM
        metadata.themes WHERE version=$1 AND workspace_id=$2 AND principal_id IS NOT
        DISTINCT FROM $3 AND theme_id=$4",
        )
        .bind(version)
        .bind(ws)
        .bind(principal)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    let result = if let Some(definition) = doc {
        if validation::validate(&definition)? != id {
            return Err(ServiceError::InvalidInput);
        }
        if items.iter().filter(|t| t.scope == scope).count() >= 64 {
            return Err(ServiceError::Conflict);
        }
        items.push(Theme {
            definition,
            version: 0,
            scope: scope.into(),
        });
        for item in items.iter().filter(|t| t.scope == scope) {
            validation::inspect(
                &items,
                item.definition["id"]
                    .as_str()
                    .ok_or(ServiceError::InvalidInput)?,
            )?;
        }
        let mut item = items.pop().ok_or(ServiceError::Unavailable)?;
        item.version = sqlx::query_scalar(
            "INSERT INTO metadata.themes(workspace_id, principal_id, theme_id, definition)
        VALUES($1, $2, $3, $4) ON CONFLICT(workspace_id, principal_id, theme_id) DO UPDATE
        SET definition=excluded.definition, version=excluded.version RETURNING version",
        )
        .bind(ws)
        .bind(principal)
        .bind(id)
        .bind(&item.definition)
        .fetch_one(&mut *tx)
        .await?;
        Some(item)
    } else {
        let used: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT FROM metadata.appearance WHERE workspace_id=$1 AND
        theme_id=$2 AND ($3::uuid IS NULL OR principal_id=$3))",
        )
        .bind(ws)
        .bind(id)
        .bind(principal)
        .fetch_one(&mut *tx)
        .await?;
        if used || items.iter().any(|t| t.definition["extends"] == id) {
            return Err(ServiceError::Conflict);
        }
        sqlx::query(
            "DELETE FROM metadata.themes WHERE workspace_id=$1 AND principal_id IS NOT DISTINCT
        FROM $2 AND theme_id=$3",
        )
        .bind(ws)
        .bind(principal)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        None
    };
    event(
        &mut tx,
        &a,
        if result.is_some() {
            "theme.saved"
        } else {
            "theme.deleted"
        },
        principal.unwrap_or(ws),
        json!({"scope":scope}),
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

async fn preferences(tx: &mut Tx<'_>, a: &Actor) -> ResultOf<Preferences> {
    let mut prefs = Preferences {
        installation: Layer::default(),
        workspace: Layer::default(),
        personal: Layer::default(),
        effective: Appearance {
            theme_id: Some(CLASSIC.into()),
            mode: Some("system".into()),
            density: Some("compact".into()),
        },
    };
    let rows = sqlx::query(
        "SELECT * FROM metadata.appearance WHERE workspace_id IS NULL OR (workspace_id=$1
        AND (principal_id IS NULL OR principal_id=$2))",
    )
    .bind(a.workspace_id.0)
    .bind(a.principal_id.0)
    .fetch_all(&mut **tx)
    .await?;
    for r in rows {
        let layer = Layer {
            version: r.try_get("version")?,
            values: Appearance {
                theme_id: r.try_get("theme_id")?,
                mode: r.try_get("mode")?,
                density: r.try_get("density")?,
            },
        };
        if r.try_get::<Option<Uuid>, _>("workspace_id")?.is_none() {
            prefs.installation = layer
        } else if r.try_get::<Option<Uuid>, _>("principal_id")?.is_none() {
            prefs.workspace = layer
        } else {
            prefs.personal = layer
        }
    }
    for l in [&prefs.installation, &prefs.workspace, &prefs.personal] {
        if l.values.theme_id.is_some() {
            prefs.effective.theme_id.clone_from(&l.values.theme_id)
        }
        if l.values.mode.is_some() {
            prefs.effective.mode.clone_from(&l.values.mode)
        }
        if l.values.density.is_some() {
            prefs.effective.density.clone_from(&l.values.density)
        }
    }
    Ok(prefs)
}
pub async fn read(pool: &PgPool, a: &Actor) -> ResultOf<Preferences> {
    let (mut tx, a) = begin(pool, a, false).await?;
    preferences(&mut tx, &a).await
}
pub async fn save(
    pool: &PgPool,
    a: &Actor,
    scope: &str,
    input: AppearanceWrite,
) -> ResultOf<Preferences> {
    let (mut tx, a) = begin(pool, a, true).await?;
    let current = preferences(&mut tx, &a).await?;
    let ws = a.workspace_id.0;
    if scope != "personal" {
        require(&a, a.workspace_id, Action::WorkspaceManage)?;
    }
    let (workspace, principal, version) = match scope {
        "personal" => (Some(ws), Some(a.principal_id.0), current.personal.version),
        "workspace" => (Some(ws), None, current.workspace.version),
        "installation" => {
            let sole: bool = sqlx::query_scalar(
                "SELECT count(*)=1 FROM metadata.memberships m JOIN metadata.principals p ON
        p.id=m.principal_id WHERE m.role='owner' AND p.kind='human' AND NOT p.disabled",
            )
            .fetch_one(&mut *tx)
            .await?;
            if !sole {
                return Err(ServiceError::Forbidden);
            }
            (None, None, current.installation.version)
        }
        _ => return Err(ServiceError::InvalidInput),
    };
    if version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    let v = input.values;
    if !matches!(v.mode.as_deref(), None | Some("light" | "dark" | "system"))
        || !matches!(
            v.density.as_deref(),
            None | Some("compact" | "standard" | "comfortable")
        )
    {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(id) = &v.theme_id {
        let items = catalog(&mut tx, &a).await?;
        if !items.iter().any(|t| {
            t.definition["id"] == *id
                && (t.scope == "builtin"
                    || scope == "personal"
                    || scope == "workspace" && t.scope == "workspace")
        }) {
            return Err(ServiceError::InvalidInput);
        }
    }
    sqlx::query(
        "INSERT INTO metadata.appearance(workspace_id, principal_id, theme_id, mode,
        density) VALUES($1, $2, $3, $4, $5) ON CONFLICT(workspace_id, principal_id) DO
        UPDATE SET theme_id=excluded.theme_id, mode=excluded.mode,
        density=excluded.density, version=excluded.version",
    )
    .bind(workspace)
    .bind(principal)
    .bind(v.theme_id)
    .bind(v.mode)
    .bind(v.density)
    .execute(&mut *tx)
    .await?;
    event(
        &mut tx,
        &a,
        "appearance.saved",
        principal.unwrap_or(ws),
        json!({"scope":scope}),
    )
    .await?;
    let result = preferences(&mut tx, &a).await?;
    tx.commit().await?;
    Ok(result)
}
