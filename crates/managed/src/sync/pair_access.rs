//! Server-only authority for one pair operation. Never accept a binding from a client.
use super::*;
#[path = "pair_runs.rs"]
mod runs;
#[path = "pair_snapshot.rs"]
mod snapshot;
pub use runs::{
    CancelPairRefresh, PairRefresh, StartPairRefresh, cancel_pair_refresh, start_pair_refresh,
};
pub(super) use runs::{advance_pair, schedule_pair};
pub use snapshot::SharedPairRequest;

#[derive(PartialEq, Eq, Serialize)]
struct Member {
    table: TableId,
    field: FieldId,
    principal: PrincipalId,
    grant: TokenId,
    definition: i64,
    catalog: i64,
    source_table: TableRef,
    // Already serialized in scope for existing pair bindings.
    #[serde(skip)]
    incremental: bool,
    scope: serde_json::Value,
}

/// Bind the requester separately from the two stored grants. None of these
/// credentials alone permits publication of the other member.
#[derive(PartialEq, Eq, Serialize)]
pub struct PairAuthorization {
    workspace: WorkspaceId,
    principal: PrincipalId,
    token: TokenId,
    pair: Uuid,
    version: i64,
    relationship: Uuid,
    relationship_version: i64,
    source: Uuid,
    agent: Uuid,
    source_version: i64,
    agent_version: i64,
    target: serde_json::Value,
    members: [Member; 2],
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    scheduled: bool,
}

impl PairAuthorization {
    pub async fn dispatch(
        tx: &mut Transaction<'_, Postgres>,
        actor: &Actor,
        pair: Uuid,
        version: i64,
    ) -> Result<Self, ServiceError> {
        Self::authorize(tx, actor.workspace_id, Some(actor), pair, version).await
    }

    async fn authorize(
        tx: &mut Transaction<'_, Postgres>,
        ws: WorkspaceId,
        requester: Option<&Actor>,
        pair: Uuid,
        version: i64,
    ) -> Result<Self, ServiceError> {
        let (guard, mode) = Self::lock_pair(tx, ws, requester, pair, version).await?;
        // Never send a required snapshot down the two independent job paths.
        if mode != CaptureMode::Separate {
            return Err(ServiceError::Conflict);
        }
        Ok(guard)
    }

    pub(super) async fn validate_settings(
        tx: &mut Transaction<'_, Postgres>,
        actor: &Actor,
        pair: Uuid,
        version: i64,
        pausing: bool,
    ) -> Result<(), ServiceError> {
        let (guard, mode) =
            Self::lock_pair(tx, actor.workspace_id, Some(actor), pair, version).await?;
        if mode == CaptureMode::SharedSnapshot && !pausing {
            guard.check_snapshot_offer(tx).await?;
        }
        Ok(())
    }

    async fn check_snapshot_offer(
        &self,
        tx: &mut Transaction<'_, Postgres>,
    ) -> Result<(), ServiceError> {
        if !pairs::snapshots_enabled() {
            return Err(ServiceError::Forbidden);
        }
        if !sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT FROM metadata.agents a JOIN metadata.sources s ON s.agent_id=a.id
                 WHERE a.id=$1 AND s.id=$2 AND s.connector=ANY(a.pair_snapshot_v1)
                 AND a.pair_offer_at=a.last_seen_at AND a.pair_offer_at>clock_timestamp()-interval '30 seconds')"
            ).bind(self.agent).bind(self.source).fetch_one(&mut **tx).await? {
                return Err(ServiceError::Conflict);
            }
        Ok(())
    }

    async fn lock_pair(
        tx: &mut Transaction<'_, Postgres>,
        ws: WorkspaceId,
        requester: Option<&Actor>,
        pair: Uuid,
        version: i64,
    ) -> Result<(Self, CaptureMode), ServiceError> {
        if !pairs::enabled() {
            return Err(ServiceError::Forbidden);
        }
        let current = if let Some(actor) = requester {
            let current = arcavin_metadata::locked_actor(tx, actor).await?;
            manage(&current, ws)?;
            if current.principal_id != actor.principal_id {
                return Err(ServiceError::Forbidden);
            }
            Some(current)
        } else {
            None
        };
        let (relationship, mode) = sqlx::query_as::<_, (Uuid,CaptureMode)>(
            "SELECT p.relationship_id,p.capture_mode FROM metadata.mirror_pairs p
             JOIN metadata.relationships r ON r.id=p.relationship_id
             WHERE r.workspace_id=$1 AND p.id=$2 AND p.version=$3 AND ($4 OR p.interval_minutes IS NOT NULL) FOR UPDATE OF p",
        )
        .bind(ws.0)
        .bind(pair)
        .bind(version).bind(current.is_some())
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
        let edge = relationships::get_relationship(tx, ws, relationship).await?;
        let mut endpoints = [
            (edge.parent_table, edge.mirror_parent_field),
            (edge.child_table, edge.mirror_child_field),
        ];
        endpoints.sort_by_key(|(table, _)| table.0);
        if edge.parent_table == edge.child_table {
            return Err(ServiceError::Conflict);
        }
        let mut grants = Vec::with_capacity(2);
        for (table, _) in endpoints {
            let grant = arcavin_metadata::locked_pair_grant(tx, ws, pair, table.0).await?;
            manage(&grant, ws)?;
            grants.push(grant);
        }
        // Scheduled work has no interactive requester. Each grant acts only on its own member.
        let (principal, token) = current
            .as_ref()
            .map(|a| (a.principal_id, a.token_id))
            .unwrap_or((grants[0].principal_id, grants[0].token_id));
        let source = sqlx::query_scalar::<_, Uuid>(
            "SELECT source_id FROM metadata.mirrors WHERE workspace_id=$1 AND pair_id=$2 AND table_id=$3",
        ).bind(ws.0).bind(pair).bind(edge.parent_table.0).fetch_optional(&mut **tx).await?
         .ok_or(ServiceError::Conflict)?;
        let (source_version, agent_version) = source_lock(tx, ws, source).await?;
        let (agent, target) = sqlx::query_as::<_, (Uuid, serde_json::Value)>(
            "SELECT agent_id,jsonb_build_array(local_name,connector,target_digest,registration)
             FROM metadata.sources WHERE workspace_id=$1 AND id=$2 AND enabled
             AND registration IN ('manual','advertised')",
        )
        .bind(ws.0)
        .bind(source)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
        let rows = sqlx::query(
            "SELECT table_id,version,source_id,principal_id,token_id,
             source_table,incremental,jsonb_build_array(column_mapping,source_schema,incremental) AS scope
             FROM metadata.mirrors WHERE workspace_id=$1 AND pair_id=$2
             AND source_schema->'table'=source_table ORDER BY table_id FOR UPDATE",
        )
        .bind(ws.0)
        .bind(pair)
        .fetch_all(&mut **tx)
        .await?;
        if rows.len() != 2 {
            return Err(ServiceError::Conflict);
        }
        let mut members = Vec::with_capacity(2);
        // Related reports lock the base catalog row before its parent. Match
        // that order here, keeping mirror locks and run bindings in ID order.
        let child_first = if endpoints[0].0 == edge.child_table {
            [0, 1]
        } else {
            [1, 0]
        };
        for index in child_first {
            let (table, field) = endpoints[index];
            let grant = &grants[index];
            let row = &rows[index];
            if row.try_get::<Uuid, _>("table_id")? != table.0
                || row.try_get::<Uuid, _>("source_id")? != source
                || row.try_get::<Uuid, _>("principal_id")? != grant.principal_id.0
                || row.try_get::<Uuid, _>("token_id")? != grant.token_id.0
            {
                return Err(ServiceError::Conflict);
            }
            let field = field.ok_or(ServiceError::Conflict)?;
            let definition = catalog::load_table(
                tx,
                current.as_ref().unwrap_or(grant),
                ws,
                table,
                Action::TableSchema,
            )
            .await?;
            if !definition
                .fields
                .iter()
                .any(|f| f.id == field && f.source_column.is_some())
            {
                return Err(ServiceError::Forbidden);
            }
            members.push(Member {
                table,
                field,
                principal: grant.principal_id,
                grant: grant.token_id,
                definition: row.try_get("version")?,
                catalog: definition.version,
                source_table: serde_json::from_value(row.try_get("source_table")?)
                    .map_err(|_| ServiceError::Conflict)?,
                incremental: row.try_get("incremental")?,
                scope: row.try_get("scope")?,
            });
        }
        members.sort_by_key(|member| member.table.0);
        Ok((
            Self {
                workspace: ws,
                principal,
                token,
                scheduled: current.is_none(),
                pair,
                version,
                relationship,
                relationship_version: edge.version,
                source,
                agent,
                source_version,
                agent_version,
                target,
                members: members.try_into().map_err(|_| ServiceError::Conflict)?,
            },
            mode,
        ))
    }

    fn identity(&self, member: &Member) -> (PrincipalId, TokenId) {
        if self.scheduled {
            (member.principal, member.grant)
        } else {
            (self.principal, self.token)
        }
    }

    async fn member_actor(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        member: &Member,
    ) -> Result<Actor, ServiceError> {
        if self.scheduled {
            arcavin_metadata::locked_pair_grant(tx, self.workspace, self.pair, member.table.0).await
        } else {
            arcavin_metadata::locked_token_actor(tx, self.token).await
        }
    }

    /// Use only the two reviewed source tables and their current projections.
    /// Request IDs follow stable table order. The caller owns the transaction.
    pub async fn enqueue_snapshots(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        requests: [Uuid; 2],
        use_saved_methods: bool,
    ) -> Result<[Uuid; 2], ServiceError> {
        self.recheck(tx).await?;
        let mut jobs = [Uuid::nil(); 2];
        for ((member, request_id), job) in self.members.iter().zip(requests).zip(&mut jobs) {
            let operation = storage::operation(
                tx,
                member.table,
                member.source_table.clone(),
                use_saved_methods && member.incremental,
            )
            .await?;
            let actor = self.member_actor(tx, member).await?;
            *job = arcavin_agents::enqueue_sync(
                tx,
                &actor,
                self.workspace,
                self.source,
                self.scheduled.then_some(member.table.0),
                arcavin_agents::RequestRead {
                    request_id,
                    operation,
                },
            )
            .await?
            .id;
        }
        Ok(jobs)
    }

    /// Reacquire the dispatch locks before touching staged data. Check again
    /// after writes because expiration can cross the transaction boundary.
    pub async fn recheck(&self, tx: &mut Transaction<'_, Postgres>) -> Result<(), ServiceError> {
        let current = if self.scheduled {
            Self::authorize(tx, self.workspace, None, self.pair, self.version).await?
        } else {
            let actor = arcavin_metadata::locked_token_actor(tx, self.token).await?;
            Self::dispatch(tx, &actor, self.pair, self.version).await?
        };
        if current != *self {
            return Err(ServiceError::Conflict);
        }
        Ok(())
    }

    pub async fn commit(&self, mut tx: Transaction<'_, Postgres>) -> Result<(), ServiceError> {
        if let Err(error) = self.recheck(&mut tx).await {
            tx.rollback().await?;
            return Err(error);
        }
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "pair_access_test.rs"]
mod tests;
