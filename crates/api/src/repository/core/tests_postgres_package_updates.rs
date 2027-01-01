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

/// Stopping a staged install, or suspending a server that waits in it, leaves
/// servers untouched. Their lists must stay ready to install.
#[tokio::test]
async fn postgres_servers_an_install_never_reached_keep_their_update_list() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let operator = postgres_network_operator(&db.repo).await;
    let hosts = ["pkg-installed", "pkg-stopped", "pkg-suspended"];
    for host in hosts {
        insert_client(&db.pool, host, Some(Uuid::new_v4())).await;
    }
    let check = |targets: &[&str]| {
        crate::tests::operation_job_request(
            JobCommand::PackageUpdatePlan {
                expected_provider: None,
                refresh_metadata: false,
            },
            targets,
        )
    };
    let record = |id: Uuid, request: crate::model::CreateJobRequest| {
        let (repo, operator) = (&db.repo, &operator);
        async move {
            repo.record_dispatching_job(
                id,
                &request,
                "command-hash",
                &id.to_string(),
                operator,
                &request.target_client_ids,
            )
            .await
            .unwrap();
        }
    };
    let checked = Uuid::new_v4();
    record(checked, check(&hosts)).await;
    for host in hosts {
        set_postgres_rollout_target_terminal(&db.pool, checked, host, TARGET_STATUS_COMPLETED)
            .await;
    }

    let mut install = crate::tests::operation_job_request(
        JobCommand::PackageUpdateBatch {
            plans: hosts
                .map(|host| HostPackageUpdateTarget {
                    client_id: host.to_string(),
                    provider: HostPackageProvider::Apt,
                    plan_hash: payload_hash(host.as_bytes()),
                })
                .to_vec(),
        },
        &hosts,
    );
    install.rollout = Some(JobRolloutPolicy {
        canary_client_ids: vec![hosts[0].to_string()],
        batch_size: 2,
        max_failures: 0,
        pause_after_canary: true,
        batch_delay_secs: 0,
    });
    let installed = Uuid::new_v4();
    record(installed, install).await;
    assert_eq!(
        db.repo
            .claim_due_job_targets(32, 30, 0)
            .await
            .unwrap()
            .iter()
            .map(|claim| claim.client_id.as_str())
            .collect::<Vec<_>>(),
        [hosts[0]]
    );
    // The waiting servers belong to the install until it has ended for them.
    let waiting = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert_eq!(waiting.len(), 3);
    set_postgres_rollout_target_terminal(&db.pool, installed, hosts[0], TARGET_STATUS_COMPLETED)
        .await;
    sqlx::query("UPDATE clients SET status = 'offline' WHERE id = $1")
        .bind(hosts[2])
        .execute(&db.pool)
        .await
        .unwrap();
    db.repo
        .suspend_agent_with_protected_dispatches(hosts[2], None, &operator, &[])
        .await
        .unwrap();
    db.repo
        .request_job_cancel(installed, &operator, None)
        .await
        .unwrap();
    let states: HashMap<String, String> =
        sqlx::query_as("SELECT client_id, status FROM job_targets WHERE job_id = $1")
            .bind(installed)
            .fetch_all(&db.pool)
            .await
            .unwrap()
            .into_iter()
            .collect();
    assert_eq!(states[hosts[1]], "canceled");
    assert_eq!(states[hosts[2]], "skipped");
    let installs = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert_eq!(installs.keys().collect::<Vec<_>>(), [hosts[0]]);

    // One read answers for every server: the newest attempt of each, and the
    // success behind it.
    let failed = Uuid::new_v4();
    record(failed, check(&hosts[1..2])).await;
    set_postgres_rollout_target_terminal(&db.pool, failed, hosts[1], TARGET_STATUS_FAILED).await;
    let checks = db
        .repo
        .host_package_plan_job_evidence(&hosts)
        .await
        .unwrap();
    let newest = |host: &str| checks[host].latest_attempt.as_ref().unwrap().job_id;
    assert_eq!(
        hosts.map(newest),
        [checked, failed, checked],
        "newest attempts"
    );
    assert!(checks
        .values()
        .all(|check| check.latest_success_job_id == Some(checked)));
    assert!(db
        .repo
        .host_package_plan_job_evidence(&["pkg-unknown"])
        .await
        .unwrap()
        .is_empty());

    // What ended last counts, not what was asked for last.
    for table in ["jobs", "job_targets"] {
        let id = if table == "jobs" { "id" } else { "job_id" };
        sqlx::query(&format!(
            "UPDATE {table} SET completed_at = now() + interval '1 hour' WHERE {id} = $1"
        ))
        .bind(checked)
        .execute(&db.pool)
        .await
        .unwrap();
    }
    let newest = |hosts| db.repo.host_package_plan_job_evidence(hosts);
    let checks = newest(&hosts).await.unwrap();
    assert_eq!(
        checks[hosts[1]].latest_attempt.as_ref().unwrap().job_id,
        checked
    );
    // The same when the job was closed by a transaction that had started
    // before the one that stored its last result.
    sqlx::query(
        "UPDATE jobs SET completed_at = (SELECT completed_at - interval '1 minute' FROM job_targets WHERE job_id = $2)
        WHERE id = $1",
    )
    .bind(checked)
    .bind(failed)
    .execute(&db.pool)
    .await
    .unwrap();
    let checks = newest(&hosts).await.unwrap();
    assert_eq!(
        checks[hosts[1]].latest_attempt.as_ref().unwrap().job_id,
        checked
    );
    // It is newer than the install as well, so nothing was installed since.
    let installs = db.repo.package_installs_since_check(&hosts).await.unwrap();
    assert!(installs.is_empty());
    db.cleanup().await;
}
