use super::*;
use ServiceError::{Conflict, Forbidden, InvalidInput};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ConnectionField {
    pub children: bool,
    pub name: String,
    pub kind: FieldKind,
    pub target_field: Option<FieldId>,
    pub operation: Option<related::Aggregate>,
    pub position: Option<usize>,
    pub description: Option<String>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ConnectionPlan {
    pub request_id: Uuid,
    pub parent_table: TableId,
    pub child_table: TableId,
    pub name: String,
    pub description: String,
    pub child_field: Option<FieldId>,
    pub expected_parent_version: i64,
    pub expected_child_version: i64,
    pub fields: Vec<ConnectionField>,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum RelationshipChange {
    Edit {
        name: String,
        description: String,
    },
    Remove {
        confirmation: String,
        fields: Vec<Uuid>,
        links: i64,
    },
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ManageRelationship {
    pub request_id: Uuid,
    pub id: Uuid,
    pub expected_version: i64,
    pub change: RelationshipChange,
}

pub(super) async fn count_links(
    tx: &mut Transaction<'_, Postgres>,
    r: &Relationship,
) -> Result<i64, ServiceError> {
    let q = if let (Some(pk), Some(fk)) = (r.mirror_parent_field, r.mirror_child_field) {
        format!(
            "SELECT count(*) FROM {} pairs",
            mirror_pairs(r.parent_table, r.child_table, pk, fk)
        )
    } else if let Some(f) = r.child_field {
        format!(
            "SELECT count(*) FROM {} WHERE {} IS NOT NULL",
            physical(r.child_table),
            column(f)
        )
    } else {
        return Ok(sqlx::query_scalar(
            "SELECT count(*) FROM metadata.platform_links WHERE relationship_id=$1",
        )
        .bind(r.id)
        .fetch_one(&mut **tx)
        .await?);
    };
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(q))
        .fetch_one(&mut **tx)
        .await?)
}

async fn automatic(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    t: &ManagedTable,
    exclude: Option<Uuid>,
) -> Result<Uuid, ServiceError> {
    if let Some(id)=sqlx::query_scalar("SELECT id FROM metadata.occurrences WHERE workspace_id=$1 AND table_id=$2 AND id IS DISTINCT FROM $3 ORDER BY (name=$4) DESC,id LIMIT 1")
 .bind(ws.0).bind(t.id.0).bind(exclude).bind(&t.name).fetch_optional(&mut *cmd.tx).await?{return Ok(id)}
    let n: i32 =
        sqlx::query_scalar("SELECT count(*)::int FROM metadata.occurrences WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if n >= 1000 {
        return Err(InvalidInput);
    }
    let id = Uuid::new_v4();
    let name=sqlx::query_scalar::<_,String>("SELECT candidate FROM (SELECT CASE WHEN i=1 THEN $1 ELSE left($1,112)||' ('||i||')' END AS candidate,i FROM generate_series(1,1001)i) s WHERE NOT EXISTS(SELECT FROM metadata.occurrences WHERE workspace_id=$2 AND name=candidate) ORDER BY i LIMIT 1").bind(&t.name).bind(ws.0).fetch_one(&mut *cmd.tx).await?;
    sqlx::query("INSERT INTO metadata.occurrences(id,workspace_id,table_id,name,x,y) VALUES($1,$2,$3,$4,$5,$6)").bind(id).bind(ws.0).bind(t.id.0).bind(name).bind((n%2)*430+30).bind((n/2)*190+30).execute(&mut *cmd.tx).await?;
    Ok(id)
}
fn description(value: &str) -> Result<&str, ServiceError> {
    if value.chars().count() > 280 || value.contains('\0') {
        return Err(InvalidInput);
    }
    Ok(value.trim())
}
async fn start(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    plan: &ConnectionPlan,
) -> Result<(Command<'static>, CreateRelationship), ServiceError> {
    validate_name(&plan.name)?;
    description(&plan.description)?;
    if plan.fields.len() > 2 || !a.scopes.contains(&Action::TableRead) {
        return Err(InvalidInput);
    }
    let mut cmd = Command::begin(
        pool,
        a,
        plan.request_id,
        "relationship.connect",
        &(ws, plan),
    )
    .await?;
    let (p, c) = tables(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        plan.parent_table,
        plan.child_table,
        Action::TableSchema,
        Action::TableSchema,
    )
    .await?;
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('relationships:' || $1::uuid::text,0))",
    )
    .bind(ws.0)
    .execute(&mut *cmd.tx)
    .await?;
    let parent_occurrence = automatic(&mut cmd, ws, &p, None).await?;
    let child_occurrence = automatic(&mut cmd, ws, &c, Some(parent_occurrence)).await?;
    Ok((
        cmd,
        CreateRelationship {
            request_id: plan.request_id,
            name: plan.name.clone(),
            parent_occurrence,
            child_occurrence,
            kind: if plan.child_field.is_some() {
                RelationshipKind::Native
            } else {
                RelationshipKind::Platform
            },
            child_field: plan.child_field,
            expected_parent_version: plan.expected_parent_version,
            expected_child_version: plan.expected_child_version,
        },
    ))
}
pub async fn review_connection(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    plan: ConnectionPlan,
) -> Result<RelationshipReview, ServiceError> {
    let (mut cmd, input) = start(pool, a, ws, &plan).await?;
    let (_, _, review) = prepare(&mut cmd.tx, &cmd.actor, ws, &input).await?;
    cmd.tx.rollback().await?;
    Ok(review)
}
pub async fn connect_tables(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    plan: ConnectionPlan,
) -> Result<Relationship, ServiceError> {
    let (mut cmd, input) = start(pool, a, ws, &plan).await?;
    if let Some(old) = cmd.replay().await? {
        return Ok(old);
    }
    let (p, c, review) = prepare(&mut cmd.tx, &cmd.actor, ws, &input).await?;
    apply(cmd, ws, input, p, c, review, Some(plan)).await
}
pub(super) async fn finish_plan(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    r: &mut Relationship,
    plan: ConnectionPlan,
) -> Result<(), ServiceError> {
    r.description = description(&plan.description)?.into();
    sqlx::query("UPDATE metadata.relationships SET description=$1 WHERE id=$2")
        .bind(&r.description)
        .bind(r.id)
        .execute(&mut *cmd.tx)
        .await?;
    for f in plan.fields {
        if !f.kind.related() {
            return Err(InvalidInput);
        }
        let id = if f.children {
            r.parent_table
        } else {
            r.child_table
        };
        let mut t =
            catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
        let input = CreateField {
            request_id: plan.request_id,
            expected_version: t.version,
            name: f.name,
            kind: f.kind,
            options: vec![],
            position: f.position,
            description: f.description,
            option_colors: None,
            settings: None,
            copy_values_from: None,
            related: Some(related::RelatedSpec {
                relationship_id: r.id,
                children: f.children,
                target_field: f.target_field,
                operation: f.operation,
            }),
        };
        let field = catalog::insert_field(cmd, &mut t, input).await?;
        arcavin_metadata::event(
            &mut cmd.tx,
            &cmd.actor,
            "field.created",
            field.0,
            json!({"table_id":id}),
        )
        .await?;
    }
    Ok(())
}
pub async fn manage_relationship(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: ManageRelationship,
) -> Result<Uuid, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "relationship.manage",
        &(ws, &input),
    )
    .await?;
    if cmd.actor.role != Role::Owner
        || cmd.actor.table_ids.is_some()
        || !Action::ALL.iter().all(|v| cmd.actor.scopes.contains(v))
    {
        return Err(Forbidden);
    }
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    if let Some(old) = cmd.replay().await? {
        return Ok(old);
    }
    let id = input.id;
    let old = get_relationship(&mut cmd.tx, ws, id).await?;
    if old.mirror_child_field.is_some() || old.mirror_parent_field.is_some() {
        return Err(Forbidden);
    }
    let (p, c) = tables(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        old.parent_table,
        old.child_table,
        Action::TableSchema,
        Action::TableSchema,
    )
    .await?;
    let r = get_relationship(&mut cmd.tx, ws, id).await?;
    if r.version != input.expected_version {
        return Err(Conflict);
    }
    let event = match input.change {
        RelationshipChange::Edit {
            name,
            description: value,
        } => {
            sqlx::query("UPDATE metadata.relationships SET name=$1,description=$2,version=version+1 WHERE id=$3 AND version=$4").bind(validate_name(&name)?).bind(description(&value)?).bind(id).bind(r.version).execute(&mut *cmd.tx).await?;
            "relationship.updated"
        }
        RelationshipChange::Remove {
            confirmation,
            mut fields,
            links,
        } => {
            fields.sort();
            let actual=sqlx::query_scalar::<_,Uuid>("SELECT field_id FROM metadata.related_fields WHERE relationship_id=$1 ORDER BY field_id").bind(id).fetch_all(&mut *cmd.tx).await?;
            if confirmation != r.name
                || fields != actual
                || links != count_links(&mut cmd.tx, &r).await?
            {
                return Err(Conflict);
            }
            for field in fields {
                let table = if p.fields.iter().any(|f| f.id.0 == field) {
                    p.id
                } else {
                    c.id
                };
                sqlx::query("SELECT metadata.remove_related_field($1,$2)")
                    .bind(field)
                    .bind(table.0)
                    .execute(&mut *cmd.tx)
                    .await?;
                arcavin_metadata::event(
                    &mut cmd.tx,
                    &cmd.actor,
                    "field.deleted",
                    field,
                    json!({"table_id":table}),
                )
                .await?;
            }
            sqlx::query("SELECT metadata.disconnect_relationship($1,$2)")
                .bind(id)
                .bind(ws.0)
                .execute(&mut *cmd.tx)
                .await?;
            "relationship.deleted"
        }
    };
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id IN ($1,$2)")
        .bind(p.id.0)
        .bind(c.id.0)
        .execute(&mut *cmd.tx)
        .await?;
    cmd.finish(
        id,
        event,
        id,
        json!({"parent_table":p.id,"child_table":c.id}),
    )
    .await
}
