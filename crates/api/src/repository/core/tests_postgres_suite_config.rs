use super::*;
use crate::routes_suite_config::{get_suite_config, update_suite_config, UpdateSuiteConfigRequest};

#[tokio::test]
async fn postgres_suite_config_review_prevents_two_edits_overwriting_the_same_base() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "config-admin").await;
    let mut state = postgres_app_state(&db);
    state.suite_config_path =
        std::env::temp_dir().join(format!("vpsman-review-{}.toml", Uuid::new_v4()));
    state.gateway = state.gateway.with_test_privilege_auto_approve();
    state.suite_activation = std::sync::Arc::new(crate::state::SuiteActivation::capture(
        &vpsman_common::SuiteConfig::parse("version = 1\n").unwrap(),
    ));
    let start = get_suite_config(State(state.clone()), headers.clone())
        .await
        .unwrap()
        .0;
    assert!(!start.exists);
    assert!(start.keys_changed_since_api_start.is_empty());
    let candidate = |connections| {
        Json(UpdateSuiteConfigRequest {
            expected_revision: start.revision.clone(),
            toml: format!("version = 1\n[capacity]\napi_db_pool = {connections}\n"),
            confirmed: true,
            privilege_assertion: None,
        })
    };
    let (one, two) = tokio::join!(
        update_suite_config(State(state.clone()), headers.clone(), candidate(40)),
        update_suite_config(State(state.clone()), headers.clone(), candidate(48))
    );
    let winner = match (one, two) {
        (Ok(_), Err(error)) => {
            assert_eq!(error.code, "suite_config_review_stale");
            40
        }
        (Err(error), Ok(_)) => {
            assert_eq!(error.code, "suite_config_review_stale");
            48
        }
        result => panic!("only one edit can win: {result:?}"),
    };
    let current = get_suite_config(State(state.clone()), headers.clone())
        .await
        .unwrap()
        .0;
    assert_eq!(
        current.keys_changed_since_api_start,
        ["capacity.api_db_pool"]
    );
    assert_eq!(current.toml, candidate(winner).0.toml);
    assert_ne!(current.revision, start.revision);
    assert_eq!(current.api_started_at, start.api_started_at);
    assert!(current
        .api_environment
        .values()
        .all(|key| key.starts_with("VPSMAN_")));
    let updates: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE action='suite_config.updated'")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(updates, 1);
    let mut revised = candidate(50);
    revised.0.expected_revision = current.revision.clone();
    std::fs::write(
        &state.suite_config_path,
        format!("{}# changed externally\n", current.toml),
    )
    .unwrap();
    let refused = update_suite_config(State(state.clone()), headers, revised)
        .await
        .unwrap_err();
    assert_eq!(refused.code, "suite_config_review_stale");
    assert!(std::fs::read_to_string(&state.suite_config_path)
        .unwrap()
        .ends_with("# changed externally\n"));
    std::fs::remove_file(&state.suite_config_path).unwrap();
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_live_settings_follow_the_file_in_both_directions() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let mut state = postgres_app_state(&db);
    state.suite_config_path =
        std::env::temp_dir().join(format!("vpsman-live-{}.toml", Uuid::new_v4()));
    let own = state.dispatcher_config.batch_limit;
    assert_ne!(own, 200);
    for (section, expected) in [("[capacity]\ndispatcher_batch = 200\n", 200), ("", own)] {
        std::fs::write(&state.suite_config_path, format!("version = 1\n{section}")).unwrap();
        assert_eq!(state.dispatcher_runtime_config().batch_limit, expected);
    }
    std::fs::remove_file(&state.suite_config_path).unwrap();
    db.cleanup().await;
}
