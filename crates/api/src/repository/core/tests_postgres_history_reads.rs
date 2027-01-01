//! What is typed into a history search is compared with the joined text of a
//! record. The query reads only the parts that can hold a word. These tests
//! compare its answers with the plain comparison of the whole text.
use super::*;

async fn ask(db: &PgReliabilityTestDb, headers: &HeaderMap, endpoint: &str, body: Value) -> Value {
    let method = if body.is_null() { "GET" } else { "POST" };
    let mut call = Request::builder().method(method).uri(endpoint);
    *call.headers_mut().unwrap() = headers.clone();
    let content = if body.is_null() {
        String::new()
    } else {
        body.to_string()
    };
    let response = crate::routes::build_router(postgres_app_state(db))
        .oneshot(
            call.header(CONTENT_TYPE, "application/json")
                .body(Body::from(content))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let answer: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    assert_eq!(status, StatusCode::OK, "{endpoint} {body}: {answer}");
    answer
}

fn row_id(row: &Value) -> String {
    [
        "/session/session_id",
        "/session_id",
        "/id",
        "/backup/id",
        "/artifact/id",
    ]
    .iter()
    .find_map(|path| row.pointer(path).and_then(Value::as_str))
    .unwrap_or_else(|| panic!("{row}"))
    .to_owned()
}

/// Reads a search to its end. Every page has the same total.
async fn found(
    db: &PgReliabilityTestDb,
    headers: &HeaderMap,
    endpoint: &str,
    q: &str,
) -> Vec<String> {
    let mut ids = Vec::new();
    let mut cursor = Value::Null;
    loop {
        let page = if endpoint.ends_with("/jobs/search") {
            json!({"q":q,"limit":25,"cursor":cursor})
        } else {
            json!({"q":q,"limit":25,"offset":ids.len()})
        };
        let answer = ask(db, headers, endpoint, page).await;
        let rows = answer["rows"].as_array().unwrap();
        ids.extend(rows.iter().map(row_id));
        cursor = answer["next_cursor"].clone();
        let total = answer["total"].as_u64().unwrap() as usize;
        if ids.len() >= total {
            assert_eq!(ids.len(), total, "{endpoint} {q}");
            return ids;
        }
        assert!(!rows.is_empty(), "{endpoint} {q}: {} of {total}", ids.len());
    }
}

/// Forty records of every kind. Names, paths and notes have letters outside
/// ASCII and the characters that mean something to LIKE.
const RECORDS: &str = r#"
CREATE TABLE sample AS SELECT n, md5('sample-'||n)::uuid AS id,
    (ARRAY['edge-1','edge-2','quiet-3','hidden-4'])[1+n%4] AS client_id,
    date_trunc('minute',now())-(n/2)*interval '7 minutes' AS at,
    (ARRAY['/srv/Ärger/Log_%.txt','/etc/nginx/sites.conf','/var/lib/app ñ/data','C:\dir\file'])[1+n/4%4] AS path
FROM generate_series(1,40) n;
INSERT INTO jobs(id,actor_id,command_type,privileged,status,target_count,payload_hash,operation,request_fingerprint,causation_id,created_at,completed_at)
SELECT id,CASE WHEN n%5>0 THEN '{actor}'::uuid END,
    (ARRAY['terminal_open','network_speed_test','shell_argv'])[1+n%3],n%2=0,
    CASE WHEN n%7=0 THEN 'failed' ELSE 'completed' END,2,encode(sha256(n::text::bytea),'hex'),'{"type":"shell"}',
    'sample-'||n,CASE WHEN n%6=0 THEN md5('cause-'||n)::uuid END,at,at+interval '1 minute' FROM sample;
INSERT INTO job_targets(job_id,client_id,status,completed_at)
SELECT id,client_id,'completed',at FROM sample UNION ALL SELECT id,'removed-'||n%3,'completed',at FROM sample;
INSERT INTO terminal_sessions(client_id,session_id,job_id,state,last_status,last_event,argv,cwd,close_reason,observed_at,opened_at)
SELECT client_id,md5('terminal-'||n)::uuid,id,CASE WHEN n%3=0 THEN 'open' ELSE 'closed' END,CASE WHEN n%3=0 THEN 'attached' ELSE 'closed' END,
    'terminal_open',jsonb_build_array('/bin/sh','-c','cd '||path),CASE WHEN n%4>0 THEN path END,CASE WHEN n%3>0 THEN 'client_closed' END,at,at FROM sample;
INSERT INTO file_transfer_sessions(session_id,client_id,direction,status,path,size_bytes,sha256_hex,last_event,last_job_id,last_command_type,last_seq,observed_at)
SELECT md5('transfer-'||n)::uuid,client_id,CASE WHEN n%2=0 THEN 'upload' ELSE 'download' END,CASE WHEN n%7=0 THEN 'aborted' ELSE 'completed' END,
    path,n,CASE WHEN n%3>0 THEN encode(sha256(n::text::bytea),'hex') END,'file_transfer_commit',id,'file_transfer_commit',1,at FROM sample;
INSERT INTO gateway_sessions(id,gateway_id,client_id,remote_ip,status,started_at,last_seen_at,ended_at,end_reason,agent_version,internal_build_number)
SELECT md5('connection-'||n)::uuid,'main gateway',client_id,('203.0.113.'||n)::inet,CASE WHEN n%3=0 THEN 'active' ELSE 'ended' END,at,at,
    CASE WHEN n%3>0 THEN at END,CASE WHEN n%3>0 THEN 'agent_disconnected' END,CASE WHEN n%4>0 THEN '0.6.'||n END,CASE WHEN n%5>0 THEN 1700+n END FROM sample;
INSERT INTO operator_sessions(id,operator_id,access_token_hash,refresh_token_hash,expires_at,refresh_expires_at,revoked_at,created_at)
SELECT md5('login-'||n)::uuid,'{actor}'::uuid,'a'||n,'r'||n,at,at+interval '30 days',CASE WHEN n%4=0 THEN at END,at FROM sample;
INSERT INTO audit_logs(id,actor_id,action,target,command_hash,metadata,created_at)
SELECT md5('signed-in-'||n||'-'||turn)::uuid,'{actor}'::uuid,'operator_auth.login_success','operator',NULL,
    jsonb_build_object('result','success','origin_kind','operator_request','component','auth','operator_session_id',md5('login-'||n)::uuid,
        'remote_ip','198.51.100.'||n+100*turn,'user_agent',CASE WHEN n%2=0 THEN 'Müller Browser' ELSE 'curl/8' END),at-turn*interval '1 second'
FROM sample, generate_series(0,1) turn WHERE n%3>0;
INSERT INTO audit_logs(id,actor_id,action,target,command_hash,metadata,created_at)
SELECT md5('event-'||n)::uuid,CASE WHEN n%5>0 THEN '{actor}'::uuid END,'job.dispatch_requested',CASE WHEN n%2=0 THEN 'client:'||client_id ELSE path END,
    CASE WHEN n%3=0 THEN encode(sha256(n::text::bytea),'hex') END,
    jsonb_build_object('result','success','origin_kind','operator_request','component','jobs','job_id',id,'operator_username','Frühere '||n%3,
        'operator_session_id',md5('login-'||n)::uuid),at FROM sample;
INSERT INTO job_approvals(id,status,job_id,command_type,selector_expression,target_client_ids,payload_hash,request_fingerprint,requester_username,requester_role,request_reason,job_request,decision_reason,requested_at,decided_at)
SELECT md5('approval-'||n)::uuid,(ARRAY['pending','approved','rejected'])[1+n%3],CASE WHEN n%2=0 THEN id ELSE md5('later-'||n)::uuid END,'network_speed_test',
    'name:"Köln*"',ARRAY[client_id,'edge-1'],encode(sha256(n::text::bytea),'hex'),'request-'||n,'Zoë','operator',CASE WHEN n%2=0 THEN path END,'{}',
    CASE WHEN n%3>0 THEN 'nächste Woche' END,at,CASE WHEN n%3>0 THEN at END FROM sample;
INSERT INTO backup_artifacts(id,client_id,object_key,sha256_hex,size_bytes,created_at)
SELECT md5('file-'||n)::uuid,client_id,'backups/'||client_id||'/'||n||'.tar',encode(sha256(n::text::bytea),'hex'),n,at FROM sample WHERE n%3>0;
INSERT INTO server_artifacts(id,domain,object_key,sha256_hex,size_bytes,status,client_id,created_at)
SELECT md5('stored-'||n)::uuid,'backup_artifact','backups/'||client_id||'/'||n||'.tar',encode(sha256(n::text::bytea),'hex'),n,'active',client_id,at FROM sample WHERE n%3>0 AND n%5>0;
INSERT INTO backup_requests(id,actor_id,client_id,paths,include_config,status,payload_hash,command_scope,artifact_id,source_job_id,note,created_at,terminal_at,artifact_output_job_id,artifact_output_at)
SELECT md5('order-'||n)::uuid,'{actor}'::uuid,client_id,ARRAY[path,'/root'],n%2=0,
    CASE WHEN n%3>0 THEN 'artifact_metadata_recorded' WHEN n%2=0 THEN 'execution_failed' ELSE 'requested_metadata_only' END,'hash','backup',
    CASE WHEN n%3>0 THEN md5('file-'||n)::uuid END,id,CASE WHEN n%4=0 THEN 'vor dem Umzug ü' END,at,CASE WHEN n%6=0 THEN at END,
    CASE WHEN n%3>0 THEN id END,CASE WHEN n%3>0 THEN at END FROM sample WHERE n%10>0;
DROP TABLE sample;
"#;

/// The joined text of every list, as it was always compared.
const TEXTS: &[(&str, &str)] = &[
    (
        "/api/v1/jobs/search",
        r#"
        SELECT j.id::text FROM jobs j WHERE concat_ws(' ',j.id,j.command_type,replace(j.command_type,'_',' '),j.status,j.actor_id,
            CASE WHEN j.actor_id IS NULL THEN 'worker automation' ELSE 'operator' END,CASE WHEN j.privileged THEN 'privileged' ELSE 'unprivileged' END,
            j.source_schedule_id,j.causation_id,j.payload_hash) ILIKE $1 ESCAPE '\'
          OR EXISTS (SELECT 1 FROM job_targets t LEFT JOIN clients c ON c.id=t.client_id WHERE t.job_id=j.id
            AND concat_ws(' ',t.client_id,c.display_name) ILIKE $1 ESCAPE '\')
        ORDER BY j.created_at DESC,j.id DESC"#,
    ),
    (
        "/api/v1/file-transfers/search",
        r#"
        SELECT f.session_id::text FROM file_transfer_sessions f LEFT JOIN visible_clients c ON c.id=f.client_id
        WHERE concat_ws(' ',f.client_id,c.display_name,f.session_id,f.last_job_id,f.direction,f.status,f.path,f.sha256_hex) ILIKE $1 ESCAPE '\'
        ORDER BY f.observed_at DESC,f.client_id,f.session_id"#,
    ),
    (
        "/api/v1/terminal-sessions/history",
        r#"
        SELECT t.session_id::text FROM terminal_sessions t JOIN visible_clients c ON c.id=t.client_id
        WHERE concat_ws(' ',t.client_id,c.display_name,t.session_id,t.job_id,t.state,
            (SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)),t.cwd,t.close_reason,t.last_status) ILIKE $1 ESCAPE '\'
        ORDER BY t.observed_at DESC,t.client_id,t.session_id"#,
    ),
    (
        "/api/v1/terminal-sessions/search",
        r#"
        SELECT t.session_id::text FROM terminal_sessions t JOIN clients c ON c.id=t.client_id JOIN jobs j ON j.id=t.job_id
        LEFT JOIN LATERAL (SELECT * FROM audit_logs WHERE action='job.dispatch_requested' AND metadata->>'job_id'=t.job_id::text
            AND actor_id IS NOT DISTINCT FROM j.actor_id ORDER BY created_at,id LIMIT 1) d ON TRUE
        LEFT JOIN LATERAL (SELECT * FROM audit_logs WHERE action='operator_auth.login_success' AND actor_id=d.actor_id AND metadata->>'result'='success'
            AND metadata->>'operator_session_id'=d.metadata->>'operator_session_id' AND created_at<=d.created_at ORDER BY created_at DESC,id DESC LIMIT 1) s ON TRUE
        WHERE concat_ws(' ',t.client_id,c.display_name,t.session_id,t.job_id,d.metadata->>'operator_username',j.actor_id,d.metadata->>'operator_session_id',
            s.metadata->>'remote_ip',t.state,(SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)),t.close_reason) ILIKE $1 ESCAPE '\'
          OR EXISTS (SELECT 1 FROM audit_logs e WHERE e.metadata->>'job_id'=t.job_id::text AND concat_ws(' ',e.id,e.action) ILIKE $1 ESCAPE '\')
        ORDER BY t.observed_at DESC,t.client_id,t.session_id"#,
    ),
    (
        "/api/v1/gateway-sessions/search",
        r#"
        SELECT s.id::text FROM gateway_sessions s JOIN visible_clients c ON c.id=s.client_id
        WHERE concat_ws(' ',s.id,s.client_id,c.display_name,s.gateway_id,s.status,CASE WHEN s.status='active' THEN 'connected' END,
            host(s.remote_ip),s.agent_version,s.internal_build_number,s.end_reason,replace(s.end_reason,'_',' ')) ILIKE $1 ESCAPE '\'
        ORDER BY s.last_seen_at DESC,s.id DESC"#,
    ),
    (
        "/api/v1/operator-sessions/search",
        r#"
        SELECT s.id::text FROM operator_sessions s JOIN operators o ON o.id=s.operator_id
        LEFT JOIN LATERAL (SELECT metadata FROM audit_logs WHERE action='operator_auth.login_success' AND metadata->>'operator_session_id'=s.id::text
            AND actor_id=s.operator_id ORDER BY created_at DESC,id DESC LIMIT 1) l ON TRUE
        WHERE concat_ws(' ',s.id,s.operator_id,o.username,o.role,CASE WHEN s.revoked_at IS NOT NULL THEN 'ended' WHEN s.refresh_expires_at<=now() THEN 'expired'
            WHEN s.id=$2 THEN 'this browser' WHEN s.expires_at<=now() THEN 'idle' ELSE 'active' END,l.metadata->>'remote_ip',l.metadata->>'user_agent') ILIKE $1 ESCAPE '\'
        ORDER BY s.created_at DESC,s.id DESC"#,
    ),
    (
        "/api/v1/job-approvals/search",
        r#"
        SELECT id::text FROM (SELECT a.*,CASE WHEN a.status='approved' AND j.id IS NULL THEN 'awaiting_dispatch' ELSE a.status END AS state
            FROM job_approvals a LEFT JOIN jobs j ON j.id=a.job_id AND j.approval_id=a.id) a
        WHERE concat_ws(' ',id,job_id,command_type,replace(command_type,'_',' '),status,state,replace(state,'_',' '),selector_expression,
            array_to_string(target_client_ids,' '),requester_username,requester_role,request_reason,risk,decision_username,decision_reason,payload_hash,request_fingerprint) ILIKE $1 ESCAPE '\'
        ORDER BY state NOT IN ('pending','awaiting_dispatch'),requested_at DESC,id DESC"#,
    ),
    (
        "/api/v1/backups/search",
        r#"
        SELECT r.id::text FROM (SELECT COALESCE(b.id,a.id) AS id,a.id AS file,COALESCE(b.client_id,a.client_id) AS client,b.source_job_id AS job,
            b.artifact_output_job_id AS output,b.note,a.sha256_hex,a.object_key,CASE WHEN b.id IS NOT NULL THEN 'By hand' END AS origin,
            COALESCE(b.artifact_output_at,b.created_at,a.created_at) AS made,
            concat_ws(' ',array_to_string(b.paths,' '),CASE WHEN b.include_config THEN 'Agent settings' END) AS contents,
            CASE WHEN b.id IS NULL THEN 'file_only' WHEN b.status='artifact_metadata_recorded' THEN CASE WHEN f.status='active' THEN 'ready' ELSE 'file_missing' END
                WHEN b.status='execution_failed' THEN 'failed' ELSE 'no_file' END AS state
            FROM backup_requests b FULL JOIN backup_artifacts a ON a.id=b.artifact_id AND a.client_id=b.client_id LEFT JOIN server_artifacts f ON f.object_key=a.object_key) r
        LEFT JOIN clients c ON c.id=r.client
        WHERE concat_ws(' ',r.id,file,c.display_name,client,origin,contents,note,state,replace(state,'_',' '),job,output,sha256_hex,object_key) ILIKE $1 ESCAPE '\'
        ORDER BY made DESC,r.id DESC"#,
    ),
];

#[tokio::test]
async fn postgres_history_search_finds_what_the_whole_text_contains() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "Müller-admin").await;
    for (id, name) in [
        ("edge-1", "Köln Nord"),
        ("edge-2", "İzmir_gateway 100%"),
        ("quiet-3", "KÖLN süd"),
        ("hidden-4", "Paris"),
    ] {
        insert_client(&db.pool, id, None).await;
        sqlx::query("UPDATE clients SET display_name=$2,status=CASE WHEN id='hidden-4' THEN 'deleted' ELSE status END,
            hidden_at=CASE WHEN id='hidden-4' THEN now() END WHERE id=$1")
            .bind(id)
            .bind(name)
            .execute(&db.pool)
            .await
            .unwrap();
    }
    sqlx::raw_sql(&RECORDS.replace("{actor}", &operator.operator.id.to_string()))
        .execute(&db.pool)
        .await
        .unwrap();
    let md5 = |text: String| async {
        sqlx::query_scalar::<_, String>("SELECT md5($1)::uuid::text")
            .bind(text)
            .fetch_one(&db.pool)
            .await
            .unwrap()
    };
    let mut texts: Vec<String> = [
        // Words of one part: names, states, paths, versions, addresses.
        "köln",
        "KÖLN",
        "izmir",
        "İzmir",
        "paris",
        "gateway",
        "edge",
        "Edge-2",
        "hidden",
        "removed-1",
        "removed",
        "müller",
        "Frühere",
        "zoë",
        "completed",
        "operator",
        "automation",
        "privileged",
        "connected",
        "open",
        "idle",
        "nginx",
        "NGINX",
        "ärger",
        "ñ",
        "umzug",
        "nächste",
        "curl",
        "198.51.100.2",
        "203.0.113.7",
        "0.6.1",
        "17",
        "shell_argv",
        "file_missing",
        "network_speed",
        "job.dispatch",
        "job.dİspatch",
        "automatİon",
        "worKer",
        // Characters that LIKE and the word splitter treat specially.
        "%",
        "_",
        "100%",
        "Log_%",
        "\\dir\\",
        "-",
        "zzz-nothing",
        // Digits and letters of an ID or digest.
        "a",
        "3f",
        "b1",
        "ab-",
        "E",
        // Phrases and patterns that reach across the parts.
        "speed test",
        "awaiting dispatch",
        "file missing",
        "By hand",
        "Köln Nord",
        "köln  nord",
        "upload completed",
        "failed 4",
        "completed /srv",
        "closed /bin/sh -c",
        "Agent settings",
        " nord",
        "nord ",
        "no file",
        "*nginx*",
        "*köln*upload*",
        "*up?oad*",
        "upload*",
        "?",
        "*",
        "*.conf",
        "edge-? *",
    ]
    .map(String::from)
    .to_vec();
    for name in [
        "sample-9",
        "terminal-9",
        "transfer-9",
        "connection-9",
        "login-9",
        "approval-9",
        "file-10",
        "order-9",
        "event-9",
        "cause-6",
    ] {
        let id = md5(name.into()).await;
        texts.extend([id.to_uppercase(), id[..11].to_owned(), format!("{id} "), id]);
    }
    texts.push(operator.operator.id.to_string());
    texts.push(vpsman_common::payload_hash(b"9"));
    for (endpoint, reference) in TEXTS {
        let all = found(&db, &headers, endpoint, "").await;
        for (index, text) in texts.iter().enumerate() {
            let anywhere = !text.contains(['*', '?']);
            let mut pattern = crate::util::escape_like_pattern(text)
                .replace('*', "%")
                .replace('?', "_");
            if anywhere {
                pattern = format!("%{pattern}%");
            }
            let mut query = sqlx::query_scalar::<_, String>(reference).bind(&pattern);
            if reference.contains("$2") {
                query = query.bind(operator.audit_session_id());
            }
            let expected = query.fetch_all(&db.pool).await.unwrap();
            let q = serde_json::to_string(text).unwrap();
            assert_eq!(
                found(&db, &headers, endpoint, &q).await,
                expected,
                "{endpoint} {q}"
            );
            // The opposite question has every other record, also those with
            // empty parts.
            if index % 4 == 0 {
                let others = found(&db, &headers, endpoint, &format!("NOT {q}")).await;
                let expected = all.iter().filter(|id| !expected.contains(id));
                assert_eq!(
                    others,
                    expected.cloned().collect::<Vec<_>>(),
                    "{endpoint} NOT {q}"
                );
            }
        }
    }
    // The activity log compares each column on its own, and takes the text
    // as it stands.
    for text in &texts {
        let text = text.trim();
        let expected: Vec<String> = sqlx::query_scalar(
            r#"SELECT id::text FROM audit_logs WHERE id::text ILIKE $1 ESCAPE '\' OR actor_id::text ILIKE $1 ESCAPE '\' OR action ILIKE $1 ESCAPE '\'
                OR target ILIKE $1 ESCAPE '\' OR command_hash ILIKE $1 ESCAPE '\' OR metadata->>'job_id' ILIKE $1 ESCAPE '\'
                OR metadata->>'operator_session_id' ILIKE $1 ESCAPE '\' ORDER BY audit_logs.created_at DESC,id DESC"#,
        )
        .bind(format!("%{}%", crate::util::escape_like_pattern(text)))
        .fetch_all(&db.pool)
        .await
        .unwrap();
        let encoded: String = text.bytes().map(|byte| format!("%{byte:02X}")).collect();
        let endpoint = format!("/api/v1/audit?limit=1000&q={encoded}");
        let answer = ask(&db, &headers, &endpoint, Value::Null).await;
        let listed: Vec<String> = answer.as_array().unwrap().iter().map(row_id).collect();
        assert_eq!(listed, expected, "activity {text}");
    }
    db.cleanup().await;
}

/// The joined text of a terminal for an operator who may see who signed in
/// where ($2), and the names of the fleet ($3).
const TERMINAL_TEXT: &str = r#"
    SELECT t.session_id::text FROM terminal_sessions t JOIN clients c ON c.id=t.client_id JOIN jobs j ON j.id=t.job_id
    LEFT JOIN operators o ON o.id=j.actor_id
    LEFT JOIN LATERAL (SELECT * FROM audit_logs WHERE action='job.dispatch_requested' AND metadata->>'job_id'=t.job_id::text
        AND actor_id IS NOT DISTINCT FROM j.actor_id ORDER BY created_at,id LIMIT 1) d ON TRUE
    LEFT JOIN LATERAL (SELECT * FROM audit_logs WHERE $2 AND action='operator_auth.login_success' AND actor_id=d.actor_id AND metadata->>'result'='success'
        AND metadata->>'operator_session_id'=d.metadata->>'operator_session_id' AND created_at<=d.created_at ORDER BY created_at DESC,id DESC LIMIT 1) s ON TRUE
    WHERE concat_ws(' ',t.client_id,CASE WHEN $3 THEN c.display_name END,t.session_id,t.job_id,
        COALESCE(d.metadata->>'operator_username',CASE WHEN $2 THEN o.username END,CASE WHEN $3 THEN j.actor_id::text ELSE d.actor_id::text END),
        CASE WHEN $3 THEN j.actor_id ELSE d.actor_id END,CASE WHEN $2 THEN d.metadata->>'operator_session_id' END,s.metadata->>'remote_ip',t.state,
        (SELECT string_agg(arg,' ' ORDER BY n) FROM jsonb_array_elements_text(t.argv) WITH ORDINALITY p(arg,n)),t.close_reason) ILIKE $1 ESCAPE '\'
      OR EXISTS (SELECT 1 FROM audit_logs e WHERE e.metadata->>'job_id'=t.job_id::text AND concat_ws(' ',e.id,e.action) ILIKE $1 ESCAPE '\')
    ORDER BY t.observed_at DESC,t.client_id,t.session_id"#;

/// Who opened a terminal, and from where, is found in the events of its job:
/// the first opening request of the same operator, and the last sign-in of
/// that session before it. Nothing else of these events may answer.
#[tokio::test]
async fn postgres_terminal_search_finds_the_opening_an_operator_may_see() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, _) = postgres_operator_session(&db.repo, "opener").await;
    for id in ["edge-1", "edge-2", "quiet-3", "hidden-4"] {
        insert_client(&db.pool, id, None).await;
    }
    sqlx::query("UPDATE clients SET display_name='Shown '||id")
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::raw_sql(&RECORDS.replace("{actor}", &operator.operator.id.to_string()))
        .execute(&db.pool)
        .await
        .unwrap();
    // More events than one: requests before and after the opening, one of
    // another operator, one without a name or session, sign-ins at the same
    // moment, later, rejected and of somebody else.
    sqlx::query(
        r#"
        WITH opening AS (
            SELECT row_number() OVER (ORDER BY id) AS n, * FROM audit_logs WHERE action='job.dispatch_requested'
        ), other AS (
            INSERT INTO operators(id, username, password_hash, role)
            VALUES (md5('other')::uuid, 'somebody', 'x', 'operator') RETURNING id
        )
        INSERT INTO audit_logs(id, actor_id, action, target, metadata, created_at)
        SELECT md5(kind || n)::uuid, CASE WHEN kind IN ('foreign', 'stranger') THEN (SELECT id FROM other) ELSE actor_id END,
            action_of, target,
            CASE WHEN kind = 'nameless' THEN metadata - 'operator_username' - 'operator_session_id' ELSE metadata END || detail::jsonb,
            created_at + delay::interval
        FROM opening JOIN (VALUES
            (0, 'earlier', 'job.dispatch_requested', '{"operator_username":"earlier-name"}', '-1 second'),
            (1, 'repeated', 'job.dispatch_requested', '{"operator_username":"repeated-name"}', '1 second'),
            (2, 'foreign', 'job.dispatch_requested', '{"operator_username":"foreign-name"}', '-2 seconds'),
            (3, 'nameless', 'job.dispatch_requested', '{}', '-3 seconds'),
            (4, 'closed', 'terminal.close_requested', '{"reason":"unseen-word"}', '5 seconds'),
            (0, 'same', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.1"}', '-1 second'),
            (0, 'moment', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.2"}', '-1 second'),
            (1, 'late', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.3"}', '1 second'),
            (2, 'refused', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.4","result":"rejected"}', '0 seconds'),
            (3, 'stranger', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.5"}', '0 seconds'),
            (4, 'exact', 'operator_auth.login_success', '{"job_id":null,"remote_ip":"192.0.2.6"}', '0 seconds')
        ) AS added(turn, kind, action_of, detail, delay) ON n % 5 = turn
        "#,
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let mut words: Vec<String> = [
        "",
        "Frühere",
        "opener",
        "somebody",
        "earlier-name",
        "repeated",
        "foreign",
        "shown",
        "edge",
        "open",
        "192.0.2.",
        "192.0.2.1",
        "192.0.2.2",
        "192.0.2.3",
        "192.0.2.4",
        "192.0.2.5",
        "192.0.2.6",
        "198.51.100",
        "dispatch",
        "job.dispatch_requested",
        "terminal.close",
        "unseen-word",
        "login_success",
        "job",
        "3f",
        "b1",
        "a",
        "-4",
        "* terminal.*",
        "*a job.dis*",
        "job dispatch",
        "e terminal",
        "? job*",
        "zzz-nothing",
    ]
    .map(String::from)
    .to_vec();
    words.push(operator.operator.id.to_string());
    for name in [
        "other",
        "login-4",
        "login-7",
        "earlier5",
        "foreign2",
        "foreign7",
        "closed4",
        "nameless3",
        "exact4",
        "event-9",
        "sample-9",
        "terminal-8",
    ] {
        let id: String = sqlx::query_scalar("SELECT md5($1)::uuid::text")
            .bind(name)
            .fetch_one(&db.pool)
            .await
            .unwrap();
        words.extend([id[..7].to_owned(), id[14..23].to_uppercase(), id]);
    }
    let mut answers = 0;
    for (identify, names) in [(true, true), (true, false), (false, true), (false, false)] {
        let list = |body: Value| {
            let request = serde_json::from_value(body).unwrap();
            let repo = &db.repo;
            async move {
                let page = repo.terminal_evidence(request, identify, names).await;
                serde_json::to_value(page.unwrap_or_else(|_| panic!("no answer"))).unwrap()["rows"]
                    .as_array()
                    .unwrap()
                    .clone()
            }
        };
        for word in &words {
            let mut pattern = crate::util::escape_like_pattern(word)
                .replace('*', "%")
                .replace('?', "_");
            if !word.contains(['*', '?']) {
                pattern = format!("%{pattern}%");
            }
            let expected: Vec<String> = sqlx::query_scalar(TERMINAL_TEXT)
                .bind(&pattern)
                .bind(identify)
                .bind(names)
                .fetch_all(&db.pool)
                .await
                .unwrap();
            let q = if word.is_empty() {
                String::new()
            } else {
                serde_json::to_string(word).unwrap()
            };
            let rows = list(json!({"q":q,"limit":1000})).await;
            assert_eq!(
                rows.iter().map(row_id).collect::<Vec<_>>(),
                expected,
                "{q} for {identify} {names}"
            );
            answers += usize::from((1..40).contains(&rows.len()));
            // The same among the terminals of two servers.
            let some = list(json!({"q":q,"limit":1000,"client_ids":["edge-1","quiet-3"]})).await;
            let expected = rows.iter().filter(|row| {
                ["edge-1", "quiet-3"].contains(&row["session"]["client_id"].as_str().unwrap())
            });
            assert!(some.iter().eq(expected), "{q} on two servers");
        }
        // What a question or the order reads is what the rows show.
        let all = list(json!({"q":"","limit":1000})).await;
        let text = |row: &Value, field: &str| row[field].as_str().map(str::to_lowercase);
        for actor in ["Frühere 1", "earlier-name", "opener", "nobody"] {
            let rows = list(json!({"q":format!("actor = {actor:?}"),"limit":1000})).await;
            let expected = all
                .iter()
                .filter(|row| text(row, "actor") == Some(actor.to_lowercase()));
            assert!(rows.iter().eq(expected), "{actor} for {identify} {names}");
        }
        for events in 0..4 {
            let rows = list(json!({"q":format!("events = {events}"),"limit":1000})).await;
            let expected = all.iter().filter(|row| row["events"] == events);
            assert!(rows.iter().eq(expected), "{events} events");
        }
        let sorted = list(json!({"q":"","limit":1000,"sort":[{"id":"events","desc":true}]})).await;
        let counts = |rows: &[Value]| -> Vec<i64> {
            rows.iter()
                .map(|row| row["events"].as_i64().unwrap())
                .collect()
        };
        let mut expected = counts(&all);
        expected.sort_by_key(|count| std::cmp::Reverse(*count));
        assert_eq!(counts(&sorted), expected);
        for desc in [true, false] {
            let sorted =
                list(json!({"q":"","limit":1000,"sort":[{"id":"actor","desc":desc}]})).await;
            let shown: Vec<_> = sorted.iter().filter_map(|row| text(row, "actor")).collect();
            let mut expected: Vec<String> = sqlx::query_scalar(&format!(
                "SELECT value FROM unnest($1::text[]) value ORDER BY value {}",
                if desc { "DESC" } else { "ASC" }
            ))
            .bind(
                all.iter()
                    .filter_map(|row| row["actor"].as_str())
                    .collect::<Vec<_>>(),
            )
            .fetch_all(&db.pool)
            .await
            .unwrap();
            expected
                .iter_mut()
                .for_each(|actor| *actor = actor.to_lowercase());
            assert_eq!(shown, expected, "actors {desc}");
        }
    }
    assert!(answers > 60, "only {answers} words tell terminals apart");
    db.cleanup().await;
}

/// A list of values is one lookup. It finds what the single comparisons find.
#[tokio::test]
async fn postgres_history_lists_of_values_equal_single_comparisons() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "list-reader").await;
    for id in ["edge-1", "edge-2", "quiet-3", "hidden-4"] {
        insert_client(&db.pool, id, None).await;
    }
    sqlx::raw_sql(&RECORDS.replace("{actor}", &operator.operator.id.to_string()))
        .execute(&db.pool)
        .await
        .unwrap();
    for (endpoint, field, values) in [
        (
            "/api/v1/jobs/search",
            "type",
            &["Shell_ARGV", "network_speed_test", "nothing"][..],
        ),
        ("/api/v1/jobs/search", "status", &["failed", "COMPLETED"]),
        ("/api/v1/jobs/search", "status", &["failed", "running"]),
        ("/api/v1/jobs/search", "actor", &["list-reader", "nobody"]),
        ("/api/v1/jobs/search", "source", &["schedule", "operator"]),
        ("/api/v1/jobs/search", "type", &["shell*", "terminal_open"]),
        ("/api/v1/jobs/search", "target", &["edge-1", "removed-2"]),
        (
            "/api/v1/terminal-sessions/search",
            "state",
            &["open", "closed"],
        ),
        (
            "/api/v1/terminal-sessions/search",
            "server",
            &["edge-1", "QUIET-3"],
        ),
        (
            "/api/v1/file-transfers/search",
            "status",
            &["aborted", "completed"],
        ),
        (
            "/api/v1/gateway-sessions/search",
            "version",
            &["0.6.1", "0.6.2", "0.6.3"],
        ),
        (
            "/api/v1/backups/search",
            "state",
            &["ready", "failed", "no_file"],
        ),
    ] {
        let quoted = values.iter().map(|value| format!("\"{value}\""));
        let list = quoted.clone().collect::<Vec<_>>().join(", ");
        let single = quoted
            .map(|value| format!("{field} = {value}"))
            .collect::<Vec<_>>()
            .join(" || ");
        for (one, other) in [
            (format!("{field} in [{list}]"), single.clone()),
            (format!("{field} not in [{list}]"), format!("!({single})")),
        ] {
            assert_eq!(
                found(&db, &headers, endpoint, &one).await,
                found(&db, &headers, endpoint, &other).await,
                "{endpoint} {one}"
            );
        }
    }
    db.cleanup().await;
}

/// A sorted list ends with the records that lack the value, in both directions.
#[tokio::test]
async fn postgres_sorted_lists_end_with_records_that_lack_the_value() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "sort-reader").await;
    for id in ["edge-1", "edge-2", "quiet-3", "hidden-4"] {
        insert_client(&db.pool, id, None).await;
    }
    sqlx::raw_sql(&RECORDS.replace("{actor}", &operator.operator.id.to_string()))
        .execute(&db.pool)
        .await
        .unwrap();
    // Saved files belong to no server.
    sqlx::query(
        "INSERT INTO file_transfer_source_artifacts(id,name,object_key,sha256_hex,size_bytes)
        SELECT md5('saved-'||n)::uuid,'saved '||n,'saved/'||n,repeat('f',64),n FROM generate_series(1,5) n",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let lists = TEXTS
        .iter()
        .map(|(endpoint, _)| *endpoint)
        .filter(|endpoint| !endpoint.ends_with("/jobs/search"))
        .chain(["/api/v1/job-artifacts/search"]);
    for endpoint in lists {
        let list = |q: String, sort: Value| {
            let (db, headers) = (&db, &headers);
            async move {
                let question = json!({"q":q,"limit":1000,"sort":sort});
                ask(db, headers, endpoint, question).await
            }
        };
        let ids = |answer: &Value| -> Vec<String> {
            let rows = answer["rows"].as_array().unwrap();
            rows.iter().map(row_id).collect()
        };
        let all = list(String::new(), json!([])).await;
        let mut lacking = 0;
        for field in all["fields"].as_array().unwrap() {
            // Approvals are sorted by the number of their servers.
            if field["kind"] == "approval_server" {
                continue;
            }
            let name = field["name"].as_str().unwrap();
            let without = ids(&list(format!("{name} = null"), json!([])).await);
            let without: BTreeSet<_> = without.iter().collect();
            lacking += without.len();
            for desc in [true, false] {
                let sorted = ids(&list(String::new(), json!([{"id":name,"desc":desc}])).await);
                assert_eq!(sorted.len(), ids(&all).len());
                let end: BTreeSet<_> = sorted[sorted.len() - without.len()..].iter().collect();
                assert_eq!(end, without, "{endpoint} by {name}, descending: {desc}");
            }
        }
        assert!(lacking > 0, "{endpoint} has all values");
    }
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_activity_by_kind_person_and_target_is_that_part_of_the_log() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "activity-reader").await;
    let person = operator.operator.id.to_string();
    // Several events share a moment, and one kind or server is the beginning
    // of another.
    sqlx::query(
        r#"
        INSERT INTO audit_logs(id, actor_id, action, target, metadata, created_at)
        SELECT md5('activity-' || n)::uuid, CASE WHEN n % 3 = 0 THEN $1::uuid END,
            (ARRAY['job.cancel', 'job.cancel_requested', 'job.approval', 'jobs', 'schedule.due_materialized',
                'schedule.event', 'Job.cancel', 'zz.last'])[1 + n % 8],
            (ARRAY['client:edge-1', 'client:edge-10', 'client:Edge-1', 'terminal:edge-1:' || n, 'terminal:edge-1:',
                'terminal:edge-10:' || n, 'terminal:edge-1', 'terminal:edge-1;', 'my terminal:edge-1:' || n, 'zürich:' || n])[1 + n % 10],
            '{"result":"success","origin_kind":"worker","component":"test"}',
            date_trunc('second', now()) - (n / 5) * interval '1 minute'
        FROM generate_series(1, 240) n
        "#,
    )
    .bind(operator.operator.id)
    .execute(&db.pool)
    .await
    .unwrap();
    // Earlier versions recorded a failed sign-in with whatever was typed as
    // the name, also what no entry of an index can hold.
    sqlx::query(
        r#"
        INSERT INTO audit_logs(id, action, target, metadata)
        SELECT gen_random_uuid(), 'operator_auth.login_failure', 'operator-login:' || string_agg(md5(n::text), ''),
            '{"result":"failure","origin_kind":"authentication","component":"operator-auth"}'
        FROM generate_series(1, 400) n
        "#,
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let begins = |event: &Value, kinds: &str| {
        let action = event["action"].as_str().unwrap();
        kinds.split(',').any(|kind| action.starts_with(kind))
    };
    for order in [
        "",
        "&sort=action&dir=asc",
        "&sort=created_at&dir=asc",
        "&sort=target",
    ] {
        for text in ["", "&q=edge-1", "&q=cancel", "&q=nothing"] {
            let list = |more: String| {
                let endpoint = format!("/api/v1/audit?{more}{text}{order}");
                let (db, headers) = (&db, &headers);
                async move {
                    let answer = ask(db, headers, &endpoint, Value::Null).await;
                    answer.as_array().unwrap().clone()
                }
            };
            let all = list("limit=1000".into()).await;
            for (kinds, actor, target) in [
                (Some("job."), false, None),
                (Some("job.cancel"), false, None),
                (Some("job.cancel_requested,schedule."), false, None),
                (Some("schedule.due,job.approval,zz"), false, None),
                (Some("nothing."), false, None),
                (Some("j,job.,job.cancel"), false, None),
                (None, true, None),
                (Some("job."), true, None),
                (None, false, Some("client:edge-1")),
                (None, false, Some("terminal:edge-1:")),
                (None, false, Some("terminal:edge-1")),
                (None, false, Some("z\u{fc}rich:")),
                (None, false, Some("nobody:")),
                (Some("job.,schedule."), true, Some("terminal:edge-1:")),
            ] {
                let expected: Vec<Value> = all
                    .iter()
                    .filter(|event| {
                        let about = event["target"].as_str().unwrap();
                        kinds.is_none_or(|kinds| begins(event, kinds))
                            && (!actor || event["actor_id"] == *person)
                            && target.is_none_or(|target| {
                                about == target
                                    || target.ends_with(':') && about.starts_with(target)
                            })
                    })
                    .cloned()
                    .collect();
                let mut question = String::new();
                if let Some(kinds) = kinds {
                    question += &format!("&action={kinds}");
                }
                if actor {
                    question += &format!("&actor={person}");
                }
                if let Some(target) = target {
                    let encoded: String =
                        target.bytes().map(|byte| format!("%{byte:02X}")).collect();
                    question += &format!("&target={encoded}");
                }
                assert_eq!(
                    list(format!("limit=1000{question}")).await,
                    expected,
                    "{question}"
                );
                let mut paged = Vec::new();
                loop {
                    let page = list(format!("limit=20&offset={}{question}", paged.len())).await;
                    paged.extend(page.iter().cloned());
                    if page.len() < 20 {
                        break;
                    }
                }
                assert_eq!(paged, expected, "pages of {question}");
            }
        }
    }
    let long = format!("target={}", "n".repeat(1025));
    for wrong in [
        "action=",
        "action=job.,",
        "action=job.%25",
        "action=job%20dispatch",
        "actor=somebody",
        "target=",
        "target=client%00",
        &long,
    ] {
        let uri = format!("/api/v1/audit?{wrong}");
        let mut call = Request::builder().uri(&uri);
        *call.headers_mut().unwrap() = headers.clone();
        let response = crate::routes::build_router(postgres_app_state(&db))
            .oneshot(call.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{uri}");
    }
    db.cleanup().await;
}

/// In a log with few actions PostgreSQL takes each of them for frequent. One
/// that is rare is found all the same, without a walk through the whole log.
#[tokio::test]
async fn postgres_rare_activity_is_found_without_reading_the_log() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "rare-reader").await;
    sqlx::query(
        r#"
        INSERT INTO audit_logs(id, action, target, metadata, created_at)
        SELECT gen_random_uuid(),
            CASE n WHEN 3001 THEN 'agent.rare' WHEN 3002 THEN 'operator_auth.login_failure'
                ELSE (ARRAY['job.completed', 'job.dispatched', 'schedule.event', 'terminal.input'])[1 + n % 4] END,
            'client:edge-1',
            jsonb_build_object('result', 'failure', 'origin_kind', 'authentication', 'component', 'operator-auth',
                'attempted_username', 'nobody', 'note', repeat('x', 300)),
            now() - n * interval '1 minute'
        FROM generate_series(1, 3002) n
        "#,
    )
    .execute(&db.pool)
    .await
    .unwrap();
    for prepared in [
        "ALTER TABLE audit_logs ALTER COLUMN action SET (n_distinct = 5)",
        "ANALYZE audit_logs",
    ] {
        sqlx::query(prepared).execute(&db.pool).await.unwrap();
    }
    let db = db.on_one_connection().await;
    for endpoint in [
        "/api/v1/audit?action=agent.&limit=50",
        "/api/v1/audit?action=agent.&limit=50&sort=created_at&dir=asc",
        "/api/v1/audit?action=agent.&limit=50&q=edge",
        "/api/v1/operator-auth-events?limit=50",
    ] {
        let before = db.rows_read("audit_logs").await;
        let found = ask(&db, &headers, endpoint, Value::Null).await;
        let read = db.rows_read("audit_logs").await - before;
        assert_eq!(found.as_array().unwrap().len(), 1, "{endpoint}");
        assert!(
            (1..100).contains(&read),
            "{endpoint} has read {read} entries"
        );
    }
    db.cleanup().await;
}

/// The numbers over the list of backups count what the filters below find, and
/// belong to the servers in question, not to what was searched for.
#[tokio::test]
async fn postgres_backup_totals_equal_what_each_state_finds() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "backup-reader").await;
    for id in ["edge-1", "edge-2", "quiet-3", "hidden-4"] {
        insert_client(&db.pool, id, None).await;
    }
    sqlx::raw_sql(&RECORDS.replace("{actor}", &operator.operator.id.to_string()))
        .execute(&db.pool)
        .await
        .unwrap();
    // Every state is there: one was stopped, one was cleaned up, one is still
    // on its way, one ended without a result, and one file has no order.
    for (order, change) in [
        (6, "status='execution_canceled'"),
        (9, "artifact_pruned_at=now()"),
        (15, "source_job_id=source_job_id"),
        (21, "source_job_id=source_job_id"),
        (1, "artifact_id=NULL,status='requested_metadata_only',artifact_output_job_id=NULL,artifact_output_at=NULL"),
    ] {
        sqlx::query(&format!("UPDATE backup_requests SET {change} WHERE id=md5('order-{order}')::uuid"))
            .execute(&db.pool)
            .await
            .unwrap();
    }
    for (order, status) in [(15, "running"), (21, "agent_timeout"), (1, "canceled")] {
        sqlx::query("UPDATE job_targets SET status=$2 WHERE (job_id,client_id)=(SELECT source_job_id,client_id FROM backup_requests WHERE id=md5($1)::uuid)")
            .bind(format!("order-{order}"))
            .bind(status)
            .execute(&db.pool)
            .await
            .unwrap();
    }
    let endpoint = "/api/v1/backups/search";
    for client_ids in [Value::Null, json!(["edge-2", "quiet-3"])] {
        let search = |q: &'static str| {
            let body = json!({"q":q,"limit":1,"client_ids":client_ids.clone()});
            let (db, headers) = (&db, &headers);
            async move { ask(db, headers, endpoint, body).await }
        };
        let everything = search("").await;
        let summary = &everything["summary"];
        assert_eq!(summary["total"], everything["total"]);
        for (number, q) in [
            ("ready", "state = ready"),
            ("failed", "state = failed"),
            ("stopped", "state = stopped"),
            ("missing", "state in [no_file, file_missing]"),
        ] {
            let found = search(q).await;
            assert!(
                found["total"].as_u64().unwrap() > 0,
                "{number} {client_ids}"
            );
            assert_eq!(summary[number], found["total"], "{number} {client_ids}");
            assert_eq!(&found["summary"], summary, "{number} {client_ids}");
        }
    }
    for state in ["cleaned_up", "running", "file_only"] {
        let q = format!("state = {state}");
        assert!(
            !found(&db, &headers, endpoint, &q).await.is_empty(),
            "{state}"
        );
    }
    db.cleanup().await;
}

/// Leaving a source out changes nothing about the others.
#[tokio::test]
async fn postgres_fleet_snapshot_without_a_source_keeps_the_others() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (_, headers) = postgres_operator_session(&db.repo, "snapshot-reader").await;
    insert_client(&db.pool, "edge-1", None).await;
    let snapshot = |omit: &'static str| {
        let endpoint = format!("/api/v1/fleet/snapshot?mode=full{omit}");
        let (db, headers) = (&db, &headers);
        async move {
            let answer = ask(db, headers, &endpoint, Value::Null).await;
            let mut answer = answer.as_object().unwrap().clone();
            answer.remove("generated_at");
            // Without a report, the time of the answer stands here.
            for server in answer["traffic_accounting"]["data"].as_array_mut().unwrap() {
                server["updated_at"] = Value::Null;
            }
            answer
        }
    };
    let everything = snapshot("").await;
    for (omit, absent) in [
        (
            "&omit=policy_alerts,current_policy_alerts",
            &[
                "policy_alerts",
                "policy_alerts_truncated",
                "current_policy_alerts",
                "current_policy_alerts_truncated",
            ][..],
        ),
        (
            "&omit=telemetry_uptimes,vps_rule_values,webhook_rules",
            &["telemetry_uptimes", "vps_rule_values", "webhook_rules"],
        ),
        (
            "&omit=fleet_alerts,webhook_rule_deliveries",
            &[
                "fleet_alerts",
                "fleet_alerts_truncated",
                "webhook_rule_deliveries",
                "webhook_rule_deliveries_truncated",
            ],
        ),
    ] {
        let mut expected = everything.clone();
        for name in absent {
            assert!(expected.remove(*name).is_some(), "{name}");
        }
        assert_eq!(snapshot(omit).await, expected, "{omit}");
    }
    db.cleanup().await;
}
