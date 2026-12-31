// Discover only incoming edges for this view. A view grant alone never exposes the graph.
use crate::*;
use relationships::Relationship;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct ReportParent {
    pub relationship: Uuid,
    pub name: String,
    pub parent: String,
    pub fields: Vec<ReportLabel>,
}

#[derive(Serialize, ToSchema)]
pub struct ReportLabel {
    pub id: Uuid,
    pub name: String,
    pub kind: FieldKind,
    pub options: Vec<String>,
}

pub(crate) fn scalar(kind: FieldKind) -> bool {
    kind.numeric()
        || matches!(
            kind,
            FieldKind::Text
                | FieldKind::SingleSelect
                | FieldKind::Checkbox
                | FieldKind::Date
                | FieldKind::Uuid
        )
}

pub(crate) async fn discover(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    child: &ManagedTable,
    hidden: &[Uuid],
    requested: Option<Uuid>,
    label: Option<Uuid>,
) -> Result<(Vec<ReportParent>, Option<Relationship>), ServiceError> {
    let ws = child.workspace_id;
    let mut choices = Vec::new();
    let mut selected = None;
    let rows=sqlx::query("SELECT r.*,p.name AS parent_name FROM metadata.relationships r JOIN metadata.occurrences p ON p.id=r.parent_occurrence WHERE r.workspace_id=$1 AND r.child_table=$2 ORDER BY r.name,r.id")
        .bind(ws.0).bind(child.id.0).fetch_all(&mut **tx).await?;
    if !rows.is_empty() && arcavin_metadata::require(a, ws, Action::WorkspaceRead).is_ok() {
        let mut cache = std::collections::HashMap::new();
        for row in rows {
            let r = relationships::relationship(&row)?;
            for id in [child.id, r.parent_table] {
                if let std::collections::hash_map::Entry::Vacant(slot) = cache.entry(id.0) {
                    let table = match catalog::load_table(tx, a, ws, id, Action::TableRead).await {
                        Ok(t) => Some(t),
                        Err(ServiceError::Forbidden | ServiceError::NotFound) => None,
                        Err(e) => return Err(e),
                    };
                    slot.insert(table);
                }
                if cache[&child.id.0].is_none() {
                    break;
                }
            }
            let Some(base) = &cache[&child.id.0] else {
                break;
            };
            let Some(parent) = &cache[&r.parent_table.0] else {
                continue;
            };
            let visible = |id: FieldId| {
                !hidden.contains(&id.0)
                    && child.fields.iter().any(|f| f.id == id)
                    && base.fields.iter().any(|f| f.id == id)
            };
            let parent_visible = |id: FieldId| parent.id != child.id || visible(id);
            if ![r.child_field, r.mirror_child_field]
                .into_iter()
                .flatten()
                .all(visible)
                || !r
                    .mirror_parent_field
                    .is_none_or(|id| parent_visible(id) && parent.fields.iter().any(|f| f.id == id))
            {
                continue;
            }
            let fields: Vec<_> = parent
                .fields
                .iter()
                .filter(|f| scalar(f.kind) && parent_visible(f.id))
                .map(|f| ReportLabel {
                    id: f.id.0,
                    name: f.name.clone(),
                    kind: f.kind,
                    options: if f.kind == FieldKind::Currency {
                        f.options.clone()
                    } else {
                        vec![]
                    },
                })
                .collect();
            if fields.is_empty() {
                continue;
            }
            let matches = requested == Some(r.id) && fields.iter().any(|f| Some(f.id) == label);
            choices.push(ReportParent {
                relationship: r.id,
                name: r.name.clone(),
                parent: row.try_get("parent_name")?,
                fields,
            });
            if matches {
                selected = Some(r);
            }
        }
    }
    if requested.is_some() && selected.is_none() {
        return Err(ServiceError::Forbidden);
    }
    Ok((choices, selected))
}

// Keep the saved predicate scoped to the child. A missing or ambiguous match contributes
// once to the unmatched bucket. Self references cannot reveal rows outside the view.
pub(crate) fn source(r: &Relationship, predicate: &str, label: Uuid) -> String {
    let child = physical(r.child_table);
    let pairs = if let Some(f) = r.child_field {
        format!(
            "(SELECT id AS child_record,{} AS parent_record FROM {child})",
            column(f)
        )
    } else if let (Some(pk), Some(fk)) = (r.mirror_parent_field, r.mirror_child_field) {
        relationships::mirror_pairs(r.parent_table, r.child_table, pk, fk)
    } else {
        format!(
            "(SELECT parent_record,child_record FROM metadata.platform_links WHERE relationship_id='{}'::uuid)",
            r.id
        )
    };
    let parent = if r.parent_table == r.child_table {
        "filtered".into()
    } else {
        physical(r.parent_table)
    };
    let column = column(FieldId(label));
    format!("(WITH filtered AS (SELECT * FROM {child} WHERE $1::jsonb IS NOT NULL AND ({predicate})),
      unique_links AS (SELECT child_record,min(parent_record::text)::uuid AS parent_record FROM {pairs} edge GROUP BY child_record HAVING count(*)=1)
      SELECT c.*,p.id AS report_id,p.{column} AS report_label FROM filtered c
      LEFT JOIN unique_links l ON l.child_record=c.id LEFT JOIN {parent} p ON p.id=l.parent_record) report")
}
