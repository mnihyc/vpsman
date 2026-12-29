use super::*;
use vpsman_common::GatewayCommandOutputIngest;

struct Updating<'a> {
    db: &'a PgReliabilityTestDb,
    client: &'a str,
    job: Uuid,
    incarnation: Uuid,
    session: Uuid,
    sha: String,
}

impl<'a> Updating<'a> {
    async fn start(db: &'a PgReliabilityTestDb, client: &'a str, operation: JobCommand) -> Self {
        let job = Uuid::new_v4();
        let incarnation = Uuid::new_v4();
        let session = Uuid::new_v4();
        let sha = payload_hash(client.as_bytes());
        insert_client(&db.pool, client, Some(incarnation)).await;
        let command = vpsman_common::job_command_type_label(&operation);
        insert_job_target_with_operation(
            &db.pool,
            job,
            client,
            operation,
            command,
            None,
            "running",
            true,
            Some(incarnation),
            300,
            false,
        )
        .await;
        start_test_gateway_session(&db.repo, "gateway-a", client, session).await;
        Self {
            db,
            client,
            job,
            incarnation,
            session,
            sha,
        }
    }

    async fn verify(&self, digest: &str) -> bool {
        let event = GatewayAgentUpdateVerificationIngest {
            gateway_id: "gateway-a".to_string(),
            gateway_session_id: self.session,
            process_incarnation_id: self.incarnation,
            client_id: self.client.to_owned(),
            request: AgentUpdateVerificationRequest {
                job_id: self.job,
                version_url: "https://updates.example/version.json".to_string(),
                artifact_url: "https://updates.example/vpsman-agent".to_string(),
                asset_name: "vpsman-agent-linux-x86_64-musl".to_string(),
                sha256_hex: digest.to_owned(),
            },
        };
        crate::routes_ingest::verify_agent_update_artifact(
            State(postgres_app_state(self.db)),
            internal_gateway_headers(),
            Json(event),
        )
        .await
        .unwrap()
        .0
        .approved
    }

    async fn send(&self, seq: i32, status: Value, exit: Option<i32>) {
        let event = GatewayCommandOutputIngest {
            gateway_id: "gateway-a".to_string(),
            gateway_session_id: self.session,
            process_incarnation_id: self.incarnation,
            spooled_replay: false,
            client_id: self.client.to_owned(),
            job_id: self.job,
            payload_hash: job_payload_hash(&self.db.pool, self.job).await,
            seq,
            received_unix: None,
            output: CommandOutput {
                job_id: self.job,
                stream: OutputStream::Status,
                data: serde_json::to_vec(&status).unwrap(),
                exit_code: exit,
                done: exit.is_some(),
            },
        };
        let _ = crate::routes_ingest::ingest_command_output(
            State(postgres_app_state(self.db)),
            internal_gateway_headers(),
            Json(event),
        )
        .await
        .unwrap();
    }

    fn restarting(&self) -> Value {
        json!({
            "type":"agent_update_activation","status":"activated_pending_restart",
            "restart":"self_restart_requested","sha256_hex":self.sha
        })
    }

    async fn reconnect(&self, digest: &str) {
        self.db
            .repo
            .upsert_agent_hello(&hello_event(
                self.client,
                Uuid::new_v4(),
                Some(AgentUpdateHeartbeat {
                    activation_job_id: self.job,
                    sha256_hex: digest.to_string(),
                    marker_unix: 100,
                    observed_unix: 101,
                }),
            ))
            .await
            .unwrap();
    }

    async fn assert_status(&self, expected: &str) {
        assert_eq!(
            target_status(&self.db.pool, self.job, self.client).await,
            expected,
            "{}",
            self.client
        );
    }
}

fn update(activate: bool, restart_agent: bool) -> JobCommand {
    JobCommand::AgentUpdateCheck {
        version_url: None,
        activate,
        restart_agent,
    }
}

#[tokio::test]
async fn postgres_manifest_restart_waits_for_matching_heartbeat_in_either_order() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let run = Updating::start(&db, "restart-pending", update(true, true)).await;
    assert!(run.verify(&run.sha).await);
    // An older agent can finish sending before it starts a new process.
    // Deliver the final output first to cover gap closure in the non-final handler.
    run.send(1, run.restarting(), Some(0)).await;
    run.send(
        0,
        json!({"type":"agent_update","status":"staged","sha256_hex":run.sha}),
        None,
    )
    .await;
    run.assert_status("running").await;
    run.send(1, run.restarting(), Some(0)).await;
    drain_job_output_terminal_workflow(&postgres_app_state(&db)).await;
    run.assert_status("running").await;
    assert_eq!(job_status(&db.pool, run.job).await, "running");
    run.reconnect(&run.sha).await;
    run.assert_status("completed").await;
    assert_eq!(job_status(&db.pool, run.job).await, "completed");
    assert_eq!(
        latest_status_output_json(&db.pool, run.job, run.client).await["code"],
        "agent_update_restart_heartbeat_verified"
    );

    let early = Updating::start(&db, "restart-early", update(true, true)).await;
    assert!(early.verify(&early.sha).await);
    // A restart may cut off the entire result stream.
    early.reconnect(&early.sha).await;
    early.assert_status("completed").await;
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_manifest_restart_pins_each_approval_and_rejects_the_wrong_build() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let run = Updating::start(&db, "restart-mismatch", update(true, true)).await;
    let other = payload_hash(b"different build");
    assert!(run.verify(&run.sha).await);
    assert!(run.verify(&run.sha.to_ascii_uppercase()).await);
    assert!(!run.verify(&other).await);
    run.send(0, run.restarting(), Some(0)).await;
    run.reconnect(&other).await;
    run.assert_status("failed").await;
    assert_eq!(
        latest_status_output_json(&db.pool, run.job, run.client).await["code"],
        "agent_update_activation_heartbeat_hash_mismatch"
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_manifest_restart_deadline_reports_missing_heartbeat() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let run = Updating::start(&db, "restart-missing", update(true, true)).await;
    assert!(run.verify(&run.sha).await);
    run.send(0, run.restarting(), Some(0)).await;
    sqlx::query("UPDATE job_targets SET deadline_at=now()-interval '1 second' WHERE job_id=$1")
        .bind(run.job)
        .execute(&db.pool)
        .await
        .unwrap();
    db.repo.expire_control_timeout_targets(10).await.unwrap();
    run.assert_status("agent_lost").await;
    assert_eq!(
        latest_status_output_json(&db.pool, run.job, run.client).await["code"],
        "agent_update_restart_missing_heartbeat"
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_manifest_restart_ignores_non_restarting_outcomes() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let current = Updating::start(&db, "restart-current", update(true, true)).await;
    current
        .send(
            0,
            json!({"type":"agent_update_check","status":"current"}),
            Some(0),
        )
        .await;
    current.assert_status("completed").await;
    let stage = Updating::start(&db, "restart-stage", update(false, false)).await;
    assert!(stage.verify(&stage.sha).await);
    stage
        .send(0, json!({"type":"agent_update","status":"staged"}), Some(0))
        .await;
    stage.assert_status("completed").await;
    let manual = Updating::start(&db, "restart-manual", update(true, false)).await;
    assert!(manual.verify(&manual.sha).await);
    manual.send(0, json!({"type":"agent_update_activation","status":"activated_pending_restart","restart":"manual_restart_required"}), Some(0)).await;
    manual.assert_status("completed").await;
    let failed = Updating::start(&db, "restart-failed", update(true, true)).await;
    assert!(failed.verify(&failed.sha).await);
    failed
        .send(0, json!({"type":"command_failed"}), Some(1))
        .await;
    failed.assert_status("failed").await;
    let shell = Updating::start(
        &db,
        "restart-unrelated",
        JobCommand::Shell {
            argv: vec!["true".into()],
            pty: false,
        },
    )
    .await;
    shell.send(0, shell.restarting(), Some(0)).await;
    shell.assert_status("completed").await;
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_manifest_restart_explicit_switch_waits_for_the_pinned_build() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let client = "restart-pinned";
    let pinned = Updating::start(
        &db,
        client,
        JobCommand::AgentUpdateActivate {
            staged_sha256_hex: payload_hash(client.as_bytes()),
            restart_agent: true,
        },
    )
    .await;
    pinned.send(0, pinned.restarting(), Some(0)).await;
    pinned.assert_status("running").await;
    pinned.reconnect(&pinned.sha).await;
    pinned.assert_status("completed").await;
    db.cleanup().await;
}
