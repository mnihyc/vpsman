use super::*;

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

#[test]
fn job_follow_reads_committed_output_even_when_the_job_finishes_during_a_poll() {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let api_url = format!("http://{}", listener.local_addr().unwrap());
    let id = Uuid::new_v4();
    let server = std::thread::spawn(move || {
        let mut committed = false;
        for _ in 0..2 {
            let (mut socket, _) = listener.accept().unwrap();
            let mut input = BufReader::new(&socket);
            let mut request = String::new();
            input.read_line(&mut request).unwrap();
            for line in input.lines() {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            let reply=if request.contains("/outputs?"){
          let mut items=Vec::new();
          if committed{items.push(serde_json::json!({"client_id":"a","seq":1,"stream":"stdout","data_base64":BASE64.encode("final output"),"done":true}));}
          serde_json::json!({"items":items,"next_cursor":null,"has_more":false})
       }else{
          committed=true;
          serde_json::json!({"id":id,"status":"completed"})
       }.to_string();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                reply.len(),
                reply
            )
            .unwrap();
        }
    });
    let follow = job_follow_output(&api_url, None, id.to_string(), 100, 1, false).unwrap();
    server.join().unwrap();
    assert!(follow.contains("final output"));
    assert!(follow.contains("status=completed outputs=1"));
}
