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
        (
            summary.total,
            summary.stored_bytes,
            summary.ready,
            summary.failed
        ),
        (2, 4096, 1, 1)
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

#[tokio::test]
async fn postgres_backup_history_retries_a_migration_without_another_link_or_job() {
    use crate::{
        model::CreateMigrationLinkRequest, repository_migrations::MigrationWrite,
        routes_jobs::existing_job_response_for_id, routes_migrations::migration_fingerprint,
    };
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, _) = postgres_operator_session(&db.repo, "restore-retry").await;
    for id in ["source", "destination"] {
        insert_client(&db.pool, id, None).await;
    }
    let backup = Uuid::new_v4();
    let plan_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO backup_requests(id,client_id,paths,status,payload_hash,command_scope)
        VALUES ($1,'source',ARRAY['/etc/issue'],'requested_metadata_only','scope','backup')",
    )
    .bind(backup)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO restore_plans(id,source_backup_request_id,source_client_id,target_client_id,paths,status,payload_hash,command_scope)
        VALUES ($1,$2,'source','destination',ARRAY['/etc/issue'],'planned_metadata_only','scope','restore')")
        .bind(plan_id).bind(backup).execute(&db.pool).await.unwrap();
    let plan = db.repo.find_restore_plan(plan_id).await.unwrap().unwrap();
    let request = CreateMigrationLinkRequest {
        restore_plan_id: plan.id,
        confirmed: true,
        note: Some("New machine".into()),
        privilege_assertion: None,
    };
    let job_id = Uuid::new_v4();
    let mut job = postgres_approval_job_request(job_id, "destination");
    job.command = "restore".into();
    job.argv.clear();
    job.operation = Some(vpsman_common::JobCommand::Restore {
        source_backup_request_id: backup,
        archive_transfer_session_id: Uuid::new_v4(),
        paths: plan.paths.clone(),
        include_config: false,
        destination_root: None,
        archive_path: Some("/tmp/copy.tar".into()),
        archive_size_bytes: Some(4096),
        archive_sha256_hex: Some("ab".repeat(32)),
        dry_run: false,
        post_restore_argv: vec![],
    });
    let job_hash = "operation";
    let regular = crate::routes_jobs::request_fingerprint_for_job(
        &job,
        job_hash,
        &job.target_client_ids,
        None,
    )
    .unwrap();
    let fingerprint = migration_fingerprint(plan.id, &regular);
    let submit = || {
        db.repo.record_migration_run_restore_job(
            &request,
            &plan,
            &operator,
            job_id,
            &job,
            job_hash,
            &fingerprint,
            &job.target_client_ids,
        )
    };
    // The operator retries before the original request is acknowledged.
    let (a, b) = tokio::join!(submit(), submit());
    let (first, retry) = match (a.unwrap(), b.unwrap()) {
        (MigrationWrite::Created(first), MigrationWrite::Existing(retry))
        | (MigrationWrite::Existing(retry), MigrationWrite::Created(first)) => (first, retry),
        other => panic!("expected exactly one dispatch, got {other:?}"),
    };
    assert_eq!(first.id, retry.id);
    let dispatches:i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE action='job.dispatch_requested' AND metadata->>'job_id'=$1")
        .bind(job_id.to_string()).fetch_one(&db.pool).await.unwrap();
    assert_eq!(dispatches, 1);
    let state = postgres_app_state(&db);
    let existing = existing_job_response_for_id(&state, &operator, job_id, &fingerprint, false)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(existing.job_id, job_id);
    assert_eq!(existing.target_count, 1);
    // A regular restore or the same restore attached to a different draft
    // must not claim this dispatch.
    for other in [migration_fingerprint(Uuid::new_v4(), &regular), regular] {
        assert_eq!(
            existing_job_response_for_id(&state, &operator, job_id, &other, false)
                .await
                .unwrap_err()
                .status,
            StatusCode::CONFLICT
        );
    }
    let changed = CreateMigrationLinkRequest {
        note: None,
        ..request
    };
    assert_eq!(
        db.repo
            .record_migration_run_restore_job(
                &changed,
                &plan,
                &operator,
                job_id,
                &job,
                job_hash,
                &fingerprint,
                &job.target_client_ids
            )
            .await
            .unwrap_err()
            .to_string(),
        "migration_link_conflicts_with_request"
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_backup_history_checks_the_matching_upload_before_taking_the_newest_session() {
    use crate::routes_file_transfers::{list_file_transfer_sessions, FileTransferSessionQuery};
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "restore-copy").await;
    insert_client(&db.pool, "Host", None).await;
    sqlx::query("UPDATE clients SET display_name='Old server' WHERE id='Host'")
        .execute(&db.pool)
        .await
        .unwrap();
    insert_client(&db.pool, "host", None).await;
    let session = Uuid::new_v4();
    sqlx::query("WITH transfers AS (
          SELECT n,md5('job'||n)::uuid AS job_id,
          CASE WHEN n IN (0,1) THEN $1 ELSE md5('transfer'||n)::uuid END AS session_id,
          CASE WHEN n=3 THEN 'file_transfer_download_chunk' WHEN n=2 THEN 'file_transfer_abort'
               ELSE 'file_transfer_commit' END AS kind
          FROM generate_series(0,250) n
        ), committed AS (
          INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint,operation)
          SELECT job_id,kind,'completed',1,'copy',job_id::text,
                 jsonb_build_object('type',kind,'session_id',session_id) FROM transfers RETURNING id
        )
        INSERT INTO file_transfer_sessions(
        session_id,client_id,direction,status,path,size_bytes,sha256_hex,last_event,last_job_id,last_command_type,last_seq,observed_at)
        SELECT session_id,CASE WHEN n=1 THEN 'host' ELSE 'Host' END,
        CASE WHEN n=3 THEN 'download' ELSE 'upload' END,
        CASE WHEN n=2 THEN 'aborted' ELSE 'completed' END, '/var/tmp/backup.tar',4096,
        CASE WHEN n<4 THEN repeat('ab',32) ELSE repeat('ff',32) END,
        kind,job_id,kind,0,now()+n*interval '1 second'
        FROM transfers JOIN committed ON id=job_id")
        .bind(session).execute(&db.pool).await.unwrap();
    let read = |client_id: Option<String>, session_id| {
        list_file_transfer_sessions(
            State(postgres_app_state(&db)),
            headers.clone(),
            axum::extract::Query(FileTransferSessionQuery {
                client_id,
                session_id,
                limit: Some(1),
                upload_sha256_hex: Some("AB".repeat(32)),
            }),
        )
    };
    let Json(copies) = read(Some("Host".into()), None).await.unwrap();
    assert_eq!(copies.len(), 1);
    assert_eq!(copies[0].session_id, session);
    assert_eq!(copies[0].client_id, "Host");
    assert!(read(Some("Host".into()), Some(Uuid::new_v4()))
        .await
        .unwrap()
        .0
        .is_empty());
    assert_eq!(
        read(None, None).await.err().unwrap().status,
        StatusCode::BAD_REQUEST
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_backup_history_restores_page_targets_and_only_disclose_authorized_counts() {
    use crate::{
        repository_job_search::evidence::EvidenceRequest, routes_job_search::search_restores,
    };
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "restore-history").await;
    for client in ["south", "east"] {
        insert_client(&db.pool, client, None).await;
    }
    let backup_id = Uuid::new_v4();
    sqlx::query("WITH submitted AS (
        INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint,operation,created_at)
        SELECT md5('restore'||n)::uuid,
          CASE WHEN n=2 THEN 'restore_rollback' ELSE 'restore' END,
          CASE WHEN n<=2 THEN 'failed' ELSE 'completed' END, 1, 'saved',n::text,
          CASE WHEN n=2 THEN jsonb_build_object('type','restore_rollback','source_restore_job_id',md5('restore0')::uuid)
          ELSE jsonb_build_object('type','restore','dry_run',n=1,'source_backup_request_id',$1::uuid) END,
          now()-(75-n)*interval '1 hour' FROM generate_series(0,74) n
        RETURNING id,status
        )
        INSERT INTO job_targets(job_id,client_id,status)
        SELECT id,CASE WHEN id IN (md5('restore0')::uuid,md5('restore1')::uuid,md5('restore2')::uuid) THEN 'south' ELSE 'east' END,status
        FROM submitted")
        .bind(backup_id).execute(&db.pool).await.unwrap();
    let job: Uuid = sqlx::query_scalar("SELECT md5('restore0')::uuid")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    sqlx::query(r#"INSERT INTO job_outputs(job_id,client_id,seq,stream,data,done) VALUES
        ($1,'south',0,'status','{"type":"restore_report_part","data":"file-list-private"}',false),
        ($1,'south',1,'status','{"type":"restore","status":"post_restore_failed","report_parts":1,"restored_count":1000,"message":"hook-private"}',true),
        (md5('restore1')::uuid,'south',0,'status','premature stop',true),
        (md5('restore2')::uuid,'south',0,'status','{"type":"restore_rollback","status":"partial_failure","rolled_back_count":100,"failed_count":3}',true)"#)
        .bind(job).execute(&db.pool).await.unwrap();
    let history = |request| {
        search_restores(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(request),
        )
    };
    let last = || EvidenceRequest {
        limit: Some(1),
        offset: Some(74),
        ..Default::default()
    };
    let Json(page) = history(last()).await.unwrap();
    assert_eq!(page.total, 75);
    let restored = &page.rows[0];
    assert_eq!(restored.job_id, job);
    let counts = restored.report.as_ref().unwrap();
    assert_eq!(counts.files, 1000);
    assert!(counts.command_failed);
    let body = serde_json::to_string(&page).unwrap();
    assert!(!body.contains("private"));
    let Json(tests) = history(EvidenceRequest {
        client_ids: Some(vec!["south".into()]),
        q: format!("kind = test && state = failed && backup = {backup_id}"),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(tests.total, 1);
    assert!(tests.rows[0].report.is_none());
    let Json(by_server) = history(EvidenceRequest {
        client_ids: Some(vec!["south".into()]),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(by_server.total, 3);
    let undo = &by_server.rows[0];
    assert_eq!(undo.kind, "undo");
    let counts = undo.report.as_ref().unwrap();
    assert_eq!((counts.files, counts.failed), (100, 3));
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read","backups:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id).execute(&db.pool).await.unwrap();
    assert!(history(last()).await.unwrap().0.rows[0].report.is_none());
    sqlx::query(r#"UPDATE operators SET scopes='["backups:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        history(last()).await.err().unwrap().status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_backup_history_freezes_protection_and_repairs_only_exact_manual_receipts() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let client = "protected-archives";
    insert_client(&db.pool, client, None).await;
    let operator = postgres_network_operator(&db.repo).await;
    let mut files = BTreeMap::new();
    for suffix in [
        "original",
        "other-reason",
        "different-content",
        "lost-reference",
        "later-cleanup",
        "pending-deletion",
        "different-size",
        "not-active",
    ] {
        let request_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO backup_requests(id,client_id,status,payload_hash,command_scope)
          VALUES ($1,$2,'requested_metadata_only','payload','backup')",
        )
        .bind(request_id)
        .bind(client)
        .execute(&db.pool)
        .await
        .unwrap();
        let request = db
            .repo
            .find_backup_request(request_id)
            .await
            .unwrap()
            .unwrap();
        let upload = RecordBackupArtifactMetadataRequest {
            object_key: format!("backups/{client}/{suffix}.tar"),
            sha256_hex: "ac".repeat(32),
            size_bytes: 4096,
            confirmed: true,
        };
        files.insert(
            suffix,
            db.repo
                .record_backup_artifact_metadata(
                    &request,
                    Uuid::new_v4(),
                    &upload,
                    None,
                    None,
                    &operator,
                )
                .await
                .unwrap(),
        );
    }
    let kinds = vec!["backup_artifact".to_string()];
    let review = db
        .repo
        .preview_artifact_cleanup("artifact.status = active", &kinds, false)
        .await
        .unwrap();
    let total = files.len() as i64;
    assert_eq!(
        (
            review.matched_count,
            review.reference_protected_count,
            review.retained_count,
            review.deletable_bytes
        ),
        (total, total, 0, 0)
    );
    // Unlink only one file. The same names, hashes and byte counts no
    // longer describe the same set of deletions.
    let unlinked = &files["lost-reference"];
    sqlx::query("UPDATE backup_requests SET artifact_id=NULL,status='requested_metadata_only' WHERE artifact_id=$1")
        .bind(unlinked.id).execute(&db.pool).await.unwrap();
    let changed = db
        .repo
        .create_artifact_cleanup_job(&review.expression, &kinds, &review.preview_hash, &operator)
        .await
        .unwrap_err();
    assert_eq!(
        changed.to_string(),
        "artifact_cleanup_preview_hash_mismatch"
    );
    let mixed = db
        .repo
        .preview_artifact_cleanup(&review.expression, &kinds, true)
        .await
        .unwrap();
    assert_eq!((mixed.retained_count, mixed.deletable_bytes), (1, 4096));
    let job = db
        .repo
        .create_artifact_cleanup_job(&mixed.expression, &kinds, &mixed.preview_hash, &operator)
        .await
        .unwrap();
    let outcomes:(i64,i64)=sqlx::query_as(
        "SELECT count(*) FILTER(WHERE outcome='skipped' AND outcome_reason='backup_reference_protected'),
            count(*) FILTER(WHERE outcome='pending' AND object_key=$2)
         FROM server_job_artifact_cleanup_targets WHERE server_job_id=$1"
    ).bind(job.id).bind(&unlinked.object_key).fetch_one(&db.pool).await.unwrap();
    assert_eq!(outcomes, (total - 1, 1));

    // Both timestamps in the legacy transaction came from the same clock.
    // A later cleanup must take precedence even when the file is unchanged.
    sqlx::query(
        "WITH hidden AS (
            UPDATE server_artifacts SET status='tombstoned',tombstoned_at=now()
            WHERE domain='backup_artifact' RETURNING id,object_key)
         UPDATE server_job_artifact_cleanup_targets t SET outcome='tombstoned',
            outcome_reason=CASE WHEN h.object_key=$1 THEN 'unrelated' ELSE 'backup_reference_protected' END,
            processed_at=CASE WHEN h.object_key=$2 THEN now()-interval '1 second' ELSE now() END,
            size_bytes=CASE WHEN h.object_key=$3 THEN t.size_bytes-1 ELSE t.size_bytes END,
            status_at_review=CASE WHEN h.object_key=$4 THEN 'delete_failed' ELSE t.status_at_review END
         FROM hidden h WHERE t.artifact_id=h.id",
    )
    .bind(&files["other-reason"].object_key)
    .bind(&files["later-cleanup"].object_key)
    .bind(&files["different-size"].object_key)
    .bind(&files["not-active"].object_key)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE backup_artifacts SET sha256_hex=repeat('ab',32) WHERE id=$1")
        .bind(files["different-content"].id)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO server_artifact_deletion_intents
            (artifact_id,object_key,sha256_hex,size_bytes,source_kind,source_id,source_revision,source_identity)
         SELECT id,object_key,sha256_hex,size_bytes,'manual_cleanup',$1,1,'{}'
         FROM server_artifacts WHERE object_key=$2",
    )
    .bind(job.id)
    .bind(&files["pending-deletion"].object_key)
    .execute(&db.pool)
    .await
    .unwrap();
    let repair = include_str!("../../../../../migrations/0036_protected_archive_cleanup.sql");
    assert_eq!(
        sqlx::query(repair)
            .execute(&db.pool)
            .await
            .unwrap()
            .rows_affected(),
        1
    );
    assert_eq!(
        sqlx::query(repair)
            .execute(&db.pool)
            .await
            .unwrap()
            .rows_affected(),
        0
    );
    for (case, file) in &files {
        let after = db
            .repo
            .find_backup_artifact(file.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(after.content_available, *case == "original", "{case}");
    }
    db.cleanup().await;
}
