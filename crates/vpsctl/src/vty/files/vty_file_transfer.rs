use std::path::PathBuf;

use anyhow::{Context, Result};
use uuid::Uuid;
use vpsman_common::{
    validate_file_transfer_download_session, validate_file_transfer_session, FileExistingPolicy,
    FILE_TRANSFER_CHUNK_BYTES, MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
    MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
};

use crate::{
    commands_file_transfer::{
        execute_file_transfer_upload, generate_resume_token, upload_ownership,
        FileTransferMultiTargetPolicy, FileTransferUploadPlan, FileTransferUploadSource,
    },
    commands_file_transfer_download::{
        execute_file_transfer_download, FileTransferDownloadMultiTargetPolicy,
        FileTransferDownloadPlan,
    },
    vty_jobs::{VtyJobSelection, VtyPrivilegeContext},
};

pub(crate) fn parse_vty_file_transfer_upload(tokens: &[&str]) -> Result<FileTransferUploadPlan> {
    let mut source = None;
    let mut source_artifact_id = None;
    let mut path = None;
    let mut mode = 0o644_u32;
    let mut max_timeout_secs = 60_u64;
    let mut privilege_ttl_secs = 300_u64;
    let mut session_id = None;
    let mut resume_token = None;
    let mut chunk_size_bytes = FILE_TRANSFER_CHUNK_BYTES as u32;
    let mut rate_limit_kbps = 0_u32;
    let mut existing_policy = FileExistingPolicy::Replace;
    let mut owner = None;
    let mut group = None;
    let mut ownership_policy = "fail";
    let mut poll_interval_ms = 250_u64;
    let mut max_polls = 0_u32;
    let mut multi_target_policy = FileTransferMultiTargetPolicy::SameOffset;
    let mut target_tokens = Vec::new();
    let mut index = 0;
    while index < tokens.len() {
        match tokens[index] {
            "--source" => {
                source = Some(PathBuf::from(
                    tokens
                        .get(index + 1)
                        .context("--source requires a local file path")?,
                ));
                index += 2;
            }
            value if value.starts_with("--source=") => {
                source = Some(PathBuf::from(value.trim_start_matches("--source=")));
                index += 1;
            }
            "--source-artifact-id" => {
                source_artifact_id = Some(parse_uuid(
                    "--source-artifact-id",
                    tokens.get(index + 1).copied(),
                )?);
                index += 2;
            }
            value if value.starts_with("--source-artifact-id=") => {
                source_artifact_id = Some(parse_uuid(
                    "--source-artifact-id",
                    Some(value.trim_start_matches("--source-artifact-id=")),
                )?);
                index += 1;
            }
            "--path" => {
                path = Some(
                    tokens
                        .get(index + 1)
                        .context("--path requires a remote absolute path")?
                        .to_string(),
                );
                index += 2;
            }
            value if value.starts_with("--path=") => {
                path = Some(value.trim_start_matches("--path=").to_string());
                index += 1;
            }
            "--mode" => {
                mode = parse_mode(tokens.get(index + 1).copied())?;
                index += 2;
            }
            value if value.starts_with("--mode=") => {
                mode = parse_mode(Some(value.trim_start_matches("--mode=")))?;
                index += 1;
            }
            "--max-timeout" => {
                max_timeout_secs = parse_bounded_u64(
                    "--max-timeout",
                    tokens.get(index + 1).copied(),
                    1,
                    MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
                )?;
                index += 2;
            }
            value if value.starts_with("--max-timeout=") => {
                max_timeout_secs = parse_bounded_u64(
                    "--max-timeout",
                    Some(value.trim_start_matches("--max-timeout=")),
                    1,
                    MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
                )?;
                index += 1;
            }
            "--privilege-ttl" => {
                privilege_ttl_secs =
                    parse_bounded_u64("--privilege-ttl", tokens.get(index + 1).copied(), 15, 300)?;
                index += 2;
            }
            value if value.starts_with("--privilege-ttl=") => {
                privilege_ttl_secs = parse_bounded_u64(
                    "--privilege-ttl",
                    Some(value.trim_start_matches("--privilege-ttl=")),
                    15,
                    300,
                )?;
                index += 1;
            }
            "--session-id" => {
                session_id = Some(parse_uuid("--session-id", tokens.get(index + 1).copied())?);
                index += 2;
            }
            value if value.starts_with("--session-id=") => {
                session_id = Some(parse_uuid(
                    "--session-id",
                    Some(value.trim_start_matches("--session-id=")),
                )?);
                index += 1;
            }
            "--resume-token" => {
                resume_token = Some(
                    tokens
                        .get(index + 1)
                        .context("--resume-token requires a value")?
                        .to_string(),
                );
                index += 2;
            }
            value if value.starts_with("--resume-token=") => {
                resume_token = Some(value.trim_start_matches("--resume-token=").to_string());
                index += 1;
            }
            "--chunk-size-bytes" => {
                chunk_size_bytes = parse_bounded_u64(
                    "--chunk-size-bytes",
                    tokens.get(index + 1).copied(),
                    1,
                    FILE_TRANSFER_CHUNK_BYTES as u64,
                )? as u32;
                index += 2;
            }
            value if value.starts_with("--chunk-size-bytes=") => {
                chunk_size_bytes = parse_bounded_u64(
                    "--chunk-size-bytes",
                    Some(value.trim_start_matches("--chunk-size-bytes=")),
                    1,
                    FILE_TRANSFER_CHUNK_BYTES as u64,
                )? as u32;
                index += 1;
            }
            "--rate-limit-kbps" => {
                rate_limit_kbps = parse_bounded_u64(
                    "--rate-limit-kbps",
                    tokens.get(index + 1).copied(),
                    0,
                    MAX_FILE_TRANSFER_RATE_LIMIT_KBPS as u64,
                )? as u32;
                index += 2;
            }
            value if value.starts_with("--rate-limit-kbps=") => {
                rate_limit_kbps = parse_bounded_u64(
                    "--rate-limit-kbps",
                    Some(value.trim_start_matches("--rate-limit-kbps=")),
                    0,
                    MAX_FILE_TRANSFER_RATE_LIMIT_KBPS as u64,
                )? as u32;
                index += 1;
            }
            "--owner" | "--group" | "--ownership-policy" => {
                let key = tokens[index];
                let value = *tokens
                    .get(index + 1)
                    .with_context(|| format!("{key} requires a value"))?;
                match key {
                    "--owner" => owner = Some(value.to_owned()),
                    "--group" => group = Some(value.to_owned()),
                    _ => ownership_policy = value,
                }
                index += 2;
            }
            value if value.starts_with("--owner=") => {
                owner = Some(value.trim_start_matches("--owner=").to_owned());
                index += 1;
            }
            value if value.starts_with("--group=") => {
                group = Some(value.trim_start_matches("--group=").to_owned());
                index += 1;
            }
            value if value.starts_with("--ownership-policy=") => {
                ownership_policy = value.trim_start_matches("--ownership-policy=");
                index += 1;
            }
            "--existing-policy" => {
                existing_policy = parse_existing_policy(tokens.get(index + 1).copied())?;
                index += 2;
            }
            value if value.starts_with("--existing-policy=") => {
                existing_policy =
                    parse_existing_policy(Some(value.trim_start_matches("--existing-policy=")))?;
                index += 1;
            }
            "--poll-interval-ms" => {
                poll_interval_ms = parse_bounded_u64(
                    "--poll-interval-ms",
                    tokens.get(index + 1).copied(),
                    100,
                    10_000,
                )?;
                index += 2;
            }
            value if value.starts_with("--poll-interval-ms=") => {
                poll_interval_ms = parse_bounded_u64(
                    "--poll-interval-ms",
                    Some(value.trim_start_matches("--poll-interval-ms=")),
                    100,
                    10_000,
                )?;
                index += 1;
            }
            "--max-polls" => {
                max_polls =
                    parse_bounded_u64("--max-polls", tokens.get(index + 1).copied(), 0, 100_000)?
                        as u32;
                index += 2;
            }
            value if value.starts_with("--max-polls=") => {
                max_polls = parse_bounded_u64(
                    "--max-polls",
                    Some(value.trim_start_matches("--max-polls=")),
                    0,
                    100_000,
                )? as u32;
                index += 1;
            }
            "--multi-target-policy" => {
                multi_target_policy = FileTransferMultiTargetPolicy::parse(
                    tokens
                        .get(index + 1)
                        .context("--multi-target-policy requires a value")?,
                )?;
                index += 2;
            }
            value if value.starts_with("--multi-target-policy=") => {
                multi_target_policy = FileTransferMultiTargetPolicy::parse(
                    value.trim_start_matches("--multi-target-policy="),
                )?;
                index += 1;
            }
            value => {
                target_tokens.push(value);
                index += 1;
            }
        }
    }
    let source = match (source, source_artifact_id) {
        (Some(path), None) => FileTransferUploadSource::LocalFile(path),
        (None, Some(artifact_id)) => FileTransferUploadSource::SourceArtifact { artifact_id },
        (None, None) => anyhow::bail!("--source or --source-artifact-id is required"),
        (Some(_), Some(_)) => anyhow::bail!("use only one of --source or --source-artifact-id"),
    };
    let path = path.context("--path is required")?;
    let selection = VtyJobSelection::parse(&target_tokens)?;
    anyhow::ensure!(
        selection.confirmed,
        "file-transfer-upload requires --confirmed because it writes a remote file"
    );
    let effective_session_id = session_id.unwrap_or_else(Uuid::new_v4);
    let resume_hash = validation_resume_token_hash(resume_token.as_deref());
    validate_file_transfer_session(
        effective_session_id,
        &path,
        mode,
        0,
        &"0".repeat(64),
        chunk_size_bytes,
        rate_limit_kbps,
        &resume_hash,
    )
    .map_err(|error| anyhow::anyhow!(error.to_string()))?;
    Ok(FileTransferUploadPlan {
        source,
        path,
        mode,
        clients: selection.clients,
        tags: selection.tags,
        privilege_ttl_secs,
        max_timeout_secs,
        confirmed: selection.confirmed,
        session_id,
        resume_token,
        chunk_size_bytes,
        rate_limit_kbps,
        existing_policy,
        ownership: upload_ownership(owner, group, ownership_policy)?,
        poll_interval_ms,
        max_polls,
        multi_target_policy,
    })
}

pub(crate) fn parse_vty_file_transfer_download(
    tokens: &[&str],
) -> Result<FileTransferDownloadPlan> {
    let mut destination = None;
    let mut path = None;
    let mut max_timeout_secs = 60_u64;
    let mut privilege_ttl_secs = 300_u64;
    let mut session_id = None;
    let mut resume_token = None;
    let mut follow_symlinks = false;
    let mut chunk_size_bytes = FILE_TRANSFER_CHUNK_BYTES as u32;
    let mut rate_limit_kbps = 0_u32;
    let mut poll_interval_ms = 250_u64;
    let mut max_polls = 0_u32;
    let mut multi_target_policy = FileTransferDownloadMultiTargetPolicy::SingleTarget;
    let mut target_tokens = Vec::new();
    let mut index = 0;
    while index < tokens.len() {
        match tokens[index] {
            "--destination" => {
                destination = Some(PathBuf::from(
                    tokens
                        .get(index + 1)
                        .context("--destination requires a local file path")?,
                ));
                index += 2;
            }
            value if value.starts_with("--destination=") => {
                destination = Some(PathBuf::from(value.trim_start_matches("--destination=")));
                index += 1;
            }
            "--path" => {
                path = Some(
                    tokens
                        .get(index + 1)
                        .context("--path requires a remote absolute path")?
                        .to_string(),
                );
                index += 2;
            }
            value if value.starts_with("--path=") => {
                path = Some(value.trim_start_matches("--path=").to_string());
                index += 1;
            }
            "--follow-symlinks" => {
                follow_symlinks = true;
                index += 1;
            }
            "--max-timeout" => {
                max_timeout_secs = parse_bounded_u64(
                    "--max-timeout",
                    tokens.get(index + 1).copied(),
                    1,
                    MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
                )?;
                index += 2;
            }
            value if value.starts_with("--max-timeout=") => {
                max_timeout_secs = parse_bounded_u64(
                    "--max-timeout",
                    Some(value.trim_start_matches("--max-timeout=")),
                    1,
                    MAX_CONFIGURABLE_JOB_TIMEOUT_SECS,
                )?;
                index += 1;
            }
            "--privilege-ttl" => {
                privilege_ttl_secs =
                    parse_bounded_u64("--privilege-ttl", tokens.get(index + 1).copied(), 15, 300)?;
                index += 2;
            }
            value if value.starts_with("--privilege-ttl=") => {
                privilege_ttl_secs = parse_bounded_u64(
                    "--privilege-ttl",
                    Some(value.trim_start_matches("--privilege-ttl=")),
                    15,
                    300,
                )?;
                index += 1;
            }
            "--session-id" => {
                session_id = Some(parse_uuid("--session-id", tokens.get(index + 1).copied())?);
                index += 2;
            }
            value if value.starts_with("--session-id=") => {
                session_id = Some(parse_uuid(
                    "--session-id",
                    Some(value.trim_start_matches("--session-id=")),
                )?);
                index += 1;
            }
            "--resume-token" => {
                resume_token = Some(
                    tokens
                        .get(index + 1)
                        .context("--resume-token requires a value")?
                        .to_string(),
                );
                index += 2;
            }
            value if value.starts_with("--resume-token=") => {
                resume_token = Some(value.trim_start_matches("--resume-token=").to_string());
                index += 1;
            }
            "--chunk-size-bytes" => {
                chunk_size_bytes = parse_bounded_u64(
                    "--chunk-size-bytes",
                    tokens.get(index + 1).copied(),
                    1,
                    FILE_TRANSFER_CHUNK_BYTES as u64,
                )? as u32;
                index += 2;
            }
            value if value.starts_with("--chunk-size-bytes=") => {
                chunk_size_bytes = parse_bounded_u64(
                    "--chunk-size-bytes",
                    Some(value.trim_start_matches("--chunk-size-bytes=")),
                    1,
                    FILE_TRANSFER_CHUNK_BYTES as u64,
                )? as u32;
                index += 1;
            }
            "--rate-limit-kbps" => {
                rate_limit_kbps = parse_bounded_u64(
                    "--rate-limit-kbps",
                    tokens.get(index + 1).copied(),
                    0,
                    MAX_FILE_TRANSFER_RATE_LIMIT_KBPS as u64,
                )? as u32;
                index += 2;
            }
            value if value.starts_with("--rate-limit-kbps=") => {
                rate_limit_kbps = parse_bounded_u64(
                    "--rate-limit-kbps",
                    Some(value.trim_start_matches("--rate-limit-kbps=")),
                    0,
                    MAX_FILE_TRANSFER_RATE_LIMIT_KBPS as u64,
                )? as u32;
                index += 1;
            }
            "--poll-interval-ms" => {
                poll_interval_ms = parse_bounded_u64(
                    "--poll-interval-ms",
                    tokens.get(index + 1).copied(),
                    100,
                    10_000,
                )?;
                index += 2;
            }
            value if value.starts_with("--poll-interval-ms=") => {
                poll_interval_ms = parse_bounded_u64(
                    "--poll-interval-ms",
                    Some(value.trim_start_matches("--poll-interval-ms=")),
                    100,
                    10_000,
                )?;
                index += 1;
            }
            "--max-polls" => {
                max_polls =
                    parse_bounded_u64("--max-polls", tokens.get(index + 1).copied(), 0, 100_000)?
                        as u32;
                index += 2;
            }
            value if value.starts_with("--max-polls=") => {
                max_polls = parse_bounded_u64(
                    "--max-polls",
                    Some(value.trim_start_matches("--max-polls=")),
                    0,
                    100_000,
                )? as u32;
                index += 1;
            }
            "--multi-target-policy" => {
                multi_target_policy = FileTransferDownloadMultiTargetPolicy::parse(
                    tokens
                        .get(index + 1)
                        .context("--multi-target-policy requires a value")?,
                )?;
                index += 2;
            }
            value if value.starts_with("--multi-target-policy=") => {
                multi_target_policy = FileTransferDownloadMultiTargetPolicy::parse(
                    value.trim_start_matches("--multi-target-policy="),
                )?;
                index += 1;
            }
            value => {
                target_tokens.push(value);
                index += 1;
            }
        }
    }
    let destination = destination.context("--destination is required")?;
    let path = path.context("--path is required")?;
    let selection = VtyJobSelection::parse(&target_tokens)?;
    anyhow::ensure!(
        selection.confirmed,
        "file-transfer-download requires --confirmed because it writes a local file"
    );
    let effective_session_id = session_id.unwrap_or_else(Uuid::new_v4);
    let resume_hash = validation_resume_token_hash(resume_token.as_deref());
    validate_file_transfer_download_session(
        effective_session_id,
        &path,
        chunk_size_bytes,
        rate_limit_kbps,
        &resume_hash,
    )
    .map_err(|error| anyhow::anyhow!(error.to_string()))?;
    Ok(FileTransferDownloadPlan {
        destination,
        path,
        follow_symlinks,
        clients: selection.clients,
        tags: selection.tags,
        privilege_ttl_secs,
        max_timeout_secs,
        confirmed: selection.confirmed,
        session_id,
        resume_token,
        chunk_size_bytes,
        rate_limit_kbps,
        poll_interval_ms,
        max_polls,
        multi_target_policy,
    })
}

pub(crate) fn submit_vty_file_transfer_upload(
    api_url: &str,
    token: Option<&str>,
    privilege_context: &VtyPrivilegeContext,
    request: FileTransferUploadPlan,
) -> Result<String> {
    execute_file_transfer_upload(
        api_url,
        token,
        request,
        &privilege_context.password,
        &privilege_context.salt_hex,
    )
}

pub(crate) fn submit_vty_file_transfer_download(
    api_url: &str,
    token: Option<&str>,
    privilege_context: &VtyPrivilegeContext,
    request: FileTransferDownloadPlan,
) -> Result<String> {
    execute_file_transfer_download(
        api_url,
        token,
        request,
        &privilege_context.password,
        &privilege_context.salt_hex,
    )
}

fn validation_resume_token_hash(resume_token: Option<&str>) -> String {
    let token = resume_token
        .map(str::to_owned)
        .unwrap_or_else(generate_resume_token);
    vpsman_common::payload_hash(token.as_bytes())
}

fn parse_mode(value: Option<&str>) -> Result<u32> {
    let value = value.context("--mode requires a value")?.trim();
    let digits = value.strip_prefix("0o").unwrap_or(value);
    anyhow::ensure!(
        !digits.is_empty()
            && digits.len() <= 4
            && digits
                .chars()
                .all(|character| matches!(character, '0'..='7')),
        "--mode must be an octal value between 0000 and 0777"
    );
    let mode = u32::from_str_radix(digits, 8).context("--mode is not a valid octal number")?;
    vpsman_common::validate_file_mode(mode).map_err(|error| anyhow::anyhow!(error.to_string()))?;
    Ok(mode)
}

fn parse_existing_policy(value: Option<&str>) -> Result<FileExistingPolicy> {
    match value
        .context("--existing-policy requires skip or replace")?
        .trim()
    {
        "skip" => Ok(FileExistingPolicy::Skip),
        "replace" => Ok(FileExistingPolicy::Replace),
        other => anyhow::bail!("--existing-policy must be skip or replace, got {other}"),
    }
}

fn parse_uuid(label: &str, value: Option<&str>) -> Result<Uuid> {
    Uuid::parse_str(value.context(format!("{label} requires a UUID"))?)
        .with_context(|| format!("{label} must be a UUID"))
}

fn parse_bounded_u64(label: &str, value: Option<&str>, min: u64, max: u64) -> Result<u64> {
    let parsed = value
        .context(format!("{label} requires a value"))?
        .parse::<u64>()
        .with_context(|| format!("{label} must be an integer"))?;
    anyhow::ensure!(
        (min..=max).contains(&parsed),
        "{label} must be between {min} and {max}"
    );
    Ok(parsed)
}

#[cfg(test)]
#[path = "tests_vty_file_transfer.rs"]
mod tests;
