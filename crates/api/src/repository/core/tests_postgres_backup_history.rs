use super::*;
use crate::{
    model::RecordBackupArtifactMetadataRequest,
    repository_backup_policies::BackupPolicyPruneCandidate,
};

#[tokio::test]
async fn postgres_backup_history_needs_a_cleanup_receipt_and_keeps_late_results_from_relinking() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let client = "backup-history";
    insert_client(&db.pool, client, None).await;
    let operator = postgres_network_operator(&db.repo).await;
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope,created_at)
        VALUES ($1,$2,'requested_metadata_only','payload','backup', now() - interval '100 days')",
    )
    .bind(id)
    .bind(client)
    .execute(&db.pool)
    .await
    .unwrap();
    let snapshot = db.repo.find_backup_request(id).await.unwrap().unwrap();
    assert!(snapshot.artifact_pruned_at.is_none());
    let file = |suffix: &str| RecordBackupArtifactMetadataRequest {
        object_key: format!("backups/{client}/{suffix}.tar"),
        sha256_hex: "12".repeat(32),
        size_bytes: 4096,
        confirmed: true,
    };
    let original = db
        .repo
        .record_backup_artifact_metadata(
            &snapshot,
            Uuid::new_v4(),
            &file("original"),
            None,
            None,
            &operator,
        )
        .await
        .unwrap();
    let remove = BackupPolicyPruneCandidate::for_test(
        id,
        original.id,
        client.into(),
        original.object_key,
        original.created_at,
    );
    assert_eq!(
        db.repo
            .prune_backup_policy_candidates_metadata(&[remove])
            .await
            .unwrap(),
        1
    );
    let [pruned]: [_; 1] = db
        .repo
        .query_backup_requests(&ListQuery::default())
        .await
        .unwrap()
        .try_into()
        .unwrap();
    assert!(pruned.artifact_id.is_none());
    assert!(pruned.artifact_pruned_at.is_some());
    let replacement = file("replacement");
    let retry = db
        .repo
        .record_backup_artifact_metadata(
            &snapshot,
            Uuid::new_v4(),
            &replacement,
            None,
            None,
            &operator,
        )
        .await
        .unwrap_err();
    assert_eq!(retry.to_string(), "backup_artifact_cleanup_changed");
    let attached = db
        .repo
        .record_backup_artifact_metadata(
            &pruned,
            Uuid::new_v4(),
            &replacement,
            None,
            None,
            &operator,
        )
        .await
        .unwrap();
    let restored = db.repo.find_backup_request(id).await.unwrap().unwrap();
    assert_eq!(restored.artifact_id, Some(attached.id));
    assert!(restored.artifact_pruned_at.is_none());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_backup_history_recover_the_original_job_and_record_an_explicit_alternative() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let client = "backup-origin";
    insert_client(&db.pool, client, None).await;
    let operator = postgres_network_operator(&db.repo).await;
    let request_id = Uuid::new_v4();
    let first = Uuid::new_v4();
    let latest = Uuid::new_v4();
    for (job_id, age) in [(first, 2.0_f64), (latest, 1.0)] {
        sqlx::query("INSERT INTO jobs(id,command_type,status,target_count,payload_hash,operation,request_fingerprint,created_at)
        VALUES($1,'backup','completed',1,'same-scope','{\"type\":\"backup\",\"paths\":[\"/etc/hostname\"]}', $1::text,now()-$2*interval '1 day')")
            .bind(job_id).bind(age).execute(&db.pool).await.unwrap();
        sqlx::query("INSERT INTO job_targets(job_id,client_id,status) VALUES($1,$2,'completed')")
            .bind(job_id)
            .bind(client)
            .execute(&db.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO job_outputs(job_id,client_id,seq,stream,data,done) VALUES ($1,$2,1,'stdout',$3,true)")
            .bind(job_id).bind(client).bind(job_id.as_bytes().to_vec()).execute(&db.pool).await.unwrap();
    }
    sqlx::query(
        "INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope,source_job_id)
        VALUES($1,$2,'requested_metadata_only','same-scope','backup',$3)",
    )
    .bind(request_id)
    .bind(client)
    .bind(first)
    .execute(&db.pool)
    .await
    .unwrap();
    let request = db
        .repo
        .find_backup_request(request_id)
        .await
        .unwrap()
        .unwrap();
    let get = |job| db.repo.find_backup_artifact_output_candidate(&request, job);
    assert_eq!(get(None).await.unwrap().unwrap().job_id, first);
    sqlx::query("DELETE FROM job_outputs WHERE job_id=$1")
        .bind(first)
        .execute(&db.pool)
        .await
        .unwrap();
    assert!(
        get(None).await.unwrap().is_none(),
        "expired output must not select a different restore point"
    );
    let source = get(Some(latest)).await.unwrap().unwrap();
    assert_eq!(source.job_id, latest);
    let meta = RecordBackupArtifactMetadataRequest {
        object_key: "backups/recovered.tar".into(),
        sha256_hex: "aa".repeat(32),
        size_bytes: 4096,
        confirmed: true,
    };
    db.repo
        .record_backup_artifact_metadata(
            &request,
            Uuid::new_v4(),
            &meta,
            None,
            Some(source.job_id),
            &operator,
        )
        .await
        .unwrap();
    let recovered = db
        .repo
        .find_backup_request(request_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(recovered.source_job_id, Some(first));
    assert_eq!(recovered.artifact_output_job_id, Some(latest));
    let created: String = sqlx::query_scalar("SELECT created_at::text FROM jobs WHERE id=$1")
        .bind(latest)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(recovered.artifact_output_at, Some(created));
    db.cleanup().await;
}
