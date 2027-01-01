use std::os::unix::fs::{symlink, PermissionsExt};

use super::{
    copy_snapshot_into_destination, execute_restore_rollback_command, remove_restored_destination,
    rollback_successful_restore, RestoreRollbackCommandInput,
};
use crate::command_worker::{CommandCancelToken, CommandCanceled};
use tokio::time::{self, Duration};
use vpsman_common::{payload_hash, RestoreRollbackFile};

#[tokio::test]
async fn restore_rollback_restores_snapshots_and_removes_created_files() {
    let job_id = uuid::Uuid::new_v4();
    let restore_job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-operator-rollback-{job_id}"));
    let restored_existing = root.join("existing.txt");
    let restored_created = root.join("created.txt");
    let snapshot = root.join(".vpsman-restore-existing.bak");
    tokio::fs::create_dir_all(&root).await.unwrap();
    tokio::fs::write(&snapshot, b"old-existing").await.unwrap();
    tokio::fs::set_permissions(&snapshot, std::fs::Permissions::from_mode(0o640))
        .await
        .unwrap();
    tokio::fs::write(&restored_existing, b"new-existing")
        .await
        .unwrap();
    tokio::fs::write(&restored_created, b"new-created")
        .await
        .unwrap();

    let restored_files = vec![
        RestoreRollbackFile {
            archive_path: "/tmp/existing.txt".to_string(),
            destination_path: restored_existing.display().to_string(),
            rollback_path: Some(snapshot.display().to_string()),
            restored_size_bytes: b"new-existing".len() as u64,
            restored_sha256_hex: payload_hash(b"new-existing"),
        },
        RestoreRollbackFile {
            archive_path: "/tmp/created.txt".to_string(),
            destination_path: restored_created.display().to_string(),
            rollback_path: None,
            restored_size_bytes: b"new-created".len() as u64,
            restored_sha256_hex: payload_hash(b"new-created"),
        },
    ];

    let outputs = execute_restore_rollback_command(RestoreRollbackCommandInput {
        job_id,
        source_restore_job_id: restore_job_id,
        restored_files: &restored_files,
        max_timeout_secs: 5,
        cancel_token: CommandCancelToken::default(),
    })
    .await
    .unwrap();

    assert_eq!(
        tokio::fs::read(&restored_existing).await.unwrap(),
        b"old-existing"
    );
    assert_eq!(
        tokio::fs::metadata(&restored_existing)
            .await
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o640
    );
    assert!(!restored_created.exists());
    let status: serde_json::Value = serde_json::from_slice(&outputs[0].data).unwrap();
    assert_eq!(status["type"], "restore_rollback");
    assert_eq!(status["source_restore_job_id"], restore_job_id.to_string());
    assert_eq!(status["rolled_back_count"], 2);

    let _ = tokio::fs::remove_dir_all(root).await;
}

#[tokio::test]
async fn an_undo_that_stopped_part_way_can_be_repeated() {
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-repeat-undo-{job_id}"));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let mut restored_files = Vec::new();
    for (name, before) in [
        ("back.txt", Some("before-1")),
        ("gone.txt", None),
        ("waiting.txt", Some("before-2")),
        ("new.txt", None),
    ] {
        let destination = root.join(name);
        tokio::fs::write(&destination, b"restored").await.unwrap();
        let snapshot = root.join(format!(".snapshot-{name}"));
        if let Some(before) = before {
            tokio::fs::write(&snapshot, before).await.unwrap();
        }
        restored_files.push(RestoreRollbackFile {
            archive_path: format!("/tmp/{name}"),
            destination_path: destination.display().to_string(),
            rollback_path: before.map(|_| snapshot.display().to_string()),
            restored_size_bytes: b"restored".len() as u64,
            restored_sha256_hex: payload_hash(b"restored"),
        });
    }
    // The first two files were put back before the time limit was reached.
    tokio::fs::write(root.join("back.txt"), b"before-1")
        .await
        .unwrap();
    tokio::fs::remove_file(root.join("gone.txt")).await.unwrap();

    for expected in [
        [
            "already_undone",
            "already_undone",
            "restored_snapshot",
            "removed_restored_file",
        ],
        ["already_undone"; 4],
    ] {
        let outputs = execute_restore_rollback_command(RestoreRollbackCommandInput {
            job_id,
            source_restore_job_id: uuid::Uuid::new_v4(),
            restored_files: &restored_files,
            max_timeout_secs: 5,
            cancel_token: CommandCancelToken::default(),
        })
        .await
        .unwrap();
        assert_eq!(outputs[0].exit_code, Some(0));
        let status: serde_json::Value = serde_json::from_slice(&outputs[0].data).unwrap();
        assert_eq!(status["rolled_back_count"], 4);
        let actions = status["rolled_back_files"].as_array().unwrap();
        for (file, action) in actions.iter().zip(expected) {
            assert_eq!(file["action"], action, "{}", file["destination_path"]);
        }
        assert_eq!(std::fs::read(root.join("back.txt")).unwrap(), b"before-1");
        assert_eq!(
            std::fs::read(root.join("waiting.txt")).unwrap(),
            b"before-2"
        );
        assert!(!root.join("gone.txt").exists() && !root.join("new.txt").exists());
    }

    let _ = tokio::fs::remove_dir_all(root).await;
}

#[test]
fn an_undo_stopped_during_its_checks_is_canceled_and_changes_nothing() {
    // Files are checked by one thread. It is busy until the operator has
    // stopped the job, so the first check cannot have ended before.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .max_blocking_threads(1)
        .build()
        .unwrap();
    for count in [1, 2] {
        let job_id = uuid::Uuid::new_v4();
        let root = std::env::temp_dir().join(format!("vpsman-restore-stop-undo-{job_id}"));
        std::fs::create_dir_all(&root).unwrap();
        let mut restored_files = Vec::new();
        for index in 0..count {
            let destination = root.join(format!("created-{index}.txt"));
            std::fs::write(&destination, b"restored").unwrap();
            restored_files.push(RestoreRollbackFile {
                archive_path: format!("/tmp/created-{index}.txt"),
                destination_path: destination.display().to_string(),
                rollback_path: None,
                restored_size_bytes: b"restored".len() as u64,
                restored_sha256_hex: payload_hash(b"restored"),
            });
        }
        let cancel_token = CommandCancelToken::default();
        let (stopped, ()) = runtime.block_on(async {
            let (release, busy) = std::sync::mpsc::channel::<()>();
            tokio::task::spawn_blocking(move || busy.recv());
            let undo = execute_restore_rollback_command(RestoreRollbackCommandInput {
                job_id,
                source_restore_job_id: uuid::Uuid::new_v4(),
                restored_files: &restored_files,
                max_timeout_secs: 5,
                cancel_token: cancel_token.clone(),
            });
            tokio::join!(undo, async {
                cancel_token.cancel("operator".into());
                release.send(()).unwrap();
            })
        });

        let error = stopped.unwrap_err();
        assert!(error.is::<CommandCanceled>(), "{error:#}");
        for file in &restored_files {
            assert_eq!(std::fs::read(&file.destination_path).unwrap(), b"restored");
        }
        let _ = std::fs::remove_dir_all(root);
    }
}

#[tokio::test]
async fn restore_rollback_rejects_changed_destination_before_mutating() {
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-changed-rollback-{job_id}"));
    let destination = root.join("existing.txt");
    let snapshot = root.join(".vpsman-restore-existing.bak");
    tokio::fs::create_dir_all(&root).await.unwrap();
    tokio::fs::write(&snapshot, b"old-existing").await.unwrap();
    tokio::fs::write(&destination, b"operator-changed")
        .await
        .unwrap();
    let restored_files = vec![RestoreRollbackFile {
        archive_path: "/tmp/existing.txt".to_string(),
        destination_path: destination.display().to_string(),
        rollback_path: Some(snapshot.display().to_string()),
        restored_size_bytes: b"new-existing".len() as u64,
        restored_sha256_hex: payload_hash(b"new-existing"),
    }];

    let error = execute_restore_rollback_command(RestoreRollbackCommandInput {
        job_id,
        source_restore_job_id: uuid::Uuid::new_v4(),
        restored_files: &restored_files,
        max_timeout_secs: 5,
        cancel_token: CommandCancelToken::default(),
    })
    .await
    .unwrap_err();

    assert!(error.to_string().contains("destination size changed"));
    assert_eq!(
        tokio::fs::read(&destination).await.unwrap(),
        b"operator-changed"
    );

    let _ = tokio::fs::remove_dir_all(root).await;
}

#[test]
fn restore_rollback_revalidates_destination_inside_commit() {
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-commit-race-{job_id}"));
    let destination = root.join("existing.txt");
    let created = root.join("created.txt");
    let snapshot = root.join(".vpsman-restore-existing.bak");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(&snapshot, b"previous").unwrap();
    std::fs::write(&destination, b"changed!").unwrap();
    std::fs::write(&created, b"changed!").unwrap();
    let expected_existing = RestoreRollbackFile {
        archive_path: "/tmp/existing.txt".to_string(),
        destination_path: destination.display().to_string(),
        rollback_path: Some(snapshot.display().to_string()),
        restored_size_bytes: b"restored".len() as u64,
        restored_sha256_hex: payload_hash(b"restored"),
    };
    let expected_created = RestoreRollbackFile {
        archive_path: "/tmp/created.txt".to_string(),
        destination_path: created.display().to_string(),
        rollback_path: None,
        restored_size_bytes: b"restored".len() as u64,
        restored_sha256_hex: payload_hash(b"restored"),
    };

    let replace_error =
        copy_snapshot_into_destination(&snapshot, &destination, 0o600, &expected_existing)
            .unwrap_err();
    assert!(replace_error
        .to_string()
        .contains("content changed before commit"));
    let remove_error = remove_restored_destination(&expected_created).unwrap_err();
    assert!(remove_error
        .to_string()
        .contains("content changed before commit"));
    assert_eq!(std::fs::read(&destination).unwrap(), b"changed!");
    assert_eq!(std::fs::read(&created).unwrap(), b"changed!");
    assert!(std::fs::read_dir(&root).unwrap().all(|entry| {
        !entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".vpsman-restore-rollback-")
    }));

    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn restore_rollback_rejects_symlinked_destination_parent() {
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-rollback-symlink-{job_id}"));
    let real = root.join("real");
    let link = root.join("link");
    let snapshot = root.join(".vpsman-restore-existing.bak");
    tokio::fs::create_dir_all(&real).await.unwrap();
    symlink(&real, &link).unwrap();
    tokio::fs::write(&snapshot, b"old-existing").await.unwrap();
    tokio::fs::write(real.join("existing.txt"), b"new-existing")
        .await
        .unwrap();
    let restored_files = vec![RestoreRollbackFile {
        archive_path: "/tmp/existing.txt".to_string(),
        destination_path: link.join("existing.txt").display().to_string(),
        rollback_path: Some(snapshot.display().to_string()),
        restored_size_bytes: b"new-existing".len() as u64,
        restored_sha256_hex: payload_hash(b"new-existing"),
    }];

    let error = execute_restore_rollback_command(RestoreRollbackCommandInput {
        job_id,
        source_restore_job_id: uuid::Uuid::new_v4(),
        restored_files: &restored_files,
        max_timeout_secs: 5,
        cancel_token: CommandCancelToken::default(),
    })
    .await
    .unwrap_err();

    assert!(error.to_string().contains("real directory"));
    assert_eq!(
        tokio::fs::read(real.join("existing.txt")).await.unwrap(),
        b"new-existing"
    );
    let _ = tokio::fs::remove_dir_all(root).await;
}

#[tokio::test]
async fn restore_rollback_deadline_expires_without_dropping_mutation_future() {
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-restore-timeout-rollback-{job_id}"));
    let destination = root.join("created.txt");
    tokio::fs::create_dir_all(&root).await.unwrap();
    tokio::fs::write(&destination, b"new-created")
        .await
        .unwrap();
    let restored_files = vec![RestoreRollbackFile {
        archive_path: "/tmp/created.txt".to_string(),
        destination_path: destination.display().to_string(),
        rollback_path: None,
        restored_size_bytes: b"new-created".len() as u64,
        restored_sha256_hex: payload_hash(b"new-created"),
    }];

    let error = rollback_successful_restore(
        job_id,
        uuid::Uuid::new_v4(),
        &restored_files,
        time::Instant::now() - Duration::from_millis(1),
        CommandCancelToken::default(),
    )
    .await
    .unwrap_err();

    assert!(error.to_string().contains("restore rollback timed out"));
    assert_eq!(tokio::fs::read(&destination).await.unwrap(), b"new-created");

    let _ = tokio::fs::remove_dir_all(root).await;
}

#[tokio::test]
async fn large_restore_rollback_validates_every_path_before_any_mutation() {
    // One directory containing more files than the old input-path limit.
    let job_id = uuid::Uuid::new_v4();
    let root = std::env::temp_dir().join(format!("vpsman-undo-directory-{job_id}"));
    std::fs::create_dir_all(&root).unwrap();
    let files = (0..100)
        .map(|i| {
            let path = root.join(format!("conf-{i}"));
            std::fs::write(&path, b"abc").unwrap();
            RestoreRollbackFile {
                archive_path: format!("/etc/app/conf-{i}"),
                destination_path: path.display().to_string(),
                rollback_path: None,
                restored_size_bytes: 3,
                restored_sha256_hex: payload_hash(b"abc"),
            }
        })
        .collect::<Vec<_>>();
    let source_restore_job_id = uuid::Uuid::new_v4();
    let attempt = |files| RestoreRollbackCommandInput {
        job_id: uuid::Uuid::new_v4(),
        source_restore_job_id,
        restored_files: files,
        max_timeout_secs: 30,
        cancel_token: CommandCancelToken::default(),
    };
    // Same size, new content. The other 99 must still be there.
    std::fs::write(root.join("conf-99"), b"xyz").unwrap();
    execute_restore_rollback_command(attempt(&files))
        .await
        .unwrap_err();
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 100);
    let response = execute_restore_rollback_command(attempt(&files[..99]))
        .await
        .unwrap();
    assert_eq!(response.last().unwrap().exit_code, Some(0));
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    assert_eq!(std::fs::read(root.join("conf-99")).unwrap(), b"xyz");
    std::fs::remove_dir_all(&root).unwrap();
}
