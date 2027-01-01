use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use anyhow::{Context, Result};
use sqlx::{types::Json as SqlJson, QueryBuilder, Row};
use tracing::warn;
use uuid::Uuid;
use vpsman_common::{
    adjusted_ospf_cost, tunnel_networks_overlap, tunnel_plan_global_networks,
    tunnel_topology_identity_hash, RuntimeTunnelManager, TunnelBuiltinCredentials,
    TunnelEndpointSide, TunnelKind, TunnelPlan, TunnelPlanInput,
};

use crate::{
    internal_operator::persisted_actor_id,
    model::*,
    repository::Repository,
    repository_key_lifecycle::{
        lock_postgres_client_lifecycles_in_tx, lock_postgres_definition_lifecycles_in_tx,
        lock_postgres_definitions_and_clients_in_tx, require_visible_postgres_clients_in_tx,
    },
    repository_network_observations::deactivate_postgres_automatic_observation_series_for_plan,
    repository_operational_alerts::reconcile_postgres_tunnel_alerts_for_clients_in_tx,
    repository_tunnel_credentials::{
        generate_tunnel_builtin_credentials, next_credential_generation,
        reconcile_tunnel_builtin_credentials,
    },
    unix_now,
};

#[derive(Clone, Copy)]
enum ControllerTunnelPlanPage {
    Automatic,
    Pending,
}

const TUNNEL_PLAN_MANAGEMENT_READ_LIMIT: usize = 1_000;

enum TunnelPlanRead {
    Plan(Box<TunnelPlanView>),
    Corrupt(Box<TunnelPlanCorruptView>),
}

pub(crate) struct TunnelPlanRecordAttempt {
    pub(crate) plan_id: Uuid,
    pub(crate) plan: Result<TunnelPlanView>,
}

pub(crate) struct TunnelPlanIdentity {
    pub(crate) enabled: bool,
    pub(crate) revision: i64,
    pub(crate) left_client_id: String,
    pub(crate) right_client_id: String,
}

#[derive(Clone, Debug)]
pub(crate) struct TunnelPlanLifecycleUpdate {
    pub(crate) plan_id: Uuid,
    pub(crate) expected_revision: i64,
    pub(crate) enabled: bool,
}

#[derive(Clone, Debug)]
pub(crate) enum TunnelPlanLifecycleUpdateResult {
    Updated(TunnelPlanView),
    Unchanged(TunnelPlanView),
    Rejected {
        plan_id: Uuid,
        error_code: &'static str,
    },
}

impl Repository {
    pub(crate) async fn list_tunnel_plans(&self) -> Result<Vec<TunnelPlanView>> {
        let reads = self
            .list_tunnel_plan_reads(TUNNEL_PLAN_MANAGEMENT_READ_LIMIT)
            .await?;
        let mut plans = Vec::with_capacity(reads.len());
        for read in reads {
            match read {
                TunnelPlanRead::Plan(plan) => plans.push(*plan),
                TunnelPlanRead::Corrupt(corrupt) => warn!(
                    event = "tunnel_plan_configuration_corrupt",
                    plan_id = %corrupt.id,
                    error = %corrupt.configuration_error,
                    "isolated malformed persisted tunnel plan"
                ),
            }
        }
        Ok(plans)
    }

    pub(crate) async fn list_tunnel_plan_items(&self) -> Result<Vec<TunnelPlanListItem>> {
        let reads = self
            .list_tunnel_plan_reads(TUNNEL_PLAN_MANAGEMENT_READ_LIMIT)
            .await?;
        Ok(reads
            .into_iter()
            .map(|read| match read {
                TunnelPlanRead::Plan(plan) => TunnelPlanListItem::Plan(plan),
                TunnelPlanRead::Corrupt(corrupt) => {
                    warn!(
                        event = "tunnel_plan_configuration_corrupt",
                        plan_id = %corrupt.id,
                        error = %corrupt.configuration_error,
                        "exposing malformed persisted tunnel plan to management"
                    );
                    TunnelPlanListItem::Corrupt(corrupt)
                }
            })
            .collect())
    }

    async fn list_tunnel_plan_reads(&self, limit: usize) -> Result<Vec<TunnelPlanRead>> {
        let limit = limit.max(1);
        let mut reads = match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    FROM tunnel_plans
                    WHERE deleted_at IS NULL
                    ORDER BY tunnel_plans.updated_at DESC, tunnel_plans.created_at DESC, id DESC
                    LIMIT $1
                    "#,
                )
                .bind(limit as i64)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| match tunnel_plan_from_row(&row) {
                        Ok(plan) => Ok(TunnelPlanRead::Plan(Box::new(plan))),
                        Err(error) => Ok(TunnelPlanRead::Corrupt(Box::new(
                            tunnel_plan_corrupt_from_row(&row, &error)?,
                        ))),
                    })
                    .collect::<Result<Vec<_>>>()?
            }
        };
        let apply_states = self
            .list_runtime_config_apply_records(None)
            .await?
            .into_iter()
            .map(|state| (state.client_id.clone(), state))
            .collect::<HashMap<_, _>>();
        for read in &mut reads {
            if let TunnelPlanRead::Plan(plan) = read {
                plan.left_runtime_config = tunnel_endpoint_runtime_config_state(
                    plan.id,
                    &plan.left_client_id,
                    plan.enabled,
                    apply_states.get(&plan.left_client_id),
                );
                plan.right_runtime_config = tunnel_endpoint_runtime_config_state(
                    plan.id,
                    &plan.right_client_id,
                    plan.enabled,
                    apply_states.get(&plan.right_client_id),
                );
            }
        }
        Ok(reads)
    }

    pub(crate) async fn list_automatic_tunnel_plan_ids_for_controller(
        &self,
        limit: usize,
    ) -> Result<Vec<Uuid>> {
        self.list_controller_tunnel_plan_ids_by_scan(ControllerTunnelPlanPage::Automatic, limit)
            .await
    }

    pub(crate) async fn list_pending_tunnel_plan_ids_for_reconciliation(
        &self,
        limit: usize,
    ) -> Result<Vec<Uuid>> {
        self.list_controller_tunnel_plan_ids_by_scan(ControllerTunnelPlanPage::Pending, limit)
            .await
    }

    async fn list_controller_tunnel_plan_ids_by_scan(
        &self,
        page: ControllerTunnelPlanPage,
        limit: usize,
    ) -> Result<Vec<Uuid>> {
        let limit = limit.max(1);
        match self {
            Self::Postgres(pool) => {
                let (predicate, scan_column) = match page {
                    ControllerTunnelPlanPage::Automatic => (
                        "enabled = TRUE AND plan->'ospf'->>'mode' = 'automatic'",
                        "automatic_ospf_scanned_at",
                    ),
                    ControllerTunnelPlanPage::Pending => {
                        ("ospf_status = 'pending'", "pending_ospf_reconciled_at")
                    }
                };
                let rows = sqlx::query(&format!(
                    r#"
                    SELECT id
                    FROM tunnel_plans
                    WHERE deleted_at IS NULL
                      AND {predicate}
                    ORDER BY {scan_column} ASC NULLS FIRST, id
                    LIMIT $1
                    "#
                ))
                .bind(limit as i64)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| row.try_get("id").map_err(Into::into))
                    .collect()
            }
        }
    }

    pub(crate) async fn tunnel_plan_record_attempts(
        &self,
        plan_ids: &[Uuid],
    ) -> Result<Vec<TunnelPlanRecordAttempt>> {
        if plan_ids.is_empty() {
            return Ok(Vec::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    FROM tunnel_plans
                    WHERE id = ANY($1::uuid[])
                      AND deleted_at IS NULL
                    "#,
                )
                .bind(plan_ids)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| {
                        let plan_id = row.try_get("id")?;
                        Ok(TunnelPlanRecordAttempt {
                            plan_id,
                            plan: tunnel_plan_from_row(&row),
                        })
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn mark_automatic_tunnel_plans_scanned(
        &self,
        plan_ids: &[Uuid],
    ) -> Result<()> {
        self.mark_controller_tunnel_plans_scanned(ControllerTunnelPlanPage::Automatic, plan_ids)
            .await
    }

    pub(crate) async fn mark_pending_tunnel_plans_reconciled(
        &self,
        plan_ids: &[Uuid],
    ) -> Result<()> {
        self.mark_controller_tunnel_plans_scanned(ControllerTunnelPlanPage::Pending, plan_ids)
            .await
    }

    async fn mark_controller_tunnel_plans_scanned(
        &self,
        page: ControllerTunnelPlanPage,
        plan_ids: &[Uuid],
    ) -> Result<()> {
        if plan_ids.is_empty() {
            return Ok(());
        }
        match self {
            Self::Postgres(pool) => {
                let scan_column = match page {
                    ControllerTunnelPlanPage::Automatic => "automatic_ospf_scanned_at",
                    ControllerTunnelPlanPage::Pending => "pending_ospf_reconciled_at",
                };
                sqlx::query(&format!(
                    "UPDATE tunnel_plans SET {scan_column} = now() WHERE id = ANY($1::uuid[])"
                ))
                .bind(plan_ids)
                .execute(pool)
                .await?;
                Ok(())
            }
        }
    }

    pub(crate) async fn get_tunnel_plan(&self, id: Uuid) -> Result<Option<TunnelPlanView>> {
        let Some(mut plan) = self.get_tunnel_plan_record(id).await? else {
            return Ok(None);
        };
        self.enrich_tunnel_plan_runtime_config(&mut plan).await?;
        Ok(Some(plan))
    }

    async fn enrich_tunnel_plan_runtime_config(&self, plan: &mut TunnelPlanView) -> Result<()> {
        let left_state = self
            .list_runtime_config_apply_records(Some(&plan.left_client_id))
            .await?
            .into_iter()
            .next();
        let right_state = if plan.right_client_id == plan.left_client_id {
            left_state.clone()
        } else {
            self.list_runtime_config_apply_records(Some(&plan.right_client_id))
                .await?
                .into_iter()
                .next()
        };
        plan.left_runtime_config = tunnel_endpoint_runtime_config_state(
            plan.id,
            &plan.left_client_id,
            plan.enabled,
            left_state.as_ref(),
        );
        plan.right_runtime_config = tunnel_endpoint_runtime_config_state(
            plan.id,
            &plan.right_client_id,
            plan.enabled,
            right_state.as_ref(),
        );
        Ok(())
    }

    async fn enrich_committed_tunnel_plan_best_effort(
        &self,
        mut plan: TunnelPlanView,
    ) -> TunnelPlanView {
        if let Err(error) = self.enrich_tunnel_plan_runtime_config(&mut plan).await {
            warn!(
                %error,
                plan_id = %plan.id,
                "tunnel runtime-config enrichment after committed mutation"
            );
        }
        plan
    }

    pub(crate) async fn get_tunnel_plan_identity(
        &self,
        id: Uuid,
    ) -> Result<Option<TunnelPlanIdentity>> {
        match self {
            Self::Postgres(pool) => {
                let row = sqlx::query(
                    r#"
                    SELECT id, enabled, revision, left_client_id, right_client_id
                    FROM tunnel_plans
                    WHERE id = $1 AND deleted_at IS NULL
                    "#,
                )
                .bind(id)
                .fetch_optional(pool)
                .await?;
                row.map(|row| {
                    Ok(TunnelPlanIdentity {
                        enabled: row.try_get("enabled")?,
                        revision: row.try_get("revision")?,
                        left_client_id: row.try_get("left_client_id")?,
                        right_client_id: row.try_get("right_client_id")?,
                    })
                })
                .transpose()
            }
        }
    }

    pub(crate) async fn get_tunnel_plan_record(&self, id: Uuid) -> Result<Option<TunnelPlanView>> {
        Ok(match self {
            Self::Postgres(pool) => {
                let row = sqlx::query(
                    r#"
                    SELECT
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    FROM tunnel_plans
                    WHERE id = $1 AND deleted_at IS NULL
                    "#,
                )
                .bind(id)
                .fetch_optional(pool)
                .await?;
                row.as_ref().map(tunnel_plan_from_row).transpose()?
            }
        })
    }

    pub(crate) async fn validate_tunnel_plan_resource_conflicts(
        &self,
        plan: &TunnelPlan,
        excluded_plan_id: Option<Uuid>,
    ) -> Result<()> {
        match self {
            Self::Postgres(pool) => {
                let rows = fetch_postgres_tunnel_plan_resource_rows(pool, excluded_plan_id).await?;
                validate_postgres_tunnel_plan_resource_rows(plan, rows)
            }
        }
    }

    pub(crate) async fn tunnel_plan_reserved_networks(
        &self,
        excluded_plan_id: Option<Uuid>,
    ) -> Result<Vec<String>> {
        match self {
            Self::Postgres(pool) => {
                let rows = fetch_postgres_tunnel_plan_resource_rows(pool, excluded_plan_id).await?;
                let mut networks = BTreeSet::new();
                for row in rows {
                    let existing: SqlJson<TunnelPlan> = row.try_get("plan")?;
                    networks.extend(
                        tunnel_plan_global_networks(&existing.0)?
                            .into_iter()
                            .map(|network| network.to_string()),
                    );
                }
                Ok(networks.into_iter().collect())
            }
        }
    }

    pub(crate) async fn record_tunnel_plan(
        &self,
        input: &TunnelPlanInput,
        plan: &TunnelPlan,
        enabled: bool,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        // Creation accepts older input defaults, but newly saved configuration
        // must explicitly carry the current policy contract in both documents.
        let mut normalized_input = input.clone();
        normalized_input.ospf = plan.ospf.clone();
        let input = &normalized_input;
        let ospf_endpoint_status = if plan.ospf.is_some() && enabled {
            "unverified"
        } else {
            "disabled"
        };
        let plan_id = Uuid::new_v4();
        vpsman_common::validate_tunnel_link_local_addresses(plan_id, plan)?;
        let builtin_credentials = generate_tunnel_builtin_credentials(plan_id, plan, 1)?;
        let view = TunnelPlanView {
            id: plan_id,
            name: plan.name.clone(),
            kind: plan.kind,
            enabled,
            revision: 1,
            left_client_id: plan.left_client_id.clone(),
            right_client_id: plan.right_client_id.clone(),
            recommended_ospf_cost: plan.recommended_ospf_cost.map(i32::from),
            left_recommended_ospf_cost: plan.left_recommended_ospf_cost.map(i32::from),
            right_recommended_ospf_cost: plan.right_recommended_ospf_cost.map(i32::from),
            ospf_status: ospf_endpoint_status.to_string(),
            left_ospf_status: ospf_endpoint_status.to_string(),
            right_ospf_status: ospf_endpoint_status.to_string(),
            desired_ospf_cost: None,
            left_desired_ospf_cost: None,
            right_desired_ospf_cost: None,
            left_current_ospf_cost: None,
            right_current_ospf_cost: None,
            left_ospf_job_id: None,
            right_ospf_job_id: None,
            connection_assessment: "automatic".to_string(),
            connection_assessment_note: None,
            connection_assessed_at: None,
            connection_assessed_by: None,
            left_runtime_config: untracked_tunnel_runtime_config(&plan.left_client_id, enabled),
            right_runtime_config: untracked_tunnel_runtime_config(&plan.right_client_id, enabled),
            input: input.clone(),
            plan: plan.clone(),
            builtin_credentials,
            created_at: unix_now().to_string(),
            updated_at: chrono::Utc::now().to_rfc3339(),
            deleted_at: None,
            deleted_by: None,
            deleted_reason: None,
        };

        let persisted = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_tunnel_plan_write(
                    &mut tx,
                    &format!("tunnel-plan-name:{}", plan.name),
                    plan,
                    &[plan.left_client_id.clone(), plan.right_client_id.clone()],
                )
                .await?;
                validate_postgres_tunnel_plan_resource_conflicts(&mut tx, plan, None).await?;
                validate_postgres_tunnel_plan_adapter_references(&mut tx, plan).await?;
                lock_visible_postgres_tunnel_endpoints(
                    &mut tx,
                    plan_id,
                    &view.left_client_id,
                    &view.right_client_id,
                )
                .await?;
                let row = sqlx::query(
                    r#"
                    INSERT INTO tunnel_plans (
                        id, actor_id, name, kind, enabled,
                        left_client_id, right_client_id, input, plan,
                        builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                            $12, $12, $12)
                    ON CONFLICT (name) WHERE deleted_at IS NULL DO NOTHING
                    RETURNING id, revision, created_at::text AS created_at, updated_at::text AS updated_at
                    "#,
                )
                .bind(view.id)
                .bind(persisted_actor_id(operator))
                .bind(&view.name)
                .bind(tunnel_kind_name(view.kind))
                .bind(view.enabled)
                .bind(&view.left_client_id)
                .bind(&view.right_client_id)
                .bind(SqlJson(input))
                .bind(SqlJson(plan))
                .bind(view.builtin_credentials.as_ref().map(SqlJson))
                .bind(view.recommended_ospf_cost)
                .bind(&view.ospf_status)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| anyhow::anyhow!("tunnel_plan_name_conflict"))?;
                let persisted = TunnelPlanView {
                    id: row.try_get("id")?,
                    revision: row.try_get("revision")?,
                    created_at: row.try_get("created_at")?,
                    updated_at: row.try_get("updated_at")?,
                    ..view.clone()
                };
                insert_tunnel_audit(
                    &mut tx,
                    operator,
                    "network.tunnel_plan_created",
                    &persisted,
                    tunnel_plan_metadata(&persisted, operator),
                )
                .await?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                    &mut tx,
                    &[
                        persisted.left_client_id.clone(),
                        persisted.right_client_id.clone(),
                    ],
                )
                .await?;
                tx.commit().await?;
                persisted
            }
        };

        Ok(persisted)
    }

    pub(crate) async fn update_tunnel_plan(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        input: &TunnelPlanInput,
        plan: &TunnelPlan,
        enabled: bool,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let mut normalized_input = input.clone();
        normalized_input.ospf = plan.ospf.clone();
        let input = &normalized_input;
        vpsman_common::validate_tunnel_link_local_addresses(plan_id, plan)?;
        let previous = self
            .get_tunnel_plan_identity(plan_id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_not_found"))?;
        let mut affected_client_ids = HashSet::from([
            previous.left_client_id.clone(),
            previous.right_client_id.clone(),
            plan.left_client_id.clone(),
            plan.right_client_id.clone(),
        ])
        .into_iter()
        .collect::<Vec<_>>();
        affected_client_ids.sort();
        let ospf_endpoint_status = if plan.ospf.is_some() && enabled {
            "unverified"
        } else {
            "disabled"
        };
        let updated = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_tunnel_plan_write(
                    &mut tx,
                    &format!("tunnel-plan:{plan_id}"),
                    plan,
                    &affected_client_ids,
                )
                .await?;
                lock_visible_postgres_tunnel_endpoints(
                    &mut tx,
                    plan_id,
                    &plan.left_client_id,
                    &plan.right_client_id,
                )
                .await?;
                let existing_row = sqlx::query(
                    r#"
                    SELECT name, enabled, revision, input, plan, builtin_credentials
                    FROM tunnel_plans
                    WHERE id = $1 AND deleted_at IS NULL
                    FOR UPDATE
                    "#,
                )
                .bind(plan_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| anyhow::anyhow!("tunnel_plan_not_found"))?;
                let persisted_name: String = existing_row.try_get("name")?;
                let persisted_revision: i64 = existing_row.try_get("revision")?;
                if persisted_revision != expected_revision {
                    anyhow::bail!("tunnel_plan_snapshot_stale");
                }
                let previous_input: SqlJson<serde_json::Value> = existing_row.try_get("input")?;
                let rename_only = persisted_name != plan.name
                    && existing_row.try_get::<bool, _>("enabled")? == enabled
                    && serde_json::from_value::<TunnelPlanInput>(previous_input.0).is_ok_and(
                        |mut previous_input| {
                            previous_input.name.clone_from(&input.name);
                            previous_input == *input
                        },
                    );
                let previous_plan: SqlJson<serde_json::Value> = existing_row.try_get("plan")?;
                let previous_plan = serde_json::from_value::<TunnelPlan>(previous_plan.0);
                let previous_credentials = existing_row
                    .try_get::<Option<SqlJson<serde_json::Value>>, _>("builtin_credentials")?
                    .map(|value| serde_json::from_value::<TunnelBuiltinCredentials>(value.0))
                    .transpose();
                let builtin_credentials = match (&previous_plan, &previous_credentials) {
                    (Ok(previous_plan), Ok(previous_credentials)) => {
                        reconcile_tunnel_builtin_credentials(
                            plan_id,
                            Some(previous_plan),
                            previous_credentials.as_ref(),
                            plan,
                        )?
                    }
                    _ => {
                        let previous_plan_error =
                            previous_plan.as_ref().err().map(ToString::to_string);
                        let previous_credentials_error =
                            previous_credentials.as_ref().err().map(ToString::to_string);
                        warn!(
                            event = "tunnel_plan_configuration_repair",
                            %plan_id,
                            previous_plan_error = previous_plan_error.as_deref().unwrap_or("none"),
                            previous_credentials_error = previous_credentials_error
                                .as_deref()
                                .unwrap_or("none"),
                            "regenerating credentials while applying reviewed tunnel replacement"
                        );
                        let valid_previous_credentials =
                            previous_credentials.as_ref().ok().and_then(Option::as_ref);
                        let generation = match (valid_previous_credentials, plan.kind) {
                            (
                                Some(previous @ TunnelBuiltinCredentials::Wireguard { .. }),
                                TunnelKind::Wireguard,
                            )
                            | (
                                Some(previous @ TunnelBuiltinCredentials::Openvpn { .. }),
                                TunnelKind::Openvpn,
                            ) => next_credential_generation(previous)?,
                            _ => 1,
                        };
                        generate_tunnel_builtin_credentials(plan_id, plan, generation)?
                    }
                };
                validate_postgres_tunnel_plan_resource_conflicts(&mut tx, plan, Some(plan_id))
                    .await?;
                validate_postgres_tunnel_plan_adapter_references(&mut tx, plan).await?;
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET actor_id = $1,
                        name = $12,
                        kind = $2,
                        enabled = $3,
                        left_client_id = $4,
                        right_client_id = $5,
                        input = $6,
                        plan = $7,
                        builtin_credentials = $8,
                        recommended_ospf_cost = $9,
                        ospf_status = CASE WHEN $14 THEN ospf_status ELSE $10 END,
                        left_ospf_status = CASE WHEN $14 THEN left_ospf_status ELSE $10 END,
                        right_ospf_status = CASE WHEN $14 THEN right_ospf_status ELSE $10 END,
                        desired_ospf_cost = CASE WHEN $14 THEN desired_ospf_cost END,
                        left_desired_ospf_cost = CASE WHEN $14 THEN left_desired_ospf_cost END,
                        right_desired_ospf_cost = CASE WHEN $14 THEN right_desired_ospf_cost END,
                        left_current_ospf_cost = CASE WHEN $14 THEN left_current_ospf_cost END,
                        right_current_ospf_cost = CASE WHEN $14 THEN right_current_ospf_cost END,
                        left_ospf_job_id = CASE WHEN $14 THEN left_ospf_job_id END,
                        right_ospf_job_id = CASE WHEN $14 THEN right_ospf_job_id END,
                        connection_assessment = CASE WHEN $14 THEN connection_assessment ELSE 'automatic' END,
                        connection_assessment_note = CASE WHEN $14 THEN connection_assessment_note END,
                        connection_assessed_at = CASE WHEN $14 THEN connection_assessed_at END,
                        connection_assessed_by = CASE WHEN $14 THEN connection_assessed_by END,
                        revision = revision + 1,
                        updated_at = clock_timestamp()
                    WHERE id = $11
                      AND deleted_at IS NULL
                      AND revision = $13
                    RETURNING
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason
                    "#,
                )
                .bind(persisted_actor_id(operator))
                .bind(tunnel_kind_name(plan.kind))
                .bind(enabled)
                .bind(&plan.left_client_id)
                .bind(&plan.right_client_id)
                .bind(SqlJson(input))
                .bind(SqlJson(plan))
                .bind(builtin_credentials.as_ref().map(SqlJson))
                .bind(plan.recommended_ospf_cost.map(i32::from))
                .bind(ospf_endpoint_status)
                .bind(plan_id)
                .bind(&plan.name)
                .bind(expected_revision)
                .bind(rename_only)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|error| {
                    if error.as_database_error().and_then(|error| error.constraint())
                        == Some("tunnel_plans_active_name_idx")
                    {
                        anyhow::anyhow!("tunnel_plan_name_conflict")
                    } else {
                        error.into()
                    }
                })?
                .ok_or_else(|| anyhow::anyhow!("tunnel_plan_snapshot_stale"))?;
                let topology_identity_hash =
                    enabled.then(|| tunnel_topology_identity_hash(plan_id, plan));
                deactivate_postgres_automatic_observation_series_for_plan(
                    &mut tx,
                    plan_id,
                    topology_identity_hash.as_deref(),
                )
                .await?;
                let updated = tunnel_plan_from_row(&row)?;
                insert_tunnel_audit(
                    &mut tx,
                    operator,
                    "network.tunnel_plan_updated",
                    &updated,
                    tunnel_plan_metadata(&updated, operator),
                )
                .await?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(&mut tx, &affected_client_ids)
                    .await?;
                tx.commit().await?;
                updated
            }
        };

        Ok(updated)
    }

    pub(crate) async fn set_tunnel_plan_enabled(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        enabled: bool,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let result = self
            .set_tunnel_plans_enabled_bulk(
                &[TunnelPlanLifecycleUpdate {
                    plan_id,
                    expected_revision,
                    enabled,
                }],
                false,
                operator,
            )
            .await?
            .into_iter()
            .next()
            .context("tunnel_plan_lifecycle_result_missing")?;
        let plan = match result {
            TunnelPlanLifecycleUpdateResult::Updated(plan)
            | TunnelPlanLifecycleUpdateResult::Unchanged(plan) => plan,
            TunnelPlanLifecycleUpdateResult::Rejected { error_code, .. } => {
                anyhow::bail!(error_code)
            }
        };
        Ok(self.enrich_committed_tunnel_plan_best_effort(plan).await)
    }

    pub(crate) async fn set_tunnel_plans_enabled_bulk(
        &self,
        updates: &[TunnelPlanLifecycleUpdate],
        reapply: bool,
        operator: &AuthContext,
    ) -> Result<Vec<TunnelPlanLifecycleUpdateResult>> {
        anyhow::ensure!(
            (1..=1_000).contains(&updates.len()),
            "tunnel_plan_lifecycle_items_invalid"
        );
        let requested_ids = updates
            .iter()
            .map(|update| update.plan_id)
            .collect::<BTreeSet<_>>();
        anyhow::ensure!(
            requested_ids.len() == updates.len(),
            "tunnel_plan_lifecycle_items_duplicate"
        );
        let enabled = updates[0].enabled;
        anyhow::ensure!(
            updates.iter().all(|update| update.enabled == enabled),
            "tunnel_plan_lifecycle_action_mixed"
        );

        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let definition_ids = requested_ids
                    .iter()
                    .map(|plan_id| format!("tunnel-plan:{plan_id}"))
                    .collect::<Vec<_>>();
                lock_postgres_definition_lifecycles_in_tx(&mut tx, &definition_ids).await?;

                let locked_rows = sqlx::query(
                    r#"
                    SELECT
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    FROM tunnel_plans
                    WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
                    ORDER BY id
                    "#,
                )
                .bind(requested_ids.iter().copied().collect::<Vec<_>>())
                .fetch_all(&mut *tx)
                .await?;
                let plans = locked_rows
                    .into_iter()
                    .map(|row| {
                        let plan = tunnel_plan_from_row(&row)?;
                        Ok((plan.id, plan))
                    })
                    .collect::<Result<BTreeMap<_, _>>>()?;

                let mut required_client_ids = BTreeSet::new();
                for update in updates {
                    let Some(plan) = plans.get(&update.plan_id) else {
                        continue;
                    };
                    if plan.revision != update.expected_revision
                        || (reapply && plan.enabled != enabled)
                    {
                        continue;
                    }
                    if reapply || enabled || plan.enabled != enabled {
                        anyhow::ensure!(
                            plan.left_client_id != plan.right_client_id,
                            "tunnel_plan_endpoints_must_differ"
                        );
                        required_client_ids.insert(plan.left_client_id.clone());
                        required_client_ids.insert(plan.right_client_id.clone());
                    }
                }
                let required_client_ids = required_client_ids.into_iter().collect::<Vec<_>>();
                lock_postgres_client_lifecycles_in_tx(&mut tx, &required_client_ids).await?;
                let visible_client_ids = if required_client_ids.is_empty() {
                    BTreeSet::new()
                } else {
                    sqlx::query_scalar::<_, String>(
                        r#"
                        SELECT id
                        FROM visible_clients
                        WHERE id = ANY($1::text[])
                        ORDER BY id
                        FOR UPDATE
                        "#,
                    )
                    .bind(&required_client_ids)
                    .fetch_all(&mut *tx)
                    .await?
                    .into_iter()
                    .collect::<BTreeSet<_>>()
                };

                let mut changed = Vec::new();
                let mut results = BTreeMap::new();
                for update in updates {
                    let Some(plan) = plans.get(&update.plan_id) else {
                        results.insert(
                            update.plan_id,
                            TunnelPlanLifecycleUpdateResult::Rejected {
                                plan_id: update.plan_id,
                                error_code: "tunnel_plan_not_found",
                            },
                        );
                        continue;
                    };
                    if plan.revision != update.expected_revision
                        || (reapply && plan.enabled != enabled)
                    {
                        results.insert(
                            update.plan_id,
                            TunnelPlanLifecycleUpdateResult::Rejected {
                                plan_id: update.plan_id,
                                error_code: "tunnel_plan_snapshot_stale",
                            },
                        );
                        continue;
                    }
                    if (reapply || enabled || plan.enabled != enabled)
                        && (!visible_client_ids.contains(&plan.left_client_id)
                            || !visible_client_ids.contains(&plan.right_client_id))
                    {
                        results.insert(
                            update.plan_id,
                            TunnelPlanLifecycleUpdateResult::Rejected {
                                plan_id: update.plan_id,
                                error_code: "tunnel_plan_endpoint_agent_not_found",
                            },
                        );
                        continue;
                    }
                    if plan.enabled == enabled {
                        results.insert(
                            update.plan_id,
                            TunnelPlanLifecycleUpdateResult::Unchanged(plan.clone()),
                        );
                    } else {
                        changed.push((update, plan));
                    }
                }

                if !changed.is_empty() {
                    let changed_ids = changed
                        .iter()
                        .map(|(update, _)| update.plan_id)
                        .collect::<Vec<_>>();
                    let expected_revisions = changed
                        .iter()
                        .map(|(update, _)| update.expected_revision)
                        .collect::<Vec<_>>();
                    let ospf_statuses = changed
                        .iter()
                        .map(|(_, plan)| {
                            if enabled && plan.plan.ospf.is_some() {
                                "unverified"
                            } else {
                                "disabled"
                            }
                        })
                        .collect::<Vec<_>>();
                    let updated_rows = sqlx::query(
                        r#"
                        WITH requested(id, expected_revision, ospf_status) AS (
                            SELECT *
                            FROM unnest($1::uuid[], $2::bigint[], $3::text[])
                        )
                        UPDATE tunnel_plans AS target
                        SET enabled = $4,
                            actor_id = $5,
                            revision = target.revision + 1,
                            ospf_status = requested.ospf_status,
                            left_ospf_status = requested.ospf_status,
                            right_ospf_status = requested.ospf_status,
                            desired_ospf_cost = NULL,
                            left_desired_ospf_cost = NULL,
                            right_desired_ospf_cost = NULL,
                            left_current_ospf_cost = NULL,
                            right_current_ospf_cost = NULL,
                            left_ospf_job_id = NULL,
                            right_ospf_job_id = NULL,
                            connection_assessment = 'automatic',
                            connection_assessment_note = NULL,
                            connection_assessed_at = NULL,
                            connection_assessed_by = NULL,
                            updated_at = clock_timestamp()
                        FROM requested
                        WHERE target.id = requested.id
                          AND target.deleted_at IS NULL
                          AND target.revision = requested.expected_revision
                          AND target.enabled <> $4
                        RETURNING
                            target.id, target.name, target.kind, target.enabled, target.revision,
                            target.left_client_id, target.right_client_id,
                            target.input, target.plan, target.builtin_credentials,
                            target.recommended_ospf_cost,
                            target.ospf_status, target.left_ospf_status, target.right_ospf_status,
                            target.desired_ospf_cost, target.left_desired_ospf_cost, target.right_desired_ospf_cost, target.left_current_ospf_cost,
                            target.right_current_ospf_cost,
                            target.left_ospf_job_id, target.right_ospf_job_id,
                            target.connection_assessment, target.connection_assessment_note,
                            target.connection_assessed_at::text AS connection_assessed_at,
                            target.connection_assessed_by,
                            target.created_at::text AS created_at,
                            target.updated_at::text AS updated_at,
                            target.deleted_at::text AS deleted_at,
                            target.deleted_by, target.deleted_reason
                        "#,
                    )
                    .bind(&changed_ids)
                    .bind(&expected_revisions)
                    .bind(&ospf_statuses)
                    .bind(enabled)
                    .bind(persisted_actor_id(operator))
                    .fetch_all(&mut *tx)
                    .await?;
                    let updated = updated_rows
                        .into_iter()
                        .map(|row| {
                            let plan = tunnel_plan_from_row(&row)?;
                            Ok((plan.id, plan))
                        })
                        .collect::<Result<BTreeMap<_, _>>>()?;

                    if !enabled {
                        sqlx::query(
                            r#"
                            UPDATE network_observation_series
                            SET active = FALSE
                            WHERE plan_id = ANY($1::uuid[]) AND active = TRUE
                            "#,
                        )
                        .bind(&changed_ids)
                        .execute(&mut *tx)
                        .await?;
                    }

                    let action = if enabled {
                        "network.tunnel_plan_enabled"
                    } else {
                        "network.tunnel_plan_disabled"
                    };
                    let mut audit = QueryBuilder::new(
                        "INSERT INTO audit_logs \
                         (id, actor_id, action, target, command_hash, metadata) ",
                    );
                    audit.push_values(updated.values(), |mut values, plan| {
                        values
                            .push_bind(Uuid::new_v4())
                            .push_bind(persisted_actor_id(operator))
                            .push_bind(action)
                            .push_bind(format!("tunnel_plan:{}", plan.id))
                            .push_bind(Option::<String>::None)
                            .push_bind(tunnel_plan_enabled_metadata(plan, operator));
                    });
                    audit.build().execute(&mut *tx).await?;

                    let affected_client_ids = updated
                        .values()
                        .flat_map(|plan| {
                            [plan.left_client_id.clone(), plan.right_client_id.clone()]
                        })
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>();
                    reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                        &mut tx,
                        &affected_client_ids,
                    )
                    .await?;

                    for (update, _) in &changed {
                        if let Some(plan) = updated.get(&update.plan_id) {
                            results.insert(
                                update.plan_id,
                                TunnelPlanLifecycleUpdateResult::Updated(plan.clone()),
                            );
                        } else {
                            results.insert(
                                update.plan_id,
                                TunnelPlanLifecycleUpdateResult::Rejected {
                                    plan_id: update.plan_id,
                                    error_code: "tunnel_plan_snapshot_stale",
                                },
                            );
                        }
                    }
                }

                if reapply {
                    // There is no plan UPDATE to trigger a handoff. Enqueue
                    // once per endpoint while this revision is still locked.
                    let clients = results
                        .values()
                        .filter_map(|outcome| match outcome {
                            TunnelPlanLifecycleUpdateResult::Unchanged(plan) => Some(plan),
                            _ => None,
                        })
                        .flat_map(|plan| [&plan.left_client_id, &plan.right_client_id])
                        .cloned()
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>();
                    if !clients.is_empty() {
                        sqlx::query("SELECT enqueue_runtime_config_reconcile($1, $2, $3)")
                            .bind(&clients)
                            .bind(crate::runtime_config::RUNTIME_TUNNELS_RECONNECT_SYNC_REASON)
                            .bind(persisted_actor_id(operator))
                            .execute(&mut *tx)
                            .await?;
                    }
                }
                tx.commit().await?;
                updates
                    .iter()
                    .map(|update| {
                        results
                            .remove(&update.plan_id)
                            .context("tunnel_plan_lifecycle_result_missing")
                    })
                    .collect()
            }
        }
    }

    pub(crate) async fn rotate_tunnel_plan_credentials(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let existing = self
            .get_tunnel_plan_record(plan_id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_not_found"))?;
        if existing.revision != expected_revision {
            anyhow::bail!("tunnel_plan_snapshot_stale");
        }
        if existing.plan.runtime_control.manager != RuntimeTunnelManager::AgentBuiltin
            || !matches!(existing.kind, TunnelKind::Wireguard | TunnelKind::Openvpn)
        {
            anyhow::bail!("tunnel_plan_builtin_credentials_not_supported");
        }
        let generation = existing
            .builtin_credentials
            .as_ref()
            .map(next_credential_generation)
            .transpose()?
            .context("tunnel_plan_builtin_credentials_required")?;
        let credentials = generate_tunnel_builtin_credentials(plan_id, &existing.plan, generation)?
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_builtin_credentials_not_supported"))?;

        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_visible_postgres_tunnel_endpoints(
                    &mut tx,
                    plan_id,
                    &existing.left_client_id,
                    &existing.right_client_id,
                )
                .await?;
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET actor_id = $2,
                        builtin_credentials = $3,
                        revision = revision + 1,
                        updated_at = clock_timestamp()
                    WHERE id = $1
                      AND deleted_at IS NULL
                      AND revision = $4
                    RETURNING revision, updated_at::text AS updated_at
                    "#,
                )
                .bind(plan_id)
                .bind(persisted_actor_id(operator))
                .bind(SqlJson(&credentials))
                .bind(expected_revision)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| anyhow::anyhow!("tunnel_plan_snapshot_stale"))?;
                let rotated = TunnelPlanView {
                    revision: row.try_get("revision")?,
                    builtin_credentials: Some(credentials),
                    updated_at: row.try_get("updated_at")?,
                    ..existing
                };
                insert_tunnel_audit(
                    &mut tx,
                    operator,
                    "network.tunnel_plan_credentials_rotated",
                    &rotated,
                    tunnel_plan_metadata(&rotated, operator),
                )
                .await?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                    &mut tx,
                    &[
                        rotated.left_client_id.clone(),
                        rotated.right_client_id.clone(),
                    ],
                )
                .await?;
                tx.commit().await?;
                Ok(rotated)
            }
        }
    }

    pub(crate) async fn update_tunnel_connection_assessment(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        assessment: &str,
        note: Option<&str>,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let (assessment, note) = normalize_connection_assessment(assessment, note)?;
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET actor_id = $2,
                    revision = revision + 1,
                    connection_assessment = $3,
                        connection_assessment_note = $4,
                        connection_assessed_at = CASE WHEN $3 = 'automatic' THEN NULL ELSE now() END,
                        connection_assessed_by = CASE WHEN $3 = 'automatic' THEN NULL ELSE $2 END
                    WHERE id = $1
                      AND deleted_at IS NULL
                      AND revision = $5
                      AND (enabled = TRUE OR $3 = 'automatic')
                    RETURNING
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    "#,
                )
                .bind(plan_id)
                .bind(operator.operator.id)
                .bind(&assessment)
                .bind(&note)
                .bind(expected_revision)
                .fetch_optional(&mut *tx)
                .await?;
                let row = row.ok_or_else(|| anyhow::anyhow!("tunnel_plan_snapshot_stale"))?;
                let updated = tunnel_plan_from_row(&row)?;
                sqlx::query(
                    r#"
                    INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
                    VALUES ($1, $2, 'network.tunnel_connection_assessed', $3, NULL, $4)
                    "#,
                )
                .bind(Uuid::new_v4())
                .bind(persisted_actor_id(operator))
                .bind(format!("tunnel_plan:{plan_id}"))
                .bind(network_audit_metadata(
                    serde_json::json!({
                        "assessment": assessment,
                        "note": note,
                    }),
                    operator,
                    "succeeded",
                ))
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                Ok(self.enrich_committed_tunnel_plan_best_effort(updated).await)
            }
        }
    }

    pub(crate) async fn delete_tunnel_plan(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let existing = self
            .get_tunnel_plan(plan_id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_not_found"))?;
        let was_enabled = existing.enabled;
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_visible_postgres_tunnel_endpoints(
                    &mut tx,
                    plan_id,
                    &existing.left_client_id,
                    &existing.right_client_id,
                )
                .await?;
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET actor_id = $2,
                        revision = revision + 1,
                        enabled = FALSE,
                        builtin_credentials = NULL,
                        deleted_at = now(),
                        deleted_by = $2,
                        deleted_reason = 'operator_retired',
                        updated_at = clock_timestamp()
                    WHERE id = $1
                      AND deleted_at IS NULL
                      AND revision = $3
                    RETURNING revision, updated_at::text AS updated_at,
                              deleted_at::text AS deleted_at
                    "#,
                )
                .bind(plan_id)
                .bind(persisted_actor_id(operator))
                .bind(expected_revision)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| anyhow::anyhow!("tunnel_plan_snapshot_stale"))?;
                let deleted = TunnelPlanView {
                    enabled: false,
                    builtin_credentials: None,
                    left_runtime_config: retired_tunnel_runtime_config(
                        existing.left_runtime_config.clone(),
                        was_enabled,
                    ),
                    right_runtime_config: retired_tunnel_runtime_config(
                        existing.right_runtime_config.clone(),
                        was_enabled,
                    ),
                    revision: row.try_get("revision")?,
                    updated_at: row.try_get("updated_at")?,
                    deleted_at: row.try_get("deleted_at")?,
                    deleted_by: persisted_actor_id(operator),
                    deleted_reason: Some("operator_retired".to_string()),
                    ..existing
                };
                deactivate_postgres_automatic_observation_series_for_plan(&mut tx, plan_id, None)
                    .await?;
                insert_tunnel_audit(
                    &mut tx,
                    operator,
                    "network.tunnel_plan_deleted",
                    &deleted,
                    tunnel_plan_delete_metadata(&deleted, was_enabled, operator),
                )
                .await?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                    &mut tx,
                    &[
                        deleted.left_client_id.clone(),
                        deleted.right_client_id.clone(),
                    ],
                )
                .await?;
                tx.commit().await?;
                Ok(deleted)
            }
        }
    }

    pub(crate) async fn stage_tunnel_plan_ospf_jobs(
        &self,
        plan_id: Uuid,
        expected_revision: i64,
        expected_left_cost: Option<u16>,
        expected_right_cost: Option<u16>,
        desired_cost: Option<(u16, u16)>,
        left_job_id: Uuid,
        right_job_id: Uuid,
        operator: &AuthContext,
    ) -> Result<TunnelPlanView> {
        let existing = self
            .get_tunnel_plan_record(plan_id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_not_found"))?;
        validate_ospf_stage(
            &existing,
            expected_revision,
            expected_left_cost,
            expected_right_cost,
            desired_cost,
        )?;
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_visible_postgres_tunnel_endpoints(
                    &mut tx,
                    plan_id,
                    &existing.left_client_id,
                    &existing.right_client_id,
                )
                .await?;
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET actor_id = $2,
                        desired_ospf_cost = $3,
                        left_desired_ospf_cost = $9,
                        right_desired_ospf_cost = $10,
                        ospf_status = 'pending',
                        left_ospf_status = 'pending',
                        right_ospf_status = 'pending',
                        pending_ospf_reconciled_at = NULL,
                        left_ospf_job_id = $4,
                        right_ospf_job_id = $5,
                        updated_at = clock_timestamp()
                    WHERE id = $1
                      AND deleted_at IS NULL
                      AND enabled = TRUE
                      AND revision = $8
                      AND left_current_ospf_cost IS NOT DISTINCT FROM $6
                      AND right_current_ospf_cost IS NOT DISTINCT FROM $7
                      AND left_ospf_status <> 'pending'
                      AND right_ospf_status <> 'pending'
                    RETURNING
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    "#,
                )
                .bind(plan_id)
                .bind(persisted_actor_id(operator))
                .bind(desired_cost.and_then(|(left, right)| (left == right).then_some(i32::from(left))))
                .bind(left_job_id)
                .bind(right_job_id)
                .bind(expected_left_cost.map(i32::from))
                .bind(expected_right_cost.map(i32::from))
                .bind(expected_revision)
                .bind(desired_cost.map(|(left, _)| i32::from(left)))
                .bind(desired_cost.map(|(_, right)| i32::from(right)))
                .fetch_optional(&mut *tx)
                .await?;
                let row = row.ok_or_else(|| anyhow::anyhow!("tunnel_plan_ospf_snapshot_stale"))?;
                let updated = tunnel_plan_from_row(&row)?;
                sqlx::query(
                    r#"
                    INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
                    VALUES ($1, $2, 'network.ospf_jobs_staged', $3, NULL, $4)
                    "#,
                )
                .bind(Uuid::new_v4())
                .bind(persisted_actor_id(operator))
                .bind(format!("tunnel_plan:{plan_id}"))
                .bind(ospf_jobs_metadata(
                    &updated,
                    left_job_id,
                    right_job_id,
                    operator,
                ))
                .execute(&mut *tx)
                .await?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                    &mut tx,
                    &[
                        updated.left_client_id.clone(),
                        updated.right_client_id.clone(),
                    ],
                )
                .await?;
                tx.commit().await?;
                Ok(self.enrich_committed_tunnel_plan_best_effort(updated).await)
            }
        }
    }

    pub(crate) async fn record_tunnel_plan_ospf_job_result(
        &self,
        plan_id: Uuid,
        side: TunnelEndpointSide,
        job_id: Uuid,
        current_cost: Option<u16>,
        succeeded: bool,
    ) -> Result<Option<TunnelPlanView>> {
        match self {
            Self::Postgres(pool) => {
                let (status_column, cost_column, job_column) = match side {
                    TunnelEndpointSide::Left => (
                        "left_ospf_status",
                        "left_current_ospf_cost",
                        "left_ospf_job_id",
                    ),
                    TunnelEndpointSide::Right => (
                        "right_ospf_status",
                        "right_current_ospf_cost",
                        "right_ospf_job_id",
                    ),
                };
                let query = format!(
                    "UPDATE tunnel_plans SET {status_column} = $3, {cost_column} = $4, updated_at = clock_timestamp() \
                     WHERE id = $1 AND deleted_at IS NULL AND {job_column} = $2 \
                       AND {status_column} = 'pending' \
                     RETURNING enabled, plan, left_desired_ospf_cost, right_desired_ospf_cost, \
                        left_ospf_status, right_ospf_status, \
                        left_current_ospf_cost, right_current_ospf_cost"
                );
                let mut tx = pool.begin().await?;
                if lock_visible_postgres_tunnel_plan_endpoints(&mut tx, plan_id)
                    .await?
                    .is_none()
                {
                    return Ok(None);
                }
                let row = sqlx::query(&query)
                    .bind(plan_id)
                    .bind(job_id)
                    .bind(if succeeded { "verified" } else { "failed" })
                    .bind(current_cost.map(i32::from))
                    .fetch_optional(&mut *tx)
                    .await?;
                let Some(row) = row else {
                    return Ok(None);
                };
                let plan: SqlJson<TunnelPlan> = row.try_get("plan")?;
                let ospf_status = aggregate_ospf_status_fields(
                    row.try_get("enabled")?,
                    plan.0.ospf.is_some(),
                    row.try_get::<String, _>("left_ospf_status")?.as_str(),
                    row.try_get::<String, _>("right_ospf_status")?.as_str(),
                    row.try_get("left_desired_ospf_cost")?,
                    row.try_get("right_desired_ospf_cost")?,
                    row.try_get("left_current_ospf_cost")?,
                    row.try_get("right_current_ospf_cost")?,
                );
                let row = sqlx::query(
                    r#"
                    UPDATE tunnel_plans
                    SET ospf_status = $2, updated_at = clock_timestamp()
                    WHERE id = $1
                    RETURNING
                        id, name, kind, enabled, revision, left_client_id, right_client_id,
                        input, plan, builtin_credentials, recommended_ospf_cost,
                        ospf_status, left_ospf_status, right_ospf_status,
                        desired_ospf_cost, left_desired_ospf_cost, right_desired_ospf_cost, left_current_ospf_cost, right_current_ospf_cost,
                        left_ospf_job_id, right_ospf_job_id,
                        connection_assessment, connection_assessment_note,
                        connection_assessed_at::text AS connection_assessed_at,
                        connection_assessed_by,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at,
                        deleted_by, deleted_reason
                    "#,
                )
                .bind(plan_id)
                .bind(ospf_status)
                .fetch_one(&mut *tx)
                .await?;
                let updated = tunnel_plan_from_row(&row)?;
                reconcile_postgres_tunnel_alerts_for_clients_in_tx(
                    &mut tx,
                    &[
                        updated.left_client_id.clone(),
                        updated.right_client_id.clone(),
                    ],
                )
                .await?;
                tx.commit().await?;
                Ok(Some(
                    self.enrich_committed_tunnel_plan_best_effort(updated).await,
                ))
            }
        }
    }
}

fn tunnel_plan_from_row(row: &sqlx::postgres::PgRow) -> Result<TunnelPlanView> {
    let input: SqlJson<serde_json::Value> = row.try_get("input")?;
    let plan: SqlJson<serde_json::Value> = row.try_get("plan")?;
    let builtin_credentials = row
        .try_get::<Option<SqlJson<serde_json::Value>>, _>("builtin_credentials")?
        .map(|value| {
            serde_json::from_value(value.0).context("invalid persisted tunnel builtin credentials")
        })
        .transpose()?;
    let input = serde_json::from_value::<TunnelPlanInput>(input.0)
        .map_err(|error| anyhow::anyhow!("invalid persisted tunnel input: {error}"))?;
    let mut plan = serde_json::from_value::<TunnelPlan>(plan.0)
        .map_err(|error| anyhow::anyhow!("invalid persisted tunnel plan: {error}"))?;
    if let (Some(base), Some(config)) = (plan.recommended_ospf_cost, plan.ospf.as_ref()) {
        plan.left_recommended_ospf_cost =
            Some(adjusted_ospf_cost(base, config, TunnelEndpointSide::Left));
        plan.right_recommended_ospf_cost =
            Some(adjusted_ospf_cost(base, config, TunnelEndpointSide::Right));
    }
    Ok(TunnelPlanView {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        kind: parse_tunnel_kind(row.try_get::<String, _>("kind")?.as_str())?,
        enabled: row.try_get("enabled")?,
        revision: row.try_get("revision")?,
        left_client_id: row.try_get("left_client_id")?,
        right_client_id: row.try_get("right_client_id")?,
        recommended_ospf_cost: row.try_get("recommended_ospf_cost")?,
        left_recommended_ospf_cost: plan.left_recommended_ospf_cost.map(i32::from),
        right_recommended_ospf_cost: plan.right_recommended_ospf_cost.map(i32::from),
        ospf_status: row.try_get("ospf_status")?,
        left_ospf_status: row.try_get("left_ospf_status")?,
        right_ospf_status: row.try_get("right_ospf_status")?,
        desired_ospf_cost: row.try_get("desired_ospf_cost")?,
        left_desired_ospf_cost: row.try_get("left_desired_ospf_cost")?,
        right_desired_ospf_cost: row.try_get("right_desired_ospf_cost")?,
        left_current_ospf_cost: row.try_get("left_current_ospf_cost")?,
        right_current_ospf_cost: row.try_get("right_current_ospf_cost")?,
        left_ospf_job_id: row.try_get("left_ospf_job_id")?,
        right_ospf_job_id: row.try_get("right_ospf_job_id")?,
        connection_assessment: row.try_get("connection_assessment")?,
        connection_assessment_note: row.try_get("connection_assessment_note")?,
        connection_assessed_at: row.try_get("connection_assessed_at")?,
        connection_assessed_by: row.try_get("connection_assessed_by")?,
        left_runtime_config: untracked_tunnel_runtime_config(
            row.try_get::<String, _>("left_client_id")?.as_str(),
            row.try_get("enabled")?,
        ),
        right_runtime_config: untracked_tunnel_runtime_config(
            row.try_get::<String, _>("right_client_id")?.as_str(),
            row.try_get("enabled")?,
        ),
        input,
        plan,
        builtin_credentials,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        deleted_at: row.try_get("deleted_at")?,
        deleted_by: row.try_get("deleted_by")?,
        deleted_reason: row.try_get("deleted_reason")?,
    })
}

fn tunnel_plan_corrupt_from_row(
    row: &sqlx::postgres::PgRow,
    error: &anyhow::Error,
) -> Result<TunnelPlanCorruptView> {
    Ok(TunnelPlanCorruptView {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        kind: row.try_get("kind")?,
        enabled: row.try_get("enabled")?,
        revision: row.try_get("revision")?,
        left_client_id: row.try_get("left_client_id")?,
        right_client_id: row.try_get("right_client_id")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        deleted_at: row.try_get("deleted_at")?,
        configuration_error: format!("Persisted tunnel configuration is invalid: {error}"),
    })
}

fn untracked_tunnel_runtime_config(
    client_id: &str,
    enabled: bool,
) -> TunnelPlanEndpointRuntimeConfigView {
    TunnelPlanEndpointRuntimeConfigView {
        client_id: client_id.to_string(),
        desired: if enabled { "present" } else { "absent" }.to_string(),
        status: "not_dispatched".to_string(),
        job_id: None,
        error: None,
        updated_at: None,
    }
}

fn retired_tunnel_runtime_config(
    mut state: TunnelPlanEndpointRuntimeConfigView,
    was_enabled: bool,
) -> TunnelPlanEndpointRuntimeConfigView {
    state.desired = "absent".to_string();
    if was_enabled {
        state.status = "removal_required".to_string();
        state.job_id = None;
        state.error = None;
    }
    state
}

fn tunnel_endpoint_runtime_config_state(
    plan_id: Uuid,
    client_id: &str,
    enabled: bool,
    state: Option<&RuntimeConfigApplyStateRecord>,
) -> TunnelPlanEndpointRuntimeConfigView {
    let Some(state) = state else {
        return untracked_tunnel_runtime_config(client_id, enabled);
    };
    let desired = if enabled { "present" } else { "absent" };
    if let Some(pending_status) = state.pending_status.as_deref() {
        let pending_matches = state
            .pending_config
            .as_ref()
            .map(|config| runtime_config_contains_tunnel(config, plan_id) == enabled);
        if pending_matches != Some(false) {
            let status = match pending_status {
                "failed" => "failed",
                "queued" => "queued",
                _ => "pending",
            };
            return TunnelPlanEndpointRuntimeConfigView {
                client_id: client_id.to_string(),
                desired: desired.to_string(),
                status: status.to_string(),
                job_id: state.pending_job_id,
                error: state.pending_error.clone(),
                updated_at: state.pending_updated_at.clone(),
            };
        }
        return TunnelPlanEndpointRuntimeConfigView {
            client_id: client_id.to_string(),
            desired: desired.to_string(),
            status: "stale_pending".to_string(),
            job_id: state.pending_job_id,
            error: state.pending_error.clone(),
            updated_at: state.pending_updated_at.clone(),
        };
    }

    let status = match state.applied_config.as_ref() {
        Some(config) if runtime_config_contains_tunnel(config, plan_id) == enabled => {
            if enabled {
                "applied"
            } else {
                "removed"
            }
        }
        Some(_) if enabled => "not_applied",
        Some(_) => "removal_required",
        None => "not_dispatched",
    };
    TunnelPlanEndpointRuntimeConfigView {
        client_id: client_id.to_string(),
        desired: desired.to_string(),
        status: status.to_string(),
        job_id: state.applied_job_id,
        error: None,
        updated_at: state.applied_at.clone(),
    }
}

fn runtime_config_contains_tunnel(
    config: &vpsman_common::AgentRuntimeConfig,
    plan_id: Uuid,
) -> bool {
    let plan_id = plan_id.to_string();
    config
        .network
        .runtime_status_telemetry_plans
        .iter()
        .any(|plan| plan.plan_id.as_deref() == Some(plan_id.as_str()))
}

const TUNNEL_PLAN_RESOURCE_ROWS_QUERY: &str = r#"
    SELECT id, left_client_id, right_client_id, plan
    FROM tunnel_plans
    WHERE deleted_at IS NULL
      AND ($1::uuid IS NULL OR id <> $1)
    ORDER BY id
"#;

fn validate_tunnel_plan_resource_pair(
    requested: &TunnelPlan,
    requested_networks: &[ipnet::IpNet],
    existing: &TunnelPlan,
    existing_left_client_id: &str,
    existing_right_client_id: &str,
) -> Result<()> {
    let shares_endpoint = [
        requested.left_client_id.as_str(),
        requested.right_client_id.as_str(),
    ]
    .into_iter()
    .any(|client_id| client_id == existing_left_client_id || client_id == existing_right_client_id);
    anyhow::ensure!(
        !shares_endpoint || requested.interface_name != existing.interface_name,
        "tunnel_plan_interface_conflict"
    );
    let existing_networks = tunnel_plan_global_networks(existing)?;
    anyhow::ensure!(
        requested_networks.iter().all(|requested| existing_networks
            .iter()
            .all(|existing| !tunnel_networks_overlap(requested, existing))),
        "tunnel_plan_address_conflict"
    );
    let existing_ports = tunnel_plan_listener_resources(existing)
        .into_iter()
        .collect::<HashSet<_>>();
    anyhow::ensure!(
        tunnel_plan_listener_resources(requested)
            .into_iter()
            .all(|resource| !existing_ports.contains(&resource)),
        "tunnel_plan_listener_port_conflict"
    );
    Ok(())
}

fn tunnel_plan_listener_resources(plan: &TunnelPlan) -> Vec<(String, &'static str, u16)> {
    if plan.runtime_control.manager != RuntimeTunnelManager::AgentBuiltin {
        return Vec::new();
    }
    match plan.kind {
        TunnelKind::Fou => vec![
            (
                plan.left_client_id.clone(),
                "udp",
                plan.runtime_control.fou.port,
            ),
            (
                plan.right_client_id.clone(),
                "udp",
                plan.runtime_control.fou.port,
            ),
        ],
        TunnelKind::Wireguard => vec![
            (
                plan.left_client_id.clone(),
                "udp",
                plan.runtime_control.wireguard.left_listen_port,
            ),
            (
                plan.right_client_id.clone(),
                "udp",
                plan.runtime_control.wireguard.right_listen_port,
            ),
        ],
        TunnelKind::Openvpn => {
            let client_id = match plan.runtime_control.openvpn.listener_side {
                TunnelEndpointSide::Left => &plan.left_client_id,
                TunnelEndpointSide::Right => &plan.right_client_id,
            };
            let transport = match plan.runtime_control.openvpn.transport {
                vpsman_common::RuntimeTunnelOpenvpnTransport::Udp => "udp",
                vpsman_common::RuntimeTunnelOpenvpnTransport::Tcp => "tcp",
            };
            vec![(
                client_id.clone(),
                transport,
                plan.runtime_control.openvpn.port,
            )]
        }
        _ => Vec::new(),
    }
}

async fn fetch_postgres_tunnel_plan_resource_rows(
    pool: &sqlx::PgPool,
    excluded_plan_id: Option<Uuid>,
) -> Result<Vec<sqlx::postgres::PgRow>> {
    Ok(sqlx::query(TUNNEL_PLAN_RESOURCE_ROWS_QUERY)
        .bind(excluded_plan_id)
        .fetch_all(pool)
        .await?)
}

fn validate_postgres_tunnel_plan_resource_rows(
    requested: &TunnelPlan,
    rows: Vec<sqlx::postgres::PgRow>,
) -> Result<()> {
    let requested_networks = tunnel_plan_global_networks(requested)?;
    for row in rows {
        let existing: SqlJson<serde_json::Value> = row.try_get("plan")?;
        let existing = serde_json::from_value::<TunnelPlan>(existing.0)
            .map_err(|error| anyhow::anyhow!("invalid persisted tunnel plan: {error}"))?;
        validate_tunnel_plan_resource_pair(
            requested,
            &requested_networks,
            &existing,
            &row.try_get::<String, _>("left_client_id")?,
            &row.try_get::<String, _>("right_client_id")?,
        )?;
    }
    Ok(())
}

async fn validate_postgres_tunnel_plan_resource_conflicts(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    requested: &TunnelPlan,
    excluded_plan_id: Option<Uuid>,
) -> Result<()> {
    let rows = sqlx::query(TUNNEL_PLAN_RESOURCE_ROWS_QUERY)
        .bind(excluded_plan_id)
        .fetch_all(&mut **tx)
        .await?;
    validate_postgres_tunnel_plan_resource_rows(requested, rows)
}

async fn lock_postgres_tunnel_plan_write(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_identity: &str,
    requested: &TunnelPlan,
    affected_client_ids: &[String],
) -> Result<()> {
    let mut definitions = vec![plan_identity.to_string()];
    definitions.extend(tunnel_plan_resource_identities(requested)?);
    definitions.extend(
        tunnel_plan_adapter_references(requested)?
            .into_iter()
            .map(|reference| format!("network-adapter:{}", reference.id)),
    );
    lock_postgres_definitions_and_clients_in_tx(tx, &definitions, affected_client_ids).await
}

fn tunnel_plan_resource_identities(plan: &TunnelPlan) -> Result<Vec<String>> {
    // Different endpoints and prefix lengths can reserve overlapping subnets.
    // Configuration writes therefore serialize per global address family via
    // the existing advisory definition locks. These rare declaration writes
    // do not lock tables or block independent telemetry/read transactions.
    let mut identities = tunnel_plan_global_networks(plan)?
        .into_iter()
        .map(|network| match network {
            ipnet::IpNet::V4(_) => "tunnel-address-space:ipv4".to_string(),
            ipnet::IpNet::V6(_) => "tunnel-address-space:ipv6".to_string(),
        })
        .collect::<Vec<_>>();
    identities.extend(
        [plan.left_client_id.as_str(), plan.right_client_id.as_str()]
            .into_iter()
            .map(|client_id| format!("tunnel-interface:{client_id}:{}", plan.interface_name)),
    );
    identities.extend(tunnel_plan_listener_resources(plan).into_iter().map(
        |(client_id, transport, port)| format!("tunnel-listener:{client_id}:{transport}:{port}"),
    ));
    Ok(identities)
}

#[derive(Clone, Copy)]
struct TunnelPlanAdapterReference {
    id: Uuid,
    adapter_kind: &'static str,
}

fn tunnel_plan_adapter_references(plan: &TunnelPlan) -> Result<Vec<TunnelPlanAdapterReference>> {
    let mut references = Vec::with_capacity(4);
    let mut add_reference = |raw_id: &str, adapter_kind: &'static str| -> Result<()> {
        let id = Uuid::parse_str(raw_id)
            .map_err(|_| anyhow::anyhow!("tunnel_plan_adapter_definition_id_invalid"))?;
        if !references
            .iter()
            .any(|reference: &TunnelPlanAdapterReference| {
                reference.id == id && reference.adapter_kind == adapter_kind
            })
        {
            references.push(TunnelPlanAdapterReference { id, adapter_kind });
        }
        Ok(())
    };

    if plan.runtime_control.manager == RuntimeTunnelManager::CustomAdapter {
        let left_id = plan
            .runtime_control
            .left_adapter_definition_id
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_adapter_definition_id_invalid"))?;
        let right_id = plan
            .runtime_control
            .right_adapter_definition_id
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("tunnel_plan_adapter_definition_id_invalid"))?;
        add_reference(left_id, "runtime_tunnel")?;
        add_reference(right_id, "runtime_tunnel")?;
    }
    if let Some(ospf) = &plan.ospf {
        if let Some(id) = ospf.left_adapter_definition_id.as_deref() {
            add_reference(id, "routing_cost")?;
        }
        if let Some(id) = ospf.right_adapter_definition_id.as_deref() {
            add_reference(id, "routing_cost")?;
        }
    }
    Ok(references)
}

async fn validate_postgres_tunnel_plan_adapter_references(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan: &TunnelPlan,
) -> Result<()> {
    for reference in tunnel_plan_adapter_references(plan)? {
        let adapter_kind = sqlx::query_scalar::<_, String>(
            r#"
            SELECT adapter_kind
            FROM network_adapter_definitions
            WHERE id = $1
            FOR SHARE
            "#,
        )
        .bind(reference.id)
        .fetch_optional(&mut **tx)
        .await?;
        anyhow::ensure!(
            adapter_kind.as_deref() == Some(reference.adapter_kind),
            "tunnel_plan_adapter_definition_unavailable"
        );
    }
    Ok(())
}

async fn lock_visible_postgres_tunnel_endpoints(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_id: Uuid,
    left_client_id: &str,
    right_client_id: &str,
) -> Result<()> {
    anyhow::ensure!(
        left_client_id != right_client_id,
        "tunnel_plan_endpoints_must_differ"
    );
    lock_postgres_definitions_and_clients_in_tx(
        tx,
        &[format!("tunnel-plan:{plan_id}")],
        &[left_client_id.to_string(), right_client_id.to_string()],
    )
    .await?;
    require_visible_postgres_clients_in_tx(
        tx,
        &[left_client_id.to_string(), right_client_id.to_string()],
        "tunnel_plan_endpoint_agent_not_found",
    )
    .await?;
    Ok(())
}

async fn lock_visible_postgres_tunnel_plan_endpoints(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    plan_id: Uuid,
) -> Result<Option<(String, String)>> {
    lock_postgres_definition_lifecycles_in_tx(tx, &[format!("tunnel-plan:{plan_id}")]).await?;
    let endpoints = sqlx::query_as::<_, (String, String)>(
        r#"
        SELECT left_client_id, right_client_id
        FROM tunnel_plans
        WHERE id = $1 AND deleted_at IS NULL
        "#,
    )
    .bind(plan_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((left_client_id, right_client_id)) = endpoints else {
        return Ok(None);
    };
    lock_visible_postgres_tunnel_endpoints(tx, plan_id, &left_client_id, &right_client_id).await?;
    Ok(Some((left_client_id, right_client_id)))
}

fn validate_ospf_stage(
    plan: &TunnelPlanView,
    expected_revision: i64,
    expected_left_cost: Option<u16>,
    expected_right_cost: Option<u16>,
    desired_cost: Option<(u16, u16)>,
) -> Result<()> {
    if plan.revision != expected_revision {
        anyhow::bail!("tunnel_plan_ospf_snapshot_stale");
    }
    if !plan.enabled {
        anyhow::bail!("tunnel_plan_disabled");
    }
    if plan.plan.ospf.is_none() {
        anyhow::bail!("tunnel_plan_ospf_disabled");
    }
    if plan.left_ospf_status == "pending" || plan.right_ospf_status == "pending" {
        anyhow::bail!("tunnel_plan_ospf_job_in_progress");
    }
    if plan.left_current_ospf_cost != expected_left_cost.map(i32::from)
        || plan.right_current_ospf_cost != expected_right_cost.map(i32::from)
    {
        anyhow::bail!("tunnel_plan_ospf_snapshot_stale");
    }
    if desired_cost.is_some_and(|(left, right)| left == 0 || right == 0) {
        anyhow::bail!("tunnel_plan_ospf_cost_invalid");
    }
    Ok(())
}

fn normalize_connection_assessment(
    assessment: &str,
    note: Option<&str>,
) -> Result<(String, Option<String>)> {
    let assessment = assessment.trim();
    if assessment == "automatic" {
        return Ok((assessment.to_string(), None));
    }
    if !matches!(assessment, "connected" | "disconnected") {
        anyhow::bail!("invalid_tunnel_connection_assessment");
    }
    let note = note.map(str::trim).filter(|value| !value.is_empty());
    if note.is_none_or(|note| note.len() > 500 || note.chars().any(char::is_control)) {
        anyhow::bail!("tunnel_connection_assessment_note_required");
    }
    Ok((assessment.to_string(), note.map(str::to_string)))
}

fn aggregate_ospf_status_fields(
    enabled: bool,
    ospf_enabled: bool,
    left: &str,
    right: &str,
    left_desired_ospf_cost: Option<i32>,
    right_desired_ospf_cost: Option<i32>,
    left_current_ospf_cost: Option<i32>,
    right_current_ospf_cost: Option<i32>,
) -> &'static str {
    if !enabled || !ospf_enabled {
        return "disabled";
    }
    if left == "pending" || right == "pending" {
        return "pending";
    }
    if left == "verified" && right == "verified" {
        if left_desired_ospf_cost.is_some_and(|desired| left_current_ospf_cost != Some(desired))
            || right_desired_ospf_cost
                .is_some_and(|desired| right_current_ospf_cost != Some(desired))
        {
            return "stale";
        }
        return "verified";
    }
    if (left == "verified" && right == "failed") || (left == "failed" && right == "verified") {
        return "partial";
    }
    if left == "failed" || right == "failed" {
        return "failed";
    }
    if left == "stale" || right == "stale" {
        return "stale";
    }
    "unverified"
}

fn tunnel_plan_metadata(view: &TunnelPlanView, operator: &AuthContext) -> serde_json::Value {
    network_audit_metadata(
        serde_json::json!({
            "name": &view.name,
            "kind": tunnel_kind_name(view.kind),
            "enabled": view.enabled,
            "left_client_id": &view.left_client_id,
            "right_client_id": &view.right_client_id,
            "runtime_manager": runtime_manager_name(view.plan.runtime_control.manager),
            "runtime_topology_version": &view.plan.runtime_topology.version,
            "ospf_enabled": view.plan.ospf.is_some(),
            "recommended_ospf_cost": view.recommended_ospf_cost,
        }),
        operator,
        "succeeded",
    )
}

fn tunnel_plan_enabled_metadata(
    view: &TunnelPlanView,
    operator: &AuthContext,
) -> serde_json::Value {
    network_audit_metadata(
        serde_json::json!({
            "name": &view.name,
            "enabled": view.enabled,
            "left_client_id": &view.left_client_id,
            "right_client_id": &view.right_client_id,
            "ospf_status": &view.ospf_status,
        }),
        operator,
        "succeeded",
    )
}

fn tunnel_plan_delete_metadata(
    view: &TunnelPlanView,
    was_enabled: bool,
    operator: &AuthContext,
) -> serde_json::Value {
    network_audit_metadata(
        serde_json::json!({
            "name": &view.name,
            "revision": view.revision,
            "was_enabled": was_enabled,
            "left_client_id": &view.left_client_id,
            "right_client_id": &view.right_client_id,
            "interface_name": &view.plan.interface_name,
            "deleted_reason": &view.deleted_reason,
        }),
        operator,
        "succeeded",
    )
}

fn ospf_jobs_metadata(
    view: &TunnelPlanView,
    left_job_id: Uuid,
    right_job_id: Uuid,
    operator: &AuthContext,
) -> serde_json::Value {
    network_audit_metadata(
        serde_json::json!({
            "plan_id": view.id,
            "plan_name": &view.name,
            "desired_ospf_cost": view.desired_ospf_cost,
            "left_desired_ospf_cost": view.left_desired_ospf_cost,
            "right_desired_ospf_cost": view.right_desired_ospf_cost,
            "left_current_ospf_cost": view.left_current_ospf_cost,
            "right_current_ospf_cost": view.right_current_ospf_cost,
            "left_job_id": left_job_id,
            "right_job_id": right_job_id,
        }),
        operator,
        "requested",
    )
}

pub(crate) fn network_audit_metadata(
    mut metadata: serde_json::Value,
    operator: &AuthContext,
    result: &str,
) -> serde_json::Value {
    let fields = metadata
        .as_object_mut()
        .expect("network audit metadata must be an object");
    fields.insert("result".to_string(), serde_json::json!(result));
    if let Some(operator_id) = persisted_actor_id(operator) {
        fields.insert(
            "origin_kind".to_string(),
            serde_json::json!("operator_request"),
        );
        fields.insert(
            "component".to_string(),
            serde_json::json!("network-controller"),
        );
        fields.insert("operator_id".to_string(), serde_json::json!(operator_id));
        fields.insert(
            "operator_username".to_string(),
            serde_json::json!(&operator.operator.username),
        );
        fields.insert(
            "operator_role".to_string(),
            serde_json::json!(&operator.operator.role),
        );
        fields.insert(
            "operator_session_id".to_string(),
            serde_json::json!(operator.audit_session_id()),
        );
    } else {
        fields.insert(
            "origin_kind".to_string(),
            serde_json::json!("control_plane"),
        );
        fields.insert(
            "component".to_string(),
            serde_json::json!(&operator.operator.username),
        );
    }
    metadata
}

async fn insert_tunnel_audit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    operator: &AuthContext,
    action: &str,
    view: &TunnelPlanView,
    metadata: serde_json::Value,
) -> Result<()> {
    sqlx::query(
        r#"
        INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
        VALUES ($1, $2, $3, $4, NULL, $5)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(persisted_actor_id(operator))
    .bind(action)
    .bind(format!("tunnel_plan:{}", view.id))
    .bind(metadata)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn tunnel_kind_name(kind: TunnelKind) -> &'static str {
    match kind {
        TunnelKind::Gre => "gre",
        TunnelKind::Gre6 => "gre6",
        TunnelKind::Ipip => "ipip",
        TunnelKind::Sit => "sit",
        TunnelKind::Fou => "fou",
        TunnelKind::Openvpn => "openvpn",
        TunnelKind::Wireguard => "wireguard",
        TunnelKind::TunTap => "tun_tap",
        TunnelKind::Custom => "custom",
    }
}

fn parse_tunnel_kind(value: &str) -> Result<TunnelKind> {
    Ok(match value {
        "gre" => TunnelKind::Gre,
        "gre6" => TunnelKind::Gre6,
        "ipip" => TunnelKind::Ipip,
        "sit" => TunnelKind::Sit,
        "fou" => TunnelKind::Fou,
        "openvpn" => TunnelKind::Openvpn,
        "wireguard" => TunnelKind::Wireguard,
        "tun_tap" => TunnelKind::TunTap,
        "custom" => TunnelKind::Custom,
        _ => anyhow::bail!("invalid persisted tunnel kind: {value}"),
    })
}

fn runtime_manager_name(manager: RuntimeTunnelManager) -> &'static str {
    match manager {
        RuntimeTunnelManager::AgentBuiltin => "agent_builtin",
        RuntimeTunnelManager::ExternalObserved => "external_observed",
        RuntimeTunnelManager::CustomAdapter => "custom_adapter",
    }
}
