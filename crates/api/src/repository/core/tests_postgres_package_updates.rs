use super::*;
use vpsman_common::{HostPackageProvider, HostPackageUpdateTarget};

#[tokio::test]
async fn postgres_package_update_batch_preserves_host_plans_and_replay_identity() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let operator = postgres_network_operator(&db.repo).await;
    let state = postgres_app_state(&db);
    let hosts = ["pkg-debian", "pkg-fedora"];
    let job_id = Uuid::new_v4();
    let mut sessions = HashMap::new();
    let mut plans = Vec::new();
    for (index, client_id) in hosts.iter().enumerate() {
        let incarnation = Uuid::new_v4();
        let session = Uuid::new_v4();
        insert_client(&db.pool, client_id, Some(incarnation)).await;
        sqlx::query("INSERT INTO gateway_sessions(id,gateway_id,client_id,status) VALUES ($1,'gateway-a',$2,'active')")
            .bind(session).bind(*client_id).execute(&db.pool).await.unwrap();
        sessions.insert(*client_id, (incarnation, session));
        plans.push(HostPackageUpdateTarget {
            client_id: client_id.to_string(),
            provider: [HostPackageProvider::Apt, HostPackageProvider::Dnf][index],
            plan_hash: payload_hash(client_id.as_bytes()),
        });
    }
    // A rollout can issue commands in any order. Keep the two lists different.
    plans.reverse();
    let operation = JobCommand::PackageUpdateBatch {
        plans: plans.clone(),
    };
    let aggregate = payload_hash(&vpsman_common::encode_json(&operation).unwrap());
    let request = crate::tests::operation_job_request(operation, &hosts);
    db.repo
        .record_dispatching_job(
            job_id,
            &request,
            &aggregate,
            "batch-fingerprint",
            &operator,
            &request.target_client_ids,
        )
        .await
        .unwrap();
    let claimed = db.repo.claim_due_job_targets(32, 30, 0).await.unwrap();
    assert_eq!(claimed.len(), 2);
    let pending = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert_eq!(pending.len(), 2);
    assert!(pending
        .values()
        .all(|attempt| attempt.completed_at.is_none()));
    for claim in claimed {
        let host = claim.client_id.as_str();
        let plan = plans.iter().find(|p| p.client_id == host).unwrap();
        let expected = JobCommand::PackageUpdateApply {
            provider: plan.provider,
            plan_hash: plan.plan_hash.clone(),
        };
        let wire = vpsman_common::encode_json(&expected).unwrap();
        assert_eq!(vpsman_common::encode_json(&claim.operation).unwrap(), wire);
        assert_eq!(claim.payload_hash, payload_hash(&wire));
        let (incarnation, session) = sessions[host];
        let event = |hash: String| vpsman_common::GatewayCommandOutputIngest {
            gateway_id: "gateway-a".to_string(),
            gateway_session_id: session,
            process_incarnation_id: incarnation,
            spooled_replay: false,
            client_id: host.into(),
            job_id,
            payload_hash: hash,
            seq: 0,
            received_unix: None,
            output: CommandOutput {
                job_id,
                stream: OutputStream::Status,
                data: br#"{"type":"package_update_apply"}"#.to_vec(),
                exit_code: Some(if host == hosts[0] { 0 } else { 1 }),
                done: true,
            },
        };
        let ingest = |hash| {
            crate::routes_ingest::ingest_command_output(
                State(state.clone()),
                internal_gateway_headers(),
                Json(event(hash)),
            )
        };
        let wrong = ingest(aggregate.clone()).await.unwrap_err();
        assert_eq!(wrong.code, "job_output_payload_hash_mismatch");
        let _ = ingest(claim.payload_hash.clone()).await.unwrap();
        let _ = ingest(claim.payload_hash).await.unwrap();
    }
    drain_job_output_terminal_workflow(&state).await;
    assert_eq!(job_status(&db.pool, job_id).await, "partial_success");
    let finished = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert_eq!(finished[hosts[0]].status, "completed");
    assert_eq!(finished[hosts[1]].status, "failed");
    let check_id = Uuid::new_v4();
    let check = crate::tests::operation_job_request(
        JobCommand::PackageUpdatePlan {
            expected_provider: None,
            refresh_metadata: false,
        },
        &[hosts[1]],
    );
    db.repo
        .record_dispatching_job(
            check_id,
            &check,
            "check",
            "check-fingerprint",
            &operator,
            &check.target_client_ids,
        )
        .await
        .unwrap();
    set_postgres_rollout_target_terminal(&db.pool, check_id, hosts[1], TARGET_STATUS_COMPLETED)
        .await;
    let refreshed = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert_eq!(refreshed.len(), 1);
    assert!(refreshed.contains_key(hosts[0]));
    db.cleanup().await;
}
