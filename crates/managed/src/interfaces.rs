//! Private named layouts. All reads, including history, require the current view projection.
use crate::*;
mod dashboard;
pub use dashboard::{
    DashboardExport, DashboardPanel, DashboardQuery, DashboardResult, ExportQuery, SourceFreshness,
    dashboard, export_dashboard,
};
mod publications;
pub use publications::*;
mod summaries;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
pub use summaries::*;
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum InterfaceMode {
    Cards,
    List,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct DetailSection {
    pub heading: String,
    pub fields: Vec<Uuid>,
    pub columns: u8,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DetailPosition {
    Left,
    Right,
    Below,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LinkedCollection {
    pub relationship_id: Uuid,
    pub children: bool,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct InterfacePage {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub collections: Vec<LinkedCollection>,
    pub position: DetailPosition,
    pub sections: Vec<DetailSection>,
}
impl InterfacePage {
    fn allowed(&self, visible: &HashSet<Uuid>) -> bool {
        let mut placed = HashSet::new();
        let mut paths = HashSet::new();
        self.collections.len() <= 8
            && self
                .collections
                .iter()
                .all(|c| paths.insert((c.relationship_id, c.children)))
            && (1..=16).contains(&self.sections.len())
            && self.sections.iter().all(|section| {
                (1..=2).contains(&section.columns)
                    && section.heading.chars().count() <= 80
                    && !section.heading.chars().any(char::is_control)
                    && section
                        .fields
                        .iter()
                        .all(|id| visible.contains(id) && placed.insert(id))
            })
    }
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum VisualCollection {
    Gallery { cover: Option<Uuid> },
    Board { lane: Uuid },
    Calendar { date: Uuid },
    Timeline { start: Uuid, finish: Option<Uuid> },
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct InterfaceLayout {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub panels: Vec<DashboardPanel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<VisualCollection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub summaries: Vec<SummaryBlock>,
    pub title: Uuid,
    pub details: Vec<Uuid>,
    pub mode: InterfaceMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<InterfacePage>,
}
impl InterfaceLayout {
    fn allowed(&self, visible: &HashSet<Uuid>) -> bool {
        let mut seen = HashSet::new();
        self.summaries.len() <= 8
            && self
                .summaries
                .iter()
                .all(|b| b.field.is_none_or(|f| visible.contains(&f)))
            && self.page.as_ref().is_none_or(|page| page.allowed(visible))
            && self.details.len() < 500
            && std::iter::once(&self.title)
                .chain(&self.details)
                .all(|id| visible.contains(id) && seen.insert(id))
    }
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SaveInterface {
    pub request_id: Uuid,
    pub id: Option<Uuid>,
    pub expected_version: i64,
    pub name: String,
    pub layout: InterfaceLayout,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct InterfaceReceipt {
    pub id: Uuid,
    pub version: i64,
}
#[derive(Serialize, ToSchema)]
pub struct InterfaceVersion {
    pub id: Uuid,
    pub version: i64,
    pub name: String,
    pub saved_at: chrono::DateTime<chrono::Utc>,
    /// Unavailable when the current source projection excludes any referenced field.
    pub layout: Option<InterfaceLayout>,
}

impl InterfaceLayout {
    fn visual_allowed(&self, table: &ManagedTable, visible: &HashSet<Uuid>) -> bool {
        let kind = |id: Uuid| {
            table
                .fields
                .iter()
                .find(|f| f.id.0 == id && visible.contains(&id))
                .map(|f| f.kind)
        };
        let date = |id| kind(id) == Some(FieldKind::Date);
        match &self.visual {
            None => true,
            Some(VisualCollection::Gallery { cover }) => {
                cover.is_none_or(|id| kind(id) == Some(FieldKind::Attachment))
            }
            Some(VisualCollection::Board { lane }) => matches!(
                kind(*lane),
                Some(FieldKind::SingleSelect | FieldKind::Checkbox)
            ),
            Some(VisualCollection::Calendar { date: id }) => date(*id),
            Some(VisualCollection::Timeline { start, finish }) => {
                date(*start) && finish.is_none_or(|id| id != *start && date(id))
            }
        }
    }
    fn paths(&self) -> &[LinkedCollection] {
        self.page
            .as_ref()
            .map_or(&[], |page| page.collections.as_slice())
    }
    fn paths_allowed(
        &self,
        graph: Option<&relationships::RelationshipGraph>,
        root: TableId,
        visible: &HashSet<Uuid>,
    ) -> bool {
        self.paths().iter().all(|path| {
            graph.is_some_and(|graph| {
                graph.relationships.iter().any(|r| {
                    r.id == path.relationship_id
                        && (if path.children {
                            r.parent_table
                        } else {
                            r.child_table
                        }) == root
                        && (r.parent_table != root
                            || r.mirror_parent_field.is_none_or(|f| visible.contains(&f.0)))
                        && (r.child_table != root
                            || r.mirror_child_field.is_none_or(|f| visible.contains(&f.0)))
                        && (r.child_table != root
                            || r.child_field.is_none_or(|f| visible.contains(&f.0)))
                })
            })
        })
    }
}

async fn projection(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
) -> Result<(ManagedTable, HashSet<Uuid>, layout::Plan, i64), ServiceError> {
    arcavin_metadata::require(actor, ws, Action::WorkspaceRead)?;
    let table_id = sqlx::query_scalar(
        "SELECT table_id FROM metadata.saved_views WHERE workspace_id=$1 AND id=$2",
    )
    .bind(ws.0)
    .bind(view)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ServiceError::NotFound)?;
    let table = catalog::load_scoped(
        tx,
        actor,
        ws,
        TableId(table_id),
        Action::TableRead,
        Some(view),
    )
    .await?;
    let (layout, version) = views::definition(tx, &table, view).await?;
    let plan = layout
        .compile(&table)
        .map_err(|_| ServiceError::Forbidden)?;
    let visible: HashSet<_> = table
        .fields
        .iter()
        .map(|f| f.id.0)
        .filter(|id| !layout.hidden.contains(id))
        .collect();
    if visible.is_empty() {
        return Err(ServiceError::Forbidden);
    }
    Ok((table, visible, plan, version))
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    pub before: Option<i64>,
}

pub async fn read(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    history: Option<(Uuid, HistoryQuery)>,
) -> Result<Vec<InterfaceVersion>, ServiceError> {
    let mut tx = pool.begin().await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    let (table, visible, _, _) = projection(&mut tx, &actor, ws, view).await?;
    let root = table.id;
    let (draft, before) = match history {
        Some((id, q)) => (Some(id), q.before),
        None => (None, None),
    };
    if before.is_some_and(|v| v <= 0) {
        return Err(ServiceError::InvalidInput);
    }
    let rows = sqlx::query(
        "SELECT d.id,v.version,v.name,v.layout,v.saved_at
 FROM metadata.interface_drafts d JOIN metadata.interface_versions v ON v.draft_id=d.id
 WHERE d.workspace_id=$1 AND d.principal_id=$2 AND d.view_id=$3
 AND (($4::uuid IS NULL AND v.version=d.version) OR d.id=$4)
 AND ($5::bigint IS NULL OR v.version<$5)
 ORDER BY CASE WHEN $4::uuid IS NOT NULL THEN v.version END DESC,v.saved_at DESC,d.id LIMIT $6",
    )
    .bind(ws.0)
    .bind(actor.principal_id.0)
    .bind(view)
    .bind(draft)
    .bind(before)
    .bind(if draft.is_some() { 25_i64 } else { 100 })
    .fetch_all(&mut *tx)
    .await?;
    let mut result = Vec::with_capacity(rows.len());
    let mut graph = None;
    for r in rows {
        let layout: InterfaceLayout =
            serde_json::from_value(r.try_get("layout")?).map_err(|_| ServiceError::Unavailable)?;
        if !layout.paths().is_empty() && graph.is_none() {
            graph = Some(relationships::graph_in(&mut tx, &actor, ws).await?);
        }
        let accessible = dashboard::allowed(&mut tx, &actor, &table, &visible, &layout.panels)
            .await?
            && layout.visual_allowed(&table, &visible)
            && layout.allowed(&visible)
            && layout.paths_allowed(graph.as_ref(), root, &visible);
        result.push(InterfaceVersion {
            id: r.try_get("id")?,
            version: r.try_get("version")?,
            name: r.try_get("name")?,
            saved_at: r.try_get("saved_at")?,
            layout: accessible.then_some(layout),
        });
    }
    Ok(result)
}

pub async fn save(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    view: Uuid,
    input: SaveInterface,
) -> Result<InterfaceReceipt, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "interface.save",
        &(ws, view, &input),
    )
    .await?;
    let (table, visible, _, _) = projection(&mut cmd.tx, &cmd.actor, ws, view).await?;
    let root = table.id;
    validate_blocks(&input.layout.summaries, &table, &visible)?;
    if !dashboard::allowed(
        &mut cmd.tx,
        &cmd.actor,
        &table,
        &visible,
        &input.layout.panels,
    )
    .await?
    {
        return Err(ServiceError::InvalidInput);
    }
    for panel in &input.layout.panels {
        if let Some(series) = &panel.config.series {
            series.validate(&mut cmd.tx).await?;
        }
    }
    if !input.layout.visual_allowed(&table, &visible) {
        return Err(ServiceError::InvalidInput);
    }
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    let name = validate_name(&input.name)?;
    if !input.layout.allowed(&visible)
        || input.expected_version < 0
        || input.id.is_some() != (input.expected_version > 0)
    {
        return Err(ServiceError::InvalidInput);
    }
    let principal = cmd.actor.principal_id.0;
    if !input.layout.paths().is_empty() {
        let graph = relationships::graph_in(&mut cmd.tx, &cmd.actor, ws).await?;
        if !input.layout.paths_allowed(Some(&graph), root, &visible) {
            return Err(ServiceError::InvalidInput);
        }
    }
    let (id, version) = if let Some(id) = input.id {
        let version=sqlx::query_scalar("UPDATE metadata.interface_drafts SET version=version+1,name=$1
 WHERE workspace_id=$2 AND principal_id=$3 AND view_id=$4 AND id=$5 AND version=$6 RETURNING version")
 .bind(&name).bind(ws.0).bind(principal).bind(view).bind(id).bind(input.expected_version)
 .fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
        (id, version)
    } else {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("interfaces:{principal}:{view}"))
            .execute(&mut *cmd.tx)
            .await?;
        let id = Uuid::new_v4();
        let result=sqlx::query("INSERT INTO metadata.interface_drafts(id,workspace_id,principal_id,view_id,name,version)
 SELECT $1,$2,$3,$4,$5,1 WHERE (SELECT count(*) FROM metadata.interface_drafts WHERE workspace_id=$2 AND principal_id=$3 AND view_id=$4)<100")
 .bind(id).bind(ws.0).bind(principal).bind(view).bind(&name).execute(&mut *cmd.tx).await?;
        if result.rows_affected() != 1 {
            return Err(ServiceError::Conflict);
        }
        (id, 1)
    };
    sqlx::query(
        "INSERT INTO metadata.interface_versions(draft_id,version,name,layout) VALUES($1,$2,$3,$4)",
    )
    .bind(id)
    .bind(version)
    .bind(name)
    .bind(sqlx::types::Json(input.layout))
    .execute(&mut *cmd.tx)
    .await?;
    cmd.finish(
        InterfaceReceipt { id, version },
        "interface.saved",
        id,
        serde_json::json!({"view_id":view,"version":version}),
    )
    .await
}

fn ensure_same<T: Serialize>(saved: &T, requested: &T) -> Result<(), ServiceError> {
    let encode = |value: &T| serde_json::to_value(value).map_err(|_| ServiceError::InvalidInput);
    if encode(saved)? != encode(requested)? {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn collection_direction_and_visibility_are_checked_on_every_read() {
        let root = TableId(Uuid::new_v4());
        let child = TableId(Uuid::new_v4());
        let field = Uuid::new_v4();
        let id = Uuid::new_v4();
        let mut graph = relationships::RelationshipGraph {
            occurrences: vec![],
            relationships: vec![relationships::Relationship {
                description: String::new(),
                link_count: None,
                id,
                name: "Rooms".into(),
                parent_table: root,
                child_table: child,
                parent_occurrence: Uuid::new_v4(),
                child_occurrence: Uuid::new_v4(),
                kind: relationships::RelationshipKind::Native,
                mirror_parent_field: None,
                mirror_child_field: None,
                child_field: Some(FieldId(field)),
                cardinality: "one_to_many".into(),
                parent_key: "record_id".into(),
                delete_behavior: "restrict".into(),
                version: 1,
            }],
        };
        let mut layout: InterfaceLayout = serde_json::from_value(serde_json::json!({
          "title":field,"details":[],"mode":"cards","page":{"position":"below",
          "sections":[{"heading":"Building","columns":1,"fields":[]}],
          "collections":[{"relationship_id":id,"children":true}]}
        }))
        .unwrap();
        let visible = HashSet::from([field]);
        assert!(layout.paths_allowed(Some(&graph), root, &visible));
        assert!(!layout.paths_allowed(Some(&graph), child, &visible));
        graph.relationships[0].child_table = root;
        assert!(!layout.paths_allowed(Some(&graph), root, &HashSet::new()));
        let links = &mut layout.page.as_mut().unwrap().collections;
        links.push(LinkedCollection {
            relationship_id: id,
            children: false,
        });
        assert!(layout.allowed(&visible));
        assert!(layout.paths_allowed(Some(&graph), root, &visible));
        graph.relationships.clear();
        assert!(!layout.paths_allowed(Some(&graph), root, &visible));
    }
    #[test]
    fn layout_history_preserves_old_formats_and_rechecks_section_access() {
        let title = Uuid::new_v4();
        let detail = Uuid::new_v4();
        let legacy = serde_json::json!({"mode":"list","title":title,"details":[]});
        let mut layout: InterfaceLayout = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(serde_json::to_value(&layout).unwrap(), legacy);
        let visible = HashSet::from([title, detail]);
        layout.page = Some(InterfacePage {
            collections: vec![],
            position: DetailPosition::Right,
            sections: vec![DetailSection {
                heading: "Details".into(),
                fields: vec![detail],
                columns: 2,
            }],
        });
        assert!(layout.allowed(&visible));
        assert!(!layout.allowed(&HashSet::from([title])));
        layout.page.as_mut().unwrap().sections.push(DetailSection {
            heading: "Summary".into(),
            fields: vec![detail],
            columns: 1,
        });
        assert!(!layout.allowed(&visible));
    }
}
