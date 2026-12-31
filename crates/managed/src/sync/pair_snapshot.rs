//! Server-side authorization for one shared source attempt. No client-supplied grants.
use super::*;
use arcavin_agent_protocol::pair_snapshot::{Assignment, Projection, Receipt};
use arcavin_agents::CertificateIdentity;
use sha2::{Digest, Sha256};

/// Constructed by the worker from the pair and its initiating actor.
/// Scheduled work uses the two stored grants without an interactive token.
pub struct SharedPairRequest<'a> {
    pub workspace: WorkspaceId,
    pub requester: Option<&'a Actor>,
    pub pair: Uuid,
    pub version: i64,
}

impl SharedPairRequest<'_> {
    async fn plan(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        cert: &CertificateIdentity,
        policy: [u8; 32],
        attempt: Uuid,
        lease: Uuid,
    ) -> Result<(Assignment, Vec<u8>), ServiceError> {
        let (guard, mode) = PairAuthorization::lock_pair(
            tx,
            self.workspace,
            self.requester,
            self.pair,
            self.version,
        )
        .await?;
        if mode != CaptureMode::SharedSnapshot {
            return Err(ServiceError::Conflict);
        }
        guard.check_snapshot_offer(tx).await?;
        let (alias, engine, target) = sqlx::query_as::<_, (String, String, Option<String>)>(
            "SELECT s.local_name,s.connector,s.target_digest FROM metadata.sources s
             JOIN metadata.agents a ON a.id=s.agent_id
             WHERE s.id=$1 AND a.id=$2 AND a.certificate_sha256=$3",
        )
        .bind(guard.source)
        .bind(guard.agent)
        .bind(&cert.0)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Forbidden)?;
        // Keep the reviewed edge stable through the final lease check.
        sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM metadata.relationships
            WHERE id=$1 AND workspace_id=$2 AND version=$3 FOR SHARE",
        )
        .bind(guard.relationship)
        .bind(self.workspace.0)
        .bind(guard.relationship_version)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ServiceError::Conflict)?;
        let mut projections = Vec::with_capacity(2);
        for m in &guard.members {
            let grant =
                arcavin_metadata::locked_pair_grant(tx, self.workspace, self.pair, m.table.0)
                    .await?;
            let table =
                catalog::load_table(tx, &grant, self.workspace, m.table, Action::TableRead).await?;
            let schema: DiscoveredTable =
                serde_json::from_value(m.scope[1].clone()).map_err(|_| ServiceError::Conflict)?;
            let columns = schema.columns;
            if schema.table != m.source_table
                || !schema.readable
                || !columns.iter().all(|c| {
                    table
                        .fields
                        .iter()
                        .any(|f| f.source_column.as_deref() == Some(&c.name))
                })
            {
                return Err(ServiceError::Forbidden);
            }
            let op = storage::operation(tx, m.table, m.source_table.clone(), false).await?;
            if op.columns().is_some_and(|mapped| mapped != columns) {
                return Err(ServiceError::Conflict);
            }
            projections.push(Projection {
                table: schema.table,
                columns,
            });
        }
        let plan = Assignment {
            attempt,
            lease,
            local_source: alias,
            target_digest: target,
            policy,
            connector: serde_json::from_value(serde_json::Value::String(engine))
                .map_err(|_| ServiceError::Conflict)?,
            members: projections.try_into().map_err(|_| ServiceError::Conflict)?,
        };
        if !plan.valid() {
            return Err(ServiceError::Conflict);
        }
        let binding = Sha256::digest(
            serde_json::to_vec(&("pair-snapshot-v1", guard, &cert.0, &plan))
                .map_err(|_| ServiceError::Unavailable)?,
        )
        .to_vec();
        Ok((plan, binding))
    }

    /// Deliver only after this transaction commits. Expired attempts cannot be renewed.
    pub async fn dispatch(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        cert: &CertificateIdentity,
        policy: [u8; 32],
    ) -> Result<Assignment, ServiceError> {
        let (plan, binding) = self
            .plan(tx, cert, policy, Uuid::new_v4(), Uuid::new_v4())
            .await?;
        sqlx::query("DELETE FROM metadata.pair_snapshot_leases WHERE pair_id=$1 AND expires_at<=clock_timestamp()")
            .bind(self.pair).execute(&mut **tx).await?;
        let inserted = sqlx::query(
            "INSERT INTO metadata.pair_snapshot_leases(pair_id,attempt,binding,expires_at)
             VALUES($1,$2,$3,clock_timestamp()+interval '20 seconds') ON CONFLICT DO NOTHING",
        )
        .bind(self.pair)
        .bind(plan.attempt)
        .bind(binding)
        .execute(&mut **tx)
        .await?;
        if inserted.rows_affected() != 1 {
            return Err(ServiceError::Conflict);
        }
        Ok(plan)
    }

    /// Check before accepting rows. Reconstruct both projections from the locked catalog.
    pub async fn verify(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        cert: &CertificateIdentity,
        policy: [u8; 32],
        receipt: &Receipt,
    ) -> Result<(), ServiceError> {
        let (plan, binding) = self
            .plan(tx, cert, policy, receipt.attempt, receipt.lease)
            .await?;
        if plan.receipt().projection != receipt.projection
            || !sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT FROM metadata.pair_snapshot_leases
             WHERE pair_id=$1 AND attempt=$2 AND binding=$3 AND expires_at>clock_timestamp())",
            )
            .bind(self.pair)
            .bind(receipt.attempt)
            .bind(binding)
            .fetch_one(&mut **tx)
            .await?
        {
            return Err(ServiceError::Conflict);
        }
        Ok(())
    }

    /// Consume once, in the same transaction as both provisional publications.
    pub async fn commit(
        &self,
        mut tx: Transaction<'_, Postgres>,
        cert: &CertificateIdentity,
        policy: [u8; 32],
        receipt: &Receipt,
    ) -> Result<(), ServiceError> {
        self.verify(&mut tx, cert, policy, receipt).await?;
        let deleted = sqlx::query(
            "DELETE FROM metadata.pair_snapshot_leases
            WHERE pair_id=$1 AND attempt=$2 AND expires_at>clock_timestamp()",
        )
        .bind(self.pair)
        .bind(receipt.attempt)
        .execute(&mut *tx)
        .await?;
        if deleted.rows_affected() != 1 {
            return Err(ServiceError::Conflict);
        }
        tx.commit().await?;
        Ok(())
    }
}
