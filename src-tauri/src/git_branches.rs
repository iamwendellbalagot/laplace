use super::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchContext {
    current_branch: Option<String>,
    head_revision: String,
    branches: Vec<String>,
    dirty: bool,
    operation_in_progress: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SwitchBranchRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    name: String,
    create: bool,
    allow_dirty: bool,
    expected_head: String,
    expected_branch: Option<String>,
}

fn text(request: &GitRequest, args: &[&str]) -> Result<String, IpcError> {
    git_service::run_git(request, args)
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

fn context(request: &GitRequest) -> Result<BranchContext, IpcError> {
    let current = text(request, &["branch", "--show-current"])?;
    let head_revision = text(request, &["rev-parse", "--verify", "HEAD"]).map_err(|_| {
        terminal_error(
            "branch_initial_commit_required",
            "Create an initial commit before using branch controls.",
            &request.operation_id,
        )
    })?;
    let branches = text(
        request,
        &[
            "for-each-ref",
            "--sort=refname",
            "--format=%(refname:strip=2)",
            "refs/heads/",
        ],
    )?
    .lines()
    .map(str::to_owned)
    .collect();
    let dirty = !text(
        request,
        &["status", "--porcelain=v1", "--untracked-files=normal"],
    )?
    .is_empty();
    let root = Path::new(&request.project_id);
    let mut operation_in_progress = false;
    for marker in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "BISECT_LOG",
        "index.lock",
    ] {
        let path = text(request, &["rev-parse", "--git-path", marker])?;
        if root.join(path).exists() {
            operation_in_progress = true;
            break;
        }
    }
    Ok(BranchContext {
        current_branch: if current.is_empty() {
            None
        } else {
            Some(current)
        },
        head_revision,
        branches,
        dirty,
        operation_in_progress,
    })
}

#[tauri::command]
pub(crate) async fn list_local_branches(request: GitRequest) -> Result<BranchContext, IpcError> {
    tauri::async_runtime::spawn_blocking(move || context(&request))
        .await
        .map_err(|_| {
            terminal_error(
                "branch_task_failed",
                "Branch inspection could not finish.",
                "branches",
            )
        })?
}

#[tauri::command]
pub(crate) async fn switch_local_branch(request: SwitchBranchRequest) -> Result<(), IpcError> {
    tauri::async_runtime::spawn_blocking(move || {
        let git = GitRequest {
            schema_version: request.schema_version,
            operation_id: request.operation_id.clone(),
            project_id: request.project_id.clone(),
            untracked_path: None,
        };
        let fail = |code: &str, message: &str| terminal_error(code, message, &request.operation_id);
        // Validate names independently of switch arguments; never resolve remote branches.
        if request.name.starts_with('-') || request.name == "HEAD" || request.name.contains("@{") {
            return Err(fail(
                "branch_name_invalid",
                "Enter a valid local branch name.",
            ));
        }
        git_service::run_git(&git, &["check-ref-format", "--branch", &request.name])
            .map_err(|_| fail("branch_name_invalid", "Enter a valid local branch name."))?;
        let before = context(&git)?;
        if before.operation_in_progress {
            return Err(fail(
                "branch_operation_in_progress",
                "Finish the current Git operation before switching branches.",
            ));
        }
        if before.head_revision != request.expected_head
            || before.current_branch != request.expected_branch
        {
            return Err(fail(
                "branch_context_changed",
                "The current branch changed. Reopen the branch picker and try again.",
            ));
        }
        if before.dirty && !request.allow_dirty {
            return Err(fail(
                "branch_dirty_confirmation_required",
                "Confirm carrying uncommitted changes before switching branches.",
            ));
        }
        if !request.create && !before.branches.contains(&request.name) {
            return Err(fail("branch_not_local", "Select an existing local branch."));
        }
        let mut command = Command::new("git");
        command
            .current_dir(&request.project_id)
            .env("GIT_TERMINAL_PROMPT", "0")
            .args([
                "-c",
                "core.fsmonitor=false",
                "switch",
                "--no-guess",
                "--no-overwrite-ignore",
            ]);
        if request.create {
            command.args(["-c", &request.name]);
        } else {
            command.args(["--", &request.name]);
        }
        let output = command
            .output()
            .map_err(|_| fail("git_unavailable", "Git could not be started."))?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr);
            return Err(fail(
                "branch_switch_failed",
                &format!("Git could not switch branches: {}", detail.trim()),
            ));
        }
        Ok(())
    })
    .await
    .map_err(|_| {
        terminal_error(
            "branch_task_failed",
            "The branch operation could not finish.",
            "branches",
        )
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_branch_creation_switching_and_safety_guards() {
        let root = std::env::temp_dir().join(format!(
            "laplace-branches-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let run = |args: &[&str]| {
            let output = Command::new("git")
                .args(args)
                .current_dir(&root)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        };
        run(&["init", "-b", "main"]);
        run(&["config", "user.email", "laplace@example.invalid"]);
        run(&["config", "user.name", "Laplace Test"]);
        run(&["config", "commit.gpgsign", "false"]);
        fs::write(root.join("file.txt"), "original\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "fixture"]);
        let git = GitRequest {
            schema_version: IPC_SCHEMA_VERSION,
            operation_id: "branch-unit-test".to_owned(),
            project_id: root.to_string_lossy().into_owned(),
            untracked_path: None,
        };
        let initial = context(&git).unwrap();
        assert_eq!(initial.branches, vec!["main"]);
        let request =
            |name: &str, create: bool, allow_dirty: bool, branch: &str| SwitchBranchRequest {
                schema_version: IPC_SCHEMA_VERSION,
                operation_id: "branch-unit-test".to_owned(),
                project_id: git.project_id.clone(),
                name: name.to_owned(),
                create,
                allow_dirty,
                expected_head: initial.head_revision.clone(),
                expected_branch: Some(branch.to_owned()),
            };
        fs::write(root.join("file.txt"), "local edits\n").unwrap();
        assert!(context(&git).unwrap().dirty);
        assert!(
            switch_local_branch(request("feature/demo", true, false, "main"))
                .await
                .is_err()
        );
        switch_local_branch(request("feature/demo", true, true, "main"))
            .await
            .unwrap();
        assert_eq!(
            context(&git).unwrap().current_branch.as_deref(),
            Some("feature/demo")
        );
        assert_eq!(
            fs::read_to_string(root.join("file.txt")).unwrap(),
            "local edits\n"
        );
        assert!(switch_local_branch(request("main", false, true, "main"))
            .await
            .is_err());
        assert!(
            switch_local_branch(request("missing", false, true, "feature/demo"))
                .await
                .is_err()
        );
        assert!(
            switch_local_branch(request("@{-1}", true, true, "feature/demo"))
                .await
                .is_err()
        );
        fs::write(root.join(".git/MERGE_HEAD"), &initial.head_revision).unwrap();
        assert!(context(&git).unwrap().operation_in_progress);
        assert!(
            switch_local_branch(request("main", false, true, "feature/demo"))
                .await
                .is_err()
        );
        fs::remove_file(root.join(".git/MERGE_HEAD")).unwrap();
        fs::write(root.join("generated.txt"), "tracked on feature\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "feature"]);
        let updated = context(&git).unwrap();
        let mut switch = request("main", false, false, "feature/demo");
        switch.expected_head = updated.head_revision;
        switch_local_branch(switch).await.unwrap();
        assert_eq!(
            fs::read_to_string(root.join("file.txt")).unwrap(),
            "original\n"
        );
        fs::write(root.join("file.txt"), "do not overwrite\n").unwrap();
        assert!(
            switch_local_branch(request("feature/demo", false, true, "main"))
                .await
                .is_err()
        );
        assert_eq!(
            context(&git).unwrap().current_branch.as_deref(),
            Some("main")
        );
        assert_eq!(
            fs::read_to_string(root.join("file.txt")).unwrap(),
            "do not overwrite\n"
        );
        fs::write(root.join("file.txt"), "original\n").unwrap();
        fs::write(root.join(".git/info/exclude"), "generated.txt\n").unwrap();
        fs::write(root.join("generated.txt"), "ignored local data\n").unwrap();
        assert!(!context(&git).unwrap().dirty);
        assert!(
            switch_local_branch(request("feature/demo", false, false, "main"))
                .await
                .is_err()
        );
        assert_eq!(
            fs::read_to_string(root.join("generated.txt")).unwrap(),
            "ignored local data\n"
        );
        fs::remove_dir_all(root).unwrap();
    }
}
