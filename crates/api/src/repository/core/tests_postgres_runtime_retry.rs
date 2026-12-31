use super::*;
use crate::{
    model::{RuntimeRetryRequest, RuntimeRetryScope, RuntimeRetryTarget},
    routes_runtime_config_workspace::retry_runtime_config,
    runtime_config::compose_runtime_config,
};
use vpsman_common::{runtime_config_content_hash, AgentRuntimeConfig};

async fn failed_application(
    db: &PgReliabilityTestDb,
    state: &AppState,
    id: &str,
    reason: &str,
) -> RuntimeRetryTarget {
    let incarnation = Uuid::new_v4();
    insert_client(&db.pool, id, Some(incarnation)).await;
    let job = Uuid::new_v4();
    let pending = compose_runtime_config(state, id, 1).await.unwrap();
    let hash = runtime_config_content_hash(&pending).unwrap();
    insert_job_target_with_operation(
        &db.pool,
        job,
        id,
        JobCommand::RuntimeConfigSync {
            desired_version: 1,
            reason: reason.into(),
            config: Box::new(pending.clone()),
        },
        "runtime_config_sync",
        None,
        "failed",
        false,
        Some(incarnation),
        30,
        false,
    )
    .await;
    let revision = sqlx::query_scalar::<_, String>(
        "WITH selected AS (SELECT nextval('runtime_config_desired_revision_seq') AS seq)
         INSERT INTO client_runtime_config_owners(client_id,source_revision,reconciled_revision)
         SELECT $1, seq, seq FROM selected
         ON CONFLICT(client_id) DO UPDATE SET source_revision=EXCLUDED.source_revision,
         reconciled_revision=EXCLUDED.reconciled_revision RETURNING source_revision::text",
    )
    .bind(id)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO client_runtime_config_apply_state(
        client_id,pending_job_id,pending_version,pending_reason,pending_config,pending_content_hash,pending_status,pending_error)
        VALUES($1,$2,1,$3,$4,$5,'failed','service unavailable')")
        .bind(id).bind(job).bind(reason).bind(SqlJson(pending)).bind(hash)
        .execute(&db.pool).await.unwrap();
    let report = db
        .repo
        .list_runtime_config_apply_states(Some(id))
        .await
        .unwrap()
        .pop()
        .unwrap();
    RuntimeRetryTarget {
        client_id: id.to_string(),
        revision,
        failed_job_id: job,
        scope: report.retry_scope.unwrap(),
    }
}

fn request(targets: &[RuntimeRetryTarget]) -> Json<RuntimeRetryRequest> {
    Json(RuntimeRetryRequest {
        targets: targets.to_vec(),
        confirmed: true,
        privilege_assertion: None,
    })
}

#[tokio::test]
async fn postgres_runtime_retry_is_exact_audited_and_does_not_replace_overrides() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "config-retry").await;
    db.repo
        .initialize_system_configuration_presets()
        .await
        .unwrap();
    let mut state = postgres_app_state(&db);
    let one = failed_application(&db, &state, "retry-A", "operator_runtime_config_override").await;
    // Identifiers are case-sensitive. Display names must be distinct even
    // without case, as they are when an operator names the machines.
    sqlx::query("UPDATE clients SET display_name='Primary' WHERE id='retry-A'")
        .execute(&db.pool)
        .await
        .unwrap();
    let two = failed_application(
        &db,
        &state,
        "retry-a",
        "agent_reconnect_runtime_tunnels_sync",
    )
    .await;
    assert_eq!(one.scope, RuntimeRetryScope::Settings);
    assert_eq!(two.scope, RuntimeRetryScope::Tunnels);
    let targets = [one, two];
    state.gateway = GatewayDispatchClient::new_with_timeouts(
        Some("http://127.0.0.1:1".into()),
        None,
        Default::default(),
    );
    let refused = retry_runtime_config(State(state.clone()), headers.clone(), request(&targets))
        .await
        .unwrap_err();
    assert_eq!(refused.code, "privilege_assertion_required");
    state.gateway = state.gateway.with_test_privilege_auto_approve();
    let mut unconfirmed = request(&targets);
    unconfirmed.0.confirmed = false;
    assert_eq!(
        retry_runtime_config(State(state.clone()), headers.clone(), unconfirmed)
            .await
            .unwrap_err()
            .code,
        "runtime_config_retry_confirmation_required"
    );
    let mut duplicate = targets.clone();
    duplicate[1] = duplicate[0].clone();
    assert_eq!(
        retry_runtime_config(State(state.clone()), headers.clone(), request(&duplicate))
            .await
            .unwrap_err()
            .code,
        "runtime_config_retry_targets_invalid"
    );
    for field in ["job", "revision", "scope"] {
        let mut stale = targets.clone();
        match field {
            "job" => stale[1].failed_job_id = Uuid::new_v4(),
            "revision" => stale[0].revision = "99999".into(),
            _ => stale[1].scope = RuntimeRetryScope::Settings,
        }
        let refused = retry_runtime_config(State(state.clone()), headers.clone(), request(&stale))
            .await
            .unwrap_err();
        assert_eq!(refused.code, "runtime_config_retry_stale");
    }
    let before: i64 =
        sqlx::query_scalar("SELECT count(*) FROM client_runtime_config_reconcile_work")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(before, 0);
    let (a, b) = tokio::join!(
        retry_runtime_config(State(state.clone()), headers.clone(), request(&targets)),
        retry_runtime_config(State(state), headers, request(&targets))
    );
    let (sync, refused) = match (a, b) {
        (Ok(Json(sync)), Err(error)) | (Err(error), Ok(Json(sync))) => (sync, error),
        pair => panic!("expected exactly one accepted retry, got {pair:?}"),
    };
    assert_eq!(refused.code, "runtime_config_retry_stale");
    assert_eq!(sync.len(), targets.len());
    for (saved, target) in sync.iter().zip(&targets) {
        assert_eq!(saved.client_id, target.client_id);
        assert!(saved.job_id.is_none());
        let (revision,reason,requested_by):(String,String,Uuid)=sqlx::query_as(
         "SELECT desired_revision::text,reason,requested_by FROM client_runtime_config_reconcile_work WHERE client_id=$1")
         .bind(&target.client_id).fetch_one(&db.pool).await.unwrap();
        assert_eq!(saved.desired_revision.as_ref(), Some(&revision));
        assert_ne!(revision, target.revision);
        assert_eq!(requested_by, operator.operator.id);
        let scope = vpsman_common::runtime_config_reconcile_scope_from_reason(&reason);
        assert_eq!(
            scope.requires_reconcile(),
            target.scope == RuntimeRetryScope::Tunnels
        );
        assert!(!scope.includes(vpsman_common::RuntimeConfigReconcileResource::PortForwarding));
        let audit:Value=sqlx::query_scalar("SELECT metadata FROM audit_logs WHERE action='runtime_config.application_retried' AND target=$1")
         .bind(format!("client:{}",target.client_id)).fetch_one(&db.pool).await.unwrap();
        assert_eq!(audit["failed_job_id"], json!(target.failed_job_id));
        assert_eq!(audit["desired_revision"], json!(revision));
        assert_eq!(audit["operator_session_id"], json!(operator.session_id));
    }
    assert!(db
        .repo
        .list_runtime_config_apply_states(None)
        .await
        .unwrap()
        .iter()
        .all(|report| report.retry_scope.is_none()));
    assert!(db
        .repo
        .list_runtime_config_overrides(None)
        .await
        .unwrap()
        .is_empty());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_runtime_retry_refuses_a_recovered_host_or_changed_content_as_one_batch() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "config-recovered").await;
    db.repo
        .initialize_system_configuration_presets()
        .await
        .unwrap();
    let mut state = postgres_app_state(&db);
    state.gateway = state.gateway.with_test_privilege_auto_approve();
    let first = failed_application(&db, &state, "retry-host-a", "port_forward_table_reapply").await;
    let second = failed_application(
        &db,
        &state,
        "retry-host-b",
        "operator_runtime_config_override",
    )
    .await;
    assert_eq!(first.scope, RuntimeRetryScope::Forwarding);
    let targets = [first, second];
    sqlx::query("UPDATE operators SET scopes=$2 WHERE id=$1")
        .bind(operator.operator.id)
        .bind(json!(["config:read", "config:write"]))
        .execute(&db.pool)
        .await
        .unwrap();
    let forbidden = retry_runtime_config(State(state.clone()), headers.clone(), request(&targets))
        .await
        .unwrap_err();
    assert_eq!(forbidden.code, "operator_scope_insufficient");
    sqlx::query("UPDATE operators SET scopes=$2 WHERE id=$1")
        .bind(operator.operator.id)
        .bind(json!(["config:read", "config:write", "network:write"]))
        .execute(&db.pool)
        .await
        .unwrap();
    let wrong=sqlx::query("UPDATE client_runtime_config_apply_state SET pending_content_hash='changed' WHERE client_id=$1")
      .bind(&targets[1].client_id).execute(&db.pool).await.unwrap();
    assert_eq!(wrong.rows_affected(), 1);
    let refused = retry_runtime_config(State(state.clone()), headers.clone(), request(&targets))
        .await
        .unwrap_err();
    assert_eq!(refused.code, "runtime_config_retry_stale");
    db.repo
        .record_runtime_config_apply_terminal_for_target_status(
            targets[1].failed_job_id,
            &targets[1].client_id,
            "completed",
            None,
        )
        .await
        .unwrap();
    let refused = retry_runtime_config(State(state), headers, request(&targets))
        .await
        .unwrap_err();
    assert_eq!(refused.code, "runtime_config_retry_stale");
    let remaining: i64 =
        sqlx::query_scalar("SELECT count(*) FROM client_runtime_config_reconcile_work")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(remaining, 0);
    db.cleanup().await;
}

#[test]
fn runtime_retry_covers_a_failed_network_change_once_the_agent_keeps_the_new_document() {
    let previous = AgentRuntimeConfig::default();
    let mut pending = previous.clone();
    pending.network.port_forwarding.desired_hash = "label-only".into();
    assert_eq!(
        RuntimeRetryScope::for_failure(
            Some(&previous),
            &pending,
            "operator_runtime_config_override"
        ),
        RuntimeRetryScope::Settings
    );
    pending.network.port_forwarding.native_cleanup_pending = true;
    let forwarding = RuntimeRetryScope::for_failure(
        Some(&previous),
        &pending,
        "network_adapter_definition_updated",
    );
    assert_eq!(forwarding, RuntimeRetryScope::Forwarding);
    let both = RuntimeRetryScope::for_failure(Some(&previous), &pending, "tunnel_plan_updated");
    assert_eq!(both, RuntimeRetryScope::TunnelsAndForwarding);
    let repair = vpsman_common::runtime_config_reconcile_scope_from_reason(
        both.reason("tunnel_plan_updated"),
    );
    assert!(repair.includes(vpsman_common::RuntimeConfigReconcileResource::RuntimeTunnels));
    assert!(repair.includes(vpsman_common::RuntimeConfigReconcileResource::PortForwarding));
}

#[tokio::test]
async fn postgres_runtime_retry_mixed_preset_does_not_replace_an_unchanged_assignment() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    db.repo
        .initialize_system_configuration_presets()
        .await
        .unwrap();
    let operator = postgres_network_operator(&db.repo).await;
    for id in ["first", "second"] {
        insert_client(&db.pool, id, None).await;
    }
    let preset = db
        .repo
        .create_configuration_preset(
            &CreateConfigurationPresetRequest {
                behavior: "process_inventory".into(),
                name: "Host processes".into(),
                description: None,
                definition: json!({"source":"linux_procfs","proc_root":"/host/proc"}),
            },
            &operator,
        )
        .await
        .unwrap();
    let mut request = PreviewConfigurationSourceOverrideRequest {
        action: ConfigurationOverrideAction::Set,
        behavior: "process_inventory".into(),
        preset_id: Some(preset.id),
        selector_expression: String::new(),
        target_client_ids: vec!["first".into()],
    };
    let single = db
        .repo
        .preview_configuration_source_override(&request)
        .await
        .unwrap();
    db.repo
        .apply_configuration_source_override(&single, &operator)
        .await
        .unwrap();
    let previous = || {
        sqlx::query_as::<_,(i64,String)>("SELECT owner.source_revision,preset.updated_at::text FROM client_configuration_preset_overrides preset JOIN client_runtime_config_owners owner USING(client_id) WHERE preset.client_id='first'").fetch_one(&db.pool)
    };
    let first = previous().await.unwrap();
    request.target_client_ids.push("second".into());
    let mixed = db
        .repo
        .preview_configuration_source_override(&request)
        .await
        .unwrap();
    assert_eq!(mixed.targets.len(), 2);
    assert_eq!(mixed.application_clients(), ["second"]);
    db.repo
        .apply_configuration_source_override(&mixed, &operator)
        .await
        .unwrap();
    assert_eq!(previous().await.unwrap(), first);
    let explicit = db
        .repo
        .preview_configuration_source_override(&request)
        .await
        .unwrap();
    assert!(explicit.check_only());
    db.repo
        .apply_configuration_source_override(&explicit, &operator)
        .await
        .unwrap();
    let checked = previous().await.unwrap();
    assert!(checked.0 > first.0);
    assert_eq!(checked.1, first.1);
    db.cleanup().await;
}
