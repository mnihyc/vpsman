#[tokio::test]
async fn artifact_deletion_claim_commits_before_work_and_stale_tokens_cannot_finish() {
    use serde_json::json;
    use uuid::Uuid;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let artifact_id = Uuid::new_v4();
    let source_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO server_artifacts (
            id, domain, object_key, sha256_hex, size_bytes, status
        )
        VALUES ($1, 'job_output', $2, $3, 9, 'active')
        "#,
    )
    .bind(artifact_id)
    .bind("job-outputs/exact-owner")
    .bind("a".repeat(64))
    .execute(&db.pool)
    .await
    .unwrap();
    super::enqueue_artifact_deletion(
        &db.pool,
        &super::ArtifactDeletionReview {
            artifact_id,
            object_key: "job-outputs/exact-owner".to_string(),
            sha256_hex: "a".repeat(64),
            size_bytes: 9,
            source_kind: "manual_cleanup",
            source_id,
            source_revision: 1,
            source_identity: json!({"artifact_id": artifact_id}),
        },
    )
    .await
    .unwrap();
    let first = super::claim_artifact_deletion(
        &db.pool,
        Some("manual_cleanup"),
        Some(source_id),
        Some(artifact_id),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(super::claim_artifact_deletion(
        &db.pool,
        Some("manual_cleanup"),
        Some(source_id),
        Some(artifact_id),
    )
    .await
    .unwrap()
    .is_none());

    // A committed claim must not retain a transaction/row lock while object
    // I/O is in flight.
    let observer = db.additional_pool(1).await.unwrap();
    tokio::time::timeout(
        std::time::Duration::from_secs(1),
        sqlx::query(
            "UPDATE server_artifacts SET metadata = metadata || '{\"probe\":true}'::jsonb WHERE id = $1",
        )
        .bind(artifact_id)
        .execute(&observer),
    )
    .await
    .expect("artifact claim retained a database lock")
    .unwrap();

    sqlx::query(
        "UPDATE server_artifact_deletion_intents SET lease_until = now() - interval '1 second' WHERE artifact_id = $1",
    )
    .bind(artifact_id)
    .execute(&db.pool)
    .await
    .unwrap();
    let second = super::claim_artifact_deletion(
        &db.pool,
        Some("manual_cleanup"),
        Some(source_id),
        Some(artifact_id),
    )
    .await
    .unwrap()
    .unwrap();
    assert_ne!(first.lease_id, second.lease_id);
    assert!(!super::fail_artifact_deletion(&db.pool, &first, "stale")
        .await
        .unwrap());

    let mut tx = db.pool.begin().await.unwrap();
    assert!(super::lock_owned_artifact_deletion_in_tx(&mut tx, &second)
        .await
        .unwrap());
    assert!(super::finish_artifact_deletion_in_tx(&mut tx, &second)
        .await
        .unwrap());
    tx.commit().await.unwrap();
    observer.close().await;
    db.cleanup().await;
}

#[tokio::test]
async fn manual_completion_notification_is_commit_coupled_across_connections() {
    use std::time::Duration;

    use sqlx::postgres::PgListener;
    use uuid::Uuid;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let listener_pool = db.additional_pool(1).await.unwrap();
    let mut listener = PgListener::connect_with(&listener_pool).await.unwrap();
    listener
        .listen(super::ARTIFACT_DELETION_COMPLETED_CHANNEL)
        .await
        .unwrap();

    let source_id = Uuid::new_v4();
    let mut tx = db.pool.begin().await.unwrap();
    super::publish_artifact_deletion_completion_in_tx(&mut tx, source_id)
        .await
        .unwrap();

    let notification = {
        let received = listener.recv();
        tokio::pin!(received);
        assert!(
            tokio::time::timeout(Duration::from_millis(100), &mut received)
                .await
                .is_err()
        );
        tx.commit().await.unwrap();

        tokio::time::timeout(Duration::from_secs(2), &mut received)
            .await
            .expect("committed manual completion did not wake another connection")
            .unwrap()
    };
    assert_eq!(
        notification.channel(),
        super::ARTIFACT_DELETION_COMPLETED_CHANNEL
    );
    assert_eq!(notification.payload(), source_id.to_string());

    drop(listener);
    listener_pool.close().await;
    db.cleanup().await;
}

#[tokio::test]
async fn cleanup_job_claim_atomically_recovers_and_fences_the_stale_worker() {
    use uuid::Uuid;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let job_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO server_jobs (
            id, job_type, status, expression, preview_hash, metadata
        )
        VALUES ($1, 'artifact_cleanup', 'queued', 'artifact.status = "active"', $2, $3)
        "#,
    )
    .bind(job_id)
    .bind("a".repeat(64))
    .bind(serde_json::json!({"domains":["job_output"]}))
    .execute(&db.pool)
    .await
    .unwrap();
    let first = crate::claim_artifact_cleanup_job(&db.pool)
        .await
        .unwrap()
        .unwrap();
    assert!(crate::claim_artifact_cleanup_job(&db.pool)
        .await
        .unwrap()
        .is_none());
    sqlx::query("UPDATE server_jobs SET lease_until = now() - interval '1 second' WHERE id = $1")
        .bind(job_id)
        .execute(&db.pool)
        .await
        .unwrap();
    let second = crate::claim_artifact_cleanup_job(&db.pool)
        .await
        .unwrap()
        .unwrap();
    assert_ne!(first.lease_id, second.lease_id);
    let recovered: bool =
        sqlx::query_scalar("SELECT metadata ? 'owner_recovered_at' FROM server_jobs WHERE id = $1")
            .bind(job_id)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert!(recovered);
    assert!(
        !crate::mark_artifact_cleanup_job_failed(&db.pool, &first, "stale")
            .await
            .unwrap()
    );
    assert!(
        crate::mark_artifact_cleanup_job_failed(&db.pool, &second, "expected")
            .await
            .unwrap()
    );
    let status: String = sqlx::query_scalar("SELECT status FROM server_jobs WHERE id = $1")
        .bind(job_id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(status, "failed");
    db.cleanup().await;
}

#[tokio::test]
async fn cleanup_job_round_claims_each_starting_owner_once_and_excludes_later_appends() {
    use uuid::Uuid;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let first_ids = [Uuid::new_v4(), Uuid::new_v4()];
    for job_id in first_ids {
        sqlx::query(
            r#"
            INSERT INTO server_jobs (
                id, job_type, status, expression, preview_hash, metadata
            )
            VALUES ($1, 'artifact_cleanup', 'queued',
                    'artifact.status = "active"', $2, $3)
            "#,
        )
        .bind(job_id)
        .bind("d".repeat(64))
        .bind(serde_json::json!({"domains":["job_output"]}))
        .execute(&db.pool)
        .await
        .unwrap();
    }
    let frontier = crate::artifact_cleanup_round_frontier(&db.pool)
        .await
        .unwrap()
        .unwrap();
    let later_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO server_jobs (
            id, job_type, status, expression, preview_hash, metadata, created_at
        )
        VALUES ($1, 'artifact_cleanup', 'queued',
                'artifact.status = "active"', $2, $3, $4 + interval '1 second')
        "#,
    )
    .bind(later_id)
    .bind("e".repeat(64))
    .bind(serde_json::json!({"domains":["job_output"]}))
    .bind(frontier.created_at)
    .execute(&db.pool)
    .await
    .unwrap();

    let mut claimed_ids = Vec::new();
    while let Some(job) = crate::claim_artifact_cleanup_job_through(&db.pool, Some(frontier))
        .await
        .unwrap()
    {
        claimed_ids.push(job.id);
        assert!(
            crate::mark_artifact_cleanup_job_failed(&db.pool, &job, "test-terminal")
                .await
                .unwrap()
        );
    }
    claimed_ids.sort();
    let mut expected = first_ids.to_vec();
    expected.sort();
    assert_eq!(claimed_ids, expected);
    let later_status: String = sqlx::query_scalar("SELECT status FROM server_jobs WHERE id=$1")
        .bind(later_id)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(later_status, "queued");
    db.cleanup().await;
}

#[tokio::test]
async fn claimed_artifact_failure_keeps_later_independent_intents_claimable() {
    use uuid::Uuid;
    use vpsman_object_store::BackupObjectStore;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let root = std::env::temp_dir().join(format!("vpsman-artifact-fairness-{}", Uuid::new_v4()));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let store = BackupObjectStore::filesystem(root.clone()).unwrap();
    for ordinal in 0..2 {
        let artifact_id = Uuid::new_v4();
        let object_key = format!("job-outputs/invalid-history-{ordinal}-{artifact_id}");
        sqlx::query(
            r#"
            INSERT INTO server_artifacts (
                id, domain, object_key, sha256_hex, size_bytes, status
            ) VALUES ($1, 'job_output', $2, $3, 1, 'active')
            "#,
        )
        .bind(artifact_id)
        .bind(&object_key)
        .bind("f".repeat(64))
        .execute(&db.pool)
        .await
        .unwrap();
        assert!(super::enqueue_artifact_deletion(
            &db.pool,
            &super::ArtifactDeletionReview {
                artifact_id,
                object_key,
                sha256_hex: "f".repeat(64),
                size_bytes: 1,
                source_kind: "history_retention",
                source_id: Uuid::new_v4(),
                source_revision: 1,
                source_identity: serde_json::json!({}),
            },
        )
        .await
        .unwrap());
    }

    for _ in 0..2 {
        let error = crate::process_next_artifact_deletion_intent(&db.pool, &store)
            .await
            .unwrap_err();
        assert!(error.is::<crate::ClaimedArtifactDeletionError>());
    }
    assert!(
        !crate::process_next_artifact_deletion_intent(&db.pool, &store)
            .await
            .unwrap()
    );
    let leased: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM server_artifact_deletion_intents WHERE lease_id IS NOT NULL",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(leased, 2);
    tokio::fs::remove_dir_all(&root).await.unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn manual_cleanup_producer_commits_intent_before_named_consumer_deletes() {
    use uuid::Uuid;
    use vpsman_object_store::BackupObjectStore;

    use crate::test_support::PgWorkerTestDb;

    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let job_id = Uuid::new_v4();
    let artifact_id = Uuid::new_v4();
    let object_key = format!("job-outputs/{artifact_id}");
    let root = std::env::temp_dir().join(format!("vpsman-artifact-owner-{artifact_id}"));
    tokio::fs::create_dir_all(root.join("job-outputs"))
        .await
        .unwrap();
    tokio::fs::write(root.join(&object_key), b"owned")
        .await
        .unwrap();
    let store = BackupObjectStore::filesystem(root.clone()).unwrap();

    sqlx::query(
        r#"
        INSERT INTO server_jobs (
            id, job_type, status, expression, preview_hash, metadata
        ) VALUES ($1, 'artifact_cleanup', 'queued', 'artifact.status = "active"', $2, $3)
        "#,
    )
    .bind(job_id)
    .bind("b".repeat(64))
    .bind(serde_json::json!({"domains":["job_output"]}))
    .execute(&db.pool)
    .await
    .unwrap();
    let job = crate::claim_artifact_cleanup_job(&db.pool)
        .await
        .unwrap()
        .unwrap();
    sqlx::query(
        r#"
        INSERT INTO server_artifacts (
            id, domain, object_key, sha256_hex, size_bytes, status
        ) VALUES ($1, 'job_output', $2, $3, 5, 'active')
        "#,
    )
    .bind(artifact_id)
    .bind(&object_key)
    .bind("c".repeat(64))
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        r#"
        INSERT INTO server_job_artifact_cleanup_targets (
            server_job_id, artifact_id, domain, object_key,
            sha256_hex, size_bytes, status_at_review
        ) VALUES ($1, $2, 'job_output', $3, $4, 5, 'active')
        "#,
    )
    .bind(job_id)
    .bind(artifact_id)
    .bind(&object_key)
    .bind("c".repeat(64))
    .execute(&db.pool)
    .await
    .unwrap();

    assert!(super::enqueue_artifact_deletion(
        &db.pool,
        &super::ArtifactDeletionReview {
            artifact_id,
            object_key: object_key.clone(),
            sha256_hex: "c".repeat(64),
            size_bytes: 5,
            source_kind: "manual_cleanup",
            source_id: job_id,
            source_revision: 1,
            source_identity: serde_json::json!({
                "server_job_id": job_id,
                "artifact_id": artifact_id,
                "domain": "job_output",
                "object_key": object_key,
                "sha256_hex": "c".repeat(64),
                "size_bytes": 5,
            }),
        },
    )
    .await
    .unwrap());
    assert!(tokio::fs::try_exists(root.join(&object_key)).await.unwrap());

    assert!(
        crate::process_next_artifact_deletion_intent(&db.pool, &store)
            .await
            .unwrap()
    );
    assert!(!tokio::fs::try_exists(root.join(&object_key)).await.unwrap());
    let outcome: String = sqlx::query_scalar(
        "SELECT outcome FROM server_job_artifact_cleanup_targets WHERE server_job_id=$1 AND artifact_id=$2",
    )
    .bind(job.id)
    .bind(artifact_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(outcome, "deleted");
    let intents: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM server_artifact_deletion_intents WHERE artifact_id=$1",
    )
    .bind(artifact_id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(intents, 0);

    tokio::fs::remove_dir_all(&root).await.unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn one_shot_cleanup_finishes_new_and_recovered_jobs_without_another_worker() {
    use crate::{test_support::PgWorkerTestDb, CleanupConsumer};
    use sha2::{Digest, Sha256};
    use std::time::Duration;
    use uuid::Uuid;
    use vpsman_object_store::BackupObjectStore;
    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    let pool = db.additional_pool(1).await.unwrap();
    let actor = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO operators(id,username,password_hash,status,role,scopes)
        VALUES($1,'cleanup-owner','test-fixture','active','operator','["jobs:write"]')"#,
    )
    .bind(actor)
    .execute(&pool)
    .await
    .unwrap();
    let root = std::env::temp_dir();
    let store = BackupObjectStore::filesystem(root.clone()).unwrap();
    let payload = b"reviewed";
    let digest = hex::encode(Sha256::digest(payload));
    let mut keys = Vec::new();
    for recovering in [true, false] {
        let job = Uuid::new_v4();
        sqlx::query(r#"INSERT INTO server_jobs(id,job_type,status,created_by,metadata,matched_count,matched_bytes)
          VALUES ($1,'artifact_cleanup','queued',$2,'{"domains":["job_output"]}',2,16)"#)
            .bind(job).bind(actor).execute(&pool).await.unwrap();
        for _ in 0..2 {
            let artifact = Uuid::new_v4();
            let key = format!("vpsman-worker-output-{artifact}");
            tokio::fs::write(root.join(&key), payload).await.unwrap();
            sqlx::query(
                "WITH created AS (
                  INSERT INTO server_artifacts(id,domain,object_key,sha256_hex,size_bytes,status)
                  VALUES($1,'job_output',$2,$3,8,'active') RETURNING *)
                 INSERT INTO server_job_artifact_cleanup_targets(server_job_id,artifact_id,domain,object_key,sha256_hex,size_bytes,status_at_review)
                 SELECT $4,id,domain,object_key,sha256_hex,size_bytes,status FROM created"
            ).bind(artifact).bind(&key).bind(&digest).bind(job).execute(&pool).await.unwrap();
            keys.push(key);
        }
        if recovering {
            // Simulate exit after the first commit and before the delete.
            let interrupted = crate::claim_artifact_cleanup_job(&pool)
                .await
                .unwrap()
                .unwrap();
            let candidates = crate::artifact_cleanup_targets(&pool, interrupted.id)
                .await
                .unwrap();
            crate::apply_artifact_cleanup_candidate(&pool, &interrupted, &candidates[0])
                .await
                .unwrap();
            sqlx::query("UPDATE server_jobs SET lease_until=now()-interval '1 second' WHERE id=$1")
                .bind(job)
                .execute(&pool)
                .await
                .unwrap();
        }
    }

    // One whole lease is generous for four local files. A producer stranded
    // on a notification would instead renew this lease indefinitely.
    let result = tokio::time::timeout(
        Duration::from_secs(crate::ARTIFACT_CLEANUP_JOB_LEASE_SECS as u64),
        crate::process_artifact_cleanup_jobs(&pool, CleanupConsumer::Inline(&store)),
    )
    .await
    .expect("one-shot worker waited for a nonexistent consumer")
    .unwrap();
    assert_eq!(
        (
            result.jobs,
            result.failed_jobs,
            result.deleted_rows,
            result.deleted_bytes
        ),
        (2, 0, 4, 32)
    );
    for key in keys {
        assert!(!tokio::fs::try_exists(root.join(key)).await.unwrap());
    }
    let state: (i64,i64,i64,i64)=sqlx::query_as(
        "SELECT count(*) FILTER(WHERE status='completed' AND lease_id IS NULL AND deleted_count=2 AND deleted_bytes=16),
              count(*) FILTER(WHERE metadata ? 'owner_recovered_at'),
              (SELECT count(*) FROM server_job_artifact_cleanup_targets WHERE outcome='deleted'),
              (SELECT count(*) FROM server_artifact_deletion_intents)
         FROM server_jobs"
    ).fetch_one(&pool).await.unwrap();
    assert_eq!(state, (2, 1, 4, 0));
    let repeated = crate::process_artifact_cleanup_jobs(&pool, CleanupConsumer::Inline(&store))
        .await
        .unwrap();
    assert_eq!(repeated.jobs, 0);
    pool.close().await;
    db.cleanup().await;
}

#[tokio::test]
async fn manual_cleanup_keeps_referenced_backups_downloadable_in_legacy_queues() {
    use crate::{test_support::PgWorkerTestDb, CleanupConsumer};
    use vpsman_object_store::BackupObjectStore;
    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    // This job was queued before a worker could tell whether the review
    // already protected the file. The reference is authoritative at execution.
    sqlx::raw_sql(r#"
        INSERT INTO operators(id,username,password_hash,status,role,scopes)
        VALUES(md5('owner')::uuid,'backup-owner','fixture','active','operator','["backups:write"]');
        INSERT INTO clients(id,display_name,public_key,status)
        VALUES ('protected','protected',decode('','hex'),'online');
        INSERT INTO backup_artifacts(id,client_id,object_key,sha256_hex,size_bytes)
        VALUES (md5('backup')::uuid,'protected','backups/protected/archive.tar',repeat('cd',32),10);
        INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope,artifact_id)
        VALUES (md5('request')::uuid,'protected','artifact_metadata_recorded','payload','backup',md5('backup')::uuid);
        INSERT INTO server_artifacts(id,domain,object_key,sha256_hex,size_bytes,backup_artifact_id,backup_request_id)
        SELECT md5('registry')::uuid,'backup_artifact',object_key,sha256_hex,size_bytes,id,md5('request')::uuid FROM backup_artifacts;
        INSERT INTO server_jobs(id,job_type,status,created_by,metadata,matched_count,matched_bytes)
        VALUES(md5('job')::uuid,'artifact_cleanup','queued',md5('owner')::uuid,'{"domains":["backup_artifact"]}',1,10);
        INSERT INTO server_job_artifact_cleanup_targets(server_job_id,artifact_id,domain,object_key,sha256_hex,size_bytes,status_at_review)
        SELECT md5('job')::uuid,id,domain,object_key,sha256_hex,size_bytes,status FROM server_artifacts;
    "#).execute(&db.pool).await.unwrap();
    let store =
        BackupObjectStore::filesystem(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()))
            .unwrap();
    let result = crate::process_artifact_cleanup_jobs(&db.pool, CleanupConsumer::Inline(&store))
        .await
        .unwrap();
    assert_eq!(result.jobs, 1);
    let status: (String, String, String) = sqlx::query_as(
        "SELECT a.status,t.outcome,t.outcome_reason FROM server_artifacts a
          JOIN server_job_artifact_cleanup_targets t ON t.artifact_id=a.id",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        status,
        (
            "active".into(),
            "skipped".into(),
            "backup_reference_protected".into()
        )
    );
    assert_eq!((result.deleted_rows, result.skipped_rows), (0, 1));
    db.cleanup().await;
}

#[tokio::test]
async fn backup_plans_delete_expired_files_from_the_storage_they_were_written_to() {
    use crate::{
        backup_policy_retention::{
            process_backup_policy_retention_prune, BackupPolicyRetentionPruneConfig,
        },
        test_support::PgWorkerTestDb,
    };
    use vpsman_object_store::BackupObjectStore;
    let Some(db) = PgWorkerTestDb::maybe_new().await else {
        return;
    };
    sqlx::raw_sql(
        r#"
        INSERT INTO operators(id,username,password_hash,status,role,scopes)
        VALUES(md5('owner')::uuid,'plan-owner','fixture','active','operator','["backups:write","schedules:write"]');
        INSERT INTO clients(id,display_name,public_key,status)
        VALUES('v-1','v-1',decode('','hex'),'online');
        INSERT INTO schedules(id,actor_id,name,operation,selector_expression,target_client_ids,
            cron_expr,next_run_at,catch_up_policy,catch_up_limit)
        VALUES(md5('plan')::uuid,md5('owner')::uuid,'nightly',
            '{"type":"backup","paths":["/etc/hostname"],"include_config":false}','id:v-1',ARRAY['v-1'],
            '0 3 * * *',now()+interval '1 day','skip_missed',1);
        INSERT INTO backup_policies(schedule_id,retention_days,keep_last)
        VALUES(md5('plan')::uuid,1,1);
        INSERT INTO backup_artifacts(id,client_id,object_key,sha256_hex,size_bytes,created_at)
        SELECT md5('file'||n)::uuid,'v-1','backups/v-1/'||n||'.tar',repeat('cd',32),4,now()-n*interval '3 days'
        FROM generate_series(0,1) n;
        INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope,artifact_id,source_schedule_id)
        SELECT md5('request'||n)::uuid,'v-1','artifact_metadata_recorded','payload','backup',
            md5('file'||n)::uuid,md5('plan')::uuid
        FROM generate_series(0,1) n;
        INSERT INTO server_artifacts(id,domain,object_key,sha256_hex,size_bytes,backup_artifact_id,backup_request_id)
        SELECT gen_random_uuid(),'backup_artifact',a.object_key,a.sha256_hex,a.size_bytes,a.id,r.id
        FROM backup_artifacts a JOIN backup_requests r ON r.artifact_id=a.id;
        "#,
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let root = std::env::temp_dir().join(format!("vpsman-plan-files-{}", uuid::Uuid::new_v4()));
    let file = |n: u8| root.join(format!("backups/v-1/{n}.tar"));
    tokio::fs::create_dir_all(root.join("backups/v-1"))
        .await
        .unwrap();
    for n in 0..2 {
        tokio::fs::write(file(n), b"file").await.unwrap();
    }
    let store = BackupObjectStore::filesystem(root.clone()).unwrap();

    let run = process_backup_policy_retention_prune(
        &db.pool,
        BackupPolicyRetentionPruneConfig::new(true, 10, false, false, true),
    )
    .await
    .unwrap();
    assert_eq!(
        (run.matched_rows, run.queued_rows, run.pruned_rows),
        (1, 1, 0)
    );
    assert!(file(1).exists(), "a queued deletion has not happened yet");
    assert!(
        crate::process_next_artifact_deletion_intent(&db.pool, &store)
            .await
            .unwrap()
    );
    assert!(file(0).exists() && !file(1).exists());
    let state: (i64, i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE artifact_pruned_at IS NOT NULL AND artifact_id IS NULL),
                count(*) FILTER (WHERE artifact_id IS NOT NULL),
                (SELECT count(*) FROM audit_logs WHERE action='backup_policy.artifact_removed')
         FROM backup_requests",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(state, (1, 1, 1));
    tokio::fs::remove_dir_all(&root).await.unwrap();
    db.cleanup().await;
}
