use super::{
    unix_now, Cause, GatewayForwardDropReason, GatewayForwardEvent, GatewayForwardEventKind,
    GatewayHttpStatusError, Outcome,
};
use serde::Deserialize;
use std::{collections::VecDeque, sync::Mutex};
use uuid::Uuid;
use vpsman_common::{GatewayOutputHistory, GatewayOutputIssue, GatewayOutputKind as Kind};

// One console page of exceptions per gateway. A retry updates the same
// record. Health sampling and storage remain bounded during a long outage.
const CAPACITY: usize = 50;

#[derive(Default)]
pub(super) struct OutputHistory(Mutex<Recent>);

#[derive(Default)]
struct Recent {
    refused: u64,
    events: VecDeque<(u64, GatewayOutputIssue)>,
}

impl OutputHistory {
    pub(super) fn snapshot(&self) -> GatewayOutputHistory {
        let recent = self.0.lock().unwrap_or_else(|error| error.into_inner());
        GatewayOutputHistory {
            capacity: CAPACITY,
            refused: recent.refused,
            issues: recent.events.iter().map(|(_, item)| item.clone()).collect(),
        }
    }

    pub(super) fn failed(
        &self,
        client_id: &str,
        event: &GatewayForwardEvent,
        error: &anyhow::Error,
        outcome: Outcome,
    ) {
        let Some(kind) = output_kind(event) else {
            return;
        };
        let http = error.downcast_ref::<GatewayHttpStatusError>();
        let cause = match http {
            None => Cause::Connection,
            Some(response) if response.has_error_code(&["gateway_session_not_active"]) => {
                Cause::SessionEnded
            }
            Some(response)
                if response.status_code == 413
                    || response.has_error_code(&[
                        "job_status_output_too_large",
                        "job_output_too_large",
                    ]) =>
            {
                Cause::TooLarge
            }
            Some(response) if response.has_error_code(&["job_target_not_active"]) => {
                Cause::TargetInactive
            }
            Some(response) if outcome == Outcome::Refused => match response.status_code {
                400 | 422 => Cause::Invalid,
                404 => Cause::JobMissing,
                409 => Cause::Conflict,
                _ => Cause::ApiResponse,
            },
            Some(_) => Cause::ApiResponse,
        };
        self.observe(
            client_id,
            event,
            kind,
            outcome,
            Some((cause, http.map(|e| e.status_code))),
            None,
        );
    }

    pub(super) fn dropped(
        &self,
        client_id: &str,
        event: &GatewayForwardEvent,
        reason: GatewayForwardDropReason,
    ) {
        let Some(kind) = output_kind(event) else {
            return;
        };
        let cause = match reason {
            GatewayForwardDropReason::Expired => Cause::Expired,
            GatewayForwardDropReason::GlobalQueueFull => Cause::GlobalQueueFull,
            GatewayForwardDropReason::TargetQueueFull => Cause::TargetQueueFull,
            GatewayForwardDropReason::ProtocolConflict => Cause::ReplayFailed,
            GatewayForwardDropReason::Coalesced => return,
        };
        let outcome = if cause == Cause::Expired {
            Outcome::Expired
        } else {
            Outcome::Dropped
        };
        self.observe(client_id, event, kind, outcome, None, Some(cause));
    }

    pub(super) fn recovered(&self, client_id: &str, event: &GatewayForwardEvent) {
        if let Some(kind) = output_kind(event) {
            self.observe(client_id, event, kind, Outcome::Recovered, None, None);
        }
    }

    fn observe(
        &self,
        client_id: &str,
        event: &GatewayForwardEvent,
        kind: Kind,
        outcome: Outcome,
        failure: Option<(Cause, Option<u16>)>,
        loss: Option<Cause>,
    ) {
        let now = unix_now();
        let mut recent = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let index = recent.events.iter().position(|(seq, item)| {
            *seq == event.enqueue_seq && item.client_id == client_id && item.kind == kind
        });
        let mut item = if let Some((_, existing)) = index.and_then(|i| recent.events.remove(i)) {
            existing
        } else {
            // A recovered record may have fallen out of the window. It must
            // never displace a newer event or invent a missing cause.
            let Some(cause) = loss.or(failure.map(|(cause, _)| cause)) else {
                return;
            };
            // Parse only the identifier fields, once per event. Do not retain
            // the response text or the command or terminal body.
            drop(recent);
            let (job_id, sequence) = identity(event, kind);
            recent = self.0.lock().unwrap_or_else(|error| error.into_inner());
            GatewayOutputIssue {
                client_id: client_id.into(),
                kind,
                job_id,
                sequence,
                queued_unix: event.created_unix,
                updated_unix: now,
                failed_attempts: 0,
                http_status: None,
                cause,
                outcome,
            }
        };
        if let Some((cause, http_status)) = failure {
            item.cause = cause;
            item.http_status = http_status;
            item.failed_attempts = item.failed_attempts.saturating_add(1);
        } else if outcome == Outcome::Dropped {
            if let Some(cause) = loss {
                item.cause = cause;
            }
        }
        if outcome == Outcome::Refused {
            recent.refused = recent.refused.saturating_add(1);
        }
        item.outcome = outcome;
        item.updated_unix = now;
        if recent.events.len() == CAPACITY {
            recent.events.pop_back();
        }
        recent.events.push_front((event.enqueue_seq, item));
    }
}

fn output_kind(event: &GatewayForwardEvent) -> Option<Kind> {
    match event.kind {
        GatewayForwardEventKind::CommandOutput => Some(Kind::Command),
        GatewayForwardEventKind::TerminalOutput => Some(Kind::Terminal),
        _ => None,
    }
}

fn identity(event: &GatewayForwardEvent, kind: Kind) -> (Option<Uuid>, Option<i64>) {
    #[derive(Deserialize)]
    struct Command {
        job_id: Uuid,
        seq: Option<i32>,
    }
    #[derive(Deserialize)]
    struct Terminal {
        output: Frame,
    }
    #[derive(Deserialize)]
    struct Frame {
        job_id: Uuid,
        terminal_seq: Option<u64>,
    }

    match kind {
        Kind::Command => {
            if let Some(reference) = &event.command_output {
                return (Some(reference.job_id), Some(i64::from(reference.seq)));
            }
            if let Ok(frame) = serde_json::from_slice::<Command>(&event.body) {
                return (Some(frame.job_id), frame.seq.map(i64::from));
            }
        }
        Kind::Terminal => {
            if let Ok(frame) = serde_json::from_slice::<Terminal>(&event.body) {
                return (
                    Some(frame.output.job_id),
                    frame
                        .output
                        .terminal_seq
                        .and_then(|seq| seq.try_into().ok()),
                );
            }
        }
    }
    (None, None)
}
