use super::*;
use crate::{
    model::ListQuery, routes_server_jobs::list_server_jobs,
    routes_update_releases::list_agent_update_releases,
};

#[tokio::test]
async fn postgres_inventory_pages_keep_older_rollbacks_and_cancelable_cleanup_jobs() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "inventory-reader").await;
    sqlx::query(
        r#"
        INSERT INTO agent_update_releases (
            id,actor_id,name,version,channel,status,artifact_sha256_hex,
            artifact_url_sha256_hex,rollback_artifact_sha256_hex,
            rollback_artifact_url_sha256_hex,rollback_size_bytes,created_at
        )
        SELECT lpad(to_hex(n),32,'0')::uuid, $1, 'agent', '1.0.'||n, 'stable',
            'published_external', repeat('ab', 32), repeat('cd', 32),
            CASE WHEN n = 1001 THEN repeat('ef',32) END,
            CASE WHEN n = 1001 THEN repeat('01',32) END,
            CASE WHEN n = 1001 THEN 42 END,
            now() - make_interval(secs => n)
        FROM generate_series(1,1001) n
        "#,
    )
    .bind(operator.operator.id)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO server_jobs(id,job_type,status,created_at)
         SELECT id,'artifact_cleanup',CASE WHEN rollback_size_bytes IS NULL
           THEN 'completed' ELSE 'queued' END,created_at FROM agent_update_releases",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let builds =
        |q| list_agent_update_releases(State(postgres_app_state(&db)), headers.clone(), Query(q));
    let jobs = |q| list_server_jobs(State(postgres_app_state(&db)), headers.clone(), Query(q));
    let mut page = ListQuery {
        sort: Some("id".into()),
        dir: Some("asc".into()),
        limit: Some(1000),
        ..Default::default()
    };
    let Json(first) = builds(page.clone()).await.unwrap();
    let Json(earlier) = jobs(page.clone()).await.unwrap();
    assert_eq!(first.len(), 1000);
    assert_eq!(earlier.len(), 1000);
    assert!(first
        .iter()
        .all(|build| build.rollback_artifact_sha256_hex.is_none()));
    assert!(earlier.iter().all(|job| job.status == "completed"));
    page.after_id = Some(first.last().unwrap().id);
    assert_eq!(page.after_id, Some(earlier.last().unwrap().id));
    let Json(second) = builds(page.clone()).await.unwrap();
    let Json(later) = jobs(page.clone()).await.unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(later.len(), 1);
    assert_eq!(
        second[0].rollback_artifact_sha256_hex,
        Some("ef".repeat(32))
    );
    assert_eq!(later[0].status, "queued");
    assert_eq!(second[0].id, later[0].id);
    page.dir = Some("desc".into());
    assert!(builds(page.clone()).await.is_err());
    assert!(jobs(page).await.is_err());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_cleanup_full_list_covers_all_matches_using_the_same_review() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "review-reader").await;
    sqlx::query(
        "INSERT INTO server_artifacts(id,domain,object_key,sha256_hex,size_bytes)
        SELECT md5('outputs-'||n)::uuid,'job_output','job-outputs/'||n,repeat('ad',32),42
        FROM generate_series(1,205) n",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let preview = |include_all| {
        crate::routes_server_jobs::preview_artifact_cleanup(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(crate::model::ArtifactCleanupPreviewRequest {
                domains: vec!["job_output".into()],
                expression: "artifact.status = active".into(),
                include_all,
            }),
        )
    };
    let Json(short) = preview(false).await.unwrap();
    let Json(full) = preview(true).await.unwrap();
    assert_eq!(full.preview_hash, short.preview_hash);
    assert_eq!(short.representative_objects.len(), 20);
    assert_eq!(full.representative_objects.len(), 205);
    assert_eq!(full.deletable_bytes, 205 * 42);
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_process_inventory_respects_named_and_complete_reports_beyond_preview_bytes() {
    use crate::routes_job_history::{
        selected_process_supervisor_inventory, ManagedServerSelection,
    };
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "managed-reader").await;
    insert_client(&db.pool, "managed", None).await;
    sqlx::query("UPDATE clients SET display_name='primary' WHERE id='managed'")
        .execute(&db.pool)
        .await
        .unwrap();
    insert_client(&db.pool, "Managed", None).await;
    let mut state = postgres_app_state(&db);
    // The store makes its folder private, so it must not be the shared one.
    let root = std::env::temp_dir().join(format!("vpsman-managed-status-{}", Uuid::new_v4()));
    let key = "status.json";
    let store = crate::object_store::BackupObjectStore::filesystem(root.clone()).unwrap();
    tokio::fs::create_dir(&root).await.unwrap();
    state.backup_object_store = Some(store);
    let read = |client: &str| {
        selected_process_supervisor_inventory(
            State(state.clone()),
            headers.clone(),
            Json(ManagedServerSelection {
                client_ids: vec![client.to_owned()],
            }),
        )
    };
    async fn report(
        db: &PgReliabilityTestDb,
        client: &str,
        name: Option<&str>,
        items: Vec<Value>,
        file: Option<(&std::path::Path, &str)>,
    ) -> Uuid {
        let job = Uuid::new_v4();
        let data = serde_json::to_vec(&json!({"type":"process_status","processes":items})).unwrap();
        sqlx::query("INSERT INTO jobs(id,command_type,status,target_count,payload_hash,operation,request_fingerprint)
            VALUES($1,'process_status','completed',1,'managed',$2,$1::text)")
            .bind(job).bind(json!({"type":"process_status","name":name})).execute(&db.pool).await.unwrap();
        sqlx::query("INSERT INTO job_targets(job_id,client_id,status) VALUES($1,$2,'completed')")
            .bind(job)
            .bind(client)
            .execute(&db.pool)
            .await
            .unwrap();
        let bytes = if let Some((root, key)) = file {
            assert!(data.len() > 32768);
            tokio::fs::write(root.join(key), &data).await.unwrap();
            &data[..32768]
        } else {
            data.as_slice()
        };
        sqlx::query("INSERT INTO job_outputs(job_id,client_id,seq,stream,data,storage,object_key,data_sha256_hex,data_size_bytes)
           VALUES($1,$2,0,'stdout',$3,$4,$5,$6,$7)")
           .bind(job).bind(client).bind(bytes).bind(if file.is_some(){"object_store"}else{"inline"}).bind(file.map(|(_, key)| key))
           .bind(payload_hash(&data)).bind(data.len() as i64).execute(&db.pool).await.unwrap();
        sqlx::query(
            r#"INSERT INTO job_outputs(job_id,client_id,seq,stream,data,done,exit_code)
            VALUES($1,$2,1,'status','{"type":"process_status"}',true,0)"#,
        )
        .bind(job)
        .bind(client)
        .execute(&db.pool)
        .await
        .unwrap();
        job
    }
    let item = |name: &str| json!({"name":name,"status":"running","pid":77,"stdout_log":"long-path/".repeat(12)});
    report(&db, "Managed", None, vec![item("other")], None).await;
    report(&db, "managed", None, vec![item("old")], None).await;
    let full = report(
        &db,
        "managed",
        None,
        (0..240).map(|i| item(&format!("service-{i}"))).collect(),
        Some((&root, key)),
    )
    .await;
    report(&db, "managed", Some("service-6"), vec![], None).await;
    let latest = report(
        &db,
        "managed",
        Some("service-2"),
        vec![json!({"name":"service-2","status":"stopped"})],
        None,
    )
    .await;
    let Json(snapshot) = read("managed").await.unwrap();
    assert_eq!(snapshot.processes.len(), 239);
    assert_eq!(snapshot.processes[0].source_job_id, latest);
    assert_eq!(snapshot.processes[0].status, "stopped");
    assert!(snapshot
        .processes
        .iter()
        .skip(1)
        .all(|item| item.source_job_id == full));
    assert!(!snapshot
        .processes
        .iter()
        .any(|item| item.name == "service-6"));
    assert_eq!(snapshot.checked.len(), 1);
    tokio::fs::write(root.join(key), b"bad").await.unwrap();
    let Json(unavailable) = read("managed").await.unwrap();
    assert_eq!(unavailable.unavailable.get("managed"), Some(&full));
    assert!(unavailable.checked.is_empty());
    assert_eq!(unavailable.processes.len(), 1);
    assert_eq!(unavailable.processes[0].name, "service-2");
    assert_eq!(read("Managed").await.unwrap().0.processes[0].name, "other");
    // A newer empty full result supersedes even an unreadable old file.
    report(&db, "managed", None, vec![], None).await;
    let Json(empty) = read("managed").await.unwrap();
    assert!(empty.processes.is_empty());
    assert!(empty.checked.contains_key("managed"));
    tokio::fs::remove_dir_all(root).await.unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_inventory_pages_find_the_exact_older_saved_file_even_when_names_repeat() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "saved-files-reader").await;
    sqlx::query("INSERT INTO file_transfer_source_artifacts(id,name,object_key,sha256_hex,size_bytes,created_at)
        SELECT lpad(to_hex(n),32,'0')::uuid,'config.toml','file-transfer-sources/'||n,repeat(md5(n::text),2),10,now()-n*interval '1 minute'
        FROM generate_series(1,1001)n")
        .execute(&db.pool).await.unwrap();
    let files = |query| {
        crate::routes_file_transfers::list_file_transfer_source_artifacts(
            State(postgres_app_state(&db)),
            headers.clone(),
            Query(query),
        )
    };
    let mut page = ListQuery {
        sort: Some("id".into()),
        dir: Some("asc".into()),
        limit: Some(1000),
        ..Default::default()
    };
    let Json(first) = files(page.clone()).await.unwrap();
    assert_eq!(first.len(), 1000);
    page.after_id = Some(first.last().unwrap().id);
    let Json(last) = files(page.clone()).await.unwrap();
    assert_eq!(last.len(), 1);
    assert_eq!(last[0].object_key, "file-transfer-sources/1001");
    assert_ne!(last[0].sha256_hex, first[0].sha256_hex);
    page.sort = None;
    assert!(files(page).await.is_err());
    db.cleanup().await;
}
