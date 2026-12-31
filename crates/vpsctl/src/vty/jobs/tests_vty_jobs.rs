use super::VtyJobSelection;

#[test]
fn parses_explicit_vty_job_targets_and_flags() {
    let selection = VtyJobSelection::parse(&[
        "id:client-a",
        "name:edge-a",
        "pool:edge",
        "provider:alpha",
        "country:US",
        "tag:bgp",
        "edge",
        "--destructive",
        "--confirmed",
        "id:client-a",
    ])
    .unwrap();

    assert!(selection.clients.is_empty());
    assert_eq!(
        selection.tags,
        vec![
            "bgp",
            "country:US",
            "edge",
            "id:client-a",
            "name:edge-a",
            "pool:edge",
            "provider:alpha"
        ]
    );
    assert!(selection.destructive);
    assert!(selection.confirmed);
}

#[test]
fn treats_namespaced_values_as_tags_and_rejects_empty_selectors() {
    let selection = VtyJobSelection::parse(&["client:edge-a", "role:edge"]).unwrap();
    assert_eq!(selection.tags, vec!["client:edge-a", "role:edge"]);
    assert!(VtyJobSelection::parse(&["tag:"]).is_err());
    assert!(VtyJobSelection::parse(&["--destructive"]).is_err());
}

#[test]
fn vty_client_tokens_preserve_exact_host_identity() {
    let requested = VtyJobSelection::parse(&[
        "--client=Edge",
        "--client=edge",
        "--client=Edge",
        "tag:team",
    ])
    .unwrap();
    assert_eq!(requested.clients, ["Edge", "edge"]);
    assert_eq!(requested.tags, ["team"]);
    assert!(VtyJobSelection::parse(&["--client="]).is_err());
}

#[test]
fn a_word_that_looks_like_an_option_never_becomes_a_tag() {
    let selection = VtyJobSelection::parse(&["--client", "edge-01", "tag:web"]).unwrap();
    assert_eq!(selection.clients, ["edge-01"]);
    assert_eq!(selection.tags, ["web"]);
    for tokens in [
        ["--clients", "edge-01"],
        ["--timeout=60", "edge-01"],
        ["--client", "--confirmed"],
        ["edge-01", "--client"],
    ] {
        assert!(VtyJobSelection::parse(&tokens).is_err(), "{tokens:?}");
    }
}
