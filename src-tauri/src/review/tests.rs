use super::*;

async fn setup_fixture() -> (PathBuf, PathBuf, SqlitePool, String) {
    let base = std::env::temp_dir().join(format!(
        "laplace-review-test-{}-{}",
        std::process::id(),
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&base);
    let repo = base.join("repo");
    fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| {
        let out = Command::new("git")
            .args(args)
            .current_dir(&repo)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    git(&["init", "-b", "main"]);
    git(&["config", "user.name", "Laplace Test"]);
    git(&["config", "user.email", "test@laplace.local"]);
    git(&["config", "commit.gpgsign", "false"]);
    fs::write(repo.join("app.ts"), "export const version = 1;\n").unwrap();
    fs::write(repo.join("other.ts"), "export const other = 1;\n").unwrap();
    git(&["add", "."]);
    git(&["commit", "-m", "initial commit"]);

    let root = fs::canonicalize(&repo).unwrap();
    let db_path = base.join("laplace.db");
    let options = SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    MIGRATOR.run(&pool).await.unwrap();
    let change_id = "ch-review-1".to_owned();
    let now = now_ms();
    sqlx::query(
        "INSERT INTO changes (id, project_id, objective, status, created_at, updated_at) VALUES (?, ?, 'Update app version', 'in_review', ?, ?)",
    )
    .bind(&change_id)
    .bind(root.to_string_lossy().as_ref())
    .bind(now)
    .bind(now)
    .execute(&pool)
    .await
    .unwrap();
    (base, root, pool, change_id)
}

#[tokio::test]
async fn interrupted_committing_attempt_reconciles_from_git_state() {
    let (base, root, pool, change_id) = setup_fixture().await;
    let head = read_git_head(&root, "op-h").unwrap();
    let (digest, _) = source_manifest(&root).unwrap();
    let now = now_ms();
    sqlx::query(
        "INSERT INTO integration_attempts (id, change_id, project_id, base_head, approved_source_digest, commit_message, selected_paths_json, status, created_at, updated_at) VALUES ('int-crash', ?, ?, ?, ?, 'Never committed', '[\"app.ts\"]', 'committing', ?, ?)",
    )
    .bind(&change_id)
    .bind(root.to_string_lossy().as_ref())
    .bind(&head)
    .bind(&digest)
    .bind(now)
    .bind(now)
    .execute(&pool)
    .await
    .unwrap();

    let recovered = get_change_review_with_pool(&pool, &root, &change_id, "op-rec")
        .await
        .unwrap();
    assert_eq!(
        recovered.latest_attempt.as_ref().map(|a| a.status.as_str()),
        Some("aborted")
    );
    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn review_checkpoint_and_incremental_diff_tracks_only_post_review_changes() {
    let (base, root, pool, change_id) = setup_fixture().await;
    fs::write(root.join("app.ts"), "export const a = 2;\n").unwrap();
    let (digest_v1, _) = source_manifest(&root).unwrap();
    capture_review_snapshot_with_pool(&pool, &root, &change_id, &digest_v1, "op-snap-1")
        .await
        .unwrap();

    let snap_before = get_change_review_with_pool(&pool, &root, &change_id, "op-rev-1")
        .await
        .unwrap();
    assert_eq!(
        snap_before.last_reviewed_digest.as_deref(),
        Some(digest_v1.as_str())
    );
    assert!(snap_before.changed_since_last_review.is_empty());

    // Revise app.ts after the checkpoint
    fs::write(root.join("app.ts"), "export const a = 3;\n").unwrap();
    let snap_after = get_change_review_with_pool(&pool, &root, &change_id, "op-rev-2")
        .await
        .unwrap();
    assert_eq!(snap_after.changed_since_last_review, vec!["app.ts"]);

    let inc_pair = read_git_file_diff_pair_since_review_with_pool(
        &pool, &root, &change_id, "app.ts", "op-inc",
    )
    .await
    .unwrap();
    assert_eq!(inc_pair.original.as_deref(), Some("export const a = 2;\n"));
    assert_eq!(inc_pair.modified.as_deref(), Some("export const a = 3;\n"));

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn workspace_review_checkpoint_and_revert_preserves_prior_edits() {
    let (base, root, pool, _) = setup_fixture().await;
    let processes = RookProcesses::default();

    // User makes an initial edit
    fs::write(root.join("app.ts"), "export const a = 2;\n").unwrap();
    fs::write(root.join("binary.dat"), [0, 255, 1]).unwrap();
    let cp = save_workspace_checkpoint_with_pool(
        &pool,
        &root,
        Some("Before Rook Build"),
        "automatic",
        "op-cp",
    )
    .await
    .unwrap();
    assert_eq!(
        cp.last_checkpoint_label.as_deref(),
        Some("Before Rook Build")
    );

    // A change back to HEAD still differs from the saved checkpoint.
    fs::write(root.join("app.ts"), "export const version = 1;\n").unwrap();
    let clean_vs_head = get_workspace_review_with_pool(&pool, &root, "op-get-clean")
        .await
        .unwrap();
    assert!(clean_vs_head
        .changed_since_checkpoint
        .contains(&"app.ts".to_owned()));

    // Rook Build edits app.ts, changes binary data, and creates a new file.
    fs::write(root.join("app.ts"), "export const a = 999;\n").unwrap();
    fs::write(root.join("binary.dat"), [8, 7, 6]).unwrap();
    fs::write(root.join("extra.ts"), "export const extra = true;\n").unwrap();

    let after_rook = get_workspace_review_with_pool(&pool, &root, "op-get")
        .await
        .unwrap();
    assert!(after_rook
        .changed_since_checkpoint
        .contains(&"app.ts".to_owned()));
    assert!(after_rook
        .changed_since_checkpoint
        .contains(&"extra.ts".to_owned()));

    // Revert app.ts to checkpoint -> restores user's prior edit (2), NOT HEAD (1)
    let _ = revert_workspace_file_with_pool(
        &pool,
        &processes,
        &root,
        "app.ts",
        "checkpoint",
        cp.selected_checkpoint_id.as_deref(),
        "op-rev-cp",
    )
    .await
    .unwrap();
    assert_eq!(
        fs::read_to_string(root.join("app.ts")).unwrap(),
        "export const a = 2;\n"
    );
    revert_workspace_file_with_pool(
        &pool,
        &processes,
        &root,
        "binary.dat",
        "checkpoint",
        cp.selected_checkpoint_id.as_deref(),
        "op-rev-binary",
    )
    .await
    .unwrap();
    assert_eq!(fs::read(root.join("binary.dat")).unwrap(), [0, 255, 1]);

    // Revert untracked extra.ts to checkpoint -> removes it cleanly
    let _ = revert_workspace_file_with_pool(
        &pool,
        &processes,
        &root,
        "extra.ts",
        "checkpoint",
        cp.selected_checkpoint_id.as_deref(),
        "op-rev-extra",
    )
    .await
    .unwrap();
    assert!(!root.join("extra.ts").exists());

    // Revert app.ts to HEAD -> restores HEAD content (1)
    let _ = revert_workspace_file_with_pool(
        &pool,
        &processes,
        &root,
        "app.ts",
        "head",
        None,
        "op-rev-head",
    )
    .await
    .unwrap();
    assert_eq!(
        fs::read_to_string(root.join("app.ts")).unwrap(),
        "export const version = 1;\n"
    );

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn automatic_checkpoints_prune_without_evicting_selectable_manual_checkpoints() {
    let (base, root, pool, _) = setup_fixture().await;
    let manual = save_workspace_checkpoint_with_pool(
        &pool,
        &root,
        Some("Protected manual point"),
        "manual",
        "op-manual",
    )
    .await
    .unwrap();
    let manual_id = manual.selected_checkpoint_id.unwrap();

    for index in 0..6 {
        fs::write(
            root.join("app.ts"),
            format!("export const version = {index};\n"),
        )
        .unwrap();
        save_workspace_checkpoint_with_pool(
            &pool,
            &root,
            Some(&format!("Automatic {index}")),
            "automatic",
            "op-automatic",
        )
        .await
        .unwrap();
    }

    let selected = get_workspace_review_for_checkpoint_with_pool(
        &pool,
        &root,
        Some(&manual_id),
        "op-selected-manual",
    )
    .await
    .unwrap();
    assert_eq!(
        selected.selected_checkpoint_id.as_deref(),
        Some(manual_id.as_str())
    );
    assert_eq!(
        selected
            .checkpoints
            .iter()
            .filter(|checkpoint| checkpoint.kind == "manual")
            .count(),
        1
    );
    assert_eq!(
        selected
            .checkpoints
            .iter()
            .filter(|checkpoint| checkpoint.kind == "automatic")
            .count(),
        5
    );
    assert_eq!(
        selected
            .checkpoints
            .iter()
            .find(|checkpoint| checkpoint.id == manual_id)
            .unwrap()
            .label,
        "Protected manual point"
    );

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn workspace_review_direct_selective_commit_enforces_guards_and_preserves_unselected() {
    let (base, root, pool, _) = setup_fixture().await;
    let processes = RookProcesses::default();
    fs::write(root.join("app.ts"), "export const a = 42;\n").unwrap();
    fs::write(root.join("other.ts"), "export const other = 7;\n").unwrap();

    let snap = get_workspace_review_with_pool(&pool, &root, "op-ws-1")
        .await
        .unwrap();

    // Without fresh check and allow_unverified = false -> blocked
    let blocked = commit_workspace_review_with_pool(
        &pool,
        &processes,
        &root,
        &["app.ts".to_owned()],
        "Update app",
        &snap.source_digest,
        false,
        "op-ws-2",
    )
    .await
    .unwrap_err();
    assert_eq!(blocked.code, "verification_required");

    // Stale digest -> blocked even with allow_unverified = true
    let stale = commit_workspace_review_with_pool(
        &pool,
        &processes,
        &root,
        &["app.ts".to_owned()],
        "Update app",
        "stale-digest",
        true,
        "op-ws-3",
    )
    .await
    .unwrap_err();
    assert_eq!(stale.code, "source_changed_during_review");

    // Valid commit of ONLY app.ts -> succeeds and leaves other.ts uncommitted
    let committed = commit_workspace_review_with_pool(
        &pool,
        &processes,
        &root,
        &["app.ts".to_owned()],
        "Update app only",
        &snap.source_digest,
        true,
        "op-ws-4",
    )
    .await
    .unwrap();
    assert_eq!(committed.status, "succeeded");
    assert!(committed.commit_sha.is_some());

    let after = get_workspace_review_with_pool(&pool, &root, "op-ws-5")
        .await
        .unwrap();
    assert_eq!(after.changed_files.len(), 1);
    assert_eq!(after.changed_files[0].path, "other.ts");

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn git_identity_saves_repo_config_and_rejects_invalid_input() {
    let (base, root, _pool, _) = setup_fixture().await;
    set_git_identity_at(&root, "  Jane Dev ", "jane@example.com", false, "op-id-1").unwrap();
    assert_eq!(
        git_config_value(&root, "user.name", "op-id-1")
            .unwrap()
            .as_deref(),
        Some("Jane Dev")
    );
    assert_eq!(
        git_config_value(&root, "user.email", "op-id-1")
            .unwrap()
            .as_deref(),
        Some("jane@example.com")
    );
    assert!(set_git_identity_at(&root, "Bad<Name>", "jane@example.com", false, "op-id-2").is_err());
    assert!(set_git_identity_at(&root, "Jane", "not-an-email", false, "op-id-3").is_err());
    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn workspace_review_commit_includes_staged_rename_source() {
    let (base, root, pool, _) = setup_fixture().await;
    let processes = RookProcesses::default();
    Command::new("git")
        .args(["mv", "app.ts", "renamed.ts"])
        .current_dir(&root)
        .output()
        .unwrap();

    let snap = get_workspace_review_with_pool(&pool, &root, "op-rn-1")
        .await
        .unwrap();
    let committed = commit_workspace_review_with_pool(
        &pool,
        &processes,
        &root,
        &["renamed.ts".to_owned()],
        "Rename app",
        &snap.source_digest,
        true,
        "op-rn-2",
    )
    .await
    .unwrap();
    assert_eq!(committed.status, "succeeded");

    let tree = Command::new("git")
        .args(["ls-tree", "--name-only", "HEAD"])
        .current_dir(&root)
        .output()
        .unwrap();
    let names = String::from_utf8_lossy(&tree.stdout).to_string();
    assert!(names.contains("renamed.ts"));
    assert!(!names.contains("app.ts"));

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn hunk_revert_restores_targeted_slice_and_detects_drift() {
    let (base, root, pool, _change_id) = setup_fixture().await;
    let processes = RookProcesses::default();

    fs::write(
        root.join("app.ts"),
        "line 1\nline 2\nline 3\nline 4\nline 5\n",
    )
    .unwrap();
    let git_commit = Command::new("git")
        .args(["commit", "-am", "multi-line baseline"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(git_commit.status.success());

    let modified = "line 1\nline TWO\nline 3\nline FOUR\nline 5\n";
    fs::write(root.join("app.ts"), modified).unwrap();

    // Drift guard rejects stale expected_modified
    let stale = revert_workspace_hunk_with_pool(
        &pool,
        &processes,
        &root,
        "app.ts",
        Some("head"),
        None,
        2,
        1,
        2,
        1,
        "stale content",
        "op-hunk-stale",
    )
    .await
    .unwrap_err();
    assert_eq!(stale.code, "file_modified_since_read");

    // Revert only the first modified hunk (line 2 -> "line TWO")
    revert_workspace_hunk_with_pool(
        &pool,
        &processes,
        &root,
        "app.ts",
        Some("head"),
        None,
        2,
        1,
        2,
        1,
        modified,
        "op-hunk-1",
    )
    .await
    .unwrap();

    let disk_after = fs::read_to_string(root.join("app.ts")).unwrap();
    assert_eq!(disk_after, "line 1\nline 2\nline 3\nline FOUR\nline 5\n");

    let _ = fs::remove_dir_all(&base);
}

#[tokio::test]
async fn blame_commit_history_and_ref_compare_handle_worktree_root_and_invalid_refs() {
    let (base, root, _pool, _change_id) = setup_fixture().await;

    // Second commit modifies app.ts and adds added.ts
    fs::write(
        root.join("app.ts"),
        "export const version = 1;\nexport const two = 2;\n",
    )
    .unwrap();
    fs::write(root.join("added.ts"), "export const added = true;\n").unwrap();
    let add = Command::new("git")
        .args(["add", "."])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(add.status.success());
    let commit2 = Command::new("git")
        .args(["commit", "-m", "feat: add second line and added.ts"])
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(commit2.status.success());

    // Working tree edit on app.ts + untracked file
    fs::write(
        root.join("app.ts"),
        "export const version = 1;\nexport const two = 2;\nexport const local = 3;\n",
    )
    .unwrap();
    fs::write(root.join("untracked.ts"), "export const u = 0;\n").unwrap();

    let blame = get_git_file_blame_at(&root, "app.ts", None, "op-blame-1").unwrap();
    assert_eq!(blame.revision, "WORKTREE");
    assert_eq!(blame.lines.len(), 3);
    let line1_commit = &blame.commits[&blame.lines[0].sha];
    let line3_commit = &blame.commits[&blame.lines[2].sha];
    assert!(!line1_commit.uncommitted);
    assert_eq!(line1_commit.author, "Laplace Test");
    assert!(line3_commit.uncommitted);
    assert_eq!(line3_commit.short_sha, "LOCAL");

    // Untracked file returns clean empty blame
    let untracked_blame = get_git_file_blame_at(&root, "untracked.ts", None, "op-blame-2").unwrap();
    assert!(untracked_blame.lines.is_empty());

    // Commit list returns newest-first with parent SHAs
    let history = list_review_commits_at(&root, None, 10, "op-log").unwrap();
    assert_eq!(history.commits.len(), 2);
    assert_eq!(
        history.commits[0].subject,
        "feat: add second line and added.ts"
    );
    assert_eq!(history.commits[0].parent_shas.len(), 1);
    assert!(history.commits[1].parent_shas.is_empty());

    // Root commit diff against EMPTY_TREE
    let root_sha = &history.commits[1].sha;
    let root_files =
        list_git_ref_diff_files_at(&root, "EMPTY_TREE", root_sha, false, "op-root-diff").unwrap();
    assert_eq!(root_files.len(), 2);
    assert!(root_files
        .iter()
        .any(|f| f.path == "app.ts" && f.status == "added" && f.added_lines == 1));

    // Second commit diff pair against parent
    let head_sha = &history.commits[0].sha;
    let pair = read_git_file_diff_pair_refs_at(
        &root,
        "added.ts",
        root_sha,
        head_sha,
        false,
        "op-ref-pair",
    )
    .unwrap();
    assert_eq!(pair.status, "added");
    assert_eq!(pair.original.as_deref(), Some(""));
    assert_eq!(
        pair.modified.as_deref(),
        Some("export const added = true;\n")
    );

    // Unsafe refs rejected
    let bad_ref =
        list_git_ref_diff_files_at(&root, "--exec=sh", "HEAD", false, "op-bad").unwrap_err();
    assert_eq!(bad_ref.code, "invalid_git_ref");
    let range_ref =
        list_git_ref_diff_files_at(&root, "HEAD~1..HEAD", "HEAD", false, "op-bad2").unwrap_err();
    assert_eq!(range_ref.code, "invalid_git_ref");

    // Merge-base branch comparison isolates feature changes from base branch advances
    let run_git = |args: &[&str]| {
        let out = Command::new("git")
            .args(args)
            .current_dir(&root)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {:?} failed", args);
    };
    run_git(&["checkout", "-b", "feature/review-test"]);
    fs::write(root.join("feature.ts"), "export const feature = 1;\n").unwrap();
    run_git(&["add", "feature.ts"]);
    run_git(&["commit", "-m", "feat: branch change"]);
    run_git(&["checkout", "-"]);
    fs::write(root.join("base-only.ts"), "export const baseOnly = 1;\n").unwrap();
    run_git(&["add", "base-only.ts"]);
    run_git(&["commit", "-m", "chore: base advance"]);
    let two_dot =
        list_git_ref_diff_files_at(&root, "HEAD", "feature/review-test", false, "op-2dot").unwrap();
    assert!(two_dot.iter().any(|f| f.path == "base-only.ts"));
    let merge_base_files =
        list_git_ref_diff_files_at(&root, "HEAD", "feature/review-test", true, "op-3dot").unwrap();
    assert_eq!(
        merge_base_files
            .iter()
            .map(|f| f.path.as_str())
            .collect::<Vec<_>>(),
        vec!["feature.ts"]
    );
    let merge_base_pair = read_git_file_diff_pair_refs_at(
        &root,
        "feature.ts",
        "HEAD",
        "feature/review-test",
        true,
        "op-3dot-pair",
    )
    .unwrap();
    assert_eq!(merge_base_pair.status, "added");
    assert_eq!(
        merge_base_pair.modified.as_deref(),
        Some("export const feature = 1;\n")
    );

    // Untracked subdirectories expand to real files, never trailing-slash directories
    fs::create_dir_all(root.join("nested/sub")).unwrap();
    fs::write(root.join("nested/sub/item.ts"), "export const item = 1;\n").unwrap();
    let status = read_git_status_at(&root, "op-untracked-dir").unwrap();
    assert!(status.files.iter().all(|f| !f.path.ends_with('/')));
    assert!(status.files.iter().any(|f| f.path == "nested/sub/item.ts"));
    let nested_pair =
        read_git_file_diff_pair_at(&root, "nested/sub/item.ts", "op-nested-pair").unwrap();
    assert_eq!(nested_pair.status, "added");
    assert_eq!(
        nested_pair.modified.as_deref(),
        Some("export const item = 1;\n")
    );

    let _ = fs::remove_dir_all(&base);
}
