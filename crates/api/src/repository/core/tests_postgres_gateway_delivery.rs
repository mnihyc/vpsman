use super::*;
use crate::routes_system::{load_system_dashboard, system_dashboard, SystemDashboardQuery};
use vpsman_common::{
    GatewayForwardMetricsSnapshot, GatewayOutputCause, GatewayOutputHistory, GatewayOutputIssue,
    GatewayOutputKind, GatewayOutputOutcome,
};

#[tokio::test]
async fn postgres_gateway_delivery_excludes_retired_servers_and_requires_job_read_for_details() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "delivery-reader").await;
    insert_client(&db.pool, "current", None).await;
    insert_client(&db.pool, "retired", None).await;
    sqlx::query("UPDATE clients SET hidden_at=now(), status='deleted' WHERE id='retired'")
        .execute(&db.pool)
        .await
        .unwrap();
    let issue = |id: &str| GatewayOutputIssue {
        client_id: id.into(),
        kind: GatewayOutputKind::Command,
        job_id: Some(Uuid::new_v4()),
        queued_unix: 1,
        updated_unix: 3,
        sequence: Some(2),
        failed_attempts: 1,
        http_status: Some(409),
        cause: GatewayOutputCause::TargetInactive,
        outcome: GatewayOutputOutcome::Refused,
    };
    let keep = issue("current");
    insert_job_target(
        &db.pool,
        keep.job_id.unwrap(),
        "current",
        "failed",
        true,
        None,
    )
    .await;
    let metrics = GatewayForwardMetricsSnapshot {
        output_history: Some(GatewayOutputHistory {
            capacity: 50,
            refused: 3,
            issues: vec![issue("current"), issue("retired"), keep],
        }),
        ..Default::default()
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = axum::Router::new().route(
        "/internal/v1/gateway/metrics",
        axum::routing::post(move || async move { Json(metrics) }),
    );
    let control = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let mut state = postgres_app_state(&db);
    state.gateway = GatewayDispatchClient::new_with_timeouts(
        Some(url),
        Some("test-gateway-token-for-forwarding-metrics".into()),
        Default::default(),
    );
    let query = || SystemDashboardQuery {
        window: Some("1h".into()),
        chart_points: Some(20),
    };
    let direct = system_dashboard(State(state.clone()), headers.clone(), Query(query()))
        .await
        .unwrap()
        .0;
    let gateway = &direct.current.gateway_events;
    assert_eq!(gateway.refused_outputs, Some(3));
    let recent = gateway.output_history.as_ref().unwrap();
    assert_eq!(recent.issues.len(), 2);
    assert!(recent.issues[1].job_available);
    assert_eq!(recent.issues[0].event.client_id, "current");
    assert!(!recent.issues[0].job_available);
    let summary = load_system_dashboard(&state, &query(), false)
        .await
        .unwrap();
    assert!(summary.current.gateway_events.output_history.is_none());
    assert_eq!(summary.current.gateway_events.refused_outputs, Some(3));
    sqlx::query("UPDATE operators SET scopes=$2 WHERE id=$1")
        .bind(operator.operator.id)
        .bind(json!(["fleet:read"]))
        .execute(&db.pool)
        .await
        .unwrap();
    let limited = system_dashboard(State(state), headers, Query(query()))
        .await
        .unwrap()
        .0;
    assert_eq!(limited.current.gateway_events.refused_outputs, Some(3));
    assert!(limited.current.gateway_events.output_history.is_none());
    control.abort();
    let _ = control.await;
    db.cleanup().await;
}
