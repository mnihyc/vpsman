use super::*;
use crate::model::JobHistoryView;
use crate::repository_job_search::{
    JobSearch, JobSearchRequest, JobSearchSort, JobSearchValuesQuery,
};

async fn search(db: &PgReliabilityTestDb, q: &str) -> Vec<JobHistoryView> {
    db.repo
        .search_jobs(
            &JobSearch::parse(&JobSearchRequest {
                q: q.into(),
                limit: Some(100),
                ..Default::default()
            })
            .unwrap(),
        )
        .await
        .unwrap()
        .rows
}

async fn history_fixture(db: &PgReliabilityTestDb) -> Vec<Uuid> {
    sqlx::query(
        "INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint,created_at,completed_at)
         SELECT md5('history-automation-' || n)::uuid,'network_routing_status','completed',0,'fixture','fixture',now()-n*interval '1 second',now()
         FROM generate_series(1,1205) n"
    ).execute(&db.pool).await.unwrap();
    let mut ids = Vec::new();
    for (index, status) in [
        "failed",
        "completed",
        "completed",
        "queued",
        "running",
        "completed",
        "completed",
    ]
    .into_iter()
    .enumerate()
    {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint,created_at,completed_at,alert_terminal_at)
             VALUES ($1,'shell_argv',$2,2,encode(sha256('history-special'),'hex'),'fixture',
               '2026-01-02T00:00:00Z'::timestamptz + $3*interval '1 microsecond',
               CASE WHEN $2 IN ('queued','running') THEN NULL ELSE '2026-01-02T00:01:00Z'::timestamptz + $3*interval '2 microseconds' END,
               CASE WHEN $2='failed' THEN '2026-01-02T00:01:00Z'::timestamptz ELSE NULL END)"
        ).bind(id).bind(status).bind(index as i32).execute(&db.pool).await.unwrap();
        // Deliberately no clients row for gone-vps: historical identity survives.
        for (client, status, exit) in [("gone-vps", "completed", 0), ("another-vps", "failed", 2)] {
            sqlx::query("INSERT INTO job_targets(job_id,client_id,status,exit_code,message,started_at,completed_at) VALUES($1,$2,$3,$4,'fixture timeout','2026-01-02T00:00:20Z','2026-01-02T00:01:00Z')")
                .bind(id).bind(client).bind(status).bind(exit).execute(&db.pool).await.unwrap();
        }
        ids.push(id);
    }
    ids
}

#[tokio::test]
async fn postgres_job_search_names_small_jobs_and_bounds_large_previews() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let jobs = history_fixture(&db).await;
    let single = jobs[0];
    let many = jobs[1];
    sqlx::query("DELETE FROM job_targets WHERE job_id = $1 AND client_id = 'another-vps'")
        .bind(single)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO job_targets(job_id,client_id,status) SELECT $1,'extra-' || n,'completed' FROM generate_series(1,1000) n")
        .bind(many)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE jobs SET target_count = (SELECT count(*) FROM job_targets t WHERE t.job_id = jobs.id) WHERE id IN ($1, $2)")
        .bind(single)
        .bind(many)
        .execute(&db.pool)
        .await
        .unwrap();

    // Filtering still examines every target, including a deleted server
    // beyond the preview. The presentation must preserve the real total.
    let matches = search(&db, "target = gone-vps").await;
    assert_eq!(matches.len(), jobs.len());
    let row = |id| matches.iter().find(|job| job.id == id).unwrap();
    assert_eq!(row(single).preview_target_client_ids, ["gone-vps"]);
    assert_eq!(
        row(jobs[2]).preview_target_client_ids,
        ["another-vps", "gone-vps"]
    );
    assert_eq!(row(many).target_count, 1002);
    assert_eq!(
        row(many).preview_target_client_ids,
        ["another-vps", "extra-1"]
    );
    assert_eq!(db.repo.list_job_targets(many).await.unwrap().len(), 1002);

    // The hints name each of these servers once, whether it still exists or
    // not, and find it by its name as well.
    sqlx::query("INSERT INTO clients(id,display_name,public_key,status) VALUES('extra-7','Tokyo 7','\\x07','online'),('unused','Tokyo 8','\\x08','online')")
        .execute(&db.pool)
        .await
        .unwrap();
    let hints = |prefix: &str| {
        let query = JobSearchValuesQuery {
            field: "target".into(),
            prefix: prefix.into(),
        };
        let repo = &db.repo;
        async move {
            let hints = repo.job_search_values(&query).await.unwrap();
            hints
                .into_iter()
                .map(|hint| (hint.value, hint.label))
                .collect::<Vec<_>>()
        }
    };
    let pair = |value: &str, label: &str| (value.to_owned(), label.to_owned());
    assert_eq!(hints("tokyo").await, [pair("extra-7", "Tokyo 7")]);
    assert_eq!(
        hints("vps").await,
        [
            pair("another-vps", "another-vps"),
            pair("gone-vps", "gone-vps")
        ]
    );
    let first: Vec<String> = sqlx::query_scalar(
        "SELECT 'extra-' || n AS value FROM generate_series(1,1000) n ORDER BY value LIMIT 20",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    let values: Vec<String> = hints("extra")
        .await
        .into_iter()
        .map(|hint| hint.0)
        .collect();
    assert_eq!(values, first);
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_job_search_exact_selection_is_case_sensitive_and_part_of_pagination() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let jobs = history_fixture(&db).await;
    let query = |selected: &[&str]| JobSearchRequest {
        q: "status in [queued, running]".into(),
        limit: Some(1),
        target_client_ids: Some(selected.iter().map(|id| id.to_string()).collect()),
        ..Default::default()
    };
    for selected in [&[][..], &["Gone-VPS"][..], &["gone"][..]] {
        let page = db
            .repo
            .search_jobs(&JobSearch::parse(&query(selected)).unwrap())
            .await
            .unwrap();
        assert_eq!(page.total, 0);
    }
    let bounded = JobSearchRequest {
        q: r#"created_at >= "2026-01-02T00:00:00.000001Z" && created_at <= "2026-01-02T00:00:00.000002Z""#.to_string(),
        limit: Some(50),
        ..query(&["gone-vps"])
    };
    let results = db
        .repo
        .search_jobs(&JobSearch::parse(&bounded).unwrap())
        .await
        .unwrap();
    assert_eq!(
        results
            .rows
            .into_iter()
            .map(|job| job.id)
            .collect::<Vec<_>>(),
        [jobs[2], jobs[1]]
    );
    let mut request = query(&["gone-vps", "another-vps"]);
    let page = db
        .repo
        .search_jobs(&JobSearch::parse(&request).unwrap())
        .await
        .unwrap();
    assert_eq!(page.total, 2);
    assert_eq!(page.rows[0].id, jobs[4]);
    request.cursor = Some(page.next_cursor.unwrap());
    request.target_client_ids = Some(vec!["another-vps".to_string(), "gone-vps".to_string()]);
    let next = db
        .repo
        .search_jobs(&JobSearch::parse(&request).unwrap())
        .await
        .unwrap();
    assert_eq!(next.rows[0].id, jobs[3]);
    request.target_client_ids = Some(vec!["another-vps".to_string()]);
    assert!(JobSearch::parse(&request).is_err());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_job_search_finds_older_records_and_correlates_target_evidence() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let ids = history_fixture(&db).await;
    let recent = db
        .repo
        .query_jobs(
            &ListQuery {
                limit: Some(1000),
                ..Default::default()
            },
            true,
        )
        .await
        .unwrap();
    assert_eq!(recent.len(), 1000);
    assert!(!recent.iter().any(|row| ids.contains(&row.id)));
    let rows = search(&db, r#"type = shell_argv && status = failed && target = gone-vps && created_at >= "2026-01-01T08:00:00+08:00" && created_at < 2026-02-01 && duration >= 1m && timeout = 30s && target_count = 2 && privileged = false && source = automation"#).await;
    assert_eq!(rows.iter().map(|r| r.id).collect::<Vec<_>>(), vec![ids[0]]);
    assert!(
        search(&db, r#"target_result = "id = gone-vps && status = failed""#)
            .await
            .is_empty()
    );
    assert_eq!(search(&db,r#"target_result = "id = another-vps && status = failed && exit_code != 0 && duration = 40s""#).await.len(),7);
    assert_eq!(
        search(
            &db,
            r#"type = shell_argv && target_result != "id = gone-vps && status = failed""#
        )
        .await
        .len(),
        7
    );
    assert!(search(&db, "type = shell_argv && target != gone-vps")
        .await
        .is_empty());
    assert_eq!(
        search(&db, "type = shell_argv && target not in [nobody, missing]")
            .await
            .len(),
        7
    );
    assert_eq!(
        search(&db, "type = shell_argv && duration = null")
            .await
            .len(),
        2
    );
    assert_eq!(
        search(&db, "type = shell_argv && !(duration >= 30s)")
            .await
            .len(),
        0,
        "unknown duration must not turn into a known comparison"
    );
    assert_eq!(
        search(&db, "type = shell_argv && completed_at != null")
            .await
            .len(),
        5
    );
    assert_eq!(
        search(
            &db,
            "(status = failed || status = queued) && type in [shell_argv]"
        )
        .await
        .len(),
        2
    );
    // sha256 of 'history-special', like every stored hash of a request.
    assert_eq!(
        search(
            &db,
            "type in [/^shell_argv$/] && payload_hash = ad0dc2eb9a4928f6cf9e3d4c3ab1e1c555f0c16e6e63e76f0d247ff7f2a06566"
        )
        .await
        .len(),
        7
    );
    assert_eq!(search(&db, "AD0DC2EB9A49 && gone-vps").await.len(), 7);
    assert!(
        search(&db, "type = shellXargv").await.is_empty(),
        "underscore is literal, not a LIKE wildcard"
    );
    assert!(search(&db, r#"type = "' OR true --""#).await.is_empty());
    let hints = db
        .repo
        .job_search_values(&JobSearchValuesQuery {
            field: "target".into(),
            prefix: "gone".into(),
        })
        .await
        .unwrap();
    assert_eq!(hints.len(), 1);
    assert_eq!(hints[0].value, "gone-vps");
    assert_eq!(
        search(&db, "age > 1d && created_at < now-1d").await.len(),
        7
    );
    // Compile and execute every advertised scalar against the actual schema,
    // including less common dispatch/resource fields and nullable evidence.
    for field in crate::repository_job_search::search_fields() {
        if matches!(field.kind, "target" | "expression" | "lineage") {
            continue;
        }
        let clause = format!("{} = null", field.name);
        let query = if field.scope == "target" {
            format!(
                "target_result = {}",
                serde_json::to_string(&clause).unwrap()
            )
        } else {
            clause
        };
        search(&db, &query).await;
    }
    let lineage = Uuid::new_v4();
    sqlx::query("UPDATE jobs SET schedule_lineage=ARRAY[$1]::uuid[] WHERE id=$2")
        .bind(lineage)
        .bind(ids[0])
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        search(&db, &format!("schedule_lineage = {lineage}"))
            .await
            .len(),
        1
    );
    assert_eq!(
        search(
            &db,
            &format!("type = shell_argv && schedule_lineage != {lineage}")
        )
        .await
        .len(),
        6
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_job_search_pages_every_sort_without_duplicates_or_offset_horizon() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let ids = history_fixture(&db).await;
    for field in [
        "operation",
        "targets",
        "result",
        "duration",
        "startedBy",
        "age",
        "completed_at",
    ] {
        for desc in [true, false] {
            let mut request = JobSearchRequest {
                q: "type = shell_argv".into(),
                limit: Some(2),
                sort: vec![JobSearchSort {
                    id: field.into(),
                    desc,
                }],
                ..Default::default()
            };
            let expected = db
                .repo
                .search_jobs(
                    &JobSearch::parse(&JobSearchRequest {
                        limit: Some(100),
                        ..request.clone()
                    })
                    .unwrap(),
                )
                .await
                .unwrap()
                .rows;
            let mut actual = Vec::new();
            let mut as_of = None;
            loop {
                let page = db
                    .repo
                    .search_jobs(&JobSearch::parse(&request).unwrap())
                    .await
                    .unwrap();
                if let Some(now) = &as_of {
                    assert_eq!(&page.as_of, now);
                } else {
                    as_of = Some(page.as_of.clone());
                }
                actual.extend(page.rows.iter().map(|r| r.id));
                assert!(
                    actual.len() <= ids.len(),
                    "cursor failed to advance for {field}/{desc}"
                );
                request.cursor = page.next_cursor;
                if request.cursor.is_none() {
                    break;
                }
            }
            assert_eq!(
                actual,
                expected.iter().map(|r| r.id).collect::<Vec<_>>(),
                "{field}/{desc}"
            );
        }
    }
    let mut request = JobSearchRequest {
        q: "type = shell_argv".into(),
        limit: Some(2),
        sort: vec![
            JobSearchSort {
                id: "result".into(),
                desc: false,
            },
            JobSearchSort {
                id: "age".into(),
                desc: true,
            },
        ],
        ..Default::default()
    };
    let first = db
        .repo
        .search_jobs(&JobSearch::parse(&request).unwrap())
        .await
        .unwrap();
    request.cursor = first.next_cursor;
    assert!(JobSearch::parse(&JobSearchRequest {
        q: "status = failed".into(),
        ..request.clone()
    })
    .is_err());
    assert!(JobSearch::parse(&JobSearchRequest {
        limit: Some(50),
        ..request.clone()
    })
    .is_err());
    let newcomer = Uuid::new_v4();
    sqlx::query("INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint) VALUES($1,'shell_argv','queued',0,'new','new')")
        .bind(newcomer).execute(&db.pool).await.unwrap();
    let mut seen = first.rows.iter().map(|r| r.id).collect::<Vec<_>>();
    while request.cursor.is_some() {
        let page = db
            .repo
            .search_jobs(&JobSearch::parse(&request).unwrap())
            .await
            .unwrap();
        seen.extend(page.rows.iter().map(|r| r.id));
        request.cursor = page.next_cursor;
    }
    assert_eq!(seen.len(), ids.len());
    assert!(!seen.contains(&newcomer));
    let mut unique = seen.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), seen.len());
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_job_search_routes_validate_expressions_and_preserve_access_boundaries() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (viewer, headers) = postgres_operator_session(&db.repo, "history-search-admin").await;
    let router = crate::routes::build_router(postgres_app_state(&db));
    for q in [
        "type =",
        "nonsense = value",
        "status = faield",
        "rollout = pause",
        "duration > banana",
        "created_at > tomorrow",
        "target_count > 1.5",
        "privileged = perhaps",
        r#"target_result = "not_a_field = value""#,
        r"type in [/\p{Greek}/]",
    ] {
        let mut request = Request::builder().method("POST").uri("/api/v1/jobs/search");
        *request.headers_mut().unwrap() = headers.clone();
        let response = router
            .clone()
            .oneshot(
                request
                    .header(CONTENT_TYPE, "application/json")
                    .body(Body::from(json!({"q":q}).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{q}");
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        assert_eq!(body["error"], "invalid_job_search", "{body}");
    }
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/jobs/search")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    // The existing operator and schedule list permissions also govern optional
    // name searches/hints; fleet history access alone must not reveal them.
    let viewer_headers = headers;
    sqlx::query("UPDATE operators SET role='viewer',scopes='[\"fleet:read\"]'::jsonb WHERE id=$1")
        .bind(viewer.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    for q in [
        "actor = admin",
        "schedule = secret",
        "rollout = paused",
        "stages != none",
    ] {
        let error = crate::routes_job_search::search_jobs(
            State(postgres_app_state(&db)),
            viewer_headers.clone(),
            Json(JobSearchRequest {
                q: q.into(),
                ..Default::default()
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(error.status, StatusCode::FORBIDDEN);
    }
    let Json(fields) = crate::routes_job_search::job_search_fields(
        State(postgres_app_state(&db)),
        viewer_headers.clone(),
    )
    .await
    .unwrap();
    assert!(!fields
        .iter()
        .any(|f| matches!(f.name, "actor" | "schedule" | "rollout")));
    let type_hints = &fields
        .iter()
        .find(|field| field.name == "type")
        .unwrap()
        .values;
    assert!(type_hints.iter().any(|value| value == "shell_argv"));
    assert!(
        !type_hints.iter().any(|value| value == "shell"),
        "hints must use stored job types, not operation names"
    );
    let Json(page) = crate::routes_job_search::search_jobs(
        State(postgres_app_state(&db)),
        viewer_headers,
        Json(JobSearchRequest::default()),
    )
    .await
    .unwrap();
    assert!(page.rows.is_empty());
    db.cleanup().await;
}

#[tokio::test]
#[ignore = "interactive browser fixture; requires VPSMAN_JOB_SEARCH_BROWSER_DIR inside the workspace"]
async fn postgres_job_search_browser_fixture() {
    use std::os::unix::fs::OpenOptionsExt;
    let directory =
        std::path::PathBuf::from(std::env::var("VPSMAN_JOB_SEARCH_BROWSER_DIR").unwrap());
    let workspace = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    assert!(directory.is_absolute() && directory.starts_with(workspace));
    std::fs::create_dir_all(&directory).unwrap();
    assert!(!directory.join("stop").exists());
    let db = PgReliabilityTestDb::maybe_new()
        .await
        .expect("real test PostgreSQL required");
    let ids = history_fixture(&db).await;
    let (_, headers) = postgres_operator_session(&db.repo, "history-browser").await;
    if std::env::var("VPSMAN_JOB_SEARCH_SCALE").as_deref() == Ok("1") {
        sqlx::query("INSERT INTO jobs(id,command_type,status,target_count,payload_hash,request_fingerprint,created_at,completed_at)
            SELECT md5('history-scale-' || n)::uuid,'network_routing_status','completed',1,'scale','scale',now()-n*interval '1 second',now()
            FROM generate_series(1,100000) n").execute(&db.pool).await.unwrap();
        sqlx::query("INSERT INTO job_targets(job_id,client_id,status,started_at,completed_at)
            SELECT md5('history-scale-' || n)::uuid,'bench-vps-' || (n%100),'completed',now()-interval '1 second',now()
            FROM generate_series(1,100000) n").execute(&db.pool).await.unwrap();
        insert_client(&db.pool, "bench-vps-7", None).await;
        sqlx::query("UPDATE clients SET display_name='Benchmark target' WHERE id='bench-vps-7'")
            .execute(&db.pool)
            .await
            .unwrap();
        sqlx::query("ANALYZE jobs").execute(&db.pool).await.unwrap();
        sqlx::query("ANALYZE job_targets")
            .execute(&db.pool)
            .await
            .unwrap();
        let mut plans = Vec::new();
        for q in [
            "",
            "type = shell_argv",
            "status = failed",
            "target = gone-vps",
            "target = bench-vps-7",
            "target = \"Benchmark target\"",
            "created_at >= now-1h && type = network_routing_status",
        ] {
            let query = JobSearch::parse(&JobSearchRequest {
                q: q.into(),
                ..Default::default()
            })
            .unwrap();
            plans.push(json!({"q":q,"plans":query.explain(&db.pool).await.unwrap()}));
        }
        std::fs::write(
            directory.join("plans.json"),
            serde_json::to_vec_pretty(&plans).unwrap(),
        )
        .unwrap();
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:41018")
        .await
        .unwrap();
    let app = crate::routes::build_router(postgres_app_state(&db));
    let task = tokio::spawn(async move {
        // The sign-in flow needs the peer address, just as on the API server.
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .unwrap();
    });
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(directory.join("browser.json"))
        .unwrap();
    serde_json::to_writer(
        file,
        &json!({
            "authorization":headers.get(AUTHORIZATION).unwrap().to_str().unwrap(),
            "job_id":ids[0],
            "db_name":db.db_name,
        }),
    )
    .unwrap();
    eprintln!("Job history browser fixture ready on 127.0.0.1:41018");
    while !directory.join("stop").exists() {
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    task.abort();
    let _ = task.await;
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_job_search_rollouts_include_older_pauses_and_only_return_allowed_page_summaries()
{
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let jobs = history_fixture(&db).await;
    let paused = jobs[4];
    sqlx::query("INSERT INTO job_rollouts(job_id,status,canary_client_ids,batch_size,max_failures,total_batches,current_batch,updated_at)
        VALUES($1,'paused',ARRAY['gone-vps'],1,0,2,0,now()-interval '1 month')")
        .bind(paused).execute(&db.pool).await.unwrap();
    sqlx::query("INSERT INTO job_rollouts(job_id,status,canary_client_ids,batch_size,max_failures,total_batches,completed_at)
        SELECT id,'completed',ARRAY['gone-vps'],1,0,2,now() FROM jobs WHERE payload_hash='fixture' LIMIT 201")
        .execute(&db.pool).await.unwrap();
    let (viewer, headers) = postgres_operator_session(&db.repo, "stage-history-admin").await;
    let query = |q: &str| {
        crate::routes_job_search::search_jobs(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(JobSearchRequest {
                q: q.to_owned(),
                limit: Some(1),
                ..Default::default()
            }),
        )
    };
    let Json(all) = query("rollout != none").await.unwrap();
    assert_eq!(all.total, 202);
    assert_eq!(all.rollouts.len(), 1);
    assert_eq!(all.rollouts[0].job_id, all.rows[0].id);
    assert!(all.next_cursor.is_some());
    let Json(found) = query("rollout = paused && target = gone-vps")
        .await
        .unwrap();
    assert_eq!(found.rows[0].id, paused);
    assert_eq!(found.rollouts[0].status, "paused");
    assert_eq!(found.rollouts[0].canary_count, 1);
    assert_eq!(found.rows[0].has_rollout, Some(true));
    let detail = |id| {
        crate::routes_job_history::get_job(
            State(postgres_app_state(&db)),
            headers.clone(),
            axum::extract::Path(id),
        )
    };
    let batch = || {
        crate::routes_job_history::list_jobs(
            State(postgres_app_state(&db)),
            headers.clone(),
            Query(ListQuery {
                q: Some(paused.to_string()),
                ..Default::default()
            }),
        )
    };
    assert_eq!(detail(paused).await.unwrap().0.has_rollout, Some(true));
    assert_eq!(batch().await.unwrap().0[0].has_rollout, Some(true));
    assert_eq!(detail(jobs[0]).await.unwrap().0.has_rollout, Some(false));
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read"]'::jsonb WHERE id=$1"#)
        .bind(viewer.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    let Json(reader) = query(&format!("id = {paused}")).await.unwrap();
    assert_eq!(reader.rows.len(), 1);
    assert!(reader.rollouts.is_empty());
    assert!(reader.rows[0].has_rollout.is_none());
    assert!(detail(paused).await.unwrap().0.has_rollout.is_none());
    assert!(batch().await.unwrap().0[0].has_rollout.is_none());
    assert_eq!(
        query("stages = paused").await.unwrap_err().status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}
