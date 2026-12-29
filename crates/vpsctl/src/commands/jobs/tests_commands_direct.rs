use super::*;
// Parse the exact argument definitions used by these subcommands. The
// standalone binary also tests global options and dispatch in the live suite.
fn parse<T: clap::Args>(args: &[&str]) -> std::result::Result<T, clap::Error> {
    let command = T::augment_args(clap::Command::new("job"));
    let matches =
        command.try_get_matches_from(std::iter::once("job").chain(args.iter().copied()))?;
    T::from_arg_matches(&matches)
}

#[test]
fn direct_run_keeps_real_arguments_and_requires_explicit_staging() {
    let run = parse::<RunArgs>(&[
        "-y",
        "-w",
        "Edge",
        "edge",
        "--",
        "printf",
        "first,second",
        "-n",
        "one argument",
    ])
    .unwrap();
    assert_eq!(run.delivery.clients, ["Edge", "edge"]);
    assert!(run.delivery.confirmed && run.delivery.wait);
    assert!(run.delivery.first.is_empty());
    assert_eq!(run.argv, ["printf", "first,second", "-n", "one argument"]);
    assert!(parse::<RunArgs>(&["edge", "--batch-size", "3", "--", "uptime"]).is_err());
    assert!(parse::<RunArgs>(&["edge", "--selector", "tag:team", "--", "uptime"]).is_err());
    assert!(parse::<RunArgs>(&["edge", "--script", "uptime"]).is_ok());
    assert!(parse::<RunArgs>(&["edge", "--script", "uptime", "--", "uptime"]).is_err());
}

#[test]
fn update_agents_matches_the_panel_without_forcing_a_rollout() {
    let args = parse::<AgentUpdateArgs>(&["-y", "north", "south"]).unwrap();
    assert_eq!(args.delivery.clients, ["north", "south"]);
    assert!(args.delivery.first.is_empty());
    assert!(
        matches!(update_operation(&args).unwrap(), JobCommand::AgentUpdateCheck{version_url:Some(url),activate:true,restart_agent:true} if url==vpsman_common::default_agent_unmanaged_update_version_url())
    );
    let args = parse::<AgentUpdateArgs>(&[
        "-t",
        "edge",
        "--configured-source",
        "--stage-only",
        "--first",
        "north",
        "--batch-size",
        "2",
    ])
    .unwrap();
    assert_eq!(args.delivery.first, ["north"]);
    assert!(!args.delivery.confirmed);
    assert!(matches!(
        update_operation(&args).unwrap(),
        JobCommand::AgentUpdateCheck {
            version_url: None,
            activate: false,
            restart_agent: false
        }
    ));
}

#[test]
fn install_uses_each_exact_provider_and_plan_and_never_reissues_consumed_ones() {
    let ids = ["edge", "Edge", "already", "offline", "more", "nothing"];
    let targets = ids.map(|id| BulkTarget {
        id: id.into(),
        status: if id == "offline" { "offline" } else { "online" }.into(),
        capabilities: None,
    });
    let rows=ids.into_iter().rev().map(|id|{
    let mut row=json!({"client_id":id,"capability":{"status":"supported","provider":if id=="edge"{"apt"}else{"dnf"},"can_apply":true},
      "plan_hash":if id=="edge"{"a".repeat(64)}else{"b".repeat(64)},"truncated":id=="more","observed_at":"2026-01-03T17:00:00Z",
      "packages":[{"name":"package","candidate_version":"1.0"}]});
    if id=="already"{row["install_since_check"]=json!({"status":"completed"});}
    if id=="nothing"{row["packages"]=json!([]);}
    serde_json::from_value(row).unwrap()
 }).collect();
    let plan = package_plan(&targets, rows).unwrap();
    assert_eq!(plan.skipped.len(), 4);
    let JobCommand::PackageUpdateBatch { plans } = plan.operation else {
        panic!()
    };
    assert_eq!(plans.len(), 2);
    assert_eq!(plans[0].client_id, "edge");
    assert_eq!(plans[0].provider, vpsman_common::HostPackageProvider::Apt);
    assert_eq!(plans[0].plan_hash, "a".repeat(64));
    assert_eq!(plans[1].client_id, "Edge");
    assert_eq!(plans[1].provider, vpsman_common::HostPackageProvider::Dnf);
    assert_eq!(plans[1].plan_hash, "b".repeat(64));
}
