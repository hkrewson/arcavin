//! Pair membership suspends independent dispatch. Shared dispatch is a separate step.
use super::*;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum CaptureMode {
    Separate,
    SharedSnapshot,
}

pub(super) fn snapshots_enabled() -> bool {
    std::env::var("ARCAVIN_PAIR_SNAPSHOTS").as_deref() == Ok("true")
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "mode", rename_all = "snake_case", deny_unknown_fields)]
pub enum PairCadence {
    Manual {},
    Shared { interval_minutes: i32 },
}

impl PairCadence {
    fn minutes(&self) -> Result<Option<i32>, ServiceError> {
        let value = match self {
            Self::Manual {} => None,
            Self::Shared { interval_minutes } => Some(*interval_minutes),
        };
        interval(value)?;
        Ok(value)
    }
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum PairChange {
    Create {
        relationship_id: Uuid,
        parent_version: i64,
        child_version: i64,
        cadence: PairCadence,
    },
    Configure {
        id: Uuid,
        expected_version: i64,
        cadence: PairCadence,
    },
    SetCapture {
        id: Uuid,
        expected_version: i64,
        capture_mode: CaptureMode,
    },
    Unpair {
        id: Uuid,
        expected_version: i64,
    },
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ChangeMirrorPair {
    pub request_id: Uuid,
    pub change: PairChange,
}

#[derive(Serialize, Deserialize, ToSchema, sqlx::FromRow)]
pub struct MirrorPair {
    id: Uuid,
    relationship_id: Uuid,
    version: i64,
    capture_mode: CaptureMode,
    parent_table: Uuid,
    child_table: Uuid,
    interval_minutes: Option<i32>,
    next_run_at: Option<DateTime<Utc>>,
    schedule_due_at: Option<DateTime<Utc>>,
    missed_intervals: i64,
    schedule_blocked_reason: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct MirrorPairs {
    enabled: bool,
    pairs: Vec<MirrorPair>,
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct PairReceipt {
    id: Uuid,
    version: i64,
    removed: bool,
}

pub(super) fn enabled() -> bool {
    std::env::var("ARCAVIN_MIRROR_PAIRS").as_deref() == Ok("true")
}

pub async fn mirror_pairs(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
) -> Result<MirrorPairs, ServiceError> {
    manage(actor, ws)?;
    let pairs = sqlx::query_as::<_, MirrorPair>(
        "SELECT p.id,p.relationship_id,p.version,p.capture_mode,p.interval_minutes,p.next_run_at,p.schedule_due_at,p.missed_intervals,p.schedule_blocked_reason,r.parent_table,r.child_table
         FROM metadata.mirror_pairs p JOIN metadata.relationships r ON r.id=p.relationship_id
         WHERE r.workspace_id=$1 ORDER BY p.id",
    )
    .bind(ws.0)
    .fetch_all(pool)
    .await?;
    Ok(MirrorPairs {
        enabled: enabled(),
        pairs,
    })
}

pub async fn change_mirror_pair(
    pool: &PgPool,
    actor: &Actor,
    ws: WorkspaceId,
    input: ChangeMirrorPair,
) -> Result<PairReceipt, ServiceError> {
    let mut cmd =
        Command::begin(pool, actor, input.request_id, "mirror.pair", &(ws, &input)).await?;
    manage(&cmd.actor, ws)?;
    if let Some(receipt) = cmd.replay().await? {
        return Ok(receipt);
    }
    // Keep recovery available after an operator disables pairing or revokes the source.
    let removed = matches!(input.change, PairChange::Unpair { .. });
    if !enabled() && !removed {
        return Err(ServiceError::Forbidden);
    }
    // Owners must still be able to pause after a capability is withdrawn.
    let pausing = matches!(
        input.change,
        PairChange::Configure {
            cadence: PairCadence::Manual {},
            ..
        }
    );
    let mut audit = serde_json::json!({});
    let (id, version, event) = match input.change {
        PairChange::Create {
            relationship_id,
            parent_version,
            child_version,
            cadence,
        } => {
            let minutes = cadence.minutes()?;
            let (parent, child, source) = sqlx::query_as::<_, (Uuid, Uuid, Uuid)>(
                "SELECT r.parent_table,r.child_table,m.source_id FROM metadata.relationships r
                 JOIN metadata.mirrors m ON m.table_id=r.parent_table AND m.workspace_id=r.workspace_id
                 WHERE r.workspace_id=$1 AND r.id=$2 AND r.mirror_parent_field IS NOT NULL
                 AND r.parent_table<>r.child_table")
                .bind(ws.0).bind(relationship_id).fetch_optional(&mut *cmd.tx).await?
                .ok_or(ServiceError::NotFound)?;
            source_lock(&mut cmd.tx, ws, source).await?;
            let tables = [parent, child];
            let locked = sqlx::query_scalar::<_, Uuid>(
                "SELECT table_id FROM metadata.mirrors WHERE workspace_id=$1 AND source_id=$2
                 AND ((table_id=$3 AND version=$4) OR (table_id=$5 AND version=$6))
                 AND pair_id IS NULL AND schedule_transfer='standard'
                 ORDER BY table_id FOR UPDATE",
            )
            .bind(ws.0)
            .bind(source)
            .bind(parent)
            .bind(parent_version)
            .bind(child)
            .bind(child_version)
            .fetch_all(&mut *cmd.tx)
            .await?;
            if locked.len() != 2 {
                return Err(ServiceError::Conflict);
            }
            idle(&mut cmd.tx, &tables).await?;
            let id = Uuid::new_v4();
            sqlx::query("INSERT INTO metadata.mirror_pairs(id,relationship_id,interval_minutes,next_run_at) VALUES($1,$2,$3,statement_timestamp()+make_interval(mins=>$3))")
                .bind(id).bind(relationship_id).bind(minutes).execute(&mut *cmd.tx).await?;
            sqlx::query("UPDATE metadata.mirrors SET pair_id=$1,enabled=false,next_run_at=NULL,version=version+1 WHERE table_id=ANY($2)")
                .bind(id).bind(&tables[..]).execute(&mut *cmd.tx).await?;
            (id, 1, "mirror.paired")
        }
        PairChange::Configure {
            id,
            expected_version,
            cadence,
        } => {
            let version = sqlx::query_scalar::<_, i64>(
                "UPDATE metadata.mirror_pairs p SET interval_minutes=$4,version=p.version+1,
                 next_run_at=statement_timestamp()+make_interval(mins=>$4),
                 schedule_due_at=NULL,missed_intervals=0,schedule_blocked_reason=NULL
                 FROM metadata.relationships r WHERE r.workspace_id=$1 AND r.id=p.relationship_id
                 AND p.id=$2 AND p.version=$3 RETURNING p.version",
            )
            .bind(ws.0)
            .bind(id)
            .bind(expected_version)
            .bind(cadence.minutes()?)
            .fetch_optional(&mut *cmd.tx)
            .await?
            .ok_or(ServiceError::Conflict)?;
            (id, version, "mirror.pair_configured")
        }
        PairChange::SetCapture {
            id,
            expected_version,
            capture_mode,
        } => {
            let version = sqlx::query_scalar::<_, i64>(
                "UPDATE metadata.mirror_pairs p SET capture_mode=$4,version=p.version+1
                 FROM metadata.relationships r WHERE r.workspace_id=$1 AND r.id=p.relationship_id
                 AND p.id=$2 AND p.version=$3 RETURNING p.version",
            )
            .bind(ws.0)
            .bind(id)
            .bind(expected_version)
            .bind(capture_mode)
            .fetch_optional(&mut *cmd.tx)
            .await?
            .ok_or(ServiceError::Conflict)?;
            audit["capture_mode"] = serde_json::json!(capture_mode);
            (id, version, "mirror.pair_capture_changed")
        }
        PairChange::Unpair {
            id,
            expected_version,
        } => {
            let version = sqlx::query_scalar::<_, i64>(
                "SELECT p.version FROM metadata.mirror_pairs p JOIN metadata.relationships r ON r.id=p.relationship_id
                 WHERE r.workspace_id=$1 AND p.id=$2 AND p.version=$3 FOR UPDATE OF p")
                .bind(ws.0).bind(id).bind(expected_version).fetch_optional(&mut *cmd.tx).await?.ok_or(ServiceError::Conflict)?;
            let tables = sqlx::query_scalar::<_, Uuid>(
                "SELECT table_id FROM metadata.mirrors WHERE workspace_id=$1 AND pair_id=$2 ORDER BY table_id FOR UPDATE",
            )
                .bind(ws.0).bind(id).fetch_all(&mut *cmd.tx).await?;
            if tables.len() != 2 {
                return Err(ServiceError::Conflict);
            }
            idle(&mut cmd.tx, &tables).await?;
            sqlx::query(
                "UPDATE metadata.mirrors SET pair_id=NULL,version=version+1 WHERE pair_id=$1",
            )
            .bind(id)
            .execute(&mut *cmd.tx)
            .await?;
            sqlx::query("DELETE FROM metadata.mirror_pairs WHERE id=$1")
                .bind(id)
                .execute(&mut *cmd.tx)
                .await?;
            (id, version, "mirror.unpaired")
        }
    };
    if !removed {
        let active = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT FROM metadata.sync_runs r JOIN metadata.mirrors m USING(table_id)
             WHERE m.pair_id=$1 AND r.state IN ('queued','extracting','staged'))",
        )
        .bind(id)
        .fetch_one(&mut *cmd.tx)
        .await?;
        if active {
            return Err(ServiceError::Conflict);
        }
        PairAuthorization::validate_settings(&mut cmd.tx, &cmd.actor, id, version, pausing).await?;
    }
    audit["version"] = serde_json::json!(version);
    cmd.finish(
        PairReceipt {
            id,
            version,
            removed,
        },
        event,
        id,
        audit,
    )
    .await
}

// Check in a fresh statement after acquiring both locks so a concurrent start is visible.
pub(super) async fn idle(
    tx: &mut Transaction<'_, Postgres>,
    tables: &[Uuid],
) -> Result<(), ServiceError> {
    if sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT FROM metadata.sync_runs WHERE table_id=ANY($1) AND state IN ('queued','extracting','staged'))",
    )
        .bind(tables).fetch_one(&mut **tx).await? {
        return Err(ServiceError::Conflict);
    }
    Ok(())
}
