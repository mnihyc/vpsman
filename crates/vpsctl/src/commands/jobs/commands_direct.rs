//! Short forms for frequent operator jobs. Selection and delivery are common
//! to commands, agent upgrades and installations of checked package plans.
use anyhow::{Context, Result};
use clap::Args;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf};
use uuid::Uuid;
use vpsman_common::{
    encode_json, job_command_type_label, payload_hash, HostPackageCapability,
    HostPackageCapabilityStatus, HostPackageUpdateRecord, HostPackageUpdateTarget, JobCommand,
    JobStatus, JobTargetStatus, DEFAULT_MAX_JOB_TIMEOUT_SECS,
};

use crate::{
    commands::CommandContext,
    commands_jobs::{
        build_job_rollout_policy, follow_submitted_job, load_shell_script, pause_reason_text,
        Followed,
    },
    commands_schedules::selector_expression_from_targets,
    http::{http_get, http_post_json},
    jobs::{job_selector_note, resolve_expression, BulkTarget},
    privilege::{
        build_privilege_for_job_command_with_rollout_hash, load_super_password, load_super_salt_hex,
    },
};

#[derive(Debug, Args)]
pub(crate) struct RunArgs {
    #[command(flatten)]
    delivery: DeliveryArgs,
    /// Allocate a pseudo-terminal for the program.
    #[arg(long, conflicts_with_all = ["script", "script_file"])]
    pty: bool,
    /// Run a shell script instead of a program and argument list.
    #[arg(long, conflicts_with_all = ["argv", "script_file"])]
    script: Option<String>,
    /// Read a shell script from this local file.
    #[arg(long, conflicts_with = "argv")]
    script_file: Option<PathBuf>,
    /// Program and exact arguments after --. Commas and spaces stay intact.
    #[arg(last = true, num_args = 1.., value_name = "ARG", required_unless_present_any = ["script", "script_file"])]
    argv: Vec<String>,
}

#[derive(Debug, Args)]
pub(crate) struct AgentUpdateArgs {
    #[command(flatten)]
    delivery: DeliveryArgs,
    /// Use a chosen version manifest. Defaults to the panel's stable source.
    #[arg(long)]
    version_url: Option<String>,
    /// Follow each agent's configured source instead.
    #[arg(long, conflicts_with = "version_url")]
    configured_source: bool,
    /// Only download the new build.
    #[arg(long, conflicts_with = "no_restart")]
    stage_only: bool,
    /// Install a new build but leave restart to the operator.
    #[arg(long)]
    no_restart: bool,
}

#[derive(Debug, Args)]
pub(crate) struct DeliveryArgs {
    /// Exact server IDs, one per argument. A tag adds its matches to these.
    #[arg(value_name = "CLIENT")]
    clients: Vec<String>,
    /// Also select a tag. Can be repeated.
    #[arg(
        long = "tag",
        visible_alias = "tags",
        short = 't',
        value_delimiter = ','
    )]
    tags: Vec<String>,
    /// Use one full fleet expression, in place of CLIENT and --tag.
    #[arg(long, short = 's', conflicts_with_all = ["clients","tags"])]
    selector: Option<String>,
    /// Dispatch now. Without this flag the command only previews.
    #[arg(long, short = 'y', visible_alias = "yes")]
    confirmed: bool,
    /// Require a matching preview hash for this dispatch.
    #[arg(long, requires = "confirmed", value_name = "HASH")]
    review_hash: Option<String>,
    /// Show output until completion or a rollout pause.
    #[arg(long, short = 'w', requires = "confirmed")]
    wait: bool,
    /// Per-server job limit in seconds. Automatic limits respect the installation and the selected agents.
    #[arg(
        long = "timeout",
        visible_alias = "max-timeout-secs",
        value_name = "SECONDS"
    )]
    timeout: Option<u64>,
    /// First group for an optional rollout. Omit for all servers at once.
    #[arg(
        long = "first",
        visible_alias = "rollout-canary",
        value_name = "CLIENT",
        value_delimiter = ','
    )]
    first: Vec<String>,
    /// Size of subsequent stages (default 5).
    #[arg(long, visible_alias = "rollout-batch-size", requires = "first")]
    batch_size: Option<u16>,
    /// Failures allowed in the rollout (default 0).
    #[arg(long, visible_alias = "rollout-max-failures", requires = "first")]
    max_failures: Option<u16>,
    /// Seconds between stages (default 0).
    #[arg(long, visible_alias = "rollout-batch-delay-secs", requires = "first")]
    delay: Option<u32>,
    /// Continue automatically after the first group succeeds.
    #[arg(
        long,
        visible_alias = "rollout-continue-after-canary",
        requires = "first"
    )]
    continue_after_first: bool,
    #[arg(long, default_value = "VPSMAN_SUPER_PASSWORD")]
    password_env: String,
    #[arg(long)]
    super_salt_hex: Option<String>,
    #[arg(long, default_value_t = 300)]
    privilege_ttl_secs: u64,
    /// Allow an attempt on agents that report limited privileges.
    #[arg(long)]
    force_unprivileged: bool,
}

const NO_UPDATES: &str = "no updates available";

struct Plan {
    operation: JobCommand,
    details: Vec<Value>,
    skipped: BTreeMap<String, String>,
}

impl Plan {
    fn all(operation: JobCommand) -> Self {
        Self {
            operation,
            details: vec![],
            skipped: BTreeMap::new(),
        }
    }
}

pub(crate) fn run(ctx: &CommandContext, args: RunArgs) -> Result<()> {
    let op = if args.argv.is_empty() {
        JobCommand::ShellScript {
            script: load_shell_script(args.script, args.script_file)?,
        }
    } else {
        anyhow::ensure!(
            !args.argv.iter().any(String::is_empty),
            "empty arguments are not supported by the job API"
        );
        JobCommand::Shell {
            argv: args.argv,
            pty: args.pty,
        }
    };
    submit(ctx, args.delivery, DEFAULT_MAX_JOB_TIMEOUT_SECS, |_| {
        Ok(Plan::all(op))
    })
}

fn update_operation(args: &AgentUpdateArgs) -> Result<JobCommand> {
    let version_url = if args.configured_source {
        None
    } else {
        let url = args
            .version_url
            .clone()
            .unwrap_or_else(vpsman_common::default_agent_unmanaged_update_version_url);
        vpsman_common::validate_update_version_url(&url).map_err(anyhow::Error::msg)?;
        Some(url.trim().to_owned())
    };
    Ok(JobCommand::AgentUpdateCheck {
        version_url,
        activate: !args.stage_only,
        restart_agent: !args.stage_only && !args.no_restart,
    })
}

pub(crate) fn update_agents(ctx: &CommandContext, args: AgentUpdateArgs) -> Result<()> {
    let operation = update_operation(&args)?;
    // Same five-minute automatic limit as Agent updates in the console.
    submit(ctx, args.delivery, 300, |_| Ok(Plan::all(operation)))
}

pub(crate) fn install_updates(ctx: &CommandContext, args: DeliveryArgs) -> Result<()> {
    submit(ctx, args, DEFAULT_MAX_JOB_TIMEOUT_SECS, |targets| {
        let raw = http_get(&ctx.api_url, "/api/v1/os-updates", ctx.token())?;
        package_plan(
            targets,
            serde_json::from_str(&raw).context("could not read checked package plans")?,
        )
    })
}

fn submit(
    ctx: &CommandContext,
    args: DeliveryArgs,
    automatic_timeout: u64,
    prepare: impl FnOnce(&[BulkTarget]) -> Result<Plan>,
) -> Result<()> {
    let expression = args
        .selector
        .unwrap_or_else(|| selector_expression_from_targets(&args.clients, &args.tags));
    let selection = resolve_expression(&ctx.api_url, ctx.token(), &expression, &args.clients)?;
    let plan = prepare(&selection.targets)?;
    let selected = selection
        .targets
        .iter()
        .filter(|server| !plan.skipped.contains_key(&server.id))
        .collect::<Vec<_>>();
    let ids = selected
        .iter()
        .map(|server| server.id.clone())
        .collect::<Vec<_>>();
    anyhow::ensure!(ids.len() <= 1000, "select at most 1,000 servers per job");
    if ids.is_empty() {
        anyhow::ensure!(
            args.review_hash.is_none(),
            "none of the reviewed servers can install this package plan anymore. Preview again without -y"
        );
        println!(
            "{}",
            json!({"status":"nothing_to_install","skipped":plan.skipped})
        );
        // A server without updates is done. Any other reason leaves its
        // updates open, which a script that asked for them has to know.
        anyhow::ensure!(
            !args.confirmed || plan.skipped.values().all(|reason| reason == NO_UPDATES),
            "none of the selected servers could install its updates"
        );
        return Ok(());
    }
    let limit = selected
        .iter()
        .filter_map(|target| {
            target
                .capabilities
                .as_ref()
                .map(|cap| cap.max_job_timeout_secs)
        })
        .chain(selection.max_job_timeout_secs)
        .filter(|limit| *limit > 0)
        .min()
        .unwrap_or(vpsman_common::MAX_CONFIGURABLE_JOB_TIMEOUT_SECS);
    let seconds = args.timeout.unwrap_or_else(|| limit.min(automatic_timeout));
    anyhow::ensure!(
        (1..=limit).contains(&seconds),
        "the selected servers and installation accept a timeout of 1 to {limit} seconds"
    );
    let rollout = build_job_rollout_policy(
        &args.first,
        args.batch_size,
        args.max_failures,
        args.delay,
        args.continue_after_first,
        &ids,
    )?;
    let note = job_selector_note(&expression, &ids);
    let command = job_command_type_label(&plan.operation);
    let destructive = matches!(
        plan.operation,
        JobCommand::PackageUpdateBatch { .. }
            | JobCommand::PackageUpdateApply { .. }
            | JobCommand::AgentUpdateCheck { activate: true, .. }
    );
    let mut job = json!({
        "command": command,
        "operation": plan.operation,
        "argv": [],
        "selector_expression": note,
        "target_client_ids": ids,
        "privileged": true,
        "destructive": destructive,
        "force_unprivileged": args.force_unprivileged,
        "max_timeout_secs": seconds,
        "rollout": rollout,
    });
    // The request ID and privilege material are created after the optional
    // comparison. Changing membership, package hashes or delivery changes it.
    let review = payload_hash(&serde_json::to_vec(&(&job, &plan.skipped))?);
    if !args.confirmed {
        // Not part of the review hash: a server may come back at any time.
        let not_online = selected
            .iter()
            .filter(|server| server.status != "online")
            .map(|server| (&server.id, &server.status))
            .collect::<BTreeMap<_, _>>();
        println!(
            "{}",
            json!({
                "status": "preview",
                "review_hash": review,
                "job": job,
                "not_online": not_online,
                "skipped": plan.skipped,
                "package_lists": plan.details
            })
        );
        return Ok(());
    }
    if let Some(expected) = args.review_hash {
        anyhow::ensure!(
            expected == review,
            "the reviewed job changed. Preview it again without -y"
        );
    }
    let rollout_hash = rollout
        .as_ref()
        .map(|policy| encode_json(policy).map(|bytes| payload_hash(&bytes)))
        .transpose()?;
    let privilege = build_privilege_for_job_command_with_rollout_hash(
        &ids,
        &plan.operation,
        command,
        &note,
        &load_super_password(&args.password_env)?,
        &load_super_salt_hex(args.super_salt_hex.as_deref())?,
        args.privilege_ttl_secs,
        seconds,
        args.force_unprivileged,
        true,
        rollout_hash.as_deref(),
    )?;
    let id = Uuid::new_v4();
    job["job_id"] = json!(id);
    job["confirmed"] = json!(true);
    job["privilege_assertion"] = json!(privilege.privilege_assertion);
    let raw =
        http_post_json(&ctx.api_url, "/api/v1/jobs", ctx.token(), &job).with_context(|| {
            format!(
                "submitting job {id}. If delivery is uncertain, check job history before retrying"
            )
        })?;
    let mut receipt: Value = serde_json::from_str(&raw)
        .with_context(|| format!("could not read the receipt for job {id}"))?;
    anyhow::ensure!(
        receipt.get("job_id") == Some(&json!(id)),
        "unexpected response for job {id}. Check job history before retrying"
    );
    if !plan.skipped.is_empty() {
        receipt["skipped_before_dispatch"] = json!(plan.skipped);
    }
    println!("{receipt}");
    if args.wait {
        let followed = follow_submitted_job(ctx, id, rollout.is_some()).with_context(|| {
            format!("job {id} was submitted. Resume with job-follow --job-id {id}")
        })?;
        require_success(id, followed)?;
    }
    Ok(())
}

/// The planned pause after a good first group is a successful handoff. A job
/// that failed, or paused because of failures, must stop a headless workflow
/// even though the POST was accepted.
fn require_success(id: Uuid, followed: Followed) -> Result<()> {
    match followed {
        Followed::Finished(JobStatus::Completed) => Ok(()),
        Followed::Finished(status) => {
            anyhow::bail!("job {id} finished with status {}", status.as_str())
        }
        Followed::Paused(reason) if reason == "canary_review" => Ok(()),
        Followed::Paused(reason) => {
            anyhow::bail!("job {id} is paused: {}", pause_reason_text(&reason))
        }
    }
}

#[derive(Deserialize)]
struct CheckedPlan {
    client_id: String,
    observed_at: Option<String>,
    capability: Option<HostPackageCapability>,
    plan_hash: Option<String>,
    truncated: bool,
    packages: Vec<HostPackageUpdateRecord>,
    install_since_check: Option<Value>,
    last_attempt: Option<CheckAttempt>,
    evidence_error: Option<String>,
    reboot_required_before: Option<bool>,
}
#[derive(Deserialize)]
struct CheckAttempt {
    status: String,
}

impl CheckedPlan {
    fn installation(&self) -> Result<HostPackageUpdateTarget> {
        anyhow::ensure!(
            self.install_since_check.is_none(),
            "an installation used this plan. Check again"
        );
        if let Some(attempt) = &self.last_attempt {
            anyhow::ensure!(
                JobTargetStatus::parse(&attempt.status).is_some_and(JobTargetStatus::is_terminal),
                "the package check is still pending"
            );
        }
        anyhow::ensure!(
            self.observed_at.is_some() && self.evidence_error.is_none(),
            "check for updates first"
        );
        let cap = self
            .capability
            .as_ref()
            .context("missing package manager")?;
        anyhow::ensure!(
            cap.status == HostPackageCapabilityStatus::Supported && cap.can_apply,
            "{}",
            cap.reason
                .as_deref()
                .unwrap_or("the agent cannot install updates")
        );
        anyhow::ensure!(!self.truncated, "the checked package list is incomplete");
        anyhow::ensure!(!self.packages.is_empty(), NO_UPDATES);
        let provider = cap.provider.context("missing provider")?;
        let hash = self
            .plan_hash
            .as_deref()
            .context("check for updates first")?;
        anyhow::ensure!(
            hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()),
            "invalid package plan hash"
        );
        Ok(HostPackageUpdateTarget {
            client_id: self.client_id.clone(),
            provider,
            plan_hash: hash.into(),
        })
    }
}

fn package_plan(targets: &[BulkTarget], rows: Vec<CheckedPlan>) -> Result<Plan> {
    let mut plans = Vec::new();
    let mut details = Vec::new();
    let mut skipped = BTreeMap::new();
    let mut checked = BTreeMap::new();
    for row in rows {
        anyhow::ensure!(
            checked.insert(row.client_id.clone(), row).is_none(),
            "duplicate package plan for one server"
        );
    }
    for target in targets {
        let id = &target.id;
        if target.status != "online" {
            skipped.insert(
                id.clone(),
                format!("server is not online ({})", target.status),
            );
            continue;
        }
        let Some(row) = checked.remove(id) else {
            skipped.insert(id.clone(), "check for updates first".to_string());
            continue;
        };
        match row.installation() {
            Ok(plan) => {
                details.push(json!({"client_id":id,"checked_at":row.observed_at,"packages":row.packages,"reboot_required_before":row.reboot_required_before}));
                plans.push(plan);
            }
            Err(error) => {
                skipped.insert(id.clone(), error.to_string());
            }
        }
    }
    let operation = if let [single] = plans.as_slice() {
        JobCommand::PackageUpdateApply {
            provider: single.provider,
            plan_hash: single.plan_hash.clone(),
        }
    } else {
        JobCommand::PackageUpdateBatch { plans }
    };
    Ok(Plan {
        operation,
        details,
        skipped,
    })
}

#[cfg(test)]
#[path = "tests_commands_direct.rs"]
mod tests;
