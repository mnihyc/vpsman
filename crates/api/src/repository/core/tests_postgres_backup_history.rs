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

#[tokio::test]
async fn postgres_backup_history_joins_files_before_filters_and_covers_quiet_hosts() {
    use crate::repository_job_search::evidence::{BackupCoverageRequest, EvidenceRequest};
    use crate::routes_job_search::{backup_coverage, search_backups};
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "inventory-reader").await;
    insert_client(&db.pool, "Edge", None).await;
    sqlx::query("UPDATE clients SET display_name='Quiet site' WHERE id='Edge'")
        .execute(&db.pool)
        .await
        .unwrap();
    insert_client(&db.pool, "edge", None).await;
    // Recovered today, but originally taken before 1,000 newer requests on
    // the other server. The two independent lists cannot pair these.
    let old = Uuid::new_v4();
    sqlx::query("INSERT INTO backup_requests(id,client_id,paths,status,payload_hash,command_scope,created_at)
        VALUES ($1,'Edge',ARRAY['/etc/issue'],'requested_metadata_only','payload','backup',now()-interval '200 days')")
        .bind(old).execute(&db.pool).await.unwrap();
    let request = db.repo.find_backup_request(old).await.unwrap().unwrap();
    let file = db
        .repo
        .record_backup_artifact_metadata(
            &request,
            Uuid::new_v4(),
            &RecordBackupArtifactMetadataRequest {
                object_key: "backups/hourly.tar".into(),
                size_bytes: 4096,
                sha256_hex: "be".repeat(32),
                confirmed: true,
            },
            None,
            None,
            &operator,
        )
        .await
        .unwrap();
    sqlx::query("INSERT INTO backup_requests(id,client_id,status,terminal_at,payload_hash,command_scope)
        SELECT md5('history'||n)::uuid, CASE WHEN n=0 THEN 'Edge' ELSE 'edge' END,'execution_failed',now(),'payload','backup'
        FROM generate_series(0,1001) n").execute(&db.pool).await.unwrap();
    let orphan = Uuid::new_v4();
    sqlx::query("INSERT INTO backup_artifacts(id,client_id,object_key,size_bytes,sha256_hex) VALUES ($1,'edge','backups/unlinked.tar',99,$2)")
        .bind(orphan).bind("fa".repeat(32)).execute(&db.pool).await.unwrap();
    let search = |request| {
        search_backups(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(request),
        )
    };
    let coverage = |client_ids: Vec<String>| {
        backup_coverage(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(BackupCoverageRequest { client_ids }),
        )
    };
    let Json(report) = search(EvidenceRequest {
        client_ids: Some(vec!["Edge".into()]),
        q: "state = ready && made < now-7d".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(report.page.total, 1);
    let summary = report.summary.unwrap();
    assert_eq!(
        (summary.total, summary.stored_bytes, summary.failed),
        (2, 4096, 1)
    );
    let row = &report.page.rows[0];
    assert_eq!(row.backup.as_ref().unwrap().id, old);
    assert_eq!(row.artifact.as_ref().unwrap().id, file.id);
    let Json(tail) = search(EvidenceRequest {
        offset: Some(1003),
        limit: Some(1),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(tail.page.total, 1004);
    assert_eq!(tail.page.rows[0].backup.as_ref().unwrap().id, old);
    let Json(by_path) = search(EvidenceRequest {
        q: "/etc/issue".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(by_path.page.total, 1);
    let Json(ready_path) = search(EvidenceRequest {
        q: r#"("/etc/issue"
) && (state = ready)"#
            .into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(ready_path.page.total, 1);
    let Json(unlinked) = search(EvidenceRequest {
        q: "state = file_only".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert!(unlinked.page.rows[0].backup.is_none());
    assert_eq!(unlinked.page.rows[0].artifact.as_ref().unwrap().id, orphan);
    let Json(empty) = search(EvidenceRequest {
        client_ids: Some(vec![]),
        ..Default::default()
    })
    .await
    .unwrap();
    assert!(empty.page.rows.is_empty());
    let Json(visible) = coverage(vec!["Edge".into(), "Edge".into()]).await.unwrap();
    assert_eq!(visible.len(), 2);
    assert!(visible
        .iter()
        .all(|row| row.backup.as_ref().unwrap().client_id == "Edge"));
    assert_eq!(visible[1].artifact.as_ref().unwrap().id, file.id);
    assert!(coverage(vec![]).await.unwrap().0.is_empty());
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        search(EvidenceRequest::default())
            .await
            .err()
            .unwrap()
            .status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        coverage(vec!["Edge".into()]).await.unwrap_err().status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_backup_history_restores_and_replacements_keep_their_own_ids_across_pages() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    for id in ["restore-a", "restore-b"] {
        insert_client(&db.pool, id, None).await;
    }
    sqlx::query(
        "INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope)
        VALUES (md5('old')::uuid,'restore-a','requested_metadata_only','scope','backup')",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO restore_plans(id,source_backup_request_id,source_client_id,target_client_id,status,payload_hash,command_scope)
        SELECT md5('draft'||n)::uuid,md5('old')::uuid,'restore-a','restore-b','planned_metadata_only','scope','restore'
        FROM generate_series(1,1001) n").execute(&db.pool).await.unwrap();
    sqlx::query("INSERT INTO migration_links(id,restore_plan_id,source_backup_request_id,source_client_id,target_client_id,status)
        SELECT md5('link'||id::text)::uuid,id,source_backup_request_id,source_client_id,target_client_id,'linked_metadata_only'
        FROM restore_plans").execute(&db.pool).await.unwrap();
    let mut q = ListQuery {
        sort: Some("id".into()),
        dir: Some("asc".into()),
        limit: Some(1000),
        ..Default::default()
    };
    let plans = db.repo.query_restore_plans(&q).await.unwrap();
    let links = db.repo.query_migration_links(&q).await.unwrap();
    assert_eq!((plans.len(), links.len()), (1000, 1000));
    q.after_id = Some(plans.last().unwrap().id);
    let remaining = db.repo.query_restore_plans(&q).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert!(remaining[0].id > q.after_id.unwrap());
    let (_, headers) = postgres_operator_session(&db.repo, "prepared-restore").await;
    let read = |id| {
        crate::routes_restores::get_restore_plan(
            State(postgres_app_state(&db)),
            headers.clone(),
            axum::extract::Path(id),
        )
    };
    assert_eq!(read(remaining[0].id).await.unwrap().0.id, remaining[0].id);
    assert_eq!(
        read(Uuid::new_v4()).await.err().unwrap().status,
        StatusCode::NOT_FOUND
    );
    q.after_id = Some(links.last().unwrap().id);
    let rest = db.repo.query_migration_links(&q).await.unwrap();
    assert_eq!(rest.len(), 1);
    assert!(rest[0].id > q.after_id.unwrap());
    db.cleanup().await;
}
