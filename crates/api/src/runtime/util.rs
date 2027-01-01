use std::{
    cmp::Ordering,
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Utc};
use vpsman_common::OutputStream;

/// Search and reporting use recorded IDs, including IDs of retired hosts.
/// Use the inventory ID length and retain case. Empty input must never
/// mean a search of the whole fleet.
pub(crate) fn exact_client_ids(mut ids: Vec<String>) -> Result<Vec<String>, String> {
    if ids.iter().any(|id| {
        id.is_empty() || id.len() > 128 || id.trim() != id || id.chars().any(char::is_control)
    }) {
        return Err("Supply a list of exact server IDs.".to_string());
    }
    ids.sort_unstable();
    ids.dedup();
    Ok(ids)
}

/// Process endpoints already cap a review at 200 messages. Never narrow
/// an explicit selection to a prefix or treat an empty selection as "all".
pub(crate) fn validate_delivery_selection(
    ids: Option<&[uuid::Uuid]>,
    limit: Option<i64>,
) -> Result<(), crate::ApiError> {
    if let Some(ids) = ids {
        if ids.is_empty()
            || ids.len() as i64 > limit.unwrap_or(200).min(200)
            || ids.iter().any(uuid::Uuid::is_nil)
            || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len()
        {
            return Err(crate::ApiError::bad_request_with_message(
                "invalid_delivery_selection",
                "Select distinct messages within the requested processing limit (up to 200)."
                    .to_owned(),
            ));
        }
    }
    Ok(())
}

/// An advancing cursor cannot use a mutable key such as name or next run.
/// An offset alongside it would skip part of the next page.
pub(crate) fn validate_definition_page(
    query: &crate::model::ListQuery,
) -> Result<(), crate::ApiError> {
    if query.after_id.is_some()
        && (query.sort.as_deref() != Some("id")
            || query
                .dir
                .as_deref()
                .is_some_and(|dir| !dir.eq_ignore_ascii_case("asc"))
            || query.offset.unwrap_or_default() != 0)
    {
        return Err(crate::ApiError::bad_request_with_message(
            "list_cursor_invalid",
            "Use after_id with ascending ID order and no offset.",
        ));
    }
    Ok(())
}

pub(crate) fn limit_or_default(limit: Option<i64>) -> i64 {
    limit.unwrap_or(100).clamp(1, 1000)
}

pub(crate) fn offset_or_default(offset: Option<i64>) -> i64 {
    offset.unwrap_or(0).clamp(0, 100_000)
}

pub(crate) fn sort_descending(dir: Option<&str>, default_descending: bool) -> bool {
    match dir.map(|value| value.trim().to_ascii_lowercase()) {
        Some(value) if value == "asc" => false,
        Some(value) if value == "desc" => true,
        _ => default_descending,
    }
}

pub(crate) fn search_pattern(q: &Option<String>) -> Option<String> {
    q.as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{}%", escape_like_pattern(value)))
}

/// Lower case as PostgreSQL makes it: every letter stays one letter.
pub(crate) fn fold_case(text: &str) -> String {
    text.chars()
        .filter_map(|letter| letter.to_lowercase().next())
        .collect()
}

pub(crate) fn escape_like_pattern(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        if matches!(character, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(character);
    }
    escaped
}

pub(crate) fn output_stream_name(stream: OutputStream) -> &'static str {
    match stream {
        OutputStream::Stdout => "stdout",
        OutputStream::Stderr => "stderr",
        OutputStream::Pty => "pty",
        OutputStream::Status => "status",
    }
}

pub(crate) fn parse_timestamp_utc(value: &str) -> Option<DateTime<Utc>> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    if let Ok(timestamp) = value.parse::<i64>() {
        return (timestamp >= 0)
            .then(|| DateTime::<Utc>::from_timestamp(timestamp, 0))
            .flatten();
    }
    DateTime::parse_from_rfc3339(value)
        .ok()
        .or_else(|| DateTime::parse_from_rfc3339(&normalize_postgres_timestamp(value)).ok())
        .map(|timestamp| timestamp.with_timezone(&Utc))
        .filter(|timestamp| timestamp.timestamp() >= 0)
}

pub(crate) fn parse_timestamp_unix(value: &str) -> Option<u64> {
    parse_timestamp_utc(value).map(|timestamp| timestamp.timestamp() as u64)
}

pub(crate) fn timestamp_in_optional_bounds(
    value: &str,
    start_unix: Option<u64>,
    end_unix: Option<u64>,
) -> bool {
    if start_unix.is_none() && end_unix.is_none() {
        return true;
    }
    parse_timestamp_unix(value).is_some_and(|timestamp| {
        start_unix.is_none_or(|start| timestamp >= start)
            && end_unix.is_none_or(|end| timestamp <= end)
    })
}

pub(crate) fn compare_timestamps_desc(left: &str, right: &str) -> Ordering {
    match (parse_timestamp_utc(left), parse_timestamp_utc(right)) {
        (Some(left_timestamp), Some(right_timestamp)) => right_timestamp
            .cmp(&left_timestamp)
            .then_with(|| right.cmp(left)),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => right.cmp(left),
    }
}

fn normalize_postgres_timestamp(value: &str) -> String {
    let mut normalized = value.replacen(' ', "T", 1);
    if let Some(offset_start) = normalized.rfind(['+', '-']) {
        let offset = &normalized[offset_start..];
        if offset.len() == 3 {
            normalized.push_str(":00");
        } else if offset.len() == 5 && !offset.contains(':') {
            normalized.insert(offset_start + 3, ':');
        }
    }
    normalized
}

pub(crate) fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
#[path = "tests_util.rs"]
mod tests;
