use std::{
    net::{IpAddr, SocketAddr, SocketAddrV6},
    time::{Duration, Instant},
};

use anyhow::{Context, Result};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpSocket, TcpStream},
    time,
};
use vpsman_common::{
    payload_hash, render_tunnel_endpoint_config, AgentConfig, CommandOutput, OutputStream,
    TunnelEndpointSide, TunnelPlan, NETWORK_SPEED_TEST_MAX_CONNECT_TIMEOUT_MS,
    NETWORK_SPEED_TEST_MAX_DURATION_SECS, NETWORK_SPEED_TEST_MAX_MAX_BYTES,
    NETWORK_SPEED_TEST_MAX_PORT, NETWORK_SPEED_TEST_MAX_RATE_LIMIT_KBPS,
    NETWORK_SPEED_TEST_MIN_CONNECT_TIMEOUT_MS, NETWORK_SPEED_TEST_MIN_DURATION_SECS,
    NETWORK_SPEED_TEST_MIN_MAX_BYTES, NETWORK_SPEED_TEST_MIN_PORT,
    NETWORK_SPEED_TEST_MIN_RATE_LIMIT_KBPS, NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES,
    NETWORK_SPEED_TEST_UNLIMITED_RATE_LIMIT_KBPS,
};

use crate::command_worker::{run_cancelable, CommandCancelToken};

const SPEED_CHUNK_BYTES: usize = 16 * 1024;
const CONNECT_RETRY_MS: u64 = 100;
const SPEED_HANDSHAKE_MAGIC: &[u8; 8] = b"VPSNST1\0";
const SPEED_HANDSHAKE_ACK: &[u8; 2] = b"OK";
const SPEED_HANDSHAKE_REJECT: &[u8; 2] = b"NO";
const SPEED_NONCE_HEX_BYTES: usize = 64;
const SPEED_INTERVAL_TARGET: Duration = Duration::from_secs(1);
const SPEED_INTERVAL_MAX_SAMPLES: usize = NETWORK_SPEED_TEST_MAX_DURATION_SECS as usize;

pub(crate) struct NetworkSpeedTestInput<'a> {
    pub(crate) job_id: uuid::Uuid,
    pub(crate) command_payload_hash: &'a str,
    pub(crate) config: &'a AgentConfig,
    pub(crate) plan: &'a TunnelPlan,
    pub(crate) server_side: TunnelEndpointSide,
    pub(crate) duration_secs: u8,
    pub(crate) max_bytes: u64,
    pub(crate) rate_limit_kbps: u32,
    pub(crate) port: u16,
    pub(crate) connect_timeout_ms: u16,
    pub(crate) max_timeout_secs: u64,
    pub(crate) cancel_token: CommandCancelToken,
}

pub(crate) async fn execute_network_speed_test_command(
    input: NetworkSpeedTestInput<'_>,
) -> Result<Vec<CommandOutput>> {
    let cancel_token = input.cancel_token.clone();
    run_cancelable("network_speed_test", cancel_token, async move {
        time::timeout(
            Duration::from_secs(input.max_timeout_secs.max(1)),
            run_network_speed_test(input),
        )
        .await
        .context("network speed test timed out")?
    })
    .await
}

async fn run_network_speed_test(input: NetworkSpeedTestInput<'_>) -> Result<Vec<CommandOutput>> {
    validate_speed_test_budget(&input)?;
    let server_endpoint = render_tunnel_endpoint_config(input.plan, input.server_side)
        .map_err(|error| anyhow::anyhow!("invalid tunnel endpoint config: {error}"))?;
    let server_address = server_tunnel_address(input.plan, input.server_side);
    let duration = Duration::from_secs(u64::from(input.duration_secs.max(1)));
    let connect_timeout = Duration::from_millis(u64::from(input.connect_timeout_ms.max(100)));
    let result = if input.config.client_id == server_endpoint.local_client_id {
        receive_speed_test(NetworkSpeedRoleInput {
            job_id: input.job_id,
            command_payload_hash: input.command_payload_hash,
            plan: input.plan,
            client_id: &input.config.client_id,
            peer_client_id: &server_endpoint.peer_client_id,
            role: "server",
            server_side: input.server_side,
            server_address,
            peer_tunnel_address: &server_endpoint.remote_tunnel_address,
            port: input.port,
            duration,
            max_bytes: input.max_bytes,
            rate_limit_kbps: input.rate_limit_kbps,
            connect_timeout,
        })
        .await?
    } else if input.config.client_id == server_endpoint.peer_client_id {
        send_speed_test(NetworkSpeedRoleInput {
            job_id: input.job_id,
            command_payload_hash: input.command_payload_hash,
            plan: input.plan,
            client_id: &input.config.client_id,
            peer_client_id: &server_endpoint.local_client_id,
            role: "client",
            server_side: input.server_side,
            server_address,
            peer_tunnel_address: &server_endpoint.remote_tunnel_address,
            port: input.port,
            duration,
            max_bytes: input.max_bytes,
            rate_limit_kbps: input.rate_limit_kbps,
            connect_timeout,
        })
        .await?
    } else {
        anyhow::bail!(
            "network speed test targets endpoints {} and {}, but this agent is {}",
            server_endpoint.local_client_id,
            server_endpoint.peer_client_id,
            input.config.client_id
        );
    };
    Ok(vec![result])
}

fn validate_speed_test_budget(input: &NetworkSpeedTestInput<'_>) -> Result<()> {
    anyhow::ensure!(
        (NETWORK_SPEED_TEST_MIN_DURATION_SECS..=NETWORK_SPEED_TEST_MAX_DURATION_SECS)
            .contains(&input.duration_secs),
        "network speed test duration is out of range"
    );
    anyhow::ensure!(
        input.max_bytes == NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES
            || (NETWORK_SPEED_TEST_MIN_MAX_BYTES..=NETWORK_SPEED_TEST_MAX_MAX_BYTES)
                .contains(&input.max_bytes),
        "network speed test max bytes is out of range"
    );
    anyhow::ensure!(
        input.rate_limit_kbps == NETWORK_SPEED_TEST_UNLIMITED_RATE_LIMIT_KBPS
            || (NETWORK_SPEED_TEST_MIN_RATE_LIMIT_KBPS..=NETWORK_SPEED_TEST_MAX_RATE_LIMIT_KBPS)
                .contains(&input.rate_limit_kbps),
        "network speed test rate limit is out of range"
    );
    anyhow::ensure!(
        (NETWORK_SPEED_TEST_MIN_PORT..=NETWORK_SPEED_TEST_MAX_PORT).contains(&input.port),
        "network speed test port is out of range"
    );
    anyhow::ensure!(
        (NETWORK_SPEED_TEST_MIN_CONNECT_TIMEOUT_MS..=NETWORK_SPEED_TEST_MAX_CONNECT_TIMEOUT_MS)
            .contains(&input.connect_timeout_ms),
        "network speed test connect timeout is out of range"
    );
    Ok(())
}

struct NetworkSpeedRoleInput<'a> {
    job_id: uuid::Uuid,
    command_payload_hash: &'a str,
    plan: &'a TunnelPlan,
    client_id: &'a str,
    peer_client_id: &'a str,
    role: &'static str,
    server_side: TunnelEndpointSide,
    server_address: &'a str,
    peer_tunnel_address: &'a str,
    port: u16,
    duration: Duration,
    max_bytes: u64,
    rate_limit_kbps: u32,
    connect_timeout: Duration,
}

async fn receive_speed_test(input: NetworkSpeedRoleInput<'_>) -> Result<CommandOutput> {
    let bind_addr =
        tunnel_socket_addr(input.server_address, input.port, &input.plan.interface_name)?;
    let expected_peer_ip = ip_addr(input.peer_tunnel_address)?;
    let nonce_hex = speed_test_nonce_hex(input.job_id, input.command_payload_hash);
    let listener = TcpListener::bind(bind_addr)
        .await
        .with_context(|| format!("failed to bind speed-test listener at {bind_addr}"))?;
    let started = Instant::now();
    let verification_deadline = started + input.connect_timeout;
    let mut last_peer_addr = None;
    let mut last_failure = None;
    let (mut stream, peer_addr) = loop {
        let remaining = verification_deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            let elapsed = started.elapsed();
            let failure = last_failure.unwrap_or(SpeedTestFailure {
                reason: "peer_verification_timeout",
                message: "network speed test timed out waiting for the expected peer",
            });
            return Ok(status_output(
                input,
                last_peer_addr,
                0,
                elapsed,
                Vec::new(),
                false,
                Some(failure),
            ));
        }
        let (mut stream, peer_addr) = match time::timeout(remaining, listener.accept()).await {
            Ok(Ok(accepted)) => accepted,
            Ok(Err(error)) => return Err(error).context("failed to accept speed-test peer"),
            Err(_) => {
                let elapsed = started.elapsed();
                let failure = last_failure.unwrap_or(SpeedTestFailure {
                    reason: "peer_verification_timeout",
                    message: "network speed test timed out waiting for the expected peer",
                });
                return Ok(status_output(
                    input,
                    last_peer_addr,
                    0,
                    elapsed,
                    Vec::new(),
                    false,
                    Some(failure),
                ));
            }
        };
        last_peer_addr = Some(peer_addr);
        if peer_addr.ip() != expected_peer_ip {
            last_failure = Some(SpeedTestFailure {
                reason: "peer_address_mismatch",
                message: "network speed test rejected a connection from an unexpected peer address",
            });
            let _ = stream.write_all(SPEED_HANDSHAKE_REJECT).await;
            continue;
        }
        let handshake_remaining = verification_deadline.saturating_duration_since(Instant::now());
        if handshake_remaining.is_zero() {
            last_failure = Some(SpeedTestFailure {
                reason: "peer_verification_timeout",
                message: "network speed test timed out before peer handshake completed",
            });
            let _ = stream.write_all(SPEED_HANDSHAKE_REJECT).await;
            continue;
        }
        match read_speed_test_handshake(&mut stream, &nonce_hex, handshake_remaining).await {
            Ok(true) => {
                stream
                    .write_all(SPEED_HANDSHAKE_ACK)
                    .await
                    .context("failed to acknowledge speed-test peer")?;
                break (stream, peer_addr);
            }
            Ok(false) => {
                last_failure = Some(SpeedTestFailure {
                    reason: "peer_nonce_mismatch",
                    message: "network speed test rejected a peer with the wrong nonce",
                });
                let _ = stream.write_all(SPEED_HANDSHAKE_REJECT).await;
            }
            Err(_) => {
                last_failure = Some(SpeedTestFailure {
                    reason: "peer_handshake_failed",
                    message: "network speed test rejected a malformed or incomplete peer handshake",
                });
                let _ = stream.write_all(SPEED_HANDSHAKE_REJECT).await;
            }
        }
    };
    let mut buffer = vec![0_u8; SPEED_CHUNK_BYTES];
    let mut bytes_received = 0_u64;
    // Connection and peer verification are not transfer time. Start after the
    // acknowledged handshake so receiver and sender evidence cover payload only.
    let transfer_started = Instant::now();
    let deadline = transfer_started + input.duration;
    let mut intervals = SpeedIntervalCollector::default();
    while Instant::now() < deadline {
        let read_limit = speed_chunk_limit(input.max_bytes, bytes_received);
        if read_limit == 0 {
            break;
        }
        let read_timeout = deadline.saturating_duration_since(Instant::now());
        if read_timeout.is_zero() {
            break;
        }
        let bytes = match time::timeout(read_timeout, stream.read(&mut buffer[..read_limit])).await
        {
            Ok(Ok(0)) => break,
            Ok(Ok(bytes)) => bytes,
            Ok(Err(error)) => return Err(error).context("failed to read speed-test stream"),
            Err(_) => break,
        };
        bytes_received = bytes_received.saturating_add(bytes as u64);
        intervals.observe(transfer_started.elapsed(), bytes_received);
    }
    let elapsed = transfer_started.elapsed();
    let intervals = intervals.finish(elapsed, bytes_received);
    let transfer_complete =
        speed_transfer_completed(input.duration, input.max_bytes, bytes_received, elapsed);
    // Freeze the measurement before draining the sender's remaining payload.
    // Its duration starts after it receives our ACK, so closing at our deadline
    // can reset a still-writing peer. EOF is bounded by the command timeout and
    // cancellation; draining must not extend the measured window or byte count.
    while stream
        .read(&mut buffer)
        .await
        .context("failed to drain speed-test stream")?
        != 0
    {}
    Ok(status_output(
        input,
        Some(peer_addr),
        bytes_received,
        elapsed,
        intervals,
        transfer_complete,
        None,
    ))
}

async fn send_speed_test(input: NetworkSpeedRoleInput<'_>) -> Result<CommandOutput> {
    let target_addr =
        tunnel_socket_addr(input.server_address, input.port, &input.plan.interface_name)?;
    let local_addr = tunnel_socket_addr(input.peer_tunnel_address, 0, &input.plan.interface_name)?;
    let mut stream = connect_with_retry(target_addr, local_addr, input.connect_timeout).await?;
    let nonce_hex = speed_test_nonce_hex(input.job_id, input.command_payload_hash);
    write_speed_test_handshake(&mut stream, &nonce_hex)
        .await
        .context("failed to write speed-test peer handshake")?;
    match read_speed_test_ack(&mut stream, input.connect_timeout).await {
        Ok(true) => {}
        Ok(false) => {
            let elapsed = Duration::ZERO;
            return Ok(status_output(
                input,
                Some(target_addr),
                0,
                elapsed,
                Vec::new(),
                false,
                Some(SpeedTestFailure {
                    reason: "peer_verification_rejected",
                    message: "network speed test server rejected the peer handshake",
                }),
            ));
        }
        Err(error) => {
            let message = error.to_string();
            let elapsed = Duration::ZERO;
            return Ok(status_output(
                input,
                Some(target_addr),
                0,
                elapsed,
                Vec::new(),
                false,
                Some(SpeedTestFailure {
                    reason: "peer_verification_ack_failed",
                    message: &message,
                }),
            ));
        }
    }
    let started = Instant::now();
    let deadline = started + input.duration;
    let payload = vec![0_u8; SPEED_CHUNK_BYTES];
    let mut bytes_sent = 0_u64;
    let mut intervals = SpeedIntervalCollector::default();
    while Instant::now() < deadline {
        let limit = speed_chunk_limit(input.max_bytes, bytes_sent);
        if limit == 0 {
            break;
        }
        let write_limit =
            paced_write_limit(started, deadline, bytes_sent, limit, input.rate_limit_kbps).await;
        let write_timeout = deadline.saturating_duration_since(Instant::now());
        if write_timeout.is_zero() || write_limit == 0 {
            break;
        }
        match time::timeout(write_timeout, stream.write(&payload[..write_limit])).await {
            Ok(Ok(0)) => break,
            Ok(Ok(bytes)) => {
                bytes_sent = bytes_sent.saturating_add(bytes as u64);
                intervals.observe(started.elapsed(), bytes_sent);
            }
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::BrokenPipe => break,
            Ok(Err(error)) => return Err(error).context("failed to write speed-test stream"),
            Err(_) => break,
        }
    }
    let _ = stream.shutdown().await;
    let elapsed = started.elapsed();
    let intervals = intervals.finish(elapsed, bytes_sent);
    let transfer_complete =
        speed_transfer_completed(input.duration, input.max_bytes, bytes_sent, elapsed);
    Ok(status_output(
        input,
        Some(target_addr),
        bytes_sent,
        elapsed,
        intervals,
        transfer_complete,
        None,
    ))
}

async fn connect_with_retry(
    target_addr: SocketAddr,
    local_addr: SocketAddr,
    timeout: Duration,
) -> Result<TcpStream> {
    let started = Instant::now();
    loop {
        match connect_from_local_addr(target_addr, local_addr).await {
            Ok(stream) => return Ok(stream),
            Err(error) if started.elapsed() < timeout => {
                let remaining = timeout.saturating_sub(started.elapsed());
                time::sleep(remaining.min(Duration::from_millis(CONNECT_RETRY_MS))).await;
                if remaining.is_zero() {
                    return Err(error).with_context(|| {
                        format!("failed to connect speed-test peer at {target_addr}")
                    });
                }
            }
            Err(error) => {
                return Err(error).with_context(|| {
                    format!("failed to connect speed-test peer at {target_addr}")
                });
            }
        }
    }
}

async fn connect_from_local_addr(
    target_addr: SocketAddr,
    local_addr: SocketAddr,
) -> std::io::Result<TcpStream> {
    let socket = match target_addr {
        SocketAddr::V4(_) => TcpSocket::new_v4()?,
        SocketAddr::V6(_) => TcpSocket::new_v6()?,
    };
    socket.bind(local_addr)?;
    socket.connect(target_addr).await
}

async fn write_speed_test_handshake(stream: &mut TcpStream, nonce_hex: &str) -> Result<()> {
    stream.write_all(SPEED_HANDSHAKE_MAGIC).await?;
    stream.write_all(nonce_hex.as_bytes()).await?;
    Ok(())
}

async fn read_speed_test_handshake(
    stream: &mut TcpStream,
    expected_nonce_hex: &str,
    timeout: Duration,
) -> Result<bool> {
    let mut buffer = [0_u8; SPEED_HANDSHAKE_MAGIC.len() + SPEED_NONCE_HEX_BYTES];
    time::timeout(timeout, stream.read_exact(&mut buffer))
        .await
        .context("speed-test peer handshake timed out")?
        .context("failed to read speed-test peer handshake")?;
    Ok(
        &buffer[..SPEED_HANDSHAKE_MAGIC.len()] == SPEED_HANDSHAKE_MAGIC
            && &buffer[SPEED_HANDSHAKE_MAGIC.len()..] == expected_nonce_hex.as_bytes(),
    )
}

async fn read_speed_test_ack(stream: &mut TcpStream, timeout: Duration) -> Result<bool> {
    let mut ack = [0_u8; SPEED_HANDSHAKE_ACK.len()];
    time::timeout(timeout, stream.read_exact(&mut ack))
        .await
        .context("speed-test server acknowledgement timed out")?
        .context("failed to read speed-test server acknowledgement")?;
    Ok(&ack == SPEED_HANDSHAKE_ACK)
}

fn speed_test_nonce_hex(job_id: uuid::Uuid, command_payload_hash: &str) -> String {
    payload_hash(
        format!(
            "vpsman-network-speed-test-v1\n{job_id}\n{}\n",
            command_payload_hash.trim()
        )
        .as_bytes(),
    )
}

/// Budget before writing, including the first and last bytes. A one-chunk
/// transfer can finish at the receiver before the sender gets another turn.
async fn paced_write_limit(
    started: Instant,
    deadline: Instant,
    bytes_sent: u64,
    limit: usize,
    rate_limit_kbps: u32,
) -> usize {
    if rate_limit_kbps == NETWORK_SPEED_TEST_UNLIMITED_RATE_LIMIT_KBPS {
        return limit;
    }
    let bytes_per_sec = u64::from(rate_limit_kbps) * 1_000 / 8;
    // At low rates waiting for a full 16 KiB would exceed a short test.
    // Aim for at most 1% of the shortest (one second) test per wait. At high
    // rates use all accrued credit to avoid capping throughput at timer speed.
    let next = (bytes_per_sec / 100).min(limit as u64);
    let due = Duration::from_secs_f64((bytes_sent + next) as f64 / bytes_per_sec as f64);
    if let Some(wait) = due.checked_sub(started.elapsed()) {
        time::sleep(wait.min(deadline.saturating_duration_since(Instant::now()))).await;
    }
    rate_allowance(started.elapsed(), bytes_sent, bytes_per_sec).min(limit as u64) as usize
}

fn rate_allowance(elapsed: Duration, bytes_sent: u64, bytes_per_sec: u64) -> u64 {
    // Limit the cumulative payload to whole bytes earned since the handshake.
    let allowed = elapsed.as_nanos() * u128::from(bytes_per_sec) / 1_000_000_000;
    (allowed as u64).saturating_sub(bytes_sent)
}

fn speed_chunk_limit(max_bytes: u64, transferred: u64) -> usize {
    if max_bytes == NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES {
        return SPEED_CHUNK_BYTES;
    }
    usize::try_from(
        max_bytes
            .saturating_sub(transferred)
            .min(SPEED_CHUNK_BYTES as u64),
    )
    .unwrap_or(SPEED_CHUNK_BYTES)
}

struct SpeedTestFailure<'a> {
    reason: &'a str,
    message: &'a str,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
struct SpeedThroughputInterval {
    start_ms: f64,
    end_ms: f64,
    bytes: u64,
    throughput_mbps: f64,
}

#[derive(Default)]
struct SpeedIntervalCollector {
    interval_started_at: Duration,
    bytes_at_interval_start: u64,
    last_observed_bytes: u64,
    intervals: Vec<SpeedThroughputInterval>,
}

impl SpeedIntervalCollector {
    fn observe(&mut self, elapsed: Duration, total_bytes: u64) {
        while self.intervals.len() < SPEED_INTERVAL_MAX_SAMPLES {
            let remaining = elapsed.saturating_sub(self.interval_started_at);
            if remaining < SPEED_INTERVAL_TARGET {
                break;
            }
            // Preserve bytes already observed in the open bucket before a gap.
            // Further empty buckets stay zero; newly observed bytes retain the
            // existing attribution to the latest closed one-second bucket.
            let closes_latest_full_bucket = remaining < SPEED_INTERVAL_TARGET * 2;
            let bytes_at_end = if closes_latest_full_bucket {
                total_bytes
            } else {
                self.last_observed_bytes
            };
            self.push_interval(
                self.interval_started_at + SPEED_INTERVAL_TARGET,
                bytes_at_end,
            );
        }
        self.last_observed_bytes = total_bytes;
    }

    fn finish(mut self, elapsed: Duration, total_bytes: u64) -> Vec<SpeedThroughputInterval> {
        self.observe(elapsed, total_bytes);
        let remaining = elapsed.saturating_sub(self.interval_started_at);
        let has_new_bytes = total_bytes > self.bytes_at_interval_start;
        if self.intervals.len() < SPEED_INTERVAL_MAX_SAMPLES
            && !remaining.is_zero()
            && has_new_bytes
        {
            self.push_interval(elapsed, total_bytes);
        }
        self.intervals
    }

    fn push_interval(&mut self, elapsed: Duration, total_bytes: u64) {
        let interval_elapsed = elapsed.saturating_sub(self.interval_started_at);
        if interval_elapsed.is_zero() {
            return;
        }
        let bytes = total_bytes.saturating_sub(self.bytes_at_interval_start);
        self.intervals.push(SpeedThroughputInterval {
            start_ms: self.interval_started_at.as_secs_f64() * 1000.0,
            end_ms: elapsed.as_secs_f64() * 1000.0,
            bytes,
            throughput_mbps: throughput_mbps(bytes, interval_elapsed),
        });
        self.interval_started_at = elapsed;
        self.bytes_at_interval_start = total_bytes;
    }
}

fn throughput_mbps(bytes: u64, elapsed: Duration) -> f64 {
    (bytes as f64 * 8.0) / elapsed.as_secs_f64() / 1_000_000.0
}

fn measured_throughput_mbps(bytes: u64, elapsed: Duration) -> Option<f64> {
    (bytes > 0 && !elapsed.is_zero()).then(|| throughput_mbps(bytes, elapsed))
}

fn speed_transfer_completed(
    requested_duration: Duration,
    max_bytes: u64,
    bytes: u64,
    elapsed: Duration,
) -> bool {
    let byte_limit_reached =
        max_bytes != NETWORK_SPEED_TEST_UNLIMITED_MAX_BYTES && bytes >= max_bytes;
    // Sender/receiver clocks start on opposite sides of the acknowledgement,
    // so allow a small proportional tail without accepting genuinely short
    // transfers as complete.
    let duration_threshold = requested_duration.saturating_sub(requested_duration / 20);
    byte_limit_reached || elapsed >= duration_threshold
}

fn status_output(
    input: NetworkSpeedRoleInput<'_>,
    peer_addr: Option<SocketAddr>,
    bytes: u64,
    elapsed: Duration,
    intervals: Vec<SpeedThroughputInterval>,
    transfer_complete: bool,
    mut failure: Option<SpeedTestFailure<'_>>,
) -> CommandOutput {
    let elapsed_ms = elapsed.as_secs_f64() * 1000.0;
    let throughput = measured_throughput_mbps(bytes, elapsed);
    let success = transfer_complete && throughput.is_some();
    if !success && failure.is_none() {
        failure = Some(if bytes == 0 {
            SpeedTestFailure {
                reason: "no_payload_transferred",
                message: "network speed test completed without transferring payload bytes",
            }
        } else if elapsed.is_zero() {
            SpeedTestFailure {
                reason: "transfer_duration_unavailable",
                message: "network speed test could not measure a positive transfer duration",
            }
        } else {
            SpeedTestFailure {
                reason: "transfer_incomplete",
                message: "network speed test ended before its requested duration or byte limit",
            }
        });
    }
    let has_measurement = throughput.is_some();
    let throughput_min = has_measurement
        .then(|| {
            intervals
                .iter()
                .map(|interval| interval.throughput_mbps)
                .fold(f64::INFINITY, f64::min)
        })
        .filter(|value| value.is_finite());
    let throughput_max = has_measurement
        .then(|| {
            intervals
                .iter()
                .map(|interval| interval.throughput_mbps)
                .fold(f64::NEG_INFINITY, f64::max)
        })
        .filter(|value| value.is_finite());
    let (direction, sender_client_id, receiver_client_id) = speed_test_direction(
        input.server_side,
        &input.plan.left_client_id,
        &input.plan.right_client_id,
    );
    let mut status = serde_json::json!({
        "type": "network_speed_test",
        "probe": "tcp_throughput",
        "role": input.role,
        "plan": input.plan.name,
        "interface": input.plan.interface_name,
        "server_side": side_label(input.server_side),
        "direction": direction,
        "sender_client_id": sender_client_id,
        "receiver_client_id": receiver_client_id,
        "client_id": input.client_id,
        "peer_client_id": input.peer_client_id,
        "server_address": input.server_address,
        "expected_peer_address": input.peer_tunnel_address,
        "port": input.port,
        "peer_socket": peer_addr.map(|addr| addr.to_string()),
        "duration_secs": input.duration.as_secs(),
        "max_bytes": input.max_bytes,
        "rate_limit_kbps": input.rate_limit_kbps,
        "bytes": bytes,
        "elapsed_ms": elapsed_ms,
        "throughput_mbps": throughput,
        "throughput_min_mbps": throughput_min,
        "throughput_max_mbps": throughput_max,
        "throughput_intervals": if has_measurement { intervals } else { Vec::new() },
        "success": success,
    });
    if let Some(failure) = failure {
        if let Some(object) = status.as_object_mut() {
            object.insert(
                "reason".to_string(),
                serde_json::Value::String(failure.reason.to_string()),
            );
            object.insert(
                "message".to_string(),
                serde_json::Value::String(failure.message.to_string()),
            );
        }
    }
    CommandOutput {
        job_id: input.job_id,
        stream: OutputStream::Status,
        data: serde_json::to_vec(&status).unwrap_or_else(|_| b"{}".to_vec()),
        exit_code: Some(if success { 0 } else { 1 }),
        done: true,
    }
}

fn speed_test_direction<'a>(
    server_side: TunnelEndpointSide,
    left_client_id: &'a str,
    right_client_id: &'a str,
) -> (&'static str, &'a str, &'a str) {
    match server_side {
        TunnelEndpointSide::Left => ("right_to_left", right_client_id, left_client_id),
        TunnelEndpointSide::Right => ("left_to_right", left_client_id, right_client_id),
    }
}

fn tunnel_socket_addr(address: &str, port: u16, interface_name: &str) -> Result<SocketAddr> {
    let address = ip_addr(address)?;
    if let IpAddr::V6(ipv6) = address {
        if ipv6.is_unicast_link_local() {
            let interface =
                std::ffi::CString::new(interface_name).context("invalid tunnel interface name")?;
            // A link-local destination is meaningful only on the selected tunnel.
            let index = unsafe { libc::if_nametoindex(interface.as_ptr()) };
            anyhow::ensure!(
                index != 0,
                "tunnel interface {interface_name} was not found"
            );
            return Ok(SocketAddr::V6(SocketAddrV6::new(ipv6, port, 0, index)));
        }
    }
    Ok(SocketAddr::new(address, port))
}

fn ip_addr(address: &str) -> Result<IpAddr> {
    address
        .parse()
        .with_context(|| format!("invalid speed-test IP address {address}"))
}

fn server_tunnel_address(plan: &TunnelPlan, server_side: TunnelEndpointSide) -> &str {
    match server_side {
        TunnelEndpointSide::Left => &plan.left_tunnel_address,
        TunnelEndpointSide::Right => &plan.right_tunnel_address,
    }
}

fn side_label(side: TunnelEndpointSide) -> &'static str {
    match side {
        TunnelEndpointSide::Left => "left",
        TunnelEndpointSide::Right => "right",
    }
}

#[cfg(test)]
#[path = "tests_network_speed.rs"]
mod tests;

#[cfg(test)]
#[path = "tests_network_speed_transport.rs"]
mod transport_tests;
