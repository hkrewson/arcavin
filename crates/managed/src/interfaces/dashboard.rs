use super::*;
use crate::{report_parents::ReportLabel, reports::ReportConfig, summaries::GroupedMeasures};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DashboardPanel {
    pub config: ReportConfig,
    pub wide: bool,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DashboardQuery {
    pub publication: Option<PublicationRef>,
    pub expected_version: i64,
    #[serde(default)]
    pub filters: Vec<layout::LinkedFilter>,
    pub panels: Vec<DashboardPanel>,
}

#[derive(Serialize, ToSchema)]
pub struct DashboardResult {
    pub category: ReportLabel,
    pub grouped: GroupedMeasures,
}

pub(super) fn hidden(table: &ManagedTable, visible: &HashSet<Uuid>) -> Vec<Uuid> {
    table
        .fields
        .iter()
        .map(|f| f.id.0)
        .filter(|id| !visible.contains(id))
        .collect()
}

// Interface versions own their chart settings. Never follow an editor's private report at read time.
pub(super) async fn allowed(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    table: &ManagedTable,
    visible: &HashSet<Uuid>,
    panels: &[DashboardPanel],
) -> Result<bool, ServiceError> {
    if panels.len() > 6 {
        return Ok(false);
    }
    if panels.is_empty() {
        return Ok(true);
    }
    let hidden = hidden(table, visible);
    let parents = if panels
        .iter()
        .any(|p| p.config.parent_relationship.is_some())
    {
        report_parents::discover(tx, actor, table, &hidden, None, None)
            .await?
            .0
    } else {
        Vec::new()
    };
    Ok(panels
        .iter()
        .all(|p| p.config.chart.is_some() && reports::valid(&p.config, table, &hidden, &parents)))
}

pub async fn dashboard(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: DashboardQuery,
) -> Result<Vec<DashboardResult>, ServiceError> {
    if !(1..=6).contains(&input.panels.len()) {
        return Err(ServiceError::InvalidInput);
    }
    Ok(run(pool, actor, ws, view, input, None).await?.charts)
}

#[derive(Serialize, ToSchema)]
pub struct SourceFreshness {
    checked_at: chrono::DateTime<chrono::Utc>,
    mirrored: bool,
    captured_at: Option<chrono::DateTime<chrono::Utc>>,
    published_at: Option<chrono::DateTime<chrono::Utc>>,
    state: Option<String>,
    paused: bool,
}
impl SourceFreshness {
    pub(crate) fn from_table(table: &ManagedTable) -> Self {
        let source = table.mirror.as_ref();
        Self {
            checked_at: chrono::Utc::now(),
            mirrored: source.is_some(),
            captured_at: source.and_then(|s| s.captured_at),
            published_at: source.and_then(|s| s.published_at),
            state: source.map(|s| s.state.clone()),
            paused: source.is_some_and(|s| !s.enabled),
        }
    }
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportQuery {
    dashboard: DashboardQuery,
    blocks: Vec<SummaryBlock>,
}

#[derive(Serialize, ToSchema)]
pub struct DashboardExport {
    freshness: SourceFreshness,
    charts: Vec<DashboardResult>,
    summaries: Vec<SummaryResult>,
}

pub async fn export_dashboard(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: ExportQuery,
) -> Result<DashboardExport, ServiceError> {
    if input.dashboard.panels.is_empty() && input.blocks.is_empty() {
        return Err(ServiceError::InvalidInput);
    }
    run(pool, actor, ws, view, input.dashboard, Some(input.blocks)).await
}

async fn run(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: DashboardQuery,
    blocks: Option<Vec<SummaryBlock>>,
) -> Result<DashboardExport, ServiceError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    let (table, visible, mut plan, version) = projection(&mut tx, &actor, ws, view).await?;
    if input.expected_version != version {
        return Err(ServiceError::Conflict);
    }
    if !allowed(&mut tx, &actor, &table, &visible, &input.panels).await? {
        return Err(ServiceError::Forbidden);
    }
    if let Some(release) = input.publication {
        let saved = release
            .resolve(&mut tx, &actor, view, &table, &visible)
            .await?;
        ensure_same(&saved.panels, &input.panels)?;
        if let Some(requested) = &blocks {
            ensure_same(&saved.summaries, requested)?;
        }
    }
    let freshness = SourceFreshness::from_table(&table);
    let hidden = hidden(&table, &visible);
    plan.narrow(&table, &hidden, &input.filters)?;
    let mut results = Vec::new();
    for panel in input.panels {
        let c = panel.config;
        let (category, parent) = if let Some(edge) = c.parent_relationship {
            let (parents, parent) = report_parents::discover(
                &mut tx,
                &actor,
                &table,
                &hidden,
                Some(edge),
                Some(c.group_by),
            )
            .await?;
            let p = parents
                .into_iter()
                .find(|p| p.relationship == edge)
                .ok_or(ServiceError::Forbidden)?;
            let mut label = p
                .fields
                .into_iter()
                .find(|f| f.id == c.group_by)
                .ok_or(ServiceError::Forbidden)?;
            label.name = format!("{} · {}", p.parent, label.name);
            (label, parent)
        } else {
            let f = table
                .fields
                .iter()
                .find(|f| f.id.0 == c.group_by)
                .ok_or(ServiceError::Forbidden)?;
            (
                ReportLabel {
                    id: f.id.0,
                    name: f.name.clone(),
                    kind: f.kind,
                    options: f.options.clone(),
                },
                None,
            )
        };
        let grouped = plan
            .grouped(
                &mut tx,
                &table,
                c.group_by,
                c.measure,
                parent.as_ref(),
                c.series,
            )
            .await?;
        results.push(DashboardResult { category, grouped });
    }
    let blocks = blocks.unwrap_or_default();
    validate_blocks(&blocks, &table, &visible)?;
    let summaries = super::summaries::calculate(&mut tx, &table, &plan, blocks).await?;
    tx.commit().await?;
    Ok(DashboardExport {
        charts: results,
        summaries,
        freshness,
    })
}
