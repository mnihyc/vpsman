#[path = "transport/api_client.rs"]
mod api_client;
#[path = "runtime/build_info.rs"]
mod build_info;
#[path = "transport/control.rs"]
mod control;
#[path = "runtime/state.rs"]
mod state;

use std::{
    collections::HashMap,
    net::SocketAddr,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as StdMutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{anyhow, Context, Result};
use clap::Parser;
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, watch, OwnedSemaphorePermit, Semaphore},
    task::JoinSet,
    time,
};
use tracing::{debug, info, warn};
use tracing_subscriber::fmt::writer::MakeWriterExt;
use vpsman_common::{
    decode_json, decode_noise_key_hex, encode_json, read_secret_file_ref, AgentHello,
    AgentRuntimeConfigReloadRequest, AgentSessionDisconnect, AgentUpdateVerificationRequest,
    AgentUpdateVerificationResult, CommandResume, Frame, GatewayAgentHelloIngest,
    GatewayAgentUpdateVerificationIngest, GatewayCommandOutputIngest,
    GatewayRuntimeConfigReloadRequest, GatewaySessionLifecycleIngest, GatewayTelemetryIngest,
    GatewayTerminalOutputIngest, JobAck, JobCancelAck, MessageKind, NoiseFrameStream,
    SequencedCommandOutput, ServerHello, SuiteConfig, TelemetryEnvelope, TerminalControlAck,
};

use crate::{
    api_client::{
        GatewayControlClient, GatewayForwardConfig, GatewayHttpTimeouts, GatewaySpoolConfig,
        DEFAULT_COMMAND_OUTPUT_EVENT_TTL_SECS, DEFAULT_TELEMETRY_IN_FLIGHT,
    },
    control::{normalize_expired_dispatch_fence, run_control_listener},
    state::{
        cancel_ack_result, finish_pending_command_response, GatewayClientDispatchFenceState,
        GatewaySession, GatewaySessionCloseRequest, GatewaySessionMessage, GatewayState,
        PendingCommand, SESSION_COMMAND_QUEUE_CAPACITY,
    },
};

const MAX_AGENT_CONNECTIONS: usize = 4096;

#[derive(Clone, Debug, Parser)]
#[command(name = "vpsman-gateway", about = "TCP gateway for VPS agents")]
pub(crate) struct Args {
    #[arg(
        long,
        env = "VPSMAN_SUITE_CONFIG",
        default_value = "config/vpsman.toml"
    )]
    suite_config: PathBuf,
    #[arg(long, env = "VPSMAN_GATEWAY_BIND", default_value = "127.0.0.1:9443")]
    bind: String,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_CONTROL_BIND",
        default_value = "unix:./runtime/gateway-control.sock"
    )]
    control_bind: String,
    #[arg(long, env = "VPSMAN_GATEWAY_PRIVATE_KEY_HEX")]
    private_key_hex: Option<String>,
    #[arg(long, env = "VPSMAN_GATEWAY_EXPECT_CLIENT_PUBLIC_KEY_HEX")]
    expect_client_public_key_hex: Option<String>,
    #[arg(long, env = "VPSMAN_API_URL")]
    api_url: Option<String>,
    #[arg(long, env = "VPSMAN_INTERNAL_TOKEN")]
    internal_token: Option<String>,
    #[arg(long, env = "VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX")]
    privilege_verifier_key_hex: Option<String>,
    #[arg(long, env = "VPSMAN_GATEWAY_ID", default_value = "local-dev-gateway")]
    gateway_id: String,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_RECONNECT_GRACE_SECS",
        default_value_t = 60
    )]
    reconnect_grace_secs: u64,
    #[arg(long, env = "VPSMAN_INTERNAL_HTTP_CONNECT_SECS", default_value_t = 10)]
    internal_http_connect_secs: u64,
    #[arg(long, env = "VPSMAN_INTERNAL_HTTP_WRITE_SECS", default_value_t = 10)]
    internal_http_write_secs: u64,
    #[arg(long, env = "VPSMAN_INTERNAL_HTTP_READ_SECS", default_value_t = 15)]
    internal_http_read_secs: u64,
    #[arg(long, env = "VPSMAN_EVENT_POST_SECS", default_value_t = 15)]
    event_post_secs: u64,
    #[arg(long, env = "VPSMAN_DISPATCH_ACK_SECS", default_value_t = 30)]
    dispatch_ack_secs: u64,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_SPOOL_DIR",
        default_value = "./runtime/gateway-spool"
    )]
    spool_dir: PathBuf,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_SPOOL_RAM_MAX_BYTES",
        default_value_t = 1024 * 1024 * 1024
    )]
    spool_ram_max_bytes: u64,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_SPOOL_DISK_MAX_BYTES",
        default_value_t = 4 * 1024 * 1024 * 1024
    )]
    spool_disk_max_bytes: u64,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_SPOOL_SHUTDOWN_FLUSH_SECS",
        default_value_t = 30
    )]
    spool_shutdown_flush_secs: u64,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_COMMAND_OUTPUT_EVENT_TTL_SECS",
        default_value_t = DEFAULT_COMMAND_OUTPUT_EVENT_TTL_SECS
    )]
    command_output_event_ttl_secs: u64,
    #[arg(
        long,
        env = "VPSMAN_GATEWAY_TELEMETRY_IN_FLIGHT",
        default_value_t = DEFAULT_TELEMETRY_IN_FLIGHT,
        value_parser = parse_gateway_telemetry_in_flight
    )]
    telemetry_in_flight: usize,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct GatewayRuntimeConfig {
    reconnect_grace_secs: u64,
    dispatch_ack_secs: u64,
    http_timeouts: GatewayHttpTimeouts,
    forward_config: GatewayForwardConfig,
}

impl GatewayRuntimeConfig {
    fn from_args(args: &Args) -> Self {
        Self {
            reconnect_grace_secs: args.reconnect_grace_secs.clamp(1, 3600),
            dispatch_ack_secs: args.dispatch_ack_secs.clamp(1, 3600),
            http_timeouts: args.gateway_http_timeouts(),
            forward_config: args.gateway_forward_config(),
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let log_writer = std::io::stderr
        .with_max_level(tracing::Level::WARN)
        .or_else(std::io::stdout.with_min_level(tracing::Level::INFO));
    tracing_subscriber::fmt()
        .with_writer(log_writer)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "warn,vpsman_gateway=info".into()),
        )
        .init();

    let mut args = Args::parse();
    let base_args = args.clone();
    let suite_config =
        SuiteConfig::load_optional(&args.suite_config).map_err(anyhow::Error::msg)?;
    args.apply_suite_config(&suite_config)
        .map_err(anyhow::Error::msg)?;
    info!(
        version = build_info::release_version(),
        server_build_number = build_info::server_build_number(),
        "gateway build metadata"
    );
    args.internal_token = Some(required_internal_token(args.internal_token.as_deref())?);
    validate_gateway_runtime_mode(&args)?;
    let runtime_config = GatewayRuntimeConfig::from_args(&args);
    let api_client = GatewayControlClient::new_with_spool(
        args.api_url.clone(),
        args.internal_token.clone(),
        runtime_config.http_timeouts,
        args.gateway_spool_config(),
        runtime_config.forward_config,
        args.telemetry_in_flight,
    );
    let mut forward_consumers_task = api_client.start_forward_consumers();
    let state = GatewayState {
        forward_metrics: api_client.forward_metrics(),
        ..GatewayState::default()
    };
    state.set_runtime_timing(
        runtime_config.reconnect_grace_secs,
        runtime_config.dispatch_ack_secs,
    );
    let mut runtime_config_task = spawn_gateway_runtime_config_reloader(
        base_args,
        runtime_config,
        state.clone(),
        api_client.clone(),
    );
    let mut enqueue_cleanup_task = spawn_gateway_command_enqueue_cleanup(state.clone());
    let critical_failure_state = state.clone();
    api_client.set_critical_failure_handler(move |client_id, reason| {
        let state = critical_failure_state.clone();
        async move {
            request_agent_disconnect(&state, &client_id, reason).await;
        }
    });
    let session_rejection_state = state.clone();
    api_client.set_session_rejection_handler(move |client_id, gateway_session_id| {
        let state = session_rejection_state.clone();
        async move {
            if invalidate_agent_session_if_current(
                &state,
                &client_id,
                gateway_session_id,
                "gateway_session_not_active",
            )
            .await
            {
                warn!(
                    client_id,
                    %gateway_session_id,
                    "API rejected the current gateway session; terminating its transport"
                );
            } else {
                debug!(
                    client_id,
                    %gateway_session_id,
                    "ignored API rejection for a superseded gateway session"
                );
            }
        }
    });
    let telemetry_route_refresh_state = state.clone();
    api_client.set_telemetry_route_refresh_handler(
        move |client_id, gateway_session_id, observed_owner| {
            let state = telemetry_route_refresh_state.clone();
            async move {
                refresh_client_route_after_committed_telemetry(
                    &state,
                    &client_id,
                    gateway_session_id,
                    Some(observed_owner),
                )
                .await;
            }
        },
    );
    let agent_args = args.clone();
    let agent_state = state.clone();
    let agent_api_client = api_client.clone();
    let control_args = args.clone();
    let control_state = state.clone();
    let shutdown_flush = args.gateway_spool_config().shutdown_flush;
    let (listener_shutdown, listener_shutdown_rx) = watch::channel(false);
    let mut agent_listener = Box::pin(run_agent_listener(
        agent_args,
        agent_state,
        agent_api_client,
        listener_shutdown_rx.clone(),
    ));
    let mut control_listener = Box::pin(run_control_listener(
        control_args,
        control_state,
        listener_shutdown_rx,
    ));

    enum GatewayRuntimeExit {
        Shutdown,
        AgentListener(Result<()>),
        ControlListener(Result<()>),
        ForwardConsumers(std::result::Result<(), tokio::task::JoinError>),
        RuntimeConfig(std::result::Result<(), tokio::task::JoinError>),
        EnqueueCleanup(std::result::Result<(), tokio::task::JoinError>),
    }

    let exit = tokio::select! {
        result = agent_listener.as_mut() => GatewayRuntimeExit::AgentListener(result),
        result = control_listener.as_mut() => GatewayRuntimeExit::ControlListener(result),
        result = &mut forward_consumers_task => GatewayRuntimeExit::ForwardConsumers(result),
        result = &mut runtime_config_task => GatewayRuntimeExit::RuntimeConfig(result),
        result = &mut enqueue_cleanup_task => GatewayRuntimeExit::EnqueueCleanup(result),
        _ = shutdown_signal() => GatewayRuntimeExit::Shutdown,
    };
    let agent_listener_completed = matches!(&exit, GatewayRuntimeExit::AgentListener(_));
    let control_listener_completed = matches!(&exit, GatewayRuntimeExit::ControlListener(_));
    let forward_consumers_completed = matches!(&exit, GatewayRuntimeExit::ForwardConsumers(_));
    let runtime_config_completed = matches!(&exit, GatewayRuntimeExit::RuntimeConfig(_));
    let enqueue_cleanup_completed = matches!(&exit, GatewayRuntimeExit::EnqueueCleanup(_));
    let mut runtime_error = match exit {
        GatewayRuntimeExit::Shutdown => None,
        GatewayRuntimeExit::AgentListener(result) => {
            Some(listener_stopped("gateway agent listener", result))
        }
        GatewayRuntimeExit::ControlListener(result) => {
            Some(listener_stopped("gateway control listener", result))
        }
        GatewayRuntimeExit::ForwardConsumers(result) => {
            Some(background_task_stopped("gateway forward consumers", result))
        }
        GatewayRuntimeExit::RuntimeConfig(result) => Some(background_task_stopped(
            "gateway runtime config reload",
            result,
        )),
        GatewayRuntimeExit::EnqueueCleanup(result) => Some(background_task_stopped(
            "gateway command enqueue cleanup",
            result,
        )),
    };

    // Stop every producer first. Agent connection owners finalize and enqueue
    // their exact session-ended event before either listener reports drained.
    let _ = listener_shutdown.send(true);
    request_all_agent_disconnects(&state, "gateway_shutdown").await;
    if !agent_listener_completed {
        if let Err(error) = agent_listener.as_mut().await {
            record_runtime_error(
                &mut runtime_error,
                error.context("gateway agent listener drain"),
            );
        }
    }
    if !control_listener_completed {
        if let Err(error) = control_listener.as_mut().await {
            record_runtime_error(
                &mut runtime_error,
                error.context("gateway control listener drain"),
            );
        }
    }

    // No connection finalizer can enqueue after both listener-owned JoinSets
    // are empty. Only now close replay acceptance and flush forwarding.
    api_client.shutdown_flush(shutdown_flush).await;
    if !forward_consumers_completed {
        if let Err(error) = (&mut forward_consumers_task).await {
            record_runtime_error(
                &mut runtime_error,
                anyhow!(error).context("gateway forward consumer shutdown"),
            );
        }
    }
    if !runtime_config_completed {
        runtime_config_task.abort();
        let _ = (&mut runtime_config_task).await;
    }
    if !enqueue_cleanup_completed {
        enqueue_cleanup_task.abort();
        let _ = (&mut enqueue_cleanup_task).await;
    }

    match runtime_error {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

impl Args {
    fn apply_suite_config(&mut self, config: &SuiteConfig) -> std::result::Result<(), String> {
        apply_string_default(
            &mut self.bind,
            "VPSMAN_GATEWAY_BIND",
            config.gateway.bind.as_deref(),
        );
        apply_string_default(
            &mut self.control_bind,
            "VPSMAN_GATEWAY_CONTROL_BIND",
            config.gateway.control_bind.as_deref(),
        );
        apply_opt_string(
            &mut self.expect_client_public_key_hex,
            "VPSMAN_GATEWAY_EXPECT_CLIENT_PUBLIC_KEY_HEX",
            config.gateway.expect_client_public_key_hex.as_deref(),
        );
        apply_opt_string(
            &mut self.api_url,
            "VPSMAN_API_URL",
            config.gateway.api_url.as_deref(),
        );
        apply_string_default(
            &mut self.gateway_id,
            "VPSMAN_GATEWAY_ID",
            config.gateway.gateway_id.as_deref(),
        );
        apply_usize_default(
            &mut self.telemetry_in_flight,
            "VPSMAN_GATEWAY_TELEMETRY_IN_FLIGHT",
            config.capacity.gateway_telemetry_in_flight,
        );
        self.apply_runtime_suite_config(config);
        if self.internal_token.is_none() && env_absent("VPSMAN_INTERNAL_TOKEN") {
            self.internal_token =
                read_secret_file_ref(config.secrets.internal_token_file.as_deref())?;
        }
        if self.private_key_hex.is_none() && env_absent("VPSMAN_GATEWAY_PRIVATE_KEY_HEX") {
            self.private_key_hex =
                read_secret_file_ref(config.secrets.gateway_private_key_file.as_deref())?;
        }
        if self.privilege_verifier_key_hex.is_none()
            && env_absent("VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX")
        {
            self.privilege_verifier_key_hex =
                read_secret_file_ref(config.secrets.privilege_verifier_key_file.as_deref())?;
        }
        Ok(())
    }

    fn apply_runtime_suite_config(&mut self, config: &SuiteConfig) {
        if env_absent("VPSMAN_GATEWAY_RECONNECT_GRACE_SECS") {
            if let Some(value) = config.gateway.reconnect_grace_secs {
                self.reconnect_grace_secs = value;
            }
        }
        apply_u64_default(
            &mut self.internal_http_connect_secs,
            "VPSMAN_INTERNAL_HTTP_CONNECT_SECS",
            config.timeout.internal_http_connect_secs,
        );
        apply_u64_default(
            &mut self.internal_http_write_secs,
            "VPSMAN_INTERNAL_HTTP_WRITE_SECS",
            config.timeout.internal_http_write_secs,
        );
        apply_u64_default(
            &mut self.internal_http_read_secs,
            "VPSMAN_INTERNAL_HTTP_READ_SECS",
            config.timeout.internal_http_read_secs,
        );
        apply_u64_default(
            &mut self.event_post_secs,
            "VPSMAN_EVENT_POST_SECS",
            config.timeout.event_post_secs,
        );
        apply_u64_default(
            &mut self.dispatch_ack_secs,
            "VPSMAN_DISPATCH_ACK_SECS",
            config.timeout.dispatch_ack_secs,
        );
        apply_path_default(
            &mut self.spool_dir,
            "VPSMAN_GATEWAY_SPOOL_DIR",
            config.gateway.spool_dir.as_deref(),
        );
        apply_u64_default(
            &mut self.spool_ram_max_bytes,
            "VPSMAN_GATEWAY_SPOOL_RAM_MAX_BYTES",
            config.gateway.spool_ram_max_bytes,
        );
        apply_u64_default(
            &mut self.spool_disk_max_bytes,
            "VPSMAN_GATEWAY_SPOOL_DISK_MAX_BYTES",
            config.gateway.spool_disk_max_bytes,
        );
        apply_u64_default(
            &mut self.spool_shutdown_flush_secs,
            "VPSMAN_GATEWAY_SPOOL_SHUTDOWN_FLUSH_SECS",
            config.gateway.spool_shutdown_flush_secs,
        );
        apply_u64_default(
            &mut self.command_output_event_ttl_secs,
            "VPSMAN_GATEWAY_COMMAND_OUTPUT_EVENT_TTL_SECS",
            config.gateway.command_output_event_ttl_secs,
        );
    }

    fn gateway_http_timeouts(&self) -> GatewayHttpTimeouts {
        GatewayHttpTimeouts {
            connect: Duration::from_secs(self.internal_http_connect_secs.clamp(1, 300)),
            write: Duration::from_secs(self.internal_http_write_secs.clamp(1, 300)),
            read: Duration::from_secs(self.internal_http_read_secs.clamp(1, 3600)),
            event_post: Duration::from_secs(self.event_post_secs.clamp(1, 3600)),
        }
    }

    fn gateway_spool_config(&self) -> GatewaySpoolConfig {
        GatewaySpoolConfig::enabled(
            self.spool_dir.clone(),
            self.spool_ram_max_bytes,
            self.spool_disk_max_bytes,
            self.spool_shutdown_flush_secs,
        )
    }

    fn gateway_forward_config(&self) -> GatewayForwardConfig {
        GatewayForwardConfig::new(self.command_output_event_ttl_secs)
    }
}

fn load_gateway_runtime_config(base_args: &Args) -> Result<GatewayRuntimeConfig> {
    let mut args = base_args.clone();
    let suite_config =
        SuiteConfig::load_optional(&args.suite_config).map_err(anyhow::Error::msg)?;
    args.apply_runtime_suite_config(&suite_config);
    Ok(GatewayRuntimeConfig::from_args(&args))
}

fn spawn_gateway_runtime_config_reloader(
    base_args: Args,
    mut current: GatewayRuntimeConfig,
    state: GatewayState,
    api_client: GatewayControlClient,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = time::interval(Duration::from_secs(5));
        loop {
            ticker.tick().await;
            match load_gateway_runtime_config(&base_args) {
                Ok(next) if next != current => {
                    state.set_runtime_timing(next.reconnect_grace_secs, next.dispatch_ack_secs);
                    api_client.set_timeouts(next.http_timeouts);
                    api_client.set_forward_config(next.forward_config);
                    current = next;
                    info!(
                        reconnect_grace_secs = next.reconnect_grace_secs,
                        dispatch_ack_secs = next.dispatch_ack_secs,
                        internal_http_connect_secs = next.http_timeouts.connect.as_secs(),
                        internal_http_write_secs = next.http_timeouts.write.as_secs(),
                        internal_http_read_secs = next.http_timeouts.read.as_secs(),
                        event_post_secs = next.http_timeouts.event_post.as_secs(),
                        command_output_event_ttl_secs =
                            next.forward_config.command_output_event_ttl_secs,
                        "gateway runtime suite config hot-reloaded"
                    );
                }
                Ok(_) => {}
                Err(error) => warn!(
                    %error,
                    "failed to hot-reload gateway runtime suite config; keeping current runtime config"
                ),
            }
        }
    })
}

fn spawn_gateway_command_enqueue_cleanup(state: GatewayState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = time::interval(Duration::from_secs(60));
        ticker.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
        // `interval`'s first tick is immediate; cleanup cadence starts after a
        // full interval so startup does not perform a redundant empty scan.
        ticker.tick().await;
        loop {
            ticker.tick().await;
            let removed = state
                .prune_expired_command_enqueues(std::time::Instant::now())
                .await;
            if removed > 0 {
                debug!(removed, "pruned expired gateway command enqueue markers");
            }
        }
    })
}

fn background_task_stopped(
    name: &str,
    result: std::result::Result<(), tokio::task::JoinError>,
) -> anyhow::Error {
    match result {
        Ok(()) => anyhow!("{name} task exited unexpectedly"),
        Err(error) => anyhow!("{name} task failed: {error}"),
    }
}

fn listener_stopped(name: &str, result: Result<()>) -> anyhow::Error {
    match result {
        Ok(()) => anyhow!("{name} stopped unexpectedly"),
        Err(error) => error.context(format!("{name} failed")),
    }
}

fn record_runtime_error(slot: &mut Option<anyhow::Error>, error: anyhow::Error) {
    if slot.is_none() {
        *slot = Some(error);
    }
}

fn env_absent(name: &str) -> bool {
    std::env::var_os(name).is_none()
}

fn parse_gateway_telemetry_in_flight(value: &str) -> std::result::Result<usize, String> {
    let parsed = value
        .parse::<usize>()
        .map_err(|_| "gateway telemetry in-flight limit must be an integer".to_string())?;
    if !(1..=512).contains(&parsed) {
        return Err("gateway telemetry in-flight limit must be between 1 and 512".to_string());
    }
    Ok(parsed)
}

fn apply_opt_string(target: &mut Option<String>, env_name: &str, value: Option<&str>) {
    if target.is_none() && env_absent(env_name) {
        if let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) {
            *target = Some(value.to_string());
        }
    }
}

fn apply_string_default(target: &mut String, env_name: &str, value: Option<&str>) {
    if env_absent(env_name) {
        if let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) {
            *target = value.to_string();
        }
    }
}

fn apply_path_default(target: &mut PathBuf, env_name: &str, value: Option<&str>) {
    if env_absent(env_name) {
        if let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) {
            *target = PathBuf::from(value);
        }
    }
}

fn apply_u64_default(target: &mut u64, env_name: &str, value: Option<u64>) {
    if env_absent(env_name) {
        if let Some(value) = value {
            *target = value;
        }
    }
}

fn apply_usize_default(target: &mut usize, env_name: &str, value: Option<usize>) {
    if env_absent(env_name) {
        if let Some(value) = value {
            *target = value;
        }
    }
}

fn required_internal_token(value: Option<&str>) -> Result<String> {
    let token = value
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .context("VPSMAN_INTERNAL_TOKEN is required")?;
    anyhow::ensure!(
        token.len() >= 32,
        "VPSMAN_INTERNAL_TOKEN must be at least 32 characters"
    );
    anyhow::ensure!(
        !matches!(
            token,
            "change-me"
                | "change-me-internal-token"
                | "dev-internal-token-change-me-32chars"
                | "replace-with-random-token-at-least-32-chars"
        ),
        "VPSMAN_INTERNAL_TOKEN must be changed from the deployment template placeholder"
    );
    Ok(token.to_string())
}

fn validate_gateway_runtime_mode(args: &Args) -> Result<()> {
    let private_key = args
        .private_key_hex
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .context("VPSMAN_GATEWAY_PRIVATE_KEY_HEX is required")?;
    let private_key_bytes =
        hex::decode(private_key).context("VPSMAN_GATEWAY_PRIVATE_KEY_HEX must be hex")?;
    anyhow::ensure!(
        private_key_bytes.len() == 32,
        "VPSMAN_GATEWAY_PRIVATE_KEY_HEX must be a 32-byte hex key"
    );

    let verifier_key = args
        .privilege_verifier_key_hex
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if verifier_key.is_none() {
        anyhow::bail!("VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX is required");
    }
    if let Some(verifier_key) = verifier_key {
        let bytes =
            hex::decode(verifier_key).context("VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX must be hex")?;
        anyhow::ensure!(
            bytes.len() == 32,
            "VPSMAN_PRIVILEGE_VERIFIER_KEY_HEX must be a 32-byte hex key"
        );
    }
    let api_url = args
        .api_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .context("VPSMAN_API_URL is required")?;
    anyhow::ensure!(
        api_url.starts_with("http://"),
        "VPSMAN_API_URL must use http://; gateway internal API forwarding is intentionally plaintext for localhost/private-network deployments"
    );
    Ok(())
}

async fn run_agent_listener(
    args: Args,
    state: GatewayState,
    api_client: GatewayControlClient,
    mut shutdown: watch::Receiver<bool>,
) -> Result<()> {
    let listener = TcpListener::bind(&args.bind)
        .await
        .with_context(|| format!("failed to bind gateway on {}", args.bind))?;
    info!(bind = %args.bind, "gateway listening");
    let connection_permits = Arc::new(Semaphore::new(MAX_AGENT_CONNECTIONS));
    let mut connections = JoinSet::new();
    let (connection_shutdown, connection_shutdown_rx) = watch::channel(false);
    let mut listener_error = None;

    loop {
        let accepted = tokio::select! {
            biased;
            _ = wait_for_gateway_shutdown(&mut shutdown) => break,
            accepted = listener.accept() => accepted,
            completed = connections.join_next(), if !connections.is_empty() => {
                if let Some(Err(error)) = completed {
                    warn!(%error, "agent connection consumer failed after exact session finalization");
                }
                continue;
            }
        };
        let (stream, peer) = match accepted {
            Ok(accepted) => accepted,
            Err(error) => {
                listener_error = Some(error);
                break;
            }
        };
        let peer = canonicalize_peer_addr(peer);
        let Some(permit) =
            try_acquire_agent_connection_permit(&connection_permits, &api_client, peer)
        else {
            continue;
        };
        info!(%peer, "accepted agent connection");
        let args = args.clone();
        let state = state.clone();
        let api_client = api_client.clone();
        let ownership = Arc::new(AgentConnectionOwnership::new(peer));
        let mut connection_shutdown = connection_shutdown_rx.clone();
        connections.spawn(async move {
            let _permit = permit;
            let gateway_id = args.gateway_id.clone();
            let mut agent = tokio::spawn(handle_agent(
                stream,
                peer,
                args,
                state.clone(),
                api_client.clone(),
                ownership.clone(),
            ));
            let (result, reason) = tokio::select! {
                biased;
                joined = &mut agent => match joined {
                    Ok(result) => {
                        let reason = result.as_ref().err().map(session_end_reason);
                        (Some(result), reason)
                    }
                    Err(error) => {
                        warn!(%peer, %error, "agent session consumer stopped unexpectedly");
                        (
                            None,
                            Some("agent_session_consumer_stopped_unexpectedly".to_string()),
                        )
                    }
                },
                _ = wait_for_gateway_shutdown(&mut connection_shutdown) => {
                    agent.abort();
                    let _ = agent.await;
                    (None, Some("gateway_shutdown".to_string()))
                }
            };
            ownership
                .finalize(&state, &api_client, &gateway_id, reason)
                .await;
            if let Some(Err(error)) = result {
                warn!(%peer, %error, "agent session ended with error");
            }
        });
    }
    drop(listener);
    let _ = connection_shutdown.send(true);
    while let Some(completed) = connections.join_next().await {
        if let Err(error) = completed {
            warn!(%error, "agent connection owner failed during shutdown drain");
        }
    }
    match listener_error {
        Some(error) => Err(error).context("gateway agent listener failed"),
        None => Ok(()),
    }
}

fn gateway_shutdown_requested(shutdown: &watch::Receiver<bool>) -> bool {
    *shutdown.borrow() || shutdown.has_changed().is_err()
}

async fn wait_for_gateway_shutdown(shutdown: &mut watch::Receiver<bool>) {
    while !gateway_shutdown_requested(shutdown) {
        if shutdown.changed().await.is_err() {
            return;
        }
    }
}

struct AgentConnectionIdentity {
    client_id: Option<String>,
    noise_public_key_hex: Option<String>,
}

struct AgentConnectionOwnership {
    session_id: uuid::Uuid,
    remote_ip: String,
    identity: StdMutex<AgentConnectionIdentity>,
    finalized: AtomicBool,
}

impl AgentConnectionOwnership {
    fn new(peer: SocketAddr) -> Self {
        Self {
            session_id: uuid::Uuid::new_v4(),
            remote_ip: peer.ip().to_string(),
            identity: StdMutex::new(AgentConnectionIdentity {
                client_id: None,
                noise_public_key_hex: None,
            }),
            finalized: AtomicBool::new(false),
        }
    }

    fn set_noise_public_key(&self, value: Option<String>) {
        if let Ok(mut identity) = self.identity.lock() {
            identity.noise_public_key_hex = value;
        }
    }

    fn set_client_id(&self, value: String) {
        if let Ok(mut identity) = self.identity.lock() {
            identity.client_id = Some(value);
        }
    }

    async fn finalize(
        &self,
        state: &GatewayState,
        control: &GatewayControlClient,
        gateway_id: &str,
        reason: Option<String>,
    ) {
        if self.finalized.swap(true, Ordering::AcqRel) {
            return;
        }
        let (client_id, noise_public_key_hex) = self
            .identity
            .lock()
            .map(|identity| {
                (
                    identity.client_id.clone(),
                    identity.noise_public_key_hex.clone(),
                )
            })
            .unwrap_or_default();
        let Some(client_id) = client_id else {
            return;
        };
        if unregister_session_if_current(state, &client_id, self.session_id).await {
            state
                .disconnected_at
                .write()
                .await
                .insert(client_id.clone(), std::time::Instant::now());
        }
        let end_event = GatewaySessionLifecycleIngest {
            gateway_id: gateway_id.to_string(),
            client_id: client_id.clone(),
            session_id: self.session_id,
            noise_public_key_hex,
            agent_version: None,
            remote_ip: Some(self.remote_ip.clone()),
            reason,
        };
        control
            .post(&client_id, "/internal/v1/gateway/session-ended", &end_event)
            .await
            .unwrap_or_else(|error| {
                warn!(
                    %error,
                    client_id,
                    "failed to enqueue gateway session-ended event"
                )
            });
    }
}

fn canonicalize_peer_addr(peer: SocketAddr) -> SocketAddr {
    match peer {
        SocketAddr::V6(peer_v6) => peer_v6
            .ip()
            .to_ipv4_mapped()
            .map_or(peer, |ip| SocketAddr::new(ip.into(), peer_v6.port())),
        SocketAddr::V4(_) => peer,
    }
}

fn try_acquire_agent_connection_permit(
    connection_permits: &Arc<Semaphore>,
    api_client: &GatewayControlClient,
    peer: SocketAddr,
) -> Option<OwnedSemaphorePermit> {
    match connection_permits.clone().try_acquire_owned() {
        Ok(permit) => Some(permit),
        Err(_) => {
            api_client
                .forward_metrics()
                .record_rejected_agent_connection();
            warn!(
                %peer,
                max_agent_connections = MAX_AGENT_CONNECTIONS,
                "rejected agent connection because gateway admission is full"
            );
            None
        }
    }
}

async fn handle_agent(
    stream: TcpStream,
    peer: SocketAddr,
    args: Args,
    state: GatewayState,
    control: GatewayControlClient,
    ownership: Arc<AgentConnectionOwnership>,
) -> Result<()> {
    let mut stream = accept_noise_stream(stream, &args).await?;
    let noise_public_key_hex = stream.remote_static().map(hex::encode);
    ownership.set_noise_public_key(noise_public_key_hex.clone());
    let remote_ip = peer.ip().to_string();
    let session_id = ownership.session_id;
    let mut client_id = None::<String>;
    let mut process_incarnation_id = None::<uuid::Uuid>;
    let (command_tx, mut command_rx) =
        mpsc::channel::<GatewaySessionMessage>(SESSION_COMMAND_QUEUE_CAPACITY);
    let (close_tx, mut close_rx) = watch::channel(None::<GatewaySessionCloseRequest>);
    let mut outbound_seq = 2_u64;
    let mut pending_commands = HashMap::<uuid::Uuid, PendingCommand>::new();
    let mut pending_cancels = HashMap::new();
    let mut pending_terminal_controls = HashMap::<
        uuid::Uuid,
        (
            vpsman_common::TerminalControlRequest,
            tokio::sync::oneshot::Sender<TerminalControlAck>,
        ),
    >::new();
    let mut lifecycle_disconnect_reason = None::<String>;
    let lifecycle_close_deadline = time::sleep(Duration::from_secs(0));
    tokio::pin!(lifecycle_close_deadline);

    let result: Result<()> = loop {
        pending_terminal_controls.retain(|_, (_, response)| !response.is_closed());
        tokio::select! {
            biased;
            changed = close_rx.changed(), if client_id.is_some() && lifecycle_disconnect_reason.is_none() => {
                if changed.is_err() {
                    break Err(anyhow!("agent_session_close_channel_dropped"));
                }
                let request = close_rx
                    .borrow()
                    .clone()
                    .unwrap_or_else(|| GatewaySessionCloseRequest::Graceful(
                        "gateway_requested_disconnect".to_string()
                    ));
                let reason = match request {
                    GatewaySessionCloseRequest::Immediate(reason) => {
                        break Err(anyhow!("agent_session_invalidated:{reason}"));
                    }
                    GatewaySessionCloseRequest::Graceful(reason) => reason,
                };
                let frame = AgentSessionDisconnect {
                    reason: reason.clone(),
                };
                if let Err(error) = write_json_frame(
                    &mut stream,
                    MessageKind::AgentSessionDisconnect,
                    0,
                    outbound_seq,
                    &frame,
                )
                .await
                {
                    break Err(error);
                }
                outbound_seq += 1;
                lifecycle_disconnect_reason = Some(reason);
                lifecycle_close_deadline
                    .as_mut()
                    .reset(time::Instant::now() + Duration::from_secs(2));
            }
            _ = &mut lifecycle_close_deadline, if lifecycle_disconnect_reason.is_some() => {
                let reason = lifecycle_disconnect_reason
                    .take()
                    .unwrap_or_else(|| "gateway_requested_disconnect".to_string());
                break Err(anyhow!("agent_session_closed_by_gateway:{reason}"));
            }
            frame = stream.read_frame() => {
                let frame = match frame {
                    Ok(frame) => frame,
                    Err(error) => break Err(error.into()),
                };
                let context = AgentFrameContext {
                    args: &args,
                    state: &state,
                    control: &control,
                    noise_public_key_hex: noise_public_key_hex.clone(),
                    remote_ip: &remote_ip,
                    session_id,
                    command_tx: &command_tx,
                    close_tx: &close_tx,
                    ownership: &ownership,
                };
                if let Err(error) =
                    handle_agent_frame(
                        &mut stream,
                        context,
                        &mut client_id,
                        &mut process_incarnation_id,
                        &mut pending_commands,
                        &mut pending_cancels,
                        &mut pending_terminal_controls,
                        &mut outbound_seq,
                        frame,
                    ).await
                {
                    break Err(error);
                }
            }
            message = command_rx.recv(), if client_id.is_some() && lifecycle_disconnect_reason.is_none() => {
                let Some(message) = message else {
                    continue;
                };
                let client_id = client_id.clone().unwrap_or_default();
                match message {
                    GatewaySessionMessage::Command(command) => {
                        let job_id = command.request.job_id;
                        let command_version = command.request.command_version;
                        if let Err(error) = write_json_frame(
                            &mut stream,
                            MessageKind::Command,
                            1,
                            outbound_seq,
                            &command.request,
                        )
                        .await
                        {
                            break Err(error);
                        }
                        outbound_seq += 1;
                        pending_commands.insert(job_id, PendingCommand {
                            client_id,
                            job_id,
                            command_version,
                            payload_hash: command.payload_hash.clone(),
                            ack: None,
                            outputs: Vec::new(),
                            response: Some(command.response),
                        });
                    }
                    GatewaySessionMessage::Cancel(cancel) => {
                        let job_id = cancel.request.job_id;
                        if let Err(error) = write_json_frame(
                            &mut stream,
                            MessageKind::CommandCancel,
                            1,
                            outbound_seq,
                            &cancel.request,
                        )
                        .await
                        {
                            break Err(error);
                        }
                        outbound_seq += 1;
                        pending_cancels.insert(job_id, cancel.response);
                    }
                    GatewaySessionMessage::TerminalControl(control) => {
                        let request_id = control.request.request_id;
                        if pending_terminal_controls.contains_key(&request_id) {
                            let _ = control.response.send(TerminalControlAck {
                                request_id,
                                session_id: control.request.session_id,
                                action: control.request.action.kind().to_string(),
                                accepted: false,
                                status: "rejected".to_string(),
                                message: "terminal_control_request_id_pending".to_string(),
                                input_seq: None,
                                written_bytes: None,
                                cols: None,
                                rows: None,
                            });
                            continue;
                        }
                        if let Err(error) = write_json_frame(
                            &mut stream,
                            MessageKind::TerminalControl,
                            3,
                            outbound_seq,
                            &control.request,
                        )
                        .await
                        {
                            break Err(error);
                        }
                        outbound_seq += 1;
                        pending_terminal_controls.insert(
                            request_id,
                            (control.request, control.response),
                        );
                    }
                }
            }
        }
    };

    result
}

async fn request_agent_disconnect(state: &GatewayState, client_id: &str, reason: &str) {
    if !close_agent_session_now(state, client_id, reason).await {
        warn!(
            client_id,
            reason, "critical gateway forwarding failure had no active agent session to close"
        );
    }
}

async fn request_all_agent_disconnects(state: &GatewayState, reason: &str) {
    let client_ids = state
        .sessions
        .read()
        .await
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    for client_id in client_ids {
        request_agent_disconnect(state, &client_id, reason).await;
    }
}

async fn register_session_after_accepted_hello(
    state: &GatewayState,
    client_id: &str,
    session: GatewaySession,
    observed_fence: Option<crate::state::GatewayClientDispatchFence>,
) -> bool {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.write().await;
    let mut fences = state.client_dispatch_fences.write().await;
    normalize_expired_dispatch_fence(&mut fences, client_id, std::time::Instant::now());
    let removed_fence = if let Some(fence) = fences.get(client_id).cloned() {
        let observed_exact_stable_owner = observed_fence.as_ref().is_some_and(|observed| {
            observed.owner() == fence.owner()
                && !matches!(
                    observed.state,
                    GatewayClientDispatchFenceState::Prepared { .. }
                )
        });
        let accepted_hello_owns_current_fence = match fence.purpose {
            vpsman_common::GatewayClientDispatchFencePurpose::Suspension => {
                observed_exact_stable_owner
            }
            vpsman_common::GatewayClientDispatchFencePurpose::Deletion => {
                observed_exact_stable_owner
                    && matches!(
                        fence.state,
                        GatewayClientDispatchFenceState::DurableRecheck { .. }
                    )
            }
        };
        if !accepted_hello_owns_current_fence {
            let _ = session
                .close_tx
                .send(Some(GatewaySessionCloseRequest::Graceful(
                    "client_lifecycle_fenced".to_string(),
                )));
            return false;
        }
        // The API accepted hello is DB-lifecycle ordered and authoritative
        // only for the exact gateway owner observed before that DB request.
        // A later suspension/deletion owner must win. Retiring the removed
        // generation prevents a delayed renewal from resurrecting it.
        fences.remove(client_id)
    } else {
        None
    };
    drop(fences);
    if let Some(fence) = removed_fence {
        state
            .retire_client_dispatch_fence_generation(
                client_id,
                fence.gateway_epoch,
                fence.generation,
            )
            .await;
    }
    let previous = state
        .sessions
        .write()
        .await
        .insert(client_id.to_string(), session);
    if let Some(previous) = previous {
        let _ = previous
            .close_tx
            .send(Some(GatewaySessionCloseRequest::Graceful(
                "replaced_by_new_session".to_string(),
            )));
    }
    true
}

async fn snapshot_client_dispatch_fence(
    state: &GatewayState,
    client_id: &str,
) -> Option<crate::state::GatewayClientDispatchFence> {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.read().await;
    state
        .client_dispatch_fences
        .read()
        .await
        .get(client_id)
        .cloned()
}

async fn close_agent_session_now(state: &GatewayState, client_id: &str, reason: &str) -> bool {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.write().await;
    let previous = state.sessions.write().await.remove(client_id);
    let Some(session) = previous else {
        return false;
    };
    let _ = session
        .close_tx
        .send(Some(GatewaySessionCloseRequest::Graceful(
            reason.to_string(),
        )));
    true
}

async fn invalidate_agent_session_if_current(
    state: &GatewayState,
    client_id: &str,
    gateway_session_id: uuid::Uuid,
    reason: &str,
) -> bool {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.write().await;
    let session = {
        let mut sessions = state.sessions.write().await;
        if !sessions
            .get(client_id)
            .is_some_and(|session| session.session_id == gateway_session_id)
        {
            return false;
        }
        sessions.remove(client_id)
    };
    let Some(session) = session else {
        return false;
    };
    let _ = session
        .close_tx
        .send(Some(GatewaySessionCloseRequest::Immediate(
            reason.to_string(),
        )));
    true
}

async fn refresh_client_route_after_committed_telemetry(
    state: &GatewayState,
    client_id: &str,
    gateway_session_id: uuid::Uuid,
    observed_owner: Option<vpsman_common::GatewayClientDispatchFenceOwner>,
) -> bool {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.write().await;
    let sessions = state.sessions.read().await;
    if !sessions
        .get(client_id)
        .is_some_and(|session| session.session_id == gateway_session_id)
    {
        return false;
    }
    drop(sessions);
    let Some(observed_owner) = observed_owner else {
        return true;
    };
    let mut fences = state.client_dispatch_fences.write().await;
    let removed_fence = fences
        .get(client_id)
        .cloned()
        .filter(|fence| {
            fence.purpose == vpsman_common::GatewayClientDispatchFencePurpose::Suspension
                && fence.owner() == observed_owner
                && !matches!(
                    fence.state,
                    GatewayClientDispatchFenceState::Prepared { .. }
                )
        })
        .and_then(|_| fences.remove(client_id));
    drop(fences);
    if let Some(fence) = removed_fence {
        state
            .retire_client_dispatch_fence_generation(
                client_id,
                fence.gateway_epoch,
                fence.generation,
            )
            .await;
    }
    true
}

async fn snapshot_stable_suspension_route_owner(
    state: &GatewayState,
    client_id: &str,
) -> Option<vpsman_common::GatewayClientDispatchFenceOwner> {
    state
        .client_dispatch_fences
        .read()
        .await
        .get(client_id)
        .filter(|fence| {
            fence.purpose == vpsman_common::GatewayClientDispatchFencePurpose::Suspension
                && !matches!(
                    fence.state,
                    GatewayClientDispatchFenceState::Prepared { .. }
                )
        })
        .map(crate::state::GatewayClientDispatchFence::owner)
}

async fn unregister_session_if_current(
    state: &GatewayState,
    client_id: &str,
    session_id: uuid::Uuid,
) -> bool {
    let lifecycle_owner = state.client_lifecycle_owner(client_id).await;
    let _client_lifecycle = lifecycle_owner.write().await;
    let mut sessions = state.sessions.write().await;
    if sessions
        .get(client_id)
        .is_some_and(|session| session.session_id == session_id)
    {
        sessions.remove(client_id);
        true
    } else {
        false
    }
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).ok();
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = async {
                if let Some(signal) = terminate.as_mut() {
                    signal.recv().await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {},
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

struct AgentFrameContext<'a> {
    args: &'a Args,
    state: &'a GatewayState,
    control: &'a GatewayControlClient,
    noise_public_key_hex: Option<String>,
    remote_ip: &'a str,
    session_id: uuid::Uuid,
    command_tx: &'a mpsc::Sender<GatewaySessionMessage>,
    close_tx: &'a watch::Sender<Option<GatewaySessionCloseRequest>>,
    ownership: &'a AgentConnectionOwnership,
}

async fn handle_agent_frame(
    stream: &mut NoiseFrameStream<TcpStream>,
    context: AgentFrameContext<'_>,
    client_id: &mut Option<String>,
    process_incarnation_id: &mut Option<uuid::Uuid>,
    pending_commands: &mut HashMap<uuid::Uuid, PendingCommand>,
    pending_cancels: &mut HashMap<
        uuid::Uuid,
        tokio::sync::oneshot::Sender<vpsman_common::GatewayCommandCancelResult>,
    >,
    pending_terminal_controls: &mut HashMap<
        uuid::Uuid,
        (
            vpsman_common::TerminalControlRequest,
            tokio::sync::oneshot::Sender<TerminalControlAck>,
        ),
    >,
    outbound_seq: &mut u64,
    frame: Frame,
) -> Result<()> {
    match frame.kind {
        MessageKind::ClientHello => {
            let hello: AgentHello = decode_json(&frame.decoded_payload()?)?;
            validate_runtime_identity(&hello, &context).await?;
            info!(
                client_id = %hello.client_id,
                arch = %hello.arch,
                "agent hello"
            );
            let observed_fence =
                snapshot_client_dispatch_fence(context.state, &hello.client_id).await;
            let ingest = GatewayAgentHelloIngest {
                gateway_id: context.args.gateway_id.clone(),
                gateway_session_id: context.session_id,
                noise_public_key_hex: context
                    .noise_public_key_hex
                    .clone()
                    .context("enrolled IK session did not expose client static key")?,
                remote_ip: Some(context.remote_ip.to_string()),
                hello: hello.clone(),
            };
            let acceptance = context.control.accept_agent_session(&ingest).await?;
            if !acceptance.accepted {
                anyhow::bail!(
                    "agent session rejected for {}: {}",
                    hello.client_id,
                    acceptance.message
                );
            }
            *client_id = Some(hello.client_id.clone());
            *process_incarnation_id = Some(hello.process_incarnation_id);
            context.ownership.set_client_id(hello.client_id.clone());
            let registered = register_session_after_accepted_hello(
                context.state,
                &hello.client_id,
                GatewaySession {
                    session_id: context.session_id,
                    process_incarnation_id: hello.process_incarnation_id,
                    sender: context.command_tx.clone(),
                    close_tx: context.close_tx.clone(),
                },
                observed_fence,
            )
            .await;
            if !registered {
                anyhow::bail!(
                    "agent lifecycle change is in progress for {}",
                    hello.client_id
                );
            }
            context
                .state
                .disconnected_at
                .write()
                .await
                .remove(&hello.client_id);
            let reply = ServerHello {
                server_id: context.args.gateway_id.clone(),
                server_version: crate::build_info::release_version().to_string(),
                server_build_number: crate::build_info::server_build_number(),
                accepted: true,
                message: "accepted".to_string(),
                telemetry_interval_secs: 15,
            };
            write_json_frame(stream, MessageKind::ServerHello, 0, frame.seq, &reply).await?;
        }
        MessageKind::Telemetry => {
            let telemetry: TelemetryEnvelope = decode_json(&frame.decoded_payload()?)?;
            validate_telemetry_session_client_id(client_id.as_deref(), &telemetry.client_id)?;
            let active_process_incarnation_id = process_incarnation_id
                .as_ref()
                .copied()
                .context("telemetry_before_hello")?;
            debug!(
                client_id = %telemetry.client_id,
                hostname = %telemetry.metrics.hostname,
                uptime = telemetry.metrics.uptime_secs,
                "telemetry received"
            );
            let ingest = GatewayTelemetryIngest {
                gateway_id: context.args.gateway_id.clone(),
                gateway_session_id: context.session_id,
                process_incarnation_id: active_process_incarnation_id,
                telemetry_seq: frame.seq,
                remote_ip: Some(context.remote_ip.to_string()),
                telemetry,
            };
            let target_key = ingest.telemetry.client_id.clone();
            // Only a stable owner observed before this API request may consume
            // its successful DB result. Normal telemetry carries no route
            // refresh work, so the post-commit path remains off its hot path.
            let observed_route_owner =
                snapshot_stable_suspension_route_owner(context.state, &target_key).await;
            context
                .control
                .post_telemetry_for_session(
                    &target_key,
                    context.session_id,
                    "/internal/v1/gateway/telemetry",
                    &ingest,
                    observed_route_owner,
                )
                .await?;
        }
        MessageKind::CommandAck => {
            let ack: JobAck = decode_json(&frame.decoded_payload()?)?;
            let mut remove_job_id = None;
            if let Some(pending) = pending_commands.get_mut(&ack.job_id) {
                if !ack.accepted {
                    remove_job_id = Some(pending.job_id);
                    finish_pending_command_response(pending, Some(ack), Vec::new());
                } else {
                    pending.ack = Some(ack.clone());
                    finish_pending_command_response(pending, Some(ack), Vec::new());
                }
            }
            if let Some(job_id) = remove_job_id {
                pending_commands.remove(&job_id);
            }
        }
        MessageKind::CommandCancelAck => {
            let ack: JobCancelAck = decode_json(&frame.decoded_payload()?)?;
            if let Some(response) = pending_cancels.remove(&ack.job_id) {
                let client_id = client_id.clone().unwrap_or_default();
                let _ = response.send(cancel_ack_result(client_id, ack));
            }
        }
        MessageKind::TerminalControlAck => {
            let ack: TerminalControlAck = decode_json(&frame.decoded_payload()?)?;
            if let Some((request, response)) = pending_terminal_controls.remove(&ack.request_id) {
                let reply = if ack.session_id == request.session_id
                    && ack.action == request.action.kind()
                {
                    ack
                } else {
                    TerminalControlAck {
                        request_id: request.request_id,
                        session_id: request.session_id,
                        action: request.action.kind().to_string(),
                        accepted: false,
                        status: "rejected".to_string(),
                        message: "terminal_control_ack_binding_mismatch".to_string(),
                        input_seq: None,
                        written_bytes: None,
                        cols: None,
                        rows: None,
                    }
                };
                let _ = response.send(reply);
            } else {
                warn!(
                    request_id = %ack.request_id,
                    session_id = %ack.session_id,
                    "received terminal control ack without a pending request"
                );
            }
        }
        MessageKind::CommandResume => {
            let resume: CommandResume = decode_json(&frame.decoded_payload()?)?;
            let Some(active_client_id) = client_id.clone() else {
                return Ok(());
            };
            pending_commands
                .entry(resume.job_id)
                .and_modify(|pending| {
                    pending.command_version = resume.command_version;
                    pending.client_id = active_client_id.clone();
                    pending.payload_hash = resume.payload_hash.clone();
                })
                .or_insert_with(|| PendingCommand {
                    client_id: active_client_id,
                    job_id: resume.job_id,
                    command_version: resume.command_version,
                    payload_hash: resume.payload_hash.clone(),
                    ack: Some(JobAck {
                        job_id: resume.job_id,
                        accepted: true,
                        message: "resumed".to_string(),
                    }),
                    outputs: Vec::new(),
                    response: None,
                });
            debug!(
                job_id = %resume.job_id,
                payload_hash = %resume.payload_hash,
                next_output_seq = resume.next_output_seq,
                "resumed active agent command"
            );
        }
        MessageKind::AgentUpdateVerificationRequest => {
            let request: AgentUpdateVerificationRequest = decode_json(&frame.decoded_payload()?)?;
            let Some(active_client_id) = client_id.clone() else {
                return Ok(());
            };
            let active_process_incarnation_id = process_incarnation_id
                .as_ref()
                .copied()
                .context("agent_update_verification_before_hello")?;
            let job_id = request.job_id;
            let ingest = GatewayAgentUpdateVerificationIngest {
                gateway_id: context.args.gateway_id.clone(),
                gateway_session_id: context.session_id,
                process_incarnation_id: active_process_incarnation_id,
                client_id: active_client_id,
                request,
            };
            let response = match context.control.verify_agent_update_artifact(&ingest).await {
                Ok(response) => response,
                Err(error) => AgentUpdateVerificationResult {
                    job_id,
                    approved: false,
                    message: format!("agent_update_verification_failed:{error}"),
                },
            };
            write_json_frame(
                stream,
                MessageKind::AgentUpdateVerificationResult,
                2,
                *outbound_seq,
                &response,
            )
            .await?;
            *outbound_seq += 1;
        }
        MessageKind::ConfigUpdate => {
            let request: AgentRuntimeConfigReloadRequest = decode_json(&frame.decoded_payload()?)?;
            validate_telemetry_session_client_id(client_id.as_deref(), &request.client_id)?;
            let active_process_incarnation_id = process_incarnation_id
                .as_ref()
                .copied()
                .context("runtime_config_reload_before_hello")?;
            let target_key = request.client_id.clone();
            let ingest = GatewayRuntimeConfigReloadRequest {
                gateway_id: context.args.gateway_id.clone(),
                gateway_session_id: context.session_id,
                process_incarnation_id: active_process_incarnation_id,
                remote_ip: Some(context.remote_ip.to_string()),
                request,
            };
            context
                .control
                .post_for_session(
                    &target_key,
                    context.session_id,
                    "/internal/v1/gateway/runtime-config-reload",
                    &ingest,
                )
                .await?;
        }
        MessageKind::CommandOutput => {
            let sequenced: SequencedCommandOutput = decode_json(&frame.decoded_payload()?)?;
            let output = sequenced.output;
            let mut remove_job_id = None;
            if let Some(pending) = pending_commands.get_mut(&output.job_id) {
                let done = output.done;
                let active_process_incarnation_id = process_incarnation_id
                    .as_ref()
                    .copied()
                    .context("command_output_before_hello")?;
                let ingest = GatewayCommandOutputIngest {
                    gateway_id: context.args.gateway_id.clone(),
                    gateway_session_id: context.session_id,
                    process_incarnation_id: active_process_incarnation_id,
                    spooled_replay: false,
                    client_id: pending.client_id.clone(),
                    job_id: output.job_id,
                    payload_hash: pending.payload_hash.clone(),
                    seq: sequenced.seq,
                    received_unix: Some(unix_now()),
                    output: output.clone(),
                };
                context
                    .control
                    .post_command_output(&pending.client_id, &ingest)
                    .await?;
                let truncated = pending.retain_output_if_response_waiting(output);
                if truncated > 0 {
                    context
                        .state
                        .forward_metrics
                        .record_retained_output_truncated(truncated);
                }
                if done {
                    remove_job_id = Some(pending.job_id);
                }
            }
            if let Some(job_id) = remove_job_id {
                pending_commands.remove(&job_id);
            }
        }
        MessageKind::TerminalStreamOutput => {
            let output: vpsman_common::TerminalStreamOutput =
                decode_json(&frame.decoded_payload()?)?;
            let Some(client_id) = client_id.clone() else {
                return Ok(());
            };
            let active_process_incarnation_id = process_incarnation_id
                .as_ref()
                .copied()
                .context("terminal_output_before_hello")?;
            let target_key = client_id.clone();
            let ingest = GatewayTerminalOutputIngest {
                gateway_id: context.args.gateway_id.clone(),
                gateway_session_id: context.session_id,
                process_incarnation_id: active_process_incarnation_id,
                spooled_replay: false,
                client_id,
                output,
            };
            context
                .control
                .post(&target_key, "/internal/v1/gateway/terminal-output", &ingest)
                .await?;
        }
        MessageKind::Keepalive => {
            debug!(?client_id, "keepalive");
        }
        other => {
            debug!(?other, "unhandled gateway frame");
        }
    }
    Ok(())
}

fn validate_telemetry_session_client_id(
    authenticated_client_id: Option<&str>,
    telemetry_client_id: &str,
) -> Result<()> {
    let Some(authenticated_client_id) = authenticated_client_id else {
        anyhow::bail!("telemetry_before_hello");
    };
    if telemetry_client_id != authenticated_client_id {
        anyhow::bail!("telemetry_client_id_mismatch");
    }
    Ok(())
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn session_end_reason(error: &anyhow::Error) -> String {
    let mut reason = error.to_string();
    reason.truncate(reason.floor_char_boundary(512));
    reason
}

async fn accept_noise_stream(
    stream: TcpStream,
    args: &Args,
) -> Result<NoiseFrameStream<TcpStream>> {
    let private_key = args
        .private_key_hex
        .as_deref()
        .context("gateway requires --private-key-hex")?;
    let private_key = decode_noise_key_hex(private_key)?;
    let expected_client_public_key = args
        .expect_client_public_key_hex
        .as_deref()
        .map(decode_noise_key_hex)
        .transpose()?;
    NoiseFrameStream::server_enrolled(stream, &private_key, expected_client_public_key.as_deref())
        .await
        .map_err(Into::into)
}

async fn validate_runtime_identity(
    hello: &AgentHello,
    context: &AgentFrameContext<'_>,
) -> Result<()> {
    let public_key_hex = context
        .noise_public_key_hex
        .as_deref()
        .context("enrolled IK session did not expose client static key")?;
    let validation = context
        .control
        .validate_agent_identity(&hello.client_id, public_key_hex)
        .await?;
    if validation.accepted {
        Ok(())
    } else {
        anyhow::bail!(
            "agent identity rejected for {}: {}",
            hello.client_id,
            validation.message
        )
    }
}

async fn write_json_frame<T: serde::Serialize>(
    stream: &mut NoiseFrameStream<TcpStream>,
    kind: MessageKind,
    stream_id: u32,
    seq: u64,
    value: &T,
) -> Result<()> {
    let frame = Frame::new(kind, stream_id, seq, encode_json(value)?);
    stream.write_frame(&frame).await?;
    Ok(())
}

#[cfg(test)]
#[path = "runtime/tests_main.rs"]
mod tests;
