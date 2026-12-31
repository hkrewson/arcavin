//! Search one bounded window of the authorized grid. The continuation advances
//! even when no cells match. Never serialize a whole record into search text.
use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SearchQuery {
    pub table_id: Option<TableId>,
    pub view_id: Option<Uuid>,
    pub field_id: Option<FieldId>,
    pub version: i64,
    pub query: String,
    pub after: Option<Uuid>,
}

#[derive(Serialize, ToSchema)]
pub struct SearchHit {
    pub record_id: RecordId,
    pub field_id: FieldId,
    pub excerpt: String,
    pub after: Option<Uuid>,
}

#[derive(Serialize, ToSchema)]
pub struct SearchPage {
    pub hits: Vec<SearchHit>,
    pub next_cursor: Option<Uuid>,
}

fn scalar(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        _ => "—".into(),
    }
}

pub(crate) fn label(f: &FieldView, row: &RecordView) -> String {
    let id = f.id.0.to_string();
    if let Some(error) = row.formula_errors.get(&id) {
        return error.replace('_', " ");
    }
    let value = row.values.get(&id).unwrap_or(&Value::Null);
    match value {
        Value::Null => return "No value".into(),
        Value::String(s) if s.is_empty() => return "Empty text".into(),
        Value::Bool(b) => return if *b { "Checked" } else { "Unchecked" }.into(),
        _ => {}
    }
    match f.kind {
        FieldKind::Attachment => scalar(&value["name"]),
        FieldKind::Collaborator => value
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
            .and_then(|id| f.collaborators.get(&id))
            .cloned()
            .unwrap_or_else(|| "Former member".into()),
        FieldKind::Currency => format!(
            "{} {}",
            f.options.first().map_or("", String::as_str),
            scalar(value)
        ),
        FieldKind::Percent => format!("{}%", scalar(value)),
        FieldKind::Rating => {
            let n = scalar(value).parse::<usize>().unwrap_or(0).min(5);
            format!("{}{}", "★".repeat(n), "☆".repeat(5 - n))
        }
        FieldKind::MultiSelect => value
            .as_array()
            .map(|v| v.iter().map(scalar).collect::<Vec<_>>().join(" · "))
            .unwrap_or_default(),
        _ if f.kind.related() && value["items"].is_array() => {
            let items = value["items"].as_array().unwrap();
            let total = value["total"].as_u64().unwrap_or_default() as usize;
            if total == 0 {
                return if f.kind == FieldKind::LinkedRecord {
                    "No links"
                } else {
                    "No value"
                }
                .into();
            }
            let mut text = items
                .iter()
                .map(|v| {
                    if v.is_object() {
                        v["label"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map(str::to_owned)
                            .unwrap_or_else(|| {
                                v["id"].as_str().unwrap_or("").chars().take(8).collect()
                            })
                    } else {
                        scalar(v)
                    }
                })
                .collect::<Vec<_>>()
                .join(" · ");
            if total > items.len() {
                text.push_str(&format!(" +{}", total - items.len()))
            }
            text
        }
        _ => scalar(value),
    }
}

pub(crate) fn normalize(s: &str) -> String {
    s.nfc().collect::<String>().to_lowercase()
}

pub(crate) fn excerpt(text: &str, needle: &str) -> Option<String> {
    let text: String = text.nfc().collect();
    let folded = text.to_lowercase();
    let start = folded.find(needle)?;
    let skip = folded[..start].chars().count().saturating_sub(36);
    let mut chars = text.chars().skip(skip);
    let mut result = String::new();
    if skip > 0 {
        result.push('…');
    }
    result.extend(chars.by_ref().take(180));
    if chars.next().is_some() {
        result.push('…')
    }
    Some(result)
}

pub async fn find(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    q: SearchQuery,
) -> Result<SearchPage, ServiceError> {
    if q.query.trim().is_empty() || q.query.chars().count() > 120 || q.query.contains('\0') {
        return Err(ServiceError::InvalidInput);
    }
    let needle = normalize(q.query.trim());
    let limit = 100;
    let (version, mut fields, page) = match (q.table_id, q.view_id) {
        (Some(id), None) => {
            let mut tx = pool.begin().await?;
            sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                .execute(&mut *tx)
                .await?;
            let table = catalog::load_table(&mut tx, a, ws, id, Action::TableRead).await?;
            let page = records::page(&mut tx, &table, q.after, limit).await?;
            tx.commit().await?;
            (table.version, table.fields, page)
        }
        (None, Some(id)) => {
            let mut v = views::open(
                pool,
                a,
                ws,
                id,
                RecordQuery {
                    after: q.after,
                    limit: Some(limit),
                },
            )
            .await?;
            if v.needs_repair {
                return Err(ServiceError::Conflict);
            }
            v.fields.retain(|f| !v.layout.hidden.contains(&f.id.0));
            (v.version, v.fields, v.page)
        }
        _ => return Err(ServiceError::InvalidInput),
    };
    if version != q.version {
        return Err(ServiceError::Conflict);
    }
    if let Some(id) = q.field_id {
        fields.retain(|f| f.id == id)
    }
    if fields.is_empty() {
        return Err(ServiceError::Forbidden);
    }
    let mut hits = vec![];
    let mut after = q.after;
    for row in page.records {
        for field in &fields {
            if let Some(excerpt) = excerpt(&label(field, &row), &needle) {
                hits.push(SearchHit {
                    record_id: row.id,
                    field_id: field.id,
                    excerpt,
                    after,
                });
                break;
            }
        }
        after = Some(row.id.0);
    }
    Ok(SearchPage {
        hits,
        next_cursor: page.next_cursor,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn literal_unicode_and_long_text() {
        assert_eq!(
            excerpt("Cafe\u{301} 50%_", &normalize("É 50%_")).as_deref(),
            Some("Café 50%_")
        );
        assert!(excerpt("abc", ".*").is_none());
        let hit = excerpt(&format!("{}Needle", "界".repeat(500)), "needle").unwrap();
        assert!(hit.starts_with('…') && hit.ends_with("Needle"));
    }
}
