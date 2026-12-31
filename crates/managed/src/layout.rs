// Only fixed SQL tokens and UUID-generated names enter SQL. Filter operands are bound together.
use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use utoipa::ToSchema;

#[derive(Serialize, Deserialize, ToSchema, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Layout {
    pub filters: Vec<Condition>,
    pub sorts: Vec<Order>,
    pub group: Option<Uuid>,
    pub hidden: Vec<Uuid>,
}
#[derive(Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Condition {
    pub field: Uuid,
    pub op: Operator,
    pub value: Option<String>,
}
#[derive(Clone, Serialize, Deserialize, ToSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Operator {
    Eq,
    Ne,
    Contains,
    Gt,
    Lt,
    Gte,
    Lte,
    Empty,
    Filled,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Order {
    pub field: Uuid,
    pub descending: bool,
}

pub struct Plan {
    pub(crate) predicate: String,
    pub(crate) order: String,
    pub(crate) params: Value,
    pub defaults: BTreeMap<String, Value>,
    pub creatable: bool,
}
impl Layout {
    pub fn compile(&self, table: &ManagedTable) -> Result<Plan, ServiceError> {
        use Operator::*;
        use ServiceError::InvalidInput as Invalid;
        if self.filters.len() > 16 || self.sorts.len() > 5 || self.hidden.len() > 100 {
            return Err(Invalid);
        }
        let field = |id| table.fields.iter().find(|f| f.id.0 == id).ok_or(Invalid);
        let mut order = vec![];
        let mut used = HashSet::new();
        for (id, desc) in self
            .group
            .map(|g| (g, false))
            .into_iter()
            .chain(self.sorts.iter().map(|s| (s.field, s.descending)))
        {
            let f = field(id)?;
            if !used.insert(id)
                || matches!(
                    f.kind,
                    FieldKind::LinkedRecord
                        | FieldKind::Lookup
                        | FieldKind::Rollup
                        | FieldKind::Count
                        | FieldKind::Formula
                        | FieldKind::Attachment
                        | FieldKind::MultiSelect
                )
            {
                return Err(Invalid);
            }
            order.push(format!(
                "{} {} NULLS LAST",
                column(f.id),
                if desc { "DESC" } else { "ASC" }
            ));
        }
        order.push("id".into());
        let mut params = vec![];
        let mut predicates = vec![];
        let mut defaults = BTreeMap::new();
        let mut equalities = BTreeMap::new();
        let mut creatable = table.mirror.is_none()
            && table
                .fields
                .iter()
                .any(|f| !f.read_only && f.source_column.is_none() && f.kind != FieldKind::Formula);
        for condition in &self.filters {
            let f = field(condition.field)?;
            let col = column(f.id);
            if f.kind == FieldKind::Formula || f.kind.related() {
                return Err(Invalid);
            }
            let writable = !f.read_only && f.source_column.is_none();
            if matches!(condition.op, Empty | Filled) {
                if condition.value.is_some() {
                    return Err(Invalid);
                }
                if condition.op == Empty && writable {
                    let key = f.id.0.to_string();
                    if equalities
                        .insert(key.clone(), Value::Null)
                        .is_some_and(|v| !v.is_null())
                    {
                        return Err(Invalid);
                    }
                    defaults.insert(key, Value::Null);
                }
                if condition.op == Filled && !writable {
                    creatable = false;
                }
                predicates.push(format!(
                    "{col} IS {}NULL",
                    if condition.op == Empty { "" } else { "NOT " }
                ));
                continue;
            }
            if !writable {
                creatable = false;
            }
            let s = condition.value.as_deref().ok_or(Invalid)?;
            if s.len() > 1024 || s.contains('\0') {
                return Err(Invalid);
            }
            let arg = format!("($1::jsonb->>{})", params.len());
            if condition.op == Contains {
                if s.is_empty() {
                    return Err(Invalid);
                }
                predicates.push(match f.kind {
                    FieldKind::Text => format!("strpos(lower({col}),lower({arg}))>0"),
                    FieldKind::MultiSelect if f.options.iter().any(|o| o == s) => {
                        format!("{col} ? {arg}")
                    }
                    _ => return Err(Invalid),
                });
                params.push(Value::String(s.into()));
                continue;
            }
            if matches!(f.kind, FieldKind::Attachment | FieldKind::MultiSelect) {
                return Err(Invalid);
            }
            if !matches!(condition.op, Eq | Ne)
                && !matches!(
                    f.kind,
                    FieldKind::Decimal
                        | FieldKind::Currency
                        | FieldKind::Percent
                        | FieldKind::Rating
                        | FieldKind::Date
                )
            {
                return Err(Invalid);
            }
            let value = match f.kind {
                FieldKind::Checkbox => Value::Bool(s.parse().map_err(|_| Invalid)?),
                _ => Value::String(s.into()),
            };
            let key = f.id.0.to_string();
            let validated = values::validate(f, &value)?;
            if condition.op == Eq {
                if equalities
                    .insert(key.clone(), validated.clone())
                    .is_some_and(|v| v != validated)
                {
                    return Err(Invalid);
                }
                if writable {
                    defaults.insert(key, validated.clone());
                }
            }
            let op = match condition.op {
                Eq => "=",
                Ne => "<>",
                Gt => ">",
                Lt => "<",
                Gte => ">=",
                Lte => "<=",
                _ => return Err(Invalid),
            };
            predicates.push(format!("{col} {op} {arg}::{}", f.kind.sql_type()));
            params.push(validated);
        }
        Ok(Plan {
            predicate: if predicates.is_empty() {
                "TRUE".into()
            } else {
                predicates.join(" AND ")
            },
            order: order.join(","),
            params: Value::Array(params),
            defaults,
            creatable,
        })
    }
}
impl Plan {
    // Recheck the filter under the same row lock held through the batch commit.
    pub(crate) async fn lock_match(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        id: TableId,
        record: RecordId,
    ) -> Result<i64, ServiceError> {
        let query = format!(
            "SELECT revision FROM {} WHERE $1::jsonb IS NOT NULL AND id=$2 AND {} FOR UPDATE",
            physical(id),
            self.predicate
        );
        sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(&self.params)
            .bind(record.0)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(ServiceError::NotFound)
    }
    pub async fn matches(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        id: TableId,
        record: RecordId,
    ) -> Result<bool, ServiceError> {
        let query = format!(
            "SELECT EXISTS(SELECT FROM {} WHERE $1::jsonb IS NOT NULL AND id=$2 AND {})",
            physical(id),
            self.predicate
        );
        Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .bind(&self.params)
            .bind(record.0)
            .fetch_one(&mut **tx)
            .await?)
    }
    pub async fn page(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        input: RecordQuery,
        limit: u32,
    ) -> Result<RecordPage, ServiceError> {
        // Rank only identifiers, so sorting never materializes entire attachments.
        let name = physical(table.id);
        let query = format!(
            "WITH ranked AS MATERIALIZED (SELECT id,row_number() OVER(ORDER BY {}) AS n FROM {name} WHERE $1::jsonb IS NOT NULL AND {}), slice AS (SELECT id,n FROM ranked WHERE n>coalesce((SELECT n FROM ranked WHERE id=$2),0) ORDER BY n LIMIT $3) SELECT {} AS record FROM {name} JOIN slice USING(id) ORDER BY slice.n",
            self.order,
            self.predicate,
            records::projection(table)
        );
        let rows = sqlx::query(sqlx::AssertSqlSafe(query))
            .bind(&self.params)
            .bind(input.after)
            .bind(i64::from(limit) + 1)
            .fetch_all(&mut **tx)
            .await?;
        let mut records = rows
            .into_iter()
            .map(records::decode)
            .collect::<Result<Vec<_>, _>>()?;
        let more = records.len() > limit as usize;
        records.truncate(limit as usize);
        jobs::calculate_or_cached(tx, table, &mut records).await?;
        let next_cursor = if more {
            records.last().map(|r| r.id.0)
        } else {
            None
        };
        Ok(RecordPage {
            records,
            next_cursor,
        })
    }
}

/// A temporary dashboard category. Null and empty text select different rows.
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LinkedFilter {
    pub field: Uuid,
    pub value: Option<String>,
}

impl Plan {
    pub(crate) fn narrow(
        &mut self,
        table: &ManagedTable,
        hidden: &[Uuid],
        filters: &[LinkedFilter],
    ) -> Result<(), ServiceError> {
        if filters.len() > 6 {
            return Err(ServiceError::InvalidInput);
        }
        let mut seen = HashSet::new();
        for filter in filters {
            let field = table
                .fields
                .iter()
                .find(|f| f.id.0 == filter.field)
                .filter(|f| !hidden.contains(&filter.field) && report_parents::scalar(f.kind))
                .ok_or(ServiceError::Forbidden)?;
            if !seen.insert(filter.field)
                || filter
                    .value
                    .as_ref()
                    .is_some_and(|v| v.len() > 16384 || v.contains('\0'))
            {
                return Err(ServiceError::InvalidInput);
            }
            let col = column(field.id);
            let param = self.bind_mark(filter.value.as_deref())?;
            let test = if field.kind.numeric() {
                if let Some(value) = &filter.value {
                    values::decimal(value)?;
                }
                format!("{col} IS NOT DISTINCT FROM {param}::numeric")
            } else {
                format!("{col}::text IS NOT DISTINCT FROM {param}")
            };
            self.predicate = format!("({}) AND ({test})", self.predicate);
        }
        Ok(())
    }
}
