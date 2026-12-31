// One snapshot supplies counts and independently paged lanes. Rank identifiers
// before projecting values so even wide records are loaded only for visible cards.
use crate::*;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub struct BoardPage {
    pub field: Uuid,
    pub counts: Vec<i64>,
    pub pages: Vec<i64>,
    pub size: i64,
}

impl layout::Plan {
    pub(crate) async fn board(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        field: Uuid,
        pages: Option<String>,
    ) -> Result<(RecordPage, BoardPage), ServiceError> {
        let f = table
            .fields
            .iter()
            .find(|f| f.id.0 == field)
            .ok_or(ServiceError::Forbidden)?;
        let options = match f.kind {
            FieldKind::Checkbox => vec!["false".to_owned(), "true".to_owned()],
            FieldKind::SingleSelect => f.options.clone(),
            _ => return Err(ServiceError::InvalidInput),
        };
        let lanes = options.len() + 1;
        let mut pages = match pages {
            None => vec![0; lanes],
            Some(s) => s
                .split(',')
                .map(|n| {
                    n.parse::<u32>()
                        .map(i64::from)
                        .map_err(|_| ServiceError::InvalidInput)
                })
                .collect::<Result<Vec<_>, _>>()?,
        };
        if pages.len() != lanes {
            return Err(ServiceError::InvalidInput);
        }
        let size = 20.min(200 / lanes as i64);
        let name = physical(table.id);
        let sql = format!(
            "WITH filtered AS (
                SELECT *, coalesce(array_position($2::text[], {}::text),cardinality($2)+1) AS lane
                FROM {name} WHERE $1::jsonb IS NOT NULL AND {}
            ), ranked AS (
                SELECT id,lane,count(*) OVER (PARTITION BY lane) AS total,
                    (row_number() OVER (PARTITION BY lane ORDER BY {})-1)/$4::bigint AS page_no
                FROM filtered
            )
            SELECT {} AS record,lane,total,page_no FROM ranked JOIN {name} USING(id)
            WHERE page_no=least(($3::bigint[])[lane],(total-1)/$4) ORDER BY lane,{}",
            column(f.id),
            self.predicate,
            self.order,
            records::projection(table),
            self.order
        );
        let rows = sqlx::query(sqlx::AssertSqlSafe(sql))
            .bind(&self.params)
            .bind(options)
            .bind(&pages)
            .bind(size)
            .fetch_all(&mut **tx)
            .await?;
        let mut counts = vec![0; lanes];
        pages.fill(0);
        let mut records = Vec::with_capacity(rows.len());
        for row in rows {
            let index = (row.try_get::<i32, _>("lane")? - 1) as usize;
            counts[index] = row.try_get("total")?;
            pages[index] = row.try_get("page_no")?;
            records.push(records::decode(row)?);
        }
        jobs::calculate_or_cached(tx, table, &mut records).await?;
        Ok((
            RecordPage {
                records,
                next_cursor: None,
            },
            BoardPage {
                field,
                counts,
                pages,
                size,
            },
        ))
    }
}
