use super::*;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ScriptAction {
    source: String,
    read_fields: Vec<Uuid>,
    write_fields: Vec<Uuid>,
    dry_run: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(super) preparation: bool,
}
impl ScriptAction {
    pub(super) fn valid(&self, table: &ManagedTable) -> bool {
        let read: HashSet<_> = self.read_fields.iter().copied().collect();
        let write: HashSet<_> = self.write_fields.iter().copied().collect();
        (!self.preparation || (self.dry_run && !write.is_empty()))
            && !self.source.trim().is_empty()
            && self.source.len() <= 16384
            && read.len() == self.read_fields.len()
            && read.len() <= 16
            && write.len() == self.write_fields.len()
            && write.is_subset(&read)
            && read.iter().all(|id| {
                table.fields.iter().any(|f| {
                    f.id.0 == *id
                        && !f.kind.related()
                        && !matches!(
                            f.kind,
                            FieldKind::Formula | FieldKind::Attachment | FieldKind::Collaborator
                        )
                        && (!write.contains(id)
                            || (!f.read_only
                                && f.source_column.is_none()
                                && (self.preparation || table.mirror.is_none())))
                })
            })
    }
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct PreparationChange {
    record_id: Uuid,
    revision: i64,
    field_id: Uuid,
    field_name: String,
    before: Value,
    after: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    id: Uuid,
    values: BTreeMap<String, Value>,
}
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Reply {
    Success {
        updates: Vec<Patch>,
        message: String,
    },
    Failure {
        error: String,
    },
}

async fn invoke(path: &str, body: &[u8]) -> Result<Reply, &'static str> {
    let mut pipe = tokio::net::UnixStream::connect(path)
        .await
        .map_err(|_| "runner_unavailable")?;
    pipe.write_all(body)
        .await
        .map_err(|_| "runner_unavailable")?;
    pipe.shutdown().await.map_err(|_| "runner_unavailable")?;
    let mut bytes = Vec::new();
    pipe.take(16385)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "runner_unavailable")?;
    if bytes.len() > 16384 {
        return Err("output_limit");
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid_output")
}

pub(super) async fn execute(
    tx: &mut Transaction<'_, Postgres>,
    row: &PgRow,
    id: TableId,
    path: &str,
) -> Result<(&'static str, Option<&'static str>, Option<i64>), ServiceError> {
    let fail = |reason| Ok(("failed", Some(reason), None));
    let script = row
        .try_get::<sqlx::types::Json<ScriptAction>, _>("script")?
        .0;
    let table = catalog::calculation_table(tx, id).await?;
    if !script.valid(&table)
        || (script.preparation && row.try_get::<String, _>("origin")? != "manual")
    {
        return fail("invalid_fields");
    }
    let plan = compile(conditions(row)?, &table)?;
    let record: Option<Uuid> = row.try_get("record_id")?;
    let mut projection = table.clone();
    projection
        .fields
        .retain(|f| script.read_fields.contains(&f.id.0));
    projection.mirror = None;
    // Only published rows participate in mirror preparation.
    let present = if script.preparation && table.mirror.is_some() {
        format!(
            "AND id IN (SELECT record_id FROM metadata.mirror_records WHERE table_id='{}'::uuid AND present)",
            id.0
        )
    } else {
        String::new()
    };
    let query = format!(
        "SELECT CASE WHEN octet_length(item::text)<=131072 THEN item END FROM
    (SELECT {} item FROM {} WHERE $1::jsonb IS NOT NULL AND ($2::uuid IS NULL OR id=$2)
     AND ({}) {present} ORDER BY id LIMIT 26) q",
        records::projection(&projection),
        physical(id),
        plan.predicate
    );
    let input: Vec<Option<Value>> = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
        .bind(&plan.params)
        .bind(record)
        .fetch_all(&mut **tx)
        .await?;
    if input.len() > 25 || input.iter().any(Option::is_none) {
        return fail("input_limit");
    }
    let items: Vec<_> = input.into_iter().flatten().collect();
    if items.is_empty() {
        return Ok(("skipped", Some("no_match"), Some(0)));
    }
    if record.is_some() && items[0]["revision"].as_i64() != row.try_get("record_revision")? {
        return Ok(("skipped", Some("revision_changed"), None));
    }
    let run: Uuid = row.try_get("run_id")?;
    let body=json!({"source":script.source,"records":items,"tableId":id,"runId":run,
    "trigger":row.try_get::<String,_>("origin")?,"fields":script.read_fields,"writable":script.write_fields,"dryRun":script.dry_run}).to_string();
    if body.len() > 131072 {
        return fail("input_limit");
    }
    let (updates, message) = match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        invoke(path, body.as_bytes()),
    )
    .await
    {
        Err(_) => return fail("timeout"),
        Ok(Err(reason)) => return fail(reason),
        Ok(Ok(Reply::Failure { error })) => {
            return fail(match error.as_str() {
                "resource_limit" => "resource_limit",
                "syntax" => "syntax",
                "timeout" => "timeout",
                "output_limit" => "output_limit",
                "busy" => "runner_busy",
                _ => "exception",
            });
        }
        Ok(Ok(Reply::Success { updates, message })) => (updates, message),
    };
    if message.len() > 512 || message.contains('\0') || updates.len() > items.len() {
        return fail("output_limit");
    }
    let mut seen = HashSet::new();
    let count = updates.len() as i32;
    // The guest cannot select other rows, supply its own revision, or issue SQL.
    // Apply in record order so overlapping runs acquire locks consistently.
    let mut updates = updates;
    updates.sort_by_key(|p| p.id);
    worker::authority(tx, row).await?;
    let mut changes = Vec::new();
    for patch in updates {
        let Some(original) = items.iter().find(|r| r["id"] == patch.id.to_string()) else {
            return fail("invalid_patch");
        };
        if !seen.insert(patch.id)
            || patch.values.is_empty()
            || patch
                .values
                .keys()
                .any(|k| !script.write_fields.iter().any(|f| f.to_string() == *k))
        {
            return fail("invalid_patch");
        }
        records::check_write(&table, &patch.values)?;
        let revision = original["revision"]
            .as_i64()
            .ok_or(ServiceError::InvalidInput)?;
        if script.dry_run {
            let validated = values::values(&table, &patch.values)?;
            if script.preparation {
                for (key, after) in validated {
                    let before = &original["values"][&key];
                    if before == &after {
                        continue;
                    }
                    let field = table
                        .fields
                        .iter()
                        .find(|f| f.id.0.to_string() == key)
                        .ok_or(ServiceError::InvalidInput)?;
                    changes.push(PreparationChange {
                        record_id: patch.id,
                        revision,
                        field_id: field.id.0,
                        field_name: field.name.clone(),
                        before: before.clone(),
                        after,
                    });
                }
            }
            continue;
        }
        records::apply_update(tx, &table, RecordId(patch.id), revision, &patch.values).await?;
        arcavin_metadata::event_for(
            tx,
            table.workspace_id,
            PrincipalId(row.try_get("principal_id")?),
            row.try_get::<Option<Uuid>, _>("credential_id")?
                .map(TokenId),
            "record.updated",
            patch.id,
            json!({"table_id":id,"revision":revision+1,"automation_run_id":run}),
        )
        .await?;
    }
    if script.preparation {
        let payload = json!(changes);
        if payload.to_string().len() > 220_000 {
            return fail("output_limit");
        }
        sqlx::query(
            "INSERT INTO metadata.preparation_previews(automation_id,run_id,changes)
        VALUES ($1,$2,$3) ON CONFLICT(automation_id) DO UPDATE SET
        run_id=excluded.run_id, changes=excluded.changes, expires_at=excluded.expires_at",
        )
        .bind(row.try_get::<Uuid, _>("id")?)
        .bind(run)
        .bind(payload)
        .execute(&mut **tx)
        .await?;
    }
    sqlx::query("UPDATE metadata.automation_runs SET script_message=$2,script_updates=$3,script_dry_run=$4 WHERE id=$1")
    .bind(run).bind(message).bind(count).bind(script.dry_run).execute(&mut **tx).await?;
    Ok(("matched", None, Some(items.len() as i64)))
}
