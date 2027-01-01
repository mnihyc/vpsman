use super::*;
use sqlx::{postgres::PgPoolOptions, PgConnection, PgPool};
use std::{path::Path, str::FromStr};

const END: i64 = 2_000_000_000;

async fn database() -> Option<(PgPool, PgPool, String)> {
    let url = std::env::var("VPSMAN_TEST_POSTGRES_URL").ok()?;
    if url.trim().is_empty() {
        return None;
    }
    let options = sqlx::postgres::PgConnectOptions::from_str(&url).unwrap();
    let admin = PgPoolOptions::new()
        .max_connections(1)
        .connect_with(options.clone().database("postgres"))
        .await
        .unwrap();
    let name = format!("vpsman_exact_read_{}", Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE DATABASE {name}"))
        .execute(&admin)
        .await
        .unwrap();
    let options = options.database(&name);
    crate::repository::migrate_postgres_database(
        &options,
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../migrations"),
    )
    .await
    .unwrap();
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect_with(options.options([("search_path", "public"), ("jit", "off")]))
        .await
        .unwrap();
    Some((admin, pool, name))
}

async fn cleanup(admin: PgPool, pool: PgPool, name: String) {
    pool.close().await;
    sqlx::query(&format!("DROP DATABASE {name}"))
        .execute(&admin)
        .await
        .unwrap();
    admin.close().await;
}

async fn seed(pool: &PgPool, samples: i32) {
    sqlx::raw_sql(
        r#"
        INSERT INTO clients(id,display_name,public_key,status,hidden_at,
            suspended_at,suspended_from_status)
        SELECT id,id,decode('', 'hex'),
               CASE id WHEN 'read-suspended' THEN 'suspended'
                       WHEN 'read-deleted' THEN 'deleted' ELSE 'online' END,
               CASE WHEN id = 'read-deleted' THEN now() END,
               CASE WHEN id = 'read-suspended' THEN now() END,
               CASE WHEN id = 'read-suspended' THEN 'offline' END
        FROM unnest(ARRAY['read-left','read-right','read-suspended','read-deleted']) id;
        INSERT INTO tunnel_plans(id,name,kind,left_client_id,right_client_id,input,plan,deleted_at)
        SELECT md5('read-plan-' || n)::uuid, 'read-plan-' || n, 'wireguard',
               CASE WHEN n = 3 THEN 'read-suspended' ELSE 'read-left' END,
               'read-right','{}','{}',CASE WHEN n = 4 THEN now() END
        FROM generate_series(1,4) n;
        INSERT INTO network_observation_series(plan_id,topology_identity_hash,plan_name,
            interface_name,client_id,peer_client_id,endpoint_side,address_family,target)
        SELECT md5('read-plan-' || n)::uuid, identity, 'renamed-series-' || n,
               'tun0', 'read-' || side,
               CASE side WHEN 'left' THEN 'read-right' ELSE 'read-left' END,
               side, family, CASE family WHEN 'ipv4' THEN '10.0.0.2' ELSE 'fd00::2' END
        FROM generate_series(1,2) n
        CROSS JOIN (VALUES ('identity'),('old-identity')) identities(identity)
        CROSS JOIN (VALUES ('left'),('right')) endpoints(side)
        CROSS JOIN (VALUES ('ipv4'),('ipv6')) families(family);
        "#,
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        r#"
        INSERT INTO telemetry_samples(id,client_id,observed_at,cpu_cores,
            cpu_load_1,cpu_load_5,cpu_load_15,memory_total_bytes,memory_available_bytes,
            disk_total_bytes,disk_available_bytes,tcp_sockets,udp_sockets,payload,
            accepted_seq,accepted_at,source_gateway_id,source_gateway_session_id,
            source_process_incarnation_id,source_telemetry_seq,reported_observed_unix)
        SELECT md5(client.id || ':sample:' || n)::uuid,client.id,
            to_timestamp(2000000000-$1+n),2,0,0,0,1024,512,4096,2048,0,0,
            jsonb_build_object('tunnel_reachability', (
                SELECT jsonb_agg(jsonb_build_object(
                    'id',md5(series.id || ':observation:' || n)::uuid,
                    'stale_after_secs',180,'healthy',n%3<>0,
                    'transmitted',3,'received',CASE WHEN n%3=0 THEN 0 ELSE 3 END,
                    'latency_min_ms',4.0,'latency_avg_ms',5.0+n%10,'latency_max_ms',15.0,
                    'latency_mdev_ms',1.0,'packet_loss_ratio',CASE WHEN n%3=0 THEN 1.0 ELSE 0.0 END,
                    'reason',CASE WHEN n%3=0 THEN 'fixture loss' END
                ) ORDER BY series.id)
                FROM network_observation_series series WHERE series.client_id=client.id
            ), 'other_telemetry', repeat('host-interface-evidence ',100)),
            n,now(),'read-test',md5(client.id || ':gateway')::uuid,
            md5(client.id || ':process')::uuid,n,2000000000-$1+n
        FROM clients client CROSS JOIN generate_series(1,$1::integer) n
        WHERE client.id IN ('read-left','read-right')
        "#,
    )
    .bind(samples)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        r#"
        INSERT INTO network_observations(id,plan_name,source,automatic_series_id,
            automatic_sample_id,automatic_payload_ordinal,observed_at,received_at)
        SELECT md5(series.id || ':observation:' || n)::uuid,'historical-raw-label',
            'automatic',series.id,md5(series.client_id || ':sample:' || n)::uuid,
            series.ordinal::smallint,to_timestamp(2000000000-$1+n),
            to_timestamp(2000000000-$1+n)
        FROM (
            SELECT id,client_id,row_number() OVER (PARTITION BY client_id ORDER BY id) ordinal
            FROM network_observation_series
        ) series CROSS JOIN generate_series(1,$1::integer) n
        "#,
    )
    .bind(samples)
    .execute(pool)
    .await
    .unwrap();
}

fn filter() -> NetworkObservationFilter {
    NetworkObservationFilter {
        start_unix: END - 86_400,
        end_unix: END,
        plan_ids: Vec::new(),
        client_id: None,
        source: None,
        kind: None,
        health: None,
        search: None,
        limit: 2,
        visible_only: true,
    }
}

// Deliberately unbounded reference: rank the canonical exact view, as the
// previous readers did. Do not use the production candidate builder here.
fn oracle(graph: bool) -> String {
    let partition = if graph {
        ""
    } else {
        "observation.topology_identity_hash,"
    };
    let order = if graph { "" } else { "evidence_rank," };
    let visibility = if graph {
        r#"NOT EXISTS (
            SELECT 1 FROM visible_clients suspended_client
            WHERE suspended_client.status = 'suspended'
              AND (suspended_client.id = observation.client_id
                   OR suspended_client.id = observation.peer_client_id)
        ) AND NOT EXISTS (
            SELECT 1 FROM tunnel_plans plan
            JOIN visible_clients suspended_endpoint ON suspended_endpoint.status = 'suspended'
              AND suspended_endpoint.id IN (plan.left_client_id, plan.right_client_id)
            WHERE plan.id = observation.plan_id
        )"#
    } else {
        r#"EXISTS (SELECT 1 FROM visible_clients WHERE id = observation.client_id AND status <> 'suspended')
        AND (observation.peer_client_id IS NULL OR EXISTS (
            SELECT 1 FROM visible_clients WHERE id = observation.peer_client_id AND status <> 'suspended'
        )) AND EXISTS (
            SELECT 1 FROM tunnel_plans plan
            WHERE plan.id = observation.plan_id AND plan.deleted_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM visible_clients endpoint
                  WHERE endpoint.id = plan.left_client_id AND endpoint.status = 'suspended')
              AND NOT EXISTS (SELECT 1 FROM visible_clients endpoint
                  WHERE endpoint.id = plan.right_client_id AND endpoint.status = 'suspended')
        )"#
    };
    let kinds = if graph {
        "AND observation.kind IN ('tunnel_reachability','network_speed_test','network_status')"
    } else {
        ""
    };
    format!(
        r#"
        WITH ranked AS (
            SELECT observation.*, row_number() OVER (
                PARTITION BY observation.plan_id, {partition} observation.kind,
                    COALESCE(observation.endpoint_side, observation.client_id)
                ORDER BY observation.observed_at DESC, observation.id DESC
            ) evidence_rank
            FROM network_observation_exact_evidence observation
            WHERE observation.observed_at >= to_timestamp($1)
              AND observation.observed_at <= to_timestamp($2)
              AND (cardinality($3::uuid[]) = 0 OR observation.plan_id = ANY($3::uuid[]))
              AND ($4::text IS NULL OR observation.client_id = $4 OR observation.peer_client_id = $4)
              AND ($5::text IS NULL OR observation.source = $5)
              AND ($6::text IS NULL OR observation.kind = $6)
              {kinds}
              AND ($7::text IS NULL OR ($7 = 'healthy' AND observation.healthy IS TRUE)
                  OR ($7 = 'unhealthy' AND observation.healthy IS FALSE)
                  OR ($7 = 'unknown' AND observation.healthy IS NULL))
              AND ($8::text IS NULL OR concat_ws(' ',observation.client_id,observation.peer_client_id,
                  observation.plan_name,observation.interface_name,observation.target,
                  observation.reason,observation.kind,observation.source) ILIKE '%' || $8 || '%')
              AND (NOT $9 OR ({visibility}))
        )
        SELECT {OBSERVATION_COLUMNS} FROM ranked WHERE evidence_rank <= $10
        ORDER BY {order} observed_at DESC, id DESC LIMIT $11
        "#
    )
}

async fn query_rows(
    connection: &mut PgConnection,
    sql: &str,
    filter: &NetworkObservationFilter,
    cap: Option<i64>,
) -> serde_json::Value {
    let rows = sqlx::query(sql)
        .bind(filter.start_unix)
        .bind(filter.end_unix)
        .bind(&filter.plan_ids)
        .bind(filter.client_id.as_deref())
        .bind(filter.source.as_deref())
        .bind(filter.kind.as_deref())
        .bind(filter.health.as_deref())
        .bind(filter.search.as_deref())
        .bind(filter.visible_only)
        .bind(filter.limit)
        .bind(cap)
        .fetch_all(connection)
        .await
        .unwrap()
        .into_iter()
        .map(network_observation_from_row)
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    serde_json::to_value(rows).unwrap()
}

/// The newest check of each minute and health state, as the worker keeps it.
const CLOSE_MINUTES: &str = r#"
INSERT INTO network_observation_rollups(series_id,bucket_secs,bucket_start,health_state,sample_count,
    transmitted_total,transmitted_sample_count,received_total,received_sample_count,latency_sample_count,
    latency_min_ms,latency_max_ms,latency_mdev_sample_count,packet_loss_sample_count,packet_loss_min_ratio,
    packet_loss_max_ratio,latest_observation_id,latest_stale_after_secs,latest_healthy,latest_transmitted,
    latest_received,latest_latency_min_ms,latest_latency_avg_ms,latest_latency_max_ms,latest_latency_mdev_ms,
    latest_packet_loss_ratio,latest_reason,latest_observed_at,latest_received_at)
SELECT DISTINCT ON (checks.series_id,minute,state) series_id,60,minute,state,1,0,1,0,1,1,1,1,1,1,0,1,id,
    (seen->>'stale_after_secs')::bigint,healthy,(seen->>'transmitted')::integer,(seen->>'received')::integer,
    (seen->>'latency_min_ms')::double precision,(seen->>'latency_avg_ms')::double precision,
    (seen->>'latency_max_ms')::double precision,(seen->>'latency_mdev_ms')::double precision,
    (seen->>'packet_loss_ratio')::double precision,seen->>'reason',observed_at,received_at
FROM (
    SELECT locator.id,locator.automatic_series_id AS series_id,locator.observed_at,locator.received_at,
        date_bin(interval '1 minute',locator.observed_at,'1970-01-01 00:00:00+00') AS minute,seen,
        (seen->>'healthy')::boolean AS healthy,
        (seen->>'healthy')::boolean::int AS state
    FROM network_observations locator
    JOIN telemetry_samples sample ON sample.id=locator.automatic_sample_id
    CROSS JOIN LATERAL (
        SELECT sample.payload->'tunnel_reachability'->(locator.automatic_payload_ordinal::integer-1) AS seen
    ) checked
    WHERE locator.source='automatic' AND seen->>'id'=locator.id::text
      AND seen->>'healthy' IS NOT NULL
) checks
ORDER BY checks.series_id,minute,state,observed_at DESC,id DESC
ON CONFLICT DO NOTHING
"#;

#[tokio::test]
async fn postgres_bounded_exact_reads_preserve_view_filters_ranking_and_fallback() {
    let Some((admin, pool, name)) = database().await else {
        return;
    };
    seed(&pool, 6).await;
    sqlx::raw_sql(
        r#"
        INSERT INTO jobs(id,command_type,status,payload_hash,request_fingerprint)
        VALUES (md5('read-manual-job')::uuid,'network_speed_test','completed','fixture','fixture');
        INSERT INTO job_targets(job_id,client_id,status)
        VALUES (md5('read-manual-job')::uuid,'read-left','completed');
        -- Non-null source-specific fields distinguish hydration from a key-only
        -- match; the complete-row oracle below must preserve all of them.
        INSERT INTO network_observations(id,job_id,client_id,peer_client_id,kind,source,
            plan_id,topology_identity_hash,plan_name,interface_name,endpoint_side,
            seq,role,target,address_family,stale_after_secs,healthy,transmitted,received,
            latency_min_ms,latency_avg_ms,latency_max_ms,latency_mdev_ms,packet_loss_ratio,
            reason,throughput_mbps,bytes,metadata,observed_at,received_at)
        SELECT gen_random_uuid(),md5('read-manual-job')::uuid,'read-left',peer,kinds.kind,'manual',plan.id,
            'identity','manual-label','tun0',side,
            (row_number() OVER (ORDER BY plan.id,kinds.kind,side,healthy,peer))::integer,
            'endpoint','10.9.0.2','ipv4',240,
            healthy,4,3,20.0,25.0,30.0,2.0,0.25,'Manual Diagnostic',87.5,1234567,
            '{"nested":{"preserved":true}}',
            to_timestamp(1999999998 + CASE WHEN healthy IS NULL THEN 0.25 ELSE 0 END),
            to_timestamp(1999999999)
        FROM tunnel_plans plan
        CROSS JOIN (VALUES ('network_status'),('network_speed_test'),('tunnel_reachability'),('other')) kinds(kind)
        CROSS JOIN (VALUES ('left'::text),(NULL::text)) sides(side)
        CROSS JOIN (VALUES (true),(false),(NULL::boolean)) health(healthy)
        CROSS JOIN (VALUES ('read-right'),('read-deleted'),('read-suspended')) peers(peer);
        -- Newest missing/incorrect payload slots must not consume a physical cap.
        UPDATE network_observations SET automatic_payload_ordinal=automatic_payload_ordinal+100
        WHERE automatic_series_id IS NOT NULL AND observed_at=to_timestamp(2000000000);
        UPDATE telemetry_samples
        SET payload=jsonb_set(payload,'{tunnel_reachability,0,id}',to_jsonb(md5('wrong-observation')::uuid))
        WHERE observed_at=to_timestamp(1999999999);
        UPDATE telemetry_samples
        SET payload=jsonb_set(payload,'{tunnel_reachability,0,healthy}','null')
        WHERE observed_at=to_timestamp(1999999997);
        -- Inactive series retain raw history; only their fallback is excluded.
        UPDATE network_observation_series SET active=false WHERE address_family='ipv6';
        INSERT INTO network_observation_latest(series_id,observation_id,stale_after_secs,
            healthy,transmitted,received,latency_min_ms,latency_avg_ms,latency_max_ms,
            latency_mdev_ms,packet_loss_ratio,reason,metadata,observed_at,received_at)
        SELECT id,
            CASE WHEN endpoint_side='left' THEN md5(id || ':observation:6')::uuid
                 ELSE md5(id || ':fallback')::uuid END,
            180,true,3,3,40.0,45.0,50.0,3.0,0,'Latest Diagnostic','{"latest":true}',
            to_timestamp(2000000000),to_timestamp(2000000000)
        FROM network_observation_series;
        -- Even an out-of-window invalid locator shadows its active latest UUID.
        UPDATE network_observations SET observed_at=to_timestamp(1900000000)
        WHERE id IN (SELECT observation_id FROM network_observation_latest);
        "#,
    )
    .execute(&pool)
    .await
    .unwrap();
    let plans: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM tunnel_plans ORDER BY name")
        .fetch_all(&pool)
        .await
        .unwrap();
    let mut cases = vec![filter()];
    for ids in [
        vec![plans[0]],
        vec![plans[1]],
        vec![plans[2]],
        vec![plans[3]],
        vec![Uuid::new_v4()],
    ] {
        cases.push(NetworkObservationFilter {
            plan_ids: ids,
            ..filter()
        });
    }
    for client in [
        "read-left",
        "read-right",
        "read-deleted",
        "read-suspended",
        "absent",
    ] {
        cases.push(NetworkObservationFilter {
            client_id: Some(client.into()),
            ..filter()
        });
    }
    for source in ["automatic", "manual", "absent"] {
        cases.push(NetworkObservationFilter {
            source: Some(source.into()),
            ..filter()
        });
    }
    for kind in [
        "tunnel_reachability",
        "network_status",
        "network_speed_test",
        "other",
    ] {
        cases.push(NetworkObservationFilter {
            kind: Some(kind.into()),
            ..filter()
        });
    }
    for health in ["healthy", "unhealthy", "unknown"] {
        cases.push(NetworkObservationFilter {
            health: Some(health.into()),
            ..filter()
        });
    }
    for search in [
        "historical-raw",
        "renamed-series",
        "manual-label",
        "DIAGNOSTIC",
        "fixture loss",
        "%",
        "_",
        "absent",
    ] {
        cases.push(NetworkObservationFilter {
            search: Some(search.into()),
            ..filter()
        });
    }
    cases.push(NetworkObservationFilter {
        start_unix: END - 3,
        end_unix: END - 3,
        ..filter()
    });
    cases.push(NetworkObservationFilter {
        start_unix: END + 1,
        end_unix: END + 10,
        ..filter()
    });
    let mut connection = pool.acquire().await.unwrap();
    // A check that a closed minute kept reads the same as from its report.
    for (mode, minutes) in [
        ("force_custom_plan", false),
        ("force_generic_plan", false),
        ("force_custom_plan", true),
        ("force_generic_plan", true),
    ] {
        if minutes {
            sqlx::raw_sql(CLOSE_MINUTES)
                .execute(&mut *connection)
                .await
                .unwrap();
        }
        sqlx::query(&format!("SET plan_cache_mode={mode}"))
            .execute(&mut *connection)
            .await
            .unwrap();
        for graph in [false, true] {
            let reference = oracle(graph);
            let bounded = exact_reads::query(graph);
            for original in &cases {
                for visible in [false, true] {
                    for limit in [1, 3] {
                        let case = NetworkObservationFilter {
                            visible_only: visible,
                            limit,
                            ..original.clone()
                        };
                        for cap in [None, Some(3)] {
                            let expected =
                                query_rows(&mut connection, &reference, &case, cap).await;
                            let actual = query_rows(&mut connection, &bounded, &case, cap).await;
                            assert_eq!(
                                actual, expected,
                                "mode={mode} minutes={minutes} graph={graph} cap={cap:?} filter={case:?}"
                            );
                        }
                    }
                }
            }
        }
        // The export holds the newest of them all, whatever a report lacks.
        let every = format!(
            "SELECT {OBSERVATION_COLUMNS}
            FROM network_observation_exact_evidence observation
            WHERE observation.observed_at <= to_timestamp($1)
            ORDER BY observation.observed_at DESC, observation.id DESC
            LIMIT $2"
        );
        for end in [END, END - 2] {
            for limit in [1_i64, 7, 1_000] {
                let mut answers = Vec::new();
                for sql in [&exact_reads::newest(), &every] {
                    let rows = sqlx::query(sql)
                        .bind(end)
                        .bind(limit)
                        .fetch_all(&mut *connection)
                        .await
                        .unwrap()
                        .into_iter()
                        .map(network_observation_from_row)
                        .collect::<Result<Vec<_>, _>>()
                        .unwrap();
                    assert!(!rows.is_empty());
                    answers.push(serde_json::to_value(rows).unwrap());
                }
                assert_eq!(
                    answers[0], answers[1],
                    "mode={mode} end={end} limit={limit}"
                );
            }
        }
    }
    // Exercise production bindings, not only the SQL builder. Graph must keep
    // its existing post-cap current-identity filter without refilling old rows.
    sqlx::query("UPDATE network_observations SET topology_identity_hash='old-identity', observed_at=to_timestamp($1) WHERE source='manual'")
        .bind(END).execute(&mut *connection).await.unwrap();
    let case = NetworkObservationFilter {
        plan_ids: vec![plans[0]],
        limit: 1,
        ..filter()
    };
    let expected_fair = query_rows(&mut connection, &oracle(false), &case, Some(250_000)).await;
    let graph_expected = query_rows(&mut connection, &oracle(true), &case, None).await;
    drop(connection);
    let repo = Repository::Postgres(pool.clone());
    let actual_fair = repo
        .list_network_observations_filtered(&case)
        .await
        .unwrap();
    assert_eq!(serde_json::to_value(actual_fair).unwrap(), expected_fair);
    let actual_graph = repo
        .list_network_observations_for_topology(
            &HashMap::from([(plans[0], "identity".into())]),
            case.start_unix,
            case.end_unix,
            1,
        )
        .await
        .unwrap();
    let expected_graph: Vec<_> = graph_expected
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["topology_identity_hash"] == "identity")
        .cloned()
        .collect();
    assert_eq!(
        serde_json::to_value(actual_graph).unwrap(),
        serde_json::json!(expected_graph)
    );
    cleanup(admin, pool, name).await;
}

#[tokio::test]
async fn postgres_bounded_exact_reads_do_not_cast_payload_fields_outside_final_cap() {
    let Some((admin, pool, name)) = database().await else {
        return;
    };
    seed(&pool, 2).await;
    let mut connection = pool.acquire().await.unwrap();
    let case = filter();
    let cap = Some(1);
    let mut expected = Vec::new();
    for graph in [false, true] {
        // Capture the complete winning row while all payloads are valid. The
        // canonical view need not defer casts on malformed losing payloads.
        let rows = query_rows(&mut connection, &oracle(graph), &case, cap).await;
        assert_eq!(rows.as_array().unwrap().len(), 1);
        expected.push((graph, rows));
    }
    let corrupted = sqlx::raw_sql(
        r#"
        -- The second globally newest row has physical and logical rank <= 2
        -- in either reader, but the final cap of one excludes it. Keep its ID
        -- valid and corrupt only a field that is not needed by any filter.
        UPDATE telemetry_samples sample
        SET payload = jsonb_set(sample.payload,
            ARRAY['tunnel_reachability',
                (locator.automatic_payload_ordinal::integer - 1)::text, 'transmitted'],
            '"not-an-integer"'::jsonb)
        FROM (
            SELECT automatic_sample_id, automatic_payload_ordinal
            FROM network_observations
            ORDER BY observed_at DESC, id DESC
            OFFSET 1 LIMIT 1
        ) locator
        WHERE sample.id = locator.automatic_sample_id
        "#,
    )
    .execute(&mut *connection)
    .await
    .unwrap();
    assert_eq!(corrupted.rows_affected(), 1);
    for mode in ["force_custom_plan", "force_generic_plan"] {
        sqlx::query(&format!("SET plan_cache_mode={mode}"))
            .execute(&mut *connection)
            .await
            .unwrap();
        for (graph, expected_rows) in &expected {
            let actual = query_rows(&mut connection, &exact_reads::query(*graph), &case, cap).await;
            assert_eq!(actual, *expected_rows, "mode={mode} graph={graph}");
        }
    }
    drop(connection);
    cleanup(admin, pool, name).await;
}

fn plan_nodes<'a>(node: &'a serde_json::Value, nodes: &mut Vec<&'a serde_json::Value>) {
    nodes.push(node);
    if let Some(children) = node["Plans"].as_array() {
        for child in children {
            plan_nodes(child, nodes);
        }
    }
}

/// How many rows of a table a plan looked at, also those it then left out.
fn rows_read(nodes: &[&serde_json::Value], relation: &str) -> u64 {
    nodes
        .iter()
        .filter(|node| node["Relation Name"] == relation)
        .map(|node| {
            let removed = |by: &str| node[by].as_u64().unwrap_or(0);
            (node["Actual Rows"].as_u64().unwrap()
                + removed("Rows Removed by Filter")
                + removed("Rows Removed by Index Recheck"))
                * node["Actual Loops"].as_u64().unwrap()
        })
        .sum()
}

#[tokio::test]
async fn postgres_bounded_exact_reads_stop_payload_reads_at_each_physical_cap() {
    let Some((admin, pool, name)) = database().await else {
        return;
    };
    // 16 physical owners, 2,000 observations each; the request needs only seven
    // per logical group. Assert executor work, not a hardware-dependent timer.
    seed(&pool, 2_000).await;
    sqlx::raw_sql("ANALYZE network_observations; ANALYZE telemetry_samples; ANALYZE network_observation_series; ANALYZE network_observation_latest; ANALYZE clients; ANALYZE tunnel_plans;")
        .execute(&pool).await.unwrap();
    let mut connection = pool.acquire().await.unwrap();
    let case = NetworkObservationFilter {
        limit: 7,
        ..filter()
    };
    for mode in ["force_custom_plan", "force_generic_plan"] {
        sqlx::query(&format!("SET plan_cache_mode={mode}"))
            .execute(&mut *connection)
            .await
            .unwrap();
        for graph in [true, false] {
            // EXPLAIN EXECUTE inspects the actual prepared query plan; a
            // parameterized EXPLAIN SELECT can instead plan its utility body.
            let prepare = format!(
                "PREPARE exact_read_bound_test AS {}",
                exact_reads::query(graph)
            );
            sqlx::raw_sql(&prepare)
                .execute(&mut *connection)
                .await
                .unwrap();
            let explain = format!(
                "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE exact_read_bound_test(\
                 {},{},'{{}}'::uuid[],NULL::text,NULL::text,NULL::text,NULL::text,\
                 NULL::text,true,{},NULL::bigint)",
                case.start_unix, case.end_unix, case.limit
            );
            let plan: serde_json::Value = sqlx::query_scalar(&explain)
                .fetch_one(&mut *connection)
                .await
                .unwrap();
            sqlx::raw_sql("DEALLOCATE exact_read_bound_test")
                .execute(&mut *connection)
                .await
                .unwrap();
            let mut nodes = Vec::new();
            plan_nodes(&plan[0]["Plan"], &mut nodes);
            assert_eq!(
                rows_read(&nodes, "telemetry_samples"),
                16 * 7,
                "{mode} graph={graph}: {plan}"
            );
            let cte_rows_visited: u64 = nodes
                .iter()
                .filter(|node| node["Node Type"] == "CTE Scan")
                .map(|node| {
                    (node["Actual Rows"].as_u64().unwrap()
                        + node["Rows Removed by Filter"].as_u64().unwrap_or(0))
                        * node["Actual Loops"].as_u64().unwrap()
                })
                .sum();
            let returned_rows = plan[0]["Plan"]["Actual Rows"].as_u64().unwrap();
            // With no manual/latest rows in this fixture, grouping consumes
            // each of the 16 series at most four times (two dictionary reads,
            // raw candidates and latest lookup). The four source hydration
            // branches may each inspect every selected row once. Reattaching
            // selected rows to unindexed candidate/series CTEs violates this
            // linear work budget even when all data happen to be memory-hot.
            assert!(
                cte_rows_visited <= 4 * 16 + 4 * returned_rows,
                "{mode} graph={graph}: {cte_rows_visited} CTE tuple visits: {plan}"
            );
            assert!(
                nodes.iter().any(|node| node["Index Name"]
                    == "network_observations_automatic_series_observed_idx"),
                "{mode}: {plan}"
            );
            let expected = query_rows(&mut connection, &oracle(graph), &case, None).await;
            let actual = query_rows(&mut connection, &exact_reads::query(graph), &case, None).await;
            assert_eq!(actual, expected, "{mode} graph={graph}");
        }
    }
    // The newest seven of them all: their own reports, and one look for the
    // latest check of each of the 16 owners, which is among them as a rule.
    sqlx::raw_sql(
        r#"
        INSERT INTO network_observation_latest(series_id,observation_id,stale_after_secs,healthy,
            transmitted,received,latency_min_ms,latency_avg_ms,latency_max_ms,latency_mdev_ms,
            packet_loss_ratio,metadata,observed_at,received_at)
        SELECT id,md5(id || ':observation:2000')::uuid,180,true,3,3,4.0,5.0,15.0,1.0,0,'{}',
            to_timestamp(2000000000),to_timestamp(2000000000)
        FROM network_observation_series;
        ANALYZE network_observation_latest;
        "#,
    )
    .execute(&mut *connection)
    .await
    .unwrap();
    for mode in ["force_custom_plan", "force_generic_plan"] {
        sqlx::raw_sql(&format!(
            "SET plan_cache_mode={mode}; PREPARE newest_read_bound_test AS {}",
            exact_reads::newest()
        ))
        .execute(&mut *connection)
        .await
        .unwrap();
        let plan: serde_json::Value = sqlx::query_scalar(&format!(
            "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE newest_read_bound_test({END},7)"
        ))
        .fetch_one(&mut *connection)
        .await
        .unwrap();
        sqlx::raw_sql("DEALLOCATE newest_read_bound_test")
            .execute(&mut *connection)
            .await
            .unwrap();
        let mut nodes = Vec::new();
        plan_nodes(&plan[0]["Plan"], &mut nodes);
        assert_eq!(plan[0]["Plan"]["Actual Rows"], 7, "{mode}: {plan}");
        assert_eq!(rows_read(&nodes, "telemetry_samples"), 7, "{mode}: {plan}");
        // Found in the order of time, looked up as evidence of either source,
        // and the 16 latest ones. The merge may look one row ahead.
        let located = rows_read(&nodes, "network_observations");
        assert!(located <= 8 + 2 * 7 + 16, "{mode}: {located} rows: {plan}");
    }
    drop(connection);
    cleanup(admin, pool, name).await;
}

/// The graph gets sums instead of the checks behind them. They are the sums of
/// the same checks, and what it shows of single checks is still there.
#[tokio::test]
async fn postgres_graph_evidence_adds_up_the_checks_of_the_exact_read() {
    let Some((admin, pool, name)) = database().await else {
        return;
    };
    seed(&pool, 90).await;
    sqlx::raw_sql(
        r#"
        INSERT INTO jobs(id,command_type,status,payload_hash,request_fingerprint)
        VALUES (md5('graph-job')::uuid,'network_speed_test','completed','fixture','fixture');
        INSERT INTO job_targets(job_id,client_id,status) VALUES (md5('graph-job')::uuid,'read-left','completed');
        INSERT INTO network_observations(id,job_id,client_id,peer_client_id,kind,source,plan_id,
            topology_identity_hash,plan_name,interface_name,endpoint_side,seq,healthy,latency_avg_ms,
            packet_loss_ratio,throughput_mbps,metadata,observed_at,received_at)
        SELECT md5('graph-'||n)::uuid,md5('graph-job')::uuid,'read-left','read-right',
            (ARRAY['tunnel_reachability','network_speed_test','network_status'])[1+n%3],'manual',
            md5('read-plan-1')::uuid,CASE WHEN n%7=0 THEN 'old-identity' ELSE 'identity' END,'manual','tun0',
            CASE WHEN n%5>0 THEN 'left' END,n,CASE WHEN n%4>0 THEN n%4=1 END,CASE WHEN n%6>0 THEN n END,
            CASE WHEN n%9>0 THEN 0.5 END,CASE WHEN n%3=1 AND n%2=0 THEN 100+n END,
            jsonb_build_object('runtime',jsonb_build_object('summary',jsonb_build_object('status','healthy','step',n))),
            to_timestamp(2000000000-n*2),to_timestamp(2000000000)
        FROM generate_series(1,60) n;
        "#,
    )
    .execute(&pool)
    .await
    .unwrap();
    let mut identities = HashMap::new();
    for plan in ["read-plan-1", "read-plan-2"] {
        let id: Uuid = sqlx::query_scalar("SELECT md5($1)::uuid")
            .bind(plan)
            .fetch_one(&pool)
            .await
            .unwrap();
        identities.insert(id, "identity".to_string());
    }
    let repo = Repository::Postgres(pool.clone());
    for minutes in [false, true] {
        if minutes {
            sqlx::raw_sql(CLOSE_MINUTES).execute(&pool).await.unwrap();
        }
        for limit in [1, 30, 250] {
            let (start, end) = (END - 86_400, END);
            let every = repo
                .list_network_observations_for_topology(&identities, start, end, limit)
                .await
                .unwrap();
            let evidence = repo
                .tunnel_check_evidence(&identities, start, end, limit as i64)
                .await
                .unwrap();
            assert_eq!(evidence.len(), 2, "minutes={minutes} limit={limit}");
            for (plan_id, tunnel) in evidence {
                let checks = every
                    .iter()
                    .filter(|check| check.plan_id == Some(plan_id))
                    .collect::<Vec<_>>();
                let values = |kind: &str, value: fn(&NetworkObservationView) -> Option<f64>| {
                    checks
                        .iter()
                        .filter(|check| check.kind == kind)
                        .filter_map(|check| value(check))
                        .collect::<Vec<_>>()
                };
                let same_average = |actual: Option<f64>, values: Vec<f64>| {
                    let expected = values.iter().sum::<f64>() / values.len() as f64;
                    assert_eq!(actual.is_none(), values.is_empty());
                    assert!(
                        (actual.unwrap_or(expected) - expected).abs() < 1e-9 || values.is_empty()
                    );
                };
                assert_eq!(tunnel.sample_count, checks.len() as i64);
                let failed = checks.iter().filter(|check| check.healthy == Some(false));
                assert_eq!(tunnel.degraded_count, failed.count() as i64);
                same_average(
                    tunnel.latency_avg_ms,
                    values("tunnel_reachability", |check| check.latency_avg_ms),
                );
                same_average(
                    tunnel.packet_loss_avg_ratio,
                    values("tunnel_reachability", |check| check.packet_loss_ratio),
                );
                let speeds = values("network_speed_test", |check| check.throughput_mbps);
                assert_eq!(
                    tunnel.throughput_max_mbps,
                    speeds.iter().copied().reduce(f64::max)
                );
                same_average(tunnel.throughput_avg_mbps, speeds);
                assert_eq!(
                    tunnel.latest_observed_at.as_ref(),
                    checks.iter().map(|check| &check.observed_at).max()
                );

                // Which single checks the graph looks at, by the exact read.
                let mut wanted = std::collections::BTreeSet::new();
                let mut groups = HashMap::<_, [i64; 4]>::new();
                for check in &checks {
                    let end = (&check.kind, &check.client_id, &check.endpoint_side);
                    let seen = groups.entry(end).or_default();
                    let mut newest = |position: usize, present: bool, limit: i64| {
                        seen[position] += i64::from(present);
                        present && seen[position] <= limit
                    };
                    if newest(0, true, 1)
                        | newest(
                            1,
                            check.latency_avg_ms.is_some(),
                            exact_reads::DRAWN_LATENCIES,
                        )
                        | newest(2, check.packet_loss_ratio.is_some(), 1)
                        | newest(3, check.throughput_mbps.is_some(), 1)
                        | (check.kind == "network_status")
                    {
                        wanted.insert(check.id);
                    }
                }
                let shown = tunnel.checks.iter().map(|check| check.id).collect();
                assert_eq!(wanted, shown, "minutes={minutes} limit={limit}");
                for check in &tunnel.checks {
                    let exact = checks.iter().find(|exact| exact.id == check.id).unwrap();
                    assert_eq!(check.kind, exact.kind);
                    assert_eq!(check.source, exact.source);
                    assert_eq!(check.client_id, exact.client_id);
                    assert_eq!(check.endpoint_side, exact.endpoint_side);
                    assert_eq!(check.stale_after_secs, exact.stale_after_secs);
                    assert_eq!(check.healthy, exact.healthy);
                    assert_eq!(check.reason, exact.reason);
                    assert_eq!(check.latency_avg_ms, exact.latency_avg_ms);
                    assert_eq!(check.packet_loss_ratio, exact.packet_loss_ratio);
                    assert_eq!(check.throughput_mbps, exact.throughput_mbps);
                    assert_eq!(check.observed_at, exact.observed_at);
                    if check.source == "manual" {
                        assert_eq!(check.metadata, exact.metadata);
                    }
                }
            }
        }
    }
    drop(repo);
    cleanup(admin, pool, name).await;
}
