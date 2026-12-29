use super::*;
use crate::{
    model::{FleetAlertList, FleetAlertPageRequest},
    routes_alerts::search_fleet_alerts,
};

#[tokio::test]
async fn postgres_alert_pages_keep_an_entire_burst_and_scope_the_query_before_paging() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "alert-reader").await;
    for id in ["affected", "other"] {
        insert_client(&db.pool, id, None).await;
    }
    // A single evaluation may open hundreds of conditions in one transaction.
    sqlx::query(
        r#"
        INSERT INTO alert_episodes (
            id, public_id, producer_kind, natural_key, record_kind,
            trigger_generation, trigger_severity, trigger_category, severity, category,
            target_kind, target_id,client_id,title,detail,source_status,evidence,lifecycle_state,
            triggered_at,last_confirmed_at,policy_group_id,policy_rule_id,policy_rule_version,
            policy_rule_kind,policy_group_name,policy_rule_name
        )
        SELECT md5('burst'||n)::uuid,'burst-'||n,'policy.lifecycle','distinct-'||n,'condition',
            1,'warning','resource','warning','resource','agent',owner,owner,
            'High CPU','Triggered together','triggered','{}'::jsonb,'triggered',
            now()-interval '5 seconds',now(),md5('group'||n)::uuid,md5('rule'||n)::uuid,1,
            'metric','Fixture','CPU'
        FROM generate_series(1,404) n,
             LATERAL (SELECT CASE WHEN n<=403 THEN 'affected' ELSE 'other' END AS owner) targets
    "#,
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let search = |request| {
        search_fleet_alerts(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(request),
        )
    };
    let history = || FleetAlertPageRequest {
        view: FleetAlertList::History,
        cursor: None,
        limit: Some(200),
        client_ids: Some(vec!["affected".into()]),
        severity: Some("warning".into()),
        category: Some("resource".into()),
        operator_state: None,
        include_muted: Some(true),
        start_unix: Some(crate::unix_now() - 60),
        end_unix: None,
    };
    let mut ids = std::collections::BTreeSet::new();
    let mut cursor = None;
    for size in [200, 200, 3] {
        let Json(page) = search(FleetAlertPageRequest {
            cursor,
            ..history()
        })
        .await
        .unwrap();
        assert_eq!(page.items.len(), size);
        assert!(page.items.iter().all(
            |item| item.client_id.as_deref() == Some("affected") && ids.insert(item.id.clone())
        ));
        assert_eq!(page.has_more, size == 200);
        assert_eq!(page.has_more, page.next_cursor.is_some());
        cursor = page.next_cursor;
    }
    assert_eq!(ids.len(), 403);
    let read = |view| {
        search(FleetAlertPageRequest {
            view,
            client_ids: Some(vec!["other".into()]),
            ..history()
        })
    };
    assert_eq!(
        read(FleetAlertList::Current).await.unwrap().0.items.len(),
        1
    );
    assert_eq!(
        read(FleetAlertList::Conditions).await.unwrap().0.items[0].id,
        "burst-404"
    );
    assert!(read(FleetAlertList::Events)
        .await
        .unwrap()
        .0
        .items
        .is_empty());
    sqlx::query("UPDATE alert_episodes SET lifecycle_state='resolved',resolved_at=now(),resolution_reason='condition_recovered' WHERE public_id='burst-404'").execute(&db.pool).await.unwrap();
    assert_eq!(
        read(FleetAlertList::History).await.unwrap().0.items.len(),
        1
    );
    assert!(read(FleetAlertList::Current)
        .await
        .unwrap()
        .0
        .items
        .is_empty());
    assert!(search(FleetAlertPageRequest {
        client_ids: Some(vec![]),
        ..history()
    })
    .await
    .unwrap()
    .0
    .items
    .is_empty());
    assert_eq!(
        search(FleetAlertPageRequest {
            cursor: Some("malformed".into()),
            ..history()
        })
        .await
        .err()
        .unwrap()
        .status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        search(FleetAlertPageRequest {
            end_unix: Some(u64::MAX),
            ..history()
        })
        .await
        .err()
        .unwrap()
        .status,
        StatusCode::BAD_REQUEST
    );
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        search(history()).await.err().unwrap().status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}
