// Saved views expose an explicit column projection. They never authorize raw table routes.
use crate::*;
use layout::Layout;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use utoipa::ToSchema;
#[derive(Serialize, Deserialize, ToSchema)]
pub struct ViewName {
    #[serde(default)]
    pub version: i64,
    #[serde(default)]
    pub personal: bool,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub display: String,
    #[serde(default)]
    pub display_field: Option<Uuid>,
    #[serde(default)]
    pub table_id: Option<TableId>,
    pub id: Uuid,
    pub name: String,
}
#[derive(Serialize, ToSchema)]
pub struct ViewPage {
    pub freshness: interfaces::SourceFreshness,
    pub table_version: i64,
    pub table_id: TableId,
    pub version: i64,
    pub layout: Layout,
    pub defaults: BTreeMap<String, Value>,
    pub can_create: bool,
    pub needs_repair: bool,
    pub fields: Vec<FieldView>,
    pub page: RecordPage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub board: Option<board::BoardPage>,
    pub board_layouts: BoardLayouts,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calendar: Option<calendar::CalendarPage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeline: Option<timeline::TimelinePage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reports: Option<ReportLibrary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summaries: Option<summaries::ViewSummaries>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grouped: Option<summaries::GroupedMeasures>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub report_parents: Vec<report_parents::ReportParent>,
}

pub async fn list(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
) -> Result<Vec<ViewName>, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceRead)?;
    if !a.scopes.contains(&Action::TableRead) {
        return Ok(vec![]);
    }
    let rows = sqlx::query(
        "WITH acl AS (SELECT * FROM metadata.acl_for($1,$2))
 SELECT v.id,v.name,v.table_id,v.version,v.description,v.display,v.display_field,v.personal_id IS NOT NULL AS personal FROM metadata.saved_views v
 LEFT JOIN acl r ON r.view_id=v.id
 LEFT JOIN acl t ON t.table_id=v.table_id AND t.view_id IS NULL AND t.field_id IS NULL
 WHERE v.workspace_id=$1 AND EXISTS(SELECT FROM metadata.catalog_tables ct JOIN metadata.datasets ds ON ds.id=ct.dataset_id WHERE ct.id=v.table_id AND NOT ct.archived AND NOT ds.archived) AND ((v.personal_id IS NULL AND ($3 OR (r.level>0 AND coalesce(t.level,2)>0))) OR (v.personal_id=$2 AND ($3 OR t.level>0)))
 AND ($4::uuid[] IS NULL OR v.table_id=ANY($4)) ORDER BY v.name",
    )
    .bind(ws.0)
    .bind(a.principal_id.0)
    .bind(a.role == Role::Owner)
    .bind(
        a.table_ids
            .as_ref()
            .map(|ids| ids.iter().map(|id| id.0).collect::<Vec<_>>()),
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .iter()
        .map(|r| ViewName {
            id: r.get("id"),
            table_id: Some(TableId(r.get("table_id"))),
            name: r.get("name"),
            description: r.get("description"),
            display: r.get("display"),
            display_field: r.get("display_field"),
            personal: r.get("personal"),
            version: r.get("version"),
        })
        .collect())
}
pub(crate) async fn target(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
) -> Result<TableId, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceRead)?;
    sqlx::query_scalar("SELECT table_id FROM metadata.saved_views WHERE workspace_id=$1 AND id=$2")
        .bind(ws.0)
        .bind(view)
        .fetch_optional(pool)
        .await?
        .map(TableId)
        .ok_or(ServiceError::NotFound)
}
pub async fn open(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: RecordQuery,
) -> Result<ViewPage, ServiceError> {
    query_view(
        pool,
        a,
        ws,
        view,
        ViewQuery {
            after: input.after,
            limit: input.limit,
            ..Default::default()
        },
    )
    .await
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ViewQuery {
    pub publication: Option<Uuid>,
    pub publication_version: Option<i64>,
    #[serde(skip)]
    pub filters: Vec<layout::LinkedFilter>,
    pub after: Option<Uuid>,
    pub limit: Option<u32>,
    pub board: Option<Uuid>,
    pub pages: Option<String>,
    pub calendar: Option<Uuid>,
    pub start: Option<String>,
    pub days: Option<u32>,
    pub day: Option<u32>,
    pub agenda: Option<u32>,
    pub timeline: Option<Uuid>,
    pub dependency: Option<Uuid>,
    pub finish: Option<Uuid>,
    pub timeline_group: Option<Uuid>,
    pub timeline_page: Option<u32>,
    pub issues: Option<bool>,
    pub summaries: Option<bool>,
    pub drill: Option<String>,
    pub drill_field: Option<Uuid>,
    pub measured: Option<bool>,
    pub period: Option<Period>,
    pub periods: Option<u32>,
    pub time_zone: Option<String>,
    pub group_by: Option<Uuid>,
    pub parent_relationship: Option<Uuid>,
    pub measure: Option<Uuid>,
}
pub async fn query_view(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    mut q: ViewQuery,
) -> Result<ViewPage, ServiceError> {
    let input = RecordQuery {
        after: q.after,
        limit: q.limit,
    };
    let series = match (q.period.take(), q.periods, q.time_zone.take()) {
        (None, None, None) => None,
        (Some(period), Some(periods), time_zone)
            if q.group_by.is_some() && q.parent_relationship.is_none() =>
        {
            Some(TimeSeries {
                period,
                periods,
                time_zone,
            })
        }
        _ => return Err(ServiceError::InvalidInput),
    };
    let axis = q.board;
    let displays = [axis, q.calendar, q.timeline].into_iter().flatten().count();
    if q.drill.is_some() {
        if displays > 0
            || q.drill_field.is_some() == q.group_by.is_some()
            || q.summaries == Some(true)
            || (q.measured.is_some() && q.measure.is_none())
        {
            return Err(ServiceError::InvalidInput);
        }
    } else if q.drill_field.is_some() || q.measured.is_some() {
        return Err(ServiceError::InvalidInput);
    }
    if ((q.measure.is_some() || q.parent_relationship.is_some()) && q.group_by.is_none())
        || displays > 1
        || (displays > 0 && (input.after.is_some() || input.limit.is_some()))
        || (axis.is_none() && q.pages.is_some())
        || (q.calendar.is_none() && (q.day.is_some() || q.agenda.is_some()))
        || (q.timeline.is_none()
            && (q.dependency.is_some()
                || q.finish.is_some()
                || q.timeline_group.is_some()
                || q.timeline_page.is_some()
                || q.issues.is_some()))
        || (q.timeline.is_none() && q.calendar.is_none() && (q.start.is_some() || q.days.is_some()))
    {
        return Err(ServiceError::InvalidInput);
    }
    let mut timeline = None;
    let mut calendar = None;
    let mut board = None;
    let id = target(pool, a, ws, view).await?;
    let limit = input.limit.unwrap_or(100);
    if !(1..=200).contains(&limit) {
        return Err(ServiceError::InvalidInput);
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    let locked;
    let a = if q.publication.is_some() {
        locked = arcavin_metadata::locked_actor(&mut tx, a).await?;
        &locked
    } else {
        a
    };
    let mut table = catalog::load_scoped(&mut tx, a, ws, id, Action::TableRead, Some(view)).await?;
    if table.fields.is_empty() {
        return Err(ServiceError::Forbidden);
    }
    let (mut layout, version) = definition(&mut tx, &table, view).await?;
    if [
        axis,
        q.calendar,
        q.timeline,
        q.finish,
        q.timeline_group,
        q.group_by,
        q.drill_field,
        q.measure,
    ]
    .into_iter()
    .flatten()
    .any(|id| layout.hidden.contains(&id))
    {
        return Err(ServiceError::Forbidden);
    }
    let board_layouts = board_layout::read(&mut tx, a, ws, &table, view, &layout).await?;
    let mut summaries = None;
    let mut reports = None;
    let mut grouped = None;
    let mut report_parents = Vec::new();
    match (q.publication, q.publication_version) {
        (Some(id), Some(version)) => {
            let visible = table
                .fields
                .iter()
                .map(|f| f.id.0)
                .filter(|id| !layout.hidden.contains(id))
                .collect();
            interfaces::PublicationRef { id, version }
                .resolve(&mut tx, a, view, &table, &visible)
                .await?;
        }
        (None, None) => {}
        _ => return Err(ServiceError::InvalidInput),
    }
    let hidden = layout.hidden.clone();
    if layout.hidden.len() == table.fields.len() {
        layout.hidden.clear();
    }
    let (page, defaults, can_create, needs_repair) = match layout.compile(&table) {
        Ok(mut plan) => {
            plan.narrow(&table, &hidden, &q.filters)?;
            let parent = if q.summaries == Some(true) || q.parent_relationship.is_some() {
                let (choices, selected) = report_parents::discover(
                    &mut tx,
                    a,
                    &table,
                    &hidden,
                    q.parent_relationship,
                    q.group_by,
                )
                .await?;
                report_parents = choices;
                selected
            } else {
                None
            };
            if let Some(group) = q.group_by {
                grouped = Some(
                    plan.grouped(&mut tx, &table, group, q.measure, parent.as_ref(), series)
                        .await?,
                );
            }
            if q.summaries == Some(true) {
                reports =
                    Some(reports::read(&mut tx, a, &table, view, &hidden, &report_parents).await?);
                summaries = Some(plan.summaries(&mut tx, &table, &hidden).await?);
            }
            let page = if let Some(mark) = &q.drill {
                if let Some(report) = &grouped {
                    plan.drill_group(
                        &table,
                        report,
                        parent.as_ref(),
                        mark,
                        q.measured.unwrap_or(false),
                    )?;
                } else {
                    plan.drill_summary(
                        &table,
                        q.drill_field.ok_or(ServiceError::InvalidInput)?,
                        mark,
                    )?;
                }
                let mut page = plan.page(&mut tx, &table, input, limit).await?;
                for row in &mut page.records {
                    for id in &hidden {
                        let key = id.to_string();
                        row.values.remove(&key);
                        row.formula_errors.remove(&key);
                        row.formula_revisions.remove(&key);
                    }
                }
                page
            } else if let Some(field) = q.timeline {
                let (rows, mut summary) = plan.timeline(&mut tx, &table, field, &q).await?;
                summary.dependencies = plan.dependencies(&mut tx, a, &table, &layout, &q).await?;
                timeline = Some(summary);
                rows
            } else if let Some(field) = q.calendar {
                let (rows, summary) = plan.calendar(&mut tx, &table, field, &q).await?;
                calendar = Some(summary);
                rows
            } else if let Some(field) = axis {
                let (rows, summary) = plan.board(&mut tx, &table, field, q.pages).await?;
                board = Some(summary);
                rows
            } else if q.filters.is_empty()
                && layout.filters.is_empty()
                && layout.group.is_none()
                && layout.sorts.is_empty()
            {
                records::page(&mut tx, &table, input.after, limit).await?
            } else {
                plan.page(&mut tx, &table, input, limit).await?
            };
            if q.drill.is_some() {
                table.fields.retain(|field| !hidden.contains(&field.id.0));
                (page, BTreeMap::new(), false, false)
            } else {
                (page, plan.defaults, plan.creatable, false)
            }
        }
        Err(_) if q.drill.is_some() || !q.filters.is_empty() => {
            return Err(ServiceError::Forbidden);
        }
        Err(_) if a.role == Role::Owner => {
            layout = Layout::default();
            (
                RecordPage {
                    records: vec![],
                    next_cursor: None,
                },
                BTreeMap::new(),
                false,
                true,
            )
        }
        Err(_) => return Err(ServiceError::Forbidden),
    };
    Ok(ViewPage {
        freshness: interfaces::SourceFreshness::from_table(&table),
        reports,
        report_parents,
        grouped,
        summaries,
        board_layouts,
        timeline,
        calendar,
        table_version: table.version,
        table_id: id,
        version,
        layout,
        defaults,
        can_create,
        needs_repair,
        fields: table.fields,
        page,
        board,
    })
}
pub async fn edit(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    record: RecordId,
    input: UpdateRecord,
) -> Result<RecordView, ServiceError> {
    let id = target(pool, a, ws, view).await?;
    records::scoped_update(pool, a, ws, id, record, input, Some(view)).await
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveView {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub personal: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_field: Option<Uuid>,
    pub request_id: Uuid,
    pub table_id: TableId,
    pub id: Option<Uuid>,
    pub expected_version: i64,
    pub name: String,
    pub layout: Layout,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ViewCreate {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub values: BTreeMap<String, Value>,
}

pub async fn save(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    input: SaveView,
) -> Result<ViewName, ServiceError> {
    let mut cmd = Command::begin(pool, a, input.request_id, "view.save", &(ws, &input)).await?;
    let personal = input.personal.unwrap_or(false);
    authorize(&cmd.actor, ws, personal)?;
    arcavin_metadata::access::lock(&mut cmd.tx, ws, true).await?;
    let table = catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        input.table_id,
        Action::TableRead,
        input.id,
    )
    .await?;
    if let Some(out) = cmd.replay().await? {
        return Ok(out);
    }
    let old = if let Some(id) = input.id {
        let old=sqlx::query("SELECT personal_id,description,display,display_field FROM metadata.saved_views WHERE id=$1 AND version=$2").bind(id).bind(input.expected_version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
        if old.get::<Option<Uuid>, _>("personal_id").is_some() != personal {
            authorize(&cmd.actor, ws, false)?;
            check_dependencies(&mut cmd, id).await?;
            if sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS (SELECT FROM metadata.access_rules WHERE view_id=$1)",
            )
            .bind(id)
            .fetch_one(&mut *cmd.tx)
            .await?
            {
                return Err(ServiceError::Conflict);
            }
        }
        Some(old)
    } else {
        None
    };
    let description = input
        .description
        .or_else(|| old.as_ref().map(|r| r.get("description")))
        .unwrap_or_default();
    if description.chars().count() > 280 || description.contains('\0') {
        return Err(ServiceError::InvalidInput);
    }
    let field = if input.display.is_none() {
        old.as_ref().and_then(|r| r.get("display_field"))
    } else {
        input.display_field
    };
    let display = input
        .display
        .or_else(|| old.as_ref().map(|r| r.get("display")))
        .unwrap_or_else(|| "grid".into());
    let axis = table
        .fields
        .iter()
        .find(|f| Some(f.id.0) == field && !input.layout.hidden.contains(&f.id.0));
    let valid = match display.as_str() {
        "grid" | "gallery" => field.is_none(),
        "board" => {
            axis.is_some_and(|f| matches!(f.kind, FieldKind::SingleSelect | FieldKind::Checkbox))
        }
        "calendar" | "timeline" => axis.is_some_and(|f| f.kind == FieldKind::Date),
        _ => false,
    };
    if !valid {
        return Err(ServiceError::InvalidInput);
    }
    input.layout.compile(&table)?;
    let hidden = input
        .layout
        .hidden
        .iter()
        .copied()
        .collect::<std::collections::HashSet<_>>();
    if hidden.len() >= table.fields.len()
        || hidden.len() != input.layout.hidden.len()
        || hidden
            .iter()
            .any(|id| !table.fields.iter().any(|f| f.id.0 == *id))
    {
        return Err(ServiceError::InvalidInput);
    }
    let name = validate_name(&input.name)?;
    let layout = serde_json::to_value(&input.layout).map_err(|_| ServiceError::InvalidInput)?;
    let id = if let Some(id) = input.id {
        let updated=sqlx::query("UPDATE metadata.saved_views SET name=$1,layout=$2,version=version+1,personal_id=$7,description=$8,display=$9,display_field=$10 WHERE workspace_id=$3 AND id=$4 AND table_id=$5 AND version=$6")
 .bind(&name).bind(layout).bind(ws.0).bind(id).bind(table.id.0).bind(input.expected_version).bind(personal.then_some(cmd.actor.principal_id.0)).bind(&description).bind(&display).bind(field).execute(&mut *cmd.tx).await?;
        if updated.rows_affected() != 1 {
            return Err(ServiceError::Conflict);
        }
        id
    } else {
        if input.expected_version != 0 {
            return Err(ServiceError::InvalidInput);
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO metadata.saved_views(workspace_id,id,table_id,name,fields,layout,personal_id,description,display,display_field) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)")
 .bind(ws.0).bind(id).bind(table.id.0).bind(&name).bind(table.fields.iter().map(|f|f.id.0).collect::<Vec<_>>()).bind(layout).bind(personal.then_some(cmd.actor.principal_id.0)).bind(&description).bind(&display).bind(field).execute(&mut *cmd.tx).await?;
        id
    };
    cmd.finish(
        ViewName {
            version: input.expected_version + 1,
            description,
            display,
            display_field: field,
            personal,
            id,
            name,
            table_id: Some(table.id),
        },
        "view.saved",
        id,
        serde_json::json!({"table_id":table.id}),
    )
    .await
}
pub(crate) async fn definition(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    view: Uuid,
) -> Result<(Layout, i64), ServiceError> {
    let (json, version): (Value, i64) = sqlx::query_as(
        "SELECT layout,version FROM metadata.saved_views WHERE table_id=$1 AND id=$2",
    )
    .bind(table.id.0)
    .bind(view)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let mut layout: Layout = serde_json::from_value(json).map_err(|_| ServiceError::Unavailable)?;
    layout
        .hidden
        .retain(|id| table.fields.iter().any(|f| f.id.0 == *id));
    Ok((layout, version))
}
pub(crate) async fn check_record(
    tx: &mut Transaction<'_, Postgres>,
    table: &ManagedTable,
    view: Uuid,
    record: RecordId,
) -> Result<(), ServiceError> {
    let (layout, _) = definition(tx, table, view).await?;
    let plan = layout.compile(table).map_err(|_| ServiceError::Forbidden)?;
    if !plan.matches(tx, table.id, record).await? {
        return Err(ServiceError::NotFound);
    }
    Ok(())
}
pub async fn create(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: ViewCreate,
) -> Result<RecordView, ServiceError> {
    let id = target(pool, a, ws, view).await?;
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "view.create",
        &(ws, view, &input),
    )
    .await?;
    let table = catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        id,
        Action::TableWrite,
        Some(view),
    )
    .await?;
    let (layout, version) = definition(&mut cmd.tx, &table, view).await?;
    if version != input.expected_version {
        return Err(ServiceError::Conflict);
    }
    let plan = layout
        .compile(&table)
        .map_err(|_| ServiceError::Forbidden)?;
    if !plan.creatable {
        return Err(ServiceError::Forbidden);
    }
    records::check_write(&table, &input.values)?;
    if let Some(mut result) = cmd.replay::<RecordView>().await? {
        records::redact(&table, &mut result);
        return Ok(result);
    }
    let mut values = plan.defaults.clone();
    values.extend(input.values);
    let result = records::insert_record(&mut cmd.tx, &table, &values).await?;
    let record = result.id;
    if !plan.matches(&mut cmd.tx, id, record).await? {
        return Err(ServiceError::InvalidInput);
    }
    cmd.finish(
        result,
        "record.created",
        record.0,
        serde_json::json!({"table_id":id,"view_id":view,"revision":1}),
    )
    .await
}

pub(crate) fn authorize(a: &Actor, ws: WorkspaceId, personal: bool) -> Result<(), ServiceError> {
    if personal {
        return arcavin_metadata::require(a, ws, Action::WorkspaceRead);
    }
    arcavin_metadata::require(a, ws, Action::WorkspaceManage)?;
    if !Action::ALL.iter().all(|x| a.scopes.contains(x)) {
        return Err(ServiceError::Forbidden);
    }
    Ok(())
}
async fn check_dependencies(cmd: &mut Command<'_>, id: Uuid) -> Result<(), ServiceError> {
    if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM metadata.interface_drafts WHERE view_id=$1 UNION ALL SELECT FROM metadata.saved_reports WHERE view_id=$1)").bind(id).fetch_one(&mut *cmd.tx).await?{return Err(ServiceError::Conflict)}
    Ok(())
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DeleteView {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub table_id: TableId,
    pub personal: bool,
}
pub async fn delete(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: DeleteView,
) -> Result<(), ServiceError> {
    let mut cmd =
        Command::begin(pool, a, input.request_id, "view.delete", &(ws, id, &input)).await?;
    authorize(&cmd.actor, ws, input.personal)?;
    arcavin_metadata::access::lock(&mut cmd.tx, ws, true).await?;
    if let Some(out) = cmd.replay().await? {
        return Ok(out);
    }
    catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        input.table_id,
        Action::TableRead,
        Some(id),
    )
    .await?;
    check_dependencies(&mut cmd, id).await?;
    let result=sqlx::query("DELETE FROM metadata.saved_views WHERE id=$1 AND version=$2 AND personal_id IS NOT DISTINCT FROM $3").bind(id).bind(input.expected_version).bind(input.personal.then_some(cmd.actor.principal_id.0)).execute(&mut *cmd.tx).await?;
    if result.rows_affected() != 1 {
        return Err(ServiceError::Conflict);
    }
    cmd.finish(
        (),
        "view.deleted",
        id,
        serde_json::json!({"table_id":input.table_id}),
    )
    .await
}

/// A draft is evaluated against a direct table grant, never a view-only grant.
pub async fn preview(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: TableId,
    layout: Layout,
) -> Result<RecordPage, ServiceError> {
    arcavin_metadata::require(a, ws, Action::WorkspaceRead)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let table = catalog::load_table(&mut tx, a, ws, id, Action::TableRead).await?;
    let plan = layout.compile(&table)?;
    plan.page(
        &mut tx,
        &table,
        RecordQuery {
            after: None,
            limit: Some(100),
        },
        100,
    )
    .await
}
