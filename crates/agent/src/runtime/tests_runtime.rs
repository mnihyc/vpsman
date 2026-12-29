use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[tokio::test]
async fn cancel_after_terminal_open_worker_finishes_stops_only_its_live_pty() {
    let session_id = uuid::Uuid::new_v4();
    let job_id = uuid::Uuid::new_v4();
    let (tx, mut rx) = mpsc::channel(16);
    let outputs = execute_terminal_command_with_stream_sink(
        &AgentConfig::default(),
        job_id,
        &JobCommand::TerminalOpen {
            session_id,
            argv: vec!["/bin/sh".into(), "-c".into(), "exec sleep 30".into()],
            cwd: None,
            user: None,
            user_policy: vpsman_common::TerminalUserPolicy::Fail,
            cols: 80,
            rows: 24,
            replay_from_seq: None,
            idle_timeout_secs: 60,
            flow_window_bytes: 65_536,
        },
        5,
        Some(tx),
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert!(!outputs.last().unwrap().done);
    let request = |job_id| JobCancelRequest {
        job_id,
        reason: Some("operator stop".into()),
    };
    let active = HashMap::new();
    let other = cancel_command(&active, request(uuid::Uuid::new_v4())).await;
    assert_eq!(other.message, "command_not_active");
    assert!(crate::terminal::terminal_session_is_registered(session_id).await);
    let ack = cancel_command(&active, request(job_id)).await;
    assert!(ack.accepted && !ack.applied);
    assert_ne!(ack.message, "command_not_active");
    let event = time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!((event.session_id, event.job_id), (session_id, job_id));
    assert!(event.output.done);
    let payload: serde_json::Value = serde_json::from_slice(&event.output.data).unwrap();
    assert_eq!(payload["type"], "command_canceled");
    assert_eq!(payload["reason"], "operator stop");
    assert!(!crate::terminal::terminal_session_is_registered(session_id).await);
    assert!(time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .is_none());
}

#[test]
fn gateway_retry_cadence_remains_configured_and_never_counts_down() {
    for _ in 0..10_000 {
        assert_eq!(gateway_retry_delay(60), Duration::from_secs(60));
    }
    assert_eq!(gateway_retry_delay(0), Duration::from_secs(1));
    assert_eq!(gateway_retry_delay(3_600), Duration::from_secs(3_600));
}

#[tokio::test(start_paused = true)]
async fn gateway_connection_attempt_deadline_covers_a_stalled_handshake() {
    let attempt = run_gateway_network_phase(10, std::future::pending::<Result<()>>());
    tokio::pin!(attempt);

    assert!(time::timeout(Duration::ZERO, &mut attempt).await.is_err());
    time::advance(Duration::from_secs(10)).await;
    let error = attempt.await.unwrap_err();
    assert!(error
        .to_string()
        .contains("gateway network phase timed out"));
}

#[tokio::test(start_paused = true)]
async fn gateway_address_timeout_preserves_the_next_candidate() {
    let stalled: SocketAddr = "192.0.2.1:443".parse().unwrap();
    let working: SocketAddr = "[2001:db8::1]:443".parse().unwrap();
    let attempt = connect_gateway_address_candidates(
        "gateway.example:443",
        vec![stalled, working],
        Duration::from_secs(10),
        move |addr| async move {
            if addr == stalled {
                std::future::pending::<std::io::Result<SocketAddr>>().await
            } else {
                Ok(addr)
            }
        },
    );
    tokio::pin!(attempt);

    assert!(time::timeout(Duration::ZERO, &mut attempt).await.is_err());
    time::advance(Duration::from_secs(10)).await;
    assert_eq!(attempt.await.unwrap(), working);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn gateway_socket_liveness_configuration_is_supported() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let accept = tokio::spawn(async move { listener.accept().await.unwrap().0 });
    let stream = TcpStream::connect(addr).await.unwrap();
    let _accepted = accept.await.unwrap();

    configure_gateway_tcp_liveness(&stream);
    use std::os::fd::AsRawFd;
    assert!(gateway_tcp_liveness_option_errors(stream.as_raw_fd()).is_empty());
    assert_eq!(
        gateway_tcp_socket_option(&stream, libc::SOL_SOCKET, libc::SO_KEEPALIVE),
        1
    );
    assert_eq!(
        gateway_tcp_socket_option(&stream, libc::IPPROTO_TCP, libc::TCP_KEEPIDLE),
        30
    );
    assert_eq!(
        gateway_tcp_socket_option(&stream, libc::IPPROTO_TCP, libc::TCP_KEEPINTVL),
        10
    );
    assert_eq!(
        gateway_tcp_socket_option(&stream, libc::IPPROTO_TCP, libc::TCP_KEEPCNT),
        3
    );
    assert_eq!(
        gateway_tcp_socket_option(&stream, libc::IPPROTO_TCP, libc::TCP_USER_TIMEOUT),
        60_000
    );
    assert_eq!(gateway_tcp_liveness_option_errors(-1).len(), 5);
}

#[cfg(target_os = "linux")]
fn gateway_tcp_socket_option(
    stream: &TcpStream,
    level: libc::c_int,
    option: libc::c_int,
) -> libc::c_int {
    use std::os::fd::AsRawFd;

    let mut value = 0;
    let mut length = std::mem::size_of_val(&value) as libc::socklen_t;
    // SAFETY: value and length are valid writable storage for an integer
    // socket option and the stream owns a live descriptor for this call.
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            level,
            option,
            (&mut value as *mut libc::c_int).cast(),
            &mut length,
        )
    };
    assert_eq!(
        result,
        0,
        "getsockopt failed: {}",
        std::io::Error::last_os_error()
    );
    value
}

#[test]
fn ping_targets_bound_telemetry_publish_cadence_to_one_minute() {
    let mut network = vpsman_common::AgentNetworkConfig::default();
    network.ping_targets.push(vpsman_common::AgentPingTarget {
        id: uuid::Uuid::new_v4().to_string(),
        generation: 1,
        name: "gateway".to_string(),
        host: "192.0.2.1".to_string(),
        kind: vpsman_common::AgentPingProbeKind::Icmp,
        port: None,
    });
    assert_eq!(effective_telemetry_interval_secs(3_600, &network), 60);
    assert_eq!(effective_telemetry_interval_secs(30, &network), 30);

    network.ping_targets.clear();
    assert_eq!(effective_telemetry_interval_secs(3_600, &network), 3_600);
    assert_eq!(effective_telemetry_interval_secs(1, &network), 5);
}

#[test]
fn enabled_runtime_status_and_latency_bound_telemetry_publish_cadence() {
    let mut network = vpsman_common::AgentNetworkConfig {
        runtime_status_telemetry_interval_secs: 300,
        latency_monitoring_interval_secs: 45,
        runtime_status_telemetry_plans: vec![runtime_sync_test_telemetry_plan(
            runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1"),
        )],
        ..Default::default()
    };
    assert_eq!(effective_telemetry_interval_secs(3_600, &network), 45);

    network.runtime_status_telemetry_plans[0].latency_monitoring_enabled = false;
    assert_eq!(effective_telemetry_interval_secs(3_600, &network), 300);

    network.runtime_status_telemetry_enabled = false;
    assert_eq!(effective_telemetry_interval_secs(3_600, &network), 3_600);
}

#[test]
fn telemetry_initial_phase_is_stable_bounded_and_distributed_across_large_fleet() {
    let process_incarnation_id = uuid::Uuid::from_u128(0x1020_3040_5060_7080_90a0_b0c0_d0e0_f000);
    let interval_secs = 60;
    let mut occupied_second_buckets = BTreeSet::new();

    for index in 0..100 {
        let client_id = format!("fleet-agent-{index:03}");
        let first =
            telemetry_initial_phase_delay(&client_id, process_incarnation_id, interval_secs);
        let reconnect =
            telemetry_initial_phase_delay(&client_id, process_incarnation_id, interval_secs);
        assert_eq!(first, reconnect);
        assert!(first > Duration::ZERO);
        assert!(first <= MAX_TELEMETRY_INITIAL_PHASE);
        occupied_second_buckets.insert(first.as_millis() / 1_000);
    }

    assert!(
        occupied_second_buckets.len() >= 10,
        "100 deterministic clients should spread across most of the 15-second phase window"
    );
    assert!(
        telemetry_initial_phase_delay("short-interval", process_incarnation_id, 5)
            <= Duration::from_secs(5)
    );
}

#[tokio::test(start_paused = true)]
async fn telemetry_ticker_has_no_immediate_tick_and_skips_missed_ticks() {
    let process_incarnation_id = uuid::Uuid::from_u128(0x1122_3344_5566_7788_99aa_bbcc_ddee_ff00);
    let delay = telemetry_initial_phase_delay("client-a", process_incarnation_id, 30);
    let mut ticker = telemetry_ticker("client-a", process_incarnation_id, 30);

    assert_eq!(
        ticker.missed_tick_behavior(),
        time::MissedTickBehavior::Skip
    );
    assert!(
        time::timeout(Duration::ZERO, ticker.tick()).await.is_err(),
        "the first telemetry tick must never be immediately ready"
    );
    time::advance(delay).await;
    assert!(time::timeout(Duration::ZERO, ticker.tick()).await.is_ok());

    time::advance(Duration::from_secs(95)).await;
    assert!(time::timeout(Duration::ZERO, ticker.tick()).await.is_ok());
    assert!(
        time::timeout(Duration::ZERO, ticker.tick()).await.is_err(),
        "Skip must not replay every missed telemetry tick"
    );
}

#[tokio::test]
async fn telemetry_consumer_config_handoff_coalesces_to_latest_state() {
    let initial = AgentConfig {
        client_id: "initial".to_string(),
        ..AgentConfig::default()
    };
    let (port_forwarding, _port_forwarding_consumer) =
        PortForwardingConsumer::channel("client-a".to_string());
    let (config_tx, _sample_rx, mut consumer) = TelemetryCollectionConsumer::channel(
        initial,
        60,
        uuid::Uuid::from_u128(1),
        port_forwarding,
    );
    config_tx.send_replace(TelemetryCollectionConfig {
        config: AgentConfig {
            client_id: "superseded".to_string(),
            ..AgentConfig::default()
        },
        interval_secs: 30,
        revision: 1,
    });
    config_tx.send_replace(TelemetryCollectionConfig {
        config: AgentConfig {
            client_id: "latest".to_string(),
            ..AgentConfig::default()
        },
        interval_secs: 15,
        revision: 2,
    });

    consumer.config_rx.changed().await.unwrap();
    let observed = consumer.config_rx.borrow_and_update().clone();
    assert_eq!(observed.config.client_id, "latest");
    assert_eq!(observed.interval_secs, 15);
    assert_eq!(observed.revision, 2);
}

#[test]
fn telemetry_publish_fence_rejects_a_superseded_config_revision() {
    assert!(telemetry_sample_revision_is_current(7, 7));
    assert!(!telemetry_sample_revision_is_current(8, 7));
    assert!(!telemetry_sample_revision_is_current(7, 8));
}

#[test]
fn reconnect_keeps_phase_until_effective_interval_changes() {
    let process_incarnation_id = uuid::Uuid::from_u128(0xaabb_ccdd_eeff_0011_2233_4455_6677_8899);
    let connected = telemetry_initial_phase_delay("client-a", process_incarnation_id, 60);
    let reconnected = telemetry_initial_phase_delay("client-a", process_incarnation_id, 60);

    assert_eq!(connected, reconnected);
    let current = AgentConfig {
        telemetry_interval_secs: 60,
        ..AgentConfig::default()
    };
    let mut active_interval_secs = 60;
    assert_eq!(
        accept_telemetry_interval_update(&mut active_interval_secs, Some(&current)),
        None
    );
    assert_eq!(active_interval_secs, 60);
    let next = AgentConfig {
        telemetry_interval_secs: 30,
        ..current.clone()
    };
    assert_eq!(
        accept_telemetry_interval_update(&mut active_interval_secs, Some(&next)),
        Some(30)
    );
    assert_eq!(active_interval_secs, 30);
}

#[test]
fn accepted_config_rephases_from_server_hello_interval_not_cached_config() {
    let cached_current = AgentConfig {
        telemetry_interval_secs: 60,
        ..AgentConfig::default()
    };
    let accepted_next = cached_current.clone();
    let mut active_interval_secs = 15;

    assert_eq!(
        accept_telemetry_interval_update(&mut active_interval_secs, Some(&accepted_next)),
        Some(60)
    );
    assert_eq!(active_interval_secs, 60);
}

#[test]
fn config_read_does_not_mutate_active_telemetry_interval() {
    let mut active_interval_secs = 15;

    assert_eq!(
        accept_telemetry_interval_update(&mut active_interval_secs, None),
        None
    );
    assert_eq!(active_interval_secs, 15);
}

#[test]
fn configured_os_release_read_failure_is_explicit() {
    let path = std::env::temp_dir().join(format!(
        "vpsman-missing-os-release-{}",
        uuid::Uuid::new_v4()
    ));

    let error = configured_os_release(path.to_str()).unwrap_err();

    assert!(error
        .to_string()
        .contains("failed to read configured OS release file"));
    assert!(format!("{error:#}").contains("No such file or directory"));
}

#[test]
fn configured_os_release_rejects_blank_content() {
    let path = std::env::temp_dir().join(format!("vpsman-os-release-{}", uuid::Uuid::new_v4()));
    std::fs::write(&path, " \n\t").unwrap();

    let error = configured_os_release(path.to_str()).unwrap_err();

    assert!(error.to_string().contains("OS release file"));
    assert!(error.to_string().contains("is empty"));
    std::fs::remove_file(path).ok();
}

#[test]
fn configured_os_release_preserves_valid_content_and_optional_absence() {
    let path = std::env::temp_dir().join(format!("vpsman-os-release-{}", uuid::Uuid::new_v4()));
    let contents = "NAME=Example Linux\nVERSION_ID=1\n";
    std::fs::write(&path, contents).unwrap();

    assert_eq!(
        configured_os_release(path.to_str()).unwrap(),
        contents.to_string()
    );
    assert_eq!(configured_os_release(None).unwrap(), "");
    std::fs::remove_file(path).ok();
}

#[test]
fn recent_command_cache_keeps_payload_hash_and_evicts_oldest() {
    let first = uuid::Uuid::new_v4();
    let second = uuid::Uuid::new_v4();
    let third = uuid::Uuid::new_v4();
    let mut cache = RecentCommandCache {
        max_entries: 2,
        ..RecentCommandCache::default()
    };

    remember_recent_command_outputs(
        &mut cache,
        first,
        "hash-a".to_string(),
        &[test_status_output(first)],
    );
    remember_recent_command_outputs(
        &mut cache,
        second,
        "hash-b".to_string(),
        &[test_status_output(second)],
    );
    assert_eq!(
        cache.get(first).map(|entry| entry.payload_hash.as_str()),
        Some("hash-a")
    );
    assert_eq!(
        cache.get(second).map(|entry| entry.payload_hash.as_str()),
        Some("hash-b")
    );
    assert_eq!(cache.get(first).map(|entry| entry.outputs.len()), Some(1));

    remember_recent_command_outputs(
        &mut cache,
        third,
        "hash-c".to_string(),
        &[test_status_output(third)],
    );
    assert!(cache.get(first).is_none());
    assert_eq!(
        cache.get(second).map(|entry| entry.payload_hash.as_str()),
        Some("hash-b")
    );
    assert_eq!(
        cache.get(third).map(|entry| entry.payload_hash.as_str()),
        Some("hash-c")
    );
}

#[test]
fn recent_command_cache_marks_oversized_replay_unavailable() {
    let job_id = uuid::Uuid::new_v4();
    let mut cache = RecentCommandCache {
        max_entry_output_bytes: 4,
        ..RecentCommandCache::default()
    };

    let outputs = sequenced_outputs_starting_at(
        0,
        &[CommandOutput {
            job_id,
            stream: OutputStream::Status,
            data: b"too-large".to_vec(),
            exit_code: Some(0),
            done: true,
        }],
    );
    cache.remember(
        job_id,
        "hash-a".to_string(),
        outputs.clone(),
        terminal_replay_output_from(&outputs),
        false,
    );

    let entry = cache.get(job_id).expect("recent entry retained");
    assert!(entry.truncated);
    assert!(entry.outputs.is_empty());
    assert_eq!(
        entry
            .terminal_output
            .as_ref()
            .and_then(|output| output.output.exit_code),
        Some(75)
    );
    let status: serde_json::Value =
        serde_json::from_slice(&entry.terminal_output.as_ref().unwrap().output.data).unwrap();
    assert_eq!(status["type"], "duplicate_job_replay_unavailable");
    assert_eq!(status["status"], "failed");
}

#[tokio::test]
async fn active_command_keeps_pending_outputs_until_flushed() {
    let job_id = uuid::Uuid::new_v4();
    let mut active = test_active_command(job_id);

    enqueue_active_command_output(&mut active, test_status_output(job_id));
    enqueue_active_command_output(&mut active, test_status_output(job_id));

    assert_eq!(active.next_output_seq, 2);
    assert_eq!(
        active
            .pending_outputs
            .iter()
            .map(|output| output.seq)
            .collect::<Vec<_>>(),
        vec![0, 1]
    );
    assert_eq!(active.replay_outputs.len(), 2);
    active.finished = true;

    let mut active_commands = HashMap::from([(job_id, active)]);
    remove_finished_flushed_commands(&mut active_commands);
    assert!(active_commands.contains_key(&job_id));

    active_commands
        .get_mut(&job_id)
        .unwrap()
        .pending_outputs
        .clear();
    remove_finished_flushed_commands(&mut active_commands);
    assert!(!active_commands.contains_key(&job_id));
}

fn test_active_command(job_id: uuid::Uuid) -> ActiveCommand {
    ActiveCommand {
        payload_hash: "payload-hash".to_string(),
        cancel_token: CommandCancelToken::default(),
        command_version: vpsman_common::MIN_COMMAND_PROTOCOL_VERSION,
        safety: JobCommandSafety::Read,
        stream_id: 1,
        replay_outputs: Vec::new(),
        terminal_output: None,
        replay_output_bytes: 0,
        replay_truncated: false,
        pending_outputs: VecDeque::new(),
        next_output_seq: 0,
        finished: false,
        _consumer_supervisor: tokio::spawn(async move {
            let _ = job_id;
        }),
    }
}

fn test_status_output(job_id: uuid::Uuid) -> CommandOutput {
    CommandOutput {
        job_id,
        stream: OutputStream::Status,
        data: b"ok".to_vec(),
        exit_code: Some(0),
        done: true,
    }
}

#[test]
fn oversized_status_ends_the_job_with_a_bounded_failure_and_preserves_binary_output() {
    let job_id = uuid::Uuid::new_v4();
    let mut status = test_status_output(job_id);
    status.data = vec![b'x'; STATUS_OUTPUT_MAX_BYTES];
    let at_limit = command_result_outputs(job_id, "file_list_dir", 30, Ok(vec![status.clone()]));
    assert_eq!(at_limit[0].data, status.data);
    status.data.push(b'x');
    let mut stdout = status.clone();
    stdout.stream = OutputStream::Stdout;
    stdout.done = false;
    let result = command_result_outputs(job_id, "file_list_dir", 30, Ok(vec![stdout, status]));
    assert_eq!(result.len(), 2);
    assert_eq!(result[0].data.len(), STATUS_OUTPUT_MAX_BYTES + 1);
    let failure = &result[1];
    assert!(failure.done && failure.exit_code != Some(0));
    assert!(failure.data.len() <= STATUS_OUTPUT_MAX_BYTES);
    let payload: serde_json::Value = serde_json::from_slice(&failure.data).unwrap();
    assert_eq!(payload["type"], "job_status_output_too_large");
    assert_eq!(payload["operation_type"], "file_list_dir");
    assert_eq!(payload["size_bytes"], STATUS_OUTPUT_MAX_BYTES + 1);
}

#[test]
fn command_payload_hash_changes_with_command_shape() {
    let left = JobCommand::Shell {
        argv: vec!["/bin/true".to_string()],
        pty: false,
    };
    let right = JobCommand::Shell {
        argv: vec!["/bin/false".to_string()],
        pty: false,
    };

    assert_ne!(
        command_payload_hash(&left).unwrap(),
        command_payload_hash(&right).unwrap()
    );
}

#[test]
fn command_protocol_rejects_future_non_update_commands() {
    let command = JobCommand::Shell {
        argv: vec!["/bin/true".to_string()],
        pty: false,
    };
    let command_version = job_command_protocol_version(&command);

    assert!(command_supports_requested_protocol(
        &command,
        command_version
    ));
    assert!(!command_supports_requested_protocol(
        &command,
        command_version + 1
    ));
    assert!(!command_supports_requested_protocol(&command, 0));
}

#[test]
fn command_protocol_rejects_future_update_commands() {
    let command = JobCommand::AgentUpdateCheck {
        version_url: None,
        activate: true,
        restart_agent: true,
    };
    let command_version = job_command_protocol_version(&command);

    assert!(!command_supports_requested_protocol(
        &command,
        command_version + 10
    ));
    assert!(command_supports_requested_protocol(
        &command,
        command_version
    ));
    assert!(!command_supports_requested_protocol(&command, 0));
}

#[test]
fn runtime_config_sync_requires_v3_while_update_remains_a_v1_escape_hatch() {
    let runtime_sync = JobCommand::RuntimeConfigSync {
        desired_version: 1,
        reason: "protocol-boundary-test".to_string(),
        config: Box::default(),
    };
    assert_eq!(job_command_protocol_version(&runtime_sync), 3);
    assert_eq!(job_command_min_supported_protocol_version(&runtime_sync), 3);
    assert!(!command_supports_requested_protocol(&runtime_sync, 2));
    assert!(command_supports_requested_protocol(&runtime_sync, 3));

    let update = JobCommand::UpdateAgent {
        artifact_url: "https://updates.example/vpsman-agent".to_string(),
        sha256_hex: "ab".repeat(32),
    };
    assert_eq!(
        vpsman_common::job_command_dispatch_protocol_version(&update),
        1
    );
    assert!(command_supports_requested_protocol(&update, 1));
}

#[test]
fn runtime_config_sync_is_required_only_without_an_accepted_cache() {
    assert!(!startup_requires_authoritative_runtime_config_sync(Some(
        41
    )));
    assert!(startup_requires_authoritative_runtime_config_sync(None));
}

#[test]
fn new_host_commands_require_their_exact_protocol_generation() {
    let command = JobCommand::StorageInventory {
        include_pseudo_mounts: false,
        limit: 512,
    };
    let command_version = job_command_protocol_version(&command);

    assert_eq!(
        command_version,
        job_command_min_supported_protocol_version(&command)
    );
    assert!(command_version > vpsman_common::MIN_COMMAND_PROTOCOL_VERSION);
    assert!(command_supports_requested_protocol(
        &command,
        command_version
    ));
    assert!(!command_supports_requested_protocol(
        &command,
        vpsman_common::MIN_COMMAND_PROTOCOL_VERSION
    ));
    assert!(!command_supports_requested_protocol(
        &command,
        command_version + 1
    ));
}

#[test]
fn command_field_drift_becomes_a_terminal_rejection() {
    let job_id = uuid::Uuid::new_v4();
    let payload = serde_json::to_vec(&serde_json::json!({
        "job_id": job_id,
        "command_version": 1,
        "command": {
            "type": "agent_update",
            "artifact_url": "https://updates.example/vpsman-agent",
            "sha256_hex": "ab".repeat(32),
            "future_optional_policy": "must-use-a-new-command-variant"
        },
        "max_timeout_secs": 30,
        "future_request_metadata": { "trace": "ignored" }
    }))
    .unwrap();

    let decoded = decode_job_request_payload(&payload).unwrap();
    let DecodedJobRequest::Unsupported(request) = decoded else {
        panic!("unknown command fields must be rejected without dropping the session");
    };
    assert_eq!(request.job_id, job_id);
    assert_eq!(request.command_type, "agent_update");

    let output = unsupported_command_shape_output(&request).unwrap();
    assert_eq!(output.exit_code, Some(78));
    assert!(output.done);
}

#[test]
fn command_frame_requires_an_explicit_protocol_generation() {
    let payload = serde_json::to_vec(&serde_json::json!({
        "job_id": uuid::Uuid::new_v4(),
        "command": {
            "type": "shell",
            "argv": ["/bin/true"],
            "pty": false
        },
        "max_timeout_secs": 30
    }))
    .unwrap();

    assert!(decode_job_request_payload(&payload).is_err());
}

#[test]
fn config_read_projects_only_structured_runtime_values() {
    let mut config = AgentConfig {
        client_id: "bootstrap-client-secret".to_string(),
        ..AgentConfig::default()
    };
    config.tcp_endpoints[0].tcp_addr = "secret-endpoint.invalid:9443".to_string();
    config.noise.client_private_key_hex = Some("bootstrap-private-secret".to_string());
    config.noise.server_public_key_hex = Some("bootstrap-server-secret".to_string());
    config.auth.max_job_timeout_secs = 98_765;
    config.backup.max_uncompressed_bytes = 1_234_567;
    config.update.unmanaged_enabled = true;
    config.execution.working_directory = Some("/srv/runtime-work".to_string());
    config.telemetry.proc_root = "/runtime/proc".to_string();
    config.network.apply_enabled = true;
    config.network.root_dir = "/runtime-root".to_string();
    config.telemetry_interval_secs = 47;

    let outputs = read_redacted_config(uuid::Uuid::new_v4(), &config).unwrap();
    let body: serde_json::Value = serde_json::from_slice(&outputs[0].data).unwrap();
    assert_eq!(body["type"], "config_read");
    assert_eq!(body["status"], "read");
    assert_eq!(body["scope"], "effective_runtime_config");
    assert_eq!(body.as_object().unwrap().len(), 4);

    let runtime = body["runtime_config"].as_object().unwrap();
    assert_eq!(runtime.len(), 6);
    for bootstrap_key in [
        "version",
        "client_id",
        "tcp_endpoints",
        "noise",
        "auth",
        "display_name",
        "tags",
    ] {
        assert!(
            !runtime.contains_key(bootstrap_key),
            "unexpected bootstrap or identity field {bootstrap_key}"
        );
    }
    assert!(body.get("bootstrap_config_path").is_none());
    assert!(body.get("toml").is_none());
    assert!(body.get("config_sha256_hex").is_none());

    assert_eq!(
        body.pointer("/runtime_config/backup/max_uncompressed_bytes"),
        Some(&serde_json::json!(1_234_567))
    );
    assert_eq!(
        body.pointer("/runtime_config/update/unmanaged_enabled"),
        Some(&serde_json::json!(true))
    );
    assert_eq!(
        body.pointer("/runtime_config/execution/working_directory"),
        Some(&serde_json::json!("/srv/runtime-work"))
    );
    assert_eq!(
        body.pointer("/runtime_config/telemetry/proc_root"),
        Some(&serde_json::json!("/runtime/proc"))
    );
    assert_eq!(
        body.pointer("/runtime_config/network/apply_enabled"),
        Some(&serde_json::json!(true))
    );
    assert_eq!(
        body.pointer("/runtime_config/network/root_dir"),
        Some(&serde_json::json!("/runtime-root"))
    );
    assert_eq!(
        body.pointer("/runtime_config/telemetry_interval_secs"),
        Some(&serde_json::json!(47))
    );

    let rendered = serde_json::to_string(&body).unwrap();
    for secret in [
        "bootstrap-client-secret",
        "secret-endpoint.invalid",
        "bootstrap-private-secret",
        "bootstrap-server-secret",
        "98765",
    ] {
        assert!(
            !rendered.contains(secret),
            "leaked bootstrap value {secret}"
        );
    }
}

#[test]
fn config_read_removes_every_runtime_tunnel_credential_variant() {
    let plan = runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1");
    let mut wireguard = runtime_sync_test_telemetry_plan(plan.clone());
    wireguard.plan_id = Some("wireguard-plan".to_string());
    wireguard.builtin_credentials =
        Some(vpsman_common::TunnelEndpointBuiltinCredentials::Wireguard {
            generation: 7,
            local_private_key_base64: "wireguard-private-secret".to_string(),
            local_public_key_base64: "wireguard-local-public".to_string(),
            peer_public_key_base64: "wireguard-peer-public".to_string(),
        });
    let mut openvpn = runtime_sync_test_telemetry_plan(plan);
    openvpn.plan_id = Some("openvpn-plan".to_string());
    openvpn.builtin_credentials = Some(vpsman_common::TunnelEndpointBuiltinCredentials::Openvpn {
        generation: 8,
        local_private_key_pem: "openvpn-private-secret".to_string(),
        local_certificate_pem: "openvpn-local-certificate".to_string(),
        peer_issuer_certificate_pem: "openvpn-peer-certificate".to_string(),
        peer_certificate_sha256_fingerprint: "openvpn-peer-fingerprint".to_string(),
    });
    let config = AgentConfig {
        network: vpsman_common::AgentNetworkConfig {
            runtime_status_telemetry_plans: vec![wireguard, openvpn],
            ..Default::default()
        },
        ..AgentConfig::default()
    };

    let outputs = read_redacted_config(uuid::Uuid::new_v4(), &config).unwrap();
    let body: serde_json::Value = serde_json::from_slice(&outputs[0].data).unwrap();
    let plans = body
        .pointer("/runtime_config/network/runtime_status_telemetry_plans")
        .and_then(serde_json::Value::as_array)
        .unwrap();
    assert_eq!(plans.len(), 2);
    assert_eq!(plans[0]["plan_id"], "wireguard-plan");
    assert_eq!(plans[1]["plan_id"], "openvpn-plan");
    assert!(plans
        .iter()
        .all(|plan| plan.get("builtin_credentials").is_none()));

    let rendered = serde_json::to_string(&body).unwrap();
    for credential_value in [
        "wireguard-private-secret",
        "wireguard-local-public",
        "wireguard-peer-public",
        "openvpn-private-secret",
        "openvpn-local-certificate",
        "openvpn-peer-certificate",
        "openvpn-peer-fingerprint",
    ] {
        assert!(
            !rendered.contains(credential_value),
            "leaked runtime tunnel credential {credential_value}"
        );
    }
}

#[test]
fn unknown_command_shape_becomes_a_terminal_rejection() {
    let job_id = uuid::Uuid::new_v4();
    let payload = serde_json::to_vec(&serde_json::json!({
        "job_id": job_id,
        "command_version": 2,
        "command": {
            "type": "future_atomic_operation",
            "required_semantics": true
        },
        "max_timeout_secs": 30
    }))
    .unwrap();

    let decoded = decode_job_request_payload(&payload).unwrap();
    let DecodedJobRequest::Unsupported(request) = decoded else {
        panic!("unknown commands must be rejected without decoding the session frame");
    };
    assert_eq!(request.job_id, job_id);
    assert_eq!(request.command_type, "future_atomic_operation");

    let output = unsupported_command_shape_output(&request).unwrap();
    assert_eq!(output.exit_code, Some(78));
    assert!(output.done);
    let status: serde_json::Value = serde_json::from_slice(&output.data).unwrap();
    assert_eq!(status["type"], "unsupported_command_version");
    assert_eq!(status["status"], "rejected");
    assert_eq!(
        status["reason"],
        "agent_binary_does_not_support_command_shape"
    );
}

#[test]
fn runtime_reconcile_summary_preserves_failed_command_and_compensation_diagnostics() {
    let failed_exit = serde_json::json!({
        "label": "runtime_link_mtu",
        "success": false,
        "exit_code": 1,
        "stderr": { "text": "operation failed" },
    });
    let failed_launch = serde_json::json!({
        "label": "runtime_bandwidth_apply",
        "argv": ["/missing/tc"],
        "required": true,
        "mutates": true,
        "success": false,
        "exit_code": null,
        "error": "failed to run runtime tunnel command runtime_bandwidth_apply: No such file or directory (os error 2)",
    });
    let later_failed_launch = serde_json::json!({
        "label": "runtime_hook_post_up",
        "success": false,
        "exit_code": null,
        "error": "failed to run runtime tunnel command runtime_hook_post_up: Permission denied (os error 13)",
    });
    let compensation = serde_json::json!({
        "status": "completed",
        "triggered_by": "runtime_bandwidth_apply",
        "all_steps_successful": true,
        "commands": [{
            "label": "runtime_compensate_link_delete",
            "success": true,
            "exit_code": 0,
        }],
    });
    let report = serde_json::json!({
        "plan": "test-plan",
        "interface": "test0",
        "status": "failed",
        "hook_failures": 1,
        "commands": [
            { "label": "runtime_create", "success": true, "stdout": { "text": "unneeded output" } },
            { "label": "runtime_skipped", "skipped": true },
            failed_exit,
            failed_launch,
            later_failed_launch,
        ],
        "compensation": compensation,
    });

    let summary = runtime_reconcile_summary("test", Some("plan-id"), report, None);

    assert_eq!(summary["trigger"], "test");
    assert_eq!(summary["plan_id"], "plan-id");
    assert_eq!(summary["plan"], "test-plan");
    assert_eq!(summary["interface"], "test0");
    assert_eq!(summary["status"], "failed");
    assert_eq!(
        summary["failed_commands"],
        serde_json::json!([failed_exit, failed_launch, later_failed_launch])
    );
    assert_eq!(summary["compensation"], compensation);
    assert_eq!(
        summary["error"],
        "failed to run runtime tunnel command runtime_bandwidth_apply: No such file or directory (os error 2)"
    );
    assert_eq!(summary["hook_failures"], 1);
    assert_eq!(
        summary["hook_results"],
        serde_json::json!([later_failed_launch])
    );
    assert!(summary.get("commands").is_none());
}

#[test]
fn runtime_reconcile_summary_preserves_explicit_error_over_command_error() {
    let report = serde_json::json!({
        "commands": [{
            "label": "runtime_create",
            "success": false,
            "error": "failed to run runtime tunnel command runtime_create: No such file or directory (os error 2)",
        }],
    });

    let summary = runtime_reconcile_summary(
        "test",
        None,
        report,
        Some("original reconcile error".to_string()),
    );

    assert_eq!(summary["error"], "original reconcile error");
    assert_eq!(summary["failed_commands"].as_array().unwrap().len(), 1);
}

#[test]
fn runtime_reconcile_summary_without_failures_keeps_diagnostics_empty() {
    for report in [
        serde_json::json!({}),
        serde_json::json!({
            "commands": [
                { "label": "runtime_create", "success": true },
                { "label": "runtime_skipped", "skipped": true },
            ],
        }),
    ] {
        let summary = runtime_reconcile_summary("test", None, report, None);

        assert_eq!(summary["failed_commands"], serde_json::json!([]));
        assert!(summary["compensation"].is_null());
        assert!(summary["error"].is_null());
    }
}

#[tokio::test]
async fn configured_runtime_reconcile_runs_saved_telemetry_plans() {
    let root = std::env::temp_dir().join(format!(
        "vpsman-configured-runtime-reconcile-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let plan = vpsman_common::plan_tunnel(&vpsman_common::TunnelPlanInput {
        name: "left-right".to_string(),
        interface_name: "tunlr".to_string(),
        kind: vpsman_common::TunnelKind::Gre,
        runtime_control: Default::default(),
        runtime_topology: Default::default(),
        left_client_id: "left-a".to_string(),
        right_client_id: "right-b".to_string(),
        left_remote_underlay: "198.51.100.10".to_string(),
        right_remote_underlay: "203.0.113.20".to_string(),
        left_local_underlay: None,
        right_local_underlay: None,
        address_pool_cidr: "10.255.0.0/30".to_string(),
        reserved_addresses: Vec::new(),
        ipv4_tunnel: Some(vpsman_common::TunnelAddressPair {
            left: "10.255.0.0".to_string(),
            right: "10.255.0.1".to_string(),
            prefix_len: 31,
        }),
        ipv6_address_pool_cidr: None,
        ipv6_tunnel: None,
        latency_primary_family: Default::default(),
        additional_addresses: Default::default(),
        // These lifecycle fixtures use command stubs, not kernel address state.
        manage_link_local: false,
        bandwidth_mbps: 100,
        dynamic_bandwidth: false,
        left_mtu: Some(1476),
        right_mtu: Some(1476),
        ospf: None,
    })
    .unwrap();
    let config = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            root_dir: root.to_string_lossy().to_string(),
            runtime_ip_argv: vec!["/bin/echo".to_string()],
            runtime_tc_argv: vec!["/bin/echo".to_string()],
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            runtime_status_telemetry_plans: vec![vpsman_common::AgentRuntimeStatusTelemetryPlan {
                plan_id: Some("plan-a".to_string()),
                topology_identity_hash: "0".repeat(64),
                runtime_evidence_identity_hash: "1".repeat(64),
                endpoint_side: vpsman_common::TunnelEndpointSide::Left,
                plan,
                builtin_credentials: None,
                runtime_adapter: None,
                latency_monitoring_enabled: true,
            }],
            ..Default::default()
        },
        ..AgentConfig::default()
    };

    let report = reconcile_configured_runtime_tunnels(&config, "test").await;

    assert_eq!(report["status"], "completed");
    assert_eq!(report["total"], 1);
    assert_eq!(report["converged"], 1);
    assert_eq!(report["tunnels"][0]["plan_id"], "plan-a");
    assert_eq!(report["tunnels"][0]["interface"], "tunlr");
}

fn runtime_sync_test_base() -> AgentConfig {
    let mut config = AgentConfig::default();
    config.noise.client_private_key_hex = Some("11".repeat(32));
    config.noise.server_public_key_hex = Some("22".repeat(32));
    config
}

#[tokio::test]
async fn runtime_config_sync_rejects_invalid_desired_hash_before_adoption() {
    let base = runtime_sync_test_base();
    let mut desired = AgentRuntimeConfig::from_agent_config(1, &base);
    assert!(runtime_config_candidate(&base, &desired, 1).is_ok());
    desired.network.port_forwarding.desired_hash = "0".repeat(64);
    let error = runtime_config_candidate(&base, &desired, 1).unwrap_err();
    assert!(format!("{error:#}").contains("network_port_forwarding_invalid"));
    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        1,
        "network_adapter_definition_updated",
        CommandCancelToken::default(),
    )
    .await;
    assert!(format!("{:#}", result.unwrap_err()).contains("network_port_forwarding_invalid"));
    assert!(base.network.port_forwarding.desired_hash.is_empty());
}

#[tokio::test]
async fn runtime_config_sync_returns_applied_candidate_without_mutating_source() {
    let base = AgentConfig {
        client_id: "client-a".to_string(),
        telemetry_interval_secs: 15,
        ..runtime_sync_test_base()
    };
    let desired = AgentRuntimeConfig {
        version: 9,
        telemetry_interval_secs: 30,
        ..AgentRuntimeConfig::default()
    };

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        9,
        "test-success",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(base.telemetry_interval_secs, 15);
    assert_eq!(result.outputs[0].exit_code, Some(0));
    let applied = result.applied_config.expect("sync should apply");
    assert_eq!(applied.telemetry_interval_secs, 30);
    assert_eq!(
        result
            .accepted_runtime_config
            .expect("accepted snapshot should be persisted")
            .version,
        9
    );
}

#[test]
fn runtime_config_generation_is_monotonic_and_exact_replays_are_content_bound() {
    let current = AgentConfig {
        telemetry_interval_secs: 15,
        ..AgentConfig::default()
    };
    let same = AgentRuntimeConfig::from_agent_config(9, &current);
    let different = AgentRuntimeConfig {
        version: 9,
        telemetry_interval_secs: 30,
        ..AgentRuntimeConfig::from_agent_config(9, &current)
    };

    assert!(runtime_config_snapshot_is_stale(Some(10), &current, 9, &same).unwrap());
    assert!(runtime_config_snapshot_is_stale(Some(10), &current, 9, &different).unwrap());
    assert!(!runtime_config_snapshot_is_stale(Some(10), &current, 10, &same).unwrap());
    assert!(runtime_config_snapshot_is_stale(Some(10), &current, 10, &different).unwrap());
    assert!(!runtime_config_snapshot_is_stale(Some(10), &current, 11, &different).unwrap());
    assert!(!runtime_config_snapshot_is_stale(None, &current, 1, &different).unwrap());
}

#[test]
fn authoritative_reconnect_is_the_only_full_reconcile_reason() {
    assert!(runtime_config_reason_requires_full_reconcile(
        "agent_reconnect_authoritative_sync"
    ));
    assert!(!runtime_config_reason_requires_full_reconcile(
        "agent_reconnect_runtime_config_check"
    ));
    assert!(!runtime_config_reason_requires_full_reconcile(
        "agent_reconnect_port_forwarding_sync"
    ));
    assert!(runtime_config_reason_requires_full_reconcile(
        "agent_reconnect_authoritative_port_forwarding_sync"
    ));
    assert!(runtime_config_reason_requires_port_forwarding_table_access(
        "agent_reconnect_port_forwarding_sync"
    ));
    assert!(
        !runtime_config_reason_requires_port_forwarding_table_access(
            "agent_reconnect_authoritative_sync"
        )
    );
    assert!(runtime_config_reason_requires_port_forwarding_table_access(
        "agent_reconnect_authoritative_port_forwarding_sync"
    ));
    assert!(runtime_config_reason_requires_tunnel_reconcile(
        "agent_reconnect_runtime_tunnels_sync"
    ));
    assert!(runtime_config_reason_requires_tunnel_reconcile(
        "agent_reconnect_authoritative_sync"
    ));
    assert!(!runtime_config_reason_requires_tunnel_reconcile(
        "agent_reconnect_port_forwarding_sync"
    ));
    assert!(!port_forwarding_table_access_required(
        false,
        false,
        "agent_reconnect_authoritative_sync",
        false,
    ));
    assert!(port_forwarding_table_access_required(
        false,
        false,
        "agent_reconnect_authoritative_port_forwarding_sync",
        false,
    ));
    assert!(port_forwarding_table_access_required(
        true,
        false,
        "unrelated_config_update",
        false,
    ));
}

#[test]
fn custom_cleanup_has_no_nft_prerequisite_but_native_cleanup_still_requires_table_access() {
    assert!(!port_forwarding_table_access_required(
        false,
        false,
        "agent_reconnect_authoritative_port_forwarding_sync",
        true
    ));
    assert!(port_forwarding_table_access_required(
        true,
        false,
        "agent_reconnect_authoritative_port_forwarding_sync",
        true
    ));
    assert!(port_forwarding_table_access_required(
        false,
        true,
        "agent_reconnect_authoritative_port_forwarding_sync",
        true
    ));
}

#[test]
fn reconnect_reconciles_only_repairable_owned_table_states() {
    for status in [
        PortForwardRuntimeStatus::Absent,
        PortForwardRuntimeStatus::Applied,
        PortForwardRuntimeStatus::Unsupported,
        PortForwardRuntimeStatus::Unknown,
    ] {
        assert!(!port_forwarding_snapshot_requires_reconnect_sync(
            &PortForwardRuntimeSnapshot {
                status,
                ..PortForwardRuntimeSnapshot::default()
            }
        ));
    }

    assert!(port_forwarding_snapshot_requires_reconnect_sync(
        &PortForwardRuntimeSnapshot {
            status: PortForwardRuntimeStatus::Drifted,
            ..PortForwardRuntimeSnapshot::default()
        }
    ));
    assert!(port_forwarding_snapshot_requires_reconnect_sync(
        &PortForwardRuntimeSnapshot {
            status: PortForwardRuntimeStatus::Failed,
            error_code: Some("inspection_failed".to_string()),
            ..PortForwardRuntimeSnapshot::default()
        }
    ));
    assert!(!port_forwarding_snapshot_requires_reconnect_sync(
        &PortForwardRuntimeSnapshot {
            status: PortForwardRuntimeStatus::Failed,
            error_code: Some("table_ownership_conflict".to_string()),
            ..PortForwardRuntimeSnapshot::default()
        }
    ));
}

#[tokio::test]
async fn runtime_config_sync_skips_unchanged_tunnel_commands() {
    let plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        telemetry_interval_secs: 15,
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            runtime_ip_argv: vec!["/bin/false".to_string()],
            runtime_tc_argv: vec!["/bin/false".to_string()],
            runtime_status_telemetry_plans: vec![plan],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(10, &base);
    desired.telemetry_interval_secs = 30;

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        10,
        "unrelated_config_update",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "applied");
    assert_eq!(body["reconcile"]["status"], "unchanged");
    assert_eq!(body["port_forwarding"]["status"], "unchanged");
    assert_eq!(
        result
            .applied_config
            .expect("config should apply")
            .telemetry_interval_secs,
        30
    );
}

#[test]
fn fou_type_changes_use_the_existing_remove_then_recreate_identity_boundary() {
    let mut baseline = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    baseline.plan.kind = vpsman_common::TunnelKind::Fou;
    baseline.plan.runtime_control.fou.tunnel_kind = vpsman_common::RuntimeTunnelFouKind::Gre;
    let mut renamed = baseline.clone();
    renamed.plan.name.push_str("-renamed");
    assert!(runtime_tunnel_identity_matches(&baseline, &renamed));
    for kind in [
        vpsman_common::RuntimeTunnelFouKind::Ipip,
        vpsman_common::RuntimeTunnelFouKind::Sit,
    ] {
        let mut changed = baseline.clone();
        changed.plan.runtime_control.fou.tunnel_kind = kind;
        assert!(!runtime_tunnel_identity_matches(&baseline, &changed));
        assert!(!runtime_tunnel_snapshots_match(&baseline, &changed));
    }
}

#[test]
fn runtime_tunnel_identity_allows_in_place_policy_changes() {
    let mut changed_cost = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    changed_cost.plan.bandwidth_mbps = changed_cost.plan.bandwidth_mbps.saturating_add(10);
    let baseline = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));

    assert!(runtime_tunnel_identity_matches(&baseline, &changed_cost));
}

#[cfg(target_os = "linux")]
#[path = "tests_runtime_tunnels_linux.rs"]
mod tunnels_linux;

#[test]
fn runtime_tunnel_identity_detects_immutable_plan_changes() {
    let baseline = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let changed_underlay = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.99",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let changed_address = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.2",
        "10.255.0.3",
    ));

    assert!(!runtime_tunnel_identity_matches(
        &baseline,
        &changed_underlay
    ));
    assert!(!runtime_tunnel_identity_matches(
        &baseline,
        &changed_address
    ));
}

#[test]
fn runtime_tunnel_identity_keeps_builtin_wireguard_underlay_edits_in_place() {
    let mut baseline = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    baseline.plan.kind = vpsman_common::TunnelKind::Wireguard;
    let mut changed_underlay = baseline.clone();
    changed_underlay.plan.right_remote_underlay = "203.0.113.99".to_string();
    let mut renamed = baseline.clone();
    renamed.plan.name = "renamed-plan".to_string();

    assert!(runtime_tunnel_identity_matches(
        &baseline,
        &changed_underlay
    ));
    assert!(runtime_tunnel_identity_matches(&baseline, &renamed));
}

#[test]
fn builtin_driver_versions_are_parsed_from_their_own_markers() {
    assert_eq!(
        parse_marked_version("ip utility, iproute2-5.15.0, libbpf 0.5.0", "iproute2-"),
        Some(semver::Version::new(5, 15, 0))
    );
    assert_eq!(
        parse_marked_version(
            "wireguard-tools v1.0.20210914 - https://www.wireguard.com/",
            "wireguard-tools v"
        ),
        Some(semver::Version::new(1, 0, 20210914))
    );
    assert_eq!(
        parse_marked_version("OpenVPN 2.4.12 x86_64-pc-linux-gnu", "OpenVPN "),
        Some(semver::Version::new(2, 4, 12))
    );
}

#[tokio::test]
async fn builtin_driver_capability_preserves_command_spawn_error() {
    let executable = std::env::current_dir().unwrap().join(format!(
        "vpsman-missing-builtin-driver-{}",
        uuid::Uuid::new_v4()
    ));
    let capability = probe_builtin_driver(
        &[executable.to_string_lossy().into_owned()],
        &["--version"],
        Some("wireguard-tools v"),
        None,
    )
    .await;

    assert!(!capability.available);
    assert!(capability.version.is_none());
    assert!(capability
        .unavailable_reason
        .as_deref()
        .and_then(|reason| reason.strip_prefix(
            "executable unavailable: failed to run runtime tunnel command builtin_tunnel_driver_version: "
        ))
        .is_some_and(|cause| !cause.is_empty()));
}

#[tokio::test]
async fn builtin_driver_capability_requires_its_own_successful_marker() {
    let unmarked = probe_builtin_driver(
        &["/bin/true".to_string()],
        &[],
        Some("wireguard-tools v"),
        None,
    )
    .await;
    assert!(!unmarked.available);
    assert_eq!(
        unmarked.unavailable_reason.as_deref(),
        Some("version probe did not identify the configured driver")
    );

    let identified = probe_builtin_driver(
        &[
            "/bin/sh".to_string(),
            "-c".to_string(),
            "printf 'wireguard-tools v1.0.20210914\\n'".to_string(),
        ],
        &[],
        Some("wireguard-tools v"),
        None,
    )
    .await;
    assert!(identified.available);
    assert_eq!(identified.version.as_deref(), Some("1.0.20210914"));
}

#[tokio::test]
async fn runtime_config_sync_recreates_tunnel_when_plan_identity_changes() {
    let root = std::env::temp_dir().join(format!(
        "vpsman-runtime-sync-recreate-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let old_plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let new_plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.99",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            root_dir: root.to_string_lossy().to_string(),
            runtime_ip_argv: vec!["/bin/echo".to_string()],
            runtime_tc_argv: vec!["/bin/echo".to_string()],
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            runtime_status_telemetry_plans: vec![old_plan],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(12, &base);
    desired.network.runtime_status_telemetry_plans = vec![new_plan];

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        12,
        "test-plan-identity-change",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.outputs[0].exit_code, Some(0));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "applied");
    assert_eq!(body["removed_tunnel_count"], 1);
    assert_eq!(body["removals"][0]["plan_id"], "plan-a");
    assert_eq!(body["reconcile"]["total"], 1);
    assert_eq!(
        result
            .applied_config
            .expect("identity change sync should apply")
            .network
            .runtime_status_telemetry_plans[0]
            .plan
            .right_remote_underlay,
        "203.0.113.99"
    );
}

fn runtime_hook_command(executable: &str) -> vpsman_common::RuntimeTunnelCommand {
    vpsman_common::RuntimeTunnelCommand {
        argv: vec![executable.to_string()],
        max_timeout_secs: 10,
        max_output_bytes: 16 * 1024,
    }
}

fn runtime_hook_sync_config() -> AgentConfig {
    AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            root_dir: std::env::current_dir()
                .unwrap()
                .join(format!(".tmp/runtime-sync-hooks-{}", uuid::Uuid::new_v4()))
                .to_string_lossy()
                .into_owned(),
            runtime_ip_argv: vec!["/bin/true".to_string()],
            runtime_tc_argv: vec!["/bin/true".to_string()],
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            ..Default::default()
        },
        ..runtime_sync_test_base()
    }
}

fn logged_adapter_command(
    log: &Path,
    label: &str,
    exit: i32,
) -> vpsman_common::RuntimeTunnelCommand {
    vpsman_common::RuntimeTunnelCommand {
        argv: vec![
            "/bin/sh".into(),
            "-c".into(),
            "printf '%s\\n' \"$2\" >> \"$1\"; exit \"$3\"".into(),
            "adapter-test".into(),
            log.to_string_lossy().into(),
            label.into(),
            exit.to_string(),
        ],
        max_timeout_secs: 5,
        max_output_bytes: 4096,
    }
}

#[tokio::test]
async fn adapter_update_and_disable_failures_keep_latest_configuration_and_allow_enable() {
    let mut base = runtime_hook_sync_config();
    let root = PathBuf::from(&base.network.root_dir);
    tokio::fs::create_dir_all(&root).await.unwrap();
    let log = std::fs::canonicalize(&root)
        .unwrap()
        .join("adapter-actions");
    let mut plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    plan.plan.runtime_control.manager = vpsman_common::RuntimeTunnelManager::CustomAdapter;
    plan.plan.runtime_control.left_adapter_definition_id =
        Some("11111111-1111-4111-8111-111111111111".into());
    plan.plan.runtime_control.right_adapter_definition_id =
        Some("22222222-2222-4222-8222-222222222222".into());
    plan.runtime_adapter = Some(vpsman_common::RuntimeTunnelAdapterCommands {
        definition_id: "11111111-1111-4111-8111-111111111111".into(),
        definition_name: "old label".into(),
        definition_hash: "ab".repeat(32),
        startup: Some(logged_adapter_command(&log, "old-start", 0)),
        stop: None,
        cleanup: Some(logged_adapter_command(&log, "old-cleanup", 1)),
        restart: None,
        status: runtime_hook_command("/bin/true"),
        traffic_limit_apply: None,
    });
    let mut unaffected = plan.clone();
    unaffected.plan_id = Some("unaffected-plan".into());
    unaffected.plan.interface_name = "tun-other".into();
    unaffected.runtime_adapter.as_mut().unwrap().startup =
        Some(logged_adapter_command(&log, "unaffected-start", 1));
    base.network.runtime_status_telemetry_plans = vec![plan, unaffected];
    let mut desired = AgentRuntimeConfig::from_agent_config(30, &base);
    let adapter = desired.network.runtime_status_telemetry_plans[0]
        .runtime_adapter
        .as_mut()
        .unwrap();
    adapter.definition_hash = "cd".repeat(32);
    adapter.startup = Some(logged_adapter_command(&log, "new-start", 0));
    adapter.cleanup = Some(logged_adapter_command(&log, "new-cleanup", 1));

    let changed = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        30,
        "network_adapter_definition_updated",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    let report: serde_json::Value = serde_json::from_slice(&changed.outputs[0].data).unwrap();
    assert_eq!(report["status"], "failed");
    assert_eq!(report["reconcile"]["tunnels"][0]["status"], "converged");
    assert_eq!(report["reconcile"]["tunnels"][1]["status"], "unchanged");
    assert!(!changed.fully_applied);
    assert_eq!(changed.accepted_runtime_config.as_ref(), Some(&desired));
    let accepted = changed.applied_config.unwrap();
    let no_op = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &accepted,
        &desired,
        30,
        "network_adapter_definition_updated",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert_eq!(no_op.outputs[0].exit_code, Some(0));
    assert_eq!(
        tokio::fs::read_to_string(&log).await.unwrap(),
        "old-cleanup\nnew-start\n"
    );

    let mut disabled = desired.clone();
    disabled.version = 31;
    disabled.network.runtime_status_telemetry_plans.remove(0);
    let stopped = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &accepted,
        &disabled,
        31,
        "test-disable",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert!(!stopped.fully_applied);
    assert_eq!(stopped.accepted_runtime_config.as_ref(), Some(&disabled));
    let disabled_config = stopped.applied_config.unwrap();
    desired.version = 32;
    let enabled = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &disabled_config,
        &desired,
        32,
        "test-enable",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert!(enabled.fully_applied);
    assert_eq!(
        tokio::fs::read_to_string(&log).await.unwrap(),
        "old-cleanup\nnew-start\nnew-cleanup\nnew-start\n"
    );
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn adapter_label_edit_does_not_restart_tunnel() {
    let mut base = runtime_hook_sync_config();
    let mut plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    plan.plan.runtime_control.manager = vpsman_common::RuntimeTunnelManager::CustomAdapter;
    plan.plan.runtime_control.left_adapter_definition_id =
        Some("11111111-1111-4111-8111-111111111111".into());
    plan.plan.runtime_control.right_adapter_definition_id =
        Some("22222222-2222-4222-8222-222222222222".into());
    plan.runtime_adapter = Some(vpsman_common::RuntimeTunnelAdapterCommands {
        definition_id: "11111111-1111-4111-8111-111111111111".into(),
        definition_name: "before".into(),
        definition_hash: "ab".repeat(32),
        startup: Some(runtime_hook_command("/bin/false")),
        stop: Some(runtime_hook_command("/bin/false")),
        cleanup: None,
        restart: None,
        status: runtime_hook_command("/bin/false"),
        traffic_limit_apply: None,
    });
    base.network.runtime_status_telemetry_plans = vec![plan];
    let old = AgentRuntimeConfig::from_agent_config(1, &base);
    let mut renamed = old.clone();
    renamed.version = 2;
    renamed.network.runtime_status_telemetry_plans[0]
        .runtime_adapter
        .as_mut()
        .unwrap()
        .definition_name = "after".into();
    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &renamed,
        2,
        "unrelated_source_edit",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    let report: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(report["reconcile"]["status"], "unchanged");
    assert_eq!(report["removed_tunnel_count"], 0);
}

#[tokio::test]
async fn runtime_config_sync_accepts_native_success_and_exposes_post_hook_failure_without_replay() {
    let base = runtime_hook_sync_config();
    let mut plan = runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1");
    plan.runtime_control.hooks.left.post_start = Some(runtime_hook_command("/bin/false"));
    let mut desired = AgentRuntimeConfig::from_agent_config(12, &base);
    desired.network.runtime_status_telemetry_plans = vec![runtime_sync_test_telemetry_plan(plan)];
    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        12,
        "test-hooks",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert!(result.fully_applied);
    assert!(result.accepted_runtime_config.is_some());
    assert_eq!(result.outputs[0].exit_code, Some(1));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "applied");
    assert_eq!(body["hook_failures"], 1);
    assert_eq!(
        body["reconcile"]["tunnels"][0]["hook_results"][0]["label"],
        "runtime_hook_post_start"
    );
    assert_eq!(
        body["reconcile"]["tunnels"][0]["hook_results"][0]["success"],
        false
    );
    let accepted = result.applied_config.unwrap();
    let next = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &accepted,
        &desired,
        12,
        "test-hooks",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    assert_eq!(next.outputs[0].exit_code, Some(0));
    let next_body: serde_json::Value = serde_json::from_slice(&next.outputs[0].data).unwrap();
    assert_eq!(next_body["reconcile"]["status"], "unchanged");
    assert_eq!(next_body["hook_failures"], 0);
}

#[tokio::test]
async fn failed_shutdown_hook_reports_failure_but_adopts_and_attempts_replacements() {
    let mut base = runtime_hook_sync_config();
    let mut old = runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1");
    old.runtime_control.hooks.left.pre_shutdown = Some(runtime_hook_command("/bin/false"));
    let old = runtime_sync_test_telemetry_plan(old);
    let mut replacement = old.clone();
    replacement.plan.right_remote_underlay = "203.0.113.99".to_string();
    replacement.plan.runtime_control.hooks.left.pre_start =
        Some(runtime_hook_command("/bin/false"));
    let mut independent = replacement.clone();
    independent.plan_id = Some("independent-plan".to_string());
    independent.plan.interface_name = "tun-other".to_string();
    independent.plan.runtime_control.hooks = Default::default();
    base.network.runtime_status_telemetry_plans = vec![old.clone()];
    let root = PathBuf::from(&base.network.root_dir);
    tokio::fs::create_dir_all(root.join("sys/class/net/tunlr"))
        .await
        .unwrap();
    let mut desired = AgentRuntimeConfig::from_agent_config(12, &base);
    desired.network.runtime_status_telemetry_plans = vec![replacement, independent];
    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        12,
        "test-hooks",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert!(!result.fully_applied);
    assert_eq!(result.accepted_runtime_config.as_ref(), Some(&desired));
    assert_eq!(body["removals"][0]["reason"], "lifecycle_pre_hook_failed");
    // Apply is attempted, but this fixture's surviving native interface has no
    // inspectable ownership. Preserve that real native guard, not the former
    // blanket cleanup-failure barrier.
    assert!(body["reconcile"]["tunnels"][0]["error"]
        .as_str()
        .unwrap()
        .contains("failed to parse existing runtime tunnel inspect JSON"));
    assert_eq!(body["reconcile"]["tunnels"][1]["status"], "converged");
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[test]
fn hook_only_and_openvpn_override_updates_preserve_native_endpoint_identity() {
    let mut old = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    old.plan.kind = vpsman_common::TunnelKind::Openvpn;
    let mut desired = old.clone();
    desired.plan.runtime_control.hooks.left.pre_start = Some(runtime_hook_command("/bin/true"));
    desired.plan.runtime_control.openvpn.left_config_override = Some("verb 4".to_string());
    assert!(runtime_tunnel_identity_matches(&old, &desired));
}

#[tokio::test]
async fn runtime_config_sync_removes_omitted_tunnel_plan() {
    let root = std::env::temp_dir().join(format!(
        "vpsman-runtime-sync-remove-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(root.join("sys/class/net/tunlr"))
        .await
        .unwrap();
    let plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            root_dir: root.to_string_lossy().to_string(),
            runtime_ip_argv: vec!["/bin/echo".to_string()],
            runtime_tc_argv: vec!["/bin/echo".to_string()],
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            runtime_status_telemetry_plans: vec![plan],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(13, &base);
    desired.network.runtime_status_telemetry_plans.clear();

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        13,
        "test-plan-disabled",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.outputs[0].exit_code, Some(0));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "applied");
    assert_eq!(body["removed_tunnel_count"], 1);
    assert_eq!(body["removals"][0]["plan_id"], "plan-a");
    assert_eq!(body["removals"][0]["status"], "removed");
    assert_eq!(body["reconcile"]["total"], 0);
    assert!(result
        .applied_config
        .expect("disabled plan sync should apply")
        .network
        .runtime_status_telemetry_plans
        .is_empty());
}

#[tokio::test]
async fn runtime_config_sync_keeps_disable_when_cleanup_fails() {
    let plan = runtime_sync_test_telemetry_plan(runtime_sync_test_plan(
        "203.0.113.20",
        "10.255.0.0",
        "10.255.0.1",
    ));
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: false,
            runtime_reconcile_enabled: false,
            runtime_status_telemetry_plans: vec![plan],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(14, &base);
    desired.network.runtime_status_telemetry_plans.clear();

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        14,
        "test-cleanup-blocked",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.outputs[0].exit_code, Some(1));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "failed");
    assert_eq!(body["removals"][0]["status"], "skipped");
    assert_eq!(body["removals"][0]["reason"], "runtime_reconcile_disabled");
    assert!(!result.fully_applied);
    assert!(result
        .applied_config
        .unwrap()
        .network
        .runtime_status_telemetry_plans
        .is_empty());
    assert_eq!(result.accepted_runtime_config.as_ref(), Some(&desired));
}

#[tokio::test]
async fn runtime_config_sync_stops_observing_without_a_mutation_gate() {
    let mut plan = runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1");
    plan.runtime_control.manager = vpsman_common::RuntimeTunnelManager::ExternalObserved;
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: false,
            runtime_reconcile_enabled: false,
            runtime_status_telemetry_plans: vec![runtime_sync_test_telemetry_plan(plan)],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(15, &base);
    desired.network.runtime_status_telemetry_plans.clear();

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        15,
        "test-stop-observing",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.outputs[0].exit_code, Some(0));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "applied");
    assert_eq!(body["removals"][0]["status"], "observed_only");
    assert!(result
        .applied_config
        .expect("read-only observation removal should apply")
        .network
        .runtime_status_telemetry_plans
        .is_empty());
}

#[tokio::test]
async fn runtime_config_sync_blocks_status_only_adapter_removal() {
    let root = std::env::temp_dir().join(format!(
        "vpsman-runtime-sync-adapter-remove-unavailable-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let mut plan = runtime_sync_test_plan("203.0.113.20", "10.255.0.0", "10.255.0.1");
    plan.runtime_control = vpsman_common::RuntimeTunnelControl {
        manager: vpsman_common::RuntimeTunnelManager::CustomAdapter,
        left_adapter_definition_id: Some("11111111-1111-4111-8111-111111111111".to_string()),
        right_adapter_definition_id: Some("22222222-2222-4222-8222-222222222222".to_string()),
        ..Default::default()
    };
    let mut telemetry_plan = runtime_sync_test_telemetry_plan(plan);
    telemetry_plan.runtime_adapter = Some(vpsman_common::RuntimeTunnelAdapterCommands {
        definition_id: "11111111-1111-4111-8111-111111111111".to_string(),
        definition_name: "status-only-test".to_string(),
        definition_hash: "ab".repeat(32),
        startup: None,
        stop: None,
        cleanup: None,
        restart: None,
        status: vpsman_common::RuntimeTunnelCommand {
            argv: vec!["/bin/echo".to_string(), "status".to_string()],
            max_timeout_secs: 5,
            max_output_bytes: 4096,
        },
        traffic_limit_apply: None,
    });
    let base = AgentConfig {
        client_id: "left-a".to_string(),
        network: vpsman_common::AgentNetworkConfig {
            apply_enabled: true,
            runtime_reconcile_enabled: true,
            root_dir: root.to_string_lossy().to_string(),
            runtime_ip_argv: vec!["/bin/echo".to_string()],
            runtime_tc_argv: vec!["/bin/echo".to_string()],
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            runtime_status_telemetry_plans: vec![telemetry_plan],
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig::from_agent_config(14, &base);
    desired.network.runtime_status_telemetry_plans.clear();

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        14,
        "test-status-only-adapter-disabled",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(result.outputs[0].exit_code, Some(1));
    let body: serde_json::Value = serde_json::from_slice(&result.outputs[0].data).unwrap();
    assert_eq!(body["status"], "failed");
    assert_eq!(body["removed_tunnel_count"], 1);
    assert_eq!(body["removals"][0]["plan_id"], "plan-a");
    assert_eq!(body["removals"][0]["status"], "remove_unavailable");
    assert!(result
        .applied_config
        .unwrap()
        .network
        .runtime_status_telemetry_plans
        .is_empty());
    assert_eq!(result.accepted_runtime_config.as_ref(), Some(&desired));
}

#[tokio::test]
async fn runtime_config_sync_failure_accepts_new_config_without_claiming_convergence() {
    let root =
        std::env::temp_dir().join(format!("vpsman-runtime-sync-fail-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let plan = vpsman_common::plan_tunnel(&vpsman_common::TunnelPlanInput {
        name: "left-right".to_string(),
        interface_name: "tunlr".to_string(),
        kind: vpsman_common::TunnelKind::Gre,
        runtime_control: Default::default(),
        runtime_topology: Default::default(),
        left_client_id: "client-a".to_string(),
        right_client_id: "client-b".to_string(),
        left_remote_underlay: "198.51.100.10".to_string(),
        right_remote_underlay: "203.0.113.20".to_string(),
        left_local_underlay: None,
        right_local_underlay: None,
        address_pool_cidr: "10.255.0.0/30".to_string(),
        reserved_addresses: Vec::new(),
        ipv4_tunnel: Some(vpsman_common::TunnelAddressPair {
            left: "10.255.0.0".to_string(),
            right: "10.255.0.1".to_string(),
            prefix_len: 31,
        }),
        ipv6_address_pool_cidr: None,
        ipv6_tunnel: None,
        latency_primary_family: Default::default(),
        additional_addresses: Default::default(),
        // These lifecycle fixtures use command stubs, not kernel address state.
        manage_link_local: false,
        bandwidth_mbps: 100,
        dynamic_bandwidth: false,
        left_mtu: Some(1476),
        right_mtu: Some(1476),
        ospf: None,
    })
    .unwrap();
    let base = AgentConfig {
        client_id: "client-a".to_string(),
        telemetry_interval_secs: 15,
        network: vpsman_common::AgentNetworkConfig {
            root_dir: root.to_string_lossy().to_string(),
            runtime_ip_argv: vec!["/bin/false".to_string()],
            runtime_tc_argv: vec!["/bin/false".to_string()],
            runtime_command_timeout_secs: 1,
            runtime_unprivileged_mutation_policy:
                vpsman_common::AgentRuntimeUnprivilegedMutationPolicy::TryAll,
            ..Default::default()
        },
        ..runtime_sync_test_base()
    };
    let mut desired = AgentRuntimeConfig {
        version: 10,
        telemetry_interval_secs: 30,
        ..AgentRuntimeConfig::from_agent_config(10, &base)
    };
    desired.network.apply_enabled = true;
    desired.network.runtime_reconcile_enabled = true;
    desired.network.runtime_status_telemetry_plans.push(
        vpsman_common::AgentRuntimeStatusTelemetryPlan {
            plan_id: Some("plan-a".to_string()),
            topology_identity_hash: "0".repeat(64),
            runtime_evidence_identity_hash: "1".repeat(64),
            endpoint_side: vpsman_common::TunnelEndpointSide::Left,
            plan,
            builtin_credentials: None,
            runtime_adapter: None,
            latency_monitoring_enabled: true,
        },
    );

    let result = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        10,
        "test-failure",
        CommandCancelToken::default(),
    )
    .await
    .unwrap();

    assert_eq!(base.telemetry_interval_secs, 15);
    assert_eq!(result.outputs[0].exit_code, Some(1));
    assert!(result.applied_config.is_some());
    assert_eq!(result.accepted_runtime_config.as_ref(), Some(&desired));
    assert!(!result.fully_applied);
}

#[tokio::test]
async fn runtime_config_sync_cancel_reports_cancellation() {
    let token = CommandCancelToken::default();
    token.cancel("operator requested cancellation".to_string());
    let base = AgentConfig {
        client_id: "client-a".to_string(),
        ..runtime_sync_test_base()
    };
    let desired = AgentRuntimeConfig {
        version: 11,
        ..AgentRuntimeConfig::default()
    };

    let error = apply_runtime_config_sync(
        uuid::Uuid::new_v4(),
        &base,
        &desired,
        11,
        "test-cancel",
        token,
    )
    .await
    .unwrap_err();

    let canceled = error
        .downcast_ref::<CommandCanceled>()
        .expect("runtime sync should surface cancellation");
    assert_eq!(canceled.reason(), "operator requested cancellation");
}

#[test]
fn runtime_config_sync_timeout_maps_to_command_timeout_output() {
    let job_id = uuid::Uuid::new_v4();
    let outputs = command_result_outputs(
        job_id,
        "runtime_config_sync",
        17,
        Err(anyhow::anyhow!(
            "runtime config sync timed out: deadline elapsed"
        )),
    );

    assert_eq!(outputs.len(), 1);
    assert_eq!(outputs[0].exit_code, Some(124));
    assert!(outputs[0].done);
    let status: serde_json::Value = serde_json::from_slice(&outputs[0].data).unwrap();
    assert_eq!(status["type"], "command_timeout");
    assert_eq!(status["operation_type"], "runtime_config_sync");
    assert_eq!(status["max_timeout_secs"], 17);
}

#[test]
fn command_failure_output_preserves_actionable_error_causes() {
    let job_id = uuid::Uuid::new_v4();
    let error = anyhow::Error::new(std::io::Error::from_raw_os_error(libc::ENOENT))
        .context("failed to spawn command");

    let outputs = command_result_outputs(job_id, "shell_argv", 30, Err(error));

    assert_eq!(outputs.len(), 1);
    assert_eq!(outputs[0].exit_code, Some(127));
    let message = String::from_utf8(outputs[0].data.clone()).unwrap();
    assert!(message.contains("failed to spawn command"));
    assert!(message.contains("No such file or directory"));
}

fn runtime_sync_test_plan(
    right_remote_underlay: &str,
    left_tunnel: &str,
    right_tunnel: &str,
) -> vpsman_common::TunnelPlan {
    vpsman_common::plan_tunnel(&vpsman_common::TunnelPlanInput {
        name: "left-right".to_string(),
        interface_name: "tunlr".to_string(),
        kind: vpsman_common::TunnelKind::Gre,
        runtime_control: Default::default(),
        runtime_topology: Default::default(),
        left_client_id: "left-a".to_string(),
        right_client_id: "right-b".to_string(),
        left_remote_underlay: "198.51.100.10".to_string(),
        right_remote_underlay: right_remote_underlay.to_string(),
        left_local_underlay: None,
        right_local_underlay: None,
        address_pool_cidr: "10.255.0.0/30".to_string(),
        reserved_addresses: Vec::new(),
        ipv4_tunnel: Some(vpsman_common::TunnelAddressPair {
            left: left_tunnel.to_string(),
            right: right_tunnel.to_string(),
            prefix_len: 31,
        }),
        ipv6_address_pool_cidr: None,
        ipv6_tunnel: None,
        latency_primary_family: Default::default(),
        additional_addresses: Default::default(),
        // These lifecycle fixtures use command stubs, not kernel address state.
        manage_link_local: false,
        bandwidth_mbps: 100,
        dynamic_bandwidth: false,
        left_mtu: Some(1476),
        right_mtu: Some(1476),
        ospf: None,
    })
    .unwrap()
}

fn runtime_sync_test_telemetry_plan(
    plan: vpsman_common::TunnelPlan,
) -> vpsman_common::AgentRuntimeStatusTelemetryPlan {
    vpsman_common::AgentRuntimeStatusTelemetryPlan {
        plan_id: Some("plan-a".to_string()),
        topology_identity_hash: "0".repeat(64),
        runtime_evidence_identity_hash: "1".repeat(64),
        endpoint_side: vpsman_common::TunnelEndpointSide::Left,
        plan,
        builtin_credentials: None,
        runtime_adapter: None,
        latency_monitoring_enabled: true,
    }
}

#[test]
fn unmanaged_update_schedule_uses_next_interval_slot() {
    let config = AgentConfig {
        update: vpsman_common::AgentUpdateConfig {
            unmanaged_interval_secs: 300,
            unmanaged_jitter_secs: 0,
            ..vpsman_common::AgentUpdateConfig::default()
        },
        ..AgentConfig::default()
    };
    let base_instant = time::Instant::now();
    let due =
        next_unmanaged_update_due(&config, UNIX_EPOCH + Duration::from_secs(100), base_instant);

    assert_eq!(due.duration_since(base_instant), Duration::from_secs(200));
}

#[tokio::test]
async fn unmanaged_update_handoff_coalesces_to_latest_request_for_the_single_update_owner() {
    let (handle, mut consumer) = AgentUpdateConsumer::channel();
    handle.request_unmanaged(AgentConfig {
        client_id: "superseded".to_string(),
        ..AgentConfig::default()
    });
    handle.request_unmanaged(AgentConfig {
        client_id: "latest".to_string(),
        ..AgentConfig::default()
    });

    consumer.unmanaged_rx.changed().await.unwrap();
    let observed = consumer
        .unmanaged_rx
        .borrow_and_update()
        .clone()
        .expect("latest unmanaged update request");
    assert_eq!(observed.client_id, "latest");
}

#[tokio::test]
async fn scheduled_and_explicit_updates_are_serialized_by_one_execution_owner() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let version_url = format!("http://{}/manifest.json", listener.local_addr().unwrap());
    let mut config = AgentConfig::default();
    config.update.unmanaged_enabled = true;
    config.update.unmanaged_version_url = version_url;
    config.update.unmanaged_activate = false;

    let (handle, consumer) = AgentUpdateConsumer::channel();
    handle.request_unmanaged(config);
    let consumer_owner = tokio::spawn(consumer.run());
    let (mut scheduled_socket, _) = time::timeout(Duration::from_secs(1), listener.accept())
        .await
        .expect("scheduled update check must reach its manifest producer")
        .unwrap();
    let mut request = [0_u8; 4096];
    time::timeout(Duration::from_secs(1), scheduled_socket.read(&mut request))
        .await
        .unwrap()
        .unwrap();

    let cancel_token = CommandCancelToken::default();
    cancel_token.cancel("test explicit update cancellation".to_string());
    let explicit_handle = handle.clone();
    let mut explicit = tokio::spawn(async move {
        explicit_handle
            .execute(AgentUpdateOperation::Stage {
                job_id: uuid::Uuid::new_v4(),
                artifact_url: "file:///does/not/matter".to_string(),
                sha256_hex: "ab".repeat(32),
                max_timeout_secs: 30,
                cancel_token,
            })
            .await
    });
    assert!(
        time::timeout(Duration::from_millis(50), &mut explicit)
            .await
            .is_err(),
        "the explicit update must not overtake an in-flight scheduled update"
    );

    scheduled_socket
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
        .await
        .unwrap();
    scheduled_socket.shutdown().await.unwrap();
    let explicit_result = time::timeout(Duration::from_secs(1), &mut explicit)
        .await
        .expect("the explicit update must run after the scheduled owner releases")
        .unwrap();
    assert!(explicit_result.is_err());

    drop(handle);
    time::timeout(Duration::from_secs(1), consumer_owner)
        .await
        .expect("the update owner must be joinable after all producers close")
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn update_owner_shutdown_joins_the_in_flight_operation() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let version_url = format!("http://{}/manifest.json", listener.local_addr().unwrap());
    let (handle, consumer) = AgentUpdateConsumer::channel();
    let mut consumer_owner = tokio::spawn(consumer.run());
    let explicit_handle = handle.clone();
    let explicit = tokio::spawn(async move {
        explicit_handle
            .execute(AgentUpdateOperation::Check {
                job_id: uuid::Uuid::new_v4(),
                version_url,
                activate: false,
                restart_agent: false,
                max_timeout_secs: 30,
                cancel_token: CommandCancelToken::default(),
                verification_tx: None,
            })
            .await
    });
    let (mut socket, _) = time::timeout(Duration::from_secs(1), listener.accept())
        .await
        .expect("the update owner must start the explicit operation")
        .unwrap();
    let mut request = [0_u8; 4096];
    time::timeout(Duration::from_secs(1), socket.read(&mut request))
        .await
        .unwrap()
        .unwrap();

    handle.shutdown();
    assert!(
        time::timeout(Duration::from_millis(50), &mut consumer_owner)
            .await
            .is_err(),
        "shutdown must not detach or abort the in-flight update"
    );
    socket
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
        .await
        .unwrap();
    socket.shutdown().await.unwrap();
    assert!(explicit.await.unwrap().is_err());
    time::timeout(Duration::from_secs(1), &mut consumer_owner)
        .await
        .expect("the update owner must stop after its in-flight operation completes")
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn panicked_command_consumer_transfers_a_failed_finished_event() {
    let job_id = uuid::Uuid::new_v4();
    let (event_tx, mut event_rx) = mpsc::channel(1);
    supervise_command_task(
        tokio::spawn(async { panic!("injected command consumer panic") }),
        event_tx,
        job_id,
        "shell",
        30,
    )
    .await;

    let Some(CommandExecutionEvent::Finished(result)) = event_rx.recv().await else {
        panic!("consumer panic must produce one authoritative terminal event");
    };
    assert_eq!(result.job_id, job_id);
    assert_eq!(result.operation_type, "shell");
    assert_eq!(result.max_timeout_secs, 30);
    assert!(result
        .result
        .unwrap_err()
        .to_string()
        .contains("command consumer failed"));
}
