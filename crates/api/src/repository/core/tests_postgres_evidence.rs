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
    sqlx::query("UPDATE clients SET display_name='fleet-name' WHERE id='terminal-report'")
        .execute(&db.pool)
        .await
        .unwrap();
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
            json!({"job_id":Uuid::new_v4(),"client_id":"terminal-report"}),
            220,
        ),
        (
            Uuid::new_v4(),
            "terminal.input",
            json!({"job_id":job,"terminal_session_id":job,"client_id":"terminal-report"}),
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
        "fleet-name && state = closed && opened <= now-240m".into(),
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
    for hidden in ["192.0.2.1", "fleet-name"] {
        let found = json!({"q":hidden});
        let found = request(&db, &headers, path, Some(found), StatusCode::OK).await;
        assert_eq!(found["total"], 0, "{hidden}");
    }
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
    sqlx::query("UPDATE clients SET display_name='fleet-name' WHERE id='artifact-host'")
        .execute(&db.pool)
        .await
        .unwrap();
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
    assert_eq!(result["rows"][0]["name"], "fleet-name");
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
        // The name of a server is not part of any of these three grants.
        let named = json!({"q":"fleet-name"});
        let named = request(&db, &headers, path, Some(named), StatusCode::OK).await;
        assert_eq!(named["total"], 0, "{scope}");
        assert!(!result.to_string().contains("fleet-name"), "{scope}");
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

#[tokio::test]
async fn postgres_retention_rejects_a_replacement_batch_even_at_the_same_count() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "retention-owner").await;
    let original = Uuid::new_v4();
    let retained = Uuid::new_v4();
    for id in [original, retained] {
        sqlx::query("INSERT INTO audit_logs(id, action,target,metadata,created_at)
            VALUES($1,'example.review','test',jsonb_build_object('result','success','origin_kind','operator_request','component','test'),now()-interval '400 days')")
            .bind(id).execute(&db.pool).await.unwrap();
    }
    let path = "/api/v1/history/retention-prune";
    let preview = || json!({"dry_run":true,"domain":"audit_logs","confirmed":false});
    let first = request(&db, &headers, path, Some(preview()), StatusCode::OK).await;
    assert_eq!(first["domains"][0]["matched_rows"], 2);
    let replacement = Uuid::new_v4();
    sqlx::query("UPDATE audit_logs SET id=$2 WHERE id=$1")
        .bind(original)
        .bind(replacement)
        .execute(&db.pool)
        .await
        .unwrap();
    let commit = |response: &Value| json!({"dry_run":false,"confirmed":true,"domain":"audit_logs","preview_hash":response["preview_hash"]});
    let refused = request(
        &db,
        &headers,
        path,
        Some(commit(&first)),
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(
        refused["error"],
        "history_retention_prune_preview_hash_mismatch"
    );
    let second = request(&db, &headers, path, Some(preview()), StatusCode::OK).await;
    assert_eq!(second["domains"][0]["matched_rows"], 2);
    assert_ne!(first["preview_hash"], second["preview_hash"]);
    let done = request(&db, &headers, path, Some(commit(&second)), StatusCode::OK).await;
    assert_eq!(done["domains"][0]["pruned_rows"], 2);
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_retention_records_what_was_cleaned_before_a_later_part_failed() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "retention-half").await;
    insert_client(&db.pool, "half-host", None).await;
    sqlx::query(
        "INSERT INTO audit_logs(id,action,target,metadata,created_at)
         VALUES(gen_random_uuid(),'example.old','test',
            '{\"result\":\"success\",\"origin_kind\":\"operator_request\",\"component\":\"test\"}',
            now()-interval '4000 days')",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO client_status_history(id,client_id,to_status,created_at)
         VALUES(gen_random_uuid(),'half-host','online',now()-interval '4000 days')",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    // The second kind of record cannot be deleted.
    sqlx::raw_sql(
        "CREATE FUNCTION keep_status_history() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'kept'; END $$;
         CREATE TRIGGER keep_status_history BEFORE DELETE ON client_status_history
         FOR EACH ROW EXECUTE FUNCTION keep_status_history();",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let path = "/api/v1/history/retention-prune";
    let preview = json!({"dry_run":true,"confirmed":false});
    let reviewed = request(&db, &headers, path, Some(preview), StatusCode::OK).await;
    request(
        &db,
        &headers,
        path,
        Some(json!({"dry_run":false,"confirmed":true,"preview_hash":reviewed["preview_hash"]})),
        StatusCode::INTERNAL_SERVER_ERROR,
    )
    .await;
    let cleaned: Vec<String> = sqlx::query_scalar(
        "SELECT domain->>'domain' FROM audit_logs, jsonb_array_elements(metadata->'domains') domain
         WHERE metadata->>'component'='history-retention-controller'
           AND (domain->>'pruned_rows')::int > 0",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(cleaned, ["audit_logs"]);
    let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM client_status_history")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(kept, 1);
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_retention_keeps_reactivated_sessions_and_other_rows_on_drift() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    insert_client(&db.pool, "review-host", None).await;
    let first = Uuid::new_v4();
    for id in [first, Uuid::new_v4()] {
        sqlx::query("INSERT INTO gateway_sessions(id,client_id,gateway_id,status,started_at,last_seen_at,ended_at)
            VALUES($1,'review-host','test','ended',now()-interval '401 days',now()-interval '400 days',now()-interval '400 days')")
            .bind(id).execute(&db.pool).await.unwrap();
    }
    let plan = HistoryRetentionPrunePlan {
        domain: HistoryRetentionDomain::GatewaySessions,
        enabled: true,
        prune_limit: 20,
    };
    let batch = db
        .repo
        .review_history_rows(&plan, crate::unix_now())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(batch.ids.len(), 2);
    sqlx::query("UPDATE gateway_sessions SET status='active',ended_at=NULL WHERE id=$1")
        .bind(first)
        .execute(&db.pool)
        .await
        .unwrap();
    assert!(db.repo.delete_reviewed_rows(batch).await.unwrap().is_none());
    let remaining: i64 = sqlx::query_scalar("SELECT count(*) FROM gateway_sessions")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(remaining, 2);
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_retention_export_applies_client_filters_to_every_selected_record() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "export-owner").await;
    for id in ["one", "two"] {
        insert_client(&db.pool, id, None).await;
        sqlx::query(
            "INSERT INTO backup_artifacts(id,client_id,object_key,sha256_hex,size_bytes)
            VALUES ($1,$2,'test-'||$2,repeat('c',64),50)",
        )
        .bind(Uuid::new_v4())
        .bind(id)
        .execute(&db.pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO client_status_history(id,client_id,to_status)
            SELECT md5($1 || n)::uuid,$1,'online' FROM generate_series(1,205) n",
        )
        .bind(id)
        .execute(&db.pool)
        .await
        .unwrap();
    }
    let path="/api/v1/history/export?client_id=two&limit=203&domains=client_status_history,backup_artifacts,job_outputs";
    let result = request(&db, &headers, path, None, StatusCode::OK).await;
    assert_eq!(result["limits"]["job_outputs"], 200);
    assert_eq!(
        result["data"]["client_status_history"]
            .as_array()
            .unwrap()
            .len(),
        203
    );
    assert_eq!(
        result["data"]["backup_artifacts"].as_array().unwrap().len(),
        1
    );
    assert_eq!(result["data"]["backup_artifacts"][0]["client_id"], "two");
    assert_eq!(result["at_limit"], json!(["client_status_history"]));
    let refused = request(
        &db,
        &headers,
        "/api/v1/history/export?client_id=two&domains=client_status_history,system_metric_rollups",
        None,
        StatusCode::BAD_REQUEST,
    )
    .await;
    assert_eq!(refused["error"], "history_export_filter_unsupported");
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_delivery_lookup_and_review_never_widen_the_message_selection() {
    use crate::{
        model_alert_notifications::FleetAlertNotificationDeliveryQuery,
        model_webhook_rules::WebhookRuleDeliveryQuery,
    };
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "message-review").await;
    let via = Uuid::new_v4();
    let first = Uuid::new_v4();
    let second = Uuid::new_v4();
    let episode = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO webhook_rules(id,name,expression,target)
        VALUES ($1,'review','alert.triggered','https://fixture.invalid/')",
    )
    .bind(via)
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO fleet_alert_notification_channels(id,name,scope_kind,min_severity,delivery_kind,target)
        VALUES($1,'review','global','warning','webhook','https://fixture.invalid/')").bind(via).execute(&db.pool).await.unwrap();
    for (id, event, age) in [(first, episode, 1), (second, Uuid::new_v4(), 0)] {
        sqlx::query("INSERT INTO webhook_rule_deliveries
           (id,rule_id,rule_name,event_kind,event_id,status,target,dedupe_key,payload,matched_vps,message,cooldown_until_unix,attempt_count,created_at)
           VALUES ($1,$2,'review','alert.triggered',$3,'failed','https://fixture.invalid/',$4,'{}','[]','example',0,1,now()-$5*interval '1 minute')")
           .bind(id).bind(via).bind(format!("fleet-alert:{event}:triggered")).bind(id.to_string()).bind(age as f64).execute(&db.pool).await.unwrap();
        sqlx::query("INSERT INTO fleet_alert_notification_deliveries
           (id,channel_id,channel_name,alert_id,alert_severity,alert_category,status,delivery_kind,target,dedupe_key,payload,cooldown_until_unix,attempt_count,created_at)
           VALUES ($1,$2,'review',$3,'warning','resource','failed','webhook','https://fixture.invalid/',$4,'{}',0,1,now()-$5*interval '1 minute')")
           .bind(id).bind(via).bind(format!("policy-alert:{event}")).bind(id.to_string()).bind(age as f64).execute(&db.pool).await.unwrap();
    }
    for (path, filter) in [
        ("/api/v1/webhook-deliveries", "rule_id"),
        ("/api/v1/fleet-alert-notifications", "channel_id"),
    ] {
        for criteria in [
            format!("{filter}={via}&limit=1&offset=1"),
            format!("delivery_id={first}"),
            format!("alert_id=policy-alert:{episode}"),
        ] {
            let result = request(
                &db,
                &headers,
                &format!("{path}?{criteria}"),
                None,
                StatusCode::OK,
            )
            .await;
            assert_eq!(result.as_array().unwrap().len(), 1);
            assert_eq!(result[0]["id"], json!(first));
        }
        let preview=request(&db,&headers,&format!("{path}/process"),Some(json!({"status":"failed","limit":1,"delivery_ids":[first],"dry_run":true,"confirmed":false})),StatusCode::OK).await;
        assert_eq!(preview.as_array().unwrap().len(), 1);
        assert_eq!(preview[0]["id"], json!(first));
        assert!(preview[0]["review_preview_hash"].is_string());
        for selection in [json!([]), json!([first, second]), json!([first, first])] {
            request(&db,&headers,&format!("{path}/process"),Some(json!({"status":"failed","limit":1,"delivery_ids":selection,"dry_run":true,"confirmed":false})),StatusCode::BAD_REQUEST).await;
        }
    }
    let webhook = db
        .repo
        .query_webhook_rule_deliveries(
            &WebhookRuleDeliveryQuery {
                delivery_id: Some(first),
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap()
        .remove(0);
    let manual = db
        .repo
        .query_fleet_alert_notification_deliveries(
            &FleetAlertNotificationDeliveryQuery {
                delivery_id: Some(first),
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap()
        .remove(0);
    // Model a worker attempt between the confirmation and the claim. No
    // outbound request is made in this test.
    sqlx::query("UPDATE webhook_rule_deliveries SET attempt_count=2 WHERE id=$1")
        .bind(first)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE fleet_alert_notification_deliveries SET status='queued' WHERE id=$1")
        .bind(first)
        .execute(&db.pool)
        .await
        .unwrap();
    assert!(db
        .repo
        .claim_webhook_rule_delivery_for_process(&webhook, Uuid::new_v4(), 30)
        .await
        .unwrap()
        .is_none());
    assert!(db
        .repo
        .claim_fleet_alert_notification_delivery_for_process(&manual, Uuid::new_v4(), 30)
        .await
        .unwrap()
        .is_none());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_approval_evidence_keeps_old_actions_visible_and_exactly_scoped() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "approval-history").await;
    sqlx::query(
        r#"
        INSERT INTO job_approvals (
            id,job_id,command_type,selector_expression,target_client_ids,target_count,
            payload_hash,request_fingerprint,requester_username,requester_role,
            requested_at,request_reason,status,decided_at,decision_username,decision_reason,job_request
        )
        SELECT md5('approval-'||n)::uuid,md5('job-'||n)::uuid,'shell_argv','tag:fleet',
               CASE WHEN n>300 THEN ARRAY['Edge','secondary'] ELSE ARRAY['edge'] END,
               CASE WHEN n>300 THEN 2 ELSE 1 END,'hash','request','ops','operator',
               now()-n*interval '1 minute', CASE n WHEN 301 THEN 'nightly restart' ELSE 'patch' END,
               CASE n WHEN 301 THEN 'pending' WHEN 302 THEN 'approved' WHEN 303 THEN 'approved' ELSE 'rejected' END,
               CASE WHEN n<>301 THEN now() END, CASE WHEN n<>301 THEN 'reviewer' END,
               CASE WHEN n=302 THEN 'deploy after midnight' END, '{"operation":"unlisted payload"}'
        FROM generate_series(1,303) n
        "#,
    ).execute(&db.pool).await.unwrap();
    sqlx::query("INSERT INTO jobs(id,approval_id,command_type,status,target_count,payload_hash,request_fingerprint)
        VALUES(md5('job-303')::uuid,md5('approval-303')::uuid,'shell_argv','completed',2,'hash','request')")
        .execute(&db.pool).await.unwrap();
    let counts = "/api/v1/job-approvals/counts";
    let search = "/api/v1/job-approvals/search";
    let all = request(
        &db,
        &headers,
        search,
        Some(json!({"limit":2})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(all["total"], 303);
    assert_eq!(all["rows"][0]["status"], "pending");
    assert_eq!(all["rows"][1]["status"], "approved");
    assert_eq!(all["rows"][1]["job_recorded"], false);
    assert!(!all.to_string().contains("unlisted payload"));
    let upper = Some(json!({"client_ids":["Edge"]}));
    assert_eq!(
        request(&db, &headers, counts, upper.clone(), StatusCode::OK).await,
        json!({"total":3,"pending":1,"awaiting_dispatch":1})
    );
    assert_eq!(
        request(
            &db,
            &headers,
            counts,
            Some(json!({"client_ids":["edge"]})),
            StatusCode::OK
        )
        .await,
        json!({"total":300,"pending":0,"awaiting_dispatch":0})
    );
    assert_eq!(
        request(
            &db,
            &headers,
            search,
            Some(json!({"client_ids":[]})),
            StatusCode::OK
        )
        .await["total"],
        0
    );
    for q in [
        "state = pending && nightly",
        "status = awaiting_dispatch && reviewer = reviewer && midnight",
        "server in [/^Edge$/] && state = approved",
        "target != secondary && id = \"no-such-id\"",
    ] {
        let page = request(
            &db,
            &headers,
            search,
            Some(json!({"q":q,"client_ids":["Edge"],"sort":[{"id":"requested","desc":true}]})),
            StatusCode::OK,
        )
        .await;
        assert_eq!(
            page["total"],
            if q.starts_with("target") { 0 } else { 1 },
            "{q}"
        );
    }
    let page = request(
        &db,
        &headers,
        search,
        Some(json!({"q":"state = rejected","offset":299,"limit":10})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(page["total"], 300);
    assert_eq!(page["rows"].as_array().unwrap().len(), 1);
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    for path in [search, counts] {
        request(&db, &headers, path, Some(json!({})), StatusCode::FORBIDDEN).await;
    }
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_remote_tools_find_quiet_sessions_without_exposing_audits_or_lost_downloads() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "session-history").await;
    insert_client(&db.pool, "quiet", None).await;
    insert_client(&db.pool, "busy", None).await;
    sqlx::query(r#"
        WITH opened AS (
          INSERT INTO jobs(id,actor_id,command_type,status,target_count,payload_hash,request_fingerprint,created_at)
          SELECT md5('remote-'||n)::uuid,$1,'terminal_open',CASE WHEN n=241 THEN 'running' ELSE 'completed' END,1,'hash','remote-'||n,now()-n*interval '1 minute'
          FROM generate_series(1,241) n RETURNING id,created_at,status)
        INSERT INTO terminal_sessions(client_id,session_id,job_id,state,last_status,last_event,argv,observed_at,opened_at)
        SELECT CASE WHEN status='running' THEN 'quiet' ELSE 'busy' END,id,id,
            CASE WHEN status='running' THEN 'open' ELSE 'closed' END,
            CASE WHEN status='running' THEN 'opened' ELSE 'closed' END,
            CASE WHEN status='running' THEN 'terminal_open' ELSE 'terminal_close' END,
            '["/bin/sh"]',created_at,created_at FROM opened"#).bind(operator.operator.id).execute(&db.pool).await.unwrap();
    sqlx::query(r#"
        WITH started AS (
           INSERT INTO jobs(id,actor_id,command_type,status,target_count,payload_hash,request_fingerprint,created_at,operation)
           SELECT md5('pull-'||n)::uuid,$1,'file_transfer_download_chunk','completed',1,'hash','pull-'||n,now()-n*interval '1 minute',
              jsonb_build_object('type','file_transfer_download_chunk','session_id',md5('pull-'||n)::uuid,
                 'offset',0,'max_bytes',65536,'resume_token_hash','fixture')
           FROM generate_series(1,241) n RETURNING id,created_at,request_fingerprint AS key)
        INSERT INTO file_transfer_sessions(session_id,client_id,direction,status,path,size_bytes,progress_bytes,sha256_hex,last_event,last_job_id,last_command_type,last_seq,observed_at,handoff_available)
        SELECT id,CASE WHEN key='pull-241' THEN 'quiet' ELSE 'busy' END,
           'download','completed','/srv/log/'||key,42,42,repeat('ab',32),'file_transfer_download_chunk',id,'file_transfer_download_chunk',0,created_at,true FROM started"#
    ).bind(operator.operator.id).execute(&db.pool).await.unwrap();
    let terminal = "/api/v1/terminal-sessions/history";
    let files = "/api/v1/file-transfers/search";
    let older = request(
        &db,
        &headers,
        files,
        Some(json!({"q":"/srv/log/pull-241","client_ids":["quiet"]})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(older["total"], 1);
    assert_eq!(older["rows"][0]["client_id"], "quiet");
    assert_eq!(older["rows"][0]["handoff_available"], false);
    let more=request(&db,&headers,files,Some(json!({"q":"direction = download && size >= 42","offset":240,"limit":1,"sort":[{"id":"time","desc":true}]})),StatusCode::OK).await;
    assert_eq!(
        more["rows"][0]["session_id"],
        older["rows"][0]["session_id"]
    );
    assert_eq!(
        request(
            &db,
            &headers,
            files,
            Some(json!({"client_ids":[]})),
            StatusCode::OK
        )
        .await["total"],
        0
    );
    sqlx::query(
        r#"UPDATE operators SET role='viewer',scopes='["terminal:read"]'::jsonb WHERE id=$1"#,
    )
    .bind(operator.operator.id)
    .execute(&db.pool)
    .await
    .unwrap();
    let open = request(
        &db,
        &headers,
        terminal,
        Some(json!({"q":"state in [open, opening]","sort":[{"id":"activity","desc":true}]})),
        StatusCode::OK,
    )
    .await;
    assert_eq!(open["total"], 1);
    assert_eq!(open["rows"][0]["client_id"], "quiet");
    assert!(open["rows"][0].get("actor").is_none());
    assert!(open["rows"][0].get("events").is_none());
    assert_eq!(
        request(
            &db,
            &headers,
            terminal,
            Some(json!({"q":"state not in [open, opening]","client_ids":["busy"]})),
            StatusCode::OK
        )
        .await["total"],
        240
    );
    request(
        &db,
        &headers,
        terminal,
        Some(json!({"q":"actor = admin"})),
        StatusCode::BAD_REQUEST,
    )
    .await;
    request(&db, &headers, files, Some(json!({})), StatusCode::FORBIDDEN).await;
    db.cleanup().await;
}
