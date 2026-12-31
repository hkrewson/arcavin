use crate::*;

pub(crate) async fn load_table(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    action: Action,
) -> Result<ManagedTable, ServiceError> {
    load_scoped(tx, actor, ws, id, action, None).await
}
pub(crate) async fn load_scoped(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    action: Action,
    view: Option<Uuid>,
) -> Result<ManagedTable, ServiceError> {
    if actor.workspace_id != ws {
        return Err(ServiceError::NotFound);
    }
    arcavin_metadata::access::lock(tx, ws, false).await?;
    // Schema changes take an exclusive catalog lock; row operations share it. DDL and values cannot race.
    let row=if action==Action::TableSchema {
  sqlx::query("SELECT name,version,dataset_id FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2 AND storage_kind='managed' FOR UPDATE").bind(ws.0).bind(id.0).fetch_optional(&mut **tx).await?
 }else{
  sqlx::query("SELECT name,version,dataset_id FROM metadata.catalog_tables WHERE workspace_id=$1 AND id=$2 AND storage_kind='managed' FOR SHARE").bind(ws.0).bind(id.0).fetch_optional(&mut **tx).await?
 }.ok_or(ServiceError::NotFound)?;
    let rules =
        sqlx::query("SELECT field_id,view_id,level FROM metadata.acl_for($1,$2) WHERE table_id=$3")
            .bind(ws.0)
            .bind(actor.principal_id.0)
            .bind(id.0)
            .fetch_all(&mut **tx)
            .await?;
    let rule = |field: Option<Uuid>, v: Option<Uuid>| {
        rules
            .iter()
            .find(|r| {
                r.get::<Option<Uuid>, _>("field_id") == field
                    && r.get::<Option<Uuid>, _>("view_id") == v
            })
            .map(|r| r.get::<i32, _>("level"))
    };
    let base = rule(None, None);
    let private = if let Some(id_view) = view {
        let owner:Option<Uuid>=sqlx::query_scalar("SELECT personal_id FROM metadata.saved_views WHERE id=$1 AND workspace_id=$2 AND table_id=$3")
            .bind(id_view).bind(ws.0).bind(id.0).fetch_optional(&mut **tx).await?.ok_or(ServiceError::NotFound)?;
        if owner.is_some_and(|p| p != actor.principal_id.0) {
            return Err(ServiceError::NotFound);
        }
        owner.is_some()
    } else {
        false
    };
    let level = if view.is_some() && !private {
        rule(None, view).map(|n| n.min(base.unwrap_or(2)))
    } else {
        base
    };
    let grants = arcavin_metadata::access::actions(level);
    if !arcavin_policy::allows(actor, ws, Some(id), &grants, Action::TableRead) {
        return Err(ServiceError::NotFound);
    }
    if !arcavin_policy::allows(actor, ws, Some(id), &grants, action) {
        return Err(ServiceError::Forbidden);
    }
    let mut table = hydrate(tx, ws, id, row).await?;
    let projection = if let Some(view) = view {
        Some(
            sqlx::query_scalar::<_, Vec<Uuid>>(
                "SELECT fields FROM metadata.saved_views WHERE id=$1 AND table_id=$2",
            )
            .bind(view)
            .bind(id.0)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)?,
        )
    } else {
        None
    };
    if actor.role != Role::Owner || view.is_some() || actor.table_ids.is_some() {
        let editable = arcavin_policy::allows(actor, ws, Some(id), &grants, Action::TableWrite);
        let total = table.fields.len();
        table.fields.retain_mut(|f| {
            let field_level = if actor.role == Role::Owner {
                2
            } else {
                rule(Some(f.id.0), None).unwrap_or(2)
            };
            f.read_only = f.kind.related() || field_level < 2 || !editable;
            field_level > 0 && projection.as_ref().is_none_or(|ids| ids.contains(&f.id.0))
        });
        related::restrict(tx, actor, &mut table).await?;
        // A derived field is visible only with its entire dependency chain.
        loop {
            let visible: std::collections::HashSet<_> = table.fields.iter().map(|f| f.id).collect();
            table.fields.retain(|f| {
                f.formula.as_ref().is_none_or(|expr| {
                    expr.field_dependencies
                        .iter()
                        .all(|dep| visible.contains(dep))
                })
            });
            if table.fields.len() == visible.len() {
                break;
            }
        }
        if action == Action::TableSchema && total != table.fields.len() {
            return Err(ServiceError::Forbidden);
        }
        table.restricted = view.is_some()
            || table.fields.len() != total
            || table
                .fields
                .iter()
                .any(|f| f.read_only && !f.kind.related());
    }
    collaborators(tx, &mut table).await?;
    Ok(table)
}

async fn collaborators(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
) -> Result<(), ServiceError> {
    if !table
        .fields
        .iter()
        .any(|f| f.kind == FieldKind::Collaborator)
    {
        return Ok(());
    }
    let people:Vec<(Uuid,String)>=sqlx::query_as("SELECT p.id,p.display_name FROM metadata.memberships m JOIN metadata.principals p ON m.principal_id=p.id WHERE m.workspace_id=$1 AND p.kind='human' AND NOT p.disabled")
        .bind(table.workspace_id.0).fetch_all(&mut **tx).await?;
    for field in table
        .fields
        .iter_mut()
        .filter(|f| f.kind == FieldKind::Collaborator)
    {
        field.collaborators = people.iter().cloned().collect();
    }
    Ok(())
}
// Worker-only entry: no user command accepts this path. Snapshot transactions avoid
// holding catalog locks while doing arithmetic; publication checks the generation.
pub(crate) async fn calculation_table(
    tx: &mut Transaction<'_, Postgres>,
    id: TableId,
) -> Result<ManagedTable, ServiceError> {
    let row=sqlx::query("SELECT workspace_id,name,version,dataset_id FROM metadata.catalog_tables WHERE id=$1 AND storage_kind='managed'").bind(id.0).fetch_one(&mut **tx).await?;
    let ws = WorkspaceId(row.try_get("workspace_id")?);
    hydrate(tx, ws, id, row).await
}
async fn hydrate(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    id: TableId,
    row: sqlx::postgres::PgRow,
) -> Result<ManagedTable, ServiceError> {
    let fields=sqlx::query("SELECT id,name,kind,options,description,option_colors,version,source_column,validation,default_value FROM metadata.catalog_fields WHERE table_id=$1 ORDER BY position").bind(id.0).fetch_all(&mut **tx).await?;
    let fields = fields
        .iter()
        .map(|r| {
            Ok(FieldView {
                description: r.try_get("description")?,
                option_colors: r.try_get("option_colors")?,
                default_value: r.try_get("default_value")?,
                validation: r
                    .try_get::<Option<sqlx::types::Json<FieldRules>>, _>("validation")?
                    .map(|v| v.0),
                related: None,
                collaborators: Default::default(),
                read_only: false,
                source_column: r.try_get("source_column")?,
                id: FieldId(r.try_get("id")?),
                name: r.try_get("name")?,
                kind: serde_json::from_value(serde_json::Value::String(r.try_get("kind")?))
                    .map_err(|_| ServiceError::Unavailable)?,
                options: r.try_get("options")?,
                version: r.try_get("version")?,
                formula: None,
            })
        })
        .collect::<Result<Vec<_>, ServiceError>>()?;
    let mut table = ManagedTable {
        restricted: false,
        mirror: sync::info(tx, id).await?,
        id,
        workspace_id: ws,
        name: row.try_get("name")?,
        version: row.try_get("version")?,
        fields,
        dataset_id: DatasetId(row.try_get("dataset_id")?),
    };
    related::attach(tx, &mut table).await?;
    formulas::attach(tx, &mut table).await?;
    Ok(table)
}
pub async fn get_table(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<ManagedTable, ServiceError> {
    let mut tx = pool.begin().await?;
    let table = load_table(&mut tx, actor, ws, id, Action::TableRead).await?;
    tx.commit().await?;
    Ok(table)
}
pub async fn create_table(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: CreateTable,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd =
        Command::begin(pool, actor, input.request_id, "table.create", &(ws, &input)).await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
    if !cmd.actor.scopes.contains(&Action::TableSchema)
        || !cmd.actor.scopes.contains(&Action::TableRead)
    {
        return Err(ServiceError::Forbidden);
    }
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    let name = validate_name(&input.name)?;
    sqlx::query("SELECT id FROM metadata.workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws.0)
        .fetch_one(&mut *cmd.tx)
        .await?;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM metadata.catalog_tables WHERE workspace_id=$1")
            .bind(ws.0)
            .fetch_one(&mut *cmd.tx)
            .await?;
    if count >= 1000 {
        return Err(ServiceError::InvalidInput);
    }
    let dataset_id = input.dataset_id.unwrap_or(DatasetId(ws.0));
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM metadata.datasets WHERE workspace_id=$1 AND id=$2 AND NOT archived FOR SHARE)",
    )
    .bind(ws.0)
    .bind(dataset_id.0)
    .fetch_one(&mut *cmd.tx)
    .await?;
    if !exists {
        return Err(ServiceError::NotFound);
    }
    let id = TableId::new();
    sqlx::query("INSERT INTO metadata.catalog_tables(id,workspace_id,name,storage_kind,dataset_id) VALUES($1,$2,$3,'managed',$4)").bind(id.0).bind(ws.0).bind(&name).bind(dataset_id.0).execute(&mut *cmd.tx).await?;
    sqlx::query("SELECT metadata.provision_managed_table($1)")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    if let Some(setup) = input.setup {
        lifecycle::initialize(&mut cmd, ws, id, setup).await?;
    }
    let result = calculation_table(&mut cmd.tx, id).await?;
    cmd.finish(result, "table.created", id.0, serde_json::json!({}))
        .await
}
pub async fn add_field(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: CreateField,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "field.create",
        &(ws, id, &input),
    )
    .await?;
    let mut table = load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    if input.expected_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let field_id = insert_field(&mut cmd, &mut table, input).await?;
    cmd.finish(
        table,
        "field.created",
        field_id.0,
        serde_json::json!({"table_id":id}),
    )
    .await
}
pub(crate) async fn insert_field(
    cmd: &mut Command<'_>,
    table: &mut ManagedTable,
    input: CreateField,
) -> Result<FieldId, ServiceError> {
    let id = table.id;
    if table.fields.len() >= 100 {
        return Err(ServiceError::InvalidInput);
    }
    let name = validate_name(&input.name)?;
    validate_type(input.kind, &input.options)?;
    if input.kind.related() != input.related.is_some() {
        return Err(ServiceError::InvalidInput);
    }
    let field = FieldView {
        description: Default::default(),
        option_colors: vec![],
        default_value: None,
        validation: None,
        related: None,
        collaborators: Default::default(),
        read_only: false,
        source_column: None,
        id: FieldId::new(),
        name,
        kind: input.kind,
        options: input.options,
        version: 1,
        formula: None,
    };
    sqlx::query("INSERT INTO metadata.catalog_fields(id,table_id,name,kind,options,position) VALUES($1,$2,$3,$4,$5,$6)")
  .bind(field.id.0).bind(id.0).bind(&field.name).bind(field.kind.as_str()).bind(&field.options).bind(table.fields.len() as i32).execute(&mut *cmd.tx).await?;
    if let Some(spec) = input.related {
        related::register(&mut cmd.tx, &cmd.actor, table, &field, spec).await?;
    } else {
        sqlx::query("SELECT metadata.provision_managed_field($1)")
            .bind(field.id.0)
            .execute(&mut *cmd.tx)
            .await?;
    }
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.version += 1;
    let field_id = field.id;
    if let Some(src) = input.copy_values_from {
        if cmd.actor.role != Role::Owner
            || cmd.actor.table_ids.is_some()
            || !cmd.actor.scopes.contains(&Action::TableWrite)
        {
            return Err(ServiceError::Forbidden);
        }
        let source = table
            .fields
            .iter()
            .find(|f| f.id == src)
            .ok_or(ServiceError::NotFound)?;
        if source.kind != field.kind
            || source.options != field.options
            || source.kind.related()
            || source.kind == FieldKind::Attachment
            || source.read_only
        {
            return Err(ServiceError::InvalidInput);
        }
        let q = format!(
            "UPDATE {} SET {}={},revision=revision+1 WHERE {} IS NOT NULL",
            physical(id),
            column(field_id),
            column(src),
            column(src)
        );
        sqlx::query(sqlx::AssertSqlSafe(q))
            .execute(&mut *cmd.tx)
            .await?;
    }
    table.fields.push(field);
    related::attach(&mut cmd.tx, table).await?;
    collaborators(&mut cmd.tx, table).await?;
    configure(
        &mut cmd.tx,
        table,
        field_id,
        input.description,
        input.option_colors,
        input.settings,
    )
    .await?;
    place(&mut cmd.tx, table, field_id, input.position).await?;
    Ok(field_id)
}
pub async fn rename_table(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: Rename,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "schema.rename",
        &(ws, id, None::<FieldId>, &input),
    )
    .await?;
    let mut table = load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    if table.version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    table.name = validate_name(&input.name)?;
    sqlx::query("UPDATE metadata.catalog_tables SET name=$1,version=version+1 WHERE id=$2")
        .bind(&table.name)
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.version += 1;
    cmd.finish(
        table,
        "table.renamed",
        id.0,
        serde_json::json!({"table_id":id}),
    )
    .await
}

pub(crate) fn validate_type(kind: FieldKind, options: &[String]) -> Result<(), ServiceError> {
    if kind == FieldKind::Formula {
        return Err(ServiceError::InvalidInput);
    }
    if kind == FieldKind::Currency {
        if options.len() != 1
            || options[0].len() != 3
            || !options[0].bytes().all(|b| b.is_ascii_uppercase())
        {
            return Err(ServiceError::InvalidInput);
        }
    } else if matches!(kind, FieldKind::SingleSelect | FieldKind::MultiSelect) {
        if options.is_empty() || options.len() > 50 {
            return Err(ServiceError::InvalidInput);
        }
        let mut seen = std::collections::HashSet::new();
        for option in options {
            if validate_name(option)? != *option || !seen.insert(option) {
                return Err(ServiceError::InvalidInput);
            }
        }
    } else if !options.is_empty() {
        return Err(ServiceError::InvalidInput);
    }
    Ok(())
}

pub(crate) async fn place(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
    field: FieldId,
    position: Option<usize>,
) -> Result<(), ServiceError> {
    let Some(to) = position else { return Ok(()) };
    if to >= table.fields.len() {
        return Err(ServiceError::InvalidInput);
    }
    let from = table
        .fields
        .iter()
        .position(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    if from == to {
        return Ok(());
    }
    let moving = table.fields.remove(from);
    table.fields.insert(to, moving);
    let ids = table.fields.iter().map(|f| f.id.0).collect::<Vec<_>>();
    // Vacate the unique positions before assigning the new dense order.
    sqlx::query("UPDATE metadata.catalog_fields SET position=position+$2 WHERE table_id=$1")
        .bind(table.id.0)
        .bind(ids.len() as i32)
        .execute(&mut **tx)
        .await?;
    sqlx::query(
        "UPDATE metadata.catalog_fields f SET position=(p.ordinality-1)::int
        FROM unnest($2::uuid[]) WITH ORDINALITY p(id,ordinality) WHERE f.table_id=$1 AND f.id=p.id",
    )
    .bind(table.id.0)
    .bind(ids)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn rename_field(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    field: FieldId,
    input: UpdateField,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "schema.rename",
        &(ws, id, Some(field), &input),
    )
    .await?;
    let mut table = load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if let Some(result) = cmd.replay().await? {
        return Ok(result);
    }
    if table.version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    let f = table
        .fields
        .iter_mut()
        .find(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    let name = validate_name(&input.name)?;
    let kind = input.kind.unwrap_or(f.kind);
    let options = input.options.unwrap_or_else(|| {
        if kind == f.kind {
            f.options.clone()
        } else {
            vec![]
        }
    });
    let converted = kind != f.kind || options != f.options;
    if converted {
        if f.validation.is_some() || f.default_value.is_some() {
            return Err(ServiceError::Conflict);
        }
        if f.source_column.is_some()
            || f.kind == FieldKind::Formula
            || kind.related()
            || f.kind.related()
        {
            return Err(ServiceError::Forbidden);
        }
        validate_type(kind, &options)?;
        sqlx::query("SELECT metadata.convert_field($1,$2,$3)")
            .bind(field.0)
            .bind(kind.as_str())
            .bind(&options)
            .execute(&mut *cmd.tx)
            .await?;
        f.collaborators.clear();
        f.option_colors.clear();
        f.kind = kind;
        f.options = options;
    }
    sqlx::query(
        "UPDATE metadata.catalog_fields SET name=$1,version=version+1 WHERE table_id=$2 AND id=$3",
    )
    .bind(&name)
    .bind(id.0)
    .bind(field.0)
    .execute(&mut *cmd.tx)
    .await?;
    f.name = name;
    f.version += 1;
    configure(
        &mut cmd.tx,
        &mut table,
        field,
        input.description,
        input.option_colors,
        input.settings,
    )
    .await?;
    place(&mut cmd.tx, &mut table, field, input.position).await?;
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.version += 1;
    formulas::attach(&mut cmd.tx, &mut table).await?;
    collaborators(&mut cmd.tx, &mut table).await?;
    if input.preview == Some(true) {
        cmd.tx.rollback().await?;
        return Ok(table);
    }
    let event = if converted {
        "field.converted"
    } else if input.position.is_some() {
        "field.moved"
    } else {
        "field.renamed"
    };
    cmd.finish(
        table,
        event,
        field.0,
        serde_json::json!({"table_id":id,"position":input.position,"kind":kind}),
    )
    .await
}

async fn configure(
    tx: &mut Transaction<'_, Postgres>,
    table: &mut ManagedTable,
    id: FieldId,
    description: Option<String>,
    colors: Option<Vec<String>>,
    settings: Option<FieldSettings>,
) -> Result<(), ServiceError> {
    let index = table
        .fields
        .iter()
        .position(|f| f.id == id)
        .ok_or(ServiceError::NotFound)?;
    let f = &mut table.fields[index];
    if let Some(text) = description {
        if text.chars().count() > 280 || text.contains('\0') {
            return Err(ServiceError::InvalidInput);
        }
        f.description = text;
    }
    if let Some(colors) = colors {
        if !colors.is_empty()
            && (!matches!(f.kind, FieldKind::SingleSelect | FieldKind::MultiSelect)
                || colors.len() != f.options.len()
                || colors.iter().any(|c| {
                    c.len() != 7
                        || !c.starts_with('#')
                        || !c.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
                }))
        {
            return Err(ServiceError::InvalidInput);
        }
        f.option_colors = colors;
    }
    sqlx::query("UPDATE metadata.catalog_fields SET description=$1,option_colors=$2 WHERE id=$3")
        .bind(&f.description)
        .bind(&f.option_colors)
        .bind(id.0)
        .execute(&mut **tx)
        .await?;
    if let Some(config) = settings {
        if config.default_value.is_some()
            && (table.mirror.is_some() || f.kind == FieldKind::Attachment)
        {
            return Err(ServiceError::Forbidden);
        }
        f.default_value = config
            .default_value
            .as_ref()
            .map(|v| values::validate(f, v))
            .transpose()?;
        let report = validation::inspect(tx, table, id, table.version, &config.rules).await?;
        if report.invalid > 0 {
            return Err(ServiceError::Conflict);
        }
        let f = &mut table.fields[index];
        let rules = (config.rules != FieldRules::default()).then_some(config.rules);
        sqlx::query("UPDATE metadata.catalog_fields SET default_value=$1 WHERE id=$2")
            .bind(&f.default_value)
            .bind(id.0)
            .execute(&mut **tx)
            .await?;
        if rules != f.validation {
            sqlx::query("SELECT metadata.set_field_validation($1,$2)")
                .bind(id.0)
                .bind(rules.as_ref().map(sqlx::types::Json))
                .execute(&mut **tx)
                .await?;
            f.validation = rules;
            f.version += 1;
        }
    }
    Ok(())
}

pub async fn remove_field(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    field: FieldId,
    input: RemoveField,
) -> Result<ManagedTable, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "field.delete",
        &(ws, id, field, &input),
    )
    .await?;
    let mut table = load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableSchema).await?;
    if cmd.actor.role != Role::Owner
        || cmd.actor.table_ids.is_some()
        || !cmd.actor.scopes.contains(&Action::TableWrite)
    {
        return Err(ServiceError::Forbidden);
    }
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    if input.expected_version != table.version {
        return Err(ServiceError::Conflict);
    }
    let f = table
        .fields
        .iter()
        .find(|f| f.id == field)
        .ok_or(ServiceError::NotFound)?;
    if f.source_column.is_some()
        || f.kind == FieldKind::Formula
        || (f.read_only && !f.kind.related())
    {
        return Err(ServiceError::Forbidden);
    }
    sqlx::query(if f.kind.related() {
        "SELECT metadata.remove_related_field($1,$2)"
    } else {
        "SELECT metadata.remove_local_field($1,$2)"
    })
    .bind(field.0)
    .bind(id.0)
    .execute(&mut *cmd.tx)
    .await?;
    sqlx::query("UPDATE metadata.catalog_tables SET version=version+1 WHERE id=$1")
        .bind(id.0)
        .execute(&mut *cmd.tx)
        .await?;
    table.fields.retain(|f| f.id != field);
    table.version += 1;
    cmd.finish(
        table,
        "field.deleted",
        field.0,
        serde_json::json!({"table_id":id}),
    )
    .await
}
