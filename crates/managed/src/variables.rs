use crate::*;
use serde_json::Value;
pub(crate) async fn visible_variables(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
) -> Result<Vec<VariableView>, ServiceError> {
    let rows=sqlx::query("SELECT id,name,scope,kind,value,version,table_id,dataset_id FROM metadata.variables WHERE workspace_id=$1 AND (scope='global' OR table_id=$2 OR dataset_id=$3) ORDER BY scope,name,id")
  .bind(table.workspace_id.0).bind(table.id.0).bind(table.dataset_id.0).fetch_all(&mut **tx).await?;
    rows.iter()
        .map(|r| {
            Ok(VariableView {
                id: VariableId(r.try_get("id")?),
                name: r.try_get("name")?,
                scope: serde_json::from_value(Value::String(r.try_get("scope")?))
                    .map_err(|_| ServiceError::Unavailable)?,
                kind: serde_json::from_value(Value::String(r.try_get("kind")?))
                    .map_err(|_| ServiceError::Unavailable)?,
                value: r.try_get("value")?,
                version: r.try_get("version")?,
                table_id: r.try_get::<Option<Uuid>, _>("table_id")?.map(TableId),
                dataset_id: r.try_get::<Option<Uuid>, _>("dataset_id")?.map(DatasetId),
            })
        })
        .collect()
}
pub async fn list_variables(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<Vec<VariableView>, ServiceError> {
    let mut tx = pool.begin().await?;
    let table = catalog::load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    let vars = visible_variables(&mut tx, &table).await?;
    tx.commit().await?;
    Ok(vars)
}
fn validate_value(kind: VariableKind, value: Value) -> Result<Value, ServiceError> {
    if value.is_null() {
        return Ok(value);
    }
    match kind {
        VariableKind::Decimal => Ok(Value::String(values::decimal(
            value.as_str().ok_or(ServiceError::InvalidInput)?,
        )?)),
        VariableKind::Boolean => Ok(Value::Bool(
            value.as_bool().ok_or(ServiceError::InvalidInput)?,
        )),
        VariableKind::Text => {
            let s = value.as_str().ok_or(ServiceError::InvalidInput)?;
            if s.chars().count() > 10000 || s.contains('\0') {
                return Err(ServiceError::InvalidInput);
            }
            Ok(value)
        }
    }
}
fn authorize(actor: &Actor, ws: WorkspaceId, scope: VariableScope) -> Result<(), ServiceError> {
    if scope != VariableScope::Table {
        arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    }
    Ok(())
}
pub async fn create_variable(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: CreateVariable,
) -> Result<VariableView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "variable.create",
        &(ws, id, &input),
    )
    .await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    authorize(&cmd.actor, ws, input.scope)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let name = validate_name(&input.name)?;
    let value = validate_value(input.kind, input.value)?;
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .fetch_one(&mut *cmd.tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.variables WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if count >= 1000 {
        return Err(ServiceError::InvalidInput);
    }
    let variable = VariableView {
        id: VariableId::new(),
        name,
        scope: input.scope,
        kind: input.kind,
        value,
        version: 1,
        table_id: if input.scope == VariableScope::Table {
            Some(id)
        } else {
            None
        },
        dataset_id: if input.scope == VariableScope::Dataset {
            Some(table.dataset_id)
        } else {
            None
        },
    };
    sqlx::query("INSERT INTO metadata.variables(id,workspace_id,scope,table_id,dataset_id,name,kind,value) VALUES($1,$2,$3,$4,$5,$6,$7,$8)").bind(variable.id.0).bind(ws.0).bind(variable.scope.as_str()).bind(variable.table_id.map(|v|v.0)).bind(variable.dataset_id.map(|v|v.0)).bind(&variable.name).bind(variable.kind.as_str()).bind(&variable.value).execute(&mut *cmd.tx).await?;
    let resource = variable.id.0;
    cmd.finish(
        variable,
        "variable.created",
        resource,
        serde_json::json!({"table_id":id,"version":1}),
    )
    .await
}
pub async fn update_variable(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    var: VariableId,
    input: UpdateVariable,
) -> Result<VariableView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "variable.update",
        &(ws, id, var, &input),
    )
    .await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    let mut variable = visible_variables(&mut cmd.tx, &table)
        .await?
        .into_iter()
        .find(|v| v.id == var)
        .ok_or(ServiceError::NotFound)?;
    authorize(&cmd.actor, ws, variable.scope)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    variable.name = validate_name(&input.name)?;
    variable.value = validate_value(variable.kind, input.value)?;
    let row=sqlx::query("UPDATE metadata.variables SET name=$1,value=$2,version=version+1 WHERE id=$3 AND version=$4 RETURNING version").bind(&variable.name).bind(&variable.value).bind(var.0).bind(input.expected_version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
    variable.version = row.try_get("version")?;
    let version = variable.version;
    cmd.finish(
        variable,
        "variable.changed",
        var.0,
        serde_json::json!({"table_id":id,"version":version}),
    )
    .await
}
pub async fn list_datasets(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<DatasetView>, ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceManage)?;
    let rows = sqlx::query(
        "SELECT id,name,version,description FROM metadata.datasets WHERE workspace_id=$1 AND NOT archived ORDER BY name",
    )
    .bind(ws.0)
    .fetch_all(pool)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(DatasetView {
                description: r.try_get("description")?,
                version: r.try_get("version")?,
                id: DatasetId(r.try_get("id")?),
                name: r.try_get("name")?,
            })
        })
        .collect()
}
pub async fn create_dataset(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CreateDataset,
) -> Result<DatasetView, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "dataset.create",
        &(ws, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let name = validate_name(&input.name)?;
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .fetch_one(&mut *cmd.tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.datasets WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if count >= 100 {
        return Err(ServiceError::InvalidInput);
    }
    let id = DatasetId::new();
    sqlx::query("INSERT INTO metadata.datasets(id,workspace_id,name) VALUES($1,$2,$3)")
        .bind(id.0)
        .bind(ws.0)
        .bind(&name)
        .execute(&mut *cmd.tx)
        .await?;
    cmd.finish(
        DatasetView {
            description: Some(String::new()),
            id,
            name,
            version: 1,
        },
        "dataset.created",
        id.0,
        serde_json::json!({}),
    )
    .await
}
