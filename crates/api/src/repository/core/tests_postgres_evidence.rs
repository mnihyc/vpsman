use super::*;

async fn request(
    db: &PgReliabilityTestDb,
    headers: &HeaderMap,
    endpoint: &str,
    body: Option<Value>,
    status: StatusCode,
) -> Value {
    let router = crate::routes::build_router(postgres_app_state(db));
    let mut call = Request::builder()
        .method(if body.is_some() { "POST" } else { "GET" })
        .uri(endpoint);
    *call.headers_mut().unwrap() = headers.clone();
    let response = router
        .oneshot(
            call.header(CONTENT_TYPE, "application/json")
                .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let code = response.status();
    let result: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(code, status, "{result}");
    result
}

#[tokio::test]
async fn postgres_retained_evidence_uses_the_opening_job_and_the_matching_login() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "evidence-owner").await;
    let actor = operator.operator.id;
    insert_client(&db.pool, "terminal-report", None).await;
    sqlx::query("WITH jobs AS (
     INSERT INTO jobs(id,actor_id,command_type,status,target_count,payload_hash,request_fingerprint,created_at)
     SELECT md5('evidence-'||i)::uuid,$1,'terminal_open','completed',1,'hash','request-'||i,now()-i*interval '1 minute'
     FROM generate_series(1,240) i RETURNING id,created_at)
     INSERT INTO terminal_sessions(client_id,session_id,job_id,state,last_status,last_event,argv,observed_at,opened_at)
     SELECT 'terminal-report',id,id,'closed','closed','terminal_close','[\"/bin/sh\"]',created_at,created_at FROM jobs")
     .bind(actor).execute(&db.pool).await.unwrap();
    let job: Uuid =
        sqlx::query_scalar("SELECT job_id FROM terminal_sessions ORDER BY observed_at LIMIT 1")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    let login = Uuid::new_v4();
    let opened = Uuid::new_v4();
    let closed = Uuid::new_v4();
    for (id, action, meta, ago) in [
        (
            Uuid::new_v4(),
            "operator_auth.login_success",
            json!({"operator_session_id":login,"remote_ip":"192.0.2.1"}),
            300,
        ),
        (
            opened,
            "job.dispatch_requested",
            json!({"operator_session_id":login,"job_id":job,"operator_username":"original-account"}),
            240,
        ),
        (
            Uuid::new_v4(),
            "terminal.resize",
            json!({"terminal_session_id":job,"client_id":"somewhere-else"}),
            220,
        ),
        (
            Uuid::new_v4(),
            "terminal.input",
            json!({"terminal_session_id":job,"client_id":"terminal-report"}),
            210,
        ),
        (
            closed,
            "terminal.close",
            json!({"job_id":job,"operator_username":"another-account","operator_session_id":Uuid::new_v4()}),
            230,
        ),
    ] {
        sqlx::query("INSERT INTO audit_logs(id,actor_id,action,target,metadata,created_at)
           VALUES ($1,$2,$3,'test', jsonb_build_object('result','success','origin_kind','operator_request','component','test') || $4::jsonb,now()-$5*interval '1 minute')")
           .bind(id).bind(actor).bind(action).bind(meta).bind(ago as f64).execute(&db.pool).await.unwrap();
    }
    let path = "/api/v1/terminal-sessions/search";
    let page = request(
        &db,
        &headers,
        path,
        Some(json!({"limit":1,"offset":239})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(page["total"], 240);
    let first = &page["rows"][0];
    assert_eq!(first["session"]["job_id"], json!(job));
    assert_eq!(first["actor"], "original-account");
    assert_eq!(first["opening_id"], json!(opened));
    assert_eq!(first["login_id"], json!(login));
    assert_eq!(first["remote_ip"], "192.0.2.1");
    assert_eq!(first["events"], 3);
    for q in [
        job.to_string(),
        closed.to_string(),
        "terminal.input".into(),
        "actor = original-account && state = closed".into(),
        "192.0.2.1".into(),
    ] {
        let found = request(&db, &headers, path, Some(json!({"q":q})), StatusCode::OK).await;
        assert_eq!(found["total"], 1, "{q}");
    }
    let events = request(
        &db,
        &headers,
        &format!("/api/v1/jobs/{job}/audit?limit=1&offset=2"),
        None,
        StatusCode::OK,
    )
    .await;
    assert_eq!(events[0]["id"], json!(opened));

    sqlx::query("UPDATE operators SET role='viewer',scopes='[\"audit:read\",\"terminal:read\"]'::jsonb WHERE id=$1")
       .bind(actor).execute(&db.pool).await.unwrap();
    let limited = request(&db, &headers, path, Some(json!({"q":job})), StatusCode::OK).await;
    assert_eq!(limited["rows"][0]["actor"], "original-account");
    assert!(limited["rows"][0]["login_id"].is_null());
    assert!(limited["rows"][0]["remote_ip"].is_null());
    assert_eq!(
        request(
            &db,
            &headers,
            path,
            Some(json!({"q":"192.0.2.1"})),
            StatusCode::OK
        )
        .await["total"],
        0
    );
    sqlx::query("DELETE FROM audit_logs WHERE id=$1")
        .bind(opened)
        .execute(&db.pool)
        .await
        .unwrap();
    let gone = request(&db, &headers, path, Some(json!({"q":job})), StatusCode::OK).await;
    assert!(
        gone["rows"][0]["actor"].is_null(),
        "closing actor must not become opening actor"
    );
    sqlx::query("UPDATE operators SET scopes='[\"terminal:read\"]'::jsonb WHERE id=$1")
        .bind(actor)
        .execute(&db.pool)
        .await
        .unwrap();
    request(&db, &headers, path, Some(json!({})), StatusCode::FORBIDDEN).await;
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_retained_evidence_matches_all_artifact_sources_with_independent_permissions() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "artifact-owner").await;
    insert_client(&db.pool, "artifact-host", None).await;
    let id = Uuid::new_v4();
    let backup = Uuid::new_v4();
    let release = Uuid::new_v4();
    let upload = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO backup_artifacts(id,client_id,object_key,sha256_hex,size_bytes)
        VALUES($1,'artifact-host','backup-key',repeat('c',64),50)",
    )
    .bind(id)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO backup_requests(id,client_id,artifact_id,status,payload_hash,command_scope)
        VALUES($1,'artifact-host',$2,'artifact_metadata_recorded','payload','backup')",
    )
    .bind(backup)
    .bind(id)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO file_transfer_source_artifacts(id,name,object_key,sha256_hex,size_bytes)
        VALUES($1,'payload.bin','payload-key',repeat('f',64),10)",
    )
    .bind(upload)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO agent_update_releases(id,name,version,channel,status,artifact_sha256_hex,
      artifact_url_sha256_hex,rollback_artifact_sha256_hex,rollback_artifact_url_sha256_hex,size_bytes,rollback_size_bytes)
      VALUES($1,'agent','v1','stable','published_external',repeat('a',64),repeat('1',64),repeat('b',64),repeat('2',64),20,40)")
      .bind(release).execute(&db.pool).await.unwrap();
    let path = "/api/v1/job-artifacts/search";
    let result = request(
        &db,
        &headers,
        path,
        Some(json!({"q":"size >= 20","limit":1,"sort":[{"id":"size","desc":true}]})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(result["total"], 3);
    assert_eq!(result["rows"][0]["backup_id"], json!(backup));
    assert_eq!(result["rows"][0]["state"], "missing");
    let unseen = request(
        &db,
        &headers,
        path,
        Some(json!({"q":"type = Backup","client_ids":[]})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(unseen["total"], 0);
    for (scope, count, expected, uri) in [
        (
            "backups:read",
            1,
            "Backup",
            format!("/api/v1/backups/{backup}"),
        ),
        (
            "jobs:read",
            1,
            "Saved file",
            format!("/api/v1/file-transfer-sources/{upload}"),
        ),
        (
            "config:read",
            2,
            "Rollback",
            format!("/api/v1/agent-update-releases/{release}"),
        ),
    ] {
        sqlx::query("UPDATE operators SET role='viewer',scopes=$1 WHERE id=$2")
            .bind(json!([scope]))
            .bind(operator.operator.id)
            .execute(&db.pool)
            .await
            .unwrap();
        let result = request(&db, &headers, path, Some(json!({})), StatusCode::OK).await;
        assert_eq!(result["total"], count);
        assert!(result["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["kind"] == expected));
        request(&db, &headers, &uri, None, StatusCode::OK).await;
    }
    let rollback = request(
        &db,
        &headers,
        path,
        Some(json!({"q":"hash = bbbbb* && type = Rollback"})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(rollback["total"], 1);
    assert_eq!(rollback["rows"][0]["size_bytes"], 40);
    request(
        &db,
        &headers,
        &format!("/api/v1/backups/{backup}"),
        None,
        StatusCode::FORBIDDEN,
    )
    .await;
    request(
        &db,
        &headers,
        &format!("/api/v1/file-transfer-sources/{upload}"),
        None,
        StatusCode::FORBIDDEN,
    )
    .await;
    db.cleanup().await;
}
