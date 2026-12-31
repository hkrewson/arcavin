//! Opt-in PostgreSQL pilot. Never retry an uncertain commit.
use super::*;
use std::collections::BTreeSet;

pub async fn publish(n: &NetworkSource, task: &PilotTask) -> PilotOutcome {
    execute_once(n, task).await.unwrap_or(PilotOutcome::Failed)
}
fn expired(task: &PilotTask) -> bool {
    chrono::Utc::now().timestamp() >= task.deadline
}

async fn execute_once(n: &NetworkSource, task: &PilotTask) -> Result<PilotOutcome, sqlx::Error> {
    use PilotOutcome::*;
    let q = &task.comparison;
    let o = &q.offer;
    if expired(task)
        || !o.pilot
        || !o.verified
        || !o.valid()
        || task.insert && !o.insert
        || task.update && !o.update
        || q.keys.is_empty()
        || q.keys.len() > 100
        || q.keys.len() != task.patches.len()
        || q.keys.iter().collect::<BTreeSet<_>>().len() != q.keys.len()
        || q.columns.iter().collect::<BTreeSet<_>>().len() != q.columns.len()
    {
        return Ok(Failed);
    }
    let Some(mut tx) = destination_tx(n, true).await? else {
        return Ok(Failed);
    };
    if !fence(&mut tx, q).await? || expired(task) {
        return Ok(Failed);
    }
    sqlx::query("SET LOCAL lock_timeout='2s'")
        .execute(&mut *tx)
        .await?;
    let Some(mut current) = compare_tx(&mut tx, q, task.update).await? else {
        return Ok(Conflict);
    };
    let mut before = task.before.clone();
    current.sort();
    before.sort();
    if current != before {
        return Ok(Conflict);
    }
    let table = format!("{}.{}", ident(&o.table.schema), ident(&o.table.table));
    // Restrict the pilot to plain tables with no custom write hooks.
    if sqlx::query_scalar::<_,bool>("SELECT relhasrules OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal) OR EXISTS(SELECT FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) FROM pg_class c WHERE oid=$1::text::regclass").bind(&table).fetch_one(&mut *tx).await?{return Ok(Failed)}
    let columns = q
        .columns
        .iter()
        .map(|name| o.columns.iter().find(|c| c.name == *name))
        .collect::<Option<Vec<_>>>();
    let Some(columns) = columns else {
        return Ok(Failed);
    };
    let mut expected = Vec::new();
    let mut writes = 0;
    for (key, patch) in q.keys.iter().zip(&task.patches) {
        let prior = before.iter().find(|r| r[0].as_ref() == Some(key));
        let insert = prior.is_none();
        if insert && !task.insert || !insert && !task.update && !patch.is_empty() {
            return Ok(Failed);
        }
        let mut cells = prior.cloned().unwrap_or_else(|| vec![None; columns.len()]);
        cells[0] = Some(key.clone());
        let mut indices = vec![0];
        for (i, v) in patch {
            if *i >= columns.len()
                || indices.contains(i)
                || v.is_none() && !columns[*i].nullable
                || v.as_ref().is_some_and(|x| x.len() > 4096)
            {
                return Ok(Failed);
            }
            cells[*i] = v.clone();
            indices.push(*i);
        }
        if insert || !patch.is_empty() {
            // compare_tx checked these catalog types against the fixed scalar set.
            let names = indices
                .iter()
                .map(|i| ident(&columns[*i].name))
                .collect::<Vec<_>>();
            let casts = indices
                .iter()
                .enumerate()
                .map(|(j, i)| format!("${}::text::{}", j + 1, columns[*i].data_type))
                .collect::<Vec<_>>();
            let sql = if insert {
                format!(
                    "INSERT INTO {table} ({}) VALUES ({})",
                    names.join(","),
                    casts.join(",")
                )
            } else {
                let set = names
                    .iter()
                    .zip(&casts)
                    .skip(1)
                    .map(|(c, v)| format!("{c}={v}"))
                    .collect::<Vec<_>>()
                    .join(",");
                format!(
                    "UPDATE ONLY {table} SET {set} WHERE {}={}",
                    names[0], casts[0]
                )
            };
            let mut stmt = sqlx::query(sqlx::AssertSqlSafe(sql));
            for i in &indices {
                stmt = stmt.bind(cells[*i].as_deref())
            }
            if stmt.execute(&mut *tx).await?.rows_affected() != 1 {
                return Ok(Conflict);
            }
            writes += 1;
        }
        expected.push((cells, insert, indices));
    }
    if writes == 0 {
        return Ok(Failed);
    }
    let Some(mut observed) = compare_tx(&mut tx, q, false).await? else {
        return Ok(Failed);
    };
    if observed.len() != expected.len()
        || expected.iter().any(|(cells, insert, indices)| {
            !observed.iter().any(|row| {
                if *insert {
                    indices.iter().all(|i| row[*i] == cells[*i])
                } else {
                    row == cells
                }
            })
        })
    {
        return Ok(Failed);
    }
    if expired(task) {
        return Ok(Failed);
    }
    if tx.commit().await.is_err() {
        return Ok(Unknown);
    }
    observed.sort();
    if let Ok(Some(mut after)) = compare_destination(n, q).await {
        after.sort();
        if after == observed {
            return Ok(Verified);
        }
    }
    Ok(Unverified)
}

// A recovery read must not pass a still-running transaction on this target.
async fn fence(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    q: &Comparison,
) -> Result<bool, sqlx::Error> {
    let Some(relation) = &q.offer.relation_digest else {
        return Ok(false);
    };
    sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0))")
        .bind(relation)
        .fetch_one(&mut **tx)
        .await
}

pub async fn recover_destination(
    n: &NetworkSource,
    q: &Comparison,
) -> Result<Option<Cells>, sqlx::Error> {
    let Some(mut tx) = destination_tx(n, false).await? else {
        return Ok(None);
    };
    // Observe any commit that finished just before the fence was acquired.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED, READ ONLY")
        .execute(&mut *tx)
        .await?;
    if !q.offer.pilot || !fence(&mut tx, q).await? {
        return Ok(None);
    }
    compare_tx(&mut tx, q, false).await
}
