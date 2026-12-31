use crate::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct Group {
    id: Uuid,
    name: String,
    members: Vec<Uuid>,
}
#[derive(Serialize, ToSchema)]
pub struct SavedView {
    pub id: Uuid,
    pub table_id: Uuid,
    pub name: String,
    pub fields: Vec<Uuid>,
}
#[derive(Serialize, ToSchema)]
pub struct Rule {
    table_id: Uuid,
    field_id: Option<Uuid>,
    view_id: Option<Uuid>,
    principal_id: Option<Uuid>,
    group_id: Option<Uuid>,
    level: i32,
}
#[derive(Serialize, ToSchema)]
pub struct Directory {
    groups: Vec<Group>,
    views: Vec<SavedView>,
    rules: Vec<Rule>,
}
#[derive(Deserialize, ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum AccessChange {
    Group {
        id: Option<Uuid>,
        name: String,
    },
    RemoveGroup {
        id: Uuid,
    },
    Member {
        group_id: Uuid,
        principal_id: Uuid,
        include: bool,
    },
    View {
        id: Option<Uuid>,
        table_id: Uuid,
        name: String,
        fields: Vec<Uuid>,
    },
    RemoveView {
        id: Uuid,
    },
    Rule {
        table_id: Uuid,
        principal_id: Option<Uuid>,
        group_id: Option<Uuid>,
        field_id: Option<Uuid>,
        view_id: Option<Uuid>,
        level: Option<i32>,
    },
}
type Tx<'a> = Transaction<'a, Postgres>;
type ResultOf<T> = Result<T, ServiceError>;

pub async fn lock(tx: &mut Tx<'_>, ws: WorkspaceId, write: bool) -> ResultOf<()> {
    let q = if write {
        "SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE"
    } else {
        "SELECT id FROM metadata.workspaces WHERE id=$1 FOR SHARE"
    };
    sqlx::query(q)
        .bind(ws.0)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(())
}
pub fn actions(level: Option<i32>) -> Vec<Action> {
    match level {
        Some(2) => vec![Action::TableRead, Action::TableWrite],
        Some(1) => vec![Action::TableRead],
        _ => vec![],
    }
}
async fn admin(tx: &mut Tx<'_>, a: &Actor, ws: WorkspaceId, write: bool) -> ResultOf<Actor> {
    let actor = locked_actor(tx, a).await?;
    require(&actor, ws, Action::WorkspaceManage)?;
    if !Action::ALL.iter().all(|x| actor.scopes.contains(x)) {
        return Err(ServiceError::Forbidden);
    }
    lock(tx, ws, write).await?;
    Ok(actor)
}
pub async fn directory(pool: &PgPool, a: &Actor, ws: WorkspaceId) -> ResultOf<Directory> {
    let mut tx = pool.begin().await?;
    admin(&mut tx, a, ws, false).await?;
    let groups=sqlx::query("SELECT id,name,ARRAY(SELECT principal_id FROM metadata.group_members WHERE group_id=g.id ORDER BY principal_id) AS members FROM metadata.access_groups g WHERE workspace_id=$1 ORDER BY name").bind(ws.0).fetch_all(&mut *tx).await?.into_iter().map(|r|Group{id:r.get("id"),name:r.get("name"),members:r.get("members")}).collect();
    let views=sqlx::query("SELECT id,name,table_id,fields FROM metadata.saved_views WHERE personal_id IS NULL AND workspace_id=$1 ORDER BY name").bind(ws.0).fetch_all(&mut *tx).await?.into_iter().map(|r|SavedView{id:r.get("id"),table_id:r.get("table_id"),name:r.get("name"),fields:r.get("fields")}).collect();
    let rules = sqlx::query("SELECT * FROM metadata.all_rules WHERE workspace_id=$1")
        .bind(ws.0)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| Rule {
            table_id: r.get("table_id"),
            principal_id: r.get("principal_id"),
            group_id: r.get("group_id"),
            field_id: r.get("field_id"),
            view_id: r.get("view_id"),
            level: r.get("level"),
        })
        .collect();
    Ok(Directory {
        groups,
        views,
        rules,
    })
}
async fn subject(tx: &mut Tx<'_>, ws: Uuid, p: Option<Uuid>, g: Option<Uuid>) -> ResultOf<()> {
    if let Some(id) = p {
        sqlx::query("SELECT p.id FROM metadata.principals p JOIN metadata.memberships m ON m.principal_id=p.id WHERE m.workspace_id=$1 AND p.id=$2 AND m.role<>'owner' AND p.kind='human' FOR SHARE").bind(ws).bind(id).fetch_optional(&mut **tx).await?.ok_or(ServiceError::NotFound)?;
    }
    if let Some(id) = g {
        sqlx::query("SELECT id FROM metadata.access_groups WHERE workspace_id=$1 AND id=$2")
            .bind(ws)
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?;
    }
    Ok(())
}
pub async fn change(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: AccessChange,
) -> ResultOf<()> {
    let mut tx = pool.begin().await?;
    let actor = admin(&mut tx, a, ws, true).await?;
    let w = ws.0;
    let (resource, kind, detail) = match input {
        AccessChange::Group { id, name } => {
            let name = validate_name(&name)?;
            let target = id.unwrap_or_else(Uuid::new_v4);
            let q = if id.is_some() {
                "UPDATE metadata.access_groups SET name=$3 WHERE workspace_id=$1 AND id=$2 RETURNING id"
            } else {
                "INSERT INTO metadata.access_groups(workspace_id,id,name) VALUES($1,$2,$3) RETURNING id"
            };
            sqlx::query(q)
                .bind(w)
                .bind(target)
                .bind(name)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(ServiceError::NotFound)?;
            (target, "group_saved", serde_json::json!({}))
        }
        AccessChange::Member {
            group_id,
            principal_id,
            include,
        } => {
            subject(&mut tx, w, Some(principal_id), Some(group_id)).await?;
            let q = if include {
                "INSERT INTO metadata.group_members VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM metadata.group_members WHERE workspace_id=$1 AND group_id=$2 AND principal_id=$3"
            };
            sqlx::query(q)
                .bind(w)
                .bind(group_id)
                .bind(principal_id)
                .execute(&mut *tx)
                .await?;
            (
                group_id,
                "membership",
                serde_json::json!({"principal_id":principal_id,"include":include}),
            )
        }
        AccessChange::RemoveGroup { id } | AccessChange::RemoveView { id } => {
            let (q, kind) = if matches!(input, AccessChange::RemoveGroup { .. }) {
                (
                    "DELETE FROM metadata.access_groups WHERE workspace_id=$1 AND id=$2 RETURNING id",
                    "group_removed",
                )
            } else {
                (
                    "DELETE FROM metadata.saved_views WHERE personal_id IS NULL AND workspace_id=$1 AND id=$2 RETURNING id",
                    "view_removed",
                )
            };
            sqlx::query(q)
                .bind(w)
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(ServiceError::NotFound)?;
            (id, kind, serde_json::json!({}))
        }
        AccessChange::View {
            id,
            table_id,
            name,
            fields,
        } => {
            if fields.is_empty() || fields.len() > 500 {
                return Err(ServiceError::InvalidInput);
            }
            let count:i64=sqlx::query_scalar("SELECT count(*) FROM metadata.catalog_fields f JOIN metadata.catalog_tables t ON t.id=f.table_id WHERE t.workspace_id=$1 AND t.id=$2 AND f.id=ANY($3)").bind(w).bind(table_id).bind(&fields).fetch_one(&mut *tx).await?;
            if count != fields.len() as i64 {
                return Err(ServiceError::InvalidInput);
            }
            let target = id.unwrap_or_else(Uuid::new_v4);
            let q = if id.is_some() {
                "UPDATE metadata.saved_views SET name=$4,fields=$5,version=version+1 WHERE personal_id IS NULL AND workspace_id=$1 AND id=$2 AND table_id=$3 RETURNING id"
            } else {
                "INSERT INTO metadata.saved_views(workspace_id,id,table_id,name,fields) VALUES($1,$2,$3,$4,$5) RETURNING id"
            };
            sqlx::query(q)
                .bind(w)
                .bind(target)
                .bind(table_id)
                .bind(validate_name(&name)?)
                .bind(&fields)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(ServiceError::NotFound)?;
            (
                target,
                "view_saved",
                serde_json::json!({"table_id":table_id,"fields":fields}),
            )
        }
        AccessChange::Rule {
            table_id,
            principal_id,
            group_id,
            field_id,
            view_id,
            level,
        } => {
            if principal_id.is_some() == group_id.is_some()
                || field_id.is_some() && view_id.is_some()
                || level.is_some_and(|n| !(0..=2).contains(&n))
            {
                return Err(ServiceError::InvalidInput);
            }
            subject(&mut tx, w, principal_id, group_id).await?;
            sqlx::query("SELECT id FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2 AND ($3::uuid IS NULL OR EXISTS(SELECT FROM metadata.catalog_fields WHERE table_id=$2 AND id=$3)) AND ($4::uuid IS NULL OR EXISTS(SELECT FROM metadata.saved_views WHERE personal_id IS NULL AND table_id=$2 AND id=$4))").bind(w).bind(table_id).bind(field_id).bind(view_id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
            if let Some(p) = principal_id
                && field_id.is_none()
                && view_id.is_none()
            {
                if level == Some(2) {
                    sqlx::query("SELECT principal_id FROM metadata.memberships WHERE workspace_id=$1 AND principal_id=$2 AND role='editor'").bind(w).bind(p).fetch_optional(&mut *tx).await?.ok_or(ServiceError::Forbidden)?;
                }
                sqlx::query("DELETE FROM metadata.table_grants WHERE workspace_id=$1 AND table_id=$2 AND principal_id=$3").bind(w).bind(table_id).bind(p).execute(&mut *tx).await?;
                if level.is_some() {
                    sqlx::query("INSERT INTO metadata.table_grants(workspace_id,table_id,principal_id,actions) VALUES($1,$2,$3,$4)").bind(w).bind(table_id).bind(p).bind(actions(level).iter().map(|x|x.as_str()).collect::<Vec<_>>()).execute(&mut *tx).await?;
                }
            } else {
                sqlx::query("DELETE FROM metadata.access_rules WHERE workspace_id=$1 AND table_id=$2 AND principal_id IS NOT DISTINCT FROM $3 AND group_id IS NOT DISTINCT FROM $4 AND field_id IS NOT DISTINCT FROM $5 AND view_id IS NOT DISTINCT FROM $6").bind(w).bind(table_id).bind(principal_id).bind(group_id).bind(field_id).bind(view_id).execute(&mut *tx).await?;
                if let Some(n) = level {
                    sqlx::query("INSERT INTO metadata.access_rules(workspace_id,table_id,principal_id,group_id,field_id,view_id,level) VALUES($1,$2,$3,$4,$5,$6,$7)").bind(w).bind(table_id).bind(principal_id).bind(group_id).bind(field_id).bind(view_id).bind(n).execute(&mut *tx).await?;
                }
            }
            (
                table_id,
                "rule",
                serde_json::json!({"principal_id":principal_id,"group_id":group_id,"field_id":field_id,"view_id":view_id,"level":level}),
            )
        }
    };
    sqlx::query("UPDATE metadata.workspaces SET access_version=access_version+1 WHERE id=$1")
        .bind(w)
        .execute(&mut *tx)
        .await?;
    event(&mut tx, &actor, &format!("access.{kind}"), resource, detail).await?;
    tx.commit().await?;
    Ok(())
}
