use super::*;
use crate::{
    model::{OperatorAuthEventQuery, SessionListQuery},
    repository_job_search::evidence::EvidenceRequest,
    routes_job_search::{search_gateway_sessions, search_operator_sessions},
};

#[tokio::test]
async fn postgres_servers_carry_the_version_of_their_agent_once_it_has_connected() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let process = Uuid::new_v4();
    insert_client(&db.pool, "edge", Some(process)).await;
    insert_client(&db.pool, "new", None).await;
    let mut hello = hello_event("edge", process, None);
    hello.hello.agent_version = "0.6.0".into();
    assert!(db.repo.upsert_agent_hello(&hello).await.unwrap());
    let versions = db
        .repo
        .list_agents()
        .await
        .unwrap()
        .into_iter()
        .map(|server| (server.id, server.agent_version))
        .collect::<Vec<_>>();
    assert_eq!(
        versions,
        [("edge".into(), Some("0.6.0".into())), ("new".into(), None)]
    );
    let edge = db.repo.agent_by_id("edge").await.unwrap();
    assert_eq!(edge.agent_version.as_deref(), Some("0.6.0"));
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_access_history_reports_the_version_of_that_connection_and_keeps_quiet_hosts() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "connection-reader").await;
    let host = "quiet-edge";
    let process = Uuid::new_v4();
    insert_client(&db.pool, host, Some(process)).await;
    let mut previous = hello_event(host, process, None);
    previous.hello.agent_version = "0.5.44".into();
    previous.hello.internal_build_number = 301;
    assert!(db.repo.upsert_agent_hello(&previous).await.unwrap());
    let mut current = hello_event(host, Uuid::new_v4(), None);
    current.gateway_session_id = Uuid::new_v4();
    current.hello.agent_version = "0.6.0".into();
    current.hello.internal_build_number = 302;
    assert!(db.repo.upsert_agent_hello(&current).await.unwrap());
    sqlx::query("INSERT INTO gateway_sessions(id,gateway_id,client_id,status,last_seen_at,ended_at)
      SELECT md5('connection'||n)::uuid,'primary',$1,'ended',now(),now() FROM generate_series(1,205)n")
      .bind(host).execute(&db.pool).await.unwrap();
    let live = db
        .repo
        .list_gateway_sessions(&SessionListQuery {
            active_only: true,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(live.len(), 1);
    assert_eq!(live[0].id, current.gateway_session_id);
    assert_eq!(live[0].internal_build_number, Some(302));
    let search = |request| {
        search_gateway_sessions(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(request),
        )
    };
    let Json(older) = search(EvidenceRequest {
        client_ids: Some(vec![host.into()]),
        q: "build = 301".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(older.total, 1);
    assert_eq!(older.rows[0].id, previous.gateway_session_id);
    assert_eq!(older.rows[0].agent_version, "0.5.44");
    let Json(ended) = search(EvidenceRequest {
        q: "state = ended".into(),
        offset: Some(204),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(ended.total, 205);
    assert!(ended.rows[0].agent_version.is_empty());
    assert!(ended.rows[0].internal_build_number.is_none());
    sqlx::query(
        "INSERT INTO client_key_revocations(id,client_id,public_key_sha256_hex)
     SELECT md5('retired'||n)::uuid,$1,repeat(md5(n::text),2) FROM generate_series(1,1001)n",
    )
    .bind(host)
    .execute(&db.pool)
    .await
    .unwrap();
    let mut page = ListQuery {
        limit: Some(1000),
        sort: Some("id".into()),
        dir: Some("asc".into()),
        ..Default::default()
    };
    let first = db.repo.list_client_key_revocations(&page).await.unwrap();
    assert_eq!(first.len(), 1000);
    page.after_id = Some(first.last().unwrap().id);
    assert_eq!(
        db.repo
            .list_client_key_revocations(&page)
            .await
            .unwrap()
            .len(),
        1
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_access_history_separates_live_sessions_from_recent_sign_ins_and_keeps_origins() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "session-reader").await;
    let owner = operator.operator.id;
    let here = operator.session_id.unwrap();
    sqlx::query("INSERT INTO operator_sessions(id,operator_id,access_token_hash,refresh_token_hash,expires_at,refresh_expires_at,revoked_at)
        SELECT md5('session'||n)::uuid,$1,'access-'||n,'renew-'||n,
        now()-interval '1 hour',now()+interval '1 hour',CASE WHEN n>200 THEN now() END
        FROM generate_series(1,405)n")
        .bind(owner).execute(&db.pool).await.unwrap();
    let signed_in = Uuid::new_v4();
    sqlx::query("INSERT INTO audit_logs(id,actor_id,action,target,metadata,created_at)
        VALUES ($1,$2,'operator_auth.login_success','fixture',jsonb_build_object('result','success','origin_kind','authentication','component','operator-auth','operator_id',$2::uuid,
            'operator_username','session-reader','remote_ip','192.0.2.1','operator_session_id',$3::uuid),now()-interval '1 hour')")
        .bind(signed_in).bind(owner).bind(here).execute(&db.pool).await.unwrap();
    // Refused since then, a second apart and in turns: wrong, then too many.
    sqlx::query("INSERT INTO audit_logs(id,action,target,metadata,created_at)
        SELECT lpad(to_hex(n),32,'0')::uuid,'operator_auth.login_'||result,'fixture',
          jsonb_build_object('attempted_username','another-account','result',result,'origin_kind','authentication','component','operator-auth'),
          now()-n*interval '1 second'
        FROM generate_series(1,205)n,LATERAL(SELECT CASE WHEN n%2=0 THEN 'throttled' ELSE 'failure' END AS result)kind")
        .execute(&db.pool).await.unwrap();
    let refused = |numbers: [u128; 3]| numbers.map(Uuid::from_u128).to_vec();
    let mut query = SessionListQuery {
        active_only: true,
        limit: Some(200),
        ..Default::default()
    };
    let mut active = db.repo.list_operator_sessions(&query, here).await.unwrap();
    assert_eq!(active.len(), 200);
    query.after_id = Some(active.last().unwrap().id);
    active.extend(db.repo.list_operator_sessions(&query, here).await.unwrap());
    assert_eq!(active.len(), 201);
    assert_eq!(active.iter().filter(|s| s.current).count(), 1);
    assert_eq!(
        active
            .iter()
            .find(|s| s.current)
            .unwrap()
            .sign_in_ip
            .as_deref(),
        Some("192.0.2.1")
    );
    let events = db
        .repo
        .list_operator_auth_events(&OperatorAuthEventQuery {
            limit: Some(200),
            include_latest: true,
            operator_id: None,
            username: None,
            result: None,
        })
        .await
        .unwrap();
    assert_eq!(events.len(), 201);
    assert_eq!(events.last().unwrap().session_id, Some(here));
    // The newest of one name, account or result, however many others there are.
    for (username, operator_id, result, newest) in [
        (None, None, None, refused([1, 2, 3])),
        (Some("another-account"), None, None, refused([1, 2, 3])),
        (Some("session-reader"), None, None, vec![signed_in]),
        (None, Some(owner), None, vec![signed_in]),
        (None, None, Some("success"), vec![signed_in]),
        (None, None, Some("failure"), refused([1, 3, 5])),
        (None, None, Some("throttled"), refused([2, 4, 6])),
        (Some("another-account"), None, Some("success"), vec![]),
        (Some("nobody"), None, None, vec![]),
    ] {
        let events = db
            .repo
            .list_operator_auth_events(&OperatorAuthEventQuery {
                limit: Some(3),
                include_latest: false,
                operator_id,
                username: username.map(Into::into),
                result: result.map(Into::into),
            })
            .await
            .unwrap();
        assert_eq!(
            events.iter().map(|event| event.id).collect::<Vec<_>>(),
            newest,
            "{username:?} {operator_id:?} {result:?}"
        );
    }
    let sessions = |request| {
        search_operator_sessions(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(request),
        )
    };
    let Json(open) = sessions(EvidenceRequest {
        q: "state = idle".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(open.total, 200);
    let Json(older) = sessions(EvidenceRequest {
        q: "state = ended".into(),
        offset: Some(204),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(older.total, 205);
    assert!(older.rows[0].revoked);
    let Json(own) = sessions(EvidenceRequest {
        q: "192.0.2.1".into(),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(own.total, 1);
    assert!(own.rows[0].current);
    let rendered = serde_json::to_string(&own).unwrap();
    assert!(!rendered.contains("token_hash"));
    sqlx::query("UPDATE operators SET role='viewer' WHERE id=$1")
        .bind(owner)
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        sessions(EvidenceRequest::default())
            .await
            .err()
            .unwrap()
            .status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}
