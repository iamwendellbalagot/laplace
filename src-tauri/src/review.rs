use super::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReviewComment {
    pub(crate) id: String,
    pub(crate) change_id: String,
    pub(crate) file_path: String,
    pub(crate) line_number: Option<i64>,
    pub(crate) body: String,
    pub(crate) resolved: bool,
    pub(crate) created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReviewDecision {
    pub(crate) id: String,
    pub(crate) change_id: String,
    pub(crate) source_digest: String,
    pub(crate) head_revision: String,
    pub(crate) decision: String,
    pub(crate) override_reason: Option<String>,
    pub(crate) created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IntegrationAttempt {
    pub(crate) id: String,
    pub(crate) change_id: String,
    pub(crate) project_id: String,
    pub(crate) base_head: String,
    pub(crate) approved_source_digest: String,
    pub(crate) commit_message: String,
    pub(crate) selected_paths: Vec<String>,
    pub(crate) status: String,
    pub(crate) commit_sha: Option<String>,
    pub(crate) error_detail: Option<String>,
    pub(crate) created_at: i64,
    pub(crate) updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitDiffPair {
    pub(crate) path: String,
    pub(crate) status: String,
    pub(crate) kind: ProjectFileReadKind,
    pub(crate) original: Option<String>,
    pub(crate) modified: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangeReviewSnapshot {
    pub(crate) change: ChangeRecord,
    pub(crate) branch: Option<String>,
    pub(crate) head_revision: String,
    pub(crate) source_digest: String,
    pub(crate) changed_files: Vec<GitFileStatus>,
    pub(crate) git_operation_in_progress: bool,
    pub(crate) has_fresh_passing_check: bool,
    pub(crate) approval_valid: bool,
    pub(crate) approval_stale_reason: Option<String>,
    pub(crate) comments: Vec<ReviewComment>,
    pub(crate) latest_decision: Option<ReviewDecision>,
    pub(crate) latest_attempt: Option<IntegrationAttempt>,
    pub(crate) last_reviewed_digest: Option<String>,
    pub(crate) last_reviewed_at: Option<i64>,
    pub(crate) changed_since_last_review: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChangeReviewRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceReviewRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    #[serde(default)]
    checkpoint_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiffPairRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    relative_path: String,
    #[serde(default)]
    change_id: Option<String>,
    #[serde(default)]
    baseline: Option<String>,
    #[serde(default)]
    checkpoint_id: Option<String>,
    #[serde(default)]
    base_ref: Option<String>,
    #[serde(default)]
    head_ref: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBlameCommit {
    pub(crate) sha: String,
    pub(crate) short_sha: String,
    pub(crate) author: String,
    pub(crate) authored_at: i64,
    pub(crate) summary: String,
    pub(crate) uncommitted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBlameLine {
    pub(crate) line: usize,
    pub(crate) sha: String,
    pub(crate) orig_line: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitFileBlame {
    pub(crate) path: String,
    pub(crate) revision: String,
    pub(crate) commits: HashMap<String, GitBlameCommit>,
    pub(crate) lines: Vec<GitBlameLine>,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitFileBlameRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    relative_path: String,
    #[serde(default)]
    revision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReviewCommitSummary {
    pub(crate) sha: String,
    pub(crate) short_sha: String,
    pub(crate) parent_shas: Vec<String>,
    pub(crate) refs: Vec<String>,
    pub(crate) subject: String,
    pub(crate) author: String,
    pub(crate) committed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReviewCommitsSnapshot {
    pub(crate) branch: Option<String>,
    pub(crate) head_sha: String,
    pub(crate) commits: Vec<ReviewCommitSummary>,
    pub(crate) refs: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ListReviewCommitsRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    #[serde(default)]
    relative_path: Option<String>,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitRefDiffFile {
    pub(crate) path: String,
    pub(crate) status: String,
    pub(crate) added_lines: usize,
    pub(crate) removed_lines: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ListGitRefDiffFilesRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    base_ref: String,
    head_ref: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AddCommentRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
    file_path: String,
    #[serde(default)]
    line_number: Option<i64>,
    body: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ToggleCommentRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    comment_id: String,
    resolved: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApproveReviewRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
    expected_source_digest: String,
    #[serde(default)]
    override_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RevisionRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrepareIntegrationRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
    selected_paths: Vec<String>,
    commit_message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExecuteIntegrationRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    change_id: String,
    attempt_id: String,
}

pub(crate) fn canonical_git_root(
    project_id: &str,
    operation_id: &str,
) -> Result<PathBuf, IpcError> {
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
            "Review and integration require a Git repository.",
            operation_id,
        ));
    }
    Ok(root)
}

fn git_read_raw(
    root: &Path,
    args: &[&str],
    operation_id: &str,
) -> Result<std::process::Output, IpcError> {
    Command::new("git")
        .arg("-c")
        .arg("core.fsmonitor=false")
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_PAGER", "cat")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| {
            terminal_error(
                "git_unavailable",
                "Git could not be started. Install Git and try again.",
                operation_id,
            )
        })
}

fn git_write_raw(
    root: &Path,
    args: &[String],
    operation_id: &str,
) -> Result<std::process::Output, IpcError> {
    Command::new("git")
        .arg("-c")
        .arg("core.fsmonitor=false")
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_PAGER", "cat")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| {
            terminal_error(
                "git_unavailable",
                "Git could not be started. Install Git and try again.",
                operation_id,
            )
        })
}

fn read_git_head(root: &Path, operation_id: &str) -> Result<String, IpcError> {
    let output = git_read_raw(root, &["rev-parse", "--verify", "HEAD"], operation_id)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
    } else {
        Ok("UNBORN".to_owned())
    }
}

fn git_operation_in_progress(root: &Path) -> bool {
    let git_dir = root.join(".git");
    if !git_dir.is_dir() {
        return false;
    }
    [
        "MERGE_HEAD",
        "rebase-merge",
        "rebase-apply",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
    ]
    .iter()
    .any(|marker| git_dir.join(marker).exists())
}

fn read_git_status_at(root: &Path, operation_id: &str) -> Result<GitStatusResponse, IpcError> {
    let output = git_read_raw(
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=all",
        ],
        operation_id,
    )?;
    if !output.status.success() {
        return Err(terminal_error(
            "git_failed",
            "Git could not inspect workspace status.",
            operation_id,
        ));
    }
    parse_git_status(&output.stdout, operation_id)
}

pub(crate) fn validate_safe_relative_path(
    relative_path: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    let path = Path::new(relative_path);
    if relative_path.is_empty()
        || relative_path.contains('\0')
        || path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(terminal_error(
            "invalid_relative_path",
            "Select a valid file inside the open repository.",
            operation_id,
        ));
    }
    Ok(())
}

const EMPTY_TREE_SHA: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const ZERO_BLAME_SHA: &str = "0000000000000000000000000000000000000000";

enum RevisionFileRead {
    Missing,
    Text(String),
    NonText(ProjectFileReadKind),
}

fn validate_git_ref_token(raw: &str, operation_id: &str) -> Result<String, IpcError> {
    let trimmed = raw.trim();
    if trimmed == "EMPTY_TREE" || trimmed == EMPTY_TREE_SHA {
        return Ok(EMPTY_TREE_SHA.to_owned());
    }
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 180
        && !trimmed.starts_with('-')
        && !trimmed.starts_with('/')
        && !trimmed.ends_with('/')
        && !trimmed.contains("..")
        && !trimmed.contains("//")
        && trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | '/'));
    if !valid {
        return Err(terminal_error(
            "invalid_git_ref",
            "The Git revision reference is invalid.",
            operation_id,
        ));
    }
    Ok(trimmed.to_owned())
}

fn resolve_git_commit_or_empty_tree(
    root: &Path,
    raw_ref: &str,
    operation_id: &str,
) -> Result<String, IpcError> {
    let token = validate_git_ref_token(raw_ref, operation_id)?;
    if token == EMPTY_TREE_SHA {
        return Ok(EMPTY_TREE_SHA.to_owned());
    }
    let spec = format!("{token}^{{commit}}");
    let output = git_read_raw(
        root,
        &["rev-parse", "--verify", "--end-of-options", &spec],
        operation_id,
    )?;
    if !output.status.success() {
        return Err(terminal_error(
            "git_ref_not_found",
            "The requested Git commit or branch could not be resolved.",
            operation_id,
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

fn read_git_file_at_revision(
    root: &Path,
    rev_sha: &str,
    relative_path: &str,
    operation_id: &str,
) -> Result<RevisionFileRead, IpcError> {
    if rev_sha == EMPTY_TREE_SHA {
        return Ok(RevisionFileRead::Missing);
    }
    let spec = format!("{rev_sha}:{relative_path}");
    let output = git_read_raw(root, &["show", &spec], operation_id)?;
    if !output.status.success() {
        return Ok(RevisionFileRead::Missing);
    }
    if output.stdout.len() as u64 > MAX_PROJECT_FILE_BYTES {
        return Ok(RevisionFileRead::NonText(ProjectFileReadKind::TooLarge));
    }
    if output.stdout.contains(&0) {
        return Ok(RevisionFileRead::NonText(ProjectFileReadKind::Binary));
    }
    match String::from_utf8(output.stdout) {
        Ok(text) => Ok(RevisionFileRead::Text(text)),
        Err(_) => Ok(RevisionFileRead::NonText(ProjectFileReadKind::Binary)),
    }
}

pub(crate) fn read_git_file_diff_pair_at(
    root: &Path,
    relative_path: &str,
    operation_id: &str,
) -> Result<GitDiffPair, IpcError> {
    validate_safe_relative_path(relative_path, operation_id)?;
    let (in_head, original) =
        match read_git_file_at_revision(root, "HEAD", relative_path, operation_id)? {
            RevisionFileRead::Missing => (false, None),
            RevisionFileRead::Text(text) => (true, Some(text)),
            RevisionFileRead::NonText(kind) => {
                return Ok(GitDiffPair {
                    path: relative_path.to_owned(),
                    status: "modified".to_owned(),
                    kind,
                    original: None,
                    modified: None,
                });
            }
        };

    let full_path = root.join(relative_path);
    if !full_path.exists() {
        return Ok(GitDiffPair {
            path: relative_path.to_owned(),
            status: if in_head { "deleted" } else { "missing" }.to_owned(),
            kind: ProjectFileReadKind::Text,
            original: Some(original.unwrap_or_default()),
            modified: Some(String::new()),
        });
    }
    if full_path.is_dir() {
        return Ok(GitDiffPair {
            path: relative_path.to_owned(),
            status: if in_head { "modified" } else { "added" }.to_owned(),
            kind: ProjectFileReadKind::Binary,
            original: None,
            modified: None,
        });
    }

    let disk = read_project_file_contents(&root.to_string_lossy(), relative_path)?;
    if disk.kind != ProjectFileReadKind::Text {
        return Ok(GitDiffPair {
            path: relative_path.to_owned(),
            status: if in_head { "modified" } else { "added" }.to_owned(),
            kind: disk.kind,
            original: None,
            modified: None,
        });
    }

    Ok(GitDiffPair {
        path: relative_path.to_owned(),
        status: if in_head { "modified" } else { "added" }.to_owned(),
        kind: ProjectFileReadKind::Text,
        original: Some(original.unwrap_or_default()),
        modified: Some(disk.content.unwrap_or_default()),
    })
}

pub(crate) fn read_git_file_diff_pair_refs_at(
    root: &Path,
    relative_path: &str,
    base_ref: &str,
    head_ref: &str,
    operation_id: &str,
) -> Result<GitDiffPair, IpcError> {
    validate_safe_relative_path(relative_path, operation_id)?;
    let base_sha = resolve_git_commit_or_empty_tree(root, base_ref, operation_id)?;
    let head_sha = resolve_git_commit_or_empty_tree(root, head_ref, operation_id)?;
    if head_sha == EMPTY_TREE_SHA {
        return Err(terminal_error(
            "invalid_git_ref",
            "Target revision cannot be empty tree.",
            operation_id,
        ));
    }

    let base_read = read_git_file_at_revision(root, &base_sha, relative_path, operation_id)?;
    let head_read = read_git_file_at_revision(root, &head_sha, relative_path, operation_id)?;

    let (in_base, original) = match base_read {
        RevisionFileRead::Missing => (false, None),
        RevisionFileRead::Text(text) => (true, Some(text)),
        RevisionFileRead::NonText(kind) => {
            return Ok(GitDiffPair {
                path: relative_path.to_owned(),
                status: "modified".to_owned(),
                kind,
                original: None,
                modified: None,
            });
        }
    };

    let (in_head, modified) = match head_read {
        RevisionFileRead::Missing => (false, None),
        RevisionFileRead::Text(text) => (true, Some(text)),
        RevisionFileRead::NonText(kind) => {
            return Ok(GitDiffPair {
                path: relative_path.to_owned(),
                status: if in_base { "modified" } else { "added" }.to_owned(),
                kind,
                original: None,
                modified: None,
            });
        }
    };

    let status = match (in_base, in_head) {
        (false, true) => "added",
        (true, false) => "deleted",
        (false, false) => "missing",
        (true, true) => "modified",
    };

    Ok(GitDiffPair {
        path: relative_path.to_owned(),
        status: status.to_owned(),
        kind: ProjectFileReadKind::Text,
        original: Some(original.unwrap_or_default()),
        modified: Some(modified.unwrap_or_default()),
    })
}

fn parse_comment_row(
    row: &sqlx::sqlite::SqliteRow,
    operation_id: &str,
) -> Result<ReviewComment, IpcError> {
    let err = |_| {
        terminal_error(
            "review_record_invalid",
            "A stored review comment is invalid.",
            operation_id,
        )
    };
    Ok(ReviewComment {
        id: row.try_get("id").map_err(err)?,
        change_id: row.try_get("change_id").map_err(err)?,
        file_path: row.try_get("file_path").map_err(err)?,
        line_number: row.try_get("line_number").ok(),
        body: row.try_get("body").map_err(err)?,
        resolved: row.try_get::<i64, _>("resolved").unwrap_or(0) != 0,
        created_at: row.try_get("created_at").map_err(err)?,
    })
}

fn parse_decision_row(
    row: &sqlx::sqlite::SqliteRow,
    operation_id: &str,
) -> Result<ReviewDecision, IpcError> {
    let err = |_| {
        terminal_error(
            "review_record_invalid",
            "A stored review decision is invalid.",
            operation_id,
        )
    };
    Ok(ReviewDecision {
        id: row.try_get("id").map_err(err)?,
        change_id: row.try_get("change_id").map_err(err)?,
        source_digest: row.try_get("source_digest").map_err(err)?,
        head_revision: row.try_get("head_revision").map_err(err)?,
        decision: row.try_get("decision").map_err(err)?,
        override_reason: row.try_get("override_reason").ok(),
        created_at: row.try_get("created_at").map_err(err)?,
    })
}

fn parse_attempt_row(
    row: &sqlx::sqlite::SqliteRow,
    operation_id: &str,
) -> Result<IntegrationAttempt, IpcError> {
    let err = |_| {
        terminal_error(
            "review_record_invalid",
            "A stored integration attempt is invalid.",
            operation_id,
        )
    };
    let paths_json: String = row.try_get("selected_paths_json").map_err(err)?;
    let selected_paths: Vec<String> = serde_json::from_str(&paths_json).map_err(|_| {
        terminal_error(
            "review_record_invalid",
            "Stored integration file selection is invalid.",
            operation_id,
        )
    })?;
    Ok(IntegrationAttempt {
        id: row.try_get("id").map_err(err)?,
        change_id: row.try_get("change_id").map_err(err)?,
        project_id: row.try_get("project_id").map_err(err)?,
        base_head: row.try_get("base_head").map_err(err)?,
        approved_source_digest: row.try_get("approved_source_digest").map_err(err)?,
        commit_message: row.try_get("commit_message").map_err(err)?,
        selected_paths,
        status: row.try_get("status").map_err(err)?,
        commit_sha: row.try_get("commit_sha").ok(),
        error_detail: row.try_get("error_detail").ok(),
        created_at: row.try_get("created_at").map_err(err)?,
        updated_at: row.try_get("updated_at").map_err(err)?,
    })
}

async fn load_change(
    pool: &SqlitePool,
    project_id: &str,
    change_id: &str,
    operation_id: &str,
) -> Result<ChangeRecord, IpcError> {
    let row = sqlx::query(
        "SELECT id, project_id, objective, status, created_at, updated_at FROM changes WHERE id = ? AND project_id = ?",
    )
    .bind(change_id)
    .bind(project_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| terminal_error("change_read_failed", "The Change could not be loaded.", operation_id))?
    .ok_or_else(|| {
        terminal_error(
            "change_missing",
            "This Change no longer exists in the workspace.",
            operation_id,
        )
    })?;
    parse_change_row(&row, operation_id)
}

async fn has_fresh_passing_check(
    pool: &SqlitePool,
    project_id: &str,
    change_id: &str,
    source_digest: &str,
    operation_id: &str,
) -> Result<bool, IpcError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM executions WHERE project_id = ? AND (change_id = ? OR change_id IS NULL) AND status = 'passed' AND source_digest = ?",
    )
    .bind(project_id)
    .bind(change_id)
    .bind(source_digest)
    .fetch_one(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "check_read_failed",
            "Verification records could not be checked.",
            operation_id,
        )
    })?;
    Ok(count > 0)
}

async fn reconcile_committing_attempt(
    pool: &SqlitePool,
    root: &Path,
    attempt: &mut IntegrationAttempt,
    live_head: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    if attempt.status != "committing" {
        return Ok(());
    }
    let now = now_ms();
    let head_message = if live_head != attempt.base_head && live_head != "UNBORN" {
        git_read_raw(root, &["log", "-1", "--format=%B"], operation_id)
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned())
    } else {
        None
    };
    if head_message.as_deref() == Some(attempt.commit_message.trim()) {
        let mut tx = pool.begin().await.map_err(|_| {
            terminal_error(
                "integration_recovery_failed",
                "Interrupted integration could not be reconciled.",
                operation_id,
            )
        })?;
        sqlx::query(
            "UPDATE integration_attempts SET status = 'succeeded', commit_sha = ?, error_detail = NULL, updated_at = ? WHERE id = ?",
        )
        .bind(live_head)
        .bind(now)
        .bind(&attempt.id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            terminal_error(
                "integration_recovery_failed",
                "Interrupted integration could not be reconciled.",
                operation_id,
            )
        })?;
        sqlx::query("UPDATE changes SET status = 'integrated', updated_at = ? WHERE id = ?")
            .bind(now)
            .bind(&attempt.change_id)
            .execute(&mut *tx)
            .await
            .map_err(|_| {
                terminal_error(
                    "integration_recovery_failed",
                    "Change status could not be reconciled.",
                    operation_id,
                )
            })?;
        tx.commit().await.map_err(|_| {
            terminal_error(
                "integration_recovery_failed",
                "Interrupted integration could not be saved.",
                operation_id,
            )
        })?;
        attempt.status = "succeeded".to_owned();
        attempt.commit_sha = Some(live_head.to_owned());
        attempt.error_detail = None;
        attempt.updated_at = now;
    } else {
        let detail = "Integration was interrupted before Git created a commit. Your working tree files were preserved.".to_owned();
        sqlx::query(
            "UPDATE integration_attempts SET status = 'aborted', error_detail = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&detail)
        .bind(now)
        .bind(&attempt.id)
        .execute(pool)
        .await
        .map_err(|_| {
            terminal_error(
                "integration_recovery_failed",
                "Interrupted integration could not be reconciled.",
                operation_id,
            )
        })?;
        attempt.status = "aborted".to_owned();
        attempt.error_detail = Some(detail);
        attempt.updated_at = now;
    }
    Ok(())
}

pub(crate) async fn get_change_review_with_pool(
    pool: &SqlitePool,
    root: &Path,
    change_id: &str,
    operation_id: &str,
) -> Result<ChangeReviewSnapshot, IpcError> {
    let project_id = root.to_string_lossy().into_owned();
    let status = read_git_status_at(root, operation_id)?;
    let head_revision = read_git_head(root, operation_id)?;
    let (source_digest, _) = source_manifest(root)?;
    let op_in_progress = git_operation_in_progress(root);

    let attempt_row = sqlx::query(
        "SELECT id, change_id, project_id, base_head, approved_source_digest, commit_message, selected_paths_json, status, commit_sha, error_detail, created_at, updated_at FROM integration_attempts WHERE change_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(change_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Integration records could not be loaded.",
            operation_id,
        )
    })?;
    let mut latest_attempt = attempt_row
        .as_ref()
        .map(|row| parse_attempt_row(row, operation_id))
        .transpose()?;
    if let Some(attempt) = latest_attempt.as_mut() {
        reconcile_committing_attempt(pool, root, attempt, &head_revision, operation_id).await?;
    }

    let change = load_change(pool, &project_id, change_id, operation_id).await?;
    let comment_rows = sqlx::query(
        "SELECT id, change_id, file_path, line_number, body, resolved, created_at FROM review_comments WHERE change_id = ? ORDER BY created_at ASC",
    )
    .bind(change_id)
    .fetch_all(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Review comments could not be loaded.",
            operation_id,
        )
    })?;
    let comments = comment_rows
        .iter()
        .map(|row| parse_comment_row(row, operation_id))
        .collect::<Result<Vec<_>, _>>()?;

    let decision_row = sqlx::query(
        "SELECT id, change_id, source_digest, head_revision, decision, override_reason, created_at FROM review_decisions WHERE change_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(change_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Review decisions could not be loaded.",
            operation_id,
        )
    })?;
    let latest_decision = decision_row
        .as_ref()
        .map(|row| parse_decision_row(row, operation_id))
        .transpose()?;

    let fresh_pass =
        has_fresh_passing_check(pool, &project_id, change_id, &source_digest, operation_id).await?;

    let (approval_valid, approval_stale_reason) = match latest_decision.as_ref() {
        Some(decision) if decision.decision == "approved" => {
            if decision.source_digest != source_digest {
                (
                    false,
                    Some(
                        "Source files changed after approval. Review the updated diff and approve again."
                            .to_owned(),
                    ),
                )
            } else if decision.head_revision != head_revision {
                (
                    false,
                    Some(
                        "The Git HEAD commit moved after approval. Re-review and approve again."
                            .to_owned(),
                    ),
                )
            } else {
                (true, None)
            }
        }
        _ => (false, None),
    };

    let (last_reviewed_digest, last_reviewed_at, changed_since_last_review) =
        load_last_review_delta(pool, root, change_id, &status.files, operation_id).await?;

    Ok(ChangeReviewSnapshot {
        change,
        branch: status.branch,
        head_revision,
        source_digest,
        changed_files: status.files,
        git_operation_in_progress: op_in_progress,
        has_fresh_passing_check: fresh_pass,
        approval_valid,
        approval_stale_reason,
        comments,
        latest_decision,
        latest_attempt,
        last_reviewed_digest,
        last_reviewed_at,
        changed_since_last_review,
    })
}

pub(crate) async fn capture_review_snapshot_with_pool(
    pool: &SqlitePool,
    root: &Path,
    change_id: &str,
    source_digest: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    let status = read_git_status_at(root, operation_id)?;
    let now = now_ms();
    let snapshot_id = format!(
        "snap-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let project_id = root.to_string_lossy().into_owned();
    let mut tx = pool.begin().await.map_err(|_| {
        terminal_error(
            "review_snapshot_failed",
            "Review checkpoint could not be started.",
            operation_id,
        )
    })?;
    sqlx::query(
        "INSERT INTO review_snapshots (id, change_id, source_digest, created_at) VALUES (?, ?, ?, ?)",
    )
    .bind(&snapshot_id)
    .bind(change_id)
    .bind(source_digest)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_snapshot_failed",
            "Review checkpoint could not be saved.",
            operation_id,
        )
    })?;

    for file in status.files.iter().take(250) {
        if validate_safe_relative_path(&file.path, operation_id).is_err() {
            continue;
        }
        let content = match read_project_file_contents(&project_id, &file.path) {
            Ok(read) if read.kind == ProjectFileReadKind::Text => read.content,
            _ => None,
        };
        sqlx::query(
            "INSERT INTO review_snapshot_files (snapshot_id, file_path, content) VALUES (?, ?, ?)",
        )
        .bind(&snapshot_id)
        .bind(&file.path)
        .bind(content)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            terminal_error(
                "review_snapshot_failed",
                "Review checkpoint file could not be saved.",
                operation_id,
            )
        })?;
    }

    // Keep latest 5 review snapshots per Change
    sqlx::query(
        "DELETE FROM review_snapshots WHERE change_id = ? AND id NOT IN (SELECT id FROM review_snapshots WHERE change_id = ? ORDER BY created_at DESC LIMIT 5)",
    )
    .bind(change_id)
    .bind(change_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_snapshot_failed",
            "Older review checkpoints could not be pruned.",
            operation_id,
        )
    })?;

    tx.commit().await.map_err(|_| {
        terminal_error(
            "review_snapshot_failed",
            "Review checkpoint could not be committed.",
            operation_id,
        )
    })?;
    Ok(())
}

async fn load_last_review_delta(
    pool: &SqlitePool,
    root: &Path,
    change_id: &str,
    changed_files: &[GitFileStatus],
    operation_id: &str,
) -> Result<(Option<String>, Option<i64>, Vec<String>), IpcError> {
    let snap_row = sqlx::query(
        "SELECT id, source_digest, created_at FROM review_snapshots WHERE change_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(change_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Review checkpoint could not be loaded.",
            operation_id,
        )
    })?;
    let Some(row) = snap_row else {
        return Ok((None, None, Vec::new()));
    };
    let snap_id: String = row.try_get("id").unwrap_or_default();
    let snap_digest: String = row.try_get("source_digest").unwrap_or_default();
    let snap_at: i64 = row.try_get("created_at").unwrap_or(0);
    let file_rows =
        sqlx::query("SELECT file_path, content FROM review_snapshot_files WHERE snapshot_id = ?")
            .bind(&snap_id)
            .fetch_all(pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "review_read_failed",
                    "Review checkpoint files could not be loaded.",
                    operation_id,
                )
            })?;
    let mut previous_map: HashMap<String, Option<String>> = HashMap::new();
    for frow in file_rows {
        let path: String = frow.try_get("file_path").unwrap_or_default();
        let content: Option<String> = frow.try_get("content").ok().flatten();
        previous_map.insert(path, content);
    }
    let project_id = root.to_string_lossy().into_owned();
    let mut delta = Vec::new();
    for file in changed_files {
        let live_content = match read_project_file_contents(&project_id, &file.path) {
            Ok(read) if read.kind == ProjectFileReadKind::Text => read.content,
            _ => None,
        };
        match previous_map.get(&file.path) {
            Some(prev) if prev == &live_content => {}
            _ => delta.push(file.path.clone()),
        }
    }
    Ok((Some(snap_digest), Some(snap_at), delta))
}

pub(crate) async fn read_git_file_diff_pair_since_review_with_pool(
    pool: &SqlitePool,
    root: &Path,
    change_id: &str,
    relative_path: &str,
    operation_id: &str,
) -> Result<GitDiffPair, IpcError> {
    let mut pair = read_git_file_diff_pair_at(root, relative_path, operation_id)?;
    let snap_row = sqlx::query(
        "SELECT id FROM review_snapshots WHERE change_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(change_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Review checkpoint could not be loaded.",
            operation_id,
        )
    })?;
    if let Some(row) = snap_row {
        let snap_id: String = row.try_get("id").unwrap_or_default();
        let file_row = sqlx::query(
            "SELECT content FROM review_snapshot_files WHERE snapshot_id = ? AND file_path = ?",
        )
        .bind(&snap_id)
        .bind(relative_path)
        .fetch_optional(pool)
        .await
        .map_err(|_| {
            terminal_error(
                "review_read_failed",
                "Review checkpoint file could not be loaded.",
                operation_id,
            )
        })?;
        if let Some(frow) = file_row {
            let prev: Option<String> = frow.try_get("content").ok().flatten();
            pair.original = prev;
        }
    }
    Ok(pair)
}

pub(crate) async fn approve_change_review_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    change_id: &str,
    expected_source_digest: &str,
    override_reason: Option<&str>,
    operation_id: &str,
) -> Result<ChangeReviewSnapshot, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before approving this Change.",
            operation_id,
        ));
    }
    let project_id = root.to_string_lossy().into_owned();
    let change = load_change(pool, &project_id, change_id, operation_id).await?;
    if matches!(
        change.status,
        ChangeStatus::Integrated | ChangeStatus::Abandoned
    ) {
        return Err(terminal_error(
            "change_not_reviewable",
            "Integrated or abandoned Changes cannot be approved.",
            operation_id,
        ));
    }
    let (live_digest, _) = source_manifest(root)?;
    if live_digest != expected_source_digest {
        return Err(terminal_error(
            "source_changed_during_review",
            "Workspace files changed since this review loaded. Refresh the diff and approve the updated snapshot.",
            operation_id,
        ));
    }
    let head_revision = read_git_head(root, operation_id)?;
    let fresh_pass =
        has_fresh_passing_check(pool, &project_id, change_id, &live_digest, operation_id).await?;
    let trimmed_override = override_reason
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if !fresh_pass && trimmed_override.map(str::len).unwrap_or(0) < 3 {
        return Err(terminal_error(
            "verification_override_required",
            "No fresh passing verification check exists for this source state. Run Verify or enter an explicit override reason.",
            operation_id,
        ));
    }
    if let Some(reason) = trimmed_override {
        if reason.len() > 500 {
            return Err(terminal_error(
                "override_reason_too_long",
                "Override reason must be at most 500 characters.",
                operation_id,
            ));
        }
    }
    let now = now_ms();
    let decision_id = format!(
        "dec-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let mut tx = pool.begin().await.map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Approval could not be recorded.",
            operation_id,
        )
    })?;
    sqlx::query(
        "INSERT INTO review_decisions (id, change_id, source_digest, head_revision, decision, override_reason, created_at) VALUES (?, ?, ?, ?, 'approved', ?, ?)",
    )
    .bind(&decision_id)
    .bind(change_id)
    .bind(&live_digest)
    .bind(&head_revision)
    .bind(trimmed_override)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Approval could not be recorded.",
            operation_id,
        )
    })?;
    sqlx::query("UPDATE changes SET status = 'approved', updated_at = ? WHERE id = ?")
        .bind(now)
        .bind(change_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            terminal_error(
                "review_write_failed",
                "Change status could not be updated.",
                operation_id,
            )
        })?;
    let detail = match trimmed_override {
        Some(reason) => format!(
            "approved {} (override: {})",
            &live_digest[..live_digest.len().min(12)],
            reason
        ),
        None => format!("approved {}", &live_digest[..live_digest.len().min(12)]),
    };
    sqlx::query(
        "INSERT INTO change_activity (change_id, kind, detail, created_at) VALUES (?, 'approved', ?, ?)",
    )
    .bind(change_id)
    .bind(detail)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Approval activity could not be recorded.",
            operation_id,
        )
    })?;
    tx.commit().await.map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Approval could not be saved.",
            operation_id,
        )
    })?;
    let _ =
        capture_review_snapshot_with_pool(pool, root, change_id, &live_digest, operation_id).await;
    get_change_review_with_pool(pool, root, change_id, operation_id).await
}

pub(crate) async fn prepare_change_integration_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    change_id: &str,
    selected_paths: &[String],
    commit_message: &str,
    operation_id: &str,
) -> Result<IntegrationAttempt, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before preparing integration.",
            operation_id,
        ));
    }
    if git_operation_in_progress(root) {
        return Err(terminal_error(
            "git_operation_in_progress",
            "Finish or abort the active Git merge or rebase before integrating.",
            operation_id,
        ));
    }
    let message = commit_message.trim();
    if message.is_empty() || message.len() > 1000 {
        return Err(terminal_error(
            "invalid_commit_message",
            "Enter a commit message between 1 and 1,000 characters.",
            operation_id,
        ));
    }
    let snapshot = get_change_review_with_pool(pool, root, change_id, operation_id).await?;
    if snapshot.head_revision == "UNBORN" {
        return Err(terminal_error(
            "unborn_head",
            "Create an initial Git commit before integrating Changes.",
            operation_id,
        ));
    }
    if !snapshot.approval_valid {
        return Err(terminal_error(
            "approval_required",
            snapshot
                .approval_stale_reason
                .as_deref()
                .unwrap_or("Approve the current source snapshot before preparing integration."),
            operation_id,
        ));
    }
    if selected_paths.is_empty() {
        return Err(terminal_error(
            "no_files_selected",
            "Select at least one changed file to commit.",
            operation_id,
        ));
    }
    let changed_set: HashSet<&str> = snapshot
        .changed_files
        .iter()
        .map(|file| file.path.as_str())
        .collect();
    let mut normalized_paths = Vec::new();
    for path in selected_paths {
        validate_safe_relative_path(path, operation_id)?;
        if !changed_set.contains(path.as_str()) {
            return Err(terminal_error(
                "selected_path_not_changed",
                &format!("'{path}' has no pending changes to commit."),
                operation_id,
            ));
        }
        if !normalized_paths.contains(path) {
            normalized_paths.push(path.clone());
        }
    }
    normalized_paths.sort();

    let now = now_ms();
    let attempt_id = format!(
        "int-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let paths_json = serde_json::to_string(&normalized_paths).map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Integration file list could not be encoded.",
            operation_id,
        )
    })?;
    let project_id = root.to_string_lossy().into_owned();
    sqlx::query(
        "INSERT INTO integration_attempts (id, change_id, project_id, base_head, approved_source_digest, commit_message, selected_paths_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?)",
    )
    .bind(&attempt_id)
    .bind(change_id)
    .bind(&project_id)
    .bind(&snapshot.head_revision)
    .bind(&snapshot.source_digest)
    .bind(message)
    .bind(&paths_json)
    .bind(now)
    .bind(now)
    .execute(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Prepared integration could not be saved.",
            operation_id,
        )
    })?;

    Ok(IntegrationAttempt {
        id: attempt_id,
        change_id: change_id.to_owned(),
        project_id,
        base_head: snapshot.head_revision,
        approved_source_digest: snapshot.source_digest,
        commit_message: message.to_owned(),
        selected_paths: normalized_paths,
        status: "prepared".to_owned(),
        commit_sha: None,
        error_detail: None,
        created_at: now,
        updated_at: now,
    })
}

pub(crate) async fn execute_change_integration_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    change_id: &str,
    attempt_id: &str,
    operation_id: &str,
) -> Result<IntegrationAttempt, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before committing changes.",
            operation_id,
        ));
    }
    if git_operation_in_progress(root) {
        return Err(terminal_error(
            "git_operation_in_progress",
            "Finish or abort the active Git merge or rebase before integrating.",
            operation_id,
        ));
    }
    let project_id = root.to_string_lossy().into_owned();
    let row = sqlx::query(
        "SELECT id, change_id, project_id, base_head, approved_source_digest, commit_message, selected_paths_json, status, commit_sha, error_detail, created_at, updated_at FROM integration_attempts WHERE id = ? AND change_id = ? AND project_id = ?",
    )
    .bind(attempt_id)
    .bind(change_id)
    .bind(&project_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_read_failed",
            "The prepared integration record could not be loaded.",
            operation_id,
        )
    })?
    .ok_or_else(|| {
        terminal_error(
            "integration_missing",
            "The prepared integration record was not found.",
            operation_id,
        )
    })?;
    let mut attempt = parse_attempt_row(&row, operation_id)?;
    if attempt.status != "prepared" {
        return Err(terminal_error(
            "integration_not_prepared",
            "Prepare a fresh integration attempt before committing.",
            operation_id,
        ));
    }
    let live_head = read_git_head(root, operation_id)?;
    if live_head != attempt.base_head {
        return Err(terminal_error(
            "destination_branch_advanced",
            "The destination branch advanced after this integration was prepared. Refresh review, re-approve, and prepare again.",
            operation_id,
        ));
    }
    let (live_digest, _) = source_manifest(root)?;
    if live_digest != attempt.approved_source_digest {
        return Err(terminal_error(
            "source_changed_after_approval",
            "Workspace files changed after approval. Re-review and approve the updated source before committing.",
            operation_id,
        ));
    }

    let committing_at = now_ms();
    sqlx::query(
        "UPDATE integration_attempts SET status = 'committing', updated_at = ? WHERE id = ?",
    )
    .bind(committing_at)
    .bind(&attempt.id)
    .execute(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Integration progress could not be recorded.",
            operation_id,
        )
    })?;

    let mut add_args = vec!["add".to_owned(), "-A".to_owned(), "--".to_owned()];
    add_args.extend(attempt.selected_paths.iter().cloned());
    let add_out = git_write_raw(root, &add_args, operation_id)?;
    if !add_out.status.success() {
        let stderr = String::from_utf8_lossy(&add_out.stderr).trim().to_owned();
        let detail = if stderr.is_empty() {
            "Git could not stage the selected files.".to_owned()
        } else {
            stderr.chars().take(2000).collect()
        };
        let failed_at = now_ms();
        let _ = sqlx::query(
            "UPDATE integration_attempts SET status = 'failed', error_detail = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&detail)
        .bind(failed_at)
        .bind(&attempt.id)
        .execute(pool)
        .await;
        return Err(terminal_error(
            "integration_git_failed",
            &detail,
            operation_id,
        ));
    }

    let mut commit_args = vec![
        "commit".to_owned(),
        "-m".to_owned(),
        attempt.commit_message.clone(),
        "--only".to_owned(),
        "--".to_owned(),
    ];
    commit_args.extend(attempt.selected_paths.iter().cloned());
    let commit_out = git_write_raw(root, &commit_args, operation_id)?;
    if !commit_out.status.success() {
        let stderr = String::from_utf8_lossy(&commit_out.stderr)
            .trim()
            .to_owned();
        let stdout = String::from_utf8_lossy(&commit_out.stdout)
            .trim()
            .to_owned();
        let combined = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            "Git commit failed. Your files were not modified or discarded.".to_owned()
        };
        let detail: String = combined.chars().take(2000).collect();
        let failed_at = now_ms();
        let _ = sqlx::query(
            "UPDATE integration_attempts SET status = 'failed', error_detail = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&detail)
        .bind(failed_at)
        .bind(&attempt.id)
        .execute(pool)
        .await;
        return Err(terminal_error(
            "integration_git_failed",
            &detail,
            operation_id,
        ));
    }

    let commit_sha = read_git_head(root, operation_id)?;
    let finished_at = now_ms();
    let mut tx = pool.begin().await.map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Git created the commit, but Laplace could not record the completion.",
            operation_id,
        )
    })?;
    sqlx::query(
        "UPDATE integration_attempts SET status = 'succeeded', commit_sha = ?, error_detail = NULL, updated_at = ? WHERE id = ?",
    )
    .bind(&commit_sha)
    .bind(finished_at)
    .bind(&attempt.id)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Integration completion could not be saved.",
            operation_id,
        )
    })?;
    sqlx::query("UPDATE changes SET status = 'integrated', updated_at = ? WHERE id = ?")
        .bind(finished_at)
        .bind(change_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            terminal_error(
                "integration_write_failed",
                "Change status could not be updated to integrated.",
                operation_id,
            )
        })?;
    sqlx::query(
        "INSERT INTO change_activity (change_id, kind, detail, created_at) VALUES (?, 'integrated', ?, ?)",
    )
    .bind(change_id)
    .bind(format!("integrated {commit_sha}"))
    .bind(finished_at)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Integration activity could not be saved.",
            operation_id,
        )
    })?;
    tx.commit().await.map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Integration result could not be saved.",
            operation_id,
        )
    })?;

    attempt.status = "succeeded".to_owned();
    attempt.commit_sha = Some(commit_sha);
    attempt.error_detail = None;
    attempt.updated_at = finished_at;
    Ok(attempt)
}

#[tauri::command]
pub(crate) async fn get_change_review(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: ChangeReviewRequest,
) -> Result<ChangeReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The review request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    get_change_review_with_pool(&pool, &root, &request.change_id, &request.operation_id).await
}

#[tauri::command]
pub(crate) async fn read_git_file_diff_pair(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: DiffPairRequest,
) -> Result<GitDiffPair, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_diff_request",
            "The diff request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    if let (Some(base_ref), Some(head_ref)) =
        (request.base_ref.as_deref(), request.head_ref.as_deref())
    {
        return read_git_file_diff_pair_refs_at(
            &root,
            &request.relative_path,
            base_ref,
            head_ref,
            &request.operation_id,
        );
    }
    if request.baseline.as_deref() == Some("last_review") {
        let pool = open_domain_database(&app, &db).await?;
        if let Some(checkpoint_id) = request.checkpoint_id.as_deref() {
            let target_id = ensure_workspace_review_id(&pool, &root, &request.operation_id).await?;
            return read_git_file_diff_pair_since_workspace_checkpoint(
                &pool,
                &root,
                &target_id,
                checkpoint_id,
                &request.relative_path,
                &request.operation_id,
            )
            .await;
        }
        let target_id = match request.change_id.as_deref() {
            Some(change_id) if validate_operation_id(change_id) => change_id.to_owned(),
            _ => ensure_workspace_review_id(&pool, &root, &request.operation_id).await?,
        };
        return read_git_file_diff_pair_since_review_with_pool(
            &pool,
            &root,
            &target_id,
            &request.relative_path,
            &request.operation_id,
        )
        .await;
    }
    read_git_file_diff_pair_at(&root, &request.relative_path, &request.operation_id)
}

pub(crate) async fn read_git_file_diff_pair_since_workspace_checkpoint(
    pool: &SqlitePool,
    root: &Path,
    review_id: &str,
    checkpoint_id: &str,
    relative_path: &str,
    operation_id: &str,
) -> Result<GitDiffPair, IpcError> {
    validate_safe_relative_path(relative_path, operation_id)?;
    let row = sqlx::query("SELECT f.kind, f.content FROM workspace_checkpoint_files f INNER JOIN workspace_checkpoints c ON c.id = f.checkpoint_id WHERE c.id = ? AND c.change_id = ? AND c.complete = 1 AND f.file_path = ?")
        .bind(checkpoint_id)
        .bind(review_id)
        .bind(relative_path)
        .fetch_optional(pool)
        .await
        .map_err(|_| terminal_error("checkpoint_read_failed", "Checkpoint file could not be loaded.", operation_id))?;
    let mut pair = read_git_file_diff_pair_at(root, relative_path, operation_id)?;
    let current_exists = fs::symlink_metadata(root.join(relative_path)).is_ok();
    let baseline = row.map(|row| {
        let kind: String = row.try_get("kind").unwrap_or_default();
        let content: Option<Vec<u8>> = row.try_get("content").ok().flatten();
        (kind, content)
    });
    match baseline {
        Some((kind, Some(content))) if kind == "file" => match String::from_utf8(content) {
            Ok(text) if text.len() as u64 <= MAX_PROJECT_FILE_BYTES => {
                pair.original = Some(text);
                if !current_exists {
                    pair.status = "deleted".to_owned();
                }
            }
            Ok(_) => {
                pair.kind = ProjectFileReadKind::TooLarge;
                pair.original = None;
                pair.modified = None;
            }
            Err(_) => {
                pair.kind = ProjectFileReadKind::Binary;
                pair.original = None;
                pair.modified = None;
            }
        },
        Some((kind, _)) if kind == "missing" => {
            pair.original = None;
            pair.status = "added".to_owned();
        }
        Some((kind, _)) if kind == "symlink" => {
            pair.kind = ProjectFileReadKind::Binary;
            pair.original = None;
            pair.modified = None;
            if !current_exists {
                pair.status = "deleted".to_owned();
            }
        }
        Some(_) => {
            return Err(terminal_error(
                "checkpoint_corrupt",
                "Checkpoint file entry is invalid.",
                operation_id,
            ))
        }
        None => {
            pair.original = None;
            pair.status = "added".to_owned();
        }
    }
    Ok(pair)
}

#[tauri::command]
pub(crate) async fn save_review_checkpoint(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: ChangeReviewRequest,
) -> Result<ChangeReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The review checkpoint request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    let project_id = root.to_string_lossy().into_owned();
    let _ = load_change(
        &pool,
        &project_id,
        &request.change_id,
        &request.operation_id,
    )
    .await?;
    let (live_digest, _) = source_manifest(&root)?;
    capture_review_snapshot_with_pool(
        &pool,
        &root,
        &request.change_id,
        &live_digest,
        &request.operation_id,
    )
    .await?;
    get_change_review_with_pool(&pool, &root, &request.change_id, &request.operation_id).await
}

#[tauri::command]
pub(crate) async fn add_review_comment(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: AddCommentRequest,
) -> Result<ReviewComment, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
    {
        return Err(terminal_error(
            "invalid_comment_request",
            "The review comment request is invalid.",
            &request.operation_id,
        ));
    }
    validate_safe_relative_path(&request.file_path, &request.operation_id)?;
    let body = request.body.trim();
    if body.is_empty() || body.len() > 2000 {
        return Err(terminal_error(
            "invalid_comment_body",
            "Review comments must be between 1 and 2,000 characters.",
            &request.operation_id,
        ));
    }
    if let Some(line) = request.line_number {
        if !(1..=1_000_000).contains(&line) {
            return Err(terminal_error(
                "invalid_comment_line",
                "Line number must be a positive integer.",
                &request.operation_id,
            ));
        }
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    let _ = load_change(
        &pool,
        &root.to_string_lossy(),
        &request.change_id,
        &request.operation_id,
    )
    .await?;
    let now = now_ms();
    let id = format!(
        "cmt-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    sqlx::query(
        "INSERT INTO review_comments (id, change_id, file_path, line_number, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(&id)
    .bind(&request.change_id)
    .bind(&request.file_path)
    .bind(request.line_number)
    .bind(body)
    .bind(now)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "comment_write_failed",
            "The review comment could not be saved.",
            &request.operation_id,
        )
    })?;
    Ok(ReviewComment {
        id,
        change_id: request.change_id,
        file_path: request.file_path,
        line_number: request.line_number,
        body: body.to_owned(),
        resolved: false,
        created_at: now,
    })
}

#[tauri::command]
pub(crate) async fn toggle_review_comment_resolved(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: ToggleCommentRequest,
) -> Result<ReviewComment, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.comment_id)
    {
        return Err(terminal_error(
            "invalid_comment_request",
            "The comment update request is invalid.",
            &request.operation_id,
        ));
    }
    let _ = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    sqlx::query("UPDATE review_comments SET resolved = ? WHERE id = ?")
        .bind(if request.resolved { 1 } else { 0 })
        .bind(&request.comment_id)
        .execute(&pool)
        .await
        .map_err(|_| {
            terminal_error(
                "comment_write_failed",
                "The review comment could not be updated.",
                &request.operation_id,
            )
        })?;
    let row = sqlx::query(
        "SELECT id, change_id, file_path, line_number, body, resolved, created_at FROM review_comments WHERE id = ?",
    )
    .bind(&request.comment_id)
    .fetch_optional(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "comment_read_failed",
            "The review comment could not be loaded.",
            &request.operation_id,
        )
    })?
    .ok_or_else(|| {
        terminal_error(
            "comment_missing",
            "That review comment no longer exists.",
            &request.operation_id,
        )
    })?;
    parse_comment_row(&row, &request.operation_id)
}

#[tauri::command]
pub(crate) async fn approve_change_review(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: ApproveReviewRequest,
) -> Result<ChangeReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
        || request.expected_source_digest.trim().is_empty()
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The approval request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    approve_change_review_with_pool(
        &pool,
        &processes,
        &root,
        &request.change_id,
        &request.expected_source_digest,
        request.override_reason.as_deref(),
        &request.operation_id,
    )
    .await
}

#[tauri::command]
pub(crate) async fn request_change_revision(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: RevisionRequest,
) -> Result<ChangeReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The revision request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    let project_id = root.to_string_lossy().into_owned();
    let change = load_change(
        &pool,
        &project_id,
        &request.change_id,
        &request.operation_id,
    )
    .await?;
    if matches!(
        change.status,
        ChangeStatus::Integrated | ChangeStatus::Abandoned
    ) {
        return Err(terminal_error(
            "change_not_reviewable",
            "Integrated or abandoned Changes cannot request revisions.",
            &request.operation_id,
        ));
    }
    let (live_digest, _) = source_manifest(&root)?;
    let head_revision = read_git_head(&root, &request.operation_id)?;
    let now = now_ms();
    let id = format!(
        "dec-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let note = request
        .note
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let mut tx = pool.begin().await.map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Revision request could not be saved.",
            &request.operation_id,
        )
    })?;
    sqlx::query(
        "INSERT INTO review_decisions (id, change_id, source_digest, head_revision, decision, override_reason, created_at) VALUES (?, ?, ?, ?, 'revision_requested', ?, ?)",
    )
    .bind(&id)
    .bind(&request.change_id)
    .bind(&live_digest)
    .bind(&head_revision)
    .bind(note)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Revision request could not be saved.",
            &request.operation_id,
        )
    })?;
    sqlx::query("UPDATE changes SET status = 'active', updated_at = ? WHERE id = ?")
        .bind(now)
        .bind(&request.change_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| {
            terminal_error(
                "review_write_failed",
                "Change status could not be returned to active.",
                &request.operation_id,
            )
        })?;
    sqlx::query(
        "INSERT INTO change_activity (change_id, kind, detail, created_at) VALUES (?, 'revision_requested', ?, ?)",
    )
    .bind(&request.change_id)
    .bind(note.unwrap_or("revision requested"))
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Revision activity could not be saved.",
            &request.operation_id,
        )
    })?;
    tx.commit().await.map_err(|_| {
        terminal_error(
            "review_write_failed",
            "Revision request could not be committed.",
            &request.operation_id,
        )
    })?;
    let _ = capture_review_snapshot_with_pool(
        &pool,
        &root,
        &request.change_id,
        &live_digest,
        &request.operation_id,
    )
    .await;
    get_change_review_with_pool(&pool, &root, &request.change_id, &request.operation_id).await
}

#[tauri::command]
pub(crate) async fn prepare_change_integration(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: PrepareIntegrationRequest,
) -> Result<IntegrationAttempt, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
    {
        return Err(terminal_error(
            "invalid_integration_request",
            "The integration preparation request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    prepare_change_integration_with_pool(
        &pool,
        &processes,
        &root,
        &request.change_id,
        &request.selected_paths,
        &request.commit_message,
        &request.operation_id,
    )
    .await
}

#[tauri::command]
pub(crate) async fn execute_change_integration(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: ExecuteIntegrationRequest,
) -> Result<IntegrationAttempt, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.change_id)
        || !validate_operation_id(&request.attempt_id)
    {
        return Err(terminal_error(
            "invalid_integration_request",
            "The integration execution request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    execute_change_integration_with_pool(
        &pool,
        &processes,
        &root,
        &request.change_id,
        &request.attempt_id,
        &request.operation_id,
    )
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceReviewSnapshot {
    pub(crate) review_id: String,
    pub(crate) branch: Option<String>,
    pub(crate) head_revision: String,
    pub(crate) source_digest: String,
    pub(crate) changed_files: Vec<GitFileStatus>,
    pub(crate) git_operation_in_progress: bool,
    pub(crate) has_fresh_passing_check: bool,
    pub(crate) comments: Vec<ReviewComment>,
    pub(crate) last_checkpoint_digest: Option<String>,
    pub(crate) last_checkpoint_label: Option<String>,
    pub(crate) last_checkpoint_at: Option<i64>,
    pub(crate) changed_since_checkpoint: Vec<String>,
    pub(crate) checkpoints: Vec<WorkspaceCheckpointInfo>,
    pub(crate) selected_checkpoint_id: Option<String>,
    pub(crate) last_commit_sha: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceCheckpointInfo {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) kind: String,
    pub(crate) base_head: String,
    pub(crate) source_digest: String,
    pub(crate) file_count: usize,
    pub(crate) payload_bytes: u64,
    pub(crate) created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveWorkspaceCheckpointRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    kind: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeleteWorkspaceCheckpointRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    checkpoint_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AddWorkspaceCommentRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    file_path: String,
    #[serde(default)]
    line_number: Option<i64>,
    body: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RevertFileRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    relative_path: String,
    target: String,
    #[serde(default)]
    checkpoint_id: Option<String>,
    #[serde(default)]
    expected_modified: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RevertHunkRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    relative_path: String,
    #[serde(default)]
    baseline: Option<String>,
    #[serde(default)]
    checkpoint_id: Option<String>,
    old_start: usize,
    old_count: usize,
    new_start: usize,
    new_count: usize,
    expected_modified: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommitWorkspaceReviewRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    selected_paths: Vec<String>,
    commit_message: String,
    expected_source_digest: String,
    #[serde(default)]
    allow_unverified: bool,
}

pub(crate) async fn ensure_workspace_review_id(
    pool: &SqlitePool,
    root: &Path,
    operation_id: &str,
) -> Result<String, IpcError> {
    let project_id = root.to_string_lossy().into_owned();
    let hash = format!("{:x}", Sha256::digest(project_id.as_bytes()));
    let review_id = format!("ws-rev-{}", &hash[..12]);
    let now = now_ms();
    sqlx::query(
        "INSERT OR IGNORE INTO changes (id, project_id, objective, status, created_at, updated_at) VALUES (?, ?, 'Working tree review', 'in_review', ?, ?)",
    )
    .bind(&review_id)
    .bind(&project_id)
    .bind(now)
    .bind(now)
    .execute(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_init_failed",
            "Workspace review session could not be prepared.",
            operation_id,
        )
    })?;
    Ok(review_id)
}

async fn list_workspace_checkpoints(
    pool: &SqlitePool,
    review_id: &str,
    operation_id: &str,
) -> Result<Vec<WorkspaceCheckpointInfo>, IpcError> {
    let rows = sqlx::query("SELECT id, label, kind, base_head, source_digest, file_count, payload_bytes, created_at FROM workspace_checkpoints WHERE change_id = ? AND complete = 1 ORDER BY created_at DESC, id DESC")
        .bind(review_id)
        .fetch_all(pool)
        .await
        .map_err(|_| terminal_error("checkpoint_read_failed", "Workspace checkpoints could not be loaded.", operation_id))?;
    Ok(rows
        .into_iter()
        .map(|row| WorkspaceCheckpointInfo {
            id: row.try_get("id").unwrap_or_default(),
            label: row
                .try_get("label")
                .unwrap_or_else(|_| "Checkpoint".to_owned()),
            kind: row.try_get("kind").unwrap_or_else(|_| "manual".to_owned()),
            base_head: row.try_get("base_head").unwrap_or_default(),
            source_digest: row.try_get("source_digest").unwrap_or_default(),
            file_count: row
                .try_get::<i64, _>("file_count")
                .unwrap_or_default()
                .max(0) as usize,
            payload_bytes: row
                .try_get::<i64, _>("payload_bytes")
                .unwrap_or_default()
                .max(0) as u64,
            created_at: row.try_get("created_at").unwrap_or_default(),
        })
        .collect())
}

async fn compare_workspace_to_checkpoint(
    pool: &SqlitePool,
    root: &Path,
    checkpoint: &WorkspaceCheckpointInfo,
    operation_id: &str,
) -> Result<Vec<String>, IpcError> {
    let saved_rows = sqlx::query("SELECT file_path, kind, content, executable FROM workspace_checkpoint_files WHERE checkpoint_id = ?")
        .bind(&checkpoint.id)
        .fetch_all(pool)
        .await
        .map_err(|_| terminal_error("checkpoint_read_failed", "Checkpoint contents could not be loaded.", operation_id))?;
    let mut saved = HashMap::new();
    for row in saved_rows {
        let path: String = row.try_get("file_path").unwrap_or_default();
        let kind: String = row.try_get("kind").unwrap_or_default();
        let content: Option<Vec<u8>> = row.try_get("content").ok().flatten();
        let executable: i64 = row.try_get("executable").unwrap_or_default();
        saved.insert(path, (kind, content, executable != 0));
    }

    let output = Command::new("git")
        .args([
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
        ])
        .current_dir(root)
        .output()
        .map_err(|_| {
            terminal_error(
                "checkpoint_git_failed",
                "Git could not list workspace files.",
                operation_id,
            )
        })?;
    if !output.status.success() {
        return Err(terminal_error(
            "checkpoint_git_failed",
            "Git could not list non-ignored workspace files.",
            operation_id,
        ));
    }
    let current_paths = output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .map(|path| {
            std::str::from_utf8(path).map(str::to_owned).map_err(|_| {
                terminal_error(
                    "checkpoint_path_unsupported",
                    "A workspace path is not valid UTF-8.",
                    operation_id,
                )
            })
        })
        .collect::<Result<HashSet<_>, _>>()?;
    let mut all_paths: HashSet<String> = saved.keys().cloned().collect();
    all_paths.extend(current_paths.iter().cloned());
    let mut changed = Vec::new();
    for path in all_paths {
        let current = if current_paths.contains(&path) {
            read_checkpoint_entry(root, &path, operation_id)?
        } else {
            ("missing".to_owned(), None, false)
        };
        if saved.get(&path) != Some(&current) {
            changed.push(path);
        }
    }
    changed.sort();
    Ok(changed)
}

fn read_checkpoint_entry(
    root: &Path,
    relative: &str,
    operation_id: &str,
) -> Result<(String, Option<Vec<u8>>, bool), IpcError> {
    workspace_checkpoint::ensure_safe_parent_chain(root, relative, operation_id)?;
    let full_path = root.join(relative);
    let metadata = match fs::symlink_metadata(&full_path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(("missing".to_owned(), None, false));
        }
        Err(_) => {
            return Err(terminal_error(
                "checkpoint_file_read_failed",
                "A workspace file could not be inspected.",
                operation_id,
            ))
        }
    };
    if metadata.file_type().is_symlink() {
        let target = fs::read_link(&full_path).map_err(|_| {
            terminal_error(
                "checkpoint_file_read_failed",
                "A symbolic-link target could not be read.",
                operation_id,
            )
        })?;
        let target = target.to_str().ok_or_else(|| {
            terminal_error(
                "checkpoint_path_unsupported",
                "A symbolic-link target is not valid UTF-8.",
                operation_id,
            )
        })?;
        return Ok((
            "symlink".to_owned(),
            Some(target.as_bytes().to_vec()),
            false,
        ));
    }
    if !metadata.is_file() {
        return Err(terminal_error(
            "checkpoint_file_type_unsupported",
            "Checkpoint supports regular files and symbolic links only.",
            operation_id,
        ));
    }
    let content = fs::read(&full_path).map_err(|_| {
        terminal_error(
            "checkpoint_file_read_failed",
            "A workspace file could not be read.",
            operation_id,
        )
    })?;
    Ok(("file".to_owned(), Some(content), is_executable(&metadata)))
}

#[cfg(unix)]
fn is_executable(metadata: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    metadata.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn is_executable(_: &fs::Metadata) -> bool {
    false
}

pub(crate) async fn get_workspace_review_with_pool(
    pool: &SqlitePool,
    root: &Path,
    operation_id: &str,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    get_workspace_review_for_checkpoint_with_pool(pool, root, None, operation_id).await
}

pub(crate) async fn get_workspace_review_for_checkpoint_with_pool(
    pool: &SqlitePool,
    root: &Path,
    checkpoint_id: Option<&str>,
    operation_id: &str,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    let review_id = ensure_workspace_review_id(pool, root, operation_id).await?;
    let snapshot = get_change_review_with_pool(pool, root, &review_id, operation_id).await?;
    let label_row = sqlx::query(
        "SELECT detail FROM change_activity WHERE change_id = ? AND kind = 'checkpoint' ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&review_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "review_read_failed",
            "Checkpoint metadata could not be loaded.",
            operation_id,
        )
    })?;
    let last_checkpoint_label = label_row
        .and_then(|row| row.try_get::<String, _>("detail").ok())
        .filter(|value| !value.trim().is_empty());
    let last_commit_sha = snapshot
        .latest_attempt
        .as_ref()
        .filter(|attempt| attempt.status == "succeeded")
        .and_then(|attempt| attempt.commit_sha.clone());

    let checkpoints = list_workspace_checkpoints(pool, &review_id, operation_id).await?;
    let selected = checkpoint_id
        .and_then(|id| checkpoints.iter().find(|checkpoint| checkpoint.id == id))
        .or_else(|| checkpoints.first());
    let selected_checkpoint_id = selected.map(|item| item.id.clone());
    let changed_since_checkpoint = if let Some(checkpoint) = selected {
        compare_workspace_to_checkpoint(pool, root, checkpoint, operation_id).await?
    } else {
        snapshot.changed_since_last_review
    };

    Ok(WorkspaceReviewSnapshot {
        review_id,
        branch: snapshot.branch,
        head_revision: snapshot.head_revision,
        source_digest: snapshot.source_digest,
        changed_files: snapshot.changed_files,
        git_operation_in_progress: snapshot.git_operation_in_progress,
        has_fresh_passing_check: snapshot.has_fresh_passing_check,
        comments: snapshot.comments,
        last_checkpoint_digest: selected
            .map(|checkpoint| checkpoint.source_digest.clone())
            .or(snapshot.last_reviewed_digest),
        last_checkpoint_label: selected
            .map(|checkpoint| checkpoint.label.clone())
            .or(last_checkpoint_label),
        last_checkpoint_at: selected
            .map(|checkpoint| checkpoint.created_at)
            .or(snapshot.last_reviewed_at),
        changed_since_checkpoint,
        checkpoints,
        selected_checkpoint_id,
        last_commit_sha,
    })
}

pub(crate) async fn save_workspace_checkpoint_with_pool(
    pool: &SqlitePool,
    root: &Path,
    label: Option<&str>,
    kind: &str,
    operation_id: &str,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    let review_id = ensure_workspace_review_id(pool, root, operation_id).await?;
    let kind = match kind {
        "automatic" => "automatic",
        _ => "manual",
    };
    let base_head = read_git_head(root, operation_id)?;
    let captured = workspace_checkpoint::capture_workspace(root, operation_id)?;
    let captured_digest = captured.digest.clone();
    let captured_bytes = captured.payload_bytes;
    let captured_count = captured.files.len();
    let clean_label =
        label
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or(if kind == "automatic" {
                "Before Rook Build"
            } else {
                "Manual checkpoint"
            });
    if clean_label.len() > 80 {
        return Err(terminal_error(
            "checkpoint_label_invalid",
            "Checkpoint labels must be 80 bytes or fewer.",
            operation_id,
        ));
    }
    let now = now_ms();
    let checkpoint_id = format!(
        "cp-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let mut tx = pool.begin().await.map_err(|_| {
        terminal_error(
            "checkpoint_write_failed",
            "Checkpoint could not be started.",
            operation_id,
        )
    })?;
    sqlx::query("INSERT INTO workspace_checkpoints (id, change_id, label, kind, source_digest, base_head, file_count, payload_bytes, complete, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)")
        .bind(&checkpoint_id)
        .bind(&review_id)
        .bind(clean_label)
        .bind(kind)
        .bind(&captured_digest)
        .bind(&base_head)
        .bind(captured_count as i64)
        .bind(captured_bytes as i64)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|_| terminal_error("checkpoint_write_failed", "Checkpoint metadata could not be saved.", operation_id))?;
    for file in &captured.files {
        sqlx::query("INSERT INTO workspace_checkpoint_files (checkpoint_id, file_path, kind, content, executable) VALUES (?, ?, ?, ?, ?)")
            .bind(&checkpoint_id)
            .bind(&file.path)
            .bind(file.kind)
            .bind(file.content.as_deref())
            .bind(i64::from(file.executable))
            .execute(&mut *tx)
            .await
            .map_err(|_| terminal_error("checkpoint_write_failed", "Checkpoint file could not be saved.", operation_id))?;
    }
    if kind == "automatic" {
        sqlx::query("DELETE FROM workspace_checkpoints WHERE change_id = ? AND kind = 'automatic' AND id NOT IN (SELECT id FROM workspace_checkpoints WHERE change_id = ? AND kind = 'automatic' ORDER BY created_at DESC, id DESC LIMIT 5)")
            .bind(&review_id)
            .bind(&review_id)
            .execute(&mut *tx)
            .await
            .map_err(|_| terminal_error("checkpoint_write_failed", "Old automatic checkpoints could not be pruned.", operation_id))?;
    }
    drop(captured);
    let verified = workspace_checkpoint::capture_workspace(root, operation_id)?;
    if verified.digest != captured_digest || read_git_head(root, operation_id)? != base_head {
        return Err(terminal_error(
            "workspace_changed_during_checkpoint",
            "Workspace changed while checkpoint was being captured. Retry after edits settle.",
            operation_id,
        ));
    }
    drop(verified);
    tx.commit().await.map_err(|_| {
        terminal_error(
            "checkpoint_write_failed",
            "Checkpoint could not be committed.",
            operation_id,
        )
    })?;
    get_workspace_review_with_pool(pool, root, operation_id).await
}

pub(crate) async fn revert_workspace_file_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    relative_path: &str,
    target: &str,
    checkpoint_id: Option<&str>,
    operation_id: &str,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before reverting files.",
            operation_id,
        ));
    }
    if git_operation_in_progress(root) {
        return Err(terminal_error(
            "git_operation_in_progress",
            "Finish or abort the active Git merge or rebase before reverting files.",
            operation_id,
        ));
    }
    validate_safe_relative_path(relative_path, operation_id)?;
    workspace_checkpoint::ensure_safe_parent_chain(root, relative_path, operation_id)?;
    let full_path = root.join(relative_path);

    match target {
        "head" => {
            let spec = format!("HEAD:{relative_path}");
            let in_head = git_read_raw(root, &["cat-file", "-e", &spec], operation_id)?
                .status
                .success();
            if in_head {
                let output = git_write_raw(
                    root,
                    &[
                        "checkout".to_owned(),
                        "HEAD".to_owned(),
                        "--".to_owned(),
                        relative_path.to_owned(),
                    ],
                    operation_id,
                )?;
                if !output.status.success() {
                    let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                    return Err(terminal_error(
                        "revert_failed",
                        if detail.is_empty() {
                            "Git could not revert this file to HEAD."
                        } else {
                            &detail
                        },
                        operation_id,
                    ));
                }
            } else if full_path.is_file() {
                fs::remove_file(&full_path).map_err(|_| {
                    terminal_error(
                        "revert_failed",
                        "Untracked file could not be removed.",
                        operation_id,
                    )
                })?;
            }
        }
        "checkpoint" => {
            let tracked = git_read_raw(
                root,
                &["ls-files", "--error-unmatch", "--", relative_path],
                operation_id,
            )?
            .status
            .success();
            if !tracked {
                let ignored = git_read_raw(
                    root,
                    &["check-ignore", "-q", "--", relative_path],
                    operation_id,
                )?
                .status
                .success();
                if ignored {
                    return Err(terminal_error(
                        "checkpoint_path_ignored",
                        "Ignored untracked files are outside checkpoint restore scope.",
                        operation_id,
                    ));
                }
            }
            let review_id = ensure_workspace_review_id(pool, root, operation_id).await?;
            let snap_row = sqlx::query("SELECT id FROM workspace_checkpoints WHERE change_id = ? AND complete = 1 AND (? IS NULL OR id = ?) ORDER BY created_at DESC LIMIT 1")
            .bind(&review_id)
            .bind(checkpoint_id)
            .bind(checkpoint_id)
            .fetch_optional(pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "revert_failed",
                    "Last checkpoint could not be read.",
                    operation_id,
                )
            })?
            .ok_or_else(|| {
                terminal_error(
                    "checkpoint_missing",
                    "Selected complete checkpoint no longer exists.",
                    operation_id,
                )
            })?;
            let snap_id: String = snap_row.try_get("id").unwrap_or_default();
            let file_row = sqlx::query("SELECT kind, content, executable FROM workspace_checkpoint_files WHERE checkpoint_id = ? AND file_path = ?")
            .bind(&snap_id)
            .bind(relative_path)
            .fetch_optional(pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "revert_failed",
                    "Checkpoint file content could not be read.",
                    operation_id,
                )
            })?;
            if let Some(row) = file_row {
                let saved_kind: String = row.try_get("kind").unwrap_or_default();
                let saved_content: Option<Vec<u8>> = row.try_get("content").ok().flatten();
                let executable: i64 = row.try_get("executable").unwrap_or_default();
                match (saved_kind.as_str(), saved_content) {
                    ("file", Some(content)) => {
                        if let Some(parent) = full_path.parent() {
                            fs::create_dir_all(parent).map_err(|_| terminal_error("revert_failed", "Parent directory could not be prepared for checkpoint restore.", operation_id))?;
                        }
                        let tmp_path = full_path.with_file_name(format!(
                            ".laplace-restore-{}-{}.tmp",
                            std::process::id(),
                            EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
                        ));
                        fs::write(&tmp_path, &content).map_err(|_| {
                            terminal_error(
                                "revert_failed",
                                "Could not write checkpoint file content.",
                                operation_id,
                            )
                        })?;
                        #[cfg(unix)]
                        {
                            use std::os::unix::fs::PermissionsExt;
                            let mode = if executable != 0 { 0o755 } else { 0o644 };
                            fs::set_permissions(&tmp_path, fs::Permissions::from_mode(mode))
                                .map_err(|_| {
                                    terminal_error(
                                        "revert_failed",
                                        "Checkpoint file permissions could not be restored.",
                                        operation_id,
                                    )
                                })?;
                        }
                        if let Ok(metadata) = fs::symlink_metadata(&full_path) {
                            if metadata.is_dir() && !metadata.file_type().is_symlink() {
                                let _ = fs::remove_file(&tmp_path);
                                return Err(terminal_error(
                                    "revert_failed",
                                    "A directory blocks checkpoint file restore.",
                                    operation_id,
                                ));
                            }
                            if metadata.file_type().is_symlink() {
                                fs::remove_file(&full_path).map_err(|_| {
                                    terminal_error(
                                        "revert_failed",
                                        "Existing symbolic link could not be replaced.",
                                        operation_id,
                                    )
                                })?;
                            }
                        }
                        fs::rename(&tmp_path, &full_path).map_err(|_| {
                            let _ = fs::remove_file(&tmp_path);
                            terminal_error(
                                "revert_failed",
                                "Checkpoint file could not replace the workspace file.",
                                operation_id,
                            )
                        })?;
                    }
                    ("symlink", Some(content)) => {
                        let target = std::str::from_utf8(&content).map_err(|_| {
                            terminal_error(
                                "checkpoint_corrupt",
                                "Checkpoint symbolic-link target is invalid.",
                                operation_id,
                            )
                        })?;
                        if let Some(parent) = full_path.parent() {
                            fs::create_dir_all(parent).map_err(|_| terminal_error("revert_failed", "Parent directory could not be prepared for checkpoint restore.", operation_id))?;
                        }
                        if let Ok(metadata) = fs::symlink_metadata(&full_path) {
                            if metadata.is_dir() && !metadata.file_type().is_symlink() {
                                return Err(terminal_error(
                                    "revert_failed",
                                    "A directory blocks symbolic-link restore.",
                                    operation_id,
                                ));
                            }
                            if metadata.file_type().is_symlink() || metadata.is_file() {
                                fs::remove_file(&full_path).map_err(|_| terminal_error("revert_failed", "Existing file could not be replaced by checkpoint symbolic link.", operation_id))?;
                            }
                        }
                        #[cfg(unix)]
                        std::os::unix::fs::symlink(target, &full_path).map_err(|_| {
                            terminal_error(
                                "revert_failed",
                                "Checkpoint symbolic link could not be restored.",
                                operation_id,
                            )
                        })?;
                        #[cfg(not(unix))]
                        return Err(terminal_error(
                            "checkpoint_symlink_unsupported",
                            "Symbolic-link restore is not supported on this platform.",
                            operation_id,
                        ));
                    }
                    ("missing", _) => match fs::symlink_metadata(&full_path) {
                        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {
                            return Err(terminal_error(
                                "revert_failed",
                                "A directory blocks checkpoint deletion.",
                                operation_id,
                            ))
                        }
                        Ok(_) => fs::remove_file(&full_path).map_err(|_| {
                            terminal_error(
                                "revert_failed",
                                "Workspace file could not be removed to match checkpoint.",
                                operation_id,
                            )
                        })?,
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(_) => {
                            return Err(terminal_error(
                                "revert_failed",
                                "Workspace path could not be inspected before checkpoint restore.",
                                operation_id,
                            ))
                        }
                    },
                    _ => {
                        return Err(terminal_error(
                            "checkpoint_corrupt",
                            "Checkpoint contains an invalid file entry.",
                            operation_id,
                        ))
                    }
                }
            } else {
                let complete: i64 =
                    sqlx::query_scalar("SELECT complete FROM workspace_checkpoints WHERE id = ?")
                        .bind(&snap_id)
                        .fetch_one(pool)
                        .await
                        .unwrap_or(0);
                if complete != 1 {
                    return Err(terminal_error("legacy_checkpoint_unsafe", "Legacy partial checkpoints cannot safely restore files. Create a new complete checkpoint.", operation_id));
                }
                match fs::symlink_metadata(&full_path) {
                    Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {
                        return Err(terminal_error(
                            "revert_failed",
                            "A directory blocks checkpoint deletion.",
                            operation_id,
                        ))
                    }
                    Ok(_) => fs::remove_file(&full_path).map_err(|_| {
                        terminal_error(
                            "revert_failed",
                            "Workspace file could not be removed to match checkpoint.",
                            operation_id,
                        )
                    })?,
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => {
                        return Err(terminal_error(
                            "revert_failed",
                            "Workspace path could not be inspected before checkpoint restore.",
                            operation_id,
                        ))
                    }
                }
            }
        }
        _ => {
            return Err(terminal_error(
                "invalid_revert_target",
                "Revert target must be 'head' or 'checkpoint'.",
                operation_id,
            ));
        }
    }

    get_workspace_review_with_pool(pool, root, operation_id).await
}

pub(crate) fn apply_hunk_revert_text(
    original: &str,
    modified: &str,
    old_start: usize,
    old_count: usize,
    new_start: usize,
    new_count: usize,
    operation_id: &str,
) -> Result<String, IpcError> {
    let uses_crlf = modified.contains("\r\n");
    let had_trailing_nl = modified.ends_with('\n');
    let orig_had_trailing_nl = original.ends_with('\n');

    fn split_lines(text: &str) -> Vec<String> {
        let normalized = text.replace("\r\n", "\n");
        let trimmed = normalized.strip_suffix('\n').unwrap_or(&normalized);
        if normalized.is_empty() {
            Vec::new()
        } else {
            trimmed.split('\n').map(str::to_owned).collect()
        }
    }

    let orig_lines = split_lines(original);
    let mut mod_lines = split_lines(modified);

    let orig_start = if old_count == 0 {
        0
    } else {
        old_start.checked_sub(1).ok_or_else(|| {
            terminal_error(
                "invalid_hunk_range",
                "Original hunk line range is out of bounds.",
                operation_id,
            )
        })?
    };
    let orig_end = orig_start.checked_add(old_count).ok_or_else(|| {
        terminal_error(
            "invalid_hunk_range",
            "Original hunk line range overflows.",
            operation_id,
        )
    })?;

    let mod_start = if new_count == 0 {
        new_start
    } else {
        new_start.checked_sub(1).ok_or_else(|| {
            terminal_error(
                "invalid_hunk_range",
                "Modified hunk line range is out of bounds.",
                operation_id,
            )
        })?
    };
    let mod_end = mod_start.checked_add(new_count).ok_or_else(|| {
        terminal_error(
            "invalid_hunk_range",
            "Modified hunk line range overflows.",
            operation_id,
        )
    })?;

    if orig_end > orig_lines.len() || mod_end > mod_lines.len() {
        return Err(terminal_error(
            "hunk_out_of_range",
            "Hunk coordinates no longer match the current diff. Refresh Review and try again.",
            operation_id,
        ));
    }

    let replacement: Vec<String> = orig_lines[orig_start..orig_end].to_vec();
    mod_lines.splice(mod_start..mod_end, replacement);

    if mod_lines.is_empty() {
        return Ok(String::new());
    }

    let separator = if uses_crlf { "\r\n" } else { "\n" };
    let mut next = mod_lines.join(separator);
    if had_trailing_nl || orig_had_trailing_nl {
        next.push_str(separator);
    }
    Ok(next)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn revert_workspace_hunk_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    relative_path: &str,
    baseline: Option<&str>,
    checkpoint_id: Option<&str>,
    old_start: usize,
    old_count: usize,
    new_start: usize,
    new_count: usize,
    expected_modified: &str,
    operation_id: &str,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before reverting a hunk.",
            operation_id,
        ));
    }
    if git_operation_in_progress(root) {
        return Err(terminal_error(
            "git_operation_in_progress",
            "Finish or abort the active Git merge or rebase before reverting a hunk.",
            operation_id,
        ));
    }
    validate_safe_relative_path(relative_path, operation_id)?;
    let full_path = root.join(relative_path);
    if let Ok(meta) = fs::symlink_metadata(&full_path) {
        if meta.file_type().is_symlink() {
            return Err(terminal_error(
                "project_file_symlink",
                "Symbolic links cannot be reverted from Review.",
                operation_id,
            ));
        }
    }

    let pair = match baseline {
        Some("last_review") => {
            let review_id = ensure_workspace_review_id(pool, root, operation_id).await?;
            if let Some(checkpoint_id) = checkpoint_id {
                read_git_file_diff_pair_since_workspace_checkpoint(
                    pool,
                    root,
                    &review_id,
                    checkpoint_id,
                    relative_path,
                    operation_id,
                )
                .await?
            } else {
                read_git_file_diff_pair_since_review_with_pool(
                    pool,
                    root,
                    &review_id,
                    relative_path,
                    operation_id,
                )
                .await?
            }
        }
        _ => read_git_file_diff_pair_at(root, relative_path, operation_id)?,
    };
    if pair.kind != ProjectFileReadKind::Text {
        return Err(terminal_error(
            "hunk_revert_unsupported",
            "Only UTF-8 text files under 1 MiB support hunk revert.",
            operation_id,
        ));
    }

    let current_modified = pair.modified.unwrap_or_default();
    if current_modified != expected_modified {
        return Err(terminal_error(
            "file_modified_since_read",
            "This file changed on disk since the diff loaded. Refresh Review before reverting a hunk.",
            operation_id,
        ));
    }

    let original = pair.original.unwrap_or_default();
    let updated = apply_hunk_revert_text(
        &original,
        &current_modified,
        old_start,
        old_count,
        new_start,
        new_count,
        operation_id,
    )?;

    if let Some(parent) = full_path.parent() {
        fs::create_dir_all(parent).map_err(|_| {
            terminal_error(
                "revert_failed",
                "Parent directory could not be prepared for hunk revert.",
                operation_id,
            )
        })?;
    }
    let tmp_path = full_path.with_file_name(format!(
        ".{}.laplace-hunk.tmp",
        full_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
    ));
    fs::write(&tmp_path, updated.as_bytes()).map_err(|_| {
        terminal_error(
            "revert_failed",
            "Reverted hunk could not be written to disk.",
            operation_id,
        )
    })?;
    fs::rename(&tmp_path, &full_path).map_err(|_| {
        let _ = fs::remove_file(&tmp_path);
        terminal_error(
            "revert_failed",
            "Reverted hunk could not replace the target file.",
            operation_id,
        )
    })?;

    get_workspace_review_with_pool(pool, root, operation_id).await
}

fn staged_rename_sources(
    root: &Path,
    operation_id: &str,
) -> Result<HashMap<String, String>, IpcError> {
    let output = git_read_raw(
        root,
        &["diff", "--cached", "--name-status", "-z", "-M"],
        operation_id,
    )?;
    if !output.status.success() {
        return Err(terminal_error(
            "git_failed",
            "Git could not inspect staged renames.",
            operation_id,
        ));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut fields = text.split('\0').filter(|field| !field.is_empty());
    let mut sources = HashMap::new();
    while let Some(status) = fields.next() {
        if status.starts_with('R') {
            let (Some(old_path), Some(new_path)) = (fields.next(), fields.next()) else {
                break;
            };
            sources.insert(new_path.to_owned(), old_path.to_owned());
        } else if status.starts_with('C') {
            fields.next();
            fields.next();
        } else {
            fields.next();
        }
    }
    Ok(sources)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn commit_workspace_review_with_pool(
    pool: &SqlitePool,
    processes: &RookProcesses,
    root: &Path,
    selected_paths: &[String],
    commit_message: &str,
    expected_source_digest: &str,
    allow_unverified: bool,
    operation_id: &str,
) -> Result<IntegrationAttempt, IpcError> {
    if processes.has_active_build(root) {
        return Err(terminal_error(
            "build_run_active",
            "Stop Rook Build before committing files.",
            operation_id,
        ));
    }
    if git_operation_in_progress(root) {
        return Err(terminal_error(
            "git_operation_in_progress",
            "Finish or abort the active Git merge or rebase before committing.",
            operation_id,
        ));
    }
    let message = commit_message.trim();
    if message.is_empty() || message.len() > 1000 {
        return Err(terminal_error(
            "invalid_commit_message",
            "Enter a commit message between 1 and 1,000 characters.",
            operation_id,
        ));
    }
    if selected_paths.is_empty() {
        return Err(terminal_error(
            "no_files_selected",
            "Select at least one changed file to commit.",
            operation_id,
        ));
    }

    let review_id = ensure_workspace_review_id(pool, root, operation_id).await?;
    let status = read_git_status_at(root, operation_id)?;
    let head_revision = read_git_head(root, operation_id)?;
    if head_revision == "UNBORN" {
        return Err(terminal_error(
            "unborn_head",
            "Create an initial Git commit before committing from Review.",
            operation_id,
        ));
    }
    let (live_digest, _) = source_manifest(root)?;
    if live_digest != expected_source_digest {
        return Err(terminal_error(
            "source_changed_during_review",
            "Workspace files changed since Review loaded. Refresh the diff before committing.",
            operation_id,
        ));
    }
    let project_id = root.to_string_lossy().into_owned();
    let fresh_pass =
        has_fresh_passing_check(pool, &project_id, &review_id, &live_digest, operation_id).await?;
    if !fresh_pass && !allow_unverified {
        return Err(terminal_error(
            "verification_required",
            "No fresh passing check exists for this diff. Run a check or check 'Commit without fresh check'.",
            operation_id,
        ));
    }

    let changed_map: HashMap<&str, &GitFileStatus> = status
        .files
        .iter()
        .map(|file| (file.path.as_str(), file))
        .collect();
    let mut normalized_paths = Vec::new();
    let mut untracked_selected = Vec::new();
    for path in selected_paths {
        validate_safe_relative_path(path, operation_id)?;
        let Some(entry) = changed_map.get(path.as_str()) else {
            return Err(terminal_error(
                "selected_path_not_changed",
                &format!("'{path}' has no pending changes to commit."),
                operation_id,
            ));
        };
        if !normalized_paths.contains(path) {
            normalized_paths.push(path.clone());
            if entry.index_status == '?' && entry.worktree_status == '?' {
                untracked_selected.push(path.clone());
            }
        }
    }
    let rename_sources = staged_rename_sources(root, operation_id)?;
    for path in normalized_paths.clone() {
        if let Some(source) = rename_sources.get(&path) {
            if !normalized_paths.contains(source) {
                normalized_paths.push(source.clone());
            }
        }
    }
    normalized_paths.sort();

    let identity = git_read_raw(root, &["var", "GIT_COMMITTER_IDENT"], operation_id)?;
    if !identity.status.success() {
        return Err(terminal_error(
            "git_identity_missing",
            "Git needs your name and email before it can commit.",
            operation_id,
        ));
    }

    let now = now_ms();
    let attempt_id = format!(
        "int-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let paths_json = serde_json::to_string(&normalized_paths).unwrap_or_else(|_| "[]".into());
    sqlx::query(
        "INSERT INTO integration_attempts (id, change_id, project_id, base_head, approved_source_digest, commit_message, selected_paths_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'committing', ?, ?)",
    )
    .bind(&attempt_id)
    .bind(&review_id)
    .bind(&project_id)
    .bind(&head_revision)
    .bind(&live_digest)
    .bind(message)
    .bind(&paths_json)
    .bind(now)
    .bind(now)
    .execute(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "integration_write_failed",
            "Commit attempt could not be recorded.",
            operation_id,
        )
    })?;

    if !untracked_selected.is_empty() {
        let mut add_args = vec!["add".to_owned(), "--".to_owned()];
        add_args.extend(untracked_selected.iter().cloned());
        let add_output = git_write_raw(root, &add_args, operation_id)?;
        if !add_output.status.success() {
            let detail = String::from_utf8_lossy(&add_output.stderr)
                .trim()
                .to_owned();
            let _ = sqlx::query(
                "UPDATE integration_attempts SET status = 'failed', error_detail = ?, updated_at = ? WHERE id = ?",
            )
            .bind(&detail)
            .bind(now_ms())
            .bind(&attempt_id)
            .execute(pool)
            .await;
            return Err(terminal_error(
                "git_commit_failed",
                if detail.is_empty() {
                    "Git could not stage selected new files. Your edits were preserved."
                } else {
                    &detail
                },
                operation_id,
            ));
        }
    }

    let mut commit_args = vec![
        "commit".to_owned(),
        "--only".to_owned(),
        "-m".to_owned(),
        message.to_owned(),
        "--".to_owned(),
    ];
    commit_args.extend(normalized_paths.iter().cloned());
    let commit_output = git_write_raw(root, &commit_args, operation_id)?;
    if !commit_output.status.success() {
        let stderr = String::from_utf8_lossy(&commit_output.stderr)
            .trim()
            .to_owned();
        let stdout = String::from_utf8_lossy(&commit_output.stdout)
            .trim()
            .to_owned();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        let _ = sqlx::query(
            "UPDATE integration_attempts SET status = 'failed', error_detail = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&detail)
        .bind(now_ms())
        .bind(&attempt_id)
        .execute(pool)
        .await;
        if !untracked_selected.is_empty() {
            let mut reset_args = vec!["reset".to_owned(), "-q".to_owned(), "--".to_owned()];
            reset_args.extend(untracked_selected.iter().cloned());
            let _ = git_write_raw(root, &reset_args, operation_id);
        }
        return Err(terminal_error(
            "git_commit_failed",
            if detail.is_empty() {
                "Git commit failed (for example, a pre-commit hook rejected the change). Your files were preserved."
            } else {
                &detail
            },
            operation_id,
        ));
    }

    let commit_sha = read_git_head(root, operation_id)?;
    let finished_at = now_ms();
    let _ = sqlx::query(
        "UPDATE integration_attempts SET status = 'succeeded', commit_sha = ?, error_detail = NULL, updated_at = ? WHERE id = ?",
    )
    .bind(&commit_sha)
    .bind(finished_at)
    .bind(&attempt_id)
    .execute(pool)
    .await;

    for committed_path in &normalized_paths {
        let _ = sqlx::query(
            "UPDATE review_comments SET resolved = 1 WHERE change_id = ? AND file_path = ?",
        )
        .bind(&review_id)
        .bind(committed_path)
        .execute(pool)
        .await;
    }

    Ok(IntegrationAttempt {
        id: attempt_id,
        change_id: review_id,
        project_id,
        base_head: head_revision,
        approved_source_digest: live_digest,
        commit_message: message.to_owned(),
        selected_paths: normalized_paths,
        status: "succeeded".to_owned(),
        commit_sha: Some(commit_sha),
        error_detail: None,
        created_at: now,
        updated_at: finished_at,
    })
}

#[tauri::command]
pub(crate) async fn get_workspace_review(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: WorkspaceReviewRequest,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The review request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    get_workspace_review_for_checkpoint_with_pool(
        &pool,
        &root,
        request.checkpoint_id.as_deref(),
        &request.operation_id,
    )
    .await
}

#[tauri::command]
pub(crate) async fn save_workspace_checkpoint(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: SaveWorkspaceCheckpointRequest,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_review_request",
            "The checkpoint request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    save_workspace_checkpoint_with_pool(
        &pool,
        &root,
        request.label.as_deref(),
        request.kind.as_deref().unwrap_or("manual"),
        &request.operation_id,
    )
    .await
}

#[tauri::command]
pub(crate) async fn delete_workspace_checkpoint(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: DeleteWorkspaceCheckpointRequest,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_checkpoint_request",
            "The checkpoint request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    let review_id = ensure_workspace_review_id(&pool, &root, &request.operation_id).await?;
    let result = sqlx::query(
        "DELETE FROM workspace_checkpoints WHERE id = ? AND change_id = ? AND kind = 'manual'",
    )
    .bind(&request.checkpoint_id)
    .bind(&review_id)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "checkpoint_delete_failed",
            "Manual checkpoint could not be deleted.",
            &request.operation_id,
        )
    })?;
    if result.rows_affected() == 0 {
        return Err(terminal_error(
            "checkpoint_delete_forbidden",
            "Only manual checkpoints can be deleted.",
            &request.operation_id,
        ));
    }
    get_workspace_review_with_pool(&pool, &root, &request.operation_id).await
}

#[tauri::command]
pub(crate) async fn add_workspace_review_comment(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: AddWorkspaceCommentRequest,
) -> Result<ReviewComment, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_comment_request",
            "The review note request is invalid.",
            &request.operation_id,
        ));
    }
    validate_safe_relative_path(&request.file_path, &request.operation_id)?;
    let body = request.body.trim();
    if body.is_empty() || body.len() > 2000 {
        return Err(terminal_error(
            "invalid_comment_body",
            "Review notes must be between 1 and 2,000 characters.",
            &request.operation_id,
        ));
    }
    if let Some(line) = request.line_number {
        if !(1..=1_000_000).contains(&line) {
            return Err(terminal_error(
                "invalid_comment_line",
                "Line number must be a positive integer.",
                &request.operation_id,
            ));
        }
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    let review_id = ensure_workspace_review_id(&pool, &root, &request.operation_id).await?;
    let now = now_ms();
    let id = format!(
        "cmt-{}-{}",
        now,
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    sqlx::query(
        "INSERT INTO review_comments (id, change_id, file_path, line_number, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(&id)
    .bind(&review_id)
    .bind(&request.file_path)
    .bind(request.line_number)
    .bind(body)
    .bind(now)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "comment_write_failed",
            "The review note could not be saved.",
            &request.operation_id,
        )
    })?;
    Ok(ReviewComment {
        id,
        change_id: review_id,
        file_path: request.file_path,
        line_number: request.line_number,
        body: body.to_owned(),
        resolved: false,
        created_at: now,
    })
}

#[tauri::command]
pub(crate) async fn revert_workspace_file(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: RevertFileRequest,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_revert_request",
            "The revert request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    validate_safe_relative_path(&request.relative_path, &request.operation_id)?;
    workspace_checkpoint::ensure_safe_parent_chain(
        &root,
        &request.relative_path,
        &request.operation_id,
    )?;
    if let Some(expected) = request.expected_modified.as_deref() {
        let path = root.join(&request.relative_path);
        let current = match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
                fs::read(path)
                    .ok()
                    .and_then(|bytes| String::from_utf8(bytes).ok())
            }
            Ok(_) => None,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(String::new()),
            Err(_) => None,
        };
        if current.as_deref() != Some(expected) {
            return Err(terminal_error(
                "file_modified_since_read",
                "File changed since the revert dialog opened. Reload the diff before reverting.",
                &request.operation_id,
            ));
        }
    }
    let _hmr_guard = rook_service::DevHmrGuard::acquire(&root);
    let pool = open_domain_database(&app, &db).await?;
    revert_workspace_file_with_pool(
        &pool,
        &processes,
        &root,
        &request.relative_path,
        &request.target,
        request.checkpoint_id.as_deref(),
        &request.operation_id,
    )
    .await
}

#[tauri::command]
pub(crate) async fn revert_workspace_hunk(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: RevertHunkRequest,
) -> Result<WorkspaceReviewSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_revert_request",
            "The hunk revert request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let _hmr_guard = rook_service::DevHmrGuard::acquire(&root);
    let pool = open_domain_database(&app, &db).await?;
    revert_workspace_hunk_with_pool(
        &pool,
        &processes,
        &root,
        &request.relative_path,
        request.baseline.as_deref(),
        request.checkpoint_id.as_deref(),
        request.old_start,
        request.old_count,
        request.new_start,
        request.new_count,
        &request.expected_modified,
        &request.operation_id,
    )
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitIdentityRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetGitIdentityRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    name: String,
    email: String,
    global: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitIdentitySuggestion {
    login: String,
    name: String,
    email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitIdentity {
    name: Option<String>,
    email: Option<String>,
    suggestion: Option<GitIdentitySuggestion>,
}

fn git_config_value(
    root: &Path,
    key: &str,
    operation_id: &str,
) -> Result<Option<String>, IpcError> {
    let output = git_read_raw(root, &["config", "--get", key], operation_id)?;
    let value = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    Ok((output.status.success() && !value.is_empty()).then_some(value))
}

fn github_identity_suggestion(root: &Path) -> Option<GitIdentitySuggestion> {
    let output = Command::new("gh")
        .args(["api", "user", "--jq", "{login, id, name, email}"])
        .current_dir(root)
        .env("GH_PROMPT_DISABLED", "1")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let value: serde_json::Value = serde_json::from_slice(&output.stdout).ok()?;
    let login = value["login"].as_str()?.to_owned();
    let email = match value["email"].as_str() {
        Some(email) if !email.is_empty() => email.to_owned(),
        _ => format!("{}+{login}@users.noreply.github.com", value["id"].as_u64()?),
    };
    let name = value["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or(&login)
        .to_owned();
    Some(GitIdentitySuggestion { login, name, email })
}

fn read_git_identity(root: &Path, operation_id: &str) -> Result<GitIdentity, IpcError> {
    Ok(GitIdentity {
        name: git_config_value(root, "user.name", operation_id)?,
        email: git_config_value(root, "user.email", operation_id)?,
        suggestion: github_identity_suggestion(root),
    })
}

fn set_git_identity_at(
    root: &Path,
    name: &str,
    email: &str,
    global: bool,
    operation_id: &str,
) -> Result<(), IpcError> {
    let name = name.trim();
    let email = email.trim();
    let name_ok = !name.is_empty()
        && name.len() <= 200
        && !name
            .chars()
            .any(|c| matches!(c, '<' | '>') || c.is_control());
    let email_ok = email.len() <= 254
        && !email
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '<' | '>') || c.is_control())
        && email.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty()
                && domain.contains('.')
                && !domain.starts_with('.')
                && !domain.ends_with('.')
        });
    if !name_ok || !email_ok {
        return Err(terminal_error(
            "invalid_git_identity",
            "Enter a Git name and a valid email address.",
            operation_id,
        ));
    }
    let scope = if global { "--global" } else { "--local" };
    for (key, value) in [("user.name", name), ("user.email", email)] {
        let args = vec![
            "config".to_owned(),
            scope.to_owned(),
            key.to_owned(),
            value.to_owned(),
        ];
        let output = git_write_raw(root, &args, operation_id)?;
        if !output.status.success() {
            return Err(terminal_error(
                "git_identity_failed",
                "Git identity could not be saved.",
                operation_id,
            ));
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_git_identity(request: GitIdentityRequest) -> Result<GitIdentity, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_git_identity_request",
            "The Git identity request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || read_git_identity(&root, &operation_id))
        .await
        .map_err(|_| {
            terminal_error(
                "git_identity_failed",
                "Git identity could not be loaded.",
                &request.operation_id,
            )
        })?
}

#[tauri::command]
pub(crate) async fn set_git_identity(
    request: SetGitIdentityRequest,
) -> Result<GitIdentity, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_git_identity_request",
            "The Git identity request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let operation_id = request.operation_id.clone();
    let (name, email, global) = (request.name.clone(), request.email.clone(), request.global);
    tokio::task::spawn_blocking(move || {
        set_git_identity_at(&root, &name, &email, global, &operation_id)?;
        read_git_identity(&root, &operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "git_identity_failed",
            "Git identity could not be saved.",
            &request.operation_id,
        )
    })?
}

#[tauri::command]
pub(crate) async fn commit_workspace_review(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    processes: tauri::State<'_, RookProcesses>,
    request: CommitWorkspaceReviewRequest,
) -> Result<IntegrationAttempt, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_commit_request",
            "The commit request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &db).await?;
    commit_workspace_review_with_pool(
        &pool,
        &processes,
        &root,
        &request.selected_paths,
        &request.commit_message,
        &request.expected_source_digest,
        request.allow_unverified,
        &request.operation_id,
    )
    .await
}

fn parse_blame_porcelain(path: &str, revision: &str, raw: &[u8]) -> GitFileBlame {
    let text = String::from_utf8_lossy(raw);
    let mut commits: HashMap<String, GitBlameCommit> = HashMap::new();
    let mut lines: Vec<GitBlameLine> = Vec::new();
    let mut current_sha: Option<String> = None;
    let mut current_orig_line = 0usize;
    let mut current_final_line = 0usize;

    for raw_line in text.lines() {
        if raw_line.starts_with('\t') {
            if let Some(sha) = current_sha.take() {
                if current_final_line > 0 {
                    lines.push(GitBlameLine {
                        line: current_final_line,
                        sha,
                        orig_line: current_orig_line,
                    });
                }
            }
            continue;
        }
        if current_sha.is_none() {
            let mut parts = raw_line.split_whitespace();
            if let (Some(sha), Some(orig_s), Some(final_s)) =
                (parts.next(), parts.next(), parts.next())
            {
                if sha.len() == 40
                    && sha.bytes().all(|b| b.is_ascii_hexdigit())
                    && orig_s.parse::<usize>().is_ok()
                    && final_s.parse::<usize>().is_ok()
                {
                    let orig_line = orig_s.parse::<usize>().unwrap_or(0);
                    let final_line = final_s.parse::<usize>().unwrap_or(0);
                    let uncommitted = sha == ZERO_BLAME_SHA;
                    commits
                        .entry(sha.to_owned())
                        .or_insert_with(|| GitBlameCommit {
                            sha: sha.to_owned(),
                            short_sha: if uncommitted {
                                "LOCAL".to_owned()
                            } else {
                                sha[..8].to_owned()
                            },
                            author: if uncommitted {
                                "Uncommitted".to_owned()
                            } else {
                                "Unknown".to_owned()
                            },
                            authored_at: 0,
                            summary: if uncommitted {
                                "Working tree edit".to_owned()
                            } else {
                                String::new()
                            },
                            uncommitted,
                        });
                    current_sha = Some(sha.to_owned());
                    current_orig_line = orig_line;
                    current_final_line = final_line;
                }
            }
            continue;
        }

        if let Some(sha) = current_sha.as_deref() {
            if let Some(entry) = commits.get_mut(sha) {
                if let Some(author) = raw_line.strip_prefix("author ") {
                    if !entry.uncommitted {
                        entry.author = author.trim().to_owned();
                    }
                } else if let Some(ts) = raw_line.strip_prefix("author-time ") {
                    if let Ok(secs) = ts.trim().parse::<i64>() {
                        entry.authored_at = secs * 1000;
                    }
                } else if let Some(summary) = raw_line.strip_prefix("summary ") {
                    if !entry.uncommitted {
                        entry.summary = summary.trim().to_owned();
                    }
                }
            }
        }
    }

    lines.sort_by_key(|item| item.line);
    GitFileBlame {
        path: path.to_owned(),
        revision: revision.to_owned(),
        commits,
        lines,
        truncated: false,
    }
}

pub(crate) fn get_git_file_blame_at(
    root: &Path,
    relative_path: &str,
    revision: Option<&str>,
    operation_id: &str,
) -> Result<GitFileBlame, IpcError> {
    validate_safe_relative_path(relative_path, operation_id)?;
    let rev_label = match revision.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw_ref) => resolve_git_commit_or_empty_tree(root, raw_ref, operation_id)?,
        None => "WORKTREE".to_owned(),
    };
    if rev_label == EMPTY_TREE_SHA {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }

    if rev_label == "WORKTREE" {
        let full_path = root.join(relative_path);
        if !full_path.is_file() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        if let Ok(meta) = fs::metadata(&full_path) {
            if meta.len() > MAX_PROJECT_FILE_BYTES {
                return Ok(GitFileBlame {
                    path: relative_path.to_owned(),
                    revision: rev_label,
                    commits: HashMap::new(),
                    lines: Vec::new(),
                    truncated: true,
                });
            }
        }
        let tracked = git_read_raw(
            root,
            &["ls-files", "--error-unmatch", "--", relative_path],
            operation_id,
        )?;
        if !tracked.status.success() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        let output = git_read_raw(
            root,
            &["blame", "--line-porcelain", "-w", "--", relative_path],
            operation_id,
        )?;
        if !output.status.success() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        return Ok(parse_blame_porcelain(
            relative_path,
            &rev_label,
            &output.stdout,
        ));
    }

    let spec = format!("{rev_label}:{relative_path}");
    let exists = git_read_raw(root, &["cat-file", "-e", &spec], operation_id)?;
    if !exists.status.success() {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }
    let output = git_read_raw(
        root,
        &[
            "blame",
            "--line-porcelain",
            "-w",
            &rev_label,
            "--",
            relative_path,
        ],
        operation_id,
    )?;
    if !output.status.success() {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }
    Ok(parse_blame_porcelain(
        relative_path,
        &rev_label,
        &output.stdout,
    ))
}

pub(crate) fn list_review_commits_at(
    root: &Path,
    relative_path: Option<&str>,
    limit: usize,
    operation_id: &str,
) -> Result<ReviewCommitsSnapshot, IpcError> {
    if let Some(rel) = relative_path {
        validate_safe_relative_path(rel, operation_id)?;
    }
    let status = read_git_status_at(root, operation_id)?;
    let head_sha = read_git_head(root, operation_id)?;
    let bounded_limit = limit.clamp(1, 60);
    let limit_arg = format!("-n{bounded_limit}");
    let mut args = vec![
        "log",
        &limit_arg,
        "--format=%H%x1f%h%x1f%P%x1f%D%x1f%s%x1f%an%x1f%at",
    ];
    if let Some(rel) = relative_path {
        args.push("--follow");
        args.push("--");
        args.push(rel);
    }
    let commits = match git_read_raw(root, &args, operation_id) {
        Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| {
                let mut parts = line.split('\x1f');
                let sha = parts.next()?.trim().to_owned();
                let short_sha = parts.next()?.trim().to_owned();
                let parents_raw = parts.next()?.trim();
                let refs_raw = parts.next()?.trim();
                let subject = parts.next()?.trim().to_owned();
                let author = parts.next()?.trim().to_owned();
                let secs: i64 = parts.next()?.trim().parse().ok()?;
                if sha.is_empty() {
                    return None;
                }
                let parent_shas = parents_raw.split_whitespace().map(str::to_owned).collect();
                let refs = refs_raw
                    .split(',')
                    .map(|item| item.trim().trim_start_matches("HEAD -> ").trim().to_owned())
                    .filter(|item| !item.is_empty() && item != "HEAD")
                    .collect();
                Some(ReviewCommitSummary {
                    sha,
                    short_sha,
                    parent_shas,
                    refs,
                    subject,
                    author,
                    committed_at: secs * 1000,
                })
            })
            .collect(),
        _ => Vec::new(),
    };

    let refs = match git_read_raw(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:short)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
        operation_id,
    ) {
        Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.ends_with("/HEAD"))
            .take(30)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    };

    Ok(ReviewCommitsSnapshot {
        branch: status.branch,
        head_sha,
        commits,
        refs,
    })
}

pub(crate) fn list_git_ref_diff_files_at(
    root: &Path,
    base_ref: &str,
    head_ref: &str,
    operation_id: &str,
) -> Result<Vec<GitRefDiffFile>, IpcError> {
    let base_sha = resolve_git_commit_or_empty_tree(root, base_ref, operation_id)?;
    let head_sha = resolve_git_commit_or_empty_tree(root, head_ref, operation_id)?;
    if head_sha == EMPTY_TREE_SHA {
        return Err(terminal_error(
            "invalid_git_ref",
            "Target revision cannot be empty tree.",
            operation_id,
        ));
    }

    let status_out = git_read_raw(
        root,
        &[
            "diff",
            "--no-renames",
            "--name-status",
            "-z",
            &base_sha,
            &head_sha,
            "--",
        ],
        operation_id,
    )?;
    if !status_out.status.success() {
        return Err(terminal_error(
            "git_diff_failed",
            "Git could not compare the selected revisions.",
            operation_id,
        ));
    }

    let numstat_out = git_read_raw(
        root,
        &[
            "diff",
            "--no-renames",
            "--numstat",
            "-z",
            &base_sha,
            &head_sha,
            "--",
        ],
        operation_id,
    )?;

    let mut stats_by_path: HashMap<String, (usize, usize)> = HashMap::new();
    if numstat_out.status.success() {
        let raw = String::from_utf8_lossy(&numstat_out.stdout);
        for rec in raw.split('\0').filter(|item| !item.is_empty()) {
            let mut cols = rec.splitn(3, '\t');
            if let (Some(add_s), Some(del_s), Some(path)) = (cols.next(), cols.next(), cols.next())
            {
                let added = add_s.trim().parse::<usize>().unwrap_or(0);
                let removed = del_s.trim().parse::<usize>().unwrap_or(0);
                stats_by_path.insert(path.to_owned(), (added, removed));
            }
        }
    }

    let status_raw = String::from_utf8_lossy(&status_out.stdout);
    let mut fields = status_raw.split('\0').filter(|item| !item.is_empty());
    let mut files = Vec::new();
    while let (Some(code), Some(path)) = (fields.next(), fields.next()) {
        if files.len() >= 500 {
            break;
        }
        let status = match code.chars().next() {
            Some('A') => "added",
            Some('D') => "deleted",
            Some('R') => "renamed",
            _ => "modified",
        };
        let (added_lines, removed_lines) = stats_by_path.get(path).copied().unwrap_or((0, 0));
        files.push(GitRefDiffFile {
            path: path.to_owned(),
            status: status.to_owned(),
            added_lines,
            removed_lines,
        });
    }
    Ok(files)
}

#[tauri::command]
pub(crate) async fn get_git_file_blame(
    request: GitFileBlameRequest,
) -> Result<GitFileBlame, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_blame_request",
            "The Git blame request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let relative_path = request.relative_path.clone();
    let revision = request.revision.clone();
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        get_git_file_blame_at(&root, &relative_path, revision.as_deref(), &operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "git_blame_failed",
            "Git blame execution failed.",
            &request.operation_id,
        )
    })?
}

#[tauri::command]
pub(crate) async fn list_review_commits(
    request: ListReviewCommitsRequest,
) -> Result<ReviewCommitsSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_commits_request",
            "The commit history request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let relative_path = request.relative_path.clone();
    let limit = request.limit.unwrap_or(30);
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        list_review_commits_at(&root, relative_path.as_deref(), limit, &operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "git_log_failed",
            "Commit history could not be loaded.",
            &request.operation_id,
        )
    })?
}

#[tauri::command]
pub(crate) async fn list_git_ref_diff_files(
    request: ListGitRefDiffFilesRequest,
) -> Result<Vec<GitRefDiffFile>, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_diff_request",
            "The revision comparison request is invalid.",
            &request.operation_id,
        ));
    }
    let root = canonical_git_root(&request.project_id, &request.operation_id)?;
    let base_ref = request.base_ref.clone();
    let head_ref = request.head_ref.clone();
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        list_git_ref_diff_files_at(&root, &base_ref, &head_ref, &operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "git_diff_failed",
            "Revision diff comparison failed.",
            &request.operation_id,
        )
    })?
}

#[cfg(test)]
mod review_tests {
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
    async fn approval_binds_to_snapshot_requires_override_and_invalidates_on_edit() {
        let (base, root, pool, change_id) = setup_fixture().await;
        let processes = RookProcesses::default();
        fs::write(root.join("app.ts"), "export const version = 2;\n").unwrap();

        let snapshot = get_change_review_with_pool(&pool, &root, &change_id, "op-1")
            .await
            .unwrap();
        assert!(!snapshot.approval_valid);
        assert!(!snapshot.has_fresh_passing_check);

        let err = approve_change_review_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &snapshot.source_digest,
            None,
            "op-2",
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, "verification_override_required");

        let approved = approve_change_review_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &snapshot.source_digest,
            Some("Manual review verified version bump"),
            "op-3",
        )
        .await
        .unwrap();
        assert!(approved.approval_valid);
        assert_eq!(approved.change.status, ChangeStatus::Approved);

        // Editing source invalidates approval and blocks integration preparation.
        fs::write(root.join("app.ts"), "export const version = 3;\n").unwrap();
        let stale = get_change_review_with_pool(&pool, &root, &change_id, "op-4")
            .await
            .unwrap();
        assert!(!stale.approval_valid);
        assert!(stale.approval_stale_reason.is_some());

        let prep_err = prepare_change_integration_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &["app.ts".to_owned()],
            "Bump version",
            "op-5",
        )
        .await
        .unwrap_err();
        assert_eq!(prep_err.code, "approval_required");

        let _ = fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn guarded_integration_commits_only_selected_files_and_guards_advancing_head() {
        let (base, root, pool, change_id) = setup_fixture().await;
        let processes = RookProcesses::default();
        fs::write(root.join("app.ts"), "export const version = 2;\n").unwrap();
        fs::write(root.join("other.ts"), "export const other = 99;\n").unwrap();

        let pair = read_git_file_diff_pair_at(&root, "app.ts", "op-diff").unwrap();
        assert_eq!(pair.status, "modified");
        assert_eq!(
            pair.original.as_deref(),
            Some("export const version = 1;\n")
        );
        assert_eq!(
            pair.modified.as_deref(),
            Some("export const version = 2;\n")
        );

        let snapshot = get_change_review_with_pool(&pool, &root, &change_id, "op-1")
            .await
            .unwrap();
        approve_change_review_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &snapshot.source_digest,
            Some("Reviewed targeted change"),
            "op-2",
        )
        .await
        .unwrap();

        let prepared = prepare_change_integration_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &["app.ts".to_owned()],
            "Update app version to 2",
            "op-3",
        )
        .await
        .unwrap();
        let integrated = execute_change_integration_with_pool(
            &pool,
            &processes,
            &root,
            &change_id,
            &prepared.id,
            "op-4",
        )
        .await
        .unwrap();
        assert_eq!(integrated.status, "succeeded");
        let sha = integrated.commit_sha.unwrap();
        assert_eq!(read_git_head(&root, "op-head").unwrap(), sha);

        // Verify commit touched ONLY app.ts and preserved dirty other.ts.
        let committed_files = git_read_raw(
            &root,
            &["show", "--pretty=", "--name-only", &sha],
            "op-show",
        )
        .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&committed_files.stdout).trim(),
            "app.ts"
        );
        let status = read_git_status_at(&root, "op-status").unwrap();
        assert_eq!(status.files.len(), 1);
        assert_eq!(status.files[0].path, "other.ts");

        // Verify advancing HEAD externally blocks execution of a prepared attempt.
        let ch2 = "ch-review-2".to_owned();
        let now = now_ms();
        sqlx::query(
            "INSERT INTO changes (id, project_id, objective, status, created_at, updated_at) VALUES (?, ?, 'Second change', 'in_review', ?, ?)",
        )
        .bind(&ch2)
        .bind(root.to_string_lossy().as_ref())
        .bind(now)
        .bind(now)
        .execute(&pool)
        .await
        .unwrap();
        let snap2 = get_change_review_with_pool(&pool, &root, &ch2, "op-5")
            .await
            .unwrap();
        approve_change_review_with_pool(
            &pool,
            &processes,
            &root,
            &ch2,
            &snap2.source_digest,
            Some("Override for test"),
            "op-6",
        )
        .await
        .unwrap();
        let prep2 = prepare_change_integration_with_pool(
            &pool,
            &processes,
            &root,
            &ch2,
            &["other.ts".to_owned()],
            "Update other",
            "op-7",
        )
        .await
        .unwrap();
        // Advance HEAD with an empty commit externally.
        let advance = Command::new("git")
            .args(["commit", "--allow-empty", "-m", "external advance"])
            .current_dir(&root)
            .output()
            .unwrap();
        assert!(advance.status.success());

        let err =
            execute_change_integration_with_pool(&pool, &processes, &root, &ch2, &prep2.id, "op-8")
                .await
                .unwrap_err();
        assert_eq!(err.code, "destination_branch_advanced");
        assert_eq!(
            fs::read_to_string(root.join("other.ts")).unwrap(),
            "export const other = 99;\n"
        );

        let _ = fs::remove_dir_all(&base);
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
        assert!(
            set_git_identity_at(&root, "Bad<Name>", "jane@example.com", false, "op-id-2").is_err()
        );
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
        let untracked_blame =
            get_git_file_blame_at(&root, "untracked.ts", None, "op-blame-2").unwrap();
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
            list_git_ref_diff_files_at(&root, "EMPTY_TREE", root_sha, "op-root-diff").unwrap();
        assert_eq!(root_files.len(), 2);
        assert!(root_files
            .iter()
            .any(|f| f.path == "app.ts" && f.status == "added" && f.added_lines == 1));

        // Second commit diff pair against parent
        let head_sha = &history.commits[0].sha;
        let pair =
            read_git_file_diff_pair_refs_at(&root, "added.ts", root_sha, head_sha, "op-ref-pair")
                .unwrap();
        assert_eq!(pair.status, "added");
        assert_eq!(pair.original.as_deref(), Some(""));
        assert_eq!(
            pair.modified.as_deref(),
            Some("export const added = true;\n")
        );

        // Unsafe refs rejected
        let bad_ref = list_git_ref_diff_files_at(&root, "--exec=sh", "HEAD", "op-bad").unwrap_err();
        assert_eq!(bad_ref.code, "invalid_git_ref");
        let range_ref =
            list_git_ref_diff_files_at(&root, "HEAD~1..HEAD", "HEAD", "op-bad2").unwrap_err();
        assert_eq!(range_ref.code, "invalid_git_ref");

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
}
