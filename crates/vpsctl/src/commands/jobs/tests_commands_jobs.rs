use super::*;
use crate::test_api::{scripted_api, Request};

#[test]
fn renders_followed_job_output_as_text_and_json() {
    let output = JobOutputRecord {
        client_id: "edge-a".to_string(),
        seq: 7,
        stream: "pty".to_string(),
        storage: None,
        artifact_object_key: None,
        artifact_sha256_hex: None,
        artifact_size_bytes: None,
        data_base64: BASE64.encode("hello\r\n"),
        done: true,
    };

    let text = render_job_output(&output, false).unwrap();
    assert_eq!(text, "[edge-a pty #7 done] hello\n");

    let json = render_job_output(&output, true).unwrap();
    let value = serde_json::from_str::<serde_json::Value>(&json).unwrap();
    assert_eq!(value["event"], "job_output");
    assert_eq!(value["client_id"], "edge-a");
    assert_eq!(value["stream"], "pty");
    assert_eq!(value["done"], true);
}

#[test]
fn job_follow_uses_common_terminal_statuses() {
    for status in vpsman_common::job_terminal_statuses() {
        assert!(JobStatus::parse(status).is_some_and(JobStatus::is_terminal));
    }
    for status in vpsman_common::job_statuses()
        .iter()
        .filter(|status| !vpsman_common::job_terminal_statuses().contains(status))
    {
        assert!(!JobStatus::parse(status).is_some_and(JobStatus::is_terminal));
    }
}

#[test]
fn staged_rollout_requires_explicit_resolved_canaries() {
    let targets = vec!["client-a".to_string(), "client-b".to_string()];
    let policy =
        build_job_rollout_policy(&["client-a".to_string()], None, None, None, false, &targets)
            .unwrap()
            .unwrap();
    assert_eq!(policy.canary_client_ids, vec!["client-a"]);
    assert_eq!(policy.batch_size, 5);
    assert_eq!(policy.max_failures, 0);
    assert!(policy.pause_after_canary);

    assert!(build_job_rollout_policy(
        &["client-missing".to_string()],
        Some(1),
        Some(0),
        Some(0),
        false,
        &targets,
    )
    .unwrap_err()
    .to_string()
    .contains("not in the resolved target snapshot"));
}

#[test]
fn rollout_modifiers_without_canary_are_rejected() {
    let targets = vec!["client-a".to_string(), "client-b".to_string()];
    assert!(
        build_job_rollout_policy(&[], Some(10), None, None, false, &targets)
            .unwrap_err()
            .to_string()
            .contains("explicit --rollout-canary")
    );
    assert!(
        build_job_rollout_policy(&[], None, None, None, false, &targets)
            .unwrap()
            .is_none()
    );
}

#[test]
fn job_history_note_preserves_whole_fixed_ids_for_multiline_and_large_selections() {
    let note = crate::jobs::job_selector_note;
    assert_eq!(note("status:online", &[]), "status:online");
    assert_eq!(
        note("tag:a # choice\n|| tag:b", &["Edge".into(), "edge".into()]),
        "vps.id in [/^Edge$/, /^edge$/]"
    );
    let ids = (0..1000)
        .map(|id| format!("server-{id}"))
        .collect::<Vec<_>>();
    let text = note(&vpsman_common::exact_client_selector(&ids), &ids);
    assert_eq!(text, "1000 fixed servers (see job targets)");
}

fn output(client_id: &str, seq: i32, text: &str) -> serde_json::Value {
    serde_json::json!({
        "client_id": client_id, "seq": seq, "stream": "stdout",
        "data_base64": BASE64.encode(text), "done": true,
    })
}

/// The list as the API returns it: by server, and always with a cursor.
fn output_page(rows: &[serde_json::Value], request: &Request) -> serde_json::Value {
    let argument = |name: &str| {
        request
            .line
            .split(['?', '&'])
            .find_map(|part| part.strip_prefix(name))
            .map(str::to_string)
    };
    let after = argument("cursor=");
    let only = argument("client_id=");
    let key = |row: &serde_json::Value| format!("{}.{}", row["client_id"], row["seq"]);
    let mut items = rows
        .iter()
        .filter(|row| only.as_ref().is_none_or(|id| row["client_id"] == *id))
        .filter(|row| {
            after
                .as_ref()
                .is_none_or(|cursor| hex::encode(key(row)) > *cursor)
        })
        .cloned()
        .collect::<Vec<_>>();
    items.sort_by_key(key);
    let next_cursor = items.last().map(|row| hex::encode(key(row)));
    serde_json::json!({"items": items, "next_cursor": next_cursor, "has_more": false})
}

#[test]
fn job_follow_reads_committed_output_even_when_the_job_finishes_during_a_poll() {
    let id = Uuid::new_v4();
    let mut committed = false;
    let api_url = scripted_api(move |request| {
        if request.line.contains("/outputs?") {
            let rows = if committed {
                vec![output("a", 1, "final output")]
            } else {
                vec![]
            };
            return output_page(&rows, request);
        }
        committed = true;
        serde_json::json!({"id": id, "status": "completed", "target_count": 1})
    });
    let follow = job_follow_output(&api_url, None, id.to_string(), 100, 1, false).unwrap();
    assert!(follow.contains("final output"));
    assert!(follow.contains("status=completed outputs=1"));
}

#[test]
fn job_follow_shows_the_output_of_servers_that_answer_after_a_later_one() {
    let id = Uuid::new_v4();
    // edge-3 answers first, edge-1 while edge-2 is still at work, edge-2 last.
    let answers = ["edge-3", "edge-1", "edge-2"];
    let mut poll = 0;
    let api_url = scripted_api(move |request| {
        let answered = &answers[..poll.min(3)];
        if request.line.contains("/outputs?") {
            let rows = answered
                .iter()
                .flat_map(|id| {
                    [
                        output(id, 0, &format!("start of {id}")),
                        output(id, 1, &format!("end of {id}")),
                    ]
                })
                .collect::<Vec<_>>();
            return output_page(&rows, request);
        }
        if request.line.ends_with("/targets") {
            return answers
                .iter()
                .map(|id| {
                    let status = if answered.contains(id) {
                        "completed"
                    } else {
                        "running"
                    };
                    serde_json::json!({"client_id": id, "status": status})
                })
                .collect();
        }
        poll += 1;
        let status = if poll < 3 { "running" } else { "completed" };
        serde_json::json!({"id": id, "status": status, "target_count": 3})
    });
    let follow = job_follow_output(&api_url, None, id.to_string(), 100, 5, false).unwrap();
    let place = |text: &str| {
        assert_eq!(follow.matches(text).count(), 1, "{text} in {follow}");
        follow.find(text).unwrap()
    };
    // Each server is shown as soon as it has finished, and only once.
    assert!(place("end of edge-3") < place("start of edge-1"));
    assert!(place("end of edge-1") < place("start of edge-2"));
    assert!(place("end of edge-2") < place("status=completed outputs=6"));
}

#[test]
fn a_finished_job_is_read_once_even_if_a_server_wrote_nothing() {
    let id = Uuid::new_v4();
    let mut reads = 0;
    let api_url = scripted_api(move |request| {
        if request.line.contains("/outputs?") {
            reads += 1;
            assert_eq!(reads, 1, "read again: {}", request.line);
            output_page(&[output("a", 0, "done here")], request)
        } else if request.line.ends_with("/targets") {
            serde_json::json!([
                {"client_id": "a", "status": "completed"},
                {"client_id": "b", "status": "skipped"},
            ])
        } else {
            serde_json::json!({"id": id, "status": "completed", "target_count": 2})
        }
    });
    let follow = job_follow_output(&api_url, None, id.to_string(), 100, 1, false).unwrap();
    assert!(follow.contains("status=completed outputs=1"), "{follow}");
}

#[test]
fn a_rollout_that_paused_because_of_failures_is_told_apart_from_the_planned_pause() {
    for (reason, words) in [
        ("canary_review", "waits for your review"),
        ("failure_threshold", "more servers failed than allowed"),
        ("operator_requested", "an operator paused it"),
        ("maintenance window", "maintenance window"),
    ] {
        let id = Uuid::new_v4();
        let api_url = scripted_api(move |request| {
            if request.line.contains("/outputs?") {
                output_page(&[output("a", 0, "done here")], request)
            } else if request.line.ends_with("/targets") {
                serde_json::json!([
                    {"client_id": "a", "status": "failed"},
                    {"client_id": "b", "status": "queued"},
                ])
            } else if request.line.contains("/job-rollouts/") {
                serde_json::json!({"job_id": id, "status": "paused", "pause_reason": reason})
            } else {
                serde_json::json!({"id": id, "status": "running", "target_count": 2})
            }
        });
        let mut shown = String::new();
        let followed = follow(
            &api_url,
            None,
            id,
            Follow {
                interval_ms: 100,
                max_polls: 1,
                json: false,
                staged: true,
            },
            |line| shown.push_str(line),
        )
        .unwrap();
        assert_eq!(followed, Followed::Paused(reason.to_string()));
        assert!(shown.contains("done here"), "{shown}");
        assert!(shown.contains(words), "{shown}");
    }
}

#[test]
fn only_a_resume_names_the_review_it_continues() {
    let id = Uuid::new_v4().to_string();
    for (action, review) in [("pause", None), ("resume", Some("reviewed".to_string()))] {
        let expected = review.clone();
        let address = format!("POST /api/v1/job-rollouts/{id}/{action}");
        let api_url = scripted_api(move |request| {
            assert_eq!(request.line, address);
            let sent = request.body.as_object().unwrap();
            assert_eq!(sent.contains_key("review_hash"), expected.is_some());
            assert_eq!(
                sent.get("review_hash").and_then(|v| v.as_str()),
                expected.as_deref()
            );
            serde_json::json!({})
        });
        job_rollout_update(&api_url, None, id.clone(), action, true, None, review).unwrap();
    }
}
