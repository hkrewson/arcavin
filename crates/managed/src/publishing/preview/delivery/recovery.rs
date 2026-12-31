//! Recovery never transmits patches. Keep only the comparison keys, schema,
//! default mask and expected fingerprints until an attempt is resolved.
use super::*;
use arcavin_agent_protocol::{ComparisonReply, ComparisonTask, RecoveryPoll};

#[derive(Serialize, Deserialize)]
struct Evidence {
    comparison: Comparison,
    before: String,
    after: String,
    omitted: BTreeMap<String, Vec<usize>>,
    insert: bool,
    update: bool,
}
fn fingerprint(rows: &BTreeMap<String, Cells>) -> Result<String, ServiceError> {
    let bytes = serde_json::to_vec(rows).map_err(|_| ServiceError::Unavailable)?;
    Ok(arcavin_agents::hash(&bytes))
}
fn keyed(q: &Comparison, rows: Vec<Cells>) -> Result<BTreeMap<String, Cells>, ServiceError> {
    let mut map = BTreeMap::new();
    for row in rows {
        let key = row
            .first()
            .cloned()
            .flatten()
            .ok_or(ServiceError::InvalidInput)?;
        if row.len() != q.columns.len() || !q.keys.contains(&key) || map.insert(key, row).is_some()
        {
            return Err(ServiceError::InvalidInput);
        }
    }
    Ok(map)
}
pub(super) fn evidence(task: &PilotTask) -> Result<serde_json::Value, ServiceError> {
    let q = &task.comparison;
    let mut rows = keyed(q, task.before.clone())?;
    let before = fingerprint(&rows)?;
    let mut omitted = BTreeMap::new();
    for (key, patch) in q.keys.iter().zip(&task.patches) {
        let values = rows.entry(key.clone()).or_insert_with(|| {
            let mut values = vec![None; q.columns.len()];
            values[0] = Some(key.clone());
            omitted.insert(
                key.clone(),
                (1..q.columns.len())
                    .filter(|i| !patch.iter().any(|(j, _)| j == i))
                    .collect(),
            );
            values
        });
        for (i, v) in patch {
            values[*i] = v.clone()
        }
    }
    serde_json::to_value(Evidence {
        comparison: q.clone(),
        before,
        after: fingerprint(&rows)?,
        omitted,
        insert: task.insert,
        update: task.update,
    })
    .map_err(|_| ServiceError::Unavailable)
}
impl Evidence {
    fn classify(&self, rows: Vec<Cells>, unknown: bool) -> Result<&'static str, ServiceError> {
        let mut current = keyed(&self.comparison, rows)?;
        let unchanged = fingerprint(&current)? == self.before;
        for (key, indices) in &self.omitted {
            if let Some(row) = current.get_mut(key) {
                for i in indices {
                    row[*i] = None
                }
            }
        }
        Ok(if fingerprint(&current)? == self.after {
            "matched"
        } else if unchanged && unknown {
            "unchanged"
        } else {
            "different"
        })
    }
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct Control {
    paused: bool,
    revision: i64,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RecoveryAction {
    Pause,
    Resume,
    Reconcile,
}
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ChangeControl {
    request_id: Uuid,
    expected_revision: i64,
    destination_version: i64,
    action: RecoveryAction,
    preview_id: Option<Uuid>,
}
pub async fn get_control(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
) -> Result<Control, ServiceError> {
    let mut tx = pool.begin().await?;
    authorize(&arcavin_metadata::locked_actor(&mut tx, a).await?, ws)?;
    let (paused,revision)=sqlx::query_as("SELECT coalesce(c.paused,false),coalesce(c.revision,0) FROM metadata.destinations d
 LEFT JOIN metadata.publish_controls c ON c.workspace_id=d.workspace_id AND c.relation_digest=d.offer->>'relation_digest'
 WHERE d.workspace_id=$1 AND d.id=$2").bind(ws.0).bind(id).fetch_optional(&mut *tx).await?.ok_or(ServiceError::NotFound)?;
    Ok(Control { paused, revision })
}
async fn lock_control(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    relation: &str,
) -> Result<Control, ServiceError> {
    sqlx::query("INSERT INTO metadata.publish_controls(workspace_id,relation_digest,paused,revision,changed_at)
 VALUES($1,$2,false,0,'-infinity') ON CONFLICT DO NOTHING").bind(ws.0).bind(relation).execute(&mut **tx).await?;
    let (paused,revision)=sqlx::query_as("SELECT paused,revision FROM metadata.publish_controls WHERE workspace_id=$1 AND relation_digest=$2 FOR UPDATE")
 .bind(ws.0).bind(relation).fetch_one(&mut **tx).await?;
    Ok(Control { paused, revision })
}
pub(super) async fn require_running(
    tx: &mut Transaction<'_, Postgres>,
    ws: WorkspaceId,
    relation: &str,
    preview: Uuid,
) -> Result<(), ServiceError> {
    if lock_control(tx, ws, relation).await?.paused {
        return Err(ServiceError::Conflict);
    }
    let fresh:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM metadata.publish_previews p JOIN metadata.publish_controls c ON c.workspace_id=$1 AND c.relation_digest=$2
 WHERE p.id=$3 AND p.created_at>c.changed_at)").bind(ws.0).bind(relation).bind(preview).fetch_one(&mut **tx).await?;
    if !fresh {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}
pub async fn change_control(
    pool: &PgPool,
    a: &Actor,
    ws: WorkspaceId,
    id: Uuid,
    input: ChangeControl,
) -> Result<Control, ServiceError> {
    let mut cmd = Command::begin(
        pool,
        a,
        input.request_id,
        "publish.control",
        &(ws, id, &input),
    )
    .await?;
    authorize(&cmd.actor, ws)?;
    if let Some(v) = cmd.replay().await? {
        return Ok(v);
    }
    let d=sqlx::query("SELECT d.*,a.revoked_at IS NULL AND a.enrolled_at IS NOT NULL AND a.last_seen_at>now()-interval '60 seconds' online FROM metadata.destinations d JOIN metadata.agents a ON a.id=d.agent_id WHERE d.workspace_id=$1 AND d.id=$2 FOR UPDATE OF d").bind(ws.0).bind(id).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::NotFound)?;
    if d.try_get::<i64, _>("version")? != input.destination_version {
        return Err(ServiceError::Conflict);
    }
    let offer = d.try_get::<Json<DestinationOffer>, _>("offer")?.0;
    let relation = offer
        .relation_digest
        .as_deref()
        .ok_or(ServiceError::Conflict)?;
    let mut control = lock_control(&mut cmd.tx, ws, relation).await?;
    if input.expected_revision != control.revision {
        return Err(ServiceError::Conflict);
    }
    if matches!(input.action, RecoveryAction::Reconcile) {
        let preview = input.preview_id.ok_or(ServiceError::InvalidInput)?;
        let updated=sqlx::query("UPDATE metadata.publish_deliveries SET resolution='checking',check_token=NULL,check_until=clock_timestamp()+interval '60 seconds',check_version=$3,check_actor=$4,check_credential=$5
 WHERE preview_id=$1 AND destination_id=$2 AND relation_digest=$6 AND state IN ('unknown','unverified') AND evidence IS NOT NULL
 AND coalesce(resolution,'') IN ('','different','unavailable') AND deadline<clock_timestamp() RETURNING evidence")
 .bind(preview).bind(id).bind(d.try_get::<i64,_>("version")?).bind(cmd.actor.principal_id.0).bind(cmd.actor.token_id.0).bind(relation).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
        let e = updated.try_get::<Json<Evidence>, _>("evidence")?.0;
        if !d.try_get::<Option<bool>, _>("online")?.unwrap_or(false)
            || !d.try_get::<bool, _>("advertised")?
            || offer != e.comparison.offer
            || e.insert && !d.try_get::<bool, _>("allow_insert")?
            || e.update && !d.try_get::<bool, _>("allow_update")?
        {
            return Err(ServiceError::Conflict);
        }
    } else {
        let pause = matches!(input.action, RecoveryAction::Pause);
        if input.preview_id.is_some() || control.paused == pause {
            return Err(ServiceError::Conflict);
        }
        control.paused = pause;
        control.revision += 1;
        sqlx::query("UPDATE metadata.publish_controls SET paused=$3,revision=$4,changed_at=clock_timestamp() WHERE workspace_id=$1 AND relation_digest=$2")
 .bind(ws.0).bind(relation).bind(pause).bind(control.revision).execute(&mut *cmd.tx).await?;
        if pause {
            let cancelled=sqlx::query("UPDATE metadata.publish_deliveries SET state='cancelled',finished_at=clock_timestamp() WHERE workspace_id=$1 AND relation_digest=$2 AND state='queued' RETURNING *").bind(ws.0).bind(relation).fetch_all(&mut *cmd.tx).await?;
            for row in cancelled {
                audit(&mut cmd.tx, &row).await?
            }
        }
    }
    cmd.finish(
        control,
        "destination.control",
        id,
        json!({"action":input.action,"preview_id":input.preview_id}),
    )
    .await
}

async fn finish(
    tx: &mut Transaction<'_, Postgres>,
    row: &PgRow,
    result: &str,
) -> Result<(), ServiceError> {
    let resolved = matches!(result, "matched" | "unchanged");
    let ws = WorkspaceId(row.try_get("workspace_id")?);
    let preview: Uuid = row.try_get("preview_id")?;
    if resolved {
        sqlx::query("UPDATE metadata.publish_controls SET changed_at=clock_timestamp(),revision=revision+1 WHERE workspace_id=$1 AND relation_digest=$2").bind(ws.0).bind(row.try_get::<String,_>("relation_digest")?).execute(&mut **tx).await?;
    }
    sqlx::query("UPDATE metadata.publish_deliveries SET resolution=$2,checked_at=clock_timestamp(),check_token=NULL,check_until=NULL,evidence=CASE WHEN $3 THEN NULL ELSE evidence END WHERE preview_id=$1")
 .bind(preview).bind(result).bind(resolved).execute(&mut **tx).await?;
    arcavin_metadata::event_for(
        tx,
        ws,
        PrincipalId(row.try_get("check_actor")?),
        Some(TokenId(row.try_get("check_credential")?)),
        "destination.reconciliation",
        row.try_get("destination_id")?,
        json!({"preview_id":preview,"result":result}),
    )
    .await
}
async fn authorized(tx: &mut Transaction<'_, Postgres>, row: &PgRow) -> Result<bool, ServiceError> {
    let ws = WorkspaceId(row.try_get("workspace_id")?);
    let actor =
        match arcavin_metadata::locked_token_actor(tx, TokenId(row.try_get("check_credential")?))
            .await
        {
            Ok(actor) => actor,
            Err(ServiceError::Unauthenticated) => return Ok(false),
            Err(e) => return Err(e),
        };
    Ok(
        actor.principal_id.0 == row.try_get::<Uuid, _>("check_actor")?
            && authorize(&actor, ws).is_ok()
            && row.try_get::<i64, _>("version")? == row.try_get::<i64, _>("check_version")?,
    )
}
pub async fn exchange_recovery(
    pool: &PgPool,
    cert: &CertificateIdentity,
    poll: RecoveryPoll,
) -> Result<Option<ComparisonTask>, ServiceError> {
    let (mut tx, agent) = arcavin_agents::transport(pool, cert).await?;
    let token = poll.receipt.as_ref().map(|r| r.token);
    let row=sqlx::query("SELECT p.*,d.version FROM metadata.publish_deliveries p JOIN metadata.destinations d ON d.id=p.destination_id WHERE d.agent_id=$1 AND p.resolution='checking' AND p.check_until>clock_timestamp() AND p.check_token IS NOT DISTINCT FROM $2 ORDER BY p.created_at LIMIT 1 FOR UPDATE OF d,p SKIP LOCKED")
 .bind(agent).bind(token).fetch_optional(&mut *tx).await?;
    let Some(row) = row else { return Ok(None) };
    let evidence = row.try_get::<Json<Evidence>, _>("evidence")?.0;
    let task = if !authorized(&mut tx, &row).await? {
        finish(&mut tx, &row, "unavailable").await?;
        None
    } else if let Some(ComparisonReply { rows, .. }) = poll.receipt {
        let result = match rows {
            Some(rows) => evidence
                .classify(rows, row.try_get::<&str, _>("state")? == "unknown")
                .unwrap_or("unavailable"),
            None => "unavailable",
        };
        finish(&mut tx, &row, result).await?;
        None
    } else {
        let token = Uuid::new_v4();
        sqlx::query("UPDATE metadata.publish_deliveries SET check_token=$2 WHERE preview_id=$1")
            .bind(row.try_get::<Uuid, _>("preview_id")?)
            .bind(token)
            .execute(&mut *tx)
            .await?;
        Some(ComparisonTask {
            token,
            input: evidence.comparison,
        })
    };
    tx.commit().await?;
    Ok(task)
}
pub(super) async fn expire(tx: &mut Transaction<'_, Postgres>) -> Result<(), ServiceError> {
    let rows=sqlx::query("SELECT * FROM metadata.publish_deliveries WHERE resolution='checking' AND check_until<=now() FOR UPDATE SKIP LOCKED").fetch_all(&mut **tx).await?;
    for row in rows {
        finish(tx, &row, "unavailable").await?
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(key: &str, value: &str, note: &str) -> Cells {
        vec![Some(key.into()), Some(value.into()), Some(note.into())]
    }
    fn sample() -> Evidence {
        let task = PilotTask {
            token: Uuid::new_v4(),
            deadline: 0,
            comparison: Comparison {
                offer: DestinationOffer {
                    connector: Default::default(),
                    schema_digest: None,
                    pilot: true,
                    alias: "catalog".into(),
                    target_digest: "a".repeat(64),
                    relation_digest: Some("b".repeat(64)),
                    columns: vec![],
                    insert: true,
                    update: true,
                    verified: true,
                    table: arcavin_agent_protocol::TableRef {
                        schema: "reporting".into(),
                        table: "volumes".into(),
                    },
                },
                keys: vec!["A".into(), "B".into()],
                columns: vec!["id".into(), "label".into(), "note".into()],
            },
            insert: true,
            update: true,
            before: vec![row("A", "prior value", "keep")],
            patches: vec![
                vec![(1, Some("replacement value".into()))],
                vec![(1, Some("new value".into()))],
            ],
        };
        let saved = evidence(&task).unwrap();
        for text in ["prior value", "replacement value", "new value", "keep"] {
            assert!(!saved.to_string().contains(text));
        }
        serde_json::from_value(saved).unwrap()
    }
    #[test]
    fn matching_checks_preserved_columns_but_ignores_insert_defaults() {
        let e = sample();
        let b = row("B", "new value", "assigned by database");
        assert_eq!(
            e.classify(vec![b.clone(), row("A", "replacement value", "keep")], true)
                .unwrap(),
            "matched"
        );
        assert_eq!(
            e.classify(
                vec![b.clone(), row("A", "replacement value", "drift")],
                true
            )
            .unwrap(),
            "different"
        );
        assert_eq!(e.classify(vec![b.clone()], true).unwrap(), "different");
        assert!(e.classify(vec![b.clone(), b], true).is_err());
    }
    #[test]
    fn confirmed_commit_cannot_be_reclassified_as_unchanged() {
        let e = sample();
        let rows = vec![row("A", "prior value", "keep")];
        assert_eq!(e.classify(rows.clone(), true).unwrap(), "unchanged");
        assert_eq!(e.classify(rows, false).unwrap(), "different");
    }
}
