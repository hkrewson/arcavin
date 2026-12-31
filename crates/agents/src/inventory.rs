use super::*;
use std::collections::BTreeMap;

// The caller holds the enrolled agent's row lock for the entire poll.
pub(super) async fn reconcile(
    tx: &mut Transaction<'_, Postgres>,
    agent: Uuid,
    items: &[Advertisement],
) -> Result<Vec<String>, ServiceError> {
    if items.len() > 32 {
        return Err(ServiceError::InvalidInput);
    }
    let mut incoming = BTreeMap::new();
    for item in items {
        if item
            .max_age_minutes
            .is_some_and(|n| item.connector != Connector::Sqlite || !(1..=10080).contains(&n))
            || item
                .modified_unix
                .is_some_and(|t| item.max_age_minutes.is_none() || !(0..=253402300799).contains(&t))
            || !fingerprint(&item.target_digest)
            || admin_name(&item.name)? != item.name
            || admin_name(&item.local_name)? != item.local_name
            || incoming.insert(item.local_name.as_str(), item).is_some()
        {
            return Err(ServiceError::InvalidInput);
        }
    }
    let rows=sqlx::query("SELECT id,local_name,connector,target_digest,registration FROM metadata.sources WHERE agent_id=$1 ORDER BY id FOR UPDATE").bind(agent).fetch_all(&mut **tx).await?;
    let mut capacity = 32usize.saturating_sub(rows.len());
    let mut rejected = Vec::new();
    for row in rows {
        let alias: String = row.try_get("local_name")?;
        let ad = incoming.remove(alias.as_str());
        let Some(target) = row.try_get::<Option<String>, _>("target_digest")? else {
            if ad.is_some() {
                rejected.push(alias)
            }
            continue;
        };
        let state = match ad {
            None => "missing",
            Some(s) if target == s.target_digest && connector(&row)? == s.connector => "advertised",
            Some(_) => "changed",
        };
        if let Some(s) = ad.filter(|_| state == "advertised") {
            sqlx::query("UPDATE metadata.sources SET max_age_minutes=$2,file_modified_at=to_timestamp($3)
                WHERE id=$1 AND (max_age_minutes IS DISTINCT FROM $2 OR file_modified_at IS DISTINCT FROM to_timestamp($3))")
                .bind(row.try_get::<Uuid,_>("id")?).bind(s.max_age_minutes).bind(s.modified_unix.map(|v|v as f64)).execute(&mut **tx).await?;
        }
        if row.try_get::<String, _>("registration")? == state {
            continue;
        }
        let id: Uuid = row.try_get("id")?;
        // A returning source also stays disabled until an owner resumes it.
        sqlx::query("UPDATE metadata.sources SET enabled=false,file_modified_at=NULL,registration=$1,version=version+1 WHERE id=$2")
            .bind(state).bind(id).execute(&mut **tx).await?;
        sqlx::query("UPDATE metadata.agent_jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,result=NULL WHERE source_id=$1 AND status IN ('pending','running')").bind(id).execute(&mut **tx).await?;
        audit(tx, agent, id, state).await?;
    }
    for (alias, s) in incoming {
        if capacity > 0 {
            let id = Uuid::new_v4();
            let inserted=sqlx::query("INSERT INTO metadata.sources(id,workspace_id,agent_id,name,local_name,connector,target_digest,registration,max_age_minutes,file_modified_at) SELECT $1,workspace_id,id,$3,$4,$5,$6,'advertised',$7,to_timestamp($8) FROM metadata.agents WHERE id=$2 ON CONFLICT DO NOTHING")
                .bind(id).bind(agent).bind(&s.name).bind(alias).bind(s.connector.name()).bind(&s.target_digest).bind(s.max_age_minutes).bind(s.modified_unix.map(|v|v as f64)).execute(&mut **tx).await?;
            if inserted.rows_affected() == 1 {
                capacity -= 1;
                audit(tx, agent, id, "registered").await?;
                continue;
            }
        }
        rejected.push(alias.to_owned());
    }
    Ok(rejected)
}
async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    agent: Uuid,
    id: Uuid,
    state: &str,
) -> Result<(), ServiceError> {
    sqlx::query("WITH logged AS (
        INSERT INTO metadata.audit_events(id,workspace_id,event_type,resource_id,data)
        SELECT gen_random_uuid(),workspace_id,'source.inventory',$1,$3 FROM metadata.agents WHERE id=$2
        RETURNING id,workspace_id,event_type,resource_id,data
    ) INSERT INTO metadata.outbox(id,workspace_id,event_type,resource_id,data) SELECT * FROM logged")
       .bind(id).bind(agent).bind(serde_json::json!({"agent_id":agent,"state":state})).execute(&mut **tx).await?;
    Ok(())
}
