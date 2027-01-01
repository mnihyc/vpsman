use super::OBSERVATION_COLUMNS;

/// What the ranked keys carry along of each check, by where it was found.
struct Carried {
    minute: &'static str,
    found: &'static str,
    raw: &'static str,
    latest: &'static str,
    manual: &'static str,
}

/// All of it, for complete records.
const RECORDS: Carried = Carried {
    minute: "kept AS record",
    found: "locator.plan_name, locator.received_at, minute.record AS minute_record",
    raw: "raw.plan_name, raw.received_at, NULL::public.network_observation_latest AS latest_record, raw.minute_record",
    latest: "NULL::text, NULL::timestamptz, latest.latest_record, NULL::public.network_observation_rollups",
    manual: "NULL::text, NULL::timestamptz, NULL::public.network_observation_latest, NULL::public.network_observation_rollups",
};

/// The few values that are added up. Whole records would be sorted on disk.
const VALUES: Carried = Carried {
    minute: "kept.latest_latency_avg_ms AS latency_avg_ms, kept.latest_packet_loss_ratio AS packet_loss_ratio, kept.latest_stale_after_secs AS stale_after_secs",
    found: "minute.healthy, minute.reason, minute.latency_avg_ms, minute.packet_loss_ratio, minute.stale_after_secs",
    raw: "raw.healthy, raw.reason, raw.latency_avg_ms, raw.packet_loss_ratio, raw.stale_after_secs",
    latest: "latest.healthy, latest.reason, latest.latency_avg_ms, latest.packet_loss_ratio, latest.stale_after_secs",
    manual: "NULL::boolean, NULL::text, NULL::double precision, NULL::double precision, NULL::bigint",
};

/// How many latencies of each tunnel end the graph draws.
pub(crate) const DRAWN_LATENCIES: i64 = 24;

/// Select exact evidence before reconstructing wide history. A physical
/// automatic series is contained in one logical rank group (even when graph
/// groups omit topology identity). Its newest K eligible rows therefore contain
/// every possible winner of that group's newest K. Payload validity and all
/// row filters must precede this physical limit; manual evidence and the active
/// latest fallback still compete in the same final rank, with no refill.
pub(super) fn query(for_topology: bool) -> String {
    let rank_order = if for_topology { "" } else { "evidence_rank," };
    let ranked = ranked(for_topology, RECORDS);
    format!(
        r#"
{ranked}, selected AS MATERIALIZED (
    -- Keep the final selection boundary: only winning payloads may have their
    -- numeric metric fields decoded by the hydration branches below.
    SELECT *
    FROM ranked
    WHERE evidence_rank <= $10
    -- Existing response ordering uses the projected timestamp text; ranking
    -- itself above deliberately keeps native timestamp/UUID ordering.
    ORDER BY {rank_order} observed_at::text DESC, id DESC
    LIMIT $11
), hydrated AS (
    SELECT observation.id, observation.job_id, observation.client_id, observation.seq,
           observation.kind, observation.source, observation.role, observation.plan_id,
           observation.topology_identity_hash, observation.plan_name, observation.interface_name,
           observation.peer_client_id, observation.target, observation.endpoint_side,
           observation.address_family, observation.stale_after_secs, observation.healthy,
           observation.transmitted, observation.received, observation.latency_min_ms,
           observation.latency_avg_ms, observation.latency_max_ms, observation.latency_mdev_ms,
           observation.packet_loss_ratio, observation.reason, observation.throughput_mbps,
           observation.bytes, observation.metadata, observation.observed_at, observation.received_at,
           selected.evidence_rank
    FROM selected JOIN network_observations observation USING (id)
    WHERE observation.source = 'manual' AND selected.origin = 3
    UNION ALL
    SELECT raw.id, NULL::uuid, series.client_id, NULL::integer,
           'tunnel_reachability', 'automatic', 'endpoint', series.plan_id,
           series.topology_identity_hash, raw.plan_name, series.interface_name,
           series.peer_client_id, series.target, series.endpoint_side, series.address_family,
           (raw.observation ->> 'stale_after_secs')::bigint,
           (raw.observation ->> 'healthy')::boolean,
           (raw.observation ->> 'transmitted')::integer,
           (raw.observation ->> 'received')::integer,
           (raw.observation ->> 'latency_min_ms')::double precision,
           (raw.observation ->> 'latency_avg_ms')::double precision,
           (raw.observation ->> 'latency_max_ms')::double precision,
           (raw.observation ->> 'latency_mdev_ms')::double precision,
           (raw.observation ->> 'packet_loss_ratio')::double precision,
           raw.observation ->> 'reason', NULL::double precision, NULL::bigint,
           jsonb_build_object('type', 'tunnel_reachability', 'source', 'automatic'),
           raw.observed_at, raw.received_at, raw.evidence_rank
    FROM selected raw
    JOIN network_observation_series series ON series.id = raw.series_id
    WHERE raw.origin = 1
    UNION ALL
    SELECT latest.observation_id, NULL::uuid, series.client_id, NULL::integer,
           'tunnel_reachability', 'automatic', 'endpoint', series.plan_id,
           series.topology_identity_hash, series.plan_name, series.interface_name,
           series.peer_client_id, series.target, series.endpoint_side, series.address_family,
           latest.stale_after_secs, latest.healthy, latest.transmitted, latest.received,
           latest.latency_min_ms, latest.latency_avg_ms, latest.latency_max_ms,
           latest.latency_mdev_ms, latest.packet_loss_ratio, latest.reason,
           NULL::double precision, NULL::bigint, latest.metadata,
           latest.observed_at, latest.received_at, selected.evidence_rank
    FROM selected
    JOIN network_observation_series series ON series.id = selected.series_id
    CROSS JOIN LATERAL (SELECT (selected.latest_record).*) latest
    WHERE selected.origin = 2
    UNION ALL
    SELECT kept.id, NULL::uuid, series.client_id, NULL::integer,
           'tunnel_reachability', 'automatic', 'endpoint', series.plan_id,
           series.topology_identity_hash, kept.plan_name, series.interface_name,
           series.peer_client_id, series.target, series.endpoint_side, series.address_family,
           minute.latest_stale_after_secs, minute.latest_healthy,
           minute.latest_transmitted, minute.latest_received,
           minute.latest_latency_min_ms, minute.latest_latency_avg_ms,
           minute.latest_latency_max_ms, minute.latest_latency_mdev_ms,
           minute.latest_packet_loss_ratio, minute.latest_reason,
           NULL::double precision, NULL::bigint,
           jsonb_build_object('type', 'tunnel_reachability', 'source', 'automatic'),
           kept.observed_at, kept.received_at, kept.evidence_rank
    FROM selected kept
    JOIN network_observation_series series ON series.id = kept.series_id
    CROSS JOIN LATERAL (SELECT (kept.minute_record).*) minute
    WHERE kept.origin = 4
)
SELECT {OBSERVATION_COLUMNS}
FROM hydrated
ORDER BY {rank_order} observed_at DESC, id DESC
"#
    )
}

/// The newest `$2` of all. The report a check came with is only unpacked until
/// enough of them are found.
pub(super) fn newest() -> String {
    format!(
        r#"
SELECT {OBSERVATION_COLUMNS}
FROM (
    -- Newest first, before anything is looked up for them. These limits cut
    -- nothing off. They keep both parts in the order of their indexes.
    (SELECT id AS observation_id, observed_at AS at
     FROM network_observations
     WHERE observed_at <= to_timestamp($1)
     ORDER BY observed_at DESC, id DESC
     LIMIT 9223372036854775807)
    UNION ALL
    (SELECT latest.observation_id, latest.observed_at
     FROM network_observation_latest latest
     WHERE latest.observed_at <= to_timestamp($1)
       AND NOT EXISTS (
           SELECT 1 FROM network_observations locator WHERE locator.id = latest.observation_id
           OFFSET 0 -- one look into the index each, never a join with all measurements
       )
     ORDER BY latest.observed_at DESC, latest.observation_id DESC
     LIMIT 9223372036854775807)
    ORDER BY at DESC, observation_id DESC
    LIMIT 9223372036854775807
) newest
CROSS JOIN LATERAL (
    SELECT * FROM network_observation_exact_evidence kept
    WHERE kept.id = newest.observation_id
    OFFSET 0
) observation
ORDER BY newest.at DESC, newest.observation_id DESC
LIMIT $2
"#
    )
}

/// What the graph needs of the newest checks of each tunnel: their number and
/// averages over all of them, and in full only those it shows. That are the
/// newest check of an end, its newest values, the latencies it draws and
/// every reading of the runtime state. `$11` is the current topology identity
/// of each plan in `$3`, and `$12` the number of latencies.
pub(super) fn graph() -> String {
    let ranked = ranked(true, VALUES);
    format!(
        r#"
{ranked}, checks AS MATERIALIZED (
    -- Only winning payloads may have their numeric metric fields decoded.
    SELECT found.group_id, found.evidence_rank, found.id, found.observed_at, current.plan_id,
           COALESCE(manual.kind, 'tunnel_reachability') AS kind,
           COALESCE(manual.source, 'automatic') AS source,
           COALESCE(manual.client_id, series.client_id) AS client_id,
           CASE found.origin WHEN 3 THEN manual.endpoint_side
                ELSE series.endpoint_side END AS endpoint_side,
           CASE found.origin WHEN 1 THEN (found.observation ->> 'stale_after_secs')::bigint
                WHEN 3 THEN manual.stale_after_secs
                ELSE found.stale_after_secs END AS stale_after_secs,
           CASE found.origin WHEN 1 THEN (found.observation ->> 'healthy')::boolean
                WHEN 3 THEN manual.healthy ELSE found.healthy END AS healthy,
           CASE found.origin WHEN 1 THEN found.observation ->> 'reason'
                WHEN 3 THEN manual.reason ELSE found.reason END AS reason,
           CASE found.origin WHEN 1 THEN (found.observation ->> 'latency_avg_ms')::double precision
                WHEN 3 THEN manual.latency_avg_ms
                ELSE found.latency_avg_ms END AS latency_avg_ms,
           CASE found.origin WHEN 1 THEN (found.observation ->> 'packet_loss_ratio')::double precision
                WHEN 3 THEN manual.packet_loss_ratio
                ELSE found.packet_loss_ratio END AS packet_loss_ratio,
           manual.throughput_mbps, manual.metadata
    FROM ranked found
    LEFT JOIN network_observation_series series ON series.id = found.series_id
    LEFT JOIN LATERAL (
        SELECT * FROM network_observations observation
        WHERE found.origin = 3 AND observation.id = found.id
          AND observation.source = 'manual'
        OFFSET 0
    ) manual ON TRUE
    JOIN unnest($3::uuid[], $11::text[]) AS current(plan_id, identity)
      ON current.plan_id = COALESCE(manual.plan_id, series.plan_id)
     AND current.identity = COALESCE(manual.topology_identity_hash, series.topology_identity_hash)
    WHERE found.evidence_rank <= $10
), totals AS (
    SELECT plan_id, count(*) AS sample_count,
           count(*) FILTER (WHERE healthy IS FALSE) AS degraded_count,
           avg(latency_avg_ms) FILTER (WHERE kind = 'tunnel_reachability') AS latency_total_ms,
           avg(packet_loss_ratio) FILTER (WHERE kind = 'tunnel_reachability') AS packet_loss_total,
           avg(throughput_mbps) FILTER (WHERE kind = 'network_speed_test') AS throughput_total_mbps,
           max(throughput_mbps) FILTER (WHERE kind = 'network_speed_test') AS throughput_max_mbps,
           max(observed_at)::text AS latest_observed_at
    FROM checks
    GROUP BY plan_id
), numbered AS (
    SELECT checks.*, row_number() OVER newest AS number,
           count(latency_avg_ms) OVER newest AS latencies,
           count(packet_loss_ratio) OVER newest AS losses,
           count(throughput_mbps) OVER newest AS speeds
    FROM checks
    WINDOW newest AS (
        PARTITION BY group_id, client_id, endpoint_side ORDER BY evidence_rank
    )
)
SELECT shown.plan_id, shown.id, shown.kind, shown.source, shown.client_id,
       shown.endpoint_side, shown.stale_after_secs, shown.healthy, shown.reason,
       shown.latency_avg_ms, shown.packet_loss_ratio, shown.throughput_mbps,
       shown.metadata, shown.observed_at::text AS observed_at,
       totals.sample_count, totals.degraded_count, totals.latency_total_ms,
       totals.packet_loss_total, totals.throughput_total_mbps,
       totals.throughput_max_mbps, totals.latest_observed_at
FROM numbered shown
JOIN totals USING (plan_id)
WHERE shown.number = 1 OR shown.kind = 'network_status'
   OR (shown.latency_avg_ms IS NOT NULL AND shown.latencies <= $12)
   OR (shown.packet_loss_ratio IS NOT NULL AND shown.losses = 1)
   OR (shown.throughput_mbps IS NOT NULL AND shown.speeds = 1)
ORDER BY shown.observed_at DESC, shown.id DESC
"#
    )
}

/// Everything up to `ranked`: the checks in question, numbered from the newest
/// of their group.
fn ranked(for_topology: bool, carried: Carried) -> String {
    let Carried {
        minute,
        found,
        raw,
        latest,
        manual,
    } = carried;
    let visibility = if for_topology {
        r#"
        NOT $9 OR (
            NOT EXISTS (
                SELECT 1 FROM visible_clients suspended
                WHERE suspended.status = 'suspended'
                  AND suspended.id IN (observation.client_id, observation.peer_client_id)
            )
            AND NOT EXISTS (
                SELECT 1 FROM tunnel_plans plan
                JOIN visible_clients suspended ON suspended.status = 'suspended'
                  AND suspended.id IN (plan.left_client_id, plan.right_client_id)
                WHERE plan.id = observation.plan_id
            )
        )
        "#
    } else {
        r#"
        NOT $9 OR (
            EXISTS (SELECT 1 FROM visible_clients WHERE id = observation.client_id AND status <> 'suspended')
            AND (observation.peer_client_id IS NULL OR EXISTS (
                SELECT 1 FROM visible_clients WHERE id = observation.peer_client_id AND status <> 'suspended'
            ))
            AND EXISTS (
                SELECT 1 FROM tunnel_plans plan
                WHERE plan.id = observation.plan_id AND plan.deleted_at IS NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM visible_clients endpoint
                      WHERE endpoint.id = plan.left_client_id AND endpoint.status = 'suspended'
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM visible_clients endpoint
                      WHERE endpoint.id = plan.right_client_id AND endpoint.status = 'suspended'
                  )
            )
        )
        "#
    };
    let kind_scope = if for_topology {
        "AND observation.kind IN ('tunnel_reachability', 'network_speed_test', 'network_status')"
    } else {
        ""
    };
    let identity_partition = if for_topology {
        ""
    } else {
        "topology_identity_hash,"
    };

    format!(
        r#"WITH automatic_series AS (
    SELECT observation.*
    FROM network_observation_series observation
    WHERE (cardinality($3::uuid[]) = 0 OR observation.plan_id = ANY($3::uuid[]))
      AND ($4::text IS NULL OR observation.client_id = $4 OR observation.peer_client_id = $4)
      AND ($5::text IS NULL OR $5 = 'automatic')
      AND ($6::text IS NULL OR $6 = 'tunnel_reachability')
      AND ({visibility})
), manual_keys AS (
    -- There is no physical-series catalogue for manual job evidence. Keep its
    -- exact filtered key pass; do not truncate it before the common rank.
    SELECT observation.id, observation.plan_id, observation.topology_identity_hash,
           observation.kind, COALESCE(observation.endpoint_side, observation.client_id) AS endpoint,
           observation.observed_at
    FROM network_observations observation
    WHERE observation.source = 'manual'
      AND observation.observed_at >= to_timestamp($1)
      AND observation.observed_at <= to_timestamp($2)
      AND (cardinality($3::uuid[]) = 0 OR observation.plan_id = ANY($3::uuid[]))
      AND ($4::text IS NULL OR observation.client_id = $4 OR observation.peer_client_id = $4)
      AND ($5::text IS NULL OR observation.source = $5)
      AND ($6::text IS NULL OR observation.kind = $6)
      {kind_scope}
      AND (
          $7::text IS NULL
          OR ($7 = 'healthy' AND observation.healthy IS TRUE)
          OR ($7 = 'unhealthy' AND observation.healthy IS FALSE)
          OR ($7 = 'unknown' AND observation.healthy IS NULL)
      )
      AND (
          $8::text IS NULL
          OR concat_ws(' ', observation.client_id, observation.peer_client_id,
              observation.plan_name, observation.interface_name, observation.target,
              observation.reason, observation.kind, observation.source) ILIKE '%' || $8 || '%'
      )
      AND ({visibility})
), rank_sources AS MATERIALIZED (
    -- Resolve the existing grouping tuples once, before ranking sample keys.
    -- IDs are query-local and collision-free, not persisted evidence identities.
    -- Carry the existing series record into its producer rather than joining
    -- candidate rows back to a materialized series catalogue.
    SELECT sources.series_record, sources.series_id, sources.observation_id, sources.observed_at,
           dense_rank() OVER (
               ORDER BY plan_id, {identity_partition} kind, endpoint
           ) AS group_id
    FROM (
        SELECT ROW(automatic_series.*)::public.network_observation_series AS series_record,
               id AS series_id, NULL::uuid AS observation_id,
               NULL::timestamptz AS observed_at, plan_id, {identity_partition}
               'tunnel_reachability'::text AS kind, endpoint_side AS endpoint
        FROM automatic_series
        UNION ALL
        SELECT NULL::public.network_observation_series, NULL::bigint,
               id, observed_at, plan_id, {identity_partition} kind, endpoint
        FROM manual_keys
    ) sources
), grouped_series AS MATERIALIZED (
    SELECT (series_record).*, group_id FROM rank_sources WHERE series_id IS NOT NULL
), automatic_raw AS (
    SELECT series.id AS series_id, series.group_id, bounded.*
    FROM grouped_series series
    CROSS JOIN LATERAL (
        SELECT locator.id, locator.observed_at, raw.observation, {found},
               minute.id IS NOT NULL AS from_minute
        FROM (
            -- Newest first, before anything is looked up for them: whatever
            -- the plan, only as many are unpacked as are needed then. The
            -- limit cuts nothing off. It tells the planner that the first
            -- rows may be enough, so they are read in the order of the index.
            SELECT id, observed_at, received_at, plan_name, automatic_sample_id,
                   automatic_payload_ordinal
            FROM network_observations
            WHERE automatic_series_id = series.id
              AND automatic_series_id IS NOT NULL
              AND source = 'automatic'
              AND observed_at >= to_timestamp($1)
              AND observed_at <= to_timestamp($2)
            ORDER BY observed_at DESC, id DESC
            LIMIT 9223372036854775807
        ) locator
        LEFT JOIN LATERAL (
            -- A closed minute keeps the newest check of each health state with
            -- all its values. Take the check from there: unpacking the report
            -- it came with costs a hundred times more.
            SELECT kept.latest_observation_id AS id, kept.latest_healthy AS healthy,
                   kept.latest_reason AS reason, {minute}
            FROM network_observation_rollups kept
            WHERE kept.series_id = series.id AND kept.bucket_secs = 60
              AND kept.bucket_start = date_bin(interval '1 minute', locator.observed_at,
                    TIMESTAMPTZ '1970-01-01 00:00:00+00')
              AND kept.latest_observation_id = locator.id
            OFFSET 0
        ) minute ON TRUE
        LEFT JOIN LATERAL (
            -- Preserve a keyed payload lookup per ordered locator. Without
            -- this boundary, a hash join can scan the entire sample table for
            -- every physical series before the outer LIMIT takes effect.
            SELECT payload.observation
            FROM telemetry_samples sample
            CROSS JOIN LATERAL (
                SELECT sample.payload -> 'tunnel_reachability'
                             -> (locator.automatic_payload_ordinal::integer - 1) AS observation
                OFFSET 0
            ) payload
            WHERE minute.id IS NULL
              AND sample.id = locator.automatic_sample_id
              AND payload.observation IS NOT NULL
              AND (payload.observation ->> 'id')::uuid = locator.id
            OFFSET 0
        ) raw ON TRUE
        CROSS JOIN LATERAL (
            SELECT CASE WHEN minute.id IS NULL THEN (raw.observation ->> 'healthy')::boolean
                        ELSE minute.healthy END AS healthy,
                   CASE WHEN minute.id IS NULL THEN raw.observation ->> 'reason'
                        ELSE minute.reason END AS reason
        ) judged
        WHERE (minute.id IS NOT NULL OR raw.observation IS NOT NULL)
          AND (
              $7::text IS NULL
              OR ($7 = 'healthy' AND judged.healthy IS TRUE)
              OR ($7 = 'unhealthy' AND judged.healthy IS FALSE)
              OR ($7 = 'unknown' AND judged.healthy IS NULL)
          )
          AND (
              $8::text IS NULL
              OR concat_ws(' ', series.client_id, series.peer_client_id,
                  locator.plan_name, series.interface_name, series.target,
                  judged.reason, 'tunnel_reachability', 'automatic') ILIKE '%' || $8 || '%'
          )
        ORDER BY locator.observed_at DESC, locator.id DESC
        LIMIT $10
    ) bounded
), automatic_latest AS (
    SELECT latest.*, series.group_id, latest AS latest_record
    FROM grouped_series series
    JOIN network_observation_latest latest ON latest.series_id = series.id
    WHERE series.active
      AND latest.observed_at >= to_timestamp($1)
      AND latest.observed_at <= to_timestamp($2)
      -- Exclude by the entire UUID registry, not the bounded/range-filtered
      -- candidates. A present but invalid/filtered locator still shadows latest.
      AND NOT EXISTS (
          SELECT 1 FROM network_observations locator WHERE locator.id = latest.observation_id
      )
      AND (
          $7::text IS NULL
          OR ($7 = 'healthy' AND latest.healthy IS TRUE)
          OR ($7 = 'unhealthy' AND latest.healthy IS FALSE)
          OR ($7 = 'unknown' AND latest.healthy IS NULL)
      )
      AND (
          $8::text IS NULL
          OR concat_ws(' ', series.client_id, series.peer_client_id,
              series.plan_name, series.interface_name, series.target,
              latest.reason, 'tunnel_reachability', 'automatic') ILIKE '%' || $8 || '%'
      )
), ranked AS (
    -- Carry already-read payloads forward; reattaching materialized candidates
    -- after selection can multiply work under generic-plan row estimates.
    -- Origin tags name disjoint existing sources: raw=1, latest=2, manual=3,
    -- closed minute=4.
    -- Registry UUID uniqueness and latest's global anti-join ensure no overlap.
    SELECT keys.*,
           row_number() OVER (
               PARTITION BY group_id ORDER BY observed_at DESC, id DESC
           ) AS evidence_rank
    FROM (
        SELECT raw.id, raw.group_id, raw.observed_at,
               CASE WHEN raw.from_minute THEN 4 ELSE 1 END AS origin,
               raw.series_id, raw.observation, {raw}
        FROM automatic_raw raw
        UNION ALL
        SELECT latest.observation_id, latest.group_id, latest.observed_at, 2,
               latest.series_id, NULL::jsonb, {latest}
        FROM automatic_latest latest
        UNION ALL
        SELECT observation_id, group_id, observed_at, 3, NULL::bigint, NULL::jsonb, {manual}
        FROM rank_sources
        WHERE observation_id IS NOT NULL
    ) keys
)
"#
    )
}
