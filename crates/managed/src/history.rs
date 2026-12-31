use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use utoipa::ToSchema;

#[derive(Default)]
pub(crate) struct Changes {
    rows: Vec<RecordPatch>,
    fields: BTreeSet<Uuid>,
    unsupported: bool,
    bytes: usize,
}

impl Changes {
    pub async fn update(
        &mut self,
        tx: &mut Transaction<'_, Postgres>,
        table: &ManagedTable,
        id: RecordId,
        revision: i64,
        cells: &BTreeMap<String, Value>,
    ) -> Result<RecordView, ServiceError> {
        let query = format!(
            "SELECT {} AS record FROM {} WHERE id=$1 AND revision=$2 FOR UPDATE",
            records::projection(table),
            physical(table.id)
        );
        let old = records::decode(
            sqlx::query(sqlx::AssertSqlSafe(query))
                .bind(id.0)
                .bind(revision)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or(ServiceError::Conflict)?,
        )?;
        let new = records::decode(records::apply_update(tx, table, id, revision, cells).await?)?;
        let mut values = BTreeMap::new();
        let mut changed = false;
        for f in &table.fields {
            let key = f.id.0.to_string();
            if !cells.contains_key(&key) || old.values.get(&key) == new.values.get(&key) {
                continue;
            }
            changed = true;
            self.fields.insert(f.id.0);
            self.unsupported |= f.kind == FieldKind::Attachment;
            if !self.unsupported {
                let previous = old.values.get(&key).unwrap_or(&Value::Null);
                self.bytes += previous.to_string().len() + key.len() + 5;
                self.unsupported = self.bytes > 1024 * 1024;
                if !self.unsupported {
                    values.insert(key, previous.clone());
                }
            }
        }
        if changed {
            self.rows.push(RecordPatch {
                id,
                expected_revision: new.revision,
                values,
            })
        }
        Ok(new)
    }

    pub async fn save(
        self,
        cmd: &mut Command<'_>,
        table: &ManagedTable,
    ) -> Result<(), ServiceError> {
        if self.rows.is_empty() {
            return Ok(());
        }
        let inverse = if self.unsupported {
            None
        } else {
            Some(sqlx::types::Json(&self.rows))
        };
        sqlx::query("INSERT INTO metadata.record_history(workspace_id,table_id,actor_id,table_version,field_ids,record_ids,revisions,inverse) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(table.workspace_id.0).bind(table.id.0).bind(cmd.actor.principal_id.0).bind(table.version)
        .bind(self.fields.into_iter().collect::<Vec<_>>()).bind(self.rows.iter().map(|r|r.id.0).collect::<Vec<_>>())
        .bind(self.rows.iter().map(|r|r.expected_revision).collect::<Vec<_>>()).bind(inverse).execute(&mut *cmd.tx).await?;
        // Keep summary metadata while retiring prior values outside the recent window.
        sqlx::query(
            "UPDATE metadata.record_history SET inverse=NULL
          WHERE table_id=$1 AND inverse IS NOT NULL AND (changed_at,id) <
          (SELECT changed_at,id FROM metadata.record_history WHERE table_id=$1
           ORDER BY changed_at DESC,id DESC OFFSET 49 LIMIT 1)",
        )
        .bind(table.id.0)
        .execute(&mut *cmd.tx)
        .await?;
        Ok(())
    }
}

#[derive(Serialize, ToSchema)]
pub struct RecordChange {
    id: Uuid,
    actor: String,
    changed_at: String,
    field_ids: Vec<Uuid>,
    record_ids: Vec<Uuid>,
    state: String,
    undone_at: Option<String>,
}
#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UndoChange {
    pub request_id: Uuid,
    pub change_id: Uuid,
}

pub async fn record_history(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
) -> Result<Vec<RecordChange>, ServiceError> {
    let mut tx = pool.begin().await?;
    let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
    let table = catalog::load_table(&mut tx, &actor, ws, id, Action::TableRead).await?;
    let visible = table.fields.iter().map(|f| f.id.0).collect::<Vec<_>>();
    let query = format!(
        r#"SELECT h.id, p.display_name, h.actor_id, h.table_version, h.field_ids,h.record_ids,
    to_char(h.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS changed,
    to_char(h.undone_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS undone,
    h.inverse IS NOT NULL AS supported,
    NOT EXISTS (SELECT FROM unnest(h.record_ids,h.revisions) t(id,rev)
    LEFT JOIN {} r ON r.id=t.id WHERE r.revision IS DISTINCT FROM t.rev) AS current
    FROM metadata.record_history h JOIN metadata.principals p ON h.actor_id=p.id
    WHERE h.workspace_id=$1 AND h.table_id=$2 AND h.field_ids <@ $3
    ORDER BY h.changed_at DESC,h.id DESC LIMIT 50"#,
        physical(id)
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(ws.0)
        .bind(id.0)
        .bind(visible)
        .fetch_all(&mut *tx)
        .await?;
    let mut result = vec![];
    for row in rows {
        let field_ids: Vec<Uuid> = row.try_get("field_ids")?;
        let undone_at: Option<String> = row.try_get("undone")?;
        let state = if undone_at.is_some() {
            "undone"
        } else if !row.try_get::<bool, _>("supported")? {
            "unsupported"
        } else if row.try_get::<Uuid, _>("actor_id")? != actor.principal_id.0 {
            "other_actor"
        } else if field_ids
            .iter()
            .any(|k| !table.fields.iter().any(|f| f.id.0 == *k && !f.read_only))
        {
            "read_only"
        } else if row.try_get::<i64, _>("table_version")? != table.version
            || !row.try_get::<bool, _>("current")?
        {
            "stale"
        } else {
            "available"
        };
        result.push(RecordChange {
            id: row.try_get("id")?,
            actor: row.try_get("display_name")?,
            changed_at: row.try_get("changed")?,
            field_ids,
            record_ids: row.try_get("record_ids")?,
            state: state.into(),
            undone_at,
        });
    }
    Ok(result)
}

pub async fn undo_change(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    id: TableId,
    input: UndoChange,
) -> Result<BatchResult, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        actor,
        input.request_id,
        "record.undo",
        &(ws, id, &input),
    )
    .await?;
    let table = catalog::load_table(&mut cmd.tx, &cmd.actor, ws, id, Action::TableWrite).await?;
    let row=sqlx::query("SELECT table_version,field_ids,inverse FROM metadata.record_history WHERE workspace_id=$1 AND table_id=$2 AND id=$3 AND actor_id=$4 FOR UPDATE")
    .bind(ws.0).bind(id.0).bind(input.change_id).bind(cmd.actor.principal_id.0).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::NotFound)?;
    for k in row.try_get::<Vec<Uuid>, _>("field_ids")? {
        if !table.fields.iter().any(|f| f.id.0 == k && !f.read_only) {
            return Err(ServiceError::Forbidden);
        }
    }
    if let Some(done) = cmd.replay().await? {
        return Ok(done);
    }
    if row.try_get::<i64, _>("table_version")? != table.version {
        return Err(ServiceError::Conflict);
    }
    let rows = row
        .try_get::<Option<sqlx::types::Json<Vec<RecordPatch>>>, _>("inverse")?
        .ok_or(ServiceError::Conflict)?
        .0;
    let mut ids = vec![];
    let mut revisions = vec![];
    for r in rows {
        records::check_write(&table, &r.values)?;
        records::apply_update(&mut cmd.tx, &table, r.id, r.expected_revision, &r.values).await?;
        ids.push(r.id);
        revisions.push(r.expected_revision + 1);
    }
    sqlx::query(
        "UPDATE metadata.record_history SET undone_at=clock_timestamp(), inverse=NULL WHERE id=$1",
    )
    .bind(input.change_id)
    .execute(&mut *cmd.tx)
    .await?;
    let details = serde_json::json!({"table_id":id,"operation":"update","undo_of":input.change_id,"count":ids.len(),"record_ids":ids,"revisions":revisions});
    cmd.finish(BatchResult { ids }, "record.batch", id.0, details)
        .await
}
