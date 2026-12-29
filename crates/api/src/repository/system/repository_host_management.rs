use anyhow::Result;
use sqlx::Row;

use crate::{
    model_host_management::{HostJobAttemptView, HostJobEvidence},
    repository::Repository,
};

impl Repository {
    pub(crate) async fn host_process_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.host_job_evidence(client_id, "process_list").await
    }

    pub(crate) async fn host_service_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.host_job_evidence(client_id, "service_inventory").await
    }

    pub(crate) async fn host_storage_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.host_job_evidence(client_id, "storage_inventory").await
    }

    pub(crate) async fn host_package_plan_job_evidence(
        &self,
        client_id: &str,
    ) -> Result<HostJobEvidence> {
        self.host_job_evidence(client_id, "package_update_plan")
            .await
    }

    /// An active installation takes precedence over any earlier result.
    /// A later successful check supersedes a finished installation, including
    /// a failed attempt that may have applied only part of its plan.
    pub(crate) async fn package_installs_since_check(
        &self,
        ids: &[&str],
    ) -> Result<std::collections::HashMap<String, HostJobAttemptView>> {
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            SELECT DISTINCT ON (t.client_id)
                   t.client_id, t.job_id, t.status, t.message,
                   t.completed_at::text AS completed_at
            FROM job_targets t
            JOIN jobs j ON j.id = t.job_id
            WHERE t.client_id = ANY($1::text[])
              AND j.command_type IN ('package_update_batch', 'package_update_apply')
              AND (t.completed_at IS NULL OR NOT EXISTS (
                SELECT 1 FROM job_targets checked
                JOIN jobs p ON p.id = checked.job_id
                WHERE checked.client_id = t.client_id
                  AND p.command_type = 'package_update_plan'
                  AND checked.status = 'completed'
                  AND checked.completed_at > t.completed_at
              ))
            ORDER BY t.client_id, (t.completed_at IS NULL) DESC,
                     COALESCE(t.completed_at, j.created_at) DESC, t.job_id DESC
            "#,
        )
        .bind(ids)
        .fetch_all(pool)
        .await?;
        rows.into_iter()
            .map(|row| {
                Ok((
                    row.try_get("client_id")?,
                    HostJobAttemptView {
                        job_id: row.try_get("job_id")?,
                        status: row.try_get("status")?,
                        message: row.try_get("message")?,
                        completed_at: row.try_get("completed_at")?,
                    },
                ))
            })
            .collect()
    }

    async fn host_job_evidence(
        &self,
        client_id: &str,
        command_type: &str,
    ) -> Result<HostJobEvidence> {
        match self {
            Self::Postgres(pool) => {
                let row = sqlx::query(
                    r#"
                    SELECT
                        latest_attempt.job_id,
                        latest_attempt.status,
                        latest_attempt.message,
                        latest_attempt.completed_at,
                        latest_success.job_id AS latest_success_job_id
                    FROM LATERAL (
                        SELECT
                            job.id AS job_id,
                            target.status,
                            target.message,
                            target.completed_at::text AS completed_at
                        FROM jobs job
                        JOIN job_targets target ON target.job_id = job.id
                        WHERE job.command_type = $2
                          AND target.client_id = $1
                        ORDER BY
                            COALESCE(target.completed_at, job.created_at) DESC,
                            job.id DESC
                        LIMIT 1
                    ) latest_attempt
                    LEFT JOIN LATERAL (
                        SELECT job.id AS job_id
                        FROM jobs job
                        JOIN job_targets target ON target.job_id = job.id
                        WHERE job.command_type = $2
                          AND target.client_id = $1
                          AND target.status = 'completed'
                        ORDER BY
                            COALESCE(target.completed_at, job.created_at) DESC,
                            job.id DESC
                        LIMIT 1
                    ) latest_success ON true
                    "#,
                )
                .bind(client_id)
                .bind(command_type)
                .fetch_optional(pool)
                .await?;
                let latest_attempt = if let Some(row) = row.as_ref() {
                    Some(HostJobAttemptView {
                        job_id: row.try_get("job_id")?,
                        status: row.try_get("status")?,
                        message: row.try_get("message")?,
                        completed_at: row.try_get("completed_at")?,
                    })
                } else {
                    None
                };
                let latest_success_job_id = row
                    .as_ref()
                    .map(|row| row.try_get("latest_success_job_id"))
                    .transpose()?
                    .flatten();
                Ok(HostJobEvidence {
                    latest_attempt,
                    latest_success_job_id,
                })
            }
        }
    }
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
