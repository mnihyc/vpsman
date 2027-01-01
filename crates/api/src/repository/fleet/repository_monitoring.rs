use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use anyhow::{bail, Context, Result};
use sqlx::{types::Json as SqlJson, Row};
use uuid::Uuid;
use vpsman_common::{
    AgentPingProbeKind, AgentPingTarget, PingTargetResult, MAX_AGENT_PING_TARGETS,
};

use crate::{
    model::{
        AgentView, AuthContext, MonitoringShareDefinitionUpdate, MonitoringShareRecord,
        MonitoringShareTargetRecord, MonitoringShareTargetReplacement,
        MonitoringShareTargetRevisionRecord, MonitoringShareView, MonitoringShareVisibilityView,
        PingRollupView, PingTargetAssignmentRecord, PingTargetAssignmentReplacement,
        PingTargetAssignmentView, PingTargetDetailView, PingTargetDisplayView, PingTargetRecord,
        PingTargetRuntimeSyncView, PingTargetView, SystemInformationView, TelemetryUptimeView,
        UpdatePingTargetDisplayRequest,
    },
    model_monitoring::CurrentPingView,
    repository::Repository,
    repository_key_lifecycle::{
        lock_postgres_definition_lifecycles_in_tx, lock_postgres_definitions_and_clients_in_tx,
        require_visible_postgres_clients_in_tx,
    },
    security::{constant_time_eq, generate_token},
    util::parse_timestamp_unix,
};

#[cfg(test)]
const CURRENT_PING_LOSS_WINDOW_SECS: u64 = 15 * 60;
const CURRENT_PING_DEGRADED_LOSS_RATIO: f64 = 0.10;
const TELEMETRY_RETENTION_WAKE_CHANNEL: &str = "vpsman_telemetry_retention";

async fn notify_ping_topology_changed_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<()> {
    sqlx::query("SELECT pg_notify($1, $2)")
        .bind(TELEMETRY_RETENTION_WAKE_CHANNEL)
        .bind(
            serde_json::json!({
                "owner": "history_retention",
                "effect": "ping_topology_changed",
            })
            .to_string(),
        )
        .execute(&mut **tx)
        .await?;
    Ok(())
}

const LATEST_TELEMETRY_UPTIMES_SQL: &str = r#"
    SELECT
        client.id AS client_id,
        latest.observed_at::text AS observed_at,
        latest.payload -> 'uptime_secs' AS uptime_value
    FROM visible_clients client
    JOIN telemetry_projection_heads projection
      ON projection.client_id = client.id
    JOIN telemetry_samples latest
      ON latest.id = projection.latest_projected_sample_id
     AND latest.client_id = client.id
    WHERE client.status <> 'suspended'
      AND client.id = ANY($1::text[])
    ORDER BY client.id
"#;
const MONITORING_SYSTEM_INFORMATION_SQL: &str = r#"
    SELECT
        client.id AS client_id,
        client.os_release,
        client.arch,
        client.cpu_model,
        client.kernel_release,
        client.virtualization,
        client.system_reported_at::text AS system_reported_at,
        latest.payload -> 'uptime_secs' AS uptime_value,
        latest.observed_at::text AS uptime_observed_at
    FROM visible_clients client
    LEFT JOIN telemetry_projection_heads projection
      ON projection.client_id = client.id
    LEFT JOIN telemetry_samples latest
      ON latest.id = projection.latest_projected_sample_id
     AND latest.client_id = client.id
    WHERE client.id = ANY($1::text[])
"#;

impl Repository {
    pub(crate) async fn list_latest_telemetry_uptimes_for_clients(
        &self,
        client_ids: &[String],
    ) -> Result<Vec<TelemetryUptimeView>> {
        if client_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(LATEST_TELEMETRY_UPTIMES_SQL)
                    .bind(client_ids)
                    .fetch_all(pool)
                    .await?;
                rows.into_iter()
                    .filter_map(|row| {
                        let client_id = match row.try_get("client_id") {
                            Ok(client_id) => client_id,
                            Err(error) => return Some(Err(error.into())),
                        };
                        let observed_at = match row.try_get("observed_at") {
                            Ok(observed_at) => observed_at,
                            Err(error) => return Some(Err(error.into())),
                        };
                        let uptime_value: Option<serde_json::Value> =
                            match row.try_get("uptime_value") {
                                Ok(uptime_value) => uptime_value,
                                Err(error) => return Some(Err(error.into())),
                            };
                        telemetry_uptime_from_projected_value(client_id, observed_at, uptime_value)
                            .map(Ok)
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn monitoring_system_information_for_clients(
        &self,
        client_ids: &[String],
    ) -> Result<HashMap<String, SystemInformationView>> {
        if client_ids.is_empty() {
            return Ok(HashMap::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(MONITORING_SYSTEM_INFORMATION_SQL)
                    .bind(client_ids)
                    .fetch_all(pool)
                    .await?;
                let mut views = HashMap::with_capacity(rows.len());
                for row in rows {
                    let client_id: String = row.try_get("client_id")?;
                    let uptime_value: Option<serde_json::Value> = row.try_get("uptime_value")?;
                    let uptime_secs = uptime_value.as_ref().and_then(serde_json::Value::as_u64);
                    let uptime_observed_at: Option<String> = row.try_get("uptime_observed_at")?;
                    if let Some(view) = system_information_view(
                        row.try_get::<Option<String>, _>("os_release")?.as_deref(),
                        row.try_get::<Option<String>, _>("arch")?.as_deref(),
                        row.try_get::<Option<String>, _>("cpu_model")?.as_deref(),
                        row.try_get::<Option<String>, _>("kernel_release")?
                            .as_deref(),
                        row.try_get::<Option<String>, _>("virtualization")?
                            .as_deref(),
                        row.try_get("system_reported_at")?,
                        uptime_secs,
                        uptime_secs.and(uptime_observed_at),
                    ) {
                        views.insert(client_id, view);
                    }
                }
                Ok(views)
            }
        }
    }

    pub(crate) async fn list_ping_targets(&self) -> Result<Vec<PingTargetView>> {
        let Self::Postgres(pool) = self;
        let records = sqlx::query(
            r#"
            SELECT target.id, target.name, target.host, target.probe_kind, target.port,
                target.enabled, target.selector_expression, target.generation,
                target.created_by, target.created_at::text AS created_at,
                target.updated_at::text AS updated_at,
                display.display_order, display.display_color
            FROM ping_targets target
            LEFT JOIN ping_target_display display ON display.target_id = target.id
            ORDER BY display.display_order NULLS LAST, lower(target.name), target.id
            "#,
        )
        .fetch_all(pool)
        .await?;
        let assignments = self.list_ping_target_assignment_records(None).await?;
        let mut assigned = HashMap::<Uuid, Vec<String>>::new();
        let mut primary = HashMap::<Uuid, usize>::new();
        for assignment in assignments {
            assigned
                .entry(assignment.target_id)
                .or_default()
                .push(assignment.client_id);
            if assignment.is_primary {
                *primary.entry(assignment.target_id).or_default() += 1;
            }
        }
        for client_ids in assigned.values_mut() {
            client_ids.sort();
            client_ids.dedup();
        }
        records
            .into_iter()
            .map(|row| {
                let record = ping_target_record_from_row_ref(&row)?;
                let mut view = ping_target_view(&record, &assigned, &primary);
                view.display_order = row.try_get("display_order")?;
                view.display_color =
                    resolved_ping_target_color(record.id, row.try_get("display_color")?);
                Ok(view)
            })
            .collect()
    }

    pub(crate) async fn update_ping_target_display(
        &self,
        request: &UpdatePingTargetDisplayRequest,
        operator: &AuthContext,
    ) -> Result<Vec<PingTargetDisplayView>> {
        let mut requested = HashMap::new();
        for target in &request.targets {
            let color = normalize_ping_target_color(&target.color)?;
            if requested.insert(target.target_id, color).is_some() {
                bail!("ping_target_display_duplicate");
            }
        }
        let Self::Postgres(pool) = self;
        let mut tx = pool.begin().await?;
        // Presentation writers share their own lock, independent of probe lifecycles.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind("vpsman:ping-target-display")
            .execute(&mut *tx)
            .await?;
        let rows = sqlx::query(
            r#"
            SELECT target.id, display.display_color
            FROM ping_targets target
            LEFT JOIN ping_target_display display ON display.target_id = target.id
            ORDER BY display.display_order NULLS LAST, lower(target.name), target.id
            "#,
        )
        .fetch_all(&mut *tx)
        .await?;
        let current = rows
            .into_iter()
            .map(|row| {
                Ok((
                    row.try_get::<Uuid, _>("id")?,
                    row.try_get::<Option<String>, _>("display_color")?,
                ))
            })
            .collect::<Result<Vec<_>>>()?;
        let current_ids: HashSet<Uuid> = current.iter().map(|(id, _)| *id).collect();
        if requested.keys().any(|id| !current_ids.contains(id)) {
            bail!("ping_target_display_unknown");
        }
        let mut ordered: Vec<(Uuid, Option<String>)> = request
            .targets
            .iter()
            .map(|target| (target.target_id, Some(requested[&target.target_id].clone())))
            .collect();
        ordered.extend(
            current
                .into_iter()
                .filter(|(id, _)| !requested.contains_key(id)),
        );
        let ids: Vec<Uuid> = ordered.iter().map(|(id, _)| *id).collect();
        let orders: Vec<i64> = (0..ordered.len()).map(|index| index as i64).collect();
        let colors: Vec<Option<String>> = ordered.iter().map(|(_, color)| color.clone()).collect();
        let write = sqlx::query(
            r#"
            INSERT INTO ping_target_display (target_id, display_order, display_color)
            SELECT input.target_id, input.display_order, input.display_color
            FROM unnest($1::uuid[], $2::bigint[], $3::text[])
                AS input(target_id, display_order, display_color)
            ON CONFLICT (target_id) DO UPDATE SET
                display_order = EXCLUDED.display_order,
                display_color = EXCLUDED.display_color
            WHERE (ping_target_display.display_order, ping_target_display.display_color)
                IS DISTINCT FROM (EXCLUDED.display_order, EXCLUDED.display_color)
            "#,
        )
        .bind(&ids)
        .bind(&orders)
        .bind(&colors)
        .execute(&mut *tx)
        .await;
        if let Err(error) = write {
            if error
                .as_database_error()
                .is_some_and(|error| error.code().as_deref() == Some("23503"))
            {
                bail!("ping_target_display_stale");
            }
            return Err(error.into());
        }
        insert_monitoring_audit(
            &mut tx,
            Some(operator.operator.id),
            "ping_target.display_updated",
            "ping_targets:display",
            base_monitoring_audit_metadata(operator, serde_json::json!({"target_ids": ids})),
        )
        .await?;
        tx.commit().await?;
        Ok(ordered
            .into_iter()
            .enumerate()
            .map(|(index, (target_id, color))| PingTargetDisplayView {
                target_id,
                display_order: Some(index as i64),
                display_color: resolved_ping_target_color(target_id, color),
            })
            .collect())
    }

    pub(crate) async fn get_ping_target_detail(
        &self,
        target_id: Uuid,
    ) -> Result<Option<PingTargetDetailView>> {
        let Self::Postgres(pool) = self;
        let mut connection = pool.acquire().await?;
        postgres_ping_target_detail(&mut connection, target_id).await
    }

    pub(crate) async fn ping_target_record(
        &self,
        target_id: Uuid,
    ) -> Result<Option<PingTargetRecord>> {
        Ok(self
            .ping_target_records_by_ids(&[target_id])
            .await?
            .into_iter()
            .next())
    }

    pub(crate) async fn ping_target_records_by_ids(
        &self,
        target_ids: &[Uuid],
    ) -> Result<Vec<PingTargetRecord>> {
        if target_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        id, name, host, probe_kind, port, enabled,
                        selector_expression, generation, created_by, updated_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at
                    FROM ping_targets
                    WHERE id = ANY($1::uuid[])
                    ORDER BY lower(name), id
                    "#,
                )
                .bind(target_ids)
                .fetch_all(pool)
                .await?;
                rows.into_iter().map(ping_target_record_from_row).collect()
            }
        }
    }

    pub(crate) async fn list_ping_target_assignment_records(
        &self,
        target_id: Option<Uuid>,
    ) -> Result<Vec<PingTargetAssignmentRecord>> {
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        target_id,
                        client_id,
                        is_primary
                    FROM ping_target_assignments assignment
                    JOIN visible_clients client ON client.id = assignment.client_id
                    WHERE $1::UUID IS NULL OR assignment.target_id = $1
                    ORDER BY assignment.target_id, assignment.client_id
                    "#,
                )
                .bind(target_id)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| {
                        Ok(PingTargetAssignmentRecord {
                            target_id: row.try_get("target_id")?,
                            client_id: row.try_get("client_id")?,
                            is_primary: row.try_get("is_primary")?,
                        })
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn list_ping_target_assignment_records_for_targets(
        &self,
        target_ids: &[Uuid],
    ) -> Result<Vec<PingTargetAssignmentRecord>> {
        if target_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        assignment.target_id,
                        assignment.client_id,
                        assignment.is_primary
                    FROM ping_target_assignments assignment
                    JOIN visible_clients client ON client.id = assignment.client_id
                    WHERE assignment.target_id = ANY($1::uuid[])
                    ORDER BY assignment.target_id, assignment.client_id
                    "#,
                )
                .bind(target_ids)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| {
                        Ok(PingTargetAssignmentRecord {
                            target_id: row.try_get("target_id")?,
                            client_id: row.try_get("client_id")?,
                            is_primary: row.try_get("is_primary")?,
                        })
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn upsert_ping_target(
        &self,
        record: PingTargetRecord,
        target_client_ids: &[String],
        expected: Option<&PingTargetAssignmentReplacement>,
        operator: &AuthContext,
        action: &str,
    ) -> Result<PingTargetDetailView> {
        let target_ids = normalized_client_ids(target_client_ids);
        if action == "ping_target.updated" && expected.is_none() {
            bail!("ping_target_update_stale");
        }
        if expected.is_some_and(|expected| {
            expected.expected_target.id != record.id
                || normalized_client_ids(&expected.next_client_ids) != target_ids
        }) {
            bail!("ping_target_update_stale");
        }
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_ping_clients(&mut tx, &[record.id], &target_ids).await?;
                let locked_targets = lock_postgres_ping_targets(&mut tx, &[record.id]).await?;
                if action == "ping_target.updated" && locked_targets.len() != 1 {
                    bail!("ping_target_not_found");
                }
                if let Some(expected) = expected {
                    let Some(stored) = locked_targets
                        .iter()
                        .find(|stored| stored.id == expected.expected_target.id)
                    else {
                        bail!("ping_target_update_stale");
                    };
                    let current_assignments = sqlx::query_scalar::<_, String>(
                        r#"
                        SELECT assignment.client_id
                        FROM ping_target_assignments assignment
                        JOIN visible_clients client ON client.id = assignment.client_id
                        WHERE assignment.target_id = $1
                        ORDER BY assignment.client_id
                        FOR UPDATE OF assignment
                        "#,
                    )
                    .bind(record.id)
                    .fetch_all(&mut *tx)
                    .await?;
                    if !same_ping_target_revision(stored, &expected.expected_target)
                        || normalized_client_ids(&current_assignments)
                            != normalized_client_ids(&expected.expected_client_ids)
                    {
                        bail!("ping_target_update_stale");
                    }
                }
                let generation_changed = locked_targets
                    .iter()
                    .any(|stored| stored.id == record.id && stored.generation != record.generation);
                sqlx::query(
                    r#"
                    INSERT INTO ping_targets (
                        id, name, host, probe_kind, port, enabled,
                        selector_expression, generation, created_by, updated_by,
                        created_at, updated_at
                    ) VALUES (
                        $1, $2, $3, $4, $5, $6, $7, $8, $9, $9,
                        to_timestamp($10::double precision), now()
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        name = EXCLUDED.name,
                        host = EXCLUDED.host,
                        probe_kind = EXCLUDED.probe_kind,
                        port = EXCLUDED.port,
                        enabled = EXCLUDED.enabled,
                        selector_expression = EXCLUDED.selector_expression,
                        generation = EXCLUDED.generation,
                        updated_by = EXCLUDED.updated_by,
                        updated_at = now()
                    "#,
                )
                .bind(record.id)
                .bind(&record.name)
                .bind(&record.host)
                .bind(&record.probe_kind)
                .bind(record.port)
                .bind(record.enabled)
                .bind(&record.selector_expression)
                .bind(record.generation)
                .bind(operator.operator.id)
                .bind(required_timestamp_f64(&record.created_at)?)
                .execute(&mut *tx)
                .await?;
                let removed_assignments =
                    replace_postgres_ping_assignments(&mut tx, record.id, &target_ids).await?;
                ensure_postgres_ping_capacity(&mut tx).await?;
                if generation_changed || removed_assignments > 0 {
                    notify_ping_topology_changed_in_tx(&mut tx).await?;
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    action,
                    &format!("ping_target:{}", record.id),
                    ping_target_audit_metadata(&record, &target_ids, operator),
                )
                .await?;
                let persisted = postgres_ping_target_detail(&mut tx, record.id)
                    .await?
                    .context("persisted ping target missing")?;
                tx.commit().await?;
                Ok(persisted)
            }
        }
    }

    pub(crate) async fn make_primary_ping_target(
        &self,
        target_id: Uuid,
        client_ids: &[String],
        operator: &AuthContext,
    ) -> Result<PingTargetDetailView> {
        let client_ids = normalized_client_ids(client_ids);
        if client_ids.is_empty() {
            bail!("ping_primary_clients_required");
        }
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_ping_clients(&mut tx, &[target_id], &client_ids).await?;
                if lock_postgres_ping_targets(&mut tx, &[target_id])
                    .await?
                    .len()
                    != 1
                {
                    bail!("ping_target_not_found");
                }
                let assigned_count: i64 = sqlx::query_scalar(
                    r#"
                    SELECT count(*)
                    FROM ping_target_assignments assignment
                    JOIN visible_clients client ON client.id = assignment.client_id
                    WHERE assignment.target_id = $1
                      AND assignment.client_id = ANY($2::TEXT[])
                    "#,
                )
                .bind(target_id)
                .bind(&client_ids)
                .fetch_one(&mut *tx)
                .await?;
                if assigned_count != client_ids.len() as i64 {
                    bail!("ping_primary_assignment_required");
                }
                sqlx::query(
                    "UPDATE ping_target_assignments SET is_primary = FALSE WHERE client_id = ANY($1::TEXT[])",
                )
                .bind(&client_ids)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    r#"
                    UPDATE ping_target_assignments
                    SET is_primary = TRUE
                    WHERE target_id = $1 AND client_id = ANY($2::TEXT[])
                    "#,
                )
                .bind(target_id)
                .bind(&client_ids)
                .execute(&mut *tx)
                .await?;
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "ping_target.primary_updated",
                    &format!("ping_target:{target_id}"),
                    base_monitoring_audit_metadata(
                        operator,
                        serde_json::json!({"target_id": target_id, "client_ids": client_ids}),
                    ),
                )
                .await?;
                let persisted = postgres_ping_target_detail(&mut tx, target_id)
                    .await?
                    .context("ping_target_not_found")?;
                tx.commit().await?;
                Ok(persisted)
            }
        }
    }

    pub(crate) async fn replace_ping_target_assignments_bulk(
        &self,
        replacements: &[PingTargetAssignmentReplacement],
        operator: &AuthContext,
    ) -> Result<Vec<String>> {
        if replacements.is_empty() {
            bail!("ping_target_selection_required");
        }
        let target_ids = replacements
            .iter()
            .map(|replacement| replacement.expected_target.id)
            .collect::<BTreeSet<_>>();
        if target_ids.len() != replacements.len() {
            bail!("ping_target_selection_invalid");
        }
        let changed_target_ids = replacements
            .iter()
            .filter(|replacement| {
                normalized_client_ids(&replacement.expected_client_ids)
                    != normalized_client_ids(&replacement.next_client_ids)
            })
            .map(|replacement| replacement.expected_target.id)
            .collect::<BTreeSet<_>>();
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let target_ids = target_ids.iter().copied().collect::<Vec<_>>();
                let proposed_client_ids = replacements
                    .iter()
                    .flat_map(|replacement| normalized_client_ids(&replacement.next_client_ids))
                    .collect::<Vec<_>>();
                lock_postgres_ping_clients(&mut tx, &target_ids, &proposed_client_ids).await?;
                let locked_targets = lock_postgres_ping_targets(&mut tx, &target_ids).await?;
                if locked_targets.len() != target_ids.len() {
                    bail!("ping_target_preview_stale");
                }
                for replacement in replacements {
                    let Some(stored) = locked_targets
                        .iter()
                        .find(|target| target.id == replacement.expected_target.id)
                    else {
                        bail!("ping_target_preview_stale");
                    };
                    if !same_ping_target_revision(stored, &replacement.expected_target) {
                        bail!("ping_target_preview_stale");
                    }
                }
                let current_rows = sqlx::query(
                    r#"
                    SELECT assignment.target_id, assignment.client_id
                    FROM ping_target_assignments assignment
                    JOIN visible_clients client ON client.id = assignment.client_id
                    WHERE assignment.target_id = ANY($1::UUID[])
                    ORDER BY assignment.target_id, assignment.client_id
                    FOR UPDATE OF assignment
                    "#,
                )
                .bind(&target_ids)
                .fetch_all(&mut *tx)
                .await?;
                let mut current_by_target = HashMap::<Uuid, BTreeSet<String>>::new();
                for row in current_rows {
                    current_by_target
                        .entry(row.try_get("target_id")?)
                        .or_default()
                        .insert(row.try_get("client_id")?);
                }
                for replacement in replacements {
                    let current = current_by_target
                        .remove(&replacement.expected_target.id)
                        .unwrap_or_default();
                    if current
                        != normalized_client_ids(&replacement.expected_client_ids)
                            .into_iter()
                            .collect()
                    {
                        bail!("ping_target_preview_stale");
                    }
                }
                let removed_assignments =
                    replace_postgres_ping_assignments_bulk(&mut tx, replacements).await?;
                if !changed_target_ids.is_empty() {
                    sqlx::query(
                        "UPDATE ping_targets SET updated_by = $2, updated_at = now() WHERE id = ANY($1::UUID[])",
                    )
                    .bind(changed_target_ids.iter().copied().collect::<Vec<_>>())
                    .bind(operator.operator.id)
                    .execute(&mut *tx)
                    .await?;
                }
                ensure_postgres_ping_capacity(&mut tx).await?;
                if removed_assignments > 0 {
                    notify_ping_topology_changed_in_tx(&mut tx).await?;
                }
                let affected = changed_ping_assignment_clients(replacements);
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "ping_target.targets_bulk_updated",
                    "ping_targets:bulk",
                    base_monitoring_audit_metadata(
                        operator,
                        serde_json::json!({
                            "target_ids": target_ids,
                            "client_ids": &affected,
                        }),
                    ),
                )
                .await?;
                tx.commit().await?;
                Ok(affected)
            }
        }
    }

    pub(crate) async fn delete_ping_target(
        &self,
        target_id: Uuid,
        operator: &AuthContext,
    ) -> Result<Vec<String>> {
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let affected = lock_postgres_ping_clients(&mut tx, &[target_id], &[]).await?;
                if lock_postgres_ping_targets(&mut tx, &[target_id])
                    .await?
                    .len()
                    != 1
                {
                    bail!("ping_target_not_found");
                }
                let result = sqlx::query("DELETE FROM ping_targets WHERE id = $1")
                    .bind(target_id)
                    .execute(&mut *tx)
                    .await?;
                if result.rows_affected() == 0 {
                    bail!("ping_target_not_found");
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "ping_target.deleted",
                    &format!("ping_target:{target_id}"),
                    base_monitoring_audit_metadata(
                        operator,
                        serde_json::json!({"target_id": target_id, "client_ids": &affected}),
                    ),
                )
                .await?;
                tx.commit().await?;
                Ok(affected)
            }
        }
    }

    pub(crate) async fn mutate_ping_targets_bulk(
        &self,
        target_ids: &[Uuid],
        action: &str,
        operator: &AuthContext,
    ) -> Result<Vec<String>> {
        let target_ids = target_ids.iter().copied().collect::<BTreeSet<_>>();
        if target_ids.is_empty() {
            bail!("ping_target_selection_required");
        }
        if !matches!(action, "enable" | "disable" | "delete") {
            bail!("ping_target_lifecycle_action_invalid");
        }
        let audit_action = format!("ping_target.bulk_{action}d");
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let ids = target_ids.iter().copied().collect::<Vec<_>>();
                let affected = lock_postgres_ping_clients(&mut tx, &ids, &[]).await?;
                let locked = lock_postgres_ping_targets(&mut tx, &ids).await?;
                if locked.len() != ids.len() {
                    bail!("ping_target_not_found");
                }
                let topology_invalidations = match action {
                    "enable" | "disable" => {
                        let result = sqlx::query(
                            "UPDATE ping_targets SET enabled = $2, generation = generation + 1, updated_by = $3, updated_at = now() WHERE id = ANY($1::UUID[]) AND enabled IS DISTINCT FROM $2",
                        )
                        .bind(&ids)
                        .bind(action == "enable")
                        .bind(operator.operator.id)
                        .execute(&mut *tx)
                        .await?;
                        ensure_postgres_ping_capacity(&mut tx).await?;
                        result.rows_affected()
                    }
                    "delete" => {
                        sqlx::query("DELETE FROM ping_targets WHERE id = ANY($1::UUID[])")
                            .bind(&ids)
                            .execute(&mut *tx)
                            .await?;
                        // Series, current, facts, and rollups are all owned by
                        // the target's ON DELETE CASCADE, so no retained orphan
                        // frontier is created for the worker.
                        0
                    }
                    _ => unreachable!(),
                };
                if topology_invalidations > 0 {
                    notify_ping_topology_changed_in_tx(&mut tx).await?;
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    &audit_action,
                    "ping_targets:bulk",
                    base_monitoring_audit_metadata(
                        operator,
                        serde_json::json!({
                            "action": action,
                            "target_ids": &target_ids,
                            "client_ids": &affected,
                        }),
                    ),
                )
                .await?;
                tx.commit().await?;
                Ok(affected)
            }
        }
    }

    #[cfg(test)]
    pub(crate) async fn ping_targets_for_client(
        &self,
        client_id: &str,
    ) -> Result<Vec<AgentPingTarget>> {
        Ok(self
            .ping_targets_for_clients(&[client_id])
            .await?
            .remove(client_id)
            .unwrap_or_default())
    }

    /// What each server has to probe, with one read for all of them. A server
    /// without a target is left out.
    pub(crate) async fn ping_targets_for_clients(
        &self,
        client_ids: &[&str],
    ) -> Result<HashMap<String, Vec<AgentPingTarget>>> {
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            SELECT
                assignment.client_id, target.id, target.name, target.host,
                target.probe_kind, target.port, target.enabled,
                target.selector_expression, target.generation, target.created_by,
                target.created_at::text AS created_at, target.updated_at::text AS updated_at
            FROM ping_target_assignments assignment
            JOIN visible_clients client ON client.id = assignment.client_id
            JOIN ping_targets target ON target.id = assignment.target_id
            WHERE assignment.client_id = ANY($1::text[]) AND target.enabled
            "#,
        )
        .bind(client_ids)
        .fetch_all(pool)
        .await?;
        let mut assigned = rows
            .into_iter()
            .map(|row| Ok((row.try_get("client_id")?, ping_target_record_from_row(row)?)))
            .collect::<Result<Vec<(String, PingTargetRecord)>>>()?;
        assigned.sort_by_cached_key(|(_, target)| (target.name.to_lowercase(), target.id));
        let mut targets = HashMap::<String, Vec<AgentPingTarget>>::new();
        for (client_id, target) in assigned {
            targets.entry(client_id).or_default().push(AgentPingTarget {
                id: target.id.to_string(),
                generation: target.generation.max(1) as u64,
                name: target.name,
                host: target.host,
                kind: match target.probe_kind.as_str() {
                    "icmp" => AgentPingProbeKind::Icmp,
                    "tcp" => AgentPingProbeKind::Tcp,
                    _ => bail!("persisted_ping_target_kind_invalid"),
                },
                port: target.port.map(|port| port as u16),
            });
        }
        Ok(targets)
    }

    pub(crate) async fn current_primary_ping_for_clients(
        &self,
        client_ids: &[String],
    ) -> Result<Vec<(String, CurrentPingView)>> {
        self.current_ping_for_clients(client_ids, true).await
    }

    pub(crate) async fn current_ping_targets_for_client(
        &self,
        client_id: &str,
    ) -> Result<Vec<CurrentPingView>> {
        let client_ids = vec![client_id.to_string()];
        Ok(self
            .current_ping_for_clients(&client_ids, false)
            .await?
            .into_iter()
            .map(|(_, ping)| ping)
            .collect())
    }

    async fn current_ping_for_clients(
        &self,
        client_ids: &[String],
        primary_only: bool,
    ) -> Result<Vec<(String, CurrentPingView)>> {
        if client_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        a.client_id,
                        t.id AS target_id,
                        t.name AS target_name,
                        display.display_order,
                        display.display_color,
                        t.enabled,
                        t.generation,
                        current.latest_status,
                        current.latency_avg_ms,
                        current.rolling_loss_ratio AS loss_ratio_avg,
                        current.rolling_loss_ratio,
                        current.latest_reason,
                        current.latest_checked_at::text AS latest_checked_at
                    FROM ping_target_assignments a
                    JOIN ping_targets t ON t.id = a.target_id
                    LEFT JOIN ping_target_display display ON display.target_id = t.id
                    LEFT JOIN telemetry_ping_series series
                      ON series.client_id = a.client_id
                     AND series.target_id = a.target_id
                     AND series.generation = t.generation
                    LEFT JOIN telemetry_ping_current current ON current.series_id = series.id
                    WHERE a.client_id = ANY($1::TEXT[])
                      AND (NOT $2::BOOLEAN OR a.is_primary)
                    ORDER BY a.client_id, display.display_order NULLS LAST, lower(t.name), t.id
                    "#,
                )
                .bind(client_ids)
                .bind(primary_only)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| {
                        let target_id = row.try_get("target_id")?;
                        let enabled: bool = row.try_get("enabled")?;
                        let latest_status = row.try_get::<Option<String>, _>("latest_status")?;
                        let latest_loss_ratio = row.try_get::<Option<f64>, _>("loss_ratio_avg")?;
                        let rolling_loss_ratio = row
                            .try_get::<Option<f64>, _>("rolling_loss_ratio")?
                            .or(latest_loss_ratio);
                        let status = latest_status.as_deref().map(|latest_status| {
                            current_ping_status(latest_status, rolling_loss_ratio)
                        });
                        let state = if !enabled {
                            "disabled".to_string()
                        } else {
                            status.clone().unwrap_or_else(|| "pending".to_string())
                        };
                        Ok((
                            row.try_get("client_id")?,
                            CurrentPingView {
                                target_id,
                                target_name: row.try_get("target_name")?,
                                display_order: row.try_get("display_order")?,
                                display_color: resolved_ping_target_color(
                                    target_id,
                                    row.try_get("display_color")?,
                                ),
                                enabled,
                                generation: row.try_get("generation")?,
                                state,
                                status,
                                latency_avg_ms: row.try_get("latency_avg_ms")?,
                                loss_ratio: rolling_loss_ratio,
                                reason: row.try_get("latest_reason")?,
                                checked_at: row.try_get("latest_checked_at")?,
                            },
                        ))
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn list_ping_rollups(
        &self,
        client_id: &str,
        start_unix: Option<u64>,
        end_unix: Option<u64>,
        points_per_target: i64,
        step_secs: i32,
    ) -> Result<Vec<PingRollupView>> {
        let points_per_target = points_per_target.clamp(2, 1_440) as usize;
        let step_secs = step_secs.max(60);
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    WITH scoped_series AS MATERIALIZED (
                        SELECT
                            series.id AS series_id,
                            series.client_id,
                            series.target_id,
                            t.name AS target_name,
                            a.is_primary,
                            series.generation
                        FROM telemetry_ping_series series
                        JOIN ping_targets t
                          ON t.id = series.target_id
                         AND t.generation = series.generation
                        JOIN ping_target_assignments a
                          ON a.target_id = series.target_id
                         AND a.client_id = series.client_id
                        WHERE series.client_id = $1
                    ), physical AS MATERIALIZED (
                        SELECT
                            series.series_id,
                            series.client_id,
                            series.target_id,
                            series.target_name,
                            series.is_primary,
                            series.generation,
                            extract(epoch FROM p.bucket_start)::bigint AS source_start,
                            p.bucket_secs,
                            p.sample_count,
                            p.success_count,
                            p.latency_sum_ms,
                            p.latency_avg_ms,
                            p.latency_min_ms,
                            p.latency_max_ms,
                            p.loss_ratio_avg,
                            p.loss_ratio_sum,
                            p.loss_ratio_max,
                            p.latest_status,
                            p.latest_reason,
                            p.latest_checked_at
                        FROM telemetry_ping_points_source(
                            ARRAY(SELECT series_id FROM scoped_series),
                            -- The schema's largest physical tier is 86,400s.
                            -- Keep every overlapping coarse bucket, while
                            -- exposing a lower bound to the retained index.
                            to_timestamp($2::DOUBLE PRECISION)
                                - make_interval(secs => 86400),
                            to_timestamp($3::DOUBLE PRECISION),
                            NULL::INTEGER
                        ) p
                        JOIN scoped_series series ON series.series_id = p.series_id
                        WHERE
                            p.bucket_secs >= 60
                            AND p.bucket_secs % 60 = 0
                            -- Keep the range predicates visible to generic
                            -- plans.  Infinity preserves the historical
                            -- None/None contract without an OR branch (and
                            -- therefore without forcing a broad filter).
                            AND p.bucket_start
                                + make_interval(secs => p.bucket_secs)
                                    > COALESCE(
                                        to_timestamp($2::double precision),
                                        '-infinity'::timestamptz
                                    )
                            AND p.bucket_start <= COALESCE(
                                to_timestamp($3::double precision),
                                'infinity'::timestamptz
                            )
                    ), coverage AS MATERIALIZED (
                        SELECT
                            series_id,
                            bucket_secs,
                            range_agg(int8range(
                                source_start,
                                source_start + bucket_secs::bigint,
                                '[)'
                            )) AS covered_spans
                        FROM physical
                        GROUP BY series_id, bucket_secs
                    ), candidates AS (
                        SELECT row.*
                        FROM physical row
                        WHERE NOT EXISTS (
                            SELECT 1 FROM coverage coarser
                            WHERE coarser.series_id = row.series_id
                              AND coarser.bucket_secs > row.bucket_secs
                              AND coarser.covered_spans && int8range(
                                    row.source_start,
                                    row.source_start + row.bucket_secs::bigint,
                                    '[)'
                              )
                        )
                    ), selected AS (
                        SELECT
                            client_id,
                            target_id,
                            target_name,
                            is_primary,
                            generation,
                            to_timestamp(
                                floor(
                                    source_start::double precision
                                        / GREATEST($4, bucket_secs)::double precision
                                )::bigint * GREATEST($4, bucket_secs)
                            ) AS chart_bucket_start,
                            GREATEST($4, bucket_secs)::integer AS chart_bucket_secs,
                            sample_count,
                            success_count,
                            latency_sum_ms,
                            latency_avg_ms,
                            latency_min_ms,
                            latency_max_ms,
                            loss_ratio_avg,
                            loss_ratio_sum,
                            loss_ratio_max,
                            latest_status,
                            latest_reason,
                            latest_checked_at
                        FROM candidates
                    ), bucketed AS (
                        SELECT
                            client_id,
                            target_id,
                            target_name,
                            bool_or(is_primary) AS is_primary,
                            generation,
                            chart_bucket_start,
                            chart_bucket_secs AS bucket_secs,
                            LEAST(sum(sample_count)::bigint, 2147483647)::integer AS sample_count,
                            LEAST(sum(success_count)::bigint, 2147483647)::integer AS success_count,
                            sum(latency_sum_ms)
                                / NULLIF(sum(success_count)::double precision, 0)
                                AS latency_avg_ms,
                            min(latency_min_ms)::double precision AS latency_min_ms,
                            max(latency_max_ms)::double precision AS latency_max_ms,
                            sum(loss_ratio_sum)
                                / NULLIF(sum(sample_count)::double precision, 0)
                                AS loss_ratio_avg,
                            max(loss_ratio_max)::double precision AS loss_ratio_max,
                            (array_agg(latest_status ORDER BY latest_checked_at DESC))[1]
                                AS latest_status,
                            (array_agg(latest_reason ORDER BY latest_checked_at DESC))[1]
                                AS latest_reason,
                            max(latest_checked_at) AS latest_checked_at
                        FROM selected
                        GROUP BY
                            client_id, target_id, target_name, generation, chart_bucket_start,
                            chart_bucket_secs
                    ), ranked AS (
                        SELECT
                            bucketed.*,
                            row_number() OVER (
                                PARTITION BY client_id, target_id, generation
                                ORDER BY chart_bucket_start DESC
                            ) AS point_rank
                        FROM bucketed
                    )
                    SELECT
                        client_id,
                        target_id,
                        target_name,
                        is_primary,
                        generation,
                        chart_bucket_start::text AS bucket_start,
                        bucket_secs,
                        sample_count,
                        success_count,
                        latency_avg_ms,
                        latency_min_ms,
                        latency_max_ms,
                        COALESCE(loss_ratio_avg, 0) AS loss_ratio_avg,
                        COALESCE(loss_ratio_max, 0) AS loss_ratio_max,
                        latest_status,
                        latest_reason,
                        latest_checked_at::text AS latest_checked_at
                    FROM ranked
                    WHERE point_rank <= $5
                    ORDER BY chart_bucket_start ASC, lower(target_name), target_id, generation
                    LIMIT 50000
                    "#,
                )
                .bind(client_id)
                .bind(start_unix.map(|value| value as i64))
                .bind(end_unix.map(|value| value as i64))
                .bind(step_secs)
                .bind(points_per_target as i64)
                .fetch_all(pool)
                .await?;
                rows.into_iter().map(ping_rollup_from_row).collect()
            }
        }
    }

    pub(crate) async fn list_raw_primary_ping_results_for_clients(
        &self,
        client_ids: &[String],
        start_unix: u64,
        end_unix: u64,
        points_per_client: i64,
        step_secs: i32,
    ) -> Result<Vec<PingRollupView>> {
        if client_ids.is_empty() || start_unix > end_unix {
            return Ok(Vec::new());
        }
        let points_per_client = points_per_client.clamp(2, 1_440) as usize;
        let step_secs = step_secs.max(60);
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
                WITH scoped_series AS MATERIALIZED (
                    SELECT
                        series.client_id,
                        series.id AS series_id,
                        target.id AS target_id,
                        target.name AS target_name,
                        target.generation
                    FROM telemetry_ping_series series
                    JOIN ping_targets target
                      ON target.id = series.target_id
                     AND target.generation = series.generation
                    JOIN ping_target_assignments assignment
                      ON assignment.target_id = target.id
                     AND assignment.client_id = series.client_id
                     AND assignment.is_primary
                    WHERE series.client_id = ANY($1::TEXT[])
                ), accepted AS (
                    SELECT
                        series.client_id,
                        series.target_id,
                        series.target_name,
                        series.generation,
                        extract(epoch FROM point.bucket_start)::BIGINT
                            AS source_start,
                        point.sample_count,
                        point.success_count,
                        point.latency_sum_ms,
                        point.latency_min_ms,
                        point.latency_max_ms,
                        point.loss_ratio_sum,
                        point.loss_ratio_max,
                        point.latest_status,
                        point.latest_reason,
                        point.latest_checked_at
                    FROM scoped_series series
                    JOIN telemetry_ping_points_source(
                        ARRAY(SELECT series_id FROM scoped_series),
                        to_timestamp($2::DOUBLE PRECISION) - interval '1 minute',
                        to_timestamp($3::DOUBLE PRECISION),
                        60
                    ) point
                      ON point.series_id = series.series_id
                    WHERE point.bucket_secs = 60
                      AND point.bucket_start
                            > to_timestamp($2::DOUBLE PRECISION) - interval '1 minute'
                      AND point.bucket_start
                            <= to_timestamp($3::DOUBLE PRECISION)
                ), bucketed AS (
                    SELECT
                        client_id,
                        target_id,
                        target_name,
                        generation,
                        (source_start / $4::BIGINT) * $4::BIGINT AS chart_epoch,
                        LEAST(sum(sample_count)::BIGINT, 2147483647)::INTEGER
                            AS sample_count,
                        LEAST(sum(success_count)::BIGINT, 2147483647)::INTEGER
                            AS success_count,
                        CASE WHEN sum(success_count) > 0 THEN
                            sum(latency_sum_ms) / sum(success_count)
                        END::DOUBLE PRECISION AS latency_avg_ms,
                        min(latency_min_ms)::double precision AS latency_min_ms,
                        max(latency_max_ms)::double precision AS latency_max_ms,
                        (sum(loss_ratio_sum) / sum(sample_count))::double precision
                            AS loss_ratio_avg,
                        max(loss_ratio_max)::double precision AS loss_ratio_max,
                        (array_agg(latest_status ORDER BY latest_checked_at DESC,
                            source_start DESC))[1] AS latest_status,
                        (array_agg(left(latest_reason, 512)
                            ORDER BY latest_checked_at DESC,
                            source_start DESC))[1] AS latest_reason,
                        max(extract(epoch FROM latest_checked_at))::bigint
                            AS latest_checked_unix
                    FROM accepted
                    GROUP BY client_id, target_id, target_name, generation, chart_epoch
                ), ranked AS (
                    SELECT
                        bucketed.*,
                        row_number() OVER (
                            PARTITION BY client_id, target_id, generation
                            ORDER BY chart_epoch DESC
                        ) AS point_rank
                    FROM bucketed
                )
                SELECT
                    client_id,
                    target_id,
                    target_name,
                    TRUE AS is_primary,
                    generation,
                    to_timestamp(chart_epoch)::text AS bucket_start,
                    $4::integer AS bucket_secs,
                    sample_count,
                    success_count,
                    latency_avg_ms,
                    latency_min_ms,
                    latency_max_ms,
                    loss_ratio_avg,
                    loss_ratio_max,
                    latest_status,
                    latest_reason,
                    to_timestamp(latest_checked_unix)::text AS latest_checked_at
                FROM ranked
                WHERE point_rank <= $5
                ORDER BY chart_epoch, client_id, lower(target_name), target_id
                LIMIT 50000
                "#,
        )
        .bind(client_ids)
        .bind(start_unix as i64)
        .bind(end_unix as i64)
        .bind(step_secs)
        .bind(points_per_client as i64)
        .fetch_all(pool)
        .await?;
        rows.into_iter().map(ping_rollup_from_row).collect()
    }

    pub(crate) async fn list_raw_ping_results(
        &self,
        client_id: &str,
        start_unix: Option<u64>,
        end_unix: Option<u64>,
        points_per_target: i64,
        step_secs: i32,
    ) -> Result<Vec<PingRollupView>> {
        let points_per_target = points_per_target.clamp(2, 1_440) as usize;
        let step_secs = step_secs.max(60);
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
                WITH scoped_series AS MATERIALIZED (
                    SELECT
                        series.client_id,
                        series.id AS series_id,
                        target.id AS target_id,
                        target.name AS target_name,
                        assignment.is_primary,
                        target.generation
                    FROM telemetry_ping_series series
                    JOIN ping_targets target
                      ON target.id = series.target_id
                     AND target.generation = series.generation
                    JOIN ping_target_assignments assignment
                      ON assignment.target_id = target.id
                     AND assignment.client_id = series.client_id
                    WHERE series.client_id = $1
                ), accepted AS (
                    SELECT
                        series.client_id,
                        series.target_id,
                        series.target_name,
                        series.is_primary,
                        series.generation,
                        extract(epoch FROM point.bucket_start)::BIGINT
                            AS source_start,
                        point.sample_count,
                        point.success_count,
                        point.latency_sum_ms,
                        point.latency_min_ms,
                        point.latency_max_ms,
                        point.loss_ratio_sum,
                        point.loss_ratio_max,
                        point.latest_status,
                        point.latest_reason,
                        point.latest_checked_at
                    FROM scoped_series series
                    JOIN telemetry_ping_points_source(
                        ARRAY(SELECT series_id FROM scoped_series),
                        to_timestamp($2::DOUBLE PRECISION) - interval '1 minute',
                        to_timestamp($3::DOUBLE PRECISION),
                        60
                    ) point
                      ON point.series_id = series.series_id
                    WHERE point.bucket_secs = 60
                      AND point.bucket_start > COALESCE(
                            to_timestamp($2::DOUBLE PRECISION),
                            '-infinity'::TIMESTAMPTZ
                          ) - interval '1 minute'
                      AND point.bucket_start <= COALESCE(
                            to_timestamp($3::DOUBLE PRECISION),
                            'infinity'::TIMESTAMPTZ
                          )
                ), bucketed AS (
                    SELECT
                        client_id,
                        target_id,
                        target_name,
                        bool_or(is_primary) AS is_primary,
                        generation,
                        (source_start / $4::BIGINT) * $4::BIGINT AS chart_epoch,
                        LEAST(sum(sample_count)::BIGINT, 2147483647)::INTEGER
                            AS sample_count,
                        LEAST(sum(success_count)::BIGINT, 2147483647)::INTEGER
                            AS success_count,
                        CASE WHEN sum(success_count) > 0 THEN
                            sum(latency_sum_ms) / sum(success_count)
                        END::DOUBLE PRECISION AS latency_avg_ms,
                        min(latency_min_ms)::DOUBLE PRECISION AS latency_min_ms,
                        max(latency_max_ms)::DOUBLE PRECISION AS latency_max_ms,
                        (sum(loss_ratio_sum) / sum(sample_count))::DOUBLE PRECISION
                            AS loss_ratio_avg,
                        max(loss_ratio_max)::DOUBLE PRECISION AS loss_ratio_max,
                        (array_agg(latest_status ORDER BY latest_checked_at DESC,
                            source_start DESC))[1] AS latest_status,
                        (array_agg(left(latest_reason, 512)
                            ORDER BY latest_checked_at DESC,
                            source_start DESC))[1] AS latest_reason,
                        max(extract(epoch FROM latest_checked_at))::BIGINT
                            AS latest_checked_unix
                    FROM accepted
                    GROUP BY client_id, target_id, target_name, generation, chart_epoch
                ), ranked AS (
                    SELECT
                        bucketed.*,
                        row_number() OVER (
                            PARTITION BY client_id, target_id, generation
                            ORDER BY chart_epoch DESC
                        ) AS point_rank
                    FROM bucketed
                )
                SELECT
                    client_id,
                    target_id,
                    target_name,
                    is_primary,
                    generation,
                    to_timestamp(chart_epoch)::text AS bucket_start,
                    $4::integer AS bucket_secs,
                    sample_count,
                    success_count,
                    latency_avg_ms,
                    latency_min_ms,
                    latency_max_ms,
                    loss_ratio_avg,
                    loss_ratio_max,
                    latest_status,
                    latest_reason,
                    to_timestamp(latest_checked_unix)::text AS latest_checked_at
                FROM ranked
                WHERE point_rank <= $5
                ORDER BY chart_epoch, lower(target_name), target_id
                LIMIT 50000
                "#,
        )
        .bind(client_id)
        .bind(start_unix.map(|value| value as i64))
        .bind(end_unix.map(|value| value as i64))
        .bind(step_secs)
        .bind(points_per_target as i64)
        .fetch_all(pool)
        .await?;
        rows.into_iter().map(ping_rollup_from_row).collect()
    }

    pub(crate) async fn list_ping_rollups_for_export(
        &self,
        client_id: Option<&str>,
        limit: i64,
    ) -> Result<Vec<PingRollupView>> {
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    WITH asked AS MATERIALIZED (
                        SELECT id, client_id, target_id, generation
                        FROM telemetry_ping_series
                        WHERE $1::TEXT IS NULL OR client_id = $1
                    ), oldest AS MATERIALIZED (
                        -- The time of the $2-th newest stored row: what is older
                        -- cannot be among the newest $2. One server is read whole.
                        SELECT CASE WHEN count(*) = $2 THEN min(newest.bucket_start) END AS at
                        FROM (
                            SELECT kept.bucket_start
                            FROM telemetry_ping_rollups kept
                            WHERE $1::TEXT IS NULL
                            ORDER BY kept.bucket_start DESC
                            LIMIT $2
                        ) newest
                    )
                    SELECT
                        series.client_id,
                        series.target_id,
                        t.name AS target_name,
                        COALESCE(a.is_primary, FALSE) AS is_primary,
                        series.generation,
                        p.bucket_start::text AS bucket_start,
                        p.bucket_secs,
                        p.sample_count,
                        p.success_count,
                        p.latency_avg_ms,
                        p.latency_min_ms,
                        p.latency_max_ms,
                        p.loss_ratio_avg,
                        p.loss_ratio_max,
                        p.latest_status,
                        p.latest_reason,
                        p.latest_checked_at::text AS latest_checked_at
                    FROM telemetry_ping_points_source(
                        ARRAY(SELECT id FROM asked), (SELECT at FROM oldest), NULL, NULL
                    ) p
                    JOIN asked series ON series.id = p.series_id
                    JOIN ping_targets t ON t.id = series.target_id
                    LEFT JOIN ping_target_assignments a
                      ON a.target_id = series.target_id AND a.client_id = series.client_id
                    ORDER BY p.bucket_start DESC, series.client_id, lower(t.name), series.target_id
                    LIMIT $2
                    "#,
                )
                .bind(client_id)
                .bind(limit.clamp(1, 50_000))
                .fetch_all(pool)
                .await?;
                rows.into_iter().map(ping_rollup_from_row).collect()
            }
        }
    }
}

fn telemetry_uptime_from_projected_value(
    client_id: String,
    observed_at: String,
    uptime_value: Option<serde_json::Value>,
) -> Option<TelemetryUptimeView> {
    let uptime_secs = uptime_value.as_ref().and_then(serde_json::Value::as_u64)?;
    Some(TelemetryUptimeView {
        client_id,
        uptime_secs,
        observed_at,
    })
}

impl Repository {
    pub(crate) async fn list_monitoring_shares(
        &self,
        status: Option<&str>,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<MonitoringShareView>> {
        let Self::Postgres(pool) = self;
        postgres_monitoring_share_views(
            pool,
            status,
            None,
            limit.clamp(1, 1_000),
            offset.clamp(0, 1_000_000),
        )
        .await
    }

    pub(crate) async fn monitoring_share_record(
        &self,
        share_id: Uuid,
    ) -> Result<Option<MonitoringShareRecord>> {
        Ok(self
            .monitoring_share_records_by_ids(&[share_id])
            .await?
            .into_iter()
            .next())
    }

    pub(crate) async fn monitoring_share_records_by_ids(
        &self,
        share_ids: &[Uuid],
    ) -> Result<Vec<MonitoringShareRecord>> {
        if share_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        s.id,
                        s.name,
                        s.token_secret,
                        s.selector_expression,
                        s.show_identity_context,
                        s.show_billing,
                        s.show_system_information,
                        s.show_resources,
                        s.show_network,
                        s.show_traffic,
                        s.show_ping,
                        s.allow_detail_history,
                        s.expires_at::text AS expires_at,
                        s.revoked_at::text AS revoked_at,
                        s.created_at::text AS created_at,
                        s.updated_at::text AS updated_at,
                        COALESCE(
                            array_agg(st.client_id ORDER BY st.client_id)
                                FILTER (WHERE st.client_id IS NOT NULL),
                            ARRAY[]::TEXT[]
                        ) AS target_client_ids,
                        COALESCE(
                            array_agg(st.public_client_key ORDER BY st.client_id)
                                FILTER (WHERE st.client_id IS NOT NULL),
                            ARRAY[]::TEXT[]
                        ) AS target_public_client_keys
                    FROM monitoring_share_links s
                    LEFT JOIN monitoring_share_targets st ON st.share_id = s.id
                    WHERE s.id = ANY($1::uuid[])
                    GROUP BY s.id
                    ORDER BY s.id
                    "#,
                )
                .bind(share_ids)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(monitoring_share_record_from_row)
                    .collect()
            }
        }
    }

    pub(crate) async fn create_monitoring_share(
        &self,
        record: MonitoringShareRecord,
        operator: &AuthContext,
    ) -> Result<MonitoringShareView> {
        validate_monitoring_share_targets(&record.targets)?;
        let target_client_ids = record.target_client_ids();
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_definitions_and_clients_in_tx(
                    &mut tx,
                    &[format!("monitoring-share:{}", record.id)],
                    &target_client_ids,
                )
                .await?;
                require_visible_postgres_clients_in_tx(
                    &mut tx,
                    &target_client_ids,
                    "monitoring_share_resolution_stale",
                )
                .await?;
                sqlx::query(
                    r#"
                    INSERT INTO monitoring_share_links (
                        id, name, token_secret, selector_expression,
                        show_identity_context, show_billing, show_system_information,
                        show_resources, show_network, show_traffic, show_ping,
                        allow_detail_history,
                        expires_at, created_by, created_at, updated_at
                    ) VALUES (
                        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                        $11, $12, to_timestamp($13::double precision), $14,
                        to_timestamp($15::double precision), now()
                    )
                    "#,
                )
                .bind(record.id)
                .bind(&record.name)
                .bind(&record.token_secret)
                .bind(&record.selector_expression)
                .bind(record.visibility.identity_context)
                .bind(record.visibility.billing)
                .bind(record.visibility.system_information)
                .bind(record.visibility.resources)
                .bind(record.visibility.network)
                .bind(record.visibility.traffic)
                .bind(record.visibility.ping)
                .bind(record.visibility.detail_history)
                .bind(required_timestamp_f64(&record.expires_at)?)
                .bind(operator.operator.id)
                .bind(required_timestamp_f64(&record.created_at)?)
                .execute(&mut *tx)
                .await?;
                let public_client_keys = record
                    .targets
                    .iter()
                    .map(|target| target.public_client_key.clone())
                    .collect::<Vec<_>>();
                sqlx::query(
                    r#"
                    INSERT INTO monitoring_share_targets (
                        share_id, client_id, public_client_key
                    )
                    SELECT $1, target.client_id, target.public_client_key
                    FROM unnest($2::TEXT[], $3::TEXT[])
                        AS target(client_id, public_client_key)
                    "#,
                )
                .bind(record.id)
                .bind(&target_client_ids)
                .bind(&public_client_keys)
                .execute(&mut *tx)
                .await?;
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "monitoring_share.created",
                    &format!("monitoring_share:{}", record.id),
                    share_operator_audit_metadata(&record, operator),
                )
                .await?;
                tx.commit().await?;
            }
        }
        Ok(monitoring_share_view(
            &record,
            Some(operator.operator.username.clone()),
        ))
    }

    pub(crate) async fn recover_monitoring_share_url(
        &self,
        share_id: Uuid,
        operator: &AuthContext,
    ) -> Result<String> {
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let row = sqlx::query(
                    r#"
                    SELECT
                        s.name,
                        s.token_secret,
                        s.expires_at::text AS expires_at,
                        s.expires_at > now() AS unexpired,
                        s.revoked_at IS NOT NULL AS revoked,
                        (
                            SELECT count(*)::bigint
                            FROM monitoring_share_targets target
                            WHERE target.share_id = s.id
                        ) AS target_count
                    FROM monitoring_share_links s
                    WHERE s.id = $1
                    FOR SHARE OF s
                    "#,
                )
                .bind(share_id)
                .fetch_optional(&mut *tx)
                .await?
                .context("monitoring_share_not_found")?;
                let unexpired: bool = row.try_get("unexpired")?;
                let revoked: bool = row.try_get("revoked")?;
                if !unexpired || revoked {
                    bail!("monitoring_share_not_active");
                }
                let token_secret: String = row.try_get("token_secret")?;
                let metadata = base_monitoring_audit_metadata(
                    operator,
                    serde_json::json!({
                        "share_id": share_id,
                        "name": row.try_get::<String, _>("name")?,
                        "target_count": row.try_get::<i64, _>("target_count")?,
                        "expires_at": row.try_get::<String, _>("expires_at")?,
                    }),
                );
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "monitoring_share.url_recovered",
                    &format!("monitoring_share:{share_id}"),
                    metadata,
                )
                .await?;
                tx.commit().await?;
                Ok(token_secret)
            }
        }
    }

    pub(crate) async fn replace_monitoring_share_targets_bulk(
        &self,
        replacements: &[MonitoringShareTargetReplacement],
        operator: &AuthContext,
    ) -> Result<Vec<MonitoringShareTargetRevisionRecord>> {
        if replacements.is_empty() {
            bail!("monitoring_share_selection_required");
        }
        let share_ids = replacements
            .iter()
            .map(|replacement| replacement.expected_share.id)
            .collect::<BTreeSet<_>>();
        if share_ids.len() != replacements.len() || share_ids.len() > 1_000 {
            bail!("monitoring_share_selection_invalid");
        }
        let proposed_client_ids = replacements
            .iter()
            .flat_map(|replacement| normalized_client_ids(&replacement.next_client_ids))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        let changed_share_ids = replacements
            .iter()
            .filter(|replacement| {
                normalized_client_ids(&replacement.expected_share.target_client_ids())
                    != normalized_client_ids(&replacement.next_client_ids)
            })
            .map(|replacement| replacement.expected_share.id)
            .collect::<BTreeSet<_>>();
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let share_definition_ids = share_ids
                    .iter()
                    .map(|id| format!("monitoring-share:{id}"))
                    .collect::<Vec<_>>();
                lock_postgres_definitions_and_clients_in_tx(
                    &mut tx,
                    &share_definition_ids,
                    &proposed_client_ids,
                )
                .await?;
                require_visible_postgres_clients_in_tx(
                    &mut tx,
                    &proposed_client_ids,
                    "monitoring_share_resolution_stale",
                )
                .await?;
                let ids = share_ids.iter().copied().collect::<Vec<_>>();
                let locked = sqlx::query(
                    r#"
                    SELECT
                        id,
                        selector_expression,
                        updated_at::text AS updated_at,
                        expires_at > now() AS unexpired,
                        revoked_at IS NOT NULL AS revoked
                    FROM monitoring_share_links
                    WHERE id = ANY($1::UUID[])
                    ORDER BY id
                    FOR UPDATE
                    "#,
                )
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?;
                if locked.len() != ids.len() {
                    bail!("monitoring_share_preview_stale");
                }
                for row in &locked {
                    let id: Uuid = row.try_get("id")?;
                    let expected = replacements
                        .iter()
                        .find(|replacement| replacement.expected_share.id == id)
                        .context("monitoring_share_preview_stale")?;
                    let selector_expression: String = row.try_get("selector_expression")?;
                    let updated_at: String = row.try_get("updated_at")?;
                    let unexpired: bool = row.try_get("unexpired")?;
                    let revoked: bool = row.try_get("revoked")?;
                    if selector_expression != expected.expected_share.selector_expression
                        || updated_at != expected.expected_share.updated_at
                        || !unexpired
                        || revoked
                    {
                        bail!("monitoring_share_preview_stale");
                    }
                }
                let target_rows = sqlx::query(
                    r#"
                    SELECT share_id, client_id, public_client_key
                    FROM monitoring_share_targets
                    WHERE share_id = ANY($1::UUID[])
                    ORDER BY share_id, client_id
                    FOR UPDATE
                    "#,
                )
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?;
                let mut current_by_share = HashMap::<Uuid, Vec<MonitoringShareTargetRecord>>::new();
                for row in target_rows {
                    current_by_share
                        .entry(row.try_get("share_id")?)
                        .or_default()
                        .push(MonitoringShareTargetRecord {
                            client_id: row.try_get("client_id")?,
                            public_client_key: row.try_get("public_client_key")?,
                        });
                }
                for replacement in replacements {
                    let current = current_by_share
                        .remove(&replacement.expected_share.id)
                        .unwrap_or_default();
                    if current != replacement.expected_share.targets {
                        bail!("monitoring_share_preview_stale");
                    }
                }
                if !changed_share_ids.is_empty() {
                    let mut target_share_ids = Vec::new();
                    let mut target_client_ids = Vec::new();
                    let mut target_public_client_keys = Vec::new();
                    for replacement in replacements.iter().filter(|replacement| {
                        changed_share_ids.contains(&replacement.expected_share.id)
                    }) {
                        let existing_keys = replacement
                            .expected_share
                            .targets
                            .iter()
                            .map(|target| {
                                (target.client_id.clone(), target.public_client_key.clone())
                            })
                            .collect::<HashMap<_, _>>();
                        let targets = normalized_client_ids(&replacement.next_client_ids)
                            .into_iter()
                            .map(|client_id| MonitoringShareTargetRecord {
                                public_client_key: existing_keys
                                    .get(&client_id)
                                    .cloned()
                                    .unwrap_or_else(generate_token),
                                client_id,
                            })
                            .collect::<Vec<_>>();
                        validate_monitoring_share_targets(&targets)?;
                        for target in targets {
                            target_share_ids.push(replacement.expected_share.id);
                            target_client_ids.push(target.client_id);
                            target_public_client_keys.push(target.public_client_key);
                        }
                    }
                    let changed_share_ids = changed_share_ids.iter().copied().collect::<Vec<_>>();
                    sqlx::query(
                        "DELETE FROM monitoring_share_targets WHERE share_id=ANY($1::uuid[])",
                    )
                    .bind(&changed_share_ids)
                    .execute(&mut *tx)
                    .await?;
                    sqlx::query(
                        r#"
                        INSERT INTO monitoring_share_targets (
                            share_id, client_id, public_client_key
                        )
                        SELECT target.share_id, target.client_id, target.public_client_key
                        FROM unnest($1::UUID[], $2::TEXT[], $3::TEXT[])
                             AS target(share_id, client_id, public_client_key)
                        "#,
                    )
                    .bind(target_share_ids)
                    .bind(target_client_ids)
                    .bind(target_public_client_keys)
                    .execute(&mut *tx)
                    .await?;
                    sqlx::query(
                        r#"
                        UPDATE monitoring_share_links
                        SET updated_at=GREATEST(
                            clock_timestamp(), updated_at + interval '1 microsecond'
                        )
                        WHERE id=ANY($1::uuid[])
                        "#,
                    )
                    .bind(&changed_share_ids)
                    .execute(&mut *tx)
                    .await?;
                    insert_monitoring_audit(
                        &mut tx,
                        Some(operator.operator.id),
                        "monitoring_share.targets_bulk_updated",
                        "monitoring_shares:bulk",
                        share_target_updates_audit_metadata(replacements, operator),
                    )
                    .await?;
                }
                let revisions = sqlx::query(
                    r#"
                    SELECT
                        s.id AS share_id,
                        s.updated_at::text AS updated_at,
                        COALESCE(
                            array_agg(target.client_id ORDER BY target.client_id)
                                FILTER (WHERE target.client_id IS NOT NULL),
                            ARRAY[]::TEXT[]
                        ) AS target_client_ids
                    FROM monitoring_share_links s
                    LEFT JOIN monitoring_share_targets target ON target.share_id = s.id
                    WHERE s.id = ANY($1::uuid[])
                    GROUP BY s.id
                    ORDER BY s.id
                    "#,
                )
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .map(|row| {
                    Ok(MonitoringShareTargetRevisionRecord {
                        share_id: row.try_get("share_id")?,
                        updated_at: row.try_get("updated_at")?,
                        target_client_ids: row.try_get("target_client_ids")?,
                    })
                })
                .collect::<Result<Vec<_>>>()?;
                anyhow::ensure!(
                    revisions.len() == ids.len(),
                    "monitoring_share_preview_stale"
                );
                tx.commit().await?;
                Ok(revisions)
            }
        }
    }

    pub(crate) async fn update_monitoring_share_definition(
        &self,
        update: MonitoringShareDefinitionUpdate,
        operator: &AuthContext,
    ) -> Result<MonitoringShareView> {
        let next_client_ids = normalized_client_ids(&update.next_client_ids);
        anyhow::ensure!(
            next_client_ids.len() <= 1_000,
            "monitoring_share_target_count_too_large"
        );
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_definitions_and_clients_in_tx(
                    &mut tx,
                    &[format!("monitoring-share:{}", update.expected_share.id)],
                    &next_client_ids,
                )
                .await?;
                require_visible_postgres_clients_in_tx(
                    &mut tx,
                    &next_client_ids,
                    "monitoring_share_resolution_stale",
                )
                .await?;
                let locked = sqlx::query(
                    r#"
                    SELECT
                        updated_at::text AS updated_at,
                        expires_at > now() AS unexpired,
                        revoked_at IS NOT NULL AS revoked
                    FROM monitoring_share_links
                    WHERE id = $1
                    FOR UPDATE
                    "#,
                )
                .bind(update.expected_share.id)
                .fetch_optional(&mut *tx)
                .await?
                .context("monitoring_share_preview_stale")?;
                let updated_at: String = locked.try_get("updated_at")?;
                let unexpired: bool = locked.try_get("unexpired")?;
                let revoked: bool = locked.try_get("revoked")?;
                if updated_at != update.expected_share.updated_at || !unexpired || revoked {
                    bail!("monitoring_share_preview_stale");
                }
                let target_rows = sqlx::query(
                    r#"
                    SELECT client_id, public_client_key
                    FROM monitoring_share_targets
                    WHERE share_id = $1
                    ORDER BY client_id
                    FOR UPDATE
                    "#,
                )
                .bind(update.expected_share.id)
                .fetch_all(&mut *tx)
                .await?;
                let current_targets = target_rows
                    .into_iter()
                    .map(|row| {
                        Ok(MonitoringShareTargetRecord {
                            client_id: row.try_get("client_id")?,
                            public_client_key: row.try_get("public_client_key")?,
                        })
                    })
                    .collect::<Result<Vec<_>>>()?;
                if current_targets != update.expected_share.targets {
                    bail!("monitoring_share_preview_stale");
                }
                let existing_keys = current_targets
                    .iter()
                    .map(|target| (target.client_id.clone(), target.public_client_key.clone()))
                    .collect::<HashMap<_, _>>();
                let targets = next_client_ids
                    .iter()
                    .cloned()
                    .map(|client_id| MonitoringShareTargetRecord {
                        public_client_key: existing_keys
                            .get(&client_id)
                            .cloned()
                            .unwrap_or_else(generate_token),
                        client_id,
                    })
                    .collect::<Vec<_>>();
                validate_monitoring_share_targets(&targets)?;
                let changed = sqlx::query(
                    r#"
                    UPDATE monitoring_share_links
                    SET name = $2,
                        selector_expression = $3,
                        show_identity_context = $4,
                        show_billing = $5,
                        show_system_information = $6,
                        show_resources = $7,
                        show_network = $8,
                        show_traffic = $9,
                        show_ping = $10,
                        allow_detail_history = $11,
                        updated_at = GREATEST(
                            clock_timestamp(),
                            updated_at + interval '1 microsecond'
                        )
                    WHERE id = $1
                      AND updated_at::text = $12
                    "#,
                )
                .bind(update.expected_share.id)
                .bind(&update.next_name)
                .bind(&update.next_selector_expression)
                .bind(update.next_visibility.identity_context)
                .bind(update.next_visibility.billing)
                .bind(update.next_visibility.system_information)
                .bind(update.next_visibility.resources)
                .bind(update.next_visibility.network)
                .bind(update.next_visibility.traffic)
                .bind(update.next_visibility.ping)
                .bind(update.next_visibility.detail_history)
                .bind(&update.expected_share.updated_at)
                .execute(&mut *tx)
                .await?;
                if changed.rows_affected() != 1 {
                    bail!("monitoring_share_preview_stale");
                }
                if current_targets != targets {
                    sqlx::query("DELETE FROM monitoring_share_targets WHERE share_id = $1")
                        .bind(update.expected_share.id)
                        .execute(&mut *tx)
                        .await?;
                    if !targets.is_empty() {
                        sqlx::query(
                            r#"
                            INSERT INTO monitoring_share_targets (
                                share_id, client_id, public_client_key
                            )
                            SELECT $1, target.client_id, target.public_client_key
                            FROM unnest($2::TEXT[], $3::TEXT[])
                                AS target(client_id, public_client_key)
                            "#,
                        )
                        .bind(update.expected_share.id)
                        .bind(
                            targets
                                .iter()
                                .map(|target| target.client_id.clone())
                                .collect::<Vec<_>>(),
                        )
                        .bind(
                            targets
                                .iter()
                                .map(|target| target.public_client_key.clone())
                                .collect::<Vec<_>>(),
                        )
                        .execute(&mut *tx)
                        .await?;
                    }
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "monitoring_share.definition_updated",
                    &format!("monitoring_share:{}", update.expected_share.id),
                    share_definition_update_audit_metadata(&update, operator),
                )
                .await?;
                let mut persisted = postgres_monitoring_share_views(
                    &mut *tx,
                    None,
                    Some(vec![update.expected_share.id]),
                    1,
                    0,
                )
                .await?;
                let persisted = persisted
                    .pop()
                    .context("persisted monitoring share missing")?;
                tx.commit().await?;
                Ok(persisted)
            }
        }
    }

    pub(crate) async fn extend_monitoring_shares(
        &self,
        share_ids: &[Uuid],
        extend_by_secs: u64,
        operator: &AuthContext,
    ) -> Result<Vec<MonitoringShareView>> {
        let ids = share_ids.iter().copied().collect::<BTreeSet<_>>();
        if ids.is_empty() {
            bail!("monitoring_share_selection_required");
        }
        if ids.len() > 1_000 {
            bail!("monitoring_share_selection_too_large");
        }
        let now = crate::unix_now();
        let maximum = now.saturating_add(365 * 24 * 60 * 60);
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let current = sqlx::query(
                    r#"
                    SELECT
                        id,
                        extract(epoch FROM expires_at)::bigint AS expires_unix,
                        revoked_at IS NOT NULL AS revoked
                    FROM monitoring_share_links
                    WHERE id = ANY($1::UUID[])
                    FOR UPDATE
                    "#,
                )
                .bind(ids.iter().copied().collect::<Vec<_>>())
                .fetch_all(&mut *tx)
                .await?;
                if current.len() != ids.len() {
                    bail!("monitoring_share_not_found");
                }
                for row in current {
                    let id: Uuid = row.try_get("id")?;
                    let expires_unix = row.try_get::<i64, _>("expires_unix")?.max(0) as u64;
                    let revoked: bool = row.try_get("revoked")?;
                    if revoked || expires_unix <= now {
                        bail!("monitoring_share_not_active");
                    }
                    let next = expires_unix
                        .max(now)
                        .saturating_add(extend_by_secs)
                        .min(maximum);
                    sqlx::query(
                        "UPDATE monitoring_share_links SET expires_at = to_timestamp($2), updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond') WHERE id = $1",
                    )
                    .bind(id)
                    .bind(next as f64)
                    .execute(&mut *tx)
                    .await?;
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "monitoring_share.extended",
                    "monitoring_shares:bulk",
                    base_monitoring_audit_metadata(
                        operator,
                        serde_json::json!({
                            "share_ids": ids,
                            "extend_by_secs": extend_by_secs,
                        }),
                    ),
                )
                .await?;
                let persisted = postgres_monitoring_share_views(
                    &mut *tx,
                    None,
                    Some(ids.iter().copied().collect()),
                    ids.len() as i64,
                    0,
                )
                .await?;
                anyhow::ensure!(
                    persisted.len() == ids.len(),
                    "persisted monitoring shares missing"
                );
                tx.commit().await?;
                Ok(persisted)
            }
        }
    }

    pub(crate) async fn revoke_monitoring_shares(
        &self,
        share_ids: &[Uuid],
        operator: &AuthContext,
    ) -> Result<Vec<MonitoringShareView>> {
        let ids = share_ids.iter().copied().collect::<BTreeSet<_>>();
        if ids.is_empty() {
            bail!("monitoring_share_selection_required");
        }
        if ids.len() > 1_000 {
            bail!("monitoring_share_selection_too_large");
        }
        let now_unix = crate::unix_now();
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let current = sqlx::query(
                    r#"
                    SELECT
                        id,
                        extract(epoch FROM expires_at)::bigint AS expires_unix,
                        revoked_at IS NOT NULL AS revoked
                    FROM monitoring_share_links
                    WHERE id = ANY($1::UUID[])
                    FOR UPDATE
                    "#,
                )
                .bind(ids.iter().copied().collect::<Vec<_>>())
                .fetch_all(&mut *tx)
                .await?;
                if current.len() != ids.len() {
                    bail!("monitoring_share_not_found");
                }
                for row in &current {
                    let revoked: bool = row.try_get("revoked")?;
                    let expires_unix: i64 = row.try_get("expires_unix")?;
                    if revoked || expires_unix <= now_unix as i64 {
                        bail!("monitoring_share_not_active");
                    }
                }
                let result = sqlx::query(
                    r#"
                    UPDATE monitoring_share_links
                    SET revoked_at = now(),
                        revoked_by = $2,
                        updated_at = GREATEST(clock_timestamp(), updated_at + interval '1 microsecond')
                    WHERE id = ANY($1::UUID[])
                    "#,
                )
                .bind(ids.iter().copied().collect::<Vec<_>>())
                .bind(operator.operator.id)
                .execute(&mut *tx)
                .await?;
                if result.rows_affected() != ids.len() as u64 {
                    bail!("monitoring_share_not_found");
                }
                insert_monitoring_audit(
                    &mut tx,
                    Some(operator.operator.id),
                    "monitoring_share.revoked",
                    "monitoring_shares:bulk",
                    base_monitoring_audit_metadata(operator, serde_json::json!({"share_ids": ids})),
                )
                .await?;
                let persisted = postgres_monitoring_share_views(
                    &mut *tx,
                    None,
                    Some(ids.iter().copied().collect()),
                    ids.len() as i64,
                    0,
                )
                .await?;
                anyhow::ensure!(
                    persisted.len() == ids.len(),
                    "persisted monitoring shares missing"
                );
                tx.commit().await?;
                Ok(persisted)
            }
        }
    }

    pub(crate) async fn authenticate_monitoring_share(
        &self,
        share_id: Uuid,
        secret: &str,
    ) -> Result<Option<MonitoringShareRecord>> {
        let Some(record) = self.monitoring_share_record(share_id).await? else {
            return Ok(None);
        };
        if !constant_time_eq(secret.as_bytes(), record.token_secret.as_bytes()) {
            return Ok(None);
        }
        Ok(Some(record))
    }

    pub(crate) async fn record_monitoring_share_visitor(
        &self,
        share: &MonitoringShareRecord,
        proposed_visitor_id: Option<Uuid>,
        source_ip: &str,
        user_agent: Option<&str>,
    ) -> Result<(Uuid, bool)> {
        let visitor_id = proposed_visitor_id.unwrap_or_else(Uuid::new_v4);
        let user_agent = user_agent.map(|value| truncate(value, 512));
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let inserted = sqlx::query_scalar::<_, Uuid>(
                    r#"
                    INSERT INTO monitoring_share_visitors (
                        share_id, visitor_id, source_ip, user_agent, first_seen_at, last_seen_at
                    ) VALUES ($1, $2, $3::inet, $4, now(), now())
                    ON CONFLICT (share_id, visitor_id) DO NOTHING
                    RETURNING visitor_id
                    "#,
                )
                .bind(share.id)
                .bind(visitor_id)
                .bind(source_ip)
                .bind(user_agent.as_deref())
                .fetch_optional(&mut *tx)
                .await?;
                let is_new = inserted.is_some();
                if !is_new {
                    sqlx::query(
                        r#"
                        UPDATE monitoring_share_visitors
                        SET source_ip = $3::inet, user_agent = $4, last_seen_at = now()
                        WHERE share_id = $1 AND visitor_id = $2
                        "#,
                    )
                    .bind(share.id)
                    .bind(visitor_id)
                    .bind(source_ip)
                    .bind(user_agent.as_deref())
                    .execute(&mut *tx)
                    .await?;
                } else {
                    insert_monitoring_audit(
                        &mut tx,
                        None,
                        "monitoring_share.visitor_opened",
                        &format!("monitoring_share:{}", share.id),
                        share_visitor_audit_metadata(
                            share,
                            visitor_id,
                            source_ip,
                            user_agent.as_deref(),
                        ),
                    )
                    .await?;
                }
                tx.commit().await?;
                Ok((visitor_id, is_new))
            }
        }
    }

    pub(crate) async fn touch_monitoring_share_visitor(
        &self,
        share_id: Uuid,
        visitor_id: Uuid,
    ) -> Result<bool> {
        match self {
            Self::Postgres(pool) => Ok(sqlx::query(
                r#"
                UPDATE monitoring_share_visitors
                SET last_seen_at = now()
                WHERE share_id = $1 AND visitor_id = $2
                "#,
            )
            .bind(share_id)
            .bind(visitor_id)
            .execute(pool)
            .await?
            .rows_affected()
                == 1),
        }
    }
}

pub(crate) async fn accepted_postgres_ping_results(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
    observed_unix: u64,
    results: &[PingTargetResult],
    source_checked_unix: &[u64],
) -> Result<(Vec<PingTargetResult>, Vec<u64>)> {
    if results.len() != source_checked_unix.len() {
        bail!("Ping result/source timestamp cardinality mismatch");
    }
    let candidates = results
        .iter()
        .zip(source_checked_unix)
        .take(MAX_AGENT_PING_TARGETS)
        .filter_map(|(result, source_checked_unix)| {
            let target_id = Uuid::parse_str(result.target_id.trim()).ok()?;
            (valid_ping_result(result, observed_unix)
                && (1..=i64::MAX as u64).contains(source_checked_unix))
            .then_some((
                target_id,
                result.generation as i64,
                result,
                *source_checked_unix,
            ))
        })
        .collect::<Vec<_>>();
    if candidates.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    let target_ids = candidates
        .iter()
        .map(|(target_id, _, _, _)| *target_id)
        .collect::<Vec<_>>();
    let accepted = sqlx::query(
        r#"
        SELECT t.id, t.generation
        FROM ping_targets t
        JOIN ping_target_assignments a ON a.target_id = t.id
        WHERE a.client_id = $1
          AND t.enabled
          AND t.id = ANY($2::UUID[])
        "#,
    )
    .bind(client_id)
    .bind(target_ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|row| {
        Ok((
            row.try_get::<Uuid, _>("id")?,
            row.try_get::<i64, _>("generation")?,
        ))
    })
    .collect::<Result<HashSet<_>>>()?;
    let mut deduplicated = BTreeMap::<(Uuid, i64, u64), (PingTargetResult, u64)>::new();
    for (target_id, generation, result, source_checked_unix) in candidates {
        if accepted.contains(&(target_id, generation)) {
            // Input order is evidence order; the final occurrence is the
            // deterministic winner used by the bulk fact upsert as well.
            deduplicated.insert(
                (target_id, generation, source_checked_unix),
                (result.clone(), source_checked_unix),
            );
        }
    }
    Ok(deduplicated.into_values().unzip())
}

fn normalize_ping_target_color(value: &str) -> Result<String> {
    let value = value.trim();
    let Some(hex) = value.strip_prefix('#') else {
        bail!("ping_target_display_color_invalid");
    };
    if !matches!(hex.len(), 3 | 6) || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        bail!("ping_target_display_color_invalid");
    }
    let hex = hex.to_ascii_lowercase();
    if hex.len() == 3 {
        Ok(format!(
            "#{}",
            hex.chars()
                .flat_map(|digit| [digit, digit])
                .collect::<String>()
        ))
    } else {
        Ok(format!("#{hex}"))
    }
}

fn resolved_ping_target_color(target_id: Uuid, color: Option<String>) -> String {
    color.unwrap_or_else(|| {
        const COLORS: [&str; 8] = [
            "#1a73e8", "#188038", "#f29900", "#9334e6", "#d93025", "#129eaf", "#5f6368", "#8a4d00",
        ];
        // UUIDs are ASCII: this is the existing console's unsigned 31x ID hash.
        let hash = target_id.to_string().bytes().fold(0_u32, |hash, byte| {
            hash.wrapping_mul(31).wrapping_add(u32::from(byte))
        });
        COLORS[hash as usize % COLORS.len()].to_string()
    })
}

fn ping_target_view(
    record: &PingTargetRecord,
    assigned: &HashMap<Uuid, Vec<String>>,
    primary: &HashMap<Uuid, usize>,
) -> PingTargetView {
    let target_client_ids = assigned.get(&record.id).cloned().unwrap_or_default();
    PingTargetView {
        id: record.id,
        display_order: None,
        display_color: resolved_ping_target_color(record.id, None),
        name: record.name.clone(),
        host: record.host.clone(),
        probe_kind: record.probe_kind.clone(),
        port: record.port,
        enabled: record.enabled,
        selector_expression: record.selector_expression.clone(),
        generation: record.generation,
        assigned_count: target_client_ids.len(),
        target_client_ids,
        primary_count: primary.get(&record.id).copied().unwrap_or(0),
        runtime_sync: PingTargetRuntimeSyncView {
            state: "unknown".to_string(),
            reason: "No durable runtime evidence is available".to_string(),
        },
        target_update_available: false,
        target_update_evidence_available: false,
        created_at: record.created_at.clone(),
        updated_at: record.updated_at.clone(),
    }
}

fn ping_target_detail_from_assignments(
    record: &PingTargetRecord,
    mut assignments: Vec<PingTargetAssignmentView>,
) -> PingTargetDetailView {
    assignments.sort_by(|left, right| left.client.id.cmp(&right.client.id));
    let mut assigned = HashMap::new();
    assigned.insert(
        record.id,
        assignments
            .iter()
            .map(|assignment| assignment.client.id.clone())
            .collect(),
    );
    let mut primary = HashMap::new();
    primary.insert(
        record.id,
        assignments
            .iter()
            .filter(|assignment| assignment.is_primary)
            .count(),
    );
    PingTargetDetailView {
        target: ping_target_view(record, &assigned, &primary),
        assignments,
    }
}

#[cfg(test)]
fn current_ping_view(
    target: &PingTargetRecord,
    latest: Option<&PingRollupView>,
    rolling_loss_ratio: Option<f64>,
) -> CurrentPingView {
    let loss_ratio = rolling_loss_ratio.or_else(|| latest.map(|rollup| rollup.loss_ratio_avg));
    let status = latest.map(|rollup| current_ping_status(&rollup.latest_status, loss_ratio));
    CurrentPingView {
        target_id: target.id,
        target_name: target.name.clone(),
        display_order: None,
        display_color: resolved_ping_target_color(target.id, None),
        enabled: target.enabled,
        generation: target.generation,
        state: if !target.enabled {
            "disabled".to_string()
        } else {
            status.clone().unwrap_or_else(|| "pending".to_string())
        },
        status,
        latency_avg_ms: latest.and_then(|rollup| rollup.latency_avg_ms),
        loss_ratio,
        reason: latest.and_then(|rollup| rollup.latest_reason.clone()),
        checked_at: latest.map(|rollup| rollup.latest_checked_at.clone()),
    }
}

fn current_ping_status(latest_status: &str, rolling_loss_ratio: Option<f64>) -> String {
    if matches!(latest_status, "down" | "error") {
        return latest_status.to_string();
    }
    if rolling_loss_ratio
        .is_some_and(|loss_ratio| loss_ratio + f64::EPSILON >= CURRENT_PING_DEGRADED_LOSS_RATIO)
    {
        "degraded".to_string()
    } else {
        "ok".to_string()
    }
}

#[cfg(test)]
fn current_ping_loss_ratio<'a>(
    latest: &PingRollupView,
    rollups: impl Iterator<Item = &'a PingRollupView>,
) -> Option<f64> {
    let latest_checked_at = parse_timestamp_unix(&latest.latest_checked_at)?;
    let window_start = if latest_checked_at >= CURRENT_PING_LOSS_WINDOW_SECS {
        latest_checked_at - (CURRENT_PING_LOSS_WINDOW_SECS - 1)
    } else {
        0
    };
    let mut sample_count = 0_i64;
    let mut loss_weighted_total = 0.0;
    for rollup in rollups {
        let Some(bucket_start) = parse_timestamp_unix(&rollup.bucket_start) else {
            continue;
        };
        if bucket_start <= latest_checked_at
            && bucket_start.saturating_add(rollup.bucket_secs.max(60) as u64) > window_start
        {
            sample_count = sample_count.saturating_add(i64::from(rollup.sample_count));
            loss_weighted_total += rollup.loss_ratio_avg * f64::from(rollup.sample_count);
        }
    }
    (sample_count > 0).then_some(loss_weighted_total / sample_count as f64)
}

fn ping_target_record_from_row(row: sqlx::postgres::PgRow) -> Result<PingTargetRecord> {
    ping_target_record_from_row_ref(&row)
}

fn ping_target_record_from_row_ref(row: &sqlx::postgres::PgRow) -> Result<PingTargetRecord> {
    Ok(PingTargetRecord {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        host: row.try_get("host")?,
        probe_kind: row.try_get("probe_kind")?,
        port: row.try_get("port")?,
        enabled: row.try_get("enabled")?,
        selector_expression: row.try_get("selector_expression")?,
        generation: row.try_get("generation")?,
        created_by: row.try_get("created_by")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

async fn postgres_ping_target_detail(
    connection: &mut sqlx::PgConnection,
    target_id: Uuid,
) -> Result<Option<PingTargetDetailView>> {
    let rows = sqlx::query(
        r#"
        SELECT
            target.id,
            target.name,
            target.host,
            target.probe_kind,
            target.port,
            target.enabled,
            target.selector_expression,
            target.generation,
            target.created_by,
            target.created_at::text AS created_at,
            target.updated_at::text AS updated_at,
            display.display_order,
            display.display_color,
            client.id AS client_id,
            assignment.is_primary,
            assignment.assigned_at::text AS assigned_at,
            client.display_name AS client_display_name,
            client.status AS client_status,
            host(client.registration_ip) AS client_registration_ip,
            host(client.last_ip) AS client_last_ip,
            client.last_seen_at::text AS client_last_seen_at,
            client.arch AS client_arch,
            client.agent_version AS client_agent_version,
            client.internal_build_number AS client_internal_build_number,
            client.process_incarnation_id AS client_process_incarnation_id,
            client.stale_since::text AS client_stale_since,
            client.stale_reason AS client_stale_reason,
            client.capabilities AS client_capabilities,
            COALESCE(
                array_remove(
                    array_agg(tag.name ORDER BY tag.display_order, tag.created_at, tag.name),
                    NULL
                ),
                ARRAY[]::TEXT[]
            ) AS client_tags
        FROM ping_targets target
        LEFT JOIN ping_target_display display ON display.target_id = target.id
        LEFT JOIN ping_target_assignments assignment
            ON assignment.target_id = target.id
        LEFT JOIN visible_clients client
            ON client.id = assignment.client_id
        LEFT JOIN client_tags client_tag
            ON client_tag.client_id = client.id
        LEFT JOIN tags tag
            ON tag.id = client_tag.tag_id
        WHERE target.id = $1
        GROUP BY
            target.id,
            display.display_order,
            display.display_color,
            assignment.client_id,
            assignment.is_primary,
            assignment.assigned_at,
            client.id,
            client.display_name,
            client.status,
            client.registration_ip,
            client.last_ip,
            client.last_seen_at,
            client.arch,
            client.agent_version,
            client.internal_build_number,
            client.process_incarnation_id,
            client.stale_since,
            client.stale_reason,
            client.capabilities
        ORDER BY assignment.client_id
        "#,
    )
    .bind(target_id)
    .fetch_all(connection)
    .await?;
    let Some(first) = rows.first() else {
        return Ok(None);
    };
    let record = ping_target_record_from_row_ref(first)?;
    let display_order = first.try_get("display_order")?;
    let display_color = resolved_ping_target_color(record.id, first.try_get("display_color")?);
    let mut assignments = Vec::new();
    for row in rows {
        let Some(client_id) = row.try_get::<Option<String>, _>("client_id")? else {
            continue;
        };
        let client = AgentView {
            id: client_id,
            display_name: row.try_get("client_display_name")?,
            status: row.try_get("client_status")?,
            tags: row.try_get("client_tags")?,
            registration_ip: row.try_get("client_registration_ip")?,
            last_ip: row.try_get("client_last_ip")?,
            last_seen_at: row.try_get("client_last_seen_at")?,
            arch: row.try_get("client_arch")?,
            agent_version: row.try_get("client_agent_version")?,
            internal_build_number: row
                .try_get::<i64, _>("client_internal_build_number")?
                .max(1) as u64,
            process_incarnation_id: row.try_get("client_process_incarnation_id")?,
            stale_since: row.try_get("client_stale_since")?,
            stale_reason: row.try_get("client_stale_reason")?,
            capabilities: row
                .try_get::<SqlJson<vpsman_common::AgentCapabilitySnapshot>, _>(
                    "client_capabilities",
                )?
                .0,
        };
        assignments.push(PingTargetAssignmentView {
            target_id,
            client,
            is_primary: row.try_get("is_primary")?,
            assigned_at: row.try_get("assigned_at")?,
        });
    }
    let mut detail = ping_target_detail_from_assignments(&record, assignments);
    detail.target.display_order = display_order;
    detail.target.display_color = display_color;
    Ok(Some(detail))
}

async fn replace_postgres_ping_assignments(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    target_id: Uuid,
    target_client_ids: &[String],
) -> Result<u64> {
    let removed = sqlx::query(
        r#"
        DELETE FROM ping_target_assignments assignment
        USING visible_clients client
        WHERE client.id = assignment.client_id
          AND assignment.target_id = $1
          AND NOT (assignment.client_id = ANY($2::TEXT[]))
        "#,
    )
    .bind(target_id)
    .bind(target_client_ids)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    sqlx::query(
        r#"
        INSERT INTO ping_target_assignments (target_id, client_id)
        SELECT $1, value FROM unnest($2::TEXT[]) AS value
        ON CONFLICT (target_id, client_id) DO NOTHING
        "#,
    )
    .bind(target_id)
    .bind(target_client_ids)
    .execute(&mut **tx)
    .await?;
    Ok(removed)
}

async fn replace_postgres_ping_assignments_bulk(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    replacements: &[PingTargetAssignmentReplacement],
) -> Result<u64> {
    let target_ids = replacements
        .iter()
        .map(|replacement| replacement.expected_target.id)
        .collect::<Vec<_>>();
    let mut desired_target_ids = Vec::new();
    let mut desired_client_ids = Vec::new();
    for replacement in replacements {
        for client_id in normalized_client_ids(&replacement.next_client_ids) {
            desired_target_ids.push(replacement.expected_target.id);
            desired_client_ids.push(client_id);
        }
    }
    let removed = sqlx::query(
        r#"
        WITH desired AS MATERIALIZED (
            SELECT *
            FROM unnest($2::UUID[], $3::TEXT[])
                 AS item(target_id, client_id)
        )
        DELETE FROM ping_target_assignments assignment
        USING visible_clients client
        WHERE client.id = assignment.client_id
          AND assignment.target_id = ANY($1::UUID[])
          AND NOT EXISTS (
              SELECT 1
              FROM desired
              WHERE desired.target_id = assignment.target_id
                AND desired.client_id = assignment.client_id
          )
        "#,
    )
    .bind(&target_ids)
    .bind(&desired_target_ids)
    .bind(&desired_client_ids)
    .execute(&mut **tx)
    .await?
    .rows_affected();
    sqlx::query(
        r#"
        INSERT INTO ping_target_assignments (target_id, client_id)
        SELECT item.target_id, item.client_id
        FROM unnest($1::UUID[], $2::TEXT[])
             AS item(target_id, client_id)
        ON CONFLICT (target_id, client_id) DO NOTHING
        "#,
    )
    .bind(desired_target_ids)
    .bind(desired_client_ids)
    .execute(&mut **tx)
    .await?;
    Ok(removed)
}

async fn lock_postgres_ping_targets(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    target_ids: &[Uuid],
) -> Result<Vec<PingTargetRecord>> {
    if target_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut target_ids = target_ids.to_vec();
    target_ids.sort();
    target_ids.dedup();
    let rows = sqlx::query(
        r#"
        SELECT
            id, name, host, probe_kind, port, enabled,
            selector_expression, generation, created_by, updated_by,
            created_at::text AS created_at,
            updated_at::text AS updated_at
        FROM ping_targets
        WHERE id = ANY($1::UUID[])
        ORDER BY id
        FOR UPDATE
        "#,
    )
    .bind(&target_ids)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter().map(ping_target_record_from_row).collect()
}

async fn lock_postgres_ping_clients(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    target_ids: &[Uuid],
    proposed_client_ids: &[String],
) -> Result<Vec<String>> {
    let target_definition_ids = target_ids
        .iter()
        .map(|id| format!("ping-target:{id}"))
        .collect::<Vec<_>>();
    lock_postgres_definition_lifecycles_in_tx(tx, &target_definition_ids).await?;
    let proposed_client_ids = normalized_client_ids(proposed_client_ids)
        .into_iter()
        .collect::<BTreeSet<_>>();
    let mut client_ids = proposed_client_ids.iter().cloned().collect::<Vec<_>>();
    let existing = sqlx::query_scalar::<_, String>(
        r#"
        SELECT DISTINCT assignment.client_id
        FROM ping_target_assignments assignment
        JOIN visible_clients client ON client.id = assignment.client_id
        WHERE assignment.target_id = ANY($1::UUID[])
        ORDER BY assignment.client_id
        "#,
    )
    .bind(target_ids)
    .fetch_all(&mut **tx)
    .await?;
    client_ids.extend(existing);
    client_ids.sort();
    client_ids.dedup();
    if client_ids.is_empty() {
        return Ok(client_ids);
    }
    require_visible_postgres_clients_in_tx(tx, &client_ids, "ping_target_resolution_stale").await?;
    Ok(client_ids)
}

async fn ensure_postgres_ping_capacity(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<()> {
    let exceeded: Option<String> = sqlx::query_scalar(
        r#"
        SELECT client_id
        FROM ping_target_assignments a
        JOIN ping_targets t ON t.id = a.target_id
        JOIN visible_clients client ON client.id = a.client_id
        WHERE t.enabled
        GROUP BY client_id
        HAVING count(*) > $1
        ORDER BY client_id
        LIMIT 1
        "#,
    )
    .bind(MAX_AGENT_PING_TARGETS as i64)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(client_id) = exceeded {
        bail!("ping_targets_per_client_too_many:{client_id}");
    }
    Ok(())
}

fn normalized_client_ids(client_ids: &[String]) -> Vec<String> {
    client_ids
        .iter()
        .map(|client_id| client_id.trim())
        .filter(|client_id| !client_id.is_empty())
        .map(str::to_string)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn same_ping_target_revision(left: &PingTargetRecord, right: &PingTargetRecord) -> bool {
    left.id == right.id
        && left.name == right.name
        && left.host == right.host
        && left.probe_kind == right.probe_kind
        && left.port == right.port
        && left.enabled == right.enabled
        && left.selector_expression == right.selector_expression
        && left.generation == right.generation
        && left.created_by == right.created_by
        && left.created_at == right.created_at
        && left.updated_at == right.updated_at
}

fn changed_ping_assignment_clients(
    replacements: &[PingTargetAssignmentReplacement],
) -> Vec<String> {
    let mut affected = BTreeSet::new();
    for replacement in replacements {
        let current = normalized_client_ids(&replacement.expected_client_ids)
            .into_iter()
            .collect::<BTreeSet<_>>();
        let next = normalized_client_ids(&replacement.next_client_ids)
            .into_iter()
            .collect::<BTreeSet<_>>();
        affected.extend(current.symmetric_difference(&next).cloned());
    }
    affected.into_iter().collect()
}

fn valid_ping_result(result: &PingTargetResult, observed_unix: u64) -> bool {
    result.generation > 0
        && result.checked_unix > 0
        && result.checked_unix <= observed_unix.saturating_add(300)
        && observed_unix.saturating_sub(result.checked_unix) <= 3_900
        && result.values_are_coherent()
        && result.loss_ratio.is_finite()
        && (0.0..=1.0).contains(&result.loss_ratio)
        && result
            .latency_avg_ms
            .is_none_or(|latency| latency.is_finite() && (0.0..=3_600_000.0).contains(&latency))
        && result
            .reason
            .as_ref()
            .is_none_or(|reason| reason.len() <= 4096)
}

#[cfg(test)]
fn retain_authoritative_ping_rows(rows: Vec<PingRollupView>) -> Vec<PingRollupView> {
    rows.iter()
        .filter(|row| {
            let Some(row_start) = parse_timestamp_unix(&row.bucket_start) else {
                return false;
            };
            !rows.iter().any(|coarser| {
                if coarser.client_id != row.client_id
                    || coarser.target_id != row.target_id
                    || coarser.generation != row.generation
                    || coarser.bucket_secs <= row.bucket_secs
                {
                    return false;
                }
                let Some(coarser_start) = parse_timestamp_unix(&coarser.bucket_start) else {
                    return false;
                };
                coarser_start < row_start.saturating_add(row.bucket_secs.max(1) as u64)
                    && coarser_start.saturating_add(coarser.bucket_secs.max(1) as u64) > row_start
            })
        })
        .cloned()
        .collect()
}

#[cfg(test)]
fn fragment_ping_rollup(
    row: PingRollupView,
    start_unix: Option<u64>,
    end_unix: Option<u64>,
    step_secs: i32,
) -> Vec<PingRollupView> {
    let Some(bucket_start) = parse_timestamp_unix(&row.bucket_start) else {
        return Vec::new();
    };
    if start_unix
        .is_some_and(|start| bucket_start.saturating_add(row.bucket_secs.max(60) as u64) <= start)
        || end_unix.is_some_and(|end| bucket_start > end)
    {
        return Vec::new();
    }
    let chart_step_secs = (step_secs.max(60).saturating_add(59) / 60 * 60).max(row.bucket_secs);
    vec![PingRollupView {
        bucket_start: (bucket_start / chart_step_secs as u64 * chart_step_secs as u64).to_string(),
        bucket_secs: chart_step_secs,
        ..row
    }]
}

#[cfg(test)]
fn upsert_test_ping_rollup(
    stored: &mut Vec<PingRollupView>,
    client_id: &str,
    target: &PingTargetRecord,
    result: &PingTargetResult,
    source_checked_unix: u64,
) {
    let bucket_start = result.checked_unix / 60 * 60;
    if let Some(row) = stored.iter_mut().find(|row| {
        row.client_id == client_id
            && row.target_id == target.id
            && row.generation == target.generation
            && row.bucket_start == bucket_start.to_string()
    }) {
        let prior_samples = row.sample_count.max(1);
        let prior_successes = row.success_count.max(0);
        row.sample_count = row.sample_count.saturating_add(1);
        if let Some(latency) = result.latency_avg_ms {
            row.latency_avg_ms = Some(match row.latency_avg_ms {
                Some(current) if prior_successes > 0 => {
                    (current * f64::from(prior_successes) + latency)
                        / f64::from(prior_successes + 1)
                }
                _ => latency,
            });
            row.latency_min_ms = Some(
                row.latency_min_ms
                    .map_or(latency, |value| value.min(latency)),
            );
            row.latency_max_ms = Some(
                row.latency_max_ms
                    .map_or(latency, |value| value.max(latency)),
            );
            row.success_count = row.success_count.saturating_add(1);
        }
        row.loss_ratio_avg = (row.loss_ratio_avg * f64::from(prior_samples) + result.loss_ratio)
            / f64::from(prior_samples + 1);
        row.loss_ratio_max = row.loss_ratio_max.max(result.loss_ratio);
        let latest_checked_unix = parse_timestamp_unix(&row.latest_checked_at).unwrap_or_default();
        if result.checked_unix > latest_checked_unix
            || (result.checked_unix == latest_checked_unix
                && source_checked_unix > row.latest_source_checked_unix)
        {
            row.latest_status = result.status.clone();
            row.latest_reason = result.reason.as_deref().map(|reason| truncate(reason, 512));
            row.latest_checked_at = result.checked_unix.to_string();
            row.latest_source_checked_unix = source_checked_unix;
        }
        return;
    }
    stored.push(PingRollupView {
        client_id: client_id.to_string(),
        target_id: target.id,
        target_name: target.name.clone(),
        is_primary: false,
        generation: target.generation,
        bucket_start: bucket_start.to_string(),
        bucket_secs: 60,
        sample_count: 1,
        success_count: i32::from(result.latency_avg_ms.is_some()),
        latency_avg_ms: result.latency_avg_ms,
        latency_min_ms: result.latency_avg_ms,
        latency_max_ms: result.latency_avg_ms,
        loss_ratio_avg: result.loss_ratio,
        loss_ratio_max: result.loss_ratio,
        latest_status: result.status.clone(),
        latest_reason: result.reason.as_deref().map(|reason| truncate(reason, 512)),
        latest_checked_at: result.checked_unix.to_string(),
        latest_source_checked_unix: source_checked_unix,
    });
}

fn ping_rollup_from_row(row: sqlx::postgres::PgRow) -> Result<PingRollupView> {
    Ok(PingRollupView {
        client_id: row.try_get("client_id")?,
        target_id: row.try_get("target_id")?,
        target_name: row.try_get("target_name")?,
        is_primary: row.try_get("is_primary")?,
        generation: row.try_get("generation")?,
        bucket_start: row.try_get("bucket_start")?,
        bucket_secs: row.try_get("bucket_secs")?,
        sample_count: row.try_get("sample_count")?,
        success_count: row.try_get("success_count")?,
        latency_avg_ms: row.try_get("latency_avg_ms")?,
        latency_min_ms: row.try_get("latency_min_ms")?,
        latency_max_ms: row.try_get("latency_max_ms")?,
        loss_ratio_avg: row.try_get("loss_ratio_avg")?,
        loss_ratio_max: row.try_get("loss_ratio_max")?,
        latest_status: row.try_get("latest_status")?,
        latest_reason: row.try_get("latest_reason")?,
        latest_checked_at: row.try_get("latest_checked_at")?,
        #[cfg(test)]
        latest_source_checked_unix: 0,
    })
}

pub(crate) async fn insert_monitoring_audit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    actor_id: Option<Uuid>,
    action: &str,
    target: &str,
    metadata: serde_json::Value,
) -> Result<()> {
    sqlx::query(
        r#"
        INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
        VALUES ($1, $2, $3, $4, NULL, $5)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(actor_id)
    .bind(action)
    .bind(target)
    .bind(metadata)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn ping_target_audit_metadata(
    record: &PingTargetRecord,
    target_client_ids: &[String],
    operator: &AuthContext,
) -> serde_json::Value {
    base_monitoring_audit_metadata(
        operator,
        serde_json::json!({
            "target_id": record.id,
            "name": record.name,
            "host": record.host,
            "probe_kind": record.probe_kind,
            "port": record.port,
            "enabled": record.enabled,
            "generation": record.generation,
            "selector_expression": record.selector_expression,
            "target_client_ids": target_client_ids,
            "target_count": target_client_ids.len(),
        }),
    )
}

pub(crate) fn base_monitoring_audit_metadata(
    operator: &AuthContext,
    details: serde_json::Value,
) -> serde_json::Value {
    let serde_json::Value::Object(mut metadata) = details else {
        panic!("monitoring audit details must be a JSON object");
    };
    metadata.insert("result".to_string(), serde_json::json!("succeeded"));
    metadata.insert(
        "origin_kind".to_string(),
        serde_json::json!("operator_request"),
    );
    metadata.insert(
        "component".to_string(),
        serde_json::json!("monitoring-controller"),
    );
    metadata.insert(
        "operator_id".to_string(),
        serde_json::json!(operator.operator.id),
    );
    metadata.insert(
        "operator_username".to_string(),
        serde_json::json!(operator.operator.username),
    );
    metadata.insert(
        "operator_role".to_string(),
        serde_json::json!(operator.operator.role),
    );
    metadata.insert(
        "operator_session_id".to_string(),
        serde_json::json!(operator.audit_session_id()),
    );
    serde_json::Value::Object(metadata)
}

fn required_timestamp_f64(value: &str) -> Result<f64> {
    parse_timestamp_unix(value)
        .map(|timestamp| timestamp as f64)
        .context("monitoring timestamp is invalid")
}

fn truncate(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

async fn postgres_monitoring_share_views<'e, E>(
    executor: E,
    status: Option<&str>,
    ids: Option<Vec<Uuid>>,
    limit: i64,
    offset: i64,
) -> Result<Vec<MonitoringShareView>>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    let rows = sqlx::query(
        r#"
        SELECT
            s.id,
            s.name,
            s.selector_expression,
            target_stats.target_count,
            target_stats.target_client_ids,
            s.show_identity_context,
            s.show_billing,
            s.show_system_information,
            s.show_resources,
            s.show_network,
            s.show_traffic,
            s.show_ping,
            s.allow_detail_history,
            CASE
                WHEN s.revoked_at IS NOT NULL THEN 'revoked'
                WHEN s.expires_at <= now() THEN 'expired'
                ELSE 'active'
            END AS status,
            s.expires_at::text AS expires_at,
            s.revoked_at::text AS revoked_at,
            creator.username AS created_by,
            s.created_at::text AS created_at,
            s.updated_at::text AS updated_at,
            visitor_stats.visitor_count,
            visitor_stats.first_visited_at::text AS first_visited_at,
            visitor_stats.last_visited_at::text AS last_visited_at
        FROM monitoring_share_links s
        LEFT JOIN operators creator ON creator.id = s.created_by
        CROSS JOIN LATERAL (
            SELECT
                count(*)::bigint AS target_count,
                COALESCE(
                    array_agg(target.client_id ORDER BY target.client_id),
                    ARRAY[]::TEXT[]
                ) AS target_client_ids
            FROM monitoring_share_targets target
            WHERE target.share_id = s.id
        ) target_stats
        CROSS JOIN LATERAL (
            SELECT
                count(*)::bigint AS visitor_count,
                min(visitor.first_seen_at) AS first_visited_at,
                max(visitor.last_seen_at) AS last_visited_at
            FROM monitoring_share_visitors visitor
            WHERE visitor.share_id = s.id
        ) visitor_stats
        WHERE (
            $1::text IS NULL
            OR CASE
                WHEN s.revoked_at IS NOT NULL THEN 'revoked'
                WHEN s.expires_at <= now() THEN 'expired'
                ELSE 'active'
            END = $1
        )
          AND ($2::uuid[] IS NULL OR s.id = ANY($2))
        ORDER BY s.created_at DESC, s.id
        LIMIT $3 OFFSET $4
        "#,
    )
    .bind(status)
    .bind(ids)
    .bind(limit.clamp(1, 1_000))
    .bind(offset.clamp(0, 1_000_000))
    .fetch_all(executor)
    .await?;
    rows.into_iter()
        .map(|row| {
            let target_count: i64 = row.try_get("target_count")?;
            let visitor_count: i64 = row.try_get("visitor_count")?;
            let target_count = usize::try_from(target_count)
                .context("monitoring share target count is invalid")?;
            let visitor_count = usize::try_from(visitor_count)
                .context("monitoring share visitor count is invalid")?;
            Ok(MonitoringShareView {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                selector_expression: row.try_get("selector_expression")?,
                target_count,
                target_client_ids: row.try_get("target_client_ids")?,
                target_update_available: false,
                target_update_evidence_available: false,
                visibility: MonitoringShareVisibilityView {
                    identity_context: row.try_get("show_identity_context")?,
                    billing: row.try_get("show_billing")?,
                    system_information: row.try_get("show_system_information")?,
                    resources: row.try_get("show_resources")?,
                    network: row.try_get("show_network")?,
                    traffic: row.try_get("show_traffic")?,
                    ping: row.try_get("show_ping")?,
                    detail_history: row.try_get("allow_detail_history")?,
                },
                status: row.try_get("status")?,
                expires_at: row.try_get("expires_at")?,
                revoked_at: row.try_get("revoked_at")?,
                created_by: row.try_get("created_by")?,
                created_at: row.try_get("created_at")?,
                updated_at: row.try_get("updated_at")?,
                visitor_count,
                first_visited_at: row.try_get("first_visited_at")?,
                last_visited_at: row.try_get("last_visited_at")?,
            })
        })
        .collect()
}

fn monitoring_share_record_from_row(row: sqlx::postgres::PgRow) -> Result<MonitoringShareRecord> {
    let target_client_ids: Vec<String> = row.try_get("target_client_ids")?;
    let target_public_client_keys: Vec<String> = row.try_get("target_public_client_keys")?;
    anyhow::ensure!(
        target_client_ids.len() == target_public_client_keys.len(),
        "monitoring share target identity arrays are inconsistent"
    );
    let targets = target_client_ids
        .into_iter()
        .zip(target_public_client_keys)
        .map(
            |(client_id, public_client_key)| MonitoringShareTargetRecord {
                client_id,
                public_client_key,
            },
        )
        .collect::<Vec<_>>();
    validate_monitoring_share_targets(&targets)?;
    Ok(MonitoringShareRecord {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        token_secret: row.try_get("token_secret")?,
        selector_expression: row.try_get("selector_expression")?,
        targets,
        visibility: MonitoringShareVisibilityView {
            identity_context: row.try_get("show_identity_context")?,
            billing: row.try_get("show_billing")?,
            system_information: row.try_get("show_system_information")?,
            resources: row.try_get("show_resources")?,
            network: row.try_get("show_network")?,
            traffic: row.try_get("show_traffic")?,
            ping: row.try_get("show_ping")?,
            detail_history: row.try_get("allow_detail_history")?,
        },
        expires_at: row.try_get("expires_at")?,
        revoked_at: row.try_get("revoked_at")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn monitoring_share_view(
    record: &MonitoringShareRecord,
    created_by: Option<String>,
) -> MonitoringShareView {
    MonitoringShareView {
        id: record.id,
        name: record.name.clone(),
        selector_expression: record.selector_expression.clone(),
        target_count: record.targets.len(),
        target_client_ids: record.target_client_ids(),
        target_update_available: false,
        target_update_evidence_available: false,
        visibility: record.visibility.clone(),
        status: monitoring_share_status(record, crate::unix_now()).to_string(),
        expires_at: record.expires_at.clone(),
        revoked_at: record.revoked_at.clone(),
        created_by,
        created_at: record.created_at.clone(),
        updated_at: record.updated_at.clone(),
        visitor_count: 0,
        first_visited_at: None,
        last_visited_at: None,
    }
}

pub(crate) fn monitoring_share_status(record: &MonitoringShareRecord, now: u64) -> &'static str {
    if record.revoked_at.is_some() {
        "revoked"
    } else {
        match parse_timestamp_unix(&record.expires_at) {
            Some(expires) if expires > now => "active",
            Some(_) | None => "expired",
        }
    }
}

fn share_operator_audit_metadata(
    record: &MonitoringShareRecord,
    operator: &AuthContext,
) -> serde_json::Value {
    let target_client_ids = record.target_client_ids();
    base_monitoring_audit_metadata(
        operator,
        serde_json::json!({
            "share_id": record.id,
            "name": record.name,
            "selector_expression": record.selector_expression,
            "target_client_ids": target_client_ids,
            "target_count": record.targets.len(),
            "visibility": record.visibility,
            "expires_at": record.expires_at,
        }),
    )
}

fn share_target_updates_audit_metadata(
    replacements: &[MonitoringShareTargetReplacement],
    operator: &AuthContext,
) -> serde_json::Value {
    let changes = replacements
        .iter()
        .filter_map(|replacement| {
            let before = normalized_client_ids(&replacement.expected_share.target_client_ids());
            let after = normalized_client_ids(&replacement.next_client_ids);
            if before == after {
                return None;
            }
            let before_set = before.iter().cloned().collect::<BTreeSet<_>>();
            let after_set = after.iter().cloned().collect::<BTreeSet<_>>();
            Some(serde_json::json!({
                "share_id": replacement.expected_share.id,
                "name": replacement.expected_share.name,
                "selector_expression": replacement.expected_share.selector_expression,
                "before_target_count": before.len(),
                "after_target_count": after.len(),
                "added_client_ids": after_set.difference(&before_set).cloned().collect::<Vec<_>>(),
                "removed_client_ids": before_set.difference(&after_set).cloned().collect::<Vec<_>>(),
            }))
        })
        .collect::<Vec<_>>();
    let share_ids = changes
        .iter()
        .filter_map(|change| change.get("share_id").cloned())
        .collect::<Vec<_>>();
    base_monitoring_audit_metadata(
        operator,
        serde_json::json!({
            "share_ids": share_ids,
            "changes": changes,
        }),
    )
}

fn share_definition_update_audit_metadata(
    update: &MonitoringShareDefinitionUpdate,
    operator: &AuthContext,
) -> serde_json::Value {
    let before = normalized_client_ids(&update.expected_share.target_client_ids());
    let after = normalized_client_ids(&update.next_client_ids);
    let before_set = before.iter().cloned().collect::<BTreeSet<_>>();
    let after_set = after.iter().cloned().collect::<BTreeSet<_>>();
    base_monitoring_audit_metadata(
        operator,
        serde_json::json!({
            "share_id": update.expected_share.id,
            "before": {
                "name": update.expected_share.name,
                "selector_expression": update.expected_share.selector_expression,
                "target_client_ids": before,
                "target_count": before_set.len(),
                "visibility": update.expected_share.visibility,
                "updated_at": update.expected_share.updated_at,
            },
            "after": {
                "name": update.next_name,
                "selector_expression": update.next_selector_expression,
                "target_client_ids": after,
                "target_count": after_set.len(),
                "visibility": update.next_visibility,
            },
            "added_client_ids": after_set.difference(&before_set).cloned().collect::<Vec<_>>(),
            "removed_client_ids": before_set.difference(&after_set).cloned().collect::<Vec<_>>(),
        }),
    )
}

fn share_visitor_audit_metadata(
    share: &MonitoringShareRecord,
    visitor_id: Uuid,
    remote_ip: &str,
    user_agent: Option<&str>,
) -> serde_json::Value {
    serde_json::json!({
        "result": "succeeded",
        "origin_kind": "public_share",
        "component": "monitoring-share-controller",
        "share_id": share.id,
        "visitor_id": visitor_id,
        "remote_ip": remote_ip,
        "user_agent": user_agent,
        "target_count": share.targets.len(),
        "visibility": share.visibility,
    })
}

fn system_information_view(
    os_release: Option<&str>,
    architecture: Option<&str>,
    cpu_model: Option<&str>,
    kernel_release: Option<&str>,
    virtualization: Option<&str>,
    reported_at: Option<String>,
    uptime_secs: Option<u64>,
    uptime_observed_at: Option<String>,
) -> Option<SystemInformationView> {
    let view = SystemInformationView {
        os_name: os_release.and_then(public_os_name),
        architecture: architecture.and_then(normalize_public_system_fact),
        cpu_model: cpu_model.and_then(normalize_public_system_fact),
        kernel_release: kernel_release.and_then(normalize_public_system_fact),
        virtualization: virtualization.and_then(normalize_public_system_fact),
        reported_at,
        uptime_secs,
        uptime_observed_at,
    };
    (view.os_name.is_some()
        || view.architecture.is_some()
        || view.cpu_model.is_some()
        || view.kernel_release.is_some()
        || view.virtualization.is_some()
        || view.uptime_secs.is_some())
    .then_some(view)
}

fn public_os_name(os_release: &str) -> Option<String> {
    let mut pretty_name = None;
    let mut name = None;
    let mut version = None;
    for line in os_release.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, raw_value)) = line.split_once('=') else {
            continue;
        };
        let value = raw_value.trim();
        let value = if value.len() >= 2
            && ((value.starts_with('"') && value.ends_with('"'))
                || (value.starts_with('\'') && value.ends_with('\'')))
        {
            &value[1..value.len() - 1]
        } else {
            value
        };
        match key.trim() {
            "PRETTY_NAME" => pretty_name = normalize_public_system_fact(value),
            "NAME" => name = normalize_public_system_fact(value),
            "VERSION" | "VERSION_ID" if version.is_none() => {
                version = normalize_public_system_fact(value)
            }
            _ => {}
        }
    }
    pretty_name.or_else(|| match (name, version) {
        (Some(name), Some(version)) => Some(format!("{name} {version}")),
        (Some(name), None) => Some(name),
        _ => None,
    })
}

fn normalize_public_system_fact(value: &str) -> Option<String> {
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    (!value.is_empty()
        && value.len() <= 255
        && !value.chars().any(|character| character.is_control()))
    .then_some(value)
}

fn validate_monitoring_share_targets(targets: &[MonitoringShareTargetRecord]) -> Result<()> {
    anyhow::ensure!(
        targets.len() <= 1_000,
        "monitoring_share_target_count_too_large"
    );
    let mut client_ids = HashSet::with_capacity(targets.len());
    let mut public_client_keys = HashSet::with_capacity(targets.len());
    for target in targets {
        anyhow::ensure!(
            !target.client_id.trim().is_empty() && client_ids.insert(target.client_id.as_str()),
            "monitoring_share_target_client_id_invalid"
        );
        anyhow::ensure!(
            target.public_client_key.len() == 64
                && target
                    .public_client_key
                    .bytes()
                    .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
                && public_client_keys.insert(target.public_client_key.as_str()),
            "monitoring_share_public_client_key_invalid"
        );
    }
    Ok(())
}

#[cfg(test)]
#[path = "tests_repository_monitoring.rs"]
mod tests;
