use super::*;

const MAX_DIFF_BYTES: usize = 120_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreatePullRequestRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    base_branch: String,
    title: String,
    body: String,
    allow_push: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestContext {
    repository: String,
    head_branch: String,
    base_branch: String,
    commits: Vec<String>,
    diff: String,
    template: String,
    gh_available: bool,
    gh_authenticated: bool,
    existing_pr_url: Option<String>,
    head_published: bool,
    push_remote: String,
}

fn validate_request(operation_id: &str, schema_version: u16) -> Result<(), IpcError> {
    if schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(operation_id) {
        return Err(terminal_error(
            "invalid_pull_request_request",
            "The pull request request is invalid.",
            operation_id,
        ));
    }
    Ok(())
}

fn workspace_root(project_id: &str, operation_id: &str) -> Result<PathBuf, IpcError> {
    let root = fs::canonicalize(project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The Git workspace is no longer available.",
            operation_id,
        )
    })?;
    if !root.join(".git").exists() {
        return Err(terminal_error(
            "not_git_repository",
            "The open workspace is not a Git repository.",
            operation_id,
        ));
    }
    Ok(root)
}

fn run(program: &str, args: &[&str], root: &Path) -> Option<std::process::Output> {
    Command::new(program)
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_PAGER", "cat")
        .env("GH_PROMPT_DISABLED", "1")
        .output()
        .ok()
}

fn stdout_text(output: Option<std::process::Output>) -> String {
    output
        .filter(|result| result.status.success())
        .map(|result| String::from_utf8_lossy(&result.stdout).trim().to_owned())
        .unwrap_or_default()
}

fn find_template(root: &Path) -> String {
    [
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "PULL_REQUEST_TEMPLATE.md",
        "pull_request_template.md",
    ]
    .iter()
    .find_map(|path| fs::read_to_string(root.join(path)).ok())
    .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn get_pull_request_context(
    request: PullRequestRequest,
) -> Result<PullRequestContext, IpcError> {
    validate_request(&request.operation_id, request.schema_version)?;
    let root = workspace_root(&request.project_id, &request.operation_id)?;
    let head_branch = stdout_text(run("git", &["branch", "--show-current"], &root));
    if head_branch.is_empty() {
        return Err(terminal_error(
            "pull_request_detached_head",
            "Switch to a named branch before drafting a pull request.",
            &request.operation_id,
        ));
    }
    let repo_info = run(
        "gh",
        &["repo", "view", "--json", "nameWithOwner,defaultBranchRef"],
        &root,
    );
    let gh_available = repo_info.is_some();
    let gh_authenticated =
        run("gh", &["auth", "status"], &root).is_some_and(|result| result.status.success());
    let remote_default = stdout_text(run(
        "git",
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
        &root,
    ));
    let repo_json: serde_json::Value = repo_info
        .filter(|result| result.status.success())
        .and_then(|result| serde_json::from_slice(&result.stdout).ok())
        .unwrap_or_default();
    let remote_url = stdout_text(run("git", &["remote", "get-url", "origin"], &root));
    let repository = repo_json["nameWithOwner"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| remote_url.trim_end_matches(".git").to_owned());
    let base_branch = repo_json["defaultBranchRef"]["name"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| remote_default.strip_prefix("origin/").map(str::to_owned))
        .unwrap_or_else(|| "main".to_owned());
    let local_base = format!("{base_branch}^{{commit}}");
    let remote_base = format!("origin/{base_branch}^{{commit}}");
    let base_ref = if run("git", &["rev-parse", "--verify", &local_base], &root)
        .is_some_and(|result| result.status.success())
    {
        base_branch.as_str()
    } else if run("git", &["rev-parse", "--verify", &remote_base], &root)
        .is_some_and(|result| result.status.success())
    {
        remote_base.trim_end_matches("^{commit}")
    } else {
        ""
    };
    let range = format!("{base_ref}...HEAD");
    let diff = if base_ref.is_empty() {
        String::new()
    } else {
        stdout_text(run(
            "git",
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                &range,
                "--",
            ],
            &root,
        ))
    };
    let diff = if diff.len() > MAX_DIFF_BYTES {
        let end = diff
            .char_indices()
            .take_while(|(index, _)| *index <= MAX_DIFF_BYTES)
            .last()
            .map(|(index, character)| index + character.len_utf8())
            .unwrap_or_default();
        format!(
            "{}\n[Diff truncated at {MAX_DIFF_BYTES} bytes.]",
            &diff[..end]
        )
    } else {
        diff
    };
    let commits = if base_ref.is_empty() {
        String::new()
    } else {
        stdout_text(run(
            "git",
            &["log", "--format=%s", &format!("{base_ref}..HEAD")],
            &root,
        ))
    }
    .lines()
    .map(str::to_owned)
    .collect();
    let upstream = stdout_text(run(
        "git",
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
        &root,
    ));
    let ahead = stdout_text(run(
        "git",
        &["rev-list", "--count", "@{upstream}..HEAD"],
        &root,
    ));
    let head_published = !upstream.is_empty() && ahead == "0";
    let remote_config_key = format!("branch.{head_branch}.remote");
    let push_remote = stdout_text(run("git", &["config", "--get", &remote_config_key], &root));
    let existing = if gh_authenticated {
        run("gh", &["pr", "view", "--json", "url"], &root)
            .filter(|result| result.status.success())
            .and_then(|result| serde_json::from_slice::<serde_json::Value>(&result.stdout).ok())
            .and_then(|value| value["url"].as_str().map(str::to_owned))
    } else {
        None
    };
    Ok(PullRequestContext {
        repository,
        head_branch,
        base_branch,
        commits,
        diff,
        template: find_template(&root),
        gh_available,
        gh_authenticated,
        existing_pr_url: existing,
        head_published,
        push_remote: if push_remote.is_empty() {
            "origin".to_owned()
        } else {
            push_remote
        },
    })
}

#[tauri::command]
pub(crate) async fn create_draft_pull_request(
    request: CreatePullRequestRequest,
) -> Result<String, IpcError> {
    validate_request(&request.operation_id, request.schema_version)?;
    let root = workspace_root(&request.project_id, &request.operation_id)?;
    if request.title.trim().is_empty() || request.base_branch.trim().is_empty() {
        return Err(terminal_error(
            "pull_request_fields_invalid",
            "Enter a title and base branch.",
            &request.operation_id,
        ));
    }
    let valid_base = run(
        "git",
        &["check-ref-format", "--branch", request.base_branch.trim()],
        &root,
    )
    .is_some_and(|result| result.status.success());
    if !valid_base {
        return Err(terminal_error(
            "pull_request_base_invalid",
            "The base branch name is invalid.",
            &request.operation_id,
        ));
    }
    let authenticated =
        run("gh", &["auth", "status"], &root).is_some_and(|result| result.status.success());
    if !authenticated {
        return Err(terminal_error(
            "github_auth_required",
            "Sign in to GitHub with `gh auth login` before creating a pull request.",
            &request.operation_id,
        ));
    }
    let upstream = stdout_text(run(
        "git",
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
        &root,
    ));
    let ahead = stdout_text(run(
        "git",
        &["rev-list", "--count", "@{upstream}..HEAD"],
        &root,
    ));
    let push_required = upstream.is_empty() || ahead != "0";
    if push_required && !request.allow_push {
        return Err(terminal_error(
            "pull_request_push_confirmation_required",
            "Confirm branch push before creating this pull request.",
            &request.operation_id,
        ));
    }
    if push_required {
        let push_args = if upstream.is_empty() {
            vec!["push", "-u", "origin", "HEAD"]
        } else {
            vec!["push"]
        };
        let pushed = run("git", &push_args, &root).is_some_and(|result| result.status.success());
        if !pushed {
            return Err(terminal_error(
                "pull_request_push_failed",
                "Git could not push this branch to origin.",
                &request.operation_id,
            ));
        }
    }
    let output = run(
        "gh",
        &[
            "pr",
            "create",
            "--draft",
            "--title",
            request.title.trim(),
            "--body",
            &request.body,
            "--base",
            request.base_branch.trim(),
        ],
        &root,
    )
    .filter(|result| result.status.success())
    .ok_or_else(|| {
        terminal_error(
            "pull_request_create_failed",
            "GitHub could not create the draft pull request.",
            &request.operation_id,
        )
    })?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}
