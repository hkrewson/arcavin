// Timeline dependency analysis is opt-in. Both endpoints must be visible in
// the same saved view, independent of the current time window and page.
use crate::*;
use chrono::NaiveDate;
use serde::Serialize;
use utoipa::ToSchema;

const MAX_LINKS: usize = 2000;

#[derive(Serialize, ToSchema)]
pub struct DependencyChoice {
    pub id: Uuid,
    pub name: String,
    pub parent: String,
    pub child: String,
}

#[derive(Serialize, ToSchema)]
pub struct ScheduleNode {
    pub id: Uuid,
    pub label: Option<String>,
    pub start: Option<String>,
    pub finish: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct ScheduleLink {
    pub parent: ScheduleNode,
    pub child: ScheduleNode,
}

#[derive(Serialize, ToSchema)]
pub struct TimelineDependencies {
    pub choices: Vec<DependencyChoice>,
    pub selected: Option<Uuid>,
    pub links: Vec<ScheduleLink>,
    pub over_limit: bool,
}

fn node(row: &sqlx::postgres::PgRow, base: usize) -> Result<ScheduleNode, ServiceError> {
    let date = |i: usize| {
        row.try_get::<Option<NaiveDate>, _>(i)
            .map(|d| d.map(|v| v.to_string()))
    };
    Ok(ScheduleNode {
        id: row.try_get(base)?,
        label: row.try_get(base + 1)?,
        start: date(base + 2)?,
        finish: date(base + 3)?,
    })
}

impl layout::Plan {
    pub(crate) async fn dependencies(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        a: &Actor,
        t: &ManagedTable,
        layout: &layout::Layout,
        q: &views::ViewQuery,
    ) -> Result<Option<TimelineDependencies>, ServiceError> {
        let rows=sqlx::query("SELECT r.*,p.name AS parent_name,c.name AS child_name FROM metadata.relationships r
    JOIN metadata.occurrences p ON p.id=r.parent_occurrence JOIN metadata.occurrences c ON c.id=r.child_occurrence
    WHERE r.workspace_id=$1 AND r.parent_table=$2 AND r.child_table=$2 ORDER BY r.name,r.id")
    .bind(t.workspace_id.0).bind(t.id.0).fetch_all(&mut **tx).await?;
        let mut choices = Vec::new();
        let mut selected = None;
        let visible =
            |id: FieldId| !layout.hidden.contains(&id.0) && t.fields.iter().any(|f| f.id == id);
        if !rows.is_empty() {
            // A view-only grant does not confer relationship graph access.
            match catalog::load_table(tx, a, t.workspace_id, t.id, Action::TableRead).await {
                Ok(_) => {
                    for row in rows {
                        let r = relationships::relationship(&row)?;
                        if ![r.child_field, r.mirror_parent_field, r.mirror_child_field]
                            .into_iter()
                            .flatten()
                            .all(visible)
                        {
                            continue;
                        }
                        choices.push(DependencyChoice {
                            id: r.id,
                            name: r.name.clone(),
                            parent: row.try_get("parent_name")?,
                            child: row.try_get("child_name")?,
                        });
                        if Some(r.id) == q.dependency {
                            selected = Some(r);
                        }
                    }
                }
                Err(ServiceError::NotFound | ServiceError::Forbidden) => {}
                Err(e) => return Err(e),
            }
        }
        if q.dependency.is_some() && selected.is_none() {
            return Err(ServiceError::Forbidden);
        }
        if choices.is_empty() {
            return Ok(None);
        }
        let mut result = TimelineDependencies {
            choices,
            selected: q.dependency,
            links: vec![],
            over_limit: false,
        };
        if let Some(r) = selected {
            let start = q.timeline.ok_or(ServiceError::InvalidInput)?;
            let first = column(FieldId(start));
            let last = column(FieldId(q.finish.unwrap_or(start)));
            let label = t
                .fields
                .iter()
                .find(|f| {
                    f.kind == FieldKind::Text && visible(f.id) && Some(f.id.0) != q.timeline_group
                })
                .map_or_else(
                    || "NULL::text".into(),
                    |f| format!("left({},100)", column(f.id)),
                );
            let table = physical(t.id);
            let pairs = if let Some(f) = r.child_field {
                format!(
                    "(SELECT {} AS parent_record,id AS child_record FROM {table})",
                    column(f)
                )
            } else if let (Some(pk), Some(fk)) = (r.mirror_parent_field, r.mirror_child_field) {
                relationships::mirror_pairs(t.id, t.id, pk, fk)
            } else {
                format!(
                    "(SELECT parent_record,child_record FROM metadata.platform_links WHERE relationship_id='{}'::uuid)",
                    r.id
                )
            };
            // Fetch one extra edge so a truncated graph never reports false negatives.
            let sql=format!("WITH visible AS MATERIALIZED (
            SELECT id,{label} AS label,{first} AS begins,{last} AS ends FROM {table}
            WHERE $1::jsonb IS NOT NULL AND ({}))
            SELECT p.id,p.label,p.begins,p.ends,c.id,c.label,c.begins,c.ends
            FROM {pairs} l JOIN visible p ON p.id=l.parent_record JOIN visible c ON c.id=l.child_record LIMIT $2",self.predicate);
            let links = sqlx::query(sqlx::AssertSqlSafe(sql))
                .bind(&self.params)
                .bind(MAX_LINKS as i64 + 1)
                .fetch_all(&mut **tx)
                .await?;
            if links.len() > MAX_LINKS {
                result.over_limit = true;
            } else {
                for row in links {
                    result.links.push(ScheduleLink {
                        parent: node(&row, 0)?,
                        child: node(&row, 4)?,
                    });
                }
                result
                    .links
                    .sort_unstable_by_key(|l| (l.parent.id, l.child.id));
            }
        }
        Ok(Some(result))
    }
}
