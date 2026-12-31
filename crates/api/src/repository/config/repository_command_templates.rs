use anyhow::{bail, ensure, Context, Result};
use base64::Engine as _;
use sha2::{Digest, Sha256};
use sqlx::{types::Json as SqlJson, Row};
use std::collections::BTreeMap;
use tokio::io::AsyncReadExt;
use uuid::Uuid;
use vpsman_common::{
    job_command_display_group, job_command_requires_confirmation, job_command_type_label,
    AgentUpdateConfig, JobCommand, TerminalUserPolicy,
};

use crate::{
    model::{AuthContext, JobOutputView},
    model_command_templates::{
        CommandTemplateQuery, CommandTemplateView, JobOutputComparisonGroupView,
        JobOutputComparisonRowView, JobOutputComparisonView, UpsertCommandTemplateRequest,
    },
    object_store::BackupObjectStore,
    repository::Repository,
    unix_now,
};

const OUTPUT_COMPARISON_PREVIEW_BYTES: usize = 2048;

impl Repository {
    pub(crate) async fn list_command_templates(
        &self,
        query: &CommandTemplateQuery,
    ) -> Result<Vec<CommandTemplateView>> {
        let limit = crate::util::limit_or_default(query.limit).min(200);
        let offset = query.offset.unwrap_or_default().max(0);
        let words = query
            .q
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_lowercase)
            .collect::<Vec<_>>();
        let mut builtins = builtin_command_templates()
            .into_iter()
            .filter(|row| {
                query.id.is_none_or(|id| id == row.id)
                    && query.name.as_ref().is_none_or(|name| name == &row.name)
                    && command_template_matches_filters(
                        row,
                        query.scope_kind.as_deref(),
                        query.scope_value.as_deref(),
                        query.command_type.as_deref(),
                        query.display_group.as_deref(),
                    )
            })
            .filter(|row| {
                let text = format!(
                    "{} {} {} {} {} {} {}",
                    row.id,
                    row.name,
                    row.scope_kind,
                    row.scope_value.as_deref().unwrap_or_default(),
                    row.command_type,
                    row.display_group.as_deref().unwrap_or_default(),
                    row.operation
                )
                .to_lowercase();
                words.iter().all(|word| text.contains(word))
            })
            .collect::<Vec<_>>();
        // The built-ins occupy the front of the same pagination sequence.
        let skip = offset.min(builtins.len() as i64);
        builtins.drain(..skip as usize);
        builtins.truncate(limit as usize);
        let remaining = limit - builtins.len() as i64;
        if remaining == 0 {
            return Ok(builtins);
        }
        let Self::Postgres(pool) = self;
        let rows = sqlx::query(
            r#"
            SELECT id,name,scope_kind,scope_value,command_type,display_group,operation,
                   defaults,actor_id,created_at::text AS created_at,updated_at::text AS updated_at
            FROM command_templates
            WHERE ($1::text IS NULL OR scope_kind = $1)
              AND ($2::text IS NULL OR scope_value = $2)
              AND ($3::text IS NULL OR command_type = $3)
              AND ($4::text IS NULL OR display_group = $4)
              AND ($5::uuid IS NULL OR id = $5)
              AND ($7::text IS NULL OR name = $7)
              AND NOT EXISTS (
                 SELECT 1 FROM unnest($6::text[]) AS terms(word)
                 WHERE strpos(lower(concat_ws(' ', id, name, scope_kind, scope_value, command_type,
                    display_group, operation->>'argv', operation->>'script', operation->>'name',
                    operation->>'path', operation->>'paths', operation->>'service',
                    operation->'plan'->>'name')), terms.word) = 0
              )
            ORDER BY command_templates.updated_at DESC, name ASC, id ASC
            LIMIT $8 OFFSET $9
            "#,
        )
        .bind(&query.scope_kind)
        .bind(&query.scope_value)
        .bind(&query.command_type)
        .bind(&query.display_group)
        .bind(query.id)
        .bind(&words)
        .bind(&query.name)
        .bind(remaining)
        .bind(offset - skip)
        .fetch_all(pool)
        .await?;
        for row in rows {
            builtins.push(command_template_from_row(row)?);
        }
        Ok(builtins)
    }

    pub(crate) async fn upsert_command_template(
        &self,
        request: &UpsertCommandTemplateRequest,
        operator: &AuthContext,
    ) -> Result<CommandTemplateView> {
        ensure!(
            !command_template_name_scope_is_builtin(
                &request.name,
                &request.scope_kind,
                request.scope_value.as_deref(),
            ),
            "command_template_builtin_immutable"
        );
        let parts = command_template_parts(request)?;
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let rename = request
                    .review
                    .as_ref()
                    .and_then(|review| review.rename.as_ref());
                // Lock both names in a stable order. A move onto an existing
                // command can replace only the exact destination reviewed.
                let current = sqlx::query(
                    r#"
                    SELECT id,name,scope_kind,scope_value,command_type,display_group,
                           operation,defaults,actor_id,created_at::text AS created_at,
                           updated_at::text AS updated_at
                    FROM command_templates
                    WHERE (name = $1 AND scope_kind = $2 AND scope_value IS NOT DISTINCT FROM $3)
                        OR id = $4
                    ORDER BY id FOR UPDATE
                    "#,
                )
                .bind(&request.name)
                .bind(&request.scope_kind)
                .bind(&request.scope_value)
                .bind(rename.map(|r| r.id))
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .map(command_template_from_row)
                .collect::<Result<Vec<_>, _>>()?;
                let destination = current
                    .iter()
                    .find(|row| rename.is_none_or(|from| from.id != row.id));
                if let Some(review) = &request.review {
                    ensure!(
                        review.replace.as_ref().map(|r| (r.id, &r.updated_at))
                            == destination.map(|r| (r.id, &r.updated_at)),
                        "command_template_review_stale"
                    );
                }
                if let Some(from) = rename {
                    ensure!(
                        current
                            .iter()
                            .any(|r| r.id == from.id && r.updated_at == from.updated_at),
                        "command_template_review_stale"
                    );
                    if let Some(previous) = destination {
                        sqlx::query("DELETE FROM command_templates WHERE id=$1")
                            .bind(previous.id)
                            .execute(&mut *tx)
                            .await?;
                        insert_command_template_audit_in_tx(
                            &mut tx,
                            previous,
                            operator,
                            "command_template.deleted",
                        )
                        .await?;
                    }
                    // Changing a name or scope cannot rewrite even a single
                    // argument, default or file in the existing operation.
                    let row = sqlx::query(
                        r#"
                        UPDATE command_templates
                        SET name=$2, scope_kind=$3, scope_value=$4, actor_id=$5, updated_at=now()
                        WHERE id=$1
                        RETURNING id,name,scope_kind,scope_value,command_type,display_group,
                                  operation,defaults,actor_id,created_at::text AS created_at,updated_at::text AS updated_at
                        "#,
                    )
                    .bind(from.id).bind(&request.name).bind(&request.scope_kind).bind(&request.scope_value)
                    .bind(operator.operator.id).fetch_one(&mut *tx).await?;
                    let view = command_template_from_row(row)?;
                    insert_command_template_audit_in_tx(
                        &mut tx,
                        &view,
                        operator,
                        "command_template.renamed",
                    )
                    .await?;
                    tx.commit().await?;
                    return Ok(view);
                }
                let existing_id = destination.map(|r| r.id);
                let row = if let Some(existing_id) = existing_id {
                    sqlx::query(
                        r#"
                        UPDATE command_templates
                        SET command_type = $2,
                            display_group = $3,
                            operation = $4,
                            defaults = $5,
                            actor_id = $6,
                            updated_at = now()
                        WHERE id = $1
                        RETURNING
                            id,
                            name,
                            scope_kind,
                            scope_value,
                            command_type,
                            display_group,
                            operation,
                            defaults,
                            actor_id,
                            created_at::text AS created_at,
                            updated_at::text AS updated_at
                        "#,
                    )
                    .bind(existing_id)
                    .bind(&parts.command_type)
                    .bind(&parts.display_group)
                    .bind(SqlJson(&parts.operation))
                    .bind(SqlJson(normalized_defaults(request)))
                    .bind(operator.operator.id)
                    .fetch_one(&mut *tx)
                    .await?
                } else {
                    sqlx::query(
                        r#"
                        INSERT INTO command_templates (
                            id,
                            name,
                            scope_kind,
                            scope_value,
                            command_type,
                            display_group,
                            operation,
                            defaults,
                            actor_id
                        )
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                        RETURNING
                            id,
                            name,
                            scope_kind,
                            scope_value,
                            command_type,
                            display_group,
                            operation,
                            defaults,
                            actor_id,
                            created_at::text AS created_at,
                            updated_at::text AS updated_at
                        "#,
                    )
                    .bind(Uuid::new_v4())
                    .bind(&request.name)
                    .bind(&request.scope_kind)
                    .bind(&request.scope_value)
                    .bind(&parts.command_type)
                    .bind(&parts.display_group)
                    .bind(SqlJson(&parts.operation))
                    .bind(SqlJson(normalized_defaults(request)))
                    .bind(operator.operator.id)
                    .fetch_one(&mut *tx)
                    .await?
                };
                let view = command_template_from_row(row)?;
                insert_command_template_audit_in_tx(
                    &mut tx,
                    &view,
                    operator,
                    "command_template.upserted",
                )
                .await?;
                tx.commit().await?;
                Ok(view)
            }
        }
    }

    pub(crate) async fn delete_command_template(
        &self,
        template_id: Uuid,
        reviewed_name: &str,
        reviewed_updated_at: Option<&str>,
        operator: &AuthContext,
    ) -> Result<Option<CommandTemplateView>> {
        ensure!(
            !command_template_id_is_builtin(template_id),
            "command_template_builtin_immutable"
        );
        match self {
            Self::Postgres(pool) => {
                let mut tx = pool.begin().await?;
                let current_name = sqlx::query_as::<_, (String, String)>(
                    "SELECT name,updated_at::text FROM command_templates WHERE id = $1 FOR UPDATE",
                )
                .bind(template_id)
                .fetch_optional(&mut *tx)
                .await?;
                let Some((current_name, updated_at)) = current_name else {
                    return Ok(None);
                };
                ensure!(
                    current_name == reviewed_name.trim()
                        && reviewed_updated_at.is_none_or(|seen| seen == updated_at),
                    "command_template_delete_review_stale"
                );
                let row = sqlx::query(
                    r#"
                    DELETE FROM command_templates
                    WHERE id = $1
                    RETURNING
                        id,
                        name,
                        scope_kind,
                        scope_value,
                        command_type,
                        display_group,
                        operation,
                        defaults,
                        actor_id,
                        created_at::text AS created_at,
                        updated_at::text AS updated_at
                    "#,
                )
                .bind(template_id)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(row) = row else {
                    return Ok(None);
                };
                let view = command_template_from_row(row)?;
                insert_command_template_audit_in_tx(
                    &mut tx,
                    &view,
                    operator,
                    "command_template.deleted",
                )
                .await?;
                tx.commit().await?;
                Ok(Some(view))
            }
        }
    }

    pub(crate) async fn compare_job_outputs(
        &self,
        job_id: Uuid,
        mode: &str,
        object_store: Option<&BackupObjectStore>,
        artifact_max_bytes: usize,
    ) -> Result<JobOutputComparisonView> {
        let mode = normalize_output_compare_mode(mode);
        let targets = self.list_job_targets(job_id).await?;
        let outputs = self.list_job_outputs(job_id).await?;
        let compared_at = unix_now().to_string();
        let mut outputs_by_client = BTreeMap::<String, Vec<JobOutputView>>::new();
        for output in outputs {
            outputs_by_client
                .entry(output.client_id.clone())
                .or_default()
                .push(output);
        }

        let mut group_rows = BTreeMap::<OutputComparisonKey, Vec<OutputComparisonRowBuild>>::new();
        for target in targets {
            let signature = output_signature(
                outputs_by_client
                    .remove(&target.client_id)
                    .unwrap_or_default(),
                &mode,
                object_store,
                artifact_max_bytes,
            )
            .await?;
            let key = OutputComparisonKey {
                status: target.status.clone(),
                exit_code: target.exit_code,
                output_digest_hex: signature.output_digest_hex.clone(),
                output_compare_basis: signature.output_compare_basis.clone(),
            };
            group_rows
                .entry(key)
                .or_default()
                .push(OutputComparisonRowBuild {
                    client_id: target.client_id,
                    status: target.status,
                    exit_code: target.exit_code,
                    output_digest_hex: signature.output_digest_hex,
                    output_compare_basis: signature.output_compare_basis,
                    stream_count: signature.stream_count,
                    byte_count: signature.byte_count,
                    preview: signature.preview,
                });
        }
        for (client_id, client_outputs) in outputs_by_client {
            let signature =
                output_signature(client_outputs, &mode, object_store, artifact_max_bytes).await?;
            let key = OutputComparisonKey {
                status: "unknown".to_string(),
                exit_code: None,
                output_digest_hex: signature.output_digest_hex.clone(),
                output_compare_basis: signature.output_compare_basis.clone(),
            };
            group_rows
                .entry(key)
                .or_default()
                .push(OutputComparisonRowBuild {
                    client_id,
                    status: "unknown".to_string(),
                    exit_code: None,
                    output_digest_hex: signature.output_digest_hex,
                    output_compare_basis: signature.output_compare_basis,
                    stream_count: signature.stream_count,
                    byte_count: signature.byte_count,
                    preview: signature.preview,
                });
        }

        let total_targets = group_rows.values().map(|rows| rows.len()).sum::<usize>() as i32;
        let mut ordered_groups = group_rows.into_iter().collect::<Vec<_>>();
        ordered_groups.sort_by(|(left_key, left_rows), (right_key, right_rows)| {
            right_rows
                .len()
                .cmp(&left_rows.len())
                .then_with(|| left_key.status.cmp(&right_key.status))
                .then_with(|| left_key.exit_code.cmp(&right_key.exit_code))
                .then_with(|| left_key.output_digest_hex.cmp(&right_key.output_digest_hex))
        });
        let largest_group_size = ordered_groups
            .first()
            .map(|(_, rows)| rows.len())
            .unwrap_or_default();
        let mut groups = Vec::with_capacity(ordered_groups.len());
        let mut rows = Vec::with_capacity(total_targets as usize);
        for (index, (key, mut group_members)) in ordered_groups.into_iter().enumerate() {
            group_members.sort_by(|left, right| left.client_id.cmp(&right.client_id));
            let group_id = format!("g{}", index + 1);
            let group_size = group_members.len();
            let representative_client_id = group_members
                .first()
                .map(|row| row.client_id.clone())
                .unwrap_or_default();
            let client_ids = group_members
                .iter()
                .map(|row| row.client_id.clone())
                .collect::<Vec<_>>();
            let stream_count = group_members
                .iter()
                .map(|row| row.stream_count)
                .sum::<i32>();
            let byte_count = group_members.iter().map(|row| row.byte_count).sum::<i64>();
            let preview = group_members
                .first()
                .map(|row| row.preview.clone())
                .unwrap_or_else(|| "No retained output".to_string());
            groups.push(JobOutputComparisonGroupView {
                group_id: group_id.clone(),
                status: key.status,
                exit_code: key.exit_code,
                output_digest_hex: key.output_digest_hex,
                output_compare_basis: key.output_compare_basis,
                target_count: group_size as i32,
                stream_count,
                byte_count,
                representative_client_id,
                client_ids,
                preview,
            });
            for row in group_members {
                rows.push(JobOutputComparisonRowView {
                    job_id,
                    client_id: row.client_id,
                    group_id: group_id.clone(),
                    status: row.status,
                    exit_code: row.exit_code,
                    output_digest_hex: row.output_digest_hex,
                    output_compare_basis: row.output_compare_basis,
                    stream_count: row.stream_count,
                    byte_count: row.byte_count,
                    matches_largest_group: largest_group_size > 0
                        && group_size == largest_group_size,
                    preview: row.preview,
                });
            }
        }
        rows.sort_by(|left, right| left.client_id.cmp(&right.client_id));
        Ok(JobOutputComparisonView {
            job_id,
            mode,
            compared_at,
            total_targets,
            compared_targets: rows.len() as i32,
            group_count: groups.len() as i32,
            groups,
            rows,
        })
    }
}

pub(crate) fn command_template_id_is_builtin(template_id: Uuid) -> bool {
    builtin_command_templates()
        .iter()
        .any(|template| template.id == template_id)
}

pub(crate) fn command_template_name_scope_is_builtin(
    name: &str,
    scope_kind: &str,
    scope_value: Option<&str>,
) -> bool {
    builtin_command_templates().iter().any(|template| {
        template.name == name
            && template.scope_kind == scope_kind
            && template.scope_value.as_deref() == scope_value
    })
}

fn command_template_matches_filters(
    row: &CommandTemplateView,
    scope_kind: Option<&str>,
    scope_value: Option<&str>,
    command_type: Option<&str>,
    display_group: Option<&str>,
) -> bool {
    scope_kind.is_none_or(|value| row.scope_kind == value)
        && scope_value.is_none_or(|value| row.scope_value.as_deref() == Some(value))
        && command_type.is_none_or(|value| row.command_type == value)
        && display_group.is_none_or(|value| row.display_group.as_deref() == Some(value))
}

fn builtin_command_templates() -> Vec<CommandTemplateView> {
    let update = AgentUpdateConfig::default();
    vec![
        builtin_command_template(
            "00000000-0000-4100-8000-000000000001",
            "Default shell command",
            JobCommand::Shell {
                argv: vec!["/usr/bin/uptime".to_string()],
                pty: false,
            },
            30,
        ),
        builtin_command_template(
            "00000000-0000-4100-8000-000000000002",
            "Default terminal shell",
            JobCommand::TerminalOpen {
                session_id: Uuid::nil(),
                argv: vec!["/bin/sh".to_string(), "-l".to_string()],
                cwd: None,
                user: None,
                user_policy: TerminalUserPolicy::Fail,
                cols: 120,
                rows: 40,
                replay_from_seq: None,
                idle_timeout_secs: 3600,
                flow_window_bytes: 64 * 1024,
            },
            30,
        ),
        builtin_command_template(
            "00000000-0000-4100-8000-000000000003",
            "Default backup",
            JobCommand::Backup {
                paths: vec!["/etc/hostname".to_string()],
                include_config: true,
                follow_symlinks: false,
                missing_path_policy: vpsman_common::BackupMissingPathPolicy::Fail,
            },
            30,
        ),
        builtin_command_template(
            "00000000-0000-4100-8000-000000000004",
            "Default manual update check",
            JobCommand::AgentUpdateCheck {
                version_url: Some(update.unmanaged_version_url),
                activate: false,
                restart_agent: false,
            },
            300,
        ),
    ]
}

fn builtin_command_template(
    id: &str,
    name: &str,
    command: JobCommand,
    max_timeout_secs: u64,
) -> CommandTemplateView {
    let command_type = job_command_type_label(&command).to_string();
    let display_group = job_command_display_group(&command_type).map(ToString::to_string);
    let requires_confirmation = job_command_requires_confirmation(&command);
    CommandTemplateView {
        id: Uuid::parse_str(id).expect("builtin command template id must be a UUID"),
        name: name.to_string(),
        built_in: true,
        scope_kind: "global".to_string(),
        scope_value: None,
        command_type,
        display_group,
        operation: serde_json::to_value(command)
            .expect("builtin command template operation must serialize"),
        defaults: serde_json::json!({
            "confirmed": requires_confirmation,
            "destructive": requires_confirmation,
            "force_unprivileged": false,
            "max_timeout_secs": max_timeout_secs,
        }),
        actor_id: None,
        created_at: "builtin".to_string(),
        updated_at: "builtin".to_string(),
    }
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct OutputComparisonKey {
    status: String,
    exit_code: Option<i32>,
    output_digest_hex: String,
    output_compare_basis: String,
}

struct OutputComparisonRowBuild {
    client_id: String,
    status: String,
    exit_code: Option<i32>,
    output_digest_hex: String,
    output_compare_basis: String,
    stream_count: i32,
    byte_count: i64,
    preview: String,
}

#[derive(Debug)]
struct OutputSignature {
    output_digest_hex: String,
    output_compare_basis: String,
    stream_count: i32,
    byte_count: i64,
    preview: String,
}

fn normalize_output_compare_mode(mode: &str) -> String {
    match mode.trim() {
        "text" => "text".to_string(),
        _ => "binary".to_string(),
    }
}

async fn output_signature(
    mut outputs: Vec<JobOutputView>,
    mode: &str,
    object_store: Option<&BackupObjectStore>,
    artifact_max_bytes: usize,
) -> Result<OutputSignature> {
    outputs.sort_by_key(|output| output.seq);
    if outputs.is_empty() {
        return Ok(OutputSignature {
            output_digest_hex: vpsman_common::payload_hash(&[]),
            output_compare_basis: mode.to_string(),
            stream_count: 0,
            byte_count: 0,
            preview: "No retained output".to_string(),
        });
    }
    if mode == "text" {
        if let Some(signature) = text_output_signature(&outputs) {
            return Ok(signature);
        }
        // Text comparison has always fallen back to retained chunk metadata
        // when an artifact prevents inline UTF-8 decoding. Keep that separate
        // behavior unchanged; only Binary exact owns object materialization.
        if outputs.iter().any(|output| output.storage != "inline") {
            return Ok(binary_metadata_output_signature(&outputs));
        }
    }
    binary_output_signature(&outputs, object_store, artifact_max_bytes).await
}

fn text_output_signature(outputs: &[JobOutputView]) -> Option<OutputSignature> {
    let mut total_bytes = 0_i64;
    let mut canonical = Vec::new();
    let mut preview_text = String::new();
    for (stream, stream_outputs) in logical_output_streams(outputs) {
        let mut stream_bytes = Vec::new();
        for output in stream_outputs {
            if output.storage != "inline" {
                return None;
            }
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(&output.data_base64)
                .ok()?;
            total_bytes += decoded.len() as i64;
            stream_bytes.extend_from_slice(&decoded);
        }
        let text = String::from_utf8(stream_bytes).ok()?;
        let normalized = normalize_text_for_comparison(&text);
        append_canonical_field(&mut canonical, stream.as_bytes());
        append_canonical_field(&mut canonical, normalized.as_bytes());
        if !normalized.is_empty() {
            if !preview_text.is_empty() {
                preview_text.push('\n');
            }
            preview_text.push_str(&normalized);
        }
    }
    Some(OutputSignature {
        output_digest_hex: vpsman_common::payload_hash(&canonical),
        output_compare_basis: "text".to_string(),
        stream_count: outputs.len() as i32,
        byte_count: total_bytes,
        preview: sanitized_preview(preview_text.as_bytes()),
    })
}

async fn binary_output_signature(
    outputs: &[JobOutputView],
    object_store: Option<&BackupObjectStore>,
    artifact_max_bytes: usize,
) -> Result<OutputSignature> {
    let mut byte_count = 0_u64;
    let mut canonical = Sha256::new();
    let mut preview_bytes = Vec::new();
    for (stream, stream_outputs) in logical_output_streams(outputs) {
        append_canonical_hash_field(&mut canonical, stream.as_bytes());
        let stream_byte_count = logical_stream_byte_count(&stream_outputs)?;
        canonical.update(stream_byte_count.to_be_bytes());
        byte_count = byte_count
            .checked_add(stream_byte_count)
            .context("job-output comparison byte count overflow")?;
        for output in stream_outputs {
            match output.storage.as_str() {
                "inline" => {
                    let decoded = base64::engine::general_purpose::STANDARD
                        .decode(&output.data_base64)
                        .context("invalid inline job-output payload")?;
                    append_binary_signature_bytes(&mut canonical, &mut preview_bytes, &decoded);
                }
                "object_store" => {
                    let store = object_store.context(
                        "job-output object store is unavailable for Binary exact comparison",
                    )?;
                    append_verified_artifact_bytes(
                        &mut canonical,
                        &mut preview_bytes,
                        store,
                        output,
                        artifact_max_bytes,
                    )
                    .await?;
                }
                storage => {
                    bail!("job-output bytes are unavailable for Binary exact comparison: {storage}")
                }
            }
        }
    }
    let byte_count = i64::try_from(byte_count).context("job-output comparison is too large")?;
    Ok(OutputSignature {
        output_digest_hex: hex::encode(canonical.finalize()),
        output_compare_basis: "binary".to_string(),
        stream_count: outputs.len() as i32,
        byte_count,
        preview: sanitized_preview(&preview_bytes),
    })
}

fn logical_stream_byte_count(outputs: &[&JobOutputView]) -> Result<u64> {
    outputs.iter().try_fold(0_u64, |total, output| {
        let size = match output.storage.as_str() {
            "inline" => standard_base64_decoded_len(&output.data_base64)?,
            "object_store" => {
                let size = output
                    .artifact_size_bytes
                    .context("job-output artifact size is missing")?;
                u64::try_from(size).context("job-output artifact size is invalid")?
            }
            storage => {
                bail!("job-output bytes are unavailable for Binary exact comparison: {storage}")
            }
        };
        total
            .checked_add(size)
            .context("job-output stream byte count overflow")
    })
}

fn standard_base64_decoded_len(value: &str) -> Result<u64> {
    let bytes = value.as_bytes();
    ensure!(
        bytes.len().is_multiple_of(4),
        "invalid inline job-output payload length"
    );
    if bytes.is_empty() {
        return Ok(0);
    }
    let padding = if bytes.ends_with(b"==") {
        2_usize
    } else if bytes.ends_with(b"=") {
        1_usize
    } else {
        0_usize
    };
    ensure!(
        !bytes[..bytes.len() - padding].contains(&b'='),
        "invalid inline job-output payload padding"
    );
    let decoded = (bytes.len() / 4)
        .checked_mul(3)
        .and_then(|length| length.checked_sub(padding))
        .context("inline job-output payload length overflow")?;
    Ok(decoded as u64)
}

fn append_canonical_hash_field(hasher: &mut Sha256, value: &[u8]) {
    hasher.update((value.len() as u64).to_be_bytes());
    hasher.update(value);
}

fn append_binary_signature_bytes(hasher: &mut Sha256, preview: &mut Vec<u8>, bytes: &[u8]) {
    hasher.update(bytes);
    let remaining = OUTPUT_COMPARISON_PREVIEW_BYTES.saturating_sub(preview.len());
    preview.extend_from_slice(&bytes[..bytes.len().min(remaining)]);
}

async fn append_verified_artifact_bytes(
    canonical: &mut Sha256,
    preview: &mut Vec<u8>,
    store: &BackupObjectStore,
    output: &JobOutputView,
    artifact_max_bytes: usize,
) -> Result<()> {
    let object_key = output
        .artifact_object_key
        .as_deref()
        .context("job-output artifact key is missing")?;
    let expected_hash = output
        .artifact_sha256_hex
        .as_deref()
        .context("job-output artifact hash is missing")?;
    let expected_size = output
        .artifact_size_bytes
        .context("job-output artifact size is missing")?;
    let expected_size =
        u64::try_from(expected_size).context("job-output artifact size is invalid")?;
    let verified = store
        .verified_object_file(object_key, expected_hash, expected_size, artifact_max_bytes)
        .await
        .with_context(|| format!("failed to verify job-output artifact {object_key}"))?;

    let read_result = async {
        let mut file = tokio::fs::File::open(&verified.path)
            .await
            .with_context(|| format!("failed to open job-output artifact {object_key}"))?;
        let mut artifact_hash = Sha256::new();
        let mut actual_size = 0_u64;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let read = file
                .read(&mut buffer)
                .await
                .with_context(|| format!("failed to read job-output artifact {object_key}"))?;
            if read == 0 {
                break;
            }
            actual_size = actual_size
                .checked_add(read as u64)
                .context("job-output artifact size overflow")?;
            ensure!(
                actual_size <= expected_size,
                "job-output artifact size changed during comparison"
            );
            artifact_hash.update(&buffer[..read]);
            append_binary_signature_bytes(canonical, preview, &buffer[..read]);
        }
        ensure!(
            actual_size == expected_size,
            "job-output artifact size changed during comparison"
        );
        ensure!(
            hex::encode(artifact_hash.finalize()) == expected_hash,
            "job-output artifact hash changed during comparison"
        );
        Ok(())
    }
    .await;

    // `verified` owns an S3 spool until this function returns. Its Drop guard
    // also runs if this comparison future is cancelled during open or read.
    read_result
}

fn binary_metadata_output_signature(outputs: &[JobOutputView]) -> OutputSignature {
    let mut byte_count = 0_i64;
    let mut canonical = Vec::new();
    for (stream, stream_outputs) in logical_output_streams(outputs) {
        append_canonical_field(&mut canonical, stream.as_bytes());
        for output in stream_outputs {
            append_canonical_field(&mut canonical, output.storage.as_bytes());
            if output.storage == "inline" {
                let decoded = base64::engine::general_purpose::STANDARD
                    .decode(&output.data_base64)
                    .unwrap_or_default();
                byte_count += decoded.len() as i64;
                append_canonical_field(&mut canonical, &decoded);
            } else {
                let size = output.artifact_size_bytes.unwrap_or_default().max(0);
                byte_count += size;
                append_canonical_field(&mut canonical, &size.to_be_bytes());
                append_canonical_field(
                    &mut canonical,
                    output
                        .artifact_sha256_hex
                        .as_deref()
                        .unwrap_or("missing-artifact-hash")
                        .as_bytes(),
                );
            }
        }
    }
    OutputSignature {
        output_digest_hex: vpsman_common::payload_hash(&canonical),
        output_compare_basis: "binary_metadata".to_string(),
        stream_count: outputs.len() as i32,
        byte_count,
        preview: format!(
            "Artifact-backed retained output; {} chunks, {} bytes. Download chunks for full content.",
            outputs.len(),
            byte_count
        ),
    }
}

fn logical_output_streams(outputs: &[JobOutputView]) -> Vec<(&str, Vec<&JobOutputView>)> {
    let mut streams = BTreeMap::<&str, Vec<&JobOutputView>>::new();
    for output in outputs {
        streams.entry(&output.stream).or_default().push(output);
    }
    let mut streams = streams.into_iter().collect::<Vec<_>>();
    streams.sort_by(|(left, _), (right, _)| {
        logical_stream_rank(left)
            .cmp(&logical_stream_rank(right))
            .then_with(|| left.cmp(right))
    });
    streams
}

fn logical_stream_rank(stream: &str) -> u8 {
    match stream {
        "stdout" => 0,
        "stderr" => 1,
        "pty" => 2,
        "status" => 3,
        _ => 4,
    }
}

fn append_canonical_field(canonical: &mut Vec<u8>, value: &[u8]) {
    canonical.extend_from_slice(&(value.len() as u64).to_be_bytes());
    canonical.extend_from_slice(value);
}

fn normalize_text_for_comparison(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    normalized
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_string()
}

fn command_template_from_row(
    row: sqlx::postgres::PgRow,
) -> std::result::Result<CommandTemplateView, sqlx::Error> {
    let operation: SqlJson<serde_json::Value> = row.try_get("operation")?;
    let defaults: SqlJson<serde_json::Value> = row.try_get("defaults")?;
    Ok(CommandTemplateView {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        built_in: false,
        scope_kind: row.try_get("scope_kind")?,
        scope_value: row.try_get("scope_value")?,
        command_type: row.try_get("command_type")?,
        display_group: row.try_get("display_group")?,
        operation: operation.0,
        defaults: defaults.0,
        actor_id: row.try_get("actor_id")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn normalized_defaults(request: &UpsertCommandTemplateRequest) -> serde_json::Value {
    if request.defaults.is_object() {
        request.defaults.clone()
    } else {
        serde_json::json!({})
    }
}

fn command_template_audit_metadata(
    template: &CommandTemplateView,
    operator: &AuthContext,
) -> serde_json::Value {
    serde_json::json!({
        "template_id": template.id,
        "name": template.name,
        "scope_kind": template.scope_kind,
        "scope_value": template.scope_value,
        "command_type": template.command_type,
        "display_group": template.display_group,
        "result": "succeeded",
        "operator_id": operator.operator.id,
        "operator_username": operator.operator.username,
        "operator_role": operator.operator.role,
        "operator_session_id": operator.audit_session_id(),
        "origin_kind": "operator_request",
        "component": "command-template-controller",
    })
}

async fn insert_command_template_audit_in_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    template: &CommandTemplateView,
    operator: &AuthContext,
    action: &'static str,
) -> Result<()> {
    sqlx::query(
        r#"
        INSERT INTO audit_logs (id, actor_id, action, target, command_hash, metadata)
        VALUES ($1, $2, $3, $4, NULL, $5)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(operator.operator.id)
    .bind(action)
    .bind(format!("command_template:{}", template.id))
    .bind(command_template_audit_metadata(template, operator))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub(crate) fn validate_command_template_request(
    request: &UpsertCommandTemplateRequest,
) -> Result<()> {
    validate_template_token(&request.name, 96, "name")?;
    ensure!(
        matches!(
            request.scope_kind.as_str(),
            "global" | "provider" | "tag" | "client"
        ),
        "command template scope kind is invalid"
    );
    match request.scope_kind.as_str() {
        "global" => ensure!(
            request.scope_value.is_none(),
            "global command templates must not set scope_value"
        ),
        _ => {
            let value = request.scope_value.as_deref().unwrap_or_default().trim();
            validate_template_token(value, 128, "scope_value")?;
        }
    }
    if let Some(display_group) = request.display_group.as_deref() {
        validate_template_token(display_group, 64, "display_group")?;
    }
    ensure!(
        request.operation.is_object(),
        "command template operation must be a JSON object"
    );
    let command = parsed_template_operation(request)?;
    ensure!(
        !matches!(command, JobCommand::RuntimeConfigSync { .. }),
        "runtime_config_sync templates are server-issued"
    );
    ensure!(
        !matches!(command, JobCommand::PackageUpdateBatch { .. }),
        "package_update_batch belongs to one review and cannot be saved"
    );
    ensure!(
        request.defaults.is_null() || request.defaults.is_object(),
        "command template defaults must be a JSON object"
    );
    Ok(())
}

struct CommandTemplateParts {
    command_type: String,
    display_group: Option<String>,
    operation: serde_json::Value,
}

fn command_template_parts(request: &UpsertCommandTemplateRequest) -> Result<CommandTemplateParts> {
    let command = parsed_template_operation(request)?;
    let command_type = job_command_type_label(&command).to_string();
    let display_group = request
        .display_group
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .or_else(|| job_command_display_group(&command_type).map(ToString::to_string));
    Ok(CommandTemplateParts {
        command_type,
        display_group,
        operation: request.operation.clone(),
    })
}

fn parsed_template_operation(request: &UpsertCommandTemplateRequest) -> Result<JobCommand> {
    Ok(serde_json::from_value::<JobCommand>(
        request.operation.clone(),
    )?)
}

fn validate_template_token(value: &str, max_len: usize, label: &str) -> Result<()> {
    let value = value.trim();
    ensure!(!value.is_empty(), "{label} is required");
    ensure!(value.len() <= max_len, "{label} is too long");
    ensure!(
        !value.chars().any(char::is_control),
        "{label} contains a control character"
    );
    Ok(())
}

fn sanitized_preview(bytes: &[u8]) -> String {
    let limit = bytes.len().min(OUTPUT_COMPARISON_PREVIEW_BYTES);
    String::from_utf8_lossy(&bytes[..limit])
        .chars()
        .map(|ch| {
            if ch.is_control() && !matches!(ch, '\n' | '\r' | '\t') {
                ' '
            } else {
                ch
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "tests_repository_command_templates.rs"]
mod tests;
