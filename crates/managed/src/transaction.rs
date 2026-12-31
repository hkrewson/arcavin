use crate::*;
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};

pub(crate) struct Command<'a> {
    pub tx: Transaction<'a, Postgres>,
    pub actor: Actor,
    request_id: Uuid,
    fingerprint: String,
}
impl Command<'_> {
    pub async fn begin(
        pool: &PgPool,
        actor: &Actor,
        request_id: Uuid,
        operation: &str,
        payload: &impl Serialize,
    ) -> Result<Self, ServiceError> {
        if request_id.is_nil() {
            return Err(ServiceError::InvalidInput);
        }
        let mut tx = pool.begin().await?;
        sqlx::query("SET LOCAL statement_timeout='5s'")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL lock_timeout='2s'")
            .execute(&mut *tx)
            .await?;
        let actor = arcavin_metadata::locked_actor(&mut tx, actor).await?;
        let lock = format!(
            "{}:{}:{}",
            actor.workspace_id.0, actor.principal_id.0, request_id
        );
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(lock)
            .execute(&mut *tx)
            .await?;
        let payload =
            serde_json::to_vec(&(operation, payload)).map_err(|_| ServiceError::InvalidInput)?;
        let fingerprint = Sha256::digest(payload)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        Ok(Self {
            tx,
            actor,
            request_id,
            fingerprint,
        })
    }
    pub async fn replay<T: DeserializeOwned>(&mut self) -> Result<Option<T>, ServiceError> {
        let row=sqlx::query("SELECT fingerprint,result FROM metadata.command_receipts WHERE workspace_id=$1 AND principal_id=$2 AND request_id=$3")
   .bind(self.actor.workspace_id.0).bind(self.actor.principal_id.0).bind(self.request_id).fetch_optional(&mut *self.tx).await?;
        let Some(row) = row else { return Ok(None) };
        if row.try_get::<String, _>("fingerprint")? != self.fingerprint {
            return Err(ServiceError::Conflict);
        }
        Ok(Some(
            serde_json::from_value(row.try_get("result")?)
                .map_err(|_| ServiceError::Unavailable)?,
        ))
    }
    pub async fn finish<T: Serialize>(
        mut self,
        result: T,
        event_type: &str,
        resource: Uuid,
        details: serde_json::Value,
    ) -> Result<T, ServiceError> {
        arcavin_metadata::event(&mut self.tx, &self.actor, event_type, resource, details).await?;
        let json = serde_json::to_value(&result).map_err(|_| ServiceError::Unavailable)?;
        sqlx::query("INSERT INTO metadata.command_receipts(workspace_id,principal_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4,$5)")
   .bind(self.actor.workspace_id.0).bind(self.actor.principal_id.0).bind(self.request_id).bind(self.fingerprint).bind(json).execute(&mut *self.tx).await?;
        self.tx.commit().await?;
        Ok(result)
    }
}
