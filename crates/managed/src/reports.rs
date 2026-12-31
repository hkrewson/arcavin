use crate::*;
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReportMark {
    Bars,
    Columns,
    Donut,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReportMetric {
    Records,
    Filled,
    Sum,
    Average,
    Minimum,
    Maximum,
    Range,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReportOrder {
    Original,
    High,
    Low,
    Label,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ReportStyle {
    pub style: ReportMark,
    pub metric: ReportMetric,
    pub order: ReportOrder,
    pub title: String,
    pub show_values: bool,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ReportConfig {
    pub series: Option<TimeSeries>,
    pub group_by: Uuid,
    pub parent_relationship: Option<Uuid>,
    pub measure: Option<Uuid>,
    pub chart: Option<ReportStyle>,
}

#[derive(Serialize, ToSchema)]
pub struct SavedReport {
    pub id: Uuid,
    pub version: i64,
    pub name: String,
    pub shared: bool,
    pub config: Option<ReportConfig>,
}
#[derive(Serialize, ToSchema)]
pub struct ReportLibrary {
    pub items: Vec<SavedReport>,
    pub preferred: Option<Uuid>,
    pub version: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum ReportChange {
    Save {
        id: Option<Uuid>,
        shared: bool,
        name: String,
        config: ReportConfig,
    },
    Delete {
        id: Uuid,
        shared: bool,
    },
    Prefer {
        id: Option<Uuid>,
    },
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveReport {
    pub request_id: Uuid,
    pub expected_version: i64,
    pub change: ReportChange,
}
fn publisher(a: &Actor) -> bool {
    a.role == Role::Owner && Action::ALL.iter().all(|x| a.scopes.contains(x))
}
pub(crate) fn valid(
    c: &ReportConfig,
    t: &ManagedTable,
    hidden: &[Uuid],
    parents: &[report_parents::ReportParent],
) -> bool {
    let field = |id| {
        t.fields
            .iter()
            .find(|f| f.id.0 == id && !hidden.contains(&id))
    };
    let category = match c.parent_relationship {
        Some(edge) => parents
            .iter()
            .any(|p| p.relationship == edge && p.fields.iter().any(|f| f.id == c.group_by)),
        None => field(c.group_by).is_some_and(|f| report_parents::scalar(f.kind)),
    };
    category
        && (c.series.is_none()
            || (c.parent_relationship.is_none()
                && field(c.group_by).is_some_and(|f| matches!(f.kind, FieldKind::Date))))
        && c.measure
            .is_none_or(|id| field(id).is_some_and(|f| f.kind.numeric()))
        && c.chart.as_ref().is_none_or(|s| {
            s.title.chars().count() <= 120
                && !s.title.chars().any(char::is_control)
                && (c.measure.is_some() || matches!(s.metric, ReportMetric::Records))
        })
}
pub(crate) async fn read(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    t: &ManagedTable,
    view: Uuid,
    hidden: &[Uuid],
    parents: &[report_parents::ReportParent],
) -> Result<ReportLibrary, ServiceError> {
    let rows = sqlx::query(
        "SELECT id,name,version,principal_id IS NULL AS shared,config FROM metadata.saved_reports
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3
               AND (principal_id IS NULL OR principal_id=$4) ORDER BY shared,lower(name)",
    )
    .bind(t.workspace_id.0)
    .bind(t.id.0)
    .bind(view)
    .bind(a.principal_id.0)
    .fetch_all(&mut **tx)
    .await?;
    let mut items = vec![];
    for row in rows {
        let Json(c): Json<ReportConfig> = row.try_get("config")?;
        let shared: bool = row.try_get("shared")?;
        let config = valid(&c, t, hidden, parents).then_some(c);
        if config.is_none() && shared && !publisher(a) {
            continue;
        }
        items.push(SavedReport {
            id: row.try_get("id")?,
            version: row.try_get("version")?,
            name: row.try_get("name")?,
            shared,
            config,
        });
    }
    let (version, preferred): (i64, Option<Uuid>) = sqlx::query_as(
        "SELECT version,report_id FROM metadata.report_preferences
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3 AND principal_id=$4",
    )
    .bind(t.workspace_id.0)
    .bind(t.id.0)
    .bind(view)
    .bind(a.principal_id.0)
    .fetch_optional(&mut **tx)
    .await?
    .unwrap_or_default();
    Ok(ReportLibrary {
        preferred: preferred.filter(|id| items.iter().any(|r| r.id == *id && r.config.is_some())),
        items,
        version,
    })
}
pub async fn save_report(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: SaveReport,
) -> Result<i64, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "report.change",
        &(ws, view, &input),
    )
    .await?;
    arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceRead)?;
    let shared = matches!(
        &input.change,
        ReportChange::Save { shared: true, .. } | ReportChange::Delete { shared: true, .. }
    );
    if shared {
        arcavin_metadata::require(&cmd.actor, ws, Action::WorkspaceManage)?;
        if !publisher(&cmd.actor) {
            return Err(ServiceError::Forbidden);
        }
    }
    let principal = (!shared).then_some(cmd.actor.principal_id.0);
    let id = sqlx::query_scalar(
        "SELECT table_id FROM metadata.saved_views
             WHERE workspace_id=$1 AND id=$2",
    )
    .bind(ws.0)
    .bind(view)
    .fetch_optional(&mut *cmd.tx)
    .await?
    .map(TableId)
    .ok_or(ServiceError::NotFound)?;
    let table = catalog::load_scoped(
        &mut cmd.tx,
        &cmd.actor,
        ws,
        id,
        Action::TableRead,
        Some(view),
    )
    .await?;
    let (layout, _) = views::definition(&mut cmd.tx, &table, view).await?;
    layout
        .compile(&table)
        .map_err(|_| ServiceError::Forbidden)?;
    let expected = input.expected_version;
    if expected < 0 {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let (parents, _) =
        report_parents::discover(&mut cmd.tx, &cmd.actor, &table, &layout.hidden, None, None)
            .await?;
    let (operation, version) = match input.change {
        ReportChange::Save {
            id: report,
            shared: _,
            name,
            config,
        } => {
            let name = validate_name(&name)?;
            if let Some(series) = &config.series {
                series.validate(&mut cmd.tx).await?;
            }
            if report.is_none() != (expected == 0)
                || !valid(&config, &table, &layout.hidden, &parents)
            {
                return Err(ServiceError::InvalidInput);
            }
            if report.is_none() {
                // Serialize additions per library so concurrent saves respect the polling budget.
                let key = format!("reports:{view}:{principal:?}");
                sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
                    .bind(key)
                    .execute(&mut *cmd.tx)
                    .await?;
                let count: i64 = sqlx::query_scalar(
                    "SELECT count(*) FROM metadata.saved_reports
             WHERE workspace_id=$1 AND view_id=$2
               AND principal_id IS NOT DISTINCT FROM $3",
                )
                .bind(ws.0)
                .bind(view)
                .bind(principal)
                .fetch_one(&mut *cmd.tx)
                .await?;
                if count >= 100 {
                    return Err(ServiceError::Conflict);
                }
            }
            let sql = if report.is_none() {
                "INSERT INTO metadata.saved_reports(workspace_id,table_id,view_id,principal_id,id,name,config,version)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8::bigint+1) ON CONFLICT DO NOTHING RETURNING version"
            } else {
                "UPDATE metadata.saved_reports SET name=$6,config=$7,version=version+1
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3
               AND principal_id IS NOT DISTINCT FROM $4 AND id=$5 AND version=$8 RETURNING version"
            };
            let result = sqlx::query_scalar::<_, i64>(sql)
                .bind(ws.0)
                .bind(id.0)
                .bind(view)
                .bind(principal)
                .bind(report.unwrap_or_else(Uuid::new_v4))
                .bind(name)
                .bind(Json(config))
                .bind(expected)
                .fetch_optional(&mut *cmd.tx)
                .await;
            if let Err(sqlx::Error::Database(e)) = &result
                && e.is_unique_violation()
            {
                return Err(ServiceError::Conflict);
            }
            ("save", result?)
        }
        ReportChange::Delete { id: report, .. } => {
            let removed = sqlx::query_scalar(
                "DELETE FROM metadata.saved_reports
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3
               AND principal_id IS NOT DISTINCT FROM $4 AND id=$5 AND version=$6 RETURNING version",
            )
            .bind(ws.0)
            .bind(id.0)
            .bind(view)
            .bind(principal)
            .bind(report)
            .bind(expected)
            .fetch_optional(&mut *cmd.tx)
            .await?;
            ("delete", removed)
        }
        ReportChange::Prefer { id: report } => {
            if let Some(r) = report {
                let c: Json<ReportConfig> = sqlx::query_scalar(
                    "SELECT config FROM metadata.saved_reports
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3
               AND (principal_id=$4 OR principal_id IS NULL) AND id=$5 FOR SHARE",
                )
                .bind(ws.0)
                .bind(id.0)
                .bind(view)
                .bind(principal)
                .bind(r)
                .fetch_optional(&mut *cmd.tx)
                .await?
                .ok_or(ServiceError::NotFound)?;
                if !valid(&c.0, &table, &layout.hidden, &parents) {
                    return Err(ServiceError::InvalidInput);
                }
            }
            let sql = if expected == 0 {
                "INSERT INTO metadata.report_preferences(workspace_id,table_id,view_id,principal_id,report_id,version)
             VALUES($1,$2,$3,$4,$5,$6::bigint+1) ON CONFLICT DO NOTHING RETURNING version"
            } else {
                "UPDATE metadata.report_preferences SET report_id=$5,version=version+1
             WHERE workspace_id=$1 AND table_id=$2 AND view_id=$3 AND principal_id=$4 AND version=$6 RETURNING version"
            };
            let updated = sqlx::query_scalar(sql)
                .bind(ws.0)
                .bind(id.0)
                .bind(view)
                .bind(principal)
                .bind(report)
                .bind(expected)
                .fetch_optional(&mut *cmd.tx)
                .await?;
            ("prefer", updated)
        }
    };
    let version = version.ok_or(ServiceError::Conflict)?;
    cmd.finish(
        version,
        "report.changed",
        view,
        serde_json::json!({"operation":operation,"shared":shared,"version":version}),
    )
    .await
}
