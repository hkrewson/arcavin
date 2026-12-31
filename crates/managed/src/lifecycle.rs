use crate::*;
use ServiceError::{Conflict, Forbidden, InvalidInput, NotFound};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
pub enum TableSetup {
    Blank,
    Import {
        names: Vec<String>,
        kinds: Vec<FieldKind>,
        rows: Vec<Vec<Option<String>>>,
    },
    Duplicate {
        source: TableId,
        version: i64,
        records: bool,
        settings: bool,
        views: bool,
    },
}

pub(crate) async fn initialize(
    cmd: &mut Command<'_>,
    ws: WorkspaceId,
    id: TableId,
    setup: TableSetup,
) -> Result<(), ServiceError> {
    authorize(&cmd.actor, ws)?;
    let mut specs = vec![];
    let mut data = vec![];
    let mut copy = None;
    match setup {
        TableSetup::Blank => specs.push(("Name".to_owned(), FieldKind::Text, vec![])),
        TableSetup::Import { names, kinds, rows } => {
            if names.is_empty()
                || names.len() != kinds.len()
                || rows.is_empty()
                || rows.len() > 200
                || rows.iter().any(|r| r.len() != names.len())
            {
                return Err(InvalidInput);
            }
            for (name, kind) in names.into_iter().zip(kinds) {
                if !matches!(kind, FieldKind::Text | FieldKind::Decimal | FieldKind::Date) {
                    return Err(InvalidInput);
                }
                specs.push((validate_name(&name)?, kind, vec![]));
            }
            data = rows;
        }
        TableSetup::Duplicate {
            source,
            version,
            records,
            settings,
            views,
        } => {
            let mut old =
                catalog::load_table(&mut cmd.tx, &cmd.actor, ws, source, Action::TableSchema)
                    .await?;
            if old.version != version {
                return Err(Conflict);
            }
            if old.restricted {
                return Err(Forbidden);
            }
            old.fields
                .retain(|f| !f.kind.related() && f.kind != FieldKind::Formula);
            for f in &old.fields {
                specs.push((f.name.clone(), f.kind, f.options.clone()))
            }
            copy = Some((old, records, settings, views));
        }
    }
    if specs.len() > 100 {
        return Err(InvalidInput);
    }
    if (!data.is_empty() || copy.as_ref().is_some_and(|x| x.1))
        && !cmd.actor.scopes.contains(&Action::TableWrite)
    {
        return Err(Forbidden);
    }
    let mut ids = vec![];
    for (position, (name, kind, options)) in specs.into_iter().enumerate() {
        catalog::validate_type(kind, &options)?;
        let field = FieldId::new();
        sqlx::query("INSERT INTO metadata.catalog_fields(id,table_id,name,kind,options,position) VALUES($1,$2,$3,$4,$5,$6)").bind(field.0).bind(id.0).bind(name).bind(kind.as_str()).bind(options).bind(position as i32).execute(&mut *cmd.tx).await?;
        sqlx::query("SELECT metadata.provision_managed_field($1)")
            .bind(field.0)
            .execute(&mut *cmd.tx)
            .await?;
        if let Some((old, _, true, _)) = &copy {
            let src = old.fields[position].id.0;
            sqlx::query("UPDATE metadata.catalog_fields f SET description=s.description,option_colors=s.option_colors,default_value=s.default_value FROM metadata.catalog_fields s WHERE f.id=$1 AND s.id=$2").bind(field.0).bind(src).execute(&mut *cmd.tx).await?;
            sqlx::query("SELECT metadata.set_field_validation($1,validation) FROM metadata.catalog_fields WHERE id=$2 AND validation IS NOT NULL").bind(field.0).bind(src).execute(&mut *cmd.tx).await?;
        }
        ids.push(field);
    }
    if !data.is_empty() {
        let table = catalog::calculation_table(&mut cmd.tx, id).await?;
        for row in data {
            let cells = ids
                .iter()
                .zip(row)
                .map(|(f, v)| (f.0.to_string(), serde_json::json!(v)))
                .collect();
            records::insert_record(&mut cmd.tx, &table, &cells).await?;
        }
    }
    if let Some((old, records, _, views)) = copy {
        if records {
            let mut dest = vec!["id".to_owned()];
            let mut src = vec!["gen_random_uuid()".to_owned()];
            for (f, new) in old.fields.iter().zip(&ids) {
                dest.push(column(*new));
                src.push(column(f.id))
            }
            let q = format!(
                "INSERT INTO {} ({}) SELECT {} FROM {} LIMIT 1001",
                physical(id),
                dest.join(","),
                src.join(","),
                physical(old.id)
            );
            if sqlx::query(sqlx::AssertSqlSafe(q))
                .execute(&mut *cmd.tx)
                .await?
                .rows_affected()
                > 1000
            {
                return Err(InvalidInput);
            }
        }
        if views {
            views::authorize(&cmd.actor, ws, false)?;
            let map = old
                .fields
                .iter()
                .zip(&ids)
                .map(|(a, b)| (a.id.0, b.0))
                .collect::<HashMap<_, _>>();
            let new = catalog::calculation_table(&mut cmd.tx, id).await?;
            let remap = |v: Uuid| map.get(&v).copied().ok_or(Conflict);
            let owner = cmd.actor.principal_id.0;
            let rows=sqlx::query("SELECT name,layout,display,display_field,description,personal_id FROM metadata.saved_views WHERE workspace_id=$1 AND table_id=$2 AND (personal_id IS NULL OR personal_id=$3) ORDER BY id LIMIT 101").bind(ws.0).bind(old.id.0).bind(owner).fetch_all(&mut *cmd.tx).await?;
            if rows.len() > 100 {
                return Err(InvalidInput);
            }
            for row in rows {
                let mut layout: layout::Layout =
                    serde_json::from_value(row.try_get("layout")?).map_err(|_| Conflict)?;
                for filter in &mut layout.filters {
                    filter.field = remap(filter.field)?
                }
                for sort in &mut layout.sorts {
                    sort.field = remap(sort.field)?
                }
                for hidden in &mut layout.hidden {
                    *hidden = remap(*hidden)?
                }
                layout.group = layout.group.map(remap).transpose()?;
                layout.compile(&new)?;
                if layout.hidden.len() >= ids.len() {
                    return Err(Conflict);
                }
                let field = row
                    .try_get::<Option<Uuid>, _>("display_field")?
                    .map(remap)
                    .transpose()?;
                let label = format!("{} · {}", new.name, row.try_get::<String, _>("name")?);
                sqlx::query("INSERT INTO metadata.saved_views(workspace_id,id,table_id,name,fields,layout,personal_id,description,display,display_field) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
 .bind(ws.0).bind(Uuid::new_v4()).bind(id.0).bind(validate_name(&label)?).bind(ids.iter().map(|f|f.0).collect::<Vec<_>>()).bind(serde_json::json!(layout)).bind(row.try_get::<Option<Uuid>,_>("personal_id")?).bind(row.try_get::<String,_>("description")?).bind(row.try_get::<String,_>("display")?).bind(field).execute(&mut *cmd.tx).await?;
            }
        }
    }
    Ok(())
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case", tag = "action", deny_unknown_fields)]
pub enum CatalogAction {
    Describe { description: String },
    Archive { destination: Option<DatasetId> },
    Restore,
    Purge { confirmation: String },
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CatalogEdit {
    pub request_id: Uuid,
    pub id: Uuid,
    pub dataset: bool,
    pub expected_version: i64,
    pub change: CatalogAction,
}
#[derive(Serialize, ToSchema)]
pub struct ArchivedItem {
    pub id: Uuid,
    pub name: String,
    pub dataset: bool,
    pub version: i64,
    pub parent: Option<String>,
    pub items: i64,
}

fn authorize(actor: &Actor, ws: WorkspaceId) -> Result<(), ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    if actor.role != Role::Owner
        || actor.table_ids.is_some()
        || ![Action::TableSchema, Action::TableRead]
            .iter()
            .all(|a| actor.scopes.contains(a))
    {
        return Err(Forbidden);
    }
    Ok(())
}
pub async fn archive(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<ArchivedItem>, ServiceError> {
    authorize(actor, ws)?;
    let rows=sqlx::query("SELECT d.id,d.name,true AS dataset,d.version,NULL::text AS parent,(SELECT count(*) FROM metadata.catalog_tables t WHERE t.dataset_id=d.id) AS items FROM metadata.datasets d WHERE workspace_id=$1 AND archived UNION ALL SELECT t.id,t.name,false,t.version,d.name,0 FROM metadata.catalog_tables t JOIN metadata.datasets d ON t.dataset_id=d.id WHERE t.workspace_id=$1 AND t.archived AND NOT d.archived ORDER BY name").bind(ws.0).fetch_all(pool).await?;
    rows.into_iter()
        .map(|r| {
            Ok(ArchivedItem {
                id: r.try_get("id")?,
                name: r.try_get("name")?,
                dataset: r.try_get("dataset")?,
                version: r.try_get("version")?,
                parent: r.try_get("parent")?,
                items: r.try_get("items")?,
            })
        })
        .collect()
}
pub async fn edit_catalog(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CatalogEdit,
) -> Result<Uuid, ServiceError> {
    let mut cmd =
        Command::begin(pool, actor, input.request_id, "catalog.edit", &(ws, &input)).await?;
    authorize(&cmd.actor, ws)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let id = input.id;
    let target = if input.dataset {
        "metadata.datasets"
    } else {
        "metadata.catalog_tables"
    };
    let q = format!(
        "SELECT name,version,archived FROM {target} WHERE workspace_id=$1 AND id=$2 {} FOR UPDATE",
        if input.dataset {
            ""
        } else {
            "AND storage_kind='managed'"
        }
    );
    let (name, version, archived): (String, i64, bool) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(ws.0)
        .bind(id)
        .fetch_optional(&mut *cmd.tx)
        .await?
        .ok_or(NotFound)?;
    if version != input.expected_version {
        return Err(Conflict);
    }
    let event = match input.change {
        CatalogAction::Describe { description } if !archived => {
            if description.chars().count() > 280 || description.contains('\0') {
                return Err(InvalidInput);
            }
            let q = format!("UPDATE {target} SET description=$1,version=version+1 WHERE id=$2");
            sqlx::query(sqlx::AssertSqlSafe(q))
                .bind(description.trim())
                .bind(id)
                .execute(&mut *cmd.tx)
                .await?;
            "catalog.described"
        }
        CatalogAction::Purge { confirmation } if archived && confirmation == name => {
            if !Action::ALL
                .iter()
                .all(|action| cmd.actor.scopes.contains(action))
            {
                return Err(Forbidden);
            }
            sqlx::query("SELECT metadata.purge_archived($1,$2,$3)")
                .bind(ws.0)
                .bind(id)
                .bind(input.dataset)
                .execute(&mut *cmd.tx)
                .await?;
            "catalog.deleted"
        }
        action => {
            let next = match action {
                CatalogAction::Restore if archived => false,
                CatalogAction::Archive { destination } if !archived => {
                    if input.dataset && id == ws.0 {
                        return Err(Conflict);
                    }
                    if let Some(dest) = destination {
                        if !input.dataset || dest.0 == id {
                            return Err(InvalidInput);
                        }
                        sqlx::query("SELECT id FROM metadata.datasets WHERE id=$1 AND workspace_id=$2 AND NOT archived FOR SHARE").bind(dest.0).bind(ws.0).fetch_optional(&mut *cmd.tx).await?.ok_or(Conflict)?;
                        let tables=sqlx::query_scalar::<_,Uuid>("SELECT id FROM metadata.catalog_tables WHERE dataset_id=$1 AND NOT archived ORDER BY id FOR UPDATE").bind(id).fetch_all(&mut *cmd.tx).await?;
                        let blocked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM metadata.catalog_fields f JOIN metadata.formula_variable_dependencies d ON d.field_id=f.id JOIN metadata.variables v ON v.id=d.variable_id WHERE f.table_id=ANY($1) AND v.scope='dataset')").bind(&tables).fetch_one(&mut *cmd.tx).await?;
                        if blocked {
                            return Err(Conflict);
                        }
                        sqlx::query("UPDATE metadata.catalog_tables SET dataset_id=$1,version=version+1 WHERE id=ANY($2)").bind(dest.0).bind(&tables).execute(&mut *cmd.tx).await?;
                    }
                    true
                }
                _ => return Err(Conflict),
            };
            let q = format!("UPDATE {target} SET archived=$1,version=version+1 WHERE id=$2");
            sqlx::query(sqlx::AssertSqlSafe(q))
                .bind(next)
                .bind(id)
                .execute(&mut *cmd.tx)
                .await?;
            if next {
                "catalog.archived"
            } else {
                "catalog.restored"
            }
        }
    };
    cmd.finish(id, event, id, serde_json::json!({"dataset":input.dataset}))
        .await
}
