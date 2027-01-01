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
            WITH installed AS (
                SELECT DISTINCT ON (target.client_id)
                       target.client_id, target.job_id, target.status, target.message,
                       target.completed_at
                FROM jobs job
                JOIN job_targets target ON target.job_id = job.id
                WHERE lower(job.command_type) IN ('package_update_batch', 'package_update_apply')
                  AND target.client_id = ANY($1::text[])
                  AND target.status <> 'skipped'
                  AND (target.completed_at IS NULL OR target.started_at IS NOT NULL)
                ORDER BY target.client_id, (target.completed_at IS NULL) DESC,
                         COALESCE(target.completed_at, job.created_at) DESC, target.job_id DESC
            ), checked AS (
                SELECT target.client_id, max(target.completed_at) AS completed_at
                FROM jobs job
                JOIN job_targets target ON target.job_id = job.id
                WHERE lower(job.command_type) = 'package_update_plan'
                  AND target.client_id = ANY($1::text[])
                  AND target.status = 'completed'
                GROUP BY target.client_id
            )
            SELECT installed.client_id, installed.job_id, installed.status, installed.message,
                   installed.completed_at::text AS completed_at
            FROM installed
            LEFT JOIN checked ON checked.client_id = installed.client_id
            WHERE installed.completed_at IS NULL OR checked.completed_at IS NULL
               OR checked.completed_at <= installed.completed_at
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
        // The newest times come first and the jobs they belong to after them:
        // to sort all results of a fleet takes far longer than to read them.
        let rows = sqlx::query(
            r#"
            WITH found AS MATERIALIZED (
                SELECT target.client_id, target.job_id, target.status = 'completed' AS succeeded,
                       COALESCE(target.completed_at, job.created_at) AS observed_at
                FROM jobs job
                JOIN job_targets target ON target.job_id = job.id
                WHERE lower(job.command_type) = lower($2)
                  AND target.client_id = ANY($1::text[])
            ), newest AS (
                SELECT client_id, max(observed_at) AS attempted_at,
                       max(observed_at) FILTER (WHERE succeeded) AS succeeded_at
                FROM found
                GROUP BY client_id
            ), attempt AS (
                SELECT DISTINCT ON (client_id) client_id, job_id
                FROM found JOIN newest USING (client_id)
                WHERE observed_at = attempted_at
                ORDER BY client_id, job_id DESC
            ), success AS (
                SELECT DISTINCT ON (client_id) client_id, job_id
                FROM found JOIN newest USING (client_id)
                WHERE succeeded AND observed_at = succeeded_at
                ORDER BY client_id, job_id DESC
            )
            SELECT client_id, attempt.job_id, target.status, target.message,
                   target.completed_at::text AS completed_at,
                   success.job_id AS latest_success_job_id
            FROM attempt
            JOIN job_targets target USING (client_id, job_id)
            LEFT JOIN success USING (client_id)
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
