use std::collections::HashMap;

use anyhow::Result;
use sqlx::{postgres::PgRow, Row};

use crate::{
    model_host_management::{HostJobAttemptView, HostJobEvidence},
    repository::Repository,
};

impl Repository {
    pub(crate) async fn host_process_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.one_host_job_evidence(client_id, "process_list").await
    }

    pub(crate) async fn host_service_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.one_host_job_evidence(client_id, "service_inventory")
            .await
    }

    pub(crate) async fn host_storage_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.one_host_job_evidence(client_id, "storage_inventory")
            .await
    }

    pub(crate) async fn host_package_plan_job_evidence(
        &self,
        client_ids: &[&str],
    ) -> Result<HashMap<String, HostJobEvidence>> {
        self.host_job_evidence(client_ids, "package_update_plan")
            .await
    }

    /// An active installation takes precedence over any earlier result.
    /// A later successful check supersedes a finished installation, including
    /// a failed attempt that may have applied only part of its plan. A server
    /// that was skipped, or left out when a staged job stopped, keeps its list.
    pub(crate) async fn package_installs_since_check(
        &self,
        client_ids: &[&str],
    ) -> Result<HashMap<String, HostJobAttemptView>> {
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            SELECT client_id, job_id, status, message,
                   completed_at::text AS completed_at
            FROM (
                SELECT DISTINCT ON (t.client_id)
                       t.client_id, t.job_id, t.status, t.message, t.completed_at
                FROM job_targets t
                JOIN jobs j ON j.id = t.job_id
                WHERE t.client_id = ANY($1::text[])
                  AND j.command_type IN ('package_update_batch', 'package_update_apply')
                  AND t.status <> 'skipped'
                  AND (t.completed_at IS NULL OR t.started_at IS NOT NULL)
                ORDER BY t.client_id, (t.completed_at IS NULL) DESC,
                         COALESCE(t.completed_at, j.created_at) DESC, t.job_id DESC
            ) newest
            WHERE completed_at IS NULL OR NOT EXISTS (
                SELECT 1 FROM job_targets checked
                JOIN jobs p ON p.id = checked.job_id
                WHERE checked.client_id = newest.client_id
                  AND p.command_type = 'package_update_plan'
                  AND checked.status = 'completed'
                  AND checked.completed_at > newest.completed_at
            )
            "#,
        )
        .bind(client_ids)
        .fetch_all(pool)
        .await?;
        rows.iter()
            .map(|row| Ok((row.try_get("client_id")?, attempt_from_row(row)?)))
            .collect()
    }

    async fn one_host_job_evidence(
        &self,
        client_id: &str,
        command_type: &str,
    ) -> Result<HostJobEvidence> {
        Ok(self
            .host_job_evidence(&[client_id], command_type)
            .await?
            .remove(client_id)
            .unwrap_or_default())
    }

    /// The newest attempt and the newest success of each server. All servers
    /// are read at once: jobs are kept for good, so a read per server walks
    /// the same history again for every one of them.
    async fn host_job_evidence(
        &self,
        client_ids: &[&str],
        command_type: &str,
    ) -> Result<HashMap<String, HostJobEvidence>> {
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            WITH attempts AS (
                SELECT target.client_id, job.id AS job_id, target.status, target.message,
                       target.completed_at::text AS completed_at,
                       COALESCE(target.completed_at, job.created_at) AS observed_at
                FROM jobs job
                JOIN job_targets target ON target.job_id = job.id
                WHERE job.command_type = $2
                  AND target.client_id = ANY($1::text[])
            ), successes AS (
                SELECT DISTINCT ON (client_id) client_id, job_id
                FROM attempts
                WHERE status = 'completed'
                ORDER BY client_id, observed_at DESC, job_id DESC
            )
            SELECT DISTINCT ON (attempts.client_id)
                   attempts.*, successes.job_id AS latest_success_job_id
            FROM attempts
            LEFT JOIN successes ON successes.client_id = attempts.client_id
            ORDER BY attempts.client_id, attempts.observed_at DESC, attempts.job_id DESC
            "#,
        )
        .bind(client_ids)
        .bind(command_type)
        .fetch_all(pool)
        .await?;
        rows.iter()
            .map(|row| {
                Ok((
                    row.try_get("client_id")?,
                    HostJobEvidence {
                        latest_attempt: Some(attempt_from_row(row)?),
                        latest_success_job_id: row.try_get("latest_success_job_id")?,
                    },
                ))
            })
            .collect()
    }
}

fn attempt_from_row(row: &PgRow) -> Result<HostJobAttemptView> {
    Ok(HostJobAttemptView {
        job_id: row.try_get("job_id")?,
        status: row.try_get("status")?,
        message: row.try_get("message")?,
        completed_at: row.try_get("completed_at")?,
    })
}

#[cfg(test)]
fn host_job_evidence_from_newest_attempts(attempts: &[HostJobAttemptView]) -> HostJobEvidence {
    HostJobEvidence {
        latest_attempt: attempts.first().cloned(),
        latest_success_job_id: attempts
            .iter()
            .find(|attempt| attempt.status == "completed")
            .map(|attempt| attempt.job_id),
    }
}

#[cfg(test)]
#[path = "tests_repository_host_management.rs"]
mod tests;
