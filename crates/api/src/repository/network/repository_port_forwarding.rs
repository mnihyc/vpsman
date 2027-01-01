use std::{
    collections::{BTreeSet, HashMap},
    net::IpAddr,
};

use anyhow::{Context, Result};
use sqlx::{types::Json as SqlJson, Row};
use tracing::warn;
use uuid::Uuid;
use vpsman_common::{
    port_forwarding_desired_hash, validate_port_forward_rule, validate_port_forwarding_config,
    AgentPortForwardingConfig, PortForwardAddressFamily, PortForwardCleanupRule,
    PortForwardMapping, PortForwardMode, PortForwardPool, PortForwardProtocol, PortForwardRule,
    PortForwardRuntimeSnapshot, PortForwardRuntimeStatus, MAX_PORT_FORWARD_RULES,
};

use crate::{
    internal_operator::persisted_actor_id,
    model::AuthContext,
    model_port_forwarding::{
        normalize_port_forward_hostname, CreatePortForwardRuleRequest, PortForwardBulkAction,
        PortForwardBulkItem, PortForwardRuleCorruptView, PortForwardRuleListItem,
        PortForwardRuleRecord, PortForwardRuleView, PortForwardRuntimeRecord,
        UpdatePortForwardPool, UpdatePortForwardRuleRequest, UpdateTargetHostname,
    },
    repository::Repository,
    repository_key_lifecycle::lock_postgres_client_lifecycles_in_tx,
    repository_network_adapters::port_forward_adapter_from_definition,
    unix_now,
};

const PORT_FORWARD_MANAGEMENT_READ_LIMIT: usize = 1_000;

enum PortForwardRuleRead {
    Rule(Box<PortForwardRuleRecord>),
    Corrupt(Box<PortForwardRuleCorruptView>),
}

pub(crate) struct PortForwardRuleIdentity {
    pub(crate) client_id: String,
    pub(crate) enabled: bool,
    pub(crate) adapter_cleanup_pending: bool,
    pub(crate) revision: i64,
    pub(crate) deleted_at: Option<String>,
}

impl Repository {
    pub(crate) async fn list_port_forward_rules(&self) -> Result<Vec<PortForwardRuleView>> {
        let items = self.list_port_forward_rule_items().await?;
        let mut rules = Vec::with_capacity(items.len());
        for item in items {
            match item {
                PortForwardRuleListItem::Rule(rule) => rules.push(*rule),
                PortForwardRuleListItem::Corrupt(corrupt) => warn!(
                    event = "port_forward_rule_configuration_corrupt",
                    rule_id = %corrupt.id,
                    client_id = %corrupt.client_id,
                    error = %corrupt.configuration_error,
                    "isolated malformed persisted port-forward rule"
                ),
            }
        }
        Ok(rules)
    }

    pub(crate) async fn list_port_forward_rule_items(
        &self,
    ) -> Result<Vec<PortForwardRuleListItem>> {
        let reads = self
            .list_port_forward_rule_reads(true, PORT_FORWARD_MANAGEMENT_READ_LIMIT)
            .await?;
        let corrupt_clients = reads
            .iter()
            .filter_map(|read| match read {
                PortForwardRuleRead::Corrupt(rule) => Some(rule.client_id.clone()),
                PortForwardRuleRead::Rule(_) => None,
            })
            .collect::<std::collections::HashSet<_>>();
        let records = reads
            .iter()
            .filter_map(|read| match read {
                PortForwardRuleRead::Rule(rule) => Some((**rule).clone()),
                PortForwardRuleRead::Corrupt(_) => None,
            })
            .collect::<Vec<_>>();
        let client_ids = reads
            .iter()
            .map(|read| match read {
                PortForwardRuleRead::Rule(rule) => rule.client_id.clone(),
                PortForwardRuleRead::Corrupt(rule) => rule.client_id.clone(),
            })
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        let runtime = self.list_port_forward_runtime_records(&client_ids).await?;
        let mut expected_hashes = HashMap::new();
        for client_id in records
            .iter()
            .map(|record| record.client_id.clone())
            .collect::<std::collections::BTreeSet<_>>()
        {
            if corrupt_clients.contains(&client_id) {
                continue;
            }
            let config = config_from_records(
                &records
                    .iter()
                    .filter(|record| record.client_id == client_id)
                    .cloned()
                    .collect::<Vec<_>>(),
            )?;
            expected_hashes.insert(client_id, config.desired_hash);
        }
        let views = records
            .into_iter()
            .map(|record| {
                let runtime = runtime.get(&record.client_id);
                let expected_hash = expected_hashes
                    .get(&record.client_id)
                    .map(String::as_str)
                    .filter(|hash| !hash.is_empty());
                record_to_view(record, runtime, expected_hash)
            })
            .collect::<Vec<_>>();
        let mut views_by_id = views
            .into_iter()
            .map(|view| (view.id, view))
            .collect::<HashMap<_, _>>();
        Ok(reads
            .into_iter()
            .map(|read| match read {
                PortForwardRuleRead::Rule(rule) => PortForwardRuleListItem::Rule(Box::new(
                    views_by_id
                        .remove(&rule.id)
                        .expect("view exists for decoded port-forward rule"),
                )),
                PortForwardRuleRead::Corrupt(corrupt) => {
                    warn!(
                        event = "port_forward_rule_configuration_corrupt",
                        rule_id = %corrupt.id,
                        client_id = %corrupt.client_id,
                        error = %corrupt.configuration_error,
                        "exposing malformed persisted port-forward rule to management"
                    );
                    PortForwardRuleListItem::Corrupt(corrupt)
                }
            })
            .collect())
    }

    pub(crate) async fn get_port_forward_rule(
        &self,
        id: Uuid,
    ) -> Result<Option<PortForwardRuleView>> {
        Ok(self
            .list_port_forward_rules()
            .await?
            .into_iter()
            .find(|rule| rule.id == id))
    }

    pub(crate) async fn get_port_forward_rule_identity(
        &self,
        id: Uuid,
    ) -> Result<Option<PortForwardRuleIdentity>> {
        match self {
            Self::Postgres(pool) => {
                let row = sqlx::query(
                    r#"
                    SELECT id, client_id, enabled, revision,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        deleted_at::text AS deleted_at
                    FROM port_forward_rules
                    WHERE id = $1
                    "#,
                )
                .bind(id)
                .fetch_optional(pool)
                .await?;
                row.map(|row| {
                    Ok(PortForwardRuleIdentity {
                        client_id: row.try_get("client_id")?,
                        enabled: row.try_get("enabled")?,
                        adapter_cleanup_pending: row.try_get("adapter_cleanup_pending")?,
                        revision: row.try_get("revision")?,
                        deleted_at: row.try_get("deleted_at")?,
                    })
                })
                .transpose()
            }
        }
    }

    pub(crate) async fn port_forward_rule_configuration_error(
        &self,
        id: Uuid,
    ) -> Result<Option<String>> {
        let pool = match self {
            Self::Postgres(pool) => pool,
        };
        let configuration =
            sqlx::query("SELECT mappings, pool FROM port_forward_rules WHERE id = $1")
                .bind(id)
                .fetch_optional(pool)
                .await?;
        configuration
            .map(|row| {
                let mappings: SqlJson<serde_json::Value> = row.try_get("mappings")?;
                let pool: Option<SqlJson<serde_json::Value>> = row.try_get("pool")?;
                let error = serde_json::from_value::<Vec<PortForwardMapping>>(mappings.0)
                    .err()
                    .or_else(|| {
                        pool.and_then(|pool| {
                            serde_json::from_value::<PortForwardPool>(pool.0).err()
                        })
                    });
                Ok(error.map(|error| {
                    format!("Persisted port-forward configuration is invalid: {error}")
                }))
            })
            .transpose()
            .map(Option::flatten)
    }

    #[cfg(test)]
    pub(crate) async fn port_forwarding_config_for_client(
        &self,
        client_id: &str,
    ) -> Result<AgentPortForwardingConfig> {
        self.port_forwarding_configs_for_clients(&[client_id])
            .await?
            .remove(client_id)
            .context("port_forward_client_not_read")
    }

    /// What each server has to forward and to clean up, read once for all.
    pub(crate) async fn port_forwarding_configs_for_clients(
        &self,
        client_ids: &[&str],
    ) -> Result<HashMap<String, AgentPortForwardingConfig>> {
        let Self::Postgres(pool) = self;
        let mut records = HashMap::<String, Vec<PortForwardRuleRecord>>::new();
        for record in self
            .list_enabled_port_forward_rule_records(client_ids)
            .await?
        {
            records
                .entry(record.client_id.clone())
                .or_default()
                .push(record);
        }
        let mut removals = HashMap::<String, (bool, Vec<PortForwardCleanupRule>)>::new();
        for (client_id, rule_id, revision, native, owned) in
            sqlx::query_as::<_, (String, Uuid, i64, bool, bool)>(
                r#"
                SELECT * FROM (
                    SELECT client_id, id, revision,
                        mode <> 'custom_adapter' AND deleted_at IS NOT NULL AS native,
                        NOT (mode = 'custom_adapter' AND enabled AND deleted_at IS NULL)
                            AND EXISTS (
                                SELECT 1 FROM port_forward_adapter_owners
                                WHERE rule_id = port_forward_rules.id
                            ) AS owned
                    FROM port_forward_rules
                    WHERE client_id = ANY($1::text[])
                      AND removal_confirmed_at IS NULL AND forgotten_at IS NULL
                ) open
                WHERE native OR owned
                ORDER BY id
                "#,
            )
            .bind(client_ids)
            .fetch_all(pool)
            .await?
        {
            let (native_pending, rules) = removals.entry(client_id).or_default();
            *native_pending |= native;
            if owned {
                rules.push(PortForwardCleanupRule { rule_id, revision });
            }
        }
        client_ids
            .iter()
            .map(|client_id| {
                let mut config =
                    config_from_records(records.get(*client_id).map_or(&[], Vec::as_slice))?;
                (config.native_cleanup_pending, config.cleanup_rules) =
                    removals.get(*client_id).cloned().unwrap_or_default();
                if !config.cleanup_rules.is_empty() {
                    config.schema_version = config
                        .schema_version
                        .max(vpsman_common::PORT_FORWARDING_MODES_SCHEMA_VERSION);
                }
                validate_port_forwarding_config(&config).map_err(|error| {
                    anyhow::anyhow!("port_forward_desired_state_invalid:{error}")
                })?;
                Ok((client_id.to_string(), config))
            })
            .collect()
    }

    pub(crate) async fn create_port_forward_rule(
        &self,
        request: &CreatePortForwardRuleRequest,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleView> {
        let target_hostname = if request.target_ip.is_none() {
            None
        } else {
            normalized_target_hostname(request.target_hostname.as_deref())?
        };
        let pool = normalized_pool(request.pool.clone())?;
        let now = unix_now().to_string();
        let mut candidate = PortForwardRuleRecord {
            id: Uuid::new_v4(),
            actor_id: persisted_actor_id(operator),
            client_id: request.client_id.clone(),
            name: request.name.trim().to_string(),
            protocol: request.protocol,
            mode: request.mode,
            address_family: stored_address_family(
                request.mode,
                request.address_family,
                request.target_ip,
                pool.as_ref(),
            ),
            adapter_definition_id: request.adapter_definition_id,
            adapter: None,
            adapter_cleanup_pending: request.mode == PortForwardMode::CustomAdapter
                && request.enabled,
            target_ip: request.target_ip,
            target_hostname,
            mappings: request.mappings.clone(),
            pool,
            masquerade: request.mode == PortForwardMode::Dnat && request.masquerade,
            enabled: request.enabled,
            revision: 1,
            created_at: now.clone(),
            updated_at: now,
            deleted_at: None,
            deleted_by: None,
            deleted_reason: None,
            removal_confirmed_at: None,
            forgotten_at: None,
            forget_reason: None,
        };
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                lock_postgres_port_forward_client(&mut tx, &candidate.client_id).await?;
                ensure_postgres_port_forward_client_active(&mut tx, &candidate.client_id).await?;
                resolve_postgres_port_forward_adapter(&mut tx, &mut candidate).await?;
                let existing =
                    select_postgres_port_forward_rules_for_client(&mut tx, &candidate.client_id)
                        .await?;
                ensure_candidate_valid(&candidate, &existing, None)?;
                sqlx::query(
                    r#"
                    INSERT INTO port_forward_rules (
                        id, actor_id, client_id, name, protocol, target_ip, target_hostname,
                        mappings, masquerade, enabled, mode, address_family, adapter_definition_id, pool
                    )
                    VALUES ($1, $2, $3, $4, $5, $6::inet, $7, $8, $9, $10, $11, $12, $13, $14)
                    "#,
                )
                .bind(candidate.id)
                .bind(candidate.actor_id)
                .bind(&candidate.client_id)
                .bind(&candidate.name)
                .bind(protocol_name(candidate.protocol))
                .bind(candidate.target_ip.map(|ip| ip.to_string()))
                .bind(&candidate.target_hostname)
                .bind(SqlJson(&candidate.mappings))
                .bind(candidate.masquerade)
                .bind(candidate.enabled)
                .bind(mode_name(candidate.mode))
                .bind(candidate.address_family.map(family_name))
                .bind(candidate.adapter_definition_id)
                .bind(candidate.pool.as_ref().map(SqlJson))
                .execute(&mut *tx)
                .await?;
                record_requested_port_forward_adapter_owner(&mut tx, &candidate).await?;
                insert_port_forward_audit(
                    &mut tx,
                    "network.port_forward_rule_created",
                    &candidate,
                    operator,
                )
                .await?;
                tx.commit().await?;
            }
        }
        Ok(record_to_view(candidate, None, None))
    }

    pub(crate) async fn update_port_forward_rule(
        &self,
        id: Uuid,
        request: &UpdatePortForwardRuleRequest,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleView> {
        let target_hostname = normalized_target_hostname_update(&request.target_hostname)?;
        let persisted = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let client_id = select_postgres_port_forward_rule_client_id(&mut tx, id)
                    .await?
                    .context("port_forward_rule_not_found")?;
                lock_postgres_port_forward_client(&mut tx, &client_id).await?;
                ensure_postgres_port_forward_client_active(&mut tx, &client_id).await?;
                let current = sqlx::query(
                    r#"
                    SELECT id, actor_id, client_id, target_hostname, pool, enabled, revision,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                        removal_confirmed_at::text AS removal_confirmed_at,
                        forgotten_at::text AS forgotten_at, forget_reason
                    FROM port_forward_rules
                    WHERE id = $1
                    FOR UPDATE
                    "#,
                )
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .context("port_forward_rule_not_found")?;
                let deleted_at: Option<String> = current.try_get("deleted_at")?;
                anyhow::ensure!(deleted_at.is_none(), "port_forward_rule_not_found");
                let revision: i64 = current.try_get("revision")?;
                anyhow::ensure!(
                    revision == request.expected_revision,
                    "port_forward_rule_snapshot_stale"
                );
                let existing = select_postgres_port_forward_rules_for_client_excluding(
                    &mut tx,
                    &client_id,
                    Some(id),
                )
                .await?;
                let pool = match &request.pool {
                    UpdatePortForwardPool::Omitted => {
                        anyhow::ensure!(
                            current
                                .try_get::<Option<SqlJson<serde_json::Value>>, _>("pool")?
                                .is_none(),
                            "port_forward_pool_update_required"
                        );
                        None
                    }
                    UpdatePortForwardPool::Replace(pool) => normalized_pool(pool.clone())?,
                };
                let mut candidate = PortForwardRuleRecord {
                    id,
                    actor_id: persisted_actor_id(operator),
                    client_id,
                    name: request.name.trim().to_string(),
                    protocol: request.protocol,
                    mode: request.mode,
                    address_family: stored_address_family(
                        request.mode,
                        request.address_family,
                        request.target_ip,
                        pool.as_ref(),
                    ),
                    adapter_definition_id: request.adapter_definition_id,
                    adapter: None,
                    adapter_cleanup_pending: current
                        .try_get::<bool, _>("adapter_cleanup_pending")?
                        || (request.mode == PortForwardMode::CustomAdapter && request.enabled),
                    target_ip: request.target_ip,
                    target_hostname: if request.target_ip.is_none() {
                        None
                    } else {
                        target_hostname
                            .clone()
                            .unwrap_or(current.try_get("target_hostname")?)
                    },
                    mappings: request.mappings.clone(),
                    pool,
                    masquerade: request.mode == PortForwardMode::Dnat && request.masquerade,
                    enabled: request.enabled,
                    revision: revision + 1,
                    created_at: current.try_get("created_at")?,
                    updated_at: unix_now().to_string(),
                    deleted_at,
                    deleted_by: current.try_get("deleted_by")?,
                    deleted_reason: current.try_get("deleted_reason")?,
                    removal_confirmed_at: current.try_get("removal_confirmed_at")?,
                    forgotten_at: current.try_get("forgotten_at")?,
                    forget_reason: current.try_get("forget_reason")?,
                };
                resolve_postgres_port_forward_adapter(&mut tx, &mut candidate).await?;
                ensure_candidate_valid(&candidate, &existing, Some(id))?;
                let result = sqlx::query(
                    r#"
                    UPDATE port_forward_rules
                    SET actor_id = $3,
                        name = $4,
                        protocol = $5,
                        target_ip = $6::inet,
                        target_hostname = $7,
                        mappings = $8,
                        masquerade = $9,
                        enabled = $10,
                        mode = $11,
                        address_family = $12,
                        adapter_definition_id = $13,
                        pool = $14,
                        revision = revision + 1,
                        updated_at = now()
                    WHERE id = $1 AND revision = $2 AND deleted_at IS NULL
                    "#,
                )
                .bind(id)
                .bind(request.expected_revision)
                .bind(persisted_actor_id(operator))
                .bind(&candidate.name)
                .bind(protocol_name(candidate.protocol))
                .bind(candidate.target_ip.map(|ip| ip.to_string()))
                .bind(&candidate.target_hostname)
                .bind(SqlJson(&candidate.mappings))
                .bind(candidate.masquerade)
                .bind(candidate.enabled)
                .bind(mode_name(candidate.mode))
                .bind(candidate.address_family.map(family_name))
                .bind(candidate.adapter_definition_id)
                .bind(candidate.pool.as_ref().map(SqlJson))
                .execute(&mut *tx)
                .await?;
                anyhow::ensure!(
                    result.rows_affected() == 1,
                    "port_forward_rule_snapshot_stale"
                );
                record_requested_port_forward_adapter_owner(&mut tx, &candidate).await?;
                insert_port_forward_audit(
                    &mut tx,
                    "network.port_forward_rule_updated",
                    &candidate,
                    operator,
                )
                .await?;
                tx.commit().await?;
                candidate
            }
        };
        Ok(record_to_view(persisted, None, None))
    }

    pub(crate) async fn set_port_forward_rule_enabled(
        &self,
        id: Uuid,
        expected_revision: i64,
        enabled: bool,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleView> {
        let current = self
            .get_port_forward_rule_record(id)
            .await?
            .context("port_forward_rule_not_found")?;
        let request = UpdatePortForwardRuleRequest {
            expected_revision,
            name: current.name,
            protocol: current.protocol,
            mode: current.mode,
            address_family: current.address_family,
            adapter_definition_id: current.adapter_definition_id,
            target_ip: current.target_ip,
            target_hostname: UpdateTargetHostname::Preserve,
            mappings: current.mappings,
            pool: UpdatePortForwardPool::Replace(current.pool),
            masquerade: current.masquerade,
            enabled,
            confirmed: true,
        };
        self.update_port_forward_rule(id, &request, operator).await
    }

    pub(crate) async fn delete_port_forward_rule(
        &self,
        id: Uuid,
        expected_revision: i64,
        reason: Option<&str>,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleView> {
        let reason = normalize_reason(reason);
        let persisted = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let client_id = select_postgres_port_forward_rule_client_id(&mut tx, id)
                    .await?
                    .context("port_forward_rule_not_found")?;
                lock_postgres_port_forward_client(&mut tx, &client_id).await?;
                ensure_postgres_port_forward_client_active(&mut tx, &client_id).await?;
                let current = select_postgres_port_forward_rule(&mut tx, id)
                    .await?
                    .context("port_forward_rule_not_found")?;
                anyhow::ensure!(
                    current.revision == expected_revision,
                    "port_forward_rule_snapshot_stale"
                );
                let retire_immediately = is_never_applied_disabled_draft(&current);
                let row = sqlx::query(
                    r#"
                    UPDATE port_forward_rules
                    SET enabled = FALSE,
                        revision = revision + 1,
                        deleted_at = now(),
                        deleted_by = $3,
                        deleted_reason = $4,
                        removal_confirmed_at = CASE WHEN $5 THEN now() ELSE NULL END,
                        updated_at = now()
                    WHERE id = $1 AND revision = $2 AND deleted_at IS NULL
                    RETURNING id, actor_id, client_id, name, protocol,
                        host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                        masquerade, enabled, revision,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                        removal_confirmed_at::text AS removal_confirmed_at,
                        forgotten_at::text AS forgotten_at, forget_reason
                    "#,
                )
                .bind(id)
                .bind(expected_revision)
                .bind(persisted_actor_id(operator))
                .bind(reason)
                .bind(retire_immediately)
                .fetch_optional(&mut *tx)
                .await?
                .context("port_forward_rule_snapshot_stale")?;
                let persisted = port_forward_record_from_row(&row)?;
                insert_port_forward_audit(
                    &mut tx,
                    "network.port_forward_rule_deleted",
                    &persisted,
                    operator,
                )
                .await?;
                tx.commit().await?;
                persisted
            }
        };
        Ok(record_to_view(persisted, None, None))
    }

    pub(crate) async fn delete_corrupt_port_forward_rule(
        &self,
        id: Uuid,
        expected_revision: i64,
        reason: Option<&str>,
        configuration_error: &str,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleCorruptView> {
        let pool = match self {
            Self::Postgres(pool) => pool,
        };
        let reason = normalize_reason(reason);
        let mut tx = pool.begin().await?;
        let client_id = select_postgres_port_forward_rule_client_id(&mut tx, id)
            .await?
            .context("port_forward_rule_not_found")?;
        lock_postgres_port_forward_client(&mut tx, &client_id).await?;
        ensure_postgres_port_forward_client_active(&mut tx, &client_id).await?;
        let row = sqlx::query(
            r#"
            UPDATE port_forward_rules
            SET enabled = FALSE,
                revision = revision + 1,
                deleted_at = now(),
                deleted_by = $3,
                deleted_reason = $4,
                removal_confirmed_at = CASE
                    WHEN enabled = FALSE AND revision = 1 THEN now()
                    ELSE NULL
                END,
                updated_at = now()
            WHERE id = $1 AND revision = $2 AND deleted_at IS NULL
            RETURNING id, client_id, name, enabled, revision,
                created_at::text AS created_at, updated_at::text AS updated_at,
                deleted_at::text AS deleted_at,
                removal_confirmed_at::text AS removal_confirmed_at,
                forgotten_at::text AS forgotten_at
            "#,
        )
        .bind(id)
        .bind(expected_revision)
        .bind(persisted_actor_id(operator))
        .bind(reason)
        .fetch_optional(&mut *tx)
        .await?
        .context("port_forward_rule_snapshot_stale")?;
        let corrupt = PortForwardRuleCorruptView {
            id: row.try_get("id")?,
            client_id: row.try_get("client_id")?,
            name: row.try_get("name")?,
            enabled: row.try_get("enabled")?,
            revision: row.try_get("revision")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
            deleted_at: row.try_get("deleted_at")?,
            removal_confirmed_at: row.try_get("removal_confirmed_at")?,
            forgotten_at: row.try_get("forgotten_at")?,
            configuration_error: configuration_error.to_string(),
        };
        sqlx::query(
            r#"
            INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
            VALUES ($1, $2, 'network.port_forward_rule_deleted', $3, NULL, $4)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(persisted_actor_id(operator))
        .bind(format!("port_forward_rule:{id}"))
        .bind(port_forward_operator_metadata(
            serde_json::json!({
                "rule_id": id,
                "client_id": &corrupt.client_id,
                "name": &corrupt.name,
                "revision": corrupt.revision,
                "configuration_error": configuration_error,
            }),
            operator,
        ))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(corrupt)
    }

    pub(crate) async fn forget_port_forward_rule(
        &self,
        id: Uuid,
        expected_revision: i64,
        reason: Option<&str>,
        operator: &AuthContext,
    ) -> Result<PortForwardRuleView> {
        let reason = normalize_reason(reason).context("port_forward_forget_reason_required")?;
        let persisted = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let client_id = select_postgres_port_forward_rule_client_id(&mut tx, id)
                    .await?
                    .context("port_forward_rule_not_found")?;
                lock_postgres_port_forward_client(&mut tx, &client_id).await?;
                ensure_postgres_port_forward_client_active(&mut tx, &client_id).await?;
                let current = select_postgres_port_forward_rule(&mut tx, id)
                    .await?
                    .context("port_forward_rule_not_found")?;
                anyhow::ensure!(
                    current.revision == expected_revision,
                    "port_forward_rule_snapshot_stale"
                );
                anyhow::ensure!(
                    current.deleted_at.is_some()
                        && current.removal_confirmed_at.is_none()
                        && current.forgotten_at.is_none(),
                    "port_forward_rule_not_removal_pending"
                );
                let row = sqlx::query(
                    r#"
                    UPDATE port_forward_rules
                    SET revision = revision + 1,
                        forgotten_at = now(),
                        forgotten_by = $3,
                        forget_reason = $4,
                        updated_at = now()
                    WHERE id = $1 AND revision = $2
                      AND deleted_at IS NOT NULL
                      AND removal_confirmed_at IS NULL
                      AND forgotten_at IS NULL
                    RETURNING id, actor_id, client_id, name, protocol,
                        host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                        masquerade, enabled, revision,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                        removal_confirmed_at::text AS removal_confirmed_at,
                        forgotten_at::text AS forgotten_at, forget_reason
                    "#,
                )
                .bind(id)
                .bind(expected_revision)
                .bind(persisted_actor_id(operator))
                .bind(reason)
                .fetch_optional(&mut *tx)
                .await?
                .context("port_forward_rule_snapshot_stale")?;
                let persisted = port_forward_record_from_row(&row)?;
                sqlx::query("DELETE FROM port_forward_runtime_state WHERE client_id = $1")
                    .bind(&persisted.client_id)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("DELETE FROM port_forward_adapter_owners WHERE rule_id = $1")
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                insert_port_forward_audit(
                    &mut tx,
                    "network.port_forward_rule_forgotten",
                    &persisted,
                    operator,
                )
                .await?;
                tx.commit().await?;
                persisted
            }
        };
        Ok(record_to_view(persisted, None, None))
    }

    pub(crate) async fn bulk_mutate_port_forward_rules(
        &self,
        action: PortForwardBulkAction,
        items: &[PortForwardBulkItem],
        reason: Option<&str>,
        operator: &AuthContext,
    ) -> Result<Vec<PortForwardRuleView>> {
        anyhow::ensure!(!items.is_empty(), "port_forward_bulk_items_empty");
        anyhow::ensure!(
            items.len() <= MAX_PORT_FORWARD_RULES,
            "port_forward_bulk_too_many_items"
        );
        let mut ids = items.iter().map(|item| item.id).collect::<Vec<_>>();
        ids.sort_unstable();
        ids.dedup();
        anyhow::ensure!(ids.len() == items.len(), "port_forward_bulk_duplicate_item");
        if matches!(action, PortForwardBulkAction::Reapply) {
            let records = self.list_port_forward_rule_records(true).await?;
            let selected = validate_bulk_snapshots(records, items)?;
            anyhow::ensure!(
                selected.iter().all(|record| record.deleted_at.is_none()),
                "port_forward_rule_not_active"
            );
            return Ok(selected
                .into_iter()
                .map(|record| record_to_view(record, None, None))
                .collect());
        }

        let mut persisted = match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let identity_rows =
                    sqlx::query("SELECT id, client_id FROM port_forward_rules WHERE id = ANY($1)")
                        .bind(&ids)
                        .fetch_all(&mut *tx)
                        .await?;
                anyhow::ensure!(
                    identity_rows.len() == ids.len(),
                    "port_forward_rule_not_found"
                );
                let mut client_ids = identity_rows
                    .iter()
                    .map(|row| row.try_get::<String, _>("client_id"))
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                client_ids.sort();
                client_ids.dedup();
                for client_id in &client_ids {
                    lock_postgres_port_forward_client(&mut tx, client_id).await?;
                    ensure_postgres_port_forward_client_active(&mut tx, client_id).await?;
                }
                let selected_rows = sqlx::query(
                    r#"
                    SELECT id, actor_id, client_id, name, protocol,
                        host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                        masquerade, enabled, revision,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                        removal_confirmed_at::text AS removal_confirmed_at,
                        forgotten_at::text AS forgotten_at, forget_reason
                    FROM port_forward_rules
                    WHERE id = ANY($1)
                    FOR UPDATE
                    "#,
                )
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?;
                let selected = selected_rows
                    .iter()
                    .map(port_forward_record_from_row)
                    .collect::<Result<Vec<_>>>()?;
                let selected = validate_bulk_snapshots(selected, items)?;
                let now = unix_now().to_string();
                let mut candidates = Vec::with_capacity(selected.len());
                for mut record in selected {
                    apply_bulk_action(&mut record, action, &now, reason, operator)?;
                    candidates.push(record);
                }
                for client_id in &client_ids {
                    let mut all =
                        select_postgres_port_forward_rules_for_client(&mut tx, client_id).await?;
                    for candidate in candidates
                        .iter()
                        .filter(|record| &record.client_id == client_id)
                    {
                        if let Some(slot) = all.iter_mut().find(|record| record.id == candidate.id)
                        {
                            *slot = candidate.clone();
                        }
                    }
                    validate_all_enabled_records(&all)?;
                }
                let mut persisted = Vec::with_capacity(candidates.len());
                for candidate in &candidates {
                    let row = sqlx::query(
                        r#"
                        UPDATE port_forward_rules
                        SET actor_id = $3,
                            enabled = $4,
                            revision = revision + 1,
                            deleted_at = CASE WHEN $5 THEN now() ELSE NULL END,
                            deleted_by = $6,
                            deleted_reason = $7,
                            removal_confirmed_at = CASE WHEN $8 THEN now() ELSE NULL END,
                            updated_at = now()
                        WHERE id = $1 AND revision = $2
                        RETURNING id, actor_id, client_id, name, protocol,
                            host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                            masquerade, enabled, revision,
                            created_at::text AS created_at, updated_at::text AS updated_at,
                            deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                            removal_confirmed_at::text AS removal_confirmed_at,
                            forgotten_at::text AS forgotten_at, forget_reason
                        "#,
                    )
                    .bind(candidate.id)
                    .bind(candidate.revision - 1)
                    .bind(persisted_actor_id(operator))
                    .bind(candidate.enabled)
                    .bind(matches!(action, PortForwardBulkAction::Delete))
                    .bind(candidate.deleted_by)
                    .bind(&candidate.deleted_reason)
                    .bind(candidate.removal_confirmed_at.is_some())
                    .fetch_optional(&mut *tx)
                    .await?
                    .context("port_forward_rule_snapshot_stale")?;
                    let record = port_forward_record_from_row(&row)?;
                    record_requested_port_forward_adapter_owner(&mut tx, candidate).await?;
                    insert_port_forward_audit(
                        &mut tx,
                        bulk_audit_action(action),
                        &record,
                        operator,
                    )
                    .await?;
                    persisted.push(record);
                }
                tx.commit().await?;
                persisted
            }
        };
        persisted.sort_by(|left, right| {
            right
                .updated_at
                .cmp(&left.updated_at)
                .then_with(|| right.id.cmp(&left.id))
        });
        Ok(persisted
            .into_iter()
            .map(|record| record_to_view(record, None, None))
            .collect())
    }

    #[cfg(test)]
    pub(crate) async fn record_port_forward_runtime_snapshot(
        &self,
        client_id: &str,
        snapshot: &PortForwardRuntimeSnapshot,
    ) -> Result<()> {
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                record_postgres_port_forward_runtime_snapshot_in_tx(&mut tx, client_id, snapshot)
                    .await?;
                tx.commit().await?;
            }
        }
        Ok(())
    }

    async fn get_port_forward_rule_record(
        &self,
        id: Uuid,
    ) -> Result<Option<PortForwardRuleRecord>> {
        Ok(self
            .list_port_forward_rule_records(true)
            .await?
            .into_iter()
            .find(|record| record.id == id))
    }

    async fn list_port_forward_rule_records(
        &self,
        include_removal_pending: bool,
    ) -> Result<Vec<PortForwardRuleRecord>> {
        let reads = self
            .list_port_forward_rule_reads(
                include_removal_pending,
                PORT_FORWARD_MANAGEMENT_READ_LIMIT,
            )
            .await?;
        let mut records = Vec::with_capacity(reads.len());
        for read in reads {
            match read {
                PortForwardRuleRead::Rule(record) => records.push(*record),
                PortForwardRuleRead::Corrupt(corrupt) => warn!(
                    event = "port_forward_rule_configuration_corrupt",
                    rule_id = %corrupt.id,
                    client_id = %corrupt.client_id,
                    error = %corrupt.configuration_error,
                    "excluded malformed persisted port-forward rule from typed consumer"
                ),
            }
        }
        Ok(records)
    }

    async fn list_enabled_port_forward_rule_records(
        &self,
        client_ids: &[&str],
    ) -> Result<Vec<PortForwardRuleRecord>> {
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            SELECT id, actor_id, client_id, name, protocol,
                host(target_ip) AS target_ip, target_hostname, mappings, pool,
                mode, address_family, adapter_definition_id,
                EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                masquerade, enabled, revision,
                created_at::text AS created_at, updated_at::text AS updated_at,
                deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                removal_confirmed_at::text AS removal_confirmed_at,
                forgotten_at::text AS forgotten_at, forget_reason
            FROM port_forward_rules
            WHERE client_id = ANY($1::text[])
              AND deleted_at IS NULL AND enabled
            ORDER BY port_forward_rules.updated_at DESC, id DESC
            "#,
        )
        .bind(client_ids)
        .fetch_all(pool)
        .await?;
        let mut counts = HashMap::<String, usize>::new();
        rows.iter()
            .map(|row| {
                let rule_id: Uuid = row.try_get("id")?;
                let client_id: String = row.try_get("client_id")?;
                let record = port_forward_record_from_row(row).map_err(|error| {
                    anyhow::anyhow!(
                        "port_forward_rule_configuration_corrupt:{rule_id}:{client_id}:{error}"
                    )
                })?;
                let count = counts.entry(client_id).or_default();
                *count += 1;
                anyhow::ensure!(
                    *count <= MAX_PORT_FORWARD_RULES,
                    "port_forward_rule_limit_exceeded"
                );
                Ok(record)
            })
            .collect()
    }

    async fn list_port_forward_rule_reads(
        &self,
        include_removal_pending: bool,
        limit: usize,
    ) -> Result<Vec<PortForwardRuleRead>> {
        let limit = limit.max(1);
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT id, actor_id, client_id, name, protocol,
                        host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
                        masquerade, enabled, revision,
                        created_at::text AS created_at, updated_at::text AS updated_at,
                        deleted_at::text AS deleted_at, deleted_by, deleted_reason,
                        removal_confirmed_at::text AS removal_confirmed_at,
                        forgotten_at::text AS forgotten_at, forget_reason
                    FROM port_forward_rules
                    WHERE deleted_at IS NULL
                       OR ($1 AND removal_confirmed_at IS NULL AND forgotten_at IS NULL)
                    ORDER BY port_forward_rules.updated_at DESC, id DESC
                    LIMIT $2
                    "#,
                )
                .bind(include_removal_pending)
                .bind(limit as i64)
                .fetch_all(pool)
                .await?;
                rows.iter()
                    .map(|row| match port_forward_record_from_row(row) {
                        Ok(record) => Ok(PortForwardRuleRead::Rule(Box::new(record))),
                        Err(error) => Ok(PortForwardRuleRead::Corrupt(Box::new(
                            port_forward_corrupt_from_row(row, &error)?,
                        ))),
                    })
                    .collect()
            }
        }
    }

    async fn list_port_forward_runtime_records(
        &self,
        client_ids: &[String],
    ) -> Result<HashMap<String, PortForwardRuntimeRecord>> {
        if client_ids.is_empty() {
            return Ok(HashMap::new());
        }
        match self {
            Self::Postgres(pool) => {
                let rows = sqlx::query(
                    r#"
                    SELECT client_id, snapshot
                    FROM port_forward_runtime_state
                    WHERE client_id = ANY($1)
                    ORDER BY client_id
                    LIMIT $2
                    "#,
                )
                .bind(client_ids)
                .bind(client_ids.len() as i64)
                .fetch_all(pool)
                .await?;
                rows.into_iter()
                    .map(|row| {
                        let client_id: String = row.try_get("client_id")?;
                        let snapshot: SqlJson<serde_json::Value> = row.try_get("snapshot")?;
                        let decoded =
                            serde_json::from_value::<PortForwardRuntimeSnapshot>(snapshot.0);
                        let (snapshot, configuration_error) = match decoded {
                            Ok(snapshot) => (Some(snapshot), None),
                            Err(error) => {
                                let configuration_error = format!(
                                    "Persisted port-forward runtime snapshot is invalid: {error}"
                                );
                                warn!(
                                    event = "port_forward_runtime_snapshot_corrupt",
                                    client_id = %client_id,
                                    error = %configuration_error,
                                    "isolated malformed persisted port-forward runtime snapshot"
                                );
                                (None, Some(configuration_error))
                            }
                        };
                        Ok((
                            client_id,
                            PortForwardRuntimeRecord {
                                snapshot,
                                configuration_error,
                            },
                        ))
                    })
                    .collect::<std::result::Result<HashMap<_, _>, sqlx::Error>>()
                    .map_err(Into::into)
            }
        }
    }
}

/// Applies an agent runtime snapshot inside the caller's telemetry projection
/// transaction. Callers that also lock the client row must acquire this
/// client's port-forward fence first; taking it again here is transaction-local
/// and keeps this helper safe for callers that do not otherwise need the row.
pub(crate) async fn record_postgres_port_forward_runtime_snapshot_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
    snapshot: &PortForwardRuntimeSnapshot,
) -> Result<()> {
    lock_postgres_port_forward_client(tx, client_id).await?;
    if !postgres_port_forward_runtime_client_active(tx, client_id).await? {
        return Ok(());
    }
    let previous = sqlx::query_scalar::<_, SqlJson<serde_json::Value>>(
        "SELECT snapshot FROM port_forward_runtime_state WHERE client_id = $1",
    )
    .bind(client_id)
    .fetch_optional(&mut **tx)
    .await?;
    let previous = previous.and_then(|record| {
        match serde_json::from_value::<PortForwardRuntimeSnapshot>(record.0) {
            Ok(snapshot) => Some(snapshot),
            Err(error) => {
                warn!(
                    event = "port_forward_runtime_snapshot_corrupt",
                    client_id = %client_id,
                    error = %error,
                    "overwriting malformed persisted port-forward runtime snapshot"
                );
                None
            }
        }
    });
    let native_observed = snapshot.owned_table_present.is_some();
    let snapshot = carry_forward_owned_table_evidence(snapshot, previous.as_ref());
    let active_records = select_postgres_port_forward_rules_for_client(tx, client_id).await?;
    let owned_rule_ids = active_records
        .iter()
        .filter(|rule| rule.adapter_cleanup_pending)
        .map(|rule| rule.id)
        .collect::<BTreeSet<_>>();
    let expected = config_from_records(&active_records)?;
    let confirms_desired = if let Some(native_hash) = snapshot.native_desired_hash.as_deref() {
        let native_rules = expected
            .rules
            .iter()
            .filter(|rule| rule.mode != PortForwardMode::CustomAdapter)
            .cloned()
            .collect::<Vec<_>>();
        let expected_native_hash = if native_rules.is_empty() {
            String::new()
        } else {
            port_forwarding_desired_hash(&native_rules)
        };
        native_hash == expected_native_hash
    } else {
        native_observed
            && expected
                .rules
                .iter()
                .all(|rule| rule.mode == PortForwardMode::Dnat)
            && snapshot_confirms_desired(&snapshot, &expected)
    };
    let runtime_applied = sqlx::query(
        r#"
        INSERT INTO port_forward_runtime_state (client_id, snapshot, observed_at)
        VALUES ($1, $2, to_timestamp($3::double precision))
        ON CONFLICT (client_id) DO UPDATE
        SET snapshot = EXCLUDED.snapshot,
            observed_at = EXCLUDED.observed_at,
            updated_at = now()
        WHERE port_forward_runtime_state.observed_at <= EXCLUDED.observed_at
        "#,
    )
    .bind(client_id)
    .bind(SqlJson(&snapshot))
    .bind(snapshot.observed_unix as f64)
    .execute(&mut **tx)
    .await?
    .rows_affected()
        == 1;
    if runtime_applied {
        let removed_ids = snapshot
            .removed_rules
            .iter()
            .map(|rule| rule.rule_id)
            .collect::<Vec<_>>();
        let removed_revisions = snapshot
            .removed_rules
            .iter()
            .map(|rule| rule.revision)
            .collect::<Vec<_>>();
        if !removed_ids.is_empty() {
            sqlx::query("DELETE FROM port_forward_adapter_owners owner USING port_forward_rules rule WHERE owner.rule_id=rule.id AND rule.client_id=$1 AND (rule.id,rule.revision) IN (SELECT * FROM unnest($2::uuid[],$3::bigint[])) AND NOT (rule.mode='custom_adapter' AND rule.enabled AND rule.deleted_at IS NULL)")
            .bind(client_id).bind(&removed_ids).bind(&removed_revisions).execute(&mut **tx).await?;
        }
        let applied = snapshot
            .rules
            .iter()
            .filter(|rule| {
                owned_rule_ids.contains(&rule.rule_id)
                    && rule.status == Some(PortForwardRuntimeStatus::Applied)
            })
            .collect::<Vec<_>>();
        let applied_ids = applied.iter().map(|rule| rule.rule_id).collect::<Vec<_>>();
        let applied_revisions = applied.iter().map(|rule| rule.revision).collect::<Vec<_>>();
        let applied_modes = applied
            .iter()
            .map(|rule| mode_name(rule.mode))
            .collect::<Vec<_>>();
        if !applied_ids.is_empty() {
            sqlx::query("DELETE FROM port_forward_adapter_owners owner USING port_forward_rules rule WHERE owner.rule_id=rule.id AND rule.client_id=$1 AND rule.enabled AND rule.deleted_at IS NULL AND (rule.id,rule.revision,rule.mode) IN (SELECT * FROM unnest($2::uuid[],$3::bigint[],$4::text[])) AND (rule.mode<>'custom_adapter' OR owner.adapter_definition_id<>rule.adapter_definition_id)")
            .bind(client_id).bind(&applied_ids).bind(&applied_revisions).bind(&applied_modes).execute(&mut **tx).await?;
        }
        if confirms_desired || !removed_ids.is_empty() {
            sqlx::query(
            r#"
            UPDATE port_forward_rules
            SET removal_confirmed_at = now(), updated_at = now()
            WHERE client_id = $1
              AND deleted_at IS NOT NULL
              AND removal_confirmed_at IS NULL
              AND forgotten_at IS NULL
              AND ((NOT EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AND $2)
                   OR (mode = 'custom_adapter' AND (id,revision) IN (SELECT * FROM unnest($3::uuid[],$4::bigint[]))))
            "#,
        )
        .bind(client_id)
        .bind(confirms_desired)
        .bind(&removed_ids)
        .bind(&removed_revisions)
        .execute(&mut **tx)
        .await?;
        }
    }
    Ok(())
}

fn config_from_records(records: &[PortForwardRuleRecord]) -> Result<AgentPortForwardingConfig> {
    let mut rules = records
        .iter()
        .filter(|record| record.deleted_at.is_none() && record.enabled)
        .map(runtime_rule_from_record)
        .collect::<Vec<_>>();
    rules.sort_by_key(|rule| rule.id);
    let desired_hash = if rules.is_empty() {
        String::new()
    } else {
        port_forwarding_desired_hash(&rules)
    };
    let mut cleanup_rules = records
        .iter()
        .filter(|record| {
            record.adapter_cleanup_pending
                && record.forgotten_at.is_none()
                && record.removal_confirmed_at.is_none()
                && !(record.mode == PortForwardMode::CustomAdapter
                    && record.enabled
                    && record.deleted_at.is_none())
        })
        .map(|record| PortForwardCleanupRule {
            rule_id: record.id,
            revision: record.revision,
        })
        .collect::<Vec<_>>();
    cleanup_rules.sort_unstable_by_key(|rule| rule.rule_id);
    let config = AgentPortForwardingConfig {
        schema_version: if rules.iter().any(|rule| {
            rule.required_schema_version() >= vpsman_common::PORT_FORWARDING_POOLS_SCHEMA_VERSION
        }) {
            vpsman_common::PORT_FORWARDING_POOLS_SCHEMA_VERSION
        } else if !cleanup_rules.is_empty()
            || rules.iter().any(|rule| rule.mode != PortForwardMode::Dnat)
        {
            2
        } else {
            1
        },
        cleanup_rules,
        native_cleanup_pending: records.iter().any(|record| {
            record.mode != PortForwardMode::CustomAdapter
                && record.deleted_at.is_some()
                && record.removal_confirmed_at.is_none()
                && record.forgotten_at.is_none()
        }),
        desired_hash,
        rules,
    };
    validate_port_forwarding_config(&config)
        .map_err(|error| anyhow::anyhow!("port_forward_desired_state_invalid:{error}"))?;
    Ok(config)
}

fn snapshot_confirms_desired(
    snapshot: &PortForwardRuntimeSnapshot,
    expected: &AgentPortForwardingConfig,
) -> bool {
    match snapshot.status {
        PortForwardRuntimeStatus::Applied => {
            snapshot.desired_hash.as_deref() == Some(expected.desired_hash.as_str())
                && !expected.rules.is_empty()
        }
        PortForwardRuntimeStatus::Absent => expected.rules.is_empty(),
        _ => false,
    }
}

fn carry_forward_owned_table_evidence(
    incoming: &PortForwardRuntimeSnapshot,
    previous: Option<&PortForwardRuntimeSnapshot>,
) -> PortForwardRuntimeSnapshot {
    let mut snapshot = incoming.clone();
    if snapshot.owned_table_present.is_none() {
        snapshot.owned_table_present = previous.and_then(|record| record.owned_table_present);
    }
    snapshot
}

fn ensure_candidate_valid(
    candidate: &PortForwardRuleRecord,
    existing: &[PortForwardRuleRecord],
    replacing: Option<Uuid>,
) -> Result<()> {
    validate_record(candidate)?;
    let active_count = existing
        .iter()
        .filter(|record| record.deleted_at.is_none() && Some(record.id) != replacing)
        .count()
        + usize::from(candidate.deleted_at.is_none());
    anyhow::ensure!(
        active_count <= MAX_PORT_FORWARD_RULES,
        "port_forward_rule_limit_reached"
    );
    anyhow::ensure!(
        !existing.iter().any(|record| {
            record.deleted_at.is_none()
                && Some(record.id) != replacing
                && record.client_id == candidate.client_id
                && record.name == candidate.name
        }),
        "port_forward_rule_name_conflict"
    );
    let mut all = existing
        .iter()
        .filter(|record| record.deleted_at.is_none() && Some(record.id) != replacing)
        .cloned()
        .collect::<Vec<_>>();
    if candidate.deleted_at.is_none() {
        all.push(candidate.clone());
    }
    validate_all_enabled_records(&all)
}

fn validate_all_enabled_records(records: &[PortForwardRuleRecord]) -> Result<()> {
    let mut clients = records
        .iter()
        .filter(|record| record.deleted_at.is_none() && record.enabled)
        .map(|record| record.client_id.clone())
        .collect::<Vec<_>>();
    clients.sort();
    clients.dedup();
    for client_id in clients {
        config_from_records(
            &records
                .iter()
                .filter(|record| record.client_id == client_id)
                .cloned()
                .collect::<Vec<_>>(),
        )?;
    }
    Ok(())
}

fn validate_record(record: &PortForwardRuleRecord) -> Result<()> {
    anyhow::ensure!(
        record.pool.is_none() || record.target_hostname.is_none(),
        "port_forward_pool_hostname_not_applicable"
    );
    anyhow::ensure!(
        record.mode != PortForwardMode::Redirect || record.target_hostname.is_none(),
        "port_forward_redirect_hostname_not_applicable"
    );
    anyhow::ensure!(
        record.mode == PortForwardMode::CustomAdapter || record.adapter_definition_id.is_none(),
        "port_forward_adapter_not_applicable"
    );
    validate_port_forward_rule(&runtime_rule_from_record(record))
        .map_err(|error| anyhow::anyhow!("port_forward_rule_invalid:{error}"))
}

fn runtime_rule_from_record(record: &PortForwardRuleRecord) -> PortForwardRule {
    PortForwardRule {
        id: record.id,
        revision: record.revision,
        name: record.name.clone(),
        protocol: record.protocol,
        mode: record.mode,
        address_family: (record.mode == PortForwardMode::Redirect)
            .then_some(record.address_family)
            .flatten(),
        adapter: record.adapter.clone(),
        target_ip: record.target_ip,
        mappings: record.mappings.clone(),
        pool: record.pool.clone().map(|mut pool| {
            for row in &mut pool.upstreams {
                row.target_hostname = None;
            }
            pool
        }),
        masquerade: record.masquerade,
    }
}

fn apply_bulk_action(
    record: &mut PortForwardRuleRecord,
    action: PortForwardBulkAction,
    now: &str,
    reason: Option<&str>,
    operator: &AuthContext,
) -> Result<()> {
    anyhow::ensure!(record.deleted_at.is_none(), "port_forward_rule_not_active");
    let retire_immediately = is_never_applied_disabled_draft(record);
    record.actor_id = persisted_actor_id(operator);
    record.revision += 1;
    record.updated_at = now.to_string();
    match action {
        PortForwardBulkAction::Enable => {
            record.enabled = true;
            record.adapter_cleanup_pending |= record.mode == PortForwardMode::CustomAdapter;
        }
        PortForwardBulkAction::Disable => record.enabled = false,
        PortForwardBulkAction::Delete => {
            record.enabled = false;
            record.deleted_at = Some(now.to_string());
            record.deleted_by = persisted_actor_id(operator);
            record.deleted_reason = normalize_reason(reason);
            record.removal_confirmed_at = retire_immediately.then(|| now.to_string());
        }
        PortForwardBulkAction::Reapply => unreachable!("reapply does not mutate records"),
    }
    Ok(())
}

fn is_never_applied_disabled_draft(record: &PortForwardRuleRecord) -> bool {
    !record.enabled && record.revision == 1 && record.deleted_at.is_none()
}

fn validate_bulk_snapshots(
    records: Vec<PortForwardRuleRecord>,
    items: &[PortForwardBulkItem],
) -> Result<Vec<PortForwardRuleRecord>> {
    let mut selected = Vec::with_capacity(items.len());
    for item in items {
        let record = records
            .iter()
            .find(|record| record.id == item.id)
            .context("port_forward_rule_not_found")?;
        anyhow::ensure!(
            record.revision == item.expected_revision,
            "port_forward_rule_snapshot_stale"
        );
        selected.push(record.clone());
    }
    Ok(selected)
}

fn record_to_view(
    record: PortForwardRuleRecord,
    runtime: Option<&PortForwardRuntimeRecord>,
    expected_hash: Option<&str>,
) -> PortForwardRuleView {
    let desired_status = if record.deleted_at.is_some() {
        "removal_pending"
    } else if record.enabled {
        "enabled"
    } else {
        "disabled"
    };
    let snapshot = runtime.and_then(|runtime| runtime.snapshot.as_ref());
    let runtime_configuration_error =
        runtime.and_then(|runtime| runtime.configuration_error.as_deref());
    let rule_runtime = snapshot.and_then(|snapshot| {
        snapshot
            .rules
            .iter()
            .find(|stat| stat.rule_id == record.id && stat.revision == record.revision)
    });
    let runtime_is_current =
        snapshot.is_some_and(|snapshot| snapshot.desired_hash.as_deref() == expected_hash);
    let native_succeeded = snapshot.is_some_and(|snapshot| snapshot.native_desired_hash.is_some());
    let has_rule_status = rule_runtime.is_some_and(|rule| rule.status.is_some());
    let forwarding_enabled = snapshot
        .filter(|_| record.mode == PortForwardMode::Dnat)
        .and_then(|snapshot| {
            if record
                .target_ip
                .or_else(|| {
                    record
                        .pool
                        .as_ref()?
                        .upstreams
                        .first()
                        .map(|row| row.target_ip)
                })
                .is_some_and(|ip| ip.is_ipv4())
            {
                snapshot.ipv4_forwarding_enabled
            } else {
                snapshot.ipv6_forwarding_enabled
            }
        });
    let mut runtime_status = if record.deleted_at.is_some() {
        "removal_pending".to_string()
    } else if runtime_configuration_error.is_some() {
        "failed".to_string()
    } else if record.mode == PortForwardMode::CustomAdapter
        && !record.enabled
        && !record.adapter_cleanup_pending
    {
        "disabled".to_string()
    } else if snapshot.is_none() || !runtime_is_current {
        "pending".to_string()
    } else if !record.enabled
        && !record.adapter_cleanup_pending
        && snapshot.is_some_and(|snapshot| {
            if record.mode == PortForwardMode::CustomAdapter {
                snapshot.removed_rules.iter().any(|removed| {
                    removed.rule_id == record.id && removed.revision == record.revision
                })
            } else {
                native_succeeded
                    || matches!(
                        snapshot.status,
                        PortForwardRuntimeStatus::Applied | PortForwardRuntimeStatus::Absent
                    )
            }
        })
    {
        "disabled".to_string()
    } else {
        rule_runtime
            .and_then(|rule| rule.status)
            .or_else(|| {
                snapshot
                    .filter(|_| record.mode != PortForwardMode::CustomAdapter)
                    .map(|snapshot| snapshot.status)
            })
            .map(|status| runtime_status_name(status).to_string())
            .unwrap_or_else(|| "unknown".to_string())
    };
    if runtime_status == "applied" && forwarding_enabled == Some(false) {
        runtime_status = "applied_warning".to_string();
    }
    PortForwardRuleView {
        id: record.id,
        client_id: record.client_id,
        name: record.name,
        protocol: record.protocol,
        mode: record.mode,
        address_family: record.address_family,
        adapter_definition_id: record.adapter_definition_id,
        adapter_definition_name: record
            .adapter
            .as_ref()
            .map(|adapter| adapter.definition_name.clone()),
        target_ip: record.target_ip,
        target_hostname: record.target_hostname,
        mappings: record.mappings,
        pool: record.pool,
        upstream_observations: rule_runtime
            .filter(|_| runtime_is_current)
            .map(|stat| stat.upstream_observations.clone())
            .unwrap_or_default(),
        masquerade: record.masquerade,
        enabled: record.enabled,
        revision: record.revision,
        desired_status: desired_status.to_string(),
        runtime_status,
        nat_matches: if record.mode == PortForwardMode::CustomAdapter {
            None
        } else {
            Some(
                rule_runtime
                    .and_then(|stat| stat.nat_matches)
                    .unwrap_or_default(),
            )
        },
        desired_hash: expected_hash
            .filter(|hash| !hash.is_empty())
            .map(str::to_string),
        agent_desired_hash: snapshot.and_then(|snapshot| snapshot.desired_hash.clone()),
        observed_hash: snapshot
            .filter(|_| record.mode != PortForwardMode::CustomAdapter)
            .and_then(|snapshot| snapshot.observed_hash.clone()),
        nft_version: snapshot
            .filter(|_| record.mode != PortForwardMode::CustomAdapter)
            .and_then(|snapshot| snapshot.nft_version.clone()),
        forwarding_enabled,
        runtime_observed_unix: rule_runtime
            .and_then(|rule| rule.observed_unix)
            .or_else(|| snapshot.map(|snapshot| snapshot.observed_unix))
            .filter(|observed| *observed > 0),
        runtime_error_code: runtime_configuration_error
            .map(|_| "port_forward_runtime_snapshot_corrupt".to_string())
            .or_else(|| {
                rule_runtime
                    .filter(|_| runtime_is_current)
                    .and_then(|rule| rule.error_code.clone())
            })
            .or_else(|| {
                snapshot
                    .filter(|_| {
                        runtime_is_current
                            && record.mode != PortForwardMode::CustomAdapter
                            && !has_rule_status
                            && !native_succeeded
                    })
                    .and_then(|snapshot| snapshot.error_code.clone())
            }),
        runtime_error: runtime_configuration_error
            .map(str::to_string)
            .or_else(|| {
                rule_runtime
                    .filter(|_| runtime_is_current)
                    .and_then(|rule| rule.error_message.clone())
            })
            .or_else(|| {
                snapshot
                    .filter(|_| {
                        runtime_is_current
                            && record.mode != PortForwardMode::CustomAdapter
                            && !has_rule_status
                            && !native_succeeded
                    })
                    .and_then(|snapshot| snapshot.error_message.clone())
            }),
        created_at: record.created_at,
        updated_at: record.updated_at,
        deleted_at: record.deleted_at,
        removal_confirmed_at: record.removal_confirmed_at,
        forgotten_at: record.forgotten_at,
    }
}

fn runtime_status_name(status: PortForwardRuntimeStatus) -> &'static str {
    match status {
        PortForwardRuntimeStatus::Absent => "absent",
        PortForwardRuntimeStatus::Applied => "applied",
        PortForwardRuntimeStatus::Drifted => "drifted",
        PortForwardRuntimeStatus::Unsupported => "unsupported",
        PortForwardRuntimeStatus::Failed => "failed",
        PortForwardRuntimeStatus::Unknown => "unknown",
    }
}

fn protocol_name(protocol: PortForwardProtocol) -> &'static str {
    match protocol {
        PortForwardProtocol::Tcp => "tcp",
        PortForwardProtocol::Udp => "udp",
        PortForwardProtocol::Both => "both",
    }
}

fn parse_protocol(value: &str) -> Result<PortForwardProtocol> {
    match value {
        "tcp" => Ok(PortForwardProtocol::Tcp),
        "udp" => Ok(PortForwardProtocol::Udp),
        "both" => Ok(PortForwardProtocol::Both),
        _ => anyhow::bail!("invalid persisted port-forward protocol"),
    }
}

fn mode_name(mode: PortForwardMode) -> &'static str {
    match mode {
        PortForwardMode::Dnat => "dnat",
        PortForwardMode::Redirect => "redirect",
        PortForwardMode::CustomAdapter => "custom_adapter",
    }
}

fn parse_mode(value: &str) -> Result<PortForwardMode> {
    match value {
        "dnat" => Ok(PortForwardMode::Dnat),
        "redirect" => Ok(PortForwardMode::Redirect),
        "custom_adapter" => Ok(PortForwardMode::CustomAdapter),
        _ => anyhow::bail!("invalid persisted port-forward mode"),
    }
}

fn family_name(family: PortForwardAddressFamily) -> &'static str {
    match family {
        PortForwardAddressFamily::Ipv4 => "ipv4",
        PortForwardAddressFamily::Ipv6 => "ipv6",
        PortForwardAddressFamily::Both => "both",
    }
}

fn parse_family(value: &str) -> Result<PortForwardAddressFamily> {
    match value {
        "ipv4" => Ok(PortForwardAddressFamily::Ipv4),
        "ipv6" => Ok(PortForwardAddressFamily::Ipv6),
        "both" => Ok(PortForwardAddressFamily::Both),
        _ => anyhow::bail!("invalid persisted port-forward family"),
    }
}

fn stored_address_family(
    mode: PortForwardMode,
    requested: Option<PortForwardAddressFamily>,
    ip: Option<IpAddr>,
    pool: Option<&PortForwardPool>,
) -> Option<PortForwardAddressFamily> {
    match mode {
        PortForwardMode::Dnat => ip
            .or_else(|| pool?.upstreams.first().map(|row| row.target_ip))
            .map(|ip| {
                if ip.is_ipv4() {
                    PortForwardAddressFamily::Ipv4
                } else {
                    PortForwardAddressFamily::Ipv6
                }
            }),
        PortForwardMode::Redirect => Some(requested.unwrap_or(PortForwardAddressFamily::Ipv4)),
        PortForwardMode::CustomAdapter => None,
    }
}

async fn resolve_postgres_port_forward_adapter(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    record: &mut PortForwardRuleRecord,
) -> Result<()> {
    if let Some(id) = record.adapter_definition_id {
        let definition = sqlx::query_scalar::<_, SqlJson<crate::model::NetworkAdapterDefinitionView>>(
            "SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE id = $1 FOR SHARE"
        ).bind(id).fetch_optional(&mut **tx).await?
            .context("port_forward_adapter_definition_not_found")?;
        record.adapter = Some(port_forward_adapter_from_definition(&definition.0)?);
    }
    Ok(())
}

async fn record_requested_port_forward_adapter_owner(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    record: &PortForwardRuleRecord,
) -> Result<()> {
    if record.mode == PortForwardMode::CustomAdapter
        && record.enabled
        && record.deleted_at.is_none()
    {
        let definition_id = record
            .adapter_definition_id
            .context("port_forward_adapter_definition_required")?;
        sqlx::query("INSERT INTO port_forward_adapter_owners(rule_id,adapter_definition_id) VALUES($1,$2) ON CONFLICT DO NOTHING")
            .bind(record.id).bind(definition_id).execute(&mut **tx).await?;
    }
    Ok(())
}

fn normalized_pool(pool: Option<PortForwardPool>) -> Result<Option<PortForwardPool>> {
    pool.map(|mut pool| {
        for row in &mut pool.upstreams {
            row.target_hostname = normalized_target_hostname(row.target_hostname.as_deref())?;
        }
        Ok(pool)
    })
    .transpose()
}

fn normalized_target_hostname(value: Option<&str>) -> Result<Option<String>> {
    value
        .map(|hostname| {
            normalize_port_forward_hostname(hostname)
                .context("port_forward_target_hostname_invalid")
        })
        .transpose()
}

fn normalized_target_hostname_update(
    value: &UpdateTargetHostname,
) -> Result<Option<Option<String>>> {
    match value {
        UpdateTargetHostname::Preserve => Ok(None),
        UpdateTargetHostname::Clear => Ok(Some(None)),
        UpdateTargetHostname::Replace(hostname) => {
            Ok(Some(normalized_target_hostname(Some(hostname))?))
        }
    }
}

fn normalize_reason(reason: Option<&str>) -> Option<String> {
    reason
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(512).collect())
}

fn bulk_audit_action(action: PortForwardBulkAction) -> &'static str {
    match action {
        PortForwardBulkAction::Enable => "network.port_forward_rule_bulk_enabled",
        PortForwardBulkAction::Disable => "network.port_forward_rule_bulk_disabled",
        PortForwardBulkAction::Delete => "network.port_forward_rule_bulk_deleted",
        PortForwardBulkAction::Reapply => "network.port_forward_rule_bulk_reapplied",
    }
}

fn port_forward_audit_metadata(
    record: &PortForwardRuleRecord,
    operator: &AuthContext,
) -> serde_json::Value {
    port_forward_operator_metadata(
        serde_json::json!({
            "rule_id": record.id,
            "client_id": &record.client_id,
            "name": &record.name,
            "protocol": protocol_name(record.protocol),
            "mode": mode_name(record.mode),
            "address_family": record.address_family.map(family_name),
            "adapter_definition_id": record.adapter_definition_id,
            "target_ip": record.target_ip,
            "target_hostname": &record.target_hostname,
            "mappings": &record.mappings,
            "pool": &record.pool,
            "masquerade": record.masquerade,
            "enabled": record.enabled,
            "revision": record.revision,
            "deleted_at": &record.deleted_at,
            "deleted_reason": &record.deleted_reason,
            "forgotten_at": &record.forgotten_at,
            "forget_reason": &record.forget_reason,
        }),
        operator,
    )
}

fn port_forward_operator_metadata(
    mut metadata: serde_json::Value,
    operator: &AuthContext,
) -> serde_json::Value {
    let fields = metadata
        .as_object_mut()
        .expect("port-forward audit metadata must be an object");
    fields.insert("result".to_string(), serde_json::json!("succeeded"));
    if let Some(operator_id) = persisted_actor_id(operator) {
        fields.insert(
            "origin_kind".to_string(),
            serde_json::json!("operator_request"),
        );
        fields.insert(
            "component".to_string(),
            serde_json::json!("port-forward-controller"),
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

async fn insert_port_forward_audit(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    action: &str,
    record: &PortForwardRuleRecord,
    operator: &AuthContext,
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
    .bind(format!("port_forward_rule:{}", record.id))
    .bind(port_forward_audit_metadata(record, operator))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn port_forward_record_from_row(row: &sqlx::postgres::PgRow) -> Result<PortForwardRuleRecord> {
    let target_ip: Option<String> = row.try_get("target_ip")?;
    let definition: Option<SqlJson<crate::model::NetworkAdapterDefinitionView>> =
        row.try_get("adapter_definition")?;
    let address_family: Option<String> = row.try_get("address_family")?;
    let mappings: SqlJson<serde_json::Value> = row.try_get("mappings")?;
    let mappings = serde_json::from_value::<Vec<PortForwardMapping>>(mappings.0)
        .map_err(|error| anyhow::anyhow!("invalid persisted port-forward mappings: {error}"))?;
    Ok(PortForwardRuleRecord {
        id: row.try_get("id")?,
        actor_id: row.try_get("actor_id")?,
        client_id: row.try_get("client_id")?,
        name: row.try_get("name")?,
        protocol: parse_protocol(row.try_get("protocol")?)?,
        mode: parse_mode(row.try_get("mode")?)?,
        address_family: address_family.as_deref().map(parse_family).transpose()?,
        adapter_definition_id: row.try_get("adapter_definition_id")?,
        adapter: definition
            .map(|definition| port_forward_adapter_from_definition(&definition.0))
            .transpose()?,
        adapter_cleanup_pending: row.try_get("adapter_cleanup_pending")?,
        target_ip: target_ip
            .map(|ip| ip.parse::<IpAddr>().context("invalid persisted target IP"))
            .transpose()?,
        target_hostname: row.try_get("target_hostname")?,
        mappings,
        pool: row
            .try_get::<Option<SqlJson<PortForwardPool>>, _>("pool")?
            .map(|value| value.0),
        masquerade: row.try_get("masquerade")?,
        enabled: row.try_get("enabled")?,
        revision: row.try_get("revision")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        deleted_at: row.try_get("deleted_at")?,
        deleted_by: row.try_get("deleted_by")?,
        deleted_reason: row.try_get("deleted_reason")?,
        removal_confirmed_at: row.try_get("removal_confirmed_at")?,
        forgotten_at: row.try_get("forgotten_at")?,
        forget_reason: row.try_get("forget_reason")?,
    })
}

fn port_forward_corrupt_from_row(
    row: &sqlx::postgres::PgRow,
    error: &anyhow::Error,
) -> Result<PortForwardRuleCorruptView> {
    Ok(PortForwardRuleCorruptView {
        id: row.try_get("id")?,
        client_id: row.try_get("client_id")?,
        name: row.try_get("name")?,
        enabled: row.try_get("enabled")?,
        revision: row.try_get("revision")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        deleted_at: row.try_get("deleted_at")?,
        removal_confirmed_at: row.try_get("removal_confirmed_at")?,
        forgotten_at: row.try_get("forgotten_at")?,
        configuration_error: format!("Persisted port-forward configuration is invalid: {error}"),
    })
}

pub(crate) async fn lock_postgres_port_forward_client(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
) -> Result<()> {
    lock_postgres_client_lifecycles_in_tx(tx, &[client_id.to_string()]).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("vpsman:port-forwarding:{client_id}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub(crate) async fn lock_postgres_port_forward_clients(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_ids: &[String],
) -> Result<()> {
    lock_postgres_client_lifecycles_in_tx(tx, client_ids).await?;
    let lock_keys = client_ids
        .iter()
        .map(|client_id| format!("vpsman:port-forwarding:{client_id}"))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    sqlx::query(
        r#"
        SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
        FROM unnest($1::text[]) AS requested(lock_key)
        ORDER BY lock_key COLLATE "C"
        "#,
    )
    .bind(lock_keys)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(crate) async fn postgres_port_forwarding_blocked_clients_for_agent_delete(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_ids: &[String],
) -> Result<BTreeSet<String>> {
    let mut blocked = sqlx::query_scalar::<_, String>(
        r#"
        SELECT DISTINCT client_id
        FROM port_forward_rules
        WHERE client_id=ANY($1)
          AND (
                (deleted_at IS NULL AND enabled)
             OR EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id)
             OR (deleted_at IS NOT NULL AND removal_confirmed_at IS NULL AND forgotten_at IS NULL)
          )
        "#,
    )
    .bind(client_ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect::<BTreeSet<_>>();
    let snapshots = sqlx::query(
        r#"
        SELECT client_id, snapshot
        FROM port_forward_runtime_state
        WHERE client_id=ANY($1)
        ORDER BY client_id COLLATE "C"
        "#,
    )
    .bind(client_ids)
    .fetch_all(&mut **tx)
    .await?;
    for row in snapshots {
        let client_id: String = row.try_get("client_id")?;
        if blocked.contains(&client_id) {
            continue;
        }
        let snapshot = match serde_json::from_value::<PortForwardRuntimeSnapshot>(
            row.try_get::<SqlJson<serde_json::Value>, _>("snapshot")?.0,
        ) {
            Ok(snapshot) => snapshot,
            Err(error) => {
                warn!(
                    event = "port_forward_runtime_snapshot_corrupt",
                    client_id = %client_id,
                    error = %error,
                    "malformed runtime evidence conservatively blocks agent deletion"
                );
                blocked.insert(client_id);
                continue;
            }
        };
        if snapshot.rules.iter().any(|rule| {
            rule.mode == PortForwardMode::CustomAdapter
                && rule.status != Some(PortForwardRuntimeStatus::Absent)
        }) || snapshot.owned_table_present == Some(true)
            || (snapshot.owned_table_present.is_none()
                && matches!(
                    snapshot.status,
                    PortForwardRuntimeStatus::Applied | PortForwardRuntimeStatus::Drifted
                )
                && (!snapshot.rules.is_empty() || snapshot.observed_hash.is_some()))
        {
            blocked.insert(client_id);
        }
    }
    Ok(blocked)
}

pub(crate) async fn archive_postgres_port_forwarding_for_agent_deletes(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_ids: &[String],
    operator_id: Uuid,
    reason: Option<&str>,
) -> Result<HashMap<String, u64>> {
    let deleted_reason = reason
        .map(|reason| format!("vps_deleted: {reason}"))
        .unwrap_or_else(|| "vps_deleted".to_string());
    let rows = sqlx::query_scalar::<_, String>(
        r#"
        UPDATE port_forward_rules
        SET enabled=FALSE, revision=revision + 1, deleted_at=now(),
            deleted_by=$2, deleted_reason=$3, removal_confirmed_at=now(),
            updated_at=now()
        WHERE client_id=ANY($1) AND deleted_at IS NULL AND enabled=FALSE
        RETURNING client_id
        "#,
    )
    .bind(client_ids)
    .bind(operator_id)
    .bind(deleted_reason)
    .fetch_all(&mut **tx)
    .await?;
    sqlx::query("DELETE FROM port_forward_runtime_state WHERE client_id=ANY($1)")
        .bind(client_ids)
        .execute(&mut **tx)
        .await?;
    let mut counts = client_ids
        .iter()
        .map(|client_id| (client_id.clone(), 0_u64))
        .collect::<HashMap<_, _>>();
    for client_id in rows {
        *counts.entry(client_id).or_default() += 1;
    }
    Ok(counts)
}

async fn postgres_port_forward_client_active(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
) -> Result<bool> {
    Ok(
        sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM visible_clients WHERE id = $1)")
            .bind(client_id)
            .fetch_one(&mut **tx)
            .await?,
    )
}

async fn postgres_port_forward_runtime_client_active(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
) -> Result<bool> {
    Ok(sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM visible_clients WHERE id = $1 AND status <> 'revoked')",
    )
    .bind(client_id)
    .fetch_one(&mut **tx)
    .await?)
}

async fn ensure_postgres_port_forward_client_active(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
) -> Result<()> {
    anyhow::ensure!(
        postgres_port_forward_client_active(tx, client_id).await?,
        "port_forward_client_inactive"
    );
    Ok(())
}

async fn select_postgres_port_forward_rule_client_id(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
) -> Result<Option<String>> {
    Ok(
        sqlx::query_scalar::<_, String>("SELECT client_id FROM port_forward_rules WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?,
    )
}

async fn select_postgres_port_forward_rules_for_client(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
) -> Result<Vec<PortForwardRuleRecord>> {
    select_postgres_port_forward_rules_for_client_excluding(tx, client_id, None).await
}

async fn select_postgres_port_forward_rules_for_client_excluding(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    client_id: &str,
    excluded_id: Option<Uuid>,
) -> Result<Vec<PortForwardRuleRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, actor_id, client_id, name, protocol,
            host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
            masquerade, enabled, revision,
            created_at::text AS created_at, updated_at::text AS updated_at,
            deleted_at::text AS deleted_at, deleted_by, deleted_reason,
            removal_confirmed_at::text AS removal_confirmed_at,
            forgotten_at::text AS forgotten_at, forget_reason
        FROM port_forward_rules
        WHERE client_id = $1 AND deleted_at IS NULL
        ORDER BY id
        LIMIT $2
        FOR UPDATE
        "#,
    )
    .bind(client_id)
    .bind((MAX_PORT_FORWARD_RULES + 1) as i64)
    .fetch_all(&mut **tx)
    .await?;
    anyhow::ensure!(
        rows.len() <= MAX_PORT_FORWARD_RULES,
        "port_forward_rule_limit_exceeded"
    );
    let mut records = Vec::with_capacity(rows.len());
    for row in &rows {
        let row_id: Uuid = row.try_get("id")?;
        if excluded_id == Some(row_id) {
            continue;
        }
        records.push(port_forward_record_from_row(row).map_err(|error| {
            anyhow::anyhow!("port_forward_rule_configuration_corrupt:{row_id}:{client_id}:{error}")
        })?);
    }
    Ok(records)
}

async fn select_postgres_port_forward_rule(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
) -> Result<Option<PortForwardRuleRecord>> {
    let row = sqlx::query(
        r#"
        SELECT id, actor_id, client_id, name, protocol,
            host(target_ip) AS target_ip, target_hostname, mappings, pool,
                        mode, address_family, adapter_definition_id,
                        EXISTS(SELECT 1 FROM port_forward_adapter_owners WHERE rule_id=port_forward_rules.id) AS adapter_cleanup_pending,
                        (SELECT to_jsonb(adapter) FROM network_adapter_definitions adapter WHERE adapter.id = adapter_definition_id) AS adapter_definition,
            masquerade, enabled, revision,
            created_at::text AS created_at, updated_at::text AS updated_at,
            deleted_at::text AS deleted_at, deleted_by, deleted_reason,
            removal_confirmed_at::text AS removal_confirmed_at,
            forgotten_at::text AS forgotten_at, forget_reason
        FROM port_forward_rules
        WHERE id = $1
        FOR UPDATE
        "#,
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    row.as_ref().map(port_forward_record_from_row).transpose()
}
