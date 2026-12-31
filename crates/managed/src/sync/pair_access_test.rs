//! The JS harness supplies a disposable database, reviewed relationship and live agent.
use super::*;
use std::time::Duration;

async fn publications(pool: &PgPool, pair: Uuid) -> Vec<Uuid> {
    sqlx::query_scalar(
        "SELECT published_run_id FROM metadata.mirrors WHERE pair_id=$1 ORDER BY table_id",
    )
    .bind(pair)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn fixture() -> (PgPool, PgPool, Uuid, Actor) {
    let db = std::env::var("ARCAVIN_PAIR_TEST_DB").unwrap();
    let suffix = db.strip_prefix("arcavin_identity_test_").unwrap();
    assert!(suffix.len() == 12 && suffix.bytes().all(|b| b.is_ascii_hexdigit()));
    let host = match std::env::var("ARCAVIN_PAIR_TEST_PORT") {
        Ok(port) => format!("127.0.0.1:{}", port.parse::<u16>().unwrap()),
        Err(_) => "database:5432".to_string(),
    };
    let pool = PgPool::connect(&format!(
        "postgres://arcavin_app:local-app-only@{host}/{db}"
    ))
    .await
    .unwrap();
    let admin = PgPool::connect(&format!(
        "postgres://arcavin_bootstrap:local-fixture-only@{host}/{db}"
    ))
    .await
    .unwrap();
    let pair = Uuid::parse_str(&std::env::var("ARCAVIN_PAIR_TEST_ID").unwrap()).unwrap();
    let mut tx = pool.begin().await.unwrap();
    let token = sqlx::query_scalar::<_, Uuid>(
        "SELECT token_id FROM metadata.mirrors WHERE pair_id IS NULL",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    let actor = arcavin_metadata::locked_token_actor(&mut tx, TokenId(token))
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    (pool, admin, pair, actor)
}

#[tokio::test]
#[ignore = "requires the isolated agent fixture from npm run test:sync:pair-auth"]
async fn pair_authorization_fixture() {
    let (pool, admin, pair, actor) = fixture().await;
    let token = actor.token_id.0;
    let mut tx = pool.begin().await.unwrap();
    let guard = PairAuthorization::dispatch(&mut tx, &actor, pair, 2)
        .await
        .unwrap();
    assert_ne!(guard.members[0].grant, guard.members[1].grant);
    let jobs = guard
        .enqueue_snapshots(&mut tx, [Uuid::new_v4(), Uuid::new_v4()], false)
        .await
        .unwrap();
    guard.commit(tx).await.unwrap();
    let before = publications(&pool, pair).await;
    let mut outputs = Vec::new();
    for job in jobs {
        let value = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                if let Some(value) = sqlx::query_scalar::<_, serde_json::Value>(
                    "SELECT result FROM metadata.agent_jobs WHERE id=$1 AND status='complete'",
                )
                .bind(job)
                .fetch_optional(&pool)
                .await
                .unwrap()
                {
                    break value;
                }
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
        })
        .await
        .unwrap();
        outputs.push(serde_json::from_value::<Output>(value).unwrap());
    }

    // Mutation and recovery use a separate fixture connection between staging and recheck.
    let changes = [
        (
            "UPDATE metadata.mirrors SET source_table=jsonb_set(source_table,'{table}',to_jsonb('unreviewed'::text)) WHERE table_id=$1",
            "UPDATE metadata.mirrors SET source_table=source_schema->'table' WHERE table_id=$1",
            guard.members[1].table.0,
        ),
        (
            "UPDATE metadata.memberships SET role='viewer' WHERE principal_id=$1",
            "UPDATE metadata.memberships SET role='owner' WHERE principal_id=$1",
            guard.principal.0,
        ),
        (
            "UPDATE metadata.access_tokens SET table_ids=ARRAY[]::uuid[] WHERE id=$1",
            "UPDATE metadata.access_tokens SET table_ids=NULL WHERE id=$1",
            token,
        ),
        (
            "UPDATE metadata.access_tokens SET expires_at=clock_timestamp() WHERE id=$1",
            "UPDATE metadata.access_tokens SET expires_at='9999-12-31 UTC' WHERE id=$1",
            guard.members[0].grant.0,
        ),
        (
            "UPDATE metadata.access_tokens SET revoked_at=now() WHERE id=$1",
            "UPDATE metadata.access_tokens SET revoked_at=NULL WHERE id=$1",
            guard.members[0].grant.0,
        ),
        (
            "UPDATE metadata.access_tokens SET revoked_at=now() WHERE id=$1",
            "UPDATE metadata.access_tokens SET revoked_at=NULL WHERE id=$1",
            guard.members[1].grant.0,
        ),
        (
            "UPDATE metadata.access_tokens SET revoked_at=now() WHERE id=$1",
            "UPDATE metadata.access_tokens SET revoked_at=NULL WHERE id=$1",
            token,
        ),
        (
            "UPDATE metadata.sources SET enabled=false WHERE id=$1",
            "UPDATE metadata.sources SET enabled=true WHERE id=$1",
            guard.source,
        ),
        (
            "UPDATE metadata.sources SET version=version+1 WHERE id=$1",
            "UPDATE metadata.sources SET version=version-1 WHERE id=$1",
            guard.source,
        ),
        (
            "UPDATE metadata.agents SET version=version+1 WHERE id=$1",
            "UPDATE metadata.agents SET version=version-1 WHERE id=$1",
            guard.agent,
        ),
        (
            "UPDATE metadata.relationships SET version=version+1 WHERE id=$1",
            "UPDATE metadata.relationships SET version=version-1 WHERE id=$1",
            guard.relationship,
        ),
        (
            "UPDATE metadata.mirror_pairs SET version=version+1 WHERE id=$1",
            "UPDATE metadata.mirror_pairs SET version=version-1 WHERE id=$1",
            pair,
        ),
        (
            "UPDATE metadata.mirrors SET version=version+1 WHERE table_id=$1",
            "UPDATE metadata.mirrors SET version=version-1 WHERE table_id=$1",
            guard.members[0].table.0,
        ),
        (
            "UPDATE metadata.mirrors SET version=version+1 WHERE table_id=$1",
            "UPDATE metadata.mirrors SET version=version-1 WHERE table_id=$1",
            guard.members[1].table.0,
        ),
    ];
    for (change, restore, id) in changes {
        let (mut tx, _) = stage(&pool, &guard, &outputs).await;
        assert_eq!(
            sqlx::query(sqlx::AssertSqlSafe(change))
                .bind(id)
                .execute(&admin)
                .await
                .unwrap()
                .rows_affected(),
            1
        );
        assert!(matches!(
            guard.recheck(&mut tx).await,
            Err(ServiceError::Forbidden
                | ServiceError::Conflict
                | ServiceError::NotFound
                | ServiceError::Unauthenticated)
        ));
        tx.rollback().await.unwrap();
        sqlx::query(sqlx::AssertSqlSafe(restore))
            .bind(id)
            .execute(&admin)
            .await
            .unwrap();
        assert_eq!(publications(&pool, pair).await, before);
    }
    // Even after both provisional writes, an invalidated grant rolls back the transaction.
    for revoke in [true, false] {
        let (mut tx, runs) = stage(&pool, &guard, &outputs).await;
        guard.recheck(&mut tx).await.unwrap();
        for (member, run) in guard.members.iter().zip(&runs) {
            storage::publish(&mut tx, &actor, *run, member.table)
                .await
                .unwrap();
        }
        if revoke {
            sqlx::query(
                "UPDATE metadata.access_tokens SET revoked_at=clock_timestamp() WHERE id=$1",
            )
            .bind(guard.members[1].grant.0)
            .execute(&mut *tx)
            .await
            .unwrap();
            assert!(matches!(
                guard.commit(tx).await,
                Err(ServiceError::Forbidden)
            ));
            assert_eq!(publications(&pool, pair).await, before);
        } else {
            guard.commit(tx).await.unwrap();
            assert_eq!(publications(&pool, pair).await, runs);
        }
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM metadata.sync_staging")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}

async fn stage(
    pool: &PgPool,
    guard: &PairAuthorization,
    outputs: &[Output],
) -> (Transaction<'static, Postgres>, Vec<Uuid>) {
    let mut tx = pool.begin().await.unwrap();
    let mut runs = Vec::new();
    for (member, output) in guard.members.iter().zip(outputs) {
        let run = Uuid::new_v4();
        sqlx::query("INSERT INTO metadata.sync_runs(id,table_id,definition_version,source_version,agent_version,principal_id,token_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,'extracting')")
            .bind(run).bind(member.table.0).bind(member.definition).bind(guard.source_version)
            .bind(guard.agent_version).bind(guard.principal.0).bind(guard.token.0).execute(&mut *tx).await.unwrap();
        storage::stage(&mut tx, run, member.table, output.clone(), false)
            .await
            .unwrap();
        runs.push(run);
    }
    assert_eq!(runs.len(), 2);
    (tx, runs)
}

#[tokio::test]
#[ignore = "requires npm run test:sync:pair-auth"]
async fn shared_snapshot_authorization_fixture() {
    use arcavin_agents::CertificateIdentity;
    let (pool, admin, pair, actor) = fixture().await;
    let mut tx = pool.begin().await.unwrap();
    let guard = PairAuthorization::dispatch(&mut tx, &actor, pair, 2)
        .await
        .unwrap();
    let cert = CertificateIdentity(
        sqlx::query_scalar("SELECT certificate_sha256 FROM metadata.agents WHERE id=$1")
            .bind(guard.agent)
            .fetch_one(&mut *tx)
            .await
            .unwrap(),
    );
    tx.rollback().await.unwrap();
    sqlx::query("UPDATE metadata.mirror_pairs SET capture_mode='shared_snapshot' WHERE id=$1")
        .bind(pair)
        .execute(&admin)
        .await
        .unwrap();
    let before = publications(&pool, pair).await;
    // Reuse the earlier live fixture's rows to exercise provisional writes.
    // The shared connector itself is outside this authorization test.
    let mut outputs = Vec::new();
    for m in &guard.members {
        let value = sqlx::query_scalar::<_,serde_json::Value>(
            "SELECT result FROM metadata.agent_jobs WHERE source_id=$1 AND status='complete'
             AND operation->'table'=$2 AND result->>'kind'='snapshot' ORDER BY created_at DESC LIMIT 1")
            .bind(guard.source).bind(sqlx::types::Json(&m.source_table)).fetch_one(&pool).await.unwrap();
        outputs.push(serde_json::from_value::<Output>(value).unwrap());
    }
    let policy = [7; 32];
    for requester in [Some(&actor), None] {
        let req = SharedPairRequest {
            requester,
            workspace: actor.workspace_id,
            pair,
            version: 2,
        };
        let mut tx = pool.begin().await.unwrap();
        assert!(
            req.dispatch(&mut tx, &CertificateIdentity("other".into()), policy)
                .await
                .is_err()
        );
        let first = req.dispatch(&mut tx, &cert, policy).await.unwrap();
        assert!(req.dispatch(&mut tx, &cert, policy).await.is_err());
        tx.commit().await.unwrap();
        sqlx::query("UPDATE metadata.pair_snapshot_leases SET expires_at=now() WHERE pair_id=$1")
            .bind(pair)
            .execute(&admin)
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        assert!(
            req.verify(&mut tx, &cert, policy, &first.receipt())
                .await
                .is_err()
        );
        let plan = req.dispatch(&mut tx, &cert, policy).await.unwrap();
        let receipt = plan.receipt();
        assert!(
            req.verify(&mut tx, &cert, policy, &first.receipt())
                .await
                .is_err()
        );
        assert!(req.verify(&mut tx, &cert, [9; 32], &receipt).await.is_err());
        let mut stale = receipt.clone();
        stale.lease = Uuid::new_v4();
        assert!(req.verify(&mut tx, &cert, policy, &stale).await.is_err());
        for i in 0..2 {
            let mut changed = plan.clone();
            changed.members[i].columns.pop();
            assert!(
                req.verify(&mut tx, &cert, policy, &changed.receipt())
                    .await
                    .is_err()
            );
        }
        req.verify(&mut tx, &cert, policy, &receipt).await.unwrap();
        tx.commit().await.unwrap();
        for (sql, id) in [
            (
                "UPDATE metadata.relationships SET version=version+1 WHERE id=$1",
                guard.relationship,
            ),
            (
                "UPDATE metadata.sources SET version=version+1 WHERE id=$1",
                guard.source,
            ),
            (
                "UPDATE metadata.agents SET version=version+1 WHERE id=$1",
                guard.agent,
            ),
            (
                "UPDATE metadata.agents SET pair_snapshot_v1='{}' WHERE id=$1",
                guard.agent,
            ),
            (
                "UPDATE metadata.mirrors SET version=version+1 WHERE table_id=$1",
                guard.members[1].table.0,
            ),
        ] {
            let mut tx = admin.begin().await.unwrap();
            sqlx::query(sqlx::AssertSqlSafe(sql))
                .bind(id)
                .execute(&mut *tx)
                .await
                .unwrap();
            assert!(req.verify(&mut tx, &cert, policy, &receipt).await.is_err());
            tx.rollback().await.unwrap();
        }
        for member in &guard.members {
            let (mut tx, runs) = stage(&pool, &guard, &outputs).await;
            req.verify(&mut tx, &cert, policy, &receipt).await.unwrap();
            for (m, run) in guard.members.iter().zip(runs) {
                storage::publish(&mut tx, &actor, run, m.table)
                    .await
                    .unwrap();
            }
            sqlx::query("UPDATE metadata.access_tokens SET revoked_at=now() WHERE id=$1")
                .bind(member.grant.0)
                .execute(&mut *tx)
                .await
                .unwrap();
            assert!(matches!(
                req.dispatch(&mut tx, &cert, policy).await,
                Err(ServiceError::Forbidden)
            ));
            assert!(matches!(
                req.commit(tx, &cert, policy, &receipt).await,
                Err(ServiceError::Forbidden)
            ));
            assert_eq!(publications(&pool, pair).await, before);
        }
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM metadata.sync_staging")
                .fetch_one(&pool)
                .await
                .unwrap(),
            0
        );
        req.commit(pool.begin().await.unwrap(), &cert, policy, &receipt)
            .await
            .unwrap();
        assert!(
            req.commit(pool.begin().await.unwrap(), &cert, policy, &receipt)
                .await
                .is_err()
        );
    }
    sqlx::query("UPDATE metadata.mirror_pairs SET capture_mode='separate' WHERE id=$1")
        .bind(pair)
        .execute(&admin)
        .await
        .unwrap();
}
