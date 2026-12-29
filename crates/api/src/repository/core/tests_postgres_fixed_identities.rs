use super::*;
use crate::{routes_backups::create_backup_request, routes_restores::create_restore_plan};

#[tokio::test]
async fn postgres_fixed_identities_choose_the_named_backup_source_and_destination() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "backup-operator").await;
    insert_client(&db.pool, "Edge", None).await;
    sqlx::query("UPDATE clients SET display_name='Primary' WHERE id='Edge'")
        .execute(&db.pool)
        .await
        .unwrap();
    insert_client(&db.pool, "edge", None).await;
    let mut state = postgres_app_state(&db);
    state.gateway = state.gateway.with_test_privilege_auto_approve();
    let backup = |id: &str| {
        Json(
            serde_json::from_value(json!({"client_id":id,"paths":["/srv"],"confirmed":true}))
                .unwrap(),
        )
    };
    let absent = create_backup_request(State(state.clone()), headers.clone(), backup("EDGE"))
        .await
        .unwrap_err();
    assert_eq!(absent.code, "backup_client_not_found");
    let (_, Json(source)) =
        create_backup_request(State(state.clone()), headers.clone(), backup("Edge"))
            .await
            .unwrap();
    assert_eq!(source.client_id, "Edge");
    let restore = |id: &str| {
        Json(serde_json::from_value(json!({"source_backup_request_id":source.id,"target_client_id":id,"paths":["/srv"],"confirmed":true})).unwrap())
    };
    let (_, Json(plan)) =
        create_restore_plan(State(state.clone()), headers.clone(), restore("edge"))
            .await
            .unwrap();
    assert_eq!(plan.source_client_id, "Edge");
    assert_eq!(plan.target_client_id, "edge");
    assert_eq!(
        create_restore_plan(State(state), headers, restore("EDGE"))
            .await
            .unwrap_err()
            .code,
        "restore_target_client_not_found"
    );
    db.cleanup().await;
}
