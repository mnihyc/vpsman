use super::*;
use crate::model_command_templates::{CommandTemplateQuery, CommandTemplateView};
use crate::routes_command_templates::{search_command_templates, upsert_command_template};
use std::collections::HashSet;

fn edit(name: &str, review: Value) -> UpsertCommandTemplateRequest {
    serde_json::from_value(json!({
        "name": name, "scope_kind":"global","confirmed":true, "review": review,
        "operation":{"type":"shell_script","script":"uptime\\n"},
        "defaults":{"max_timeout_secs": 30},
    }))
    .unwrap()
}

fn revision(record: &CommandTemplateView) -> Value {
    json!({"id":record.id, "updated_at":record.updated_at})
}

#[tokio::test]
async fn postgres_command_library_covers_protocol_and_searches_past_the_first_page() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "command-library").await;
    // The operator route still validates each payload and excludes server-issued commands.
    // Keep the storage vocabulary in sync when a new label is added to the protocol.
    let constraint: String = sqlx::query_scalar("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='command_templates'::regclass AND conname='command_templates_command_type_check'")
        .fetch_one(&db.pool).await.unwrap();
    for kind in vpsman_common::job_command_type_labels() {
        assert!(
            constraint.contains(&format!("'{kind}'")),
            "{kind} absent from template storage"
        );
    }
    let mut request = edit("import bytes", json!({}));
    request.operation = json!({"type":"network_traffic_import_vnstat","interfaces":["eth0"],"start_unix":1780272000});
    let Json(saved) = upsert_command_template(
        State(postgres_app_state(&db)),
        headers.clone(),
        Json(request),
    )
    .await
    .unwrap();
    assert_eq!(saved.command_type, "network_traffic_import_vnstat");
    sqlx::query(
        "INSERT INTO command_templates(id,name,scope_kind,command_type,operation,updated_at)
        SELECT md5('template'||n)::uuid, 'check ' || n, 'global','shell_script',
        jsonb_build_object('type','shell_script','script','echo '||n),now()+interval '1 minute'
        FROM generate_series(1,299) n",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let page = |query: CommandTemplateQuery| {
        search_command_templates(State(postgres_app_state(&db)), headers.clone(), Json(query))
    };
    for q in ["trailing\0".to_owned(), "x".repeat(4097)] {
        assert_eq!(
            page(CommandTemplateQuery {
                q: Some(q),
                ..Default::default()
            })
            .await
            .unwrap_err()
            .status,
            StatusCode::BAD_REQUEST
        );
    }
    let Json(first) = page(CommandTemplateQuery {
        limit: Some(200),
        ..Default::default()
    })
    .await
    .unwrap();
    let Json(next) = page(CommandTemplateQuery {
        limit: Some(200),
        offset: Some(200),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(first.len(), 200);
    assert!(first.iter().all(|row| row.id != saved.id));
    let ids = first
        .iter()
        .chain(&next)
        .filter(|row| !row.built_in)
        .map(|row| row.id)
        .collect::<HashSet<_>>();
    assert_eq!(ids.len(), 300);
    assert!(ids.contains(&saved.id));
    let Json(found) = page(CommandTemplateQuery {
        q: Some("BYTES import".into()),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].id, saved.id);
    let Json(found) = page(CommandTemplateQuery {
        name: Some(saved.name.clone()),
        scope_kind: Some(saved.scope_kind.clone()),
        limit: Some(1),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].id, saved.id);
    let Json(found) = page(CommandTemplateQuery {
        id: Some(saved.id),
        ..Default::default()
    })
    .await
    .unwrap();
    assert_eq!(found.len(), 1);
    sqlx::query(r#"UPDATE operators SET role='viewer',scopes='["fleet:read"]'::jsonb WHERE id=$1"#)
        .bind(operator.operator.id)
        .execute(&db.pool)
        .await
        .unwrap();
    assert_eq!(
        page(CommandTemplateQuery::default())
            .await
            .unwrap_err()
            .status,
        StatusCode::FORBIDDEN
    );
    db.cleanup().await;
}

#[tokio::test]
async fn postgres_command_library_rename_and_replacement_are_atomic_and_revision_bound() {
    let Some(db) = PgReliabilityTestDb::maybe_new().await else {
        return;
    };
    let (operator, headers) = postgres_operator_session(&db.repo, "rename-library").await;
    let save = |name: &str, review: Value| {
        upsert_command_template(
            State(postgres_app_state(&db)),
            headers.clone(),
            Json(edit(name, review)),
        )
    };
    let (one, two) = tokio::join!(save("nightly", json!({})), save("nightly", json!({})));
    let original = match (one, two) {
        (Ok(Json(view)), Err(error)) | (Err(error), Ok(Json(view))) => {
            assert_eq!(error.status, StatusCode::CONFLICT);
            view
        }
        _ => panic!("only one new command may claim the name"),
    };
    let Json(destination) = save("daily", json!({})).await.unwrap();
    // An unforeseen name collision never replaces an older command.
    assert_eq!(
        save("daily", json!({"rename":revision(&original)}))
            .await
            .unwrap_err()
            .status,
        StatusCode::CONFLICT
    );
    let review = json!({"rename":revision(&original),"replace":revision(&destination)});
    install_rejected_audit_action_trigger(&db.pool).await;
    set_rejected_audit_action(&db.pool, "command_template.renamed").await;
    assert_eq!(
        save("daily", review.clone()).await.unwrap_err().status,
        StatusCode::INTERNAL_SERVER_ERROR
    );
    let names: Vec<String> = sqlx::query_scalar("SELECT name FROM command_templates ORDER BY name")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    assert_eq!(names, ["daily", "nightly"]);
    set_rejected_audit_action(&db.pool, "disabled").await;
    let mut moving = edit("daily", review.clone());
    moving.operation = json!({"type":"shell_script","script":"changed"});
    let Json(moved) = upsert_command_template(
        State(postgres_app_state(&db)),
        headers.clone(),
        Json(moving),
    )
    .await
    .unwrap();
    assert_eq!(moved.id, original.id);
    assert_eq!(moved.operation, original.operation);
    assert_eq!(moved.defaults, original.defaults);
    assert_eq!(
        save("daily", review).await.unwrap_err().status,
        StatusCode::CONFLICT
    );
    let replace = json!({"replace":revision(&moved)});
    let Json(edited) = save("daily", replace.clone()).await.unwrap();
    assert_ne!(edited.updated_at, moved.updated_at);
    assert_eq!(
        save("daily", replace).await.unwrap_err().status,
        StatusCode::CONFLICT
    );
    assert!(db
        .repo
        .delete_command_template(moved.id, "daily", Some(&moved.updated_at), &operator)
        .await
        .is_err());
    assert!(db
        .repo
        .delete_command_template(edited.id, "daily", Some(&edited.updated_at), &operator)
        .await
        .unwrap()
        .is_some());
    db.cleanup().await;
}
