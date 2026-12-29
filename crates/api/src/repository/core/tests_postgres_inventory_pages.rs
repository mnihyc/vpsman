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
