//! An agent's full report replaces older process names, including when empty.
//! A named report replaces only that name. Legacy rows without an operation
//! remain individual observations because their coverage cannot be inferred.
use super::{
    append_process_supervisor_inventory, ensure_process_supervisor_inventory_complete,
    ProcessSupervisorInventoryView, SupervisorInventoryOutput,
    PROCESS_SUPERVISOR_INVENTORY_PAGE_SIZE, PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT,
};
use crate::repository::Repository;
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use sqlx::Row;
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Default, Debug, Serialize)]
pub(crate) struct ManagedInventory {
    pub(crate) processes: Vec<ProcessSupervisorInventoryView>,
    /// Full observations include servers that returned an empty list.
    pub(crate) checked: BTreeMap<String, String>,
    /// Missing or invalid output must not turn a read into an empty snapshot.
    pub(crate) unavailable: BTreeMap<String, Uuid>,
}

#[derive(Debug)]
pub(crate) struct StoredReport {
    pub(crate) job_id: Uuid,
    pub(crate) client_id: String,
    name: Option<String>,
    observed_at: String,
    command_type: String,
    index: usize,
    newer: BTreeSet<String>,
}

#[derive(Default, Debug)]
pub(crate) struct InventoryRead {
    pub(crate) inventory: ManagedInventory,
    pub(crate) stored: Vec<StoredReport>,
}

fn read_report(
    output: &SupervisorInventoryOutput,
    name: Option<&str>,
) -> Result<Vec<ProcessSupervisorInventoryView>> {
    let report: serde_json::Value = serde_json::from_slice(&output.data)?;
    ensure!(
        report.get("type").and_then(|v| v.as_str()) == Some("process_status"),
        "invalid supervisor report"
    );
    let list = report
        .get("processes")
        .and_then(|v| v.as_array())
        .context("incomplete supervisor report")?;
    let mut names = BTreeSet::new();
    list.iter()
        .map(|value| {
            let item =
                super::process_inventory_item(output, value).context("missing process name")?;
            ensure!(
                name.is_none_or(|key| key == item.name) && names.insert(item.name.clone()),
                "unexpected process name in supervisor report"
            );
            Ok(item)
        })
        .collect()
}

impl ManagedInventory {
    /// Resolve file-backed and multi-chunk reports after releasing the DB
    /// transaction. Insert them in the original newest-first order.
    pub(crate) fn merge_report(&mut self, report: StoredReport, data: Vec<u8>) -> Result<()> {
        let output = SupervisorInventoryOutput {
            job_id: report.job_id,
            client_id: report.client_id,
            stream: "stdout".into(),
            data,
            created_at: report.observed_at,
            command_type: report.command_type,
        };
        let items = read_report(&output, report.name.as_deref())?;
        self.processes.splice(
            report.index..report.index,
            items
                .into_iter()
                .filter(|item| !report.newer.contains(&item.name)),
        );
        Ok(())
    }
}

impl Repository {
    pub(crate) async fn list_process_supervisor_inventory(
        &self,
        limit: Option<usize>,
        client_ids: Option<&[String]>,
    ) -> Result<InventoryRead> {
        let Self::Postgres(pool) = self;
        let mut tx = pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let mut result = InventoryRead::default();
        let wanted = limit.unwrap_or(usize::MAX);
        let mut seen = BTreeSet::new();
        let mut after: Option<(String, Uuid, String, i32)> = None;
        let mut scanned = 0;
        let mut exhausted = false;
        while scanned < PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT
            && result.inventory.processes.len() < wanted
        {
            let remaining = PROCESS_SUPERVISOR_INVENTORY_SCAN_LIMIT - scanned;
            let fetch_limit = if remaining <= PROCESS_SUPERVISOR_INVENTORY_PAGE_SIZE as usize {
                remaining + 1
            } else {
                PROCESS_SUPERVISOR_INVENTORY_PAGE_SIZE as usize
            };
            let covered: Vec<_> = result.inventory.checked.keys().collect();
            // The final status is the commit boundary for a typed read. Pull
            // small, single-output JSON in the same query. Never interpret
            // the stored prefix of an external object as a complete report.
            let rows = sqlx::query(
                r#"
                SELECT o.job_id, o.client_id, o.seq, o.stream, o.data, o.created_at::text AS created_at,
                       j.command_type, (j.operation->>'type' = 'process_status') IS TRUE AS report,
                       j.operation->>'name' AS name,
                       CASE WHEN o.seq = 1 AND first.storage = 'inline'
                            THEN first.data END AS inline_report
                FROM job_outputs o
                JOIN jobs j ON j.id = o.job_id
                JOIN job_targets target ON target.job_id = o.job_id AND target.client_id = o.client_id
                JOIN visible_clients c ON c.id = o.client_id
                LEFT JOIN job_outputs first ON j.operation->>'type' = 'process_status'
                    AND first.job_id = o.job_id AND first.client_id = o.client_id
                    AND first.seq = 0 AND first.stream = 'stdout'
                WHERE j.command_type IN (
                    'process_start', 'process_stop', 'process_restart', 'process_status', 'process_logs',
                    'scheduled_process_start', 'scheduled_process_stop', 'scheduled_process_restart',
                    'scheduled_process_status', 'scheduled_process_logs'
                )
                  AND ($1::text[] IS NULL OR o.client_id = ANY($1))
                  AND o.client_id <> ALL($2::text[])
                  AND CASE
                      WHEN j.operation->>'type' = 'process_status'
                          THEN o.stream = 'status' AND o.done AND o.exit_code = 0 AND target.status = 'completed'
                      WHEN j.command_type IN ('process_status', 'scheduled_process_status')
                          THEN o.stream = 'stdout'
                      ELSE o.stream = 'status'
                  END
                  AND ($3::text IS NULL OR (o.created_at, o.job_id, o.client_id, o.seq)
                       < ($3::timestamptz, $4, $5, $6))
                ORDER BY o.created_at DESC, o.job_id DESC, o.client_id DESC, o.seq DESC
                LIMIT $7
                "#,
            )
            .bind(client_ids)
            .bind(covered)
            .bind(after.as_ref().map(|v| v.0.as_str()))
            .bind(after.as_ref().map(|v| v.1))
            .bind(after.as_ref().map(|v| v.2.as_str()))
            .bind(after.as_ref().map(|v| v.3))
            .bind(fetch_limit as i64)
            .fetch_all(&mut *tx)
            .await?;
            let count = rows.len();
            for row in rows.into_iter().take(remaining) {
                let job_id: Uuid = row.try_get("job_id")?;
                let client_id: String = row.try_get("client_id")?;
                let created_at: String = row.try_get("created_at")?;
                after = Some((
                    created_at.clone(),
                    job_id,
                    client_id.clone(),
                    row.try_get("seq")?,
                ));
                if result.inventory.checked.contains_key(&client_id) {
                    continue;
                }
                scanned += 1;
                let output = SupervisorInventoryOutput {
                    job_id,
                    client_id: client_id.clone(),
                    stream: row.try_get("stream")?,
                    data: row.try_get("data")?,
                    created_at: created_at.clone(),
                    command_type: row.try_get("command_type")?,
                };
                if row.try_get::<bool, _>("report")? {
                    let name: Option<String> = row.try_get("name")?;
                    if let Some(name) = &name {
                        if seen.contains(&(client_id.clone(), name.clone())) {
                            continue;
                        }
                    } else {
                        result
                            .inventory
                            .checked
                            .insert(client_id.clone(), created_at.clone());
                    }
                    if let Some(data) = row.try_get::<Option<Vec<u8>>, _>("inline_report")? {
                        let report = SupervisorInventoryOutput {
                            stream: "stdout".into(),
                            data,
                            ..output
                        };
                        match read_report(&report, name.as_deref()) {
                            Ok(items) => {
                                for item in items {
                                    if seen.insert((client_id.clone(), item.name.clone())) {
                                        result.inventory.processes.push(item);
                                    }
                                }
                            }
                            Err(_) => {
                                result
                                    .inventory
                                    .unavailable
                                    .insert(client_id.clone(), job_id);
                            }
                        }
                    } else {
                        let newer = if name.is_none() {
                            seen.range((client_id.clone(), String::new())..)
                                .take_while(|(id, _)| id == &client_id)
                                .map(|(_, n)| n.clone())
                                .collect()
                        } else {
                            BTreeSet::new()
                        };
                        result.stored.push(StoredReport {
                            job_id,
                            client_id: client_id.clone(),
                            name: name.clone(),
                            observed_at: created_at,
                            command_type: output.command_type,
                            index: result.inventory.processes.len(),
                            newer,
                        });
                    }
                    if let Some(name) = name {
                        seen.insert((client_id, name));
                    }
                } else {
                    append_process_supervisor_inventory(
                        [output],
                        &mut seen,
                        &mut result.inventory.processes,
                        wanted,
                    );
                }
                if result.inventory.processes.len() >= wanted {
                    break;
                }
            }
            if count < fetch_limit
                || client_ids.is_some_and(|ids| ids.len() == result.inventory.checked.len())
            {
                exhausted = true;
                break;
            }
        }
        ensure_process_supervisor_inventory_complete(
            result.inventory.processes.len(),
            wanted,
            exhausted,
        )?;
        tx.commit().await?;
        Ok(result)
    }
}
