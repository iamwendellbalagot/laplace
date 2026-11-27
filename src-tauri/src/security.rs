use super::*;
use std::time::Instant;

mod snapshot;

const OPENGREP_URL: &str =
    "https://github.com/opengrep/opengrep/releases/download/v2.0.0/opengrep_osx_arm64";
const OPENGREP_LICENSE_URL: &str =
    "https://raw.githubusercontent.com/opengrep/opengrep/v2.0.0/LICENSE";
const OPENGREP_SHA256: &str = "b51b3d83f165a2e0934497b8f1b08abb1c3041ef20ef911c97e04cb39af1ad55";
const TRIVY_ARCHIVE_URL: &str = "https://github.com/aquasecurity/trivy/releases/download/v0.76.2/trivy_0.76.2_macOS-ARM64.tar.gz";
const TRIVY_ARCHIVE_SHA256: &str =
    "ae7ea358326960406b703c77b2ac490190797d80b306b5b50c2a27221da0a5b8";
const TRIVY_SHA256: &str = "7a15c426f963473a485a4f315e21f8e2c881269d500bf0de35da13a4421fa108";
const MAX_OPENGREP_BYTES: u64 = 200_000_000;
const MAX_TRIVY_ARCHIVE_BYTES: u64 = 60_000_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecuritySetupRequest {
    schema_version: u16,
    operation_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityCapabilitiesRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityScanRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    scope: String,
    #[serde(default)]
    pr_head_ref: Option<String>,
    #[serde(default)]
    pr_target_ref: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityReviewSaveRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    scan_id: String,
    review_findings: serde_json::Value,
    verification_overrides: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityScanResponse {
    pub(crate) scan_id: String,
    pub(crate) scope: String,
    pub(crate) lifecycle: String,
    pub(crate) baseline_ref: Option<String>,
    pub(crate) target_ref: Option<String>,
    pub(crate) pr_head_ref: Option<String>,
    pub(crate) pr_target_ref: Option<String>,
    pub(crate) opengrep_version: String,
    pub(crate) trivy_version: String,
    pub(crate) snapshot_digest: String,
    pub(crate) file_count: usize,
    pub(crate) total_bytes: u64,
    pub(crate) baseline_file_count: usize,
    pub(crate) skipped_symlinks: usize,
    pub(crate) skipped_submodules: usize,
    pub(crate) skipped_policy_files: usize,
    pub(crate) skipped_ignored_files: usize,
    pub(crate) skipped_oversized_files: usize,
    pub(crate) opengrep: serde_json::Value,
    pub(crate) trivy: serde_json::Value,
    pub(crate) baseline_opengrep: Option<serde_json::Value>,
    pub(crate) baseline_trivy: Option<serde_json::Value>,
    pub(crate) review_findings: serde_json::Value,
    pub(crate) verification_overrides: serde_json::Value,
    pub(crate) warnings: Vec<String>,
    pub(crate) error_message: Option<String>,
    pub(crate) started_at: i64,
    pub(crate) completed_at: i64,
}

struct SnapshotCleanup(PathBuf);

impl Drop for SnapshotCleanup {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityEngineCapability {
    engine: &'static str,
    status: &'static str,
    reason: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityCapabilities {
    opengrep: SecurityEngineCapability,
    trivy: SecurityEngineCapability,
    platform_supported: bool,
    rules_available: bool,
    rules_count: usize,
    opengrep_license_available: bool,
    trivy_license_available: bool,
    database_available: bool,
    rook_available: bool,
    rook_reason: Option<String>,
    rook_isolation_enforced: bool,
    git_branch: Option<String>,
    git_branches: Vec<String>,
    default_target_branch: Option<String>,
    git_worktree_usable: bool,
    network_required: bool,
    trust_required: bool,
}

fn engine_capability(engine: &'static str, installed: bool) -> SecurityEngineCapability {
    if installed {
        SecurityEngineCapability {
            engine,
            status: "available",
            reason: None,
        }
    } else {
        SecurityEngineCapability {
            engine,
            status: "missing",
            reason: Some("The pinned scanner runtime is not installed."),
        }
    }
}

fn pinned_asset_path(security_root: &Path, name: &str) -> PathBuf {
    security_root.join("runtime").join(name)
}

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|_| "asset could not be read".to_owned())?;
    let mut digest = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|_| "asset could not be verified".to_owned())?;
        if read == 0 {
            break;
        }
        digest.update(&buffer[..read]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

type AssetHashEntry = (u64, Option<std::time::SystemTime>, String);

fn verify_pinned_asset(path: &Path, expected_sha256: &str) -> bool {
    static CACHE: std::sync::OnceLock<Mutex<HashMap<PathBuf, AssetHashEntry>>> =
        std::sync::OnceLock::new();
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    let key_len = metadata.len();
    let key_modified = metadata.modified().ok();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((len, modified, digest)) = guard.get(path) {
            if *len == key_len && *modified == key_modified {
                return digest == expected_sha256;
            }
        }
    }
    let Ok(digest) = hash_file(path) else {
        return false;
    };
    if let Ok(mut guard) = cache.lock() {
        guard.insert(path.to_path_buf(), (key_len, key_modified, digest.clone()));
    }
    digest == expected_sha256
}

fn download_with_curl(url: &str, target: &Path, max_bytes: u64) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|_| "download destination could not be created safely".to_owned())?;
    let mut child = Command::new("/usr/bin/curl")
        .arg("-q")
        .args([
            "--fail",
            "--location",
            "--silent",
            "--show-error",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--max-redirs",
            "5",
            "--tlsv1.2",
            "--connect-timeout",
            "20",
            "--max-time",
            "600",
            "--",
            url,
        ])
        .env_clear()
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            let _ = fs::remove_file(target);
            "the system HTTPS downloader could not be started".to_owned()
        })?;
    let mut stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = fs::remove_file(target);
            return Err("the HTTPS response stream was unavailable".to_owned());
        }
    };
    let mut total = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = match stdout.read(&mut buffer) {
            Ok(read) => read,
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_file(target);
                return Err("the HTTPS response could not be read".to_owned());
            }
        };
        if read == 0 {
            break;
        }
        total = total.saturating_add(read as u64);
        if total > max_bytes {
            let _ = child.kill();
            let _ = child.wait();
            let _ = fs::remove_file(target);
            return Err("downloaded asset exceeded its allowed size".to_owned());
        }
        if file.write_all(&buffer[..read]).is_err() {
            let _ = child.kill();
            let _ = child.wait();
            let _ = fs::remove_file(target);
            return Err("downloaded asset could not be stored".to_owned());
        }
    }
    file.flush()
        .map_err(|_| "downloaded asset could not be finalized".to_owned())?;
    drop(file);
    let status = child
        .wait()
        .map_err(|_| "the HTTPS downloader could not be monitored".to_owned())?;
    if !status.success() {
        let _ = fs::remove_file(target);
        return Err("the pinned security asset download failed".to_owned());
    }
    let metadata = fs::metadata(target).map_err(|_| "downloaded asset is missing".to_owned())?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > max_bytes {
        return Err("downloaded asset size was outside the allowed limit".to_owned());
    }
    Ok(())
}

fn run_bounded(program: &Path, args: &[&str], timeout: Duration) -> Result<(), String> {
    let mut child = Command::new(program)
        .args(args)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "the pinned security tool could not be started".to_owned())?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err("the security tool exited with an error".to_owned()),
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(200))
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("the security tool exceeded its time limit".to_owned());
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("the security tool process could not be monitored".to_owned());
            }
        }
    }
}

fn run_bounded_capture(
    program: &Path,
    args: &[std::ffi::OsString],
    cwd: &Path,
    timeout: Duration,
    output_limit: usize,
) -> Result<Vec<u8>, String> {
    let mut child = Command::new(program)
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "the pinned scanner could not be started".to_owned())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "scanner output was unavailable".to_owned())?;
    let reader = std::thread::spawn(move || {
        let mut output = Vec::new();
        stdout
            .take((output_limit + 1) as u64)
            .read_to_end(&mut output)
            .map(|_| output)
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(200))
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err("scanner exceeded its time limit".to_owned());
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err("scanner process could not be monitored".to_owned());
            }
        }
    };
    let output = reader
        .join()
        .map_err(|_| "scanner output could not be collected".to_owned())?
        .map_err(|_| "scanner output could not be read".to_owned())?;
    if output.len() > output_limit {
        return Err("exceeded 64 MiB output limit".to_owned());
    }
    if !status.success() {
        return Err(match status.code() {
            Some(code) => format!("exited with code {code}"),
            None => "was terminated by a signal".to_owned(),
        });
    }
    Ok(output)
}

fn relative_snapshot_path(path: &str, snapshot_root: &Path) -> Option<String> {
    let path = Path::new(path);
    let relative = if path.is_absolute() {
        path.strip_prefix(snapshot_root).ok()?
    } else {
        path
    };
    if relative
        .components()
        .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return None;
    }
    Some(relative.to_string_lossy().replace('\\', "/"))
}

fn opengrep_nonfatal_warning_count(output: &serde_json::Value) -> usize {
    output
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .map(|errors| {
            errors
                .iter()
                .filter(|entry| {
                    entry.get("level").and_then(serde_json::Value::as_str) == Some("warn")
                })
                .count()
        })
        .unwrap_or(0)
}

fn sanitize_opengrep_output(
    mut output: serde_json::Value,
    snapshot_root: &Path,
) -> Result<serde_json::Value, String> {
    if output
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|errors| {
            errors
                .iter()
                .any(|entry| entry.get("level").and_then(serde_json::Value::as_str) != Some("warn"))
        })
    {
        return Err("Opengrep reported scan errors".to_owned());
    }
    let results = output
        .get_mut("results")
        .and_then(serde_json::Value::as_array_mut)
        .ok_or_else(|| "Opengrep returned an invalid report".to_owned())?;
    let mut safe_results = Vec::with_capacity(results.len());
    for result in results.iter() {
        let Some(path) = result.get("path").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let Some(path) = relative_snapshot_path(path, snapshot_root) else {
            continue;
        };
        let mut safe = serde_json::Map::new();
        safe.insert("path".to_owned(), serde_json::Value::String(path));
        for key in ["check_id", "start", "end"] {
            if let Some(value) = result.get(key) {
                safe.insert(key.to_owned(), value.clone());
            }
        }
        if let Some(extra) = result.get("extra").and_then(serde_json::Value::as_object) {
            let safe_keys = ["message", "severity", "metadata", "fingerprint"];
            let safe_extra: serde_json::Map<String, serde_json::Value> = extra
                .iter()
                .filter(|(key, _)| safe_keys.contains(&key.as_str()))
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            safe.insert("extra".to_owned(), serde_json::Value::Object(safe_extra));
        }
        safe_results.push(serde_json::Value::Object(safe));
    }
    Ok(serde_json::json!({ "results": safe_results }))
}

fn append_snapshot_warnings(
    warnings: &mut Vec<String>,
    snapshot: &snapshot::SnapshotSummary,
    prefix: &str,
) {
    if snapshot.skipped_symlinks > 0 {
        warnings.push(format!(
            "{prefix}{} symlink entries were excluded.",
            snapshot.skipped_symlinks
        ));
    }
    if snapshot.skipped_submodules > 0 {
        warnings.push(format!(
            "{prefix}{} Git submodule directories were excluded.",
            snapshot.skipped_submodules
        ));
    }
    if snapshot.skipped_policy_files > 0 {
        warnings.push(format!(
            "{prefix}{} unsupported or scanner-policy files were excluded.",
            snapshot.skipped_policy_files
        ));
    }
    if snapshot.skipped_ignored_files > 0 {
        warnings.push(format!(
            "{prefix}{} Git-ignored files were excluded from scan coverage.",
            snapshot.skipped_ignored_files
        ));
    }
    if snapshot.skipped_oversized_files > 0 {
        warnings.push(format!(
            "{prefix}{} files exceeded the snapshot limits and were excluded.",
            snapshot.skipped_oversized_files
        ));
    }
    if snapshot.git_ignore_unavailable {
        warnings.push(format!(
            "{prefix}.git metadata is incomplete in this workspace, so .gitignore rules were skipped; built-in build and vendor exclusions still applied."
        ));
    }
}

fn count_original_rules(rules_path: &Path) -> usize {
    let Ok(content) = fs::read_to_string(rules_path) else {
        return 0;
    };
    if !content.contains("Laplace-authored original rules") {
        return 0;
    }
    content
        .lines()
        .filter(|line| line.trim_start().starts_with("- id:"))
        .count()
}

fn snapshot_terminal_error(context: &str, reason: &str, operation_id: &str) -> IpcError {
    terminal_error(
        "security_snapshot_failed",
        &format!("{context} ({reason}). No scan was run."),
        operation_id,
    )
}

fn empty_opengrep_report() -> serde_json::Value {
    serde_json::json!({ "results": [] })
}

fn empty_trivy_report() -> serde_json::Value {
    serde_json::json!({ "SchemaVersion": 2, "Results": [] })
}

fn run_scanners_on_snapshot(
    snapshot: &snapshot::SnapshotSummary,
    security_root: &Path,
    rules_path: &Path,
    operation_id: &str,
    warnings: &mut Vec<String>,
    warning_prefix: &str,
) -> Result<(serde_json::Value, serde_json::Value), IpcError> {
    if snapshot.file_count == 0 {
        return Ok((empty_opengrep_report(), empty_trivy_report()));
    }
    let opengrep = pinned_asset_path(security_root, "opengrep");
    let trivy = pinned_asset_path(security_root, "trivy");
    let trivy_cache = security_root
        .join("trivy-cache")
        .to_string_lossy()
        .into_owned();
    let rules = rules_path.to_string_lossy().into_owned();
    let snapshot_path = snapshot.path.to_string_lossy().into_owned();

    let opengrep_args = [
        "scan".into(),
        "--config".into(),
        rules.into(),
        "--json".into(),
        "--no-git-ignore".into(),
        "--disable-version-check".into(),
        "--quiet".into(),
        snapshot_path.clone().into(),
    ];
    let opengrep_bytes = run_bounded_capture(
        &opengrep,
        &opengrep_args,
        &snapshot.path,
        Duration::from_secs(10 * 60),
        64 * 1024 * 1024,
    )
    .map_err(|reason| {
        terminal_error(
            "security_opengrep_failed",
            &format!("Opengrep failed ({reason})."),
            operation_id,
        )
    })?;
    let opengrep_value: serde_json::Value =
        serde_json::from_slice(&opengrep_bytes).map_err(|_| {
            terminal_error(
                "security_opengrep_invalid_output",
                "Opengrep returned an invalid report. No raw scanner output was saved.",
                operation_id,
            )
        })?;
    let opengrep_warn_count = opengrep_nonfatal_warning_count(&opengrep_value);
    let opengrep_output =
        sanitize_opengrep_output(opengrep_value, &snapshot.path).map_err(|_| {
            terminal_error(
                "security_opengrep_invalid_output",
                "Opengrep returned an invalid report. No raw scanner output was saved.",
                operation_id,
            )
        })?;
    if opengrep_warn_count > 0 {
        warnings.push(format!(
            "{warning_prefix}Opengrep reported {opengrep_warn_count} non-fatal parser warning(s); some syntax spans may have partial coverage."
        ));
    }

    let trivy_args = [
        "fs".into(),
        "--cache-dir".into(),
        trivy_cache.into(),
        "--config".into(),
        "".into(),
        "--ignorefile".into(),
        "".into(),
        "--scanners".into(),
        "vuln,secret,misconfig".into(),
        "--skip-db-update".into(),
        "--skip-java-db-update".into(),
        "--skip-check-update".into(),
        "--skip-vex-repo-update".into(),
        "--skip-version-check".into(),
        "--disable-telemetry".into(),
        "--offline-scan".into(),
        "--format".into(),
        "json".into(),
        "--quiet".into(),
        snapshot_path.into(),
    ];
    let trivy_bytes = run_bounded_capture(
        &trivy,
        &trivy_args,
        &snapshot.path,
        Duration::from_secs(10 * 60),
        64 * 1024 * 1024,
    )
    .map_err(|reason| {
        terminal_error(
            "security_trivy_failed",
            &format!("Trivy failed ({reason})."),
            operation_id,
        )
    })?;
    let trivy_value: serde_json::Value = serde_json::from_slice(&trivy_bytes).map_err(|_| {
        terminal_error(
            "security_trivy_invalid_output",
            "Trivy returned an invalid report. No raw scanner output was saved.",
            operation_id,
        )
    })?;
    let trivy_output = sanitize_trivy_output(trivy_value, &snapshot.path).map_err(|_| {
        terminal_error(
            "security_trivy_invalid_output",
            "Trivy returned an invalid report. No raw scanner output was saved.",
            operation_id,
        )
    })?;
    Ok((opengrep_output, trivy_output))
}

fn ensure_usable_git_worktree(
    project_root: &Path,
    scope_label: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    if !project_root.join(".git").exists() {
        return Err(terminal_error(
            "security_git_required",
            &format!("{scope_label} scanning requires a Git repository."),
            operation_id,
        ));
    }
    if !snapshot::is_usable_git_worktree(project_root) {
        return Err(terminal_error(
            "security_git_required",
            &format!(
                "{scope_label} scanning requires complete .git metadata; use Full project scan instead."
            ),
            operation_id,
        ));
    }
    Ok(())
}

fn execute_scan(
    project_root: PathBuf,
    security_root: PathBuf,
    rules_path: PathBuf,
    request: SecurityScanRequest,
) -> Result<SecurityScanResponse, IpcError> {
    let started_at = now_ms();
    let operation_id = request.operation_id;
    let snapshots_root = security_root.join("snapshots");
    let mut warnings = Vec::new();
    let mut baseline_ref: Option<String> = None;
    let target_ref: Option<String>;
    let mut pr_head_ref: Option<String> = None;
    let mut pr_target_ref: Option<String> = None;
    let mut baseline_file_count = 0usize;
    let mut baseline_opengrep: Option<serde_json::Value> = None;
    let mut baseline_trivy: Option<serde_json::Value> = None;
    let mut skipped_symlinks = 0usize;
    let mut skipped_submodules = 0usize;
    let mut skipped_policy_files = 0usize;
    let mut skipped_ignored_files = 0usize;
    let mut skipped_oversized_files = 0usize;

    let (snapshot_digest, file_count, total_bytes, opengrep_output, trivy_output) = match request
        .scope
        .as_str()
    {
        "full" => {
            target_ref = Some("WORKING_TREE".to_owned());
            let snapshot =
                snapshot::create_full_snapshot(&project_root, &snapshots_root, &operation_id)
                    .map_err(|reason| {
                        snapshot_terminal_error(
                            "A stable, bounded project snapshot could not be prepared",
                            &reason,
                            &operation_id,
                        )
                    })?;
            let _cleanup = SnapshotCleanup(snapshot.path.clone());
            append_snapshot_warnings(&mut warnings, &snapshot, "");
            skipped_symlinks = snapshot.skipped_symlinks;
            skipped_submodules = snapshot.skipped_submodules;
            skipped_policy_files = snapshot.skipped_policy_files;
            skipped_ignored_files = snapshot.skipped_ignored_files;
            skipped_oversized_files = snapshot.skipped_oversized_files;
            let (opengrep, trivy) = run_scanners_on_snapshot(
                &snapshot,
                &security_root,
                &rules_path,
                &operation_id,
                &mut warnings,
                "",
            )?;
            (
                snapshot.digest,
                snapshot.file_count,
                snapshot.total_bytes,
                opengrep,
                trivy,
            )
        }
        "changes" => {
            ensure_usable_git_worktree(&project_root, "Changes-only", &operation_id)?;
            let head_oid = snapshot::resolve_commit_oid(&project_root, "HEAD").map_err(|_| {
                terminal_error(
                    "security_git_failed",
                    "Git HEAD could not be inspected safely.",
                    &operation_id,
                )
            })?;
            baseline_ref = Some(head_oid.clone().unwrap_or_else(|| "UNBORN".to_owned()));
            target_ref = Some("WORKING_TREE".to_owned());
            let changed =
                snapshot::changed_paths_working_tree_vs_head(&project_root, head_oid.as_deref())
                    .map_err(|_| {
                        terminal_error(
                            "security_git_failed",
                            "Working tree changes could not be enumerated safely.",
                            &operation_id,
                        )
                    })?;
            if changed.is_empty() {
                warnings.push("No modified or untracked files differed from HEAD.".to_owned());
                baseline_opengrep = Some(empty_opengrep_report());
                baseline_trivy = Some(empty_trivy_report());
                (
                    format!("{:x}", Sha256::digest(b"empty-changes")),
                    0,
                    0,
                    empty_opengrep_report(),
                    empty_trivy_report(),
                )
            } else {
                let target_snap = snapshot::create_working_tree_subset_snapshot(
                    &project_root,
                    &snapshots_root,
                    &format!("{operation_id}-target"),
                    &changed,
                )
                .map_err(|reason| {
                    snapshot_terminal_error(
                        "A bounded working-tree comparison snapshot could not be prepared",
                        &reason,
                        &operation_id,
                    )
                })?;
                let _target_cleanup = SnapshotCleanup(target_snap.path.clone());
                append_snapshot_warnings(&mut warnings, &target_snap, "");
                skipped_symlinks = target_snap.skipped_symlinks;
                skipped_submodules = target_snap.skipped_submodules;
                skipped_policy_files = target_snap.skipped_policy_files;
                skipped_ignored_files = target_snap.skipped_ignored_files;
                skipped_oversized_files = target_snap.skipped_oversized_files;
                let (opengrep, trivy) = run_scanners_on_snapshot(
                    &target_snap,
                    &security_root,
                    &rules_path,
                    &operation_id,
                    &mut warnings,
                    "",
                )?;
                if let Some(oid) = head_oid.as_deref() {
                    let base_snap = snapshot::create_git_tree_snapshot(
                        &project_root,
                        &snapshots_root,
                        &format!("{operation_id}-base"),
                        oid,
                        Some(&changed),
                    )
                    .map_err(|reason| {
                        snapshot_terminal_error(
                            "A bounded baseline snapshot from HEAD could not be prepared",
                            &reason,
                            &operation_id,
                        )
                    })?;
                    let _base_cleanup = SnapshotCleanup(base_snap.path.clone());
                    baseline_file_count = base_snap.file_count;
                    append_snapshot_warnings(&mut warnings, &base_snap, "Baseline: ");
                    let (base_og, base_tr) = run_scanners_on_snapshot(
                        &base_snap,
                        &security_root,
                        &rules_path,
                        &operation_id,
                        &mut warnings,
                        "Baseline: ",
                    )?;
                    baseline_opengrep = Some(base_og);
                    baseline_trivy = Some(base_tr);
                } else {
                    warnings.push(
                        "HEAD is unborn; all changed working tree files were evaluated as newly added."
                            .to_owned(),
                    );
                    baseline_opengrep = Some(empty_opengrep_report());
                    baseline_trivy = Some(empty_trivy_report());
                }
                (
                    target_snap.digest,
                    target_snap.file_count,
                    target_snap.total_bytes,
                    opengrep,
                    trivy,
                )
            }
        }
        "latest_commit" => {
            ensure_usable_git_worktree(&project_root, "Latest-commit", &operation_id)?;
            let head_oid = snapshot::resolve_commit_oid(&project_root, "HEAD")
                .map_err(|_| {
                    terminal_error(
                        "security_git_failed",
                        "Git HEAD could not be inspected safely.",
                        &operation_id,
                    )
                })?
                .ok_or_else(|| {
                    terminal_error(
                        "security_no_commits",
                        "Latest-commit scanning requires at least one commit.",
                        &operation_id,
                    )
                })?;
            let parent_oid =
                snapshot::resolve_commit_oid(&project_root, "HEAD^1").map_err(|_| {
                    terminal_error(
                        "security_git_failed",
                        "The parent commit of HEAD could not be inspected safely.",
                        &operation_id,
                    )
                })?;
            target_ref = Some(head_oid.clone());
            baseline_ref = Some(parent_oid.clone().unwrap_or_else(|| "ROOT".to_owned()));
            let changed = snapshot::changed_paths_between_commits(
                &project_root,
                parent_oid.as_deref(),
                &head_oid,
            )
            .map_err(|_| {
                terminal_error(
                    "security_git_failed",
                    "Files changed in the latest commit could not be listed.",
                    &operation_id,
                )
            })?;
            if changed.is_empty() {
                warnings.push(
                    "HEAD introduced no file changes compared to its first parent.".to_owned(),
                );
                baseline_opengrep = Some(empty_opengrep_report());
                baseline_trivy = Some(empty_trivy_report());
                (
                    format!("{:x}", Sha256::digest(head_oid.as_bytes())),
                    0,
                    0,
                    empty_opengrep_report(),
                    empty_trivy_report(),
                )
            } else {
                let target_snap = snapshot::create_git_tree_snapshot(
                    &project_root,
                    &snapshots_root,
                    &format!("{operation_id}-target"),
                    &head_oid,
                    Some(&changed),
                )
                .map_err(|reason| {
                    snapshot_terminal_error(
                        "A bounded snapshot of HEAD could not be prepared",
                        &reason,
                        &operation_id,
                    )
                })?;
                let _target_cleanup = SnapshotCleanup(target_snap.path.clone());
                append_snapshot_warnings(&mut warnings, &target_snap, "");
                skipped_symlinks = target_snap.skipped_symlinks;
                skipped_submodules = target_snap.skipped_submodules;
                skipped_policy_files = target_snap.skipped_policy_files;
                skipped_ignored_files = target_snap.skipped_ignored_files;
                skipped_oversized_files = target_snap.skipped_oversized_files;
                let (opengrep, trivy) = run_scanners_on_snapshot(
                    &target_snap,
                    &security_root,
                    &rules_path,
                    &operation_id,
                    &mut warnings,
                    "",
                )?;
                if let Some(parent) = parent_oid.as_deref() {
                    let base_snap = snapshot::create_git_tree_snapshot(
                        &project_root,
                        &snapshots_root,
                        &format!("{operation_id}-base"),
                        parent,
                        Some(&changed),
                    )
                    .map_err(|reason| {
                        snapshot_terminal_error(
                            "A bounded snapshot of HEAD's parent commit could not be prepared",
                            &reason,
                            &operation_id,
                        )
                    })?;
                    let _base_cleanup = SnapshotCleanup(base_snap.path.clone());
                    baseline_file_count = base_snap.file_count;
                    append_snapshot_warnings(&mut warnings, &base_snap, "Baseline: ");
                    let (base_og, base_tr) = run_scanners_on_snapshot(
                        &base_snap,
                        &security_root,
                        &rules_path,
                        &operation_id,
                        &mut warnings,
                        "Baseline: ",
                    )?;
                    baseline_opengrep = Some(base_og);
                    baseline_trivy = Some(base_tr);
                } else {
                    warnings.push(
                        "HEAD is the initial commit with no parent; all commit files were evaluated as newly added."
                            .to_owned(),
                    );
                    baseline_opengrep = Some(empty_opengrep_report());
                    baseline_trivy = Some(empty_trivy_report());
                }
                (
                    target_snap.digest,
                    target_snap.file_count,
                    target_snap.total_bytes,
                    opengrep,
                    trivy,
                )
            }
        }
        "pull_request" => {
            ensure_usable_git_worktree(&project_root, "Pull request", &operation_id)?;
            let head_input = request
                .pr_head_ref
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .unwrap_or("HEAD");
            let target_input = request
                .pr_target_ref
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    terminal_error(
                        "invalid_security_scan_request",
                        "Select a target branch before starting a Pull Request scan.",
                        &operation_id,
                    )
                })?;
            pr_head_ref = Some(snapshot::validate_git_ref(head_input).map_err(|_| {
                terminal_error(
                    "invalid_security_scan_request",
                    "The selected PR head ref is invalid.",
                    &operation_id,
                )
            })?);
            pr_target_ref = Some(snapshot::validate_git_ref(target_input).map_err(|_| {
                terminal_error(
                    "invalid_security_scan_request",
                    "The selected PR target branch is invalid.",
                    &operation_id,
                )
            })?);
            let head_oid =
                snapshot::resolve_commit_oid(&project_root, pr_head_ref.as_deref().unwrap())
                    .map_err(|_| {
                        terminal_error(
                            "security_git_failed",
                            "The selected PR head ref could not be resolved.",
                            &operation_id,
                        )
                    })?
                    .ok_or_else(|| {
                        terminal_error(
                            "security_git_ref_missing",
                            "The selected PR head ref does not resolve to a commit.",
                            &operation_id,
                        )
                    })?;
            let target_branch_oid =
                snapshot::resolve_commit_oid(&project_root, pr_target_ref.as_deref().unwrap())
                    .map_err(|_| {
                        terminal_error(
                            "security_git_failed",
                            "The selected PR target branch could not be resolved.",
                            &operation_id,
                        )
                    })?
                    .ok_or_else(|| {
                        terminal_error(
                            "security_git_ref_missing",
                            "The selected PR target branch does not resolve to a commit.",
                            &operation_id,
                        )
                    })?;
            let merge_base = snapshot::git_merge_base(&project_root, &target_branch_oid, &head_oid)
                .map_err(|message| {
                    terminal_error("security_git_merge_base_failed", &message, &operation_id)
                })?;
            baseline_ref = Some(merge_base.clone());
            target_ref = Some(head_oid.clone());
            if merge_base == head_oid {
                warnings.push(
                    "The pinned PR head has no commits ahead of its merge-base against the target branch."
                        .to_owned(),
                );
                baseline_opengrep = Some(empty_opengrep_report());
                baseline_trivy = Some(empty_trivy_report());
                (
                    format!("{:x}", Sha256::digest(head_oid.as_bytes())),
                    0,
                    0,
                    empty_opengrep_report(),
                    empty_trivy_report(),
                )
            } else {
                let changed = snapshot::changed_paths_between_commits(
                    &project_root,
                    Some(&merge_base),
                    &head_oid,
                )
                .map_err(|_| {
                    terminal_error(
                        "security_git_failed",
                        "Changed files between the PR merge-base and head could not be listed.",
                        &operation_id,
                    )
                })?;
                if changed.is_empty() {
                    warnings.push(
                        "No files changed between the PR merge-base and pinned head commit."
                            .to_owned(),
                    );
                    baseline_opengrep = Some(empty_opengrep_report());
                    baseline_trivy = Some(empty_trivy_report());
                    (
                        format!("{:x}", Sha256::digest(head_oid.as_bytes())),
                        0,
                        0,
                        empty_opengrep_report(),
                        empty_trivy_report(),
                    )
                } else {
                    let target_snap = snapshot::create_git_tree_snapshot(
                        &project_root,
                        &snapshots_root,
                        &format!("{operation_id}-target"),
                        &head_oid,
                        Some(&changed),
                    )
                    .map_err(|reason| {
                        snapshot_terminal_error(
                            "A bounded snapshot of the PR head could not be prepared",
                            &reason,
                            &operation_id,
                        )
                    })?;
                    let _target_cleanup = SnapshotCleanup(target_snap.path.clone());
                    append_snapshot_warnings(&mut warnings, &target_snap, "");
                    skipped_symlinks = target_snap.skipped_symlinks;
                    skipped_submodules = target_snap.skipped_submodules;
                    skipped_policy_files = target_snap.skipped_policy_files;
                    skipped_ignored_files = target_snap.skipped_ignored_files;
                    skipped_oversized_files = target_snap.skipped_oversized_files;
                    let (opengrep, trivy) = run_scanners_on_snapshot(
                        &target_snap,
                        &security_root,
                        &rules_path,
                        &operation_id,
                        &mut warnings,
                        "",
                    )?;
                    let base_snap = snapshot::create_git_tree_snapshot(
                        &project_root,
                        &snapshots_root,
                        &format!("{operation_id}-base"),
                        &merge_base,
                        Some(&changed),
                    )
                    .map_err(|reason| {
                        snapshot_terminal_error(
                            "A bounded snapshot of the PR merge-base could not be prepared",
                            &reason,
                            &operation_id,
                        )
                    })?;
                    let _base_cleanup = SnapshotCleanup(base_snap.path.clone());
                    baseline_file_count = base_snap.file_count;
                    append_snapshot_warnings(&mut warnings, &base_snap, "Baseline: ");
                    let (base_og, base_tr) = run_scanners_on_snapshot(
                        &base_snap,
                        &security_root,
                        &rules_path,
                        &operation_id,
                        &mut warnings,
                        "Baseline: ",
                    )?;
                    baseline_opengrep = Some(base_og);
                    baseline_trivy = Some(base_tr);
                    (
                        target_snap.digest,
                        target_snap.file_count,
                        target_snap.total_bytes,
                        opengrep,
                        trivy,
                    )
                }
            }
        }
        _ => {
            return Err(terminal_error(
                "invalid_security_scan_request",
                "Unsupported security scan scope.",
                &operation_id,
            ));
        }
    };

    Ok(SecurityScanResponse {
        scan_id: operation_id,
        scope: request.scope,
        lifecycle: "completed".to_owned(),
        baseline_ref,
        target_ref,
        pr_head_ref,
        pr_target_ref,
        opengrep_version: "2.0.0".to_owned(),
        trivy_version: "0.76.2".to_owned(),
        snapshot_digest,
        file_count,
        total_bytes,
        baseline_file_count,
        skipped_symlinks,
        skipped_submodules,
        skipped_policy_files,
        skipped_ignored_files,
        skipped_oversized_files,
        opengrep: opengrep_output,
        trivy: trivy_output,
        baseline_opengrep,
        baseline_trivy,
        review_findings: serde_json::json!([]),
        verification_overrides: serde_json::json!({}),
        warnings,
        error_message: None,
        started_at,
        completed_at: now_ms(),
    })
}

fn resolve_security_project(
    project_id: &str,
    operation_id: &str,
) -> Result<(PathBuf, String), IpcError> {
    let project_root = fs::canonicalize(project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The security workspace is no longer available.",
            operation_id,
        )
    })?;
    if !project_root.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Security analysis requires a project folder.",
            operation_id,
        ));
    }
    let canonical_project = project_root.to_string_lossy().into_owned();
    Ok((project_root, canonical_project))
}

async fn persist_security_scan(
    pool: &SqlitePool,
    project_id: &str,
    scan: &SecurityScanResponse,
    operation_id: &str,
) -> Result<(), IpcError> {
    let warnings_json = serde_json::to_string(&scan.warnings).unwrap_or_else(|_| "[]".to_owned());
    let opengrep_json =
        serde_json::to_string(&scan.opengrep).unwrap_or_else(|_| "{\"results\":[]}".to_owned());
    let trivy_json =
        serde_json::to_string(&scan.trivy).unwrap_or_else(|_| "{\"Results\":[]}".to_owned());
    let baseline_opengrep_json = scan
        .baseline_opengrep
        .as_ref()
        .and_then(|value| serde_json::to_string(value).ok());
    let baseline_trivy_json = scan
        .baseline_trivy
        .as_ref()
        .and_then(|value| serde_json::to_string(value).ok());
    let review_findings_json =
        serde_json::to_string(&scan.review_findings).unwrap_or_else(|_| "[]".to_owned());
    let verification_overrides_json =
        serde_json::to_string(&scan.verification_overrides).unwrap_or_else(|_| "{}".to_owned());

    sqlx::query(
        r#"
        INSERT INTO security_scans (
            id, project_id, scope, lifecycle,
            baseline_ref, target_ref, pr_head_ref, pr_target_ref,
            opengrep_version, trivy_version, snapshot_digest,
            file_count, total_bytes, baseline_file_count,
            skipped_symlinks, skipped_submodules, skipped_policy_files,
            skipped_ignored_files, skipped_oversized_files,
            warnings_json, opengrep_json, trivy_json,
            baseline_opengrep_json, baseline_trivy_json,
            review_findings_json, verification_overrides_json,
            error_message, started_at, completed_at
        ) VALUES (
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?,
            ?, ?,
            ?, ?, ?,
            ?, ?,
            ?, ?,
            ?, ?, ?
        )
        "#,
    )
    .bind(&scan.scan_id)
    .bind(project_id)
    .bind(&scan.scope)
    .bind(&scan.lifecycle)
    .bind(&scan.baseline_ref)
    .bind(&scan.target_ref)
    .bind(&scan.pr_head_ref)
    .bind(&scan.pr_target_ref)
    .bind(&scan.opengrep_version)
    .bind(&scan.trivy_version)
    .bind(&scan.snapshot_digest)
    .bind(scan.file_count as i64)
    .bind(scan.total_bytes as i64)
    .bind(scan.baseline_file_count as i64)
    .bind(scan.skipped_symlinks as i64)
    .bind(scan.skipped_submodules as i64)
    .bind(scan.skipped_policy_files as i64)
    .bind(scan.skipped_ignored_files as i64)
    .bind(scan.skipped_oversized_files as i64)
    .bind(&warnings_json)
    .bind(&opengrep_json)
    .bind(&trivy_json)
    .bind(&baseline_opengrep_json)
    .bind(&baseline_trivy_json)
    .bind(&review_findings_json)
    .bind(&verification_overrides_json)
    .bind(&scan.error_message)
    .bind(scan.started_at)
    .bind(scan.completed_at)
    .execute(pool)
    .await
    .map(|_| ())
    .map_err(|_| {
        terminal_error(
            "security_scan_persist_failed",
            "The security scan report could not be saved locally.",
            operation_id,
        )
    })
}

#[tauri::command]
pub(crate) async fn start_security_scan(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: SecurityScanRequest,
) -> Result<SecurityScanResponse, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !matches!(
            request.scope.as_str(),
            "full" | "changes" | "pull_request" | "latest_commit"
        )
    {
        return Err(terminal_error(
            "invalid_security_scan_request",
            "Select a valid security scan scope.",
            &request.operation_id,
        ));
    }
    let (project_root, canonical_project) =
        resolve_security_project(&request.project_id, &request.operation_id)?;

    let resource_root = app.path().resource_dir().unwrap_or_default();
    let security_root = app
        .path()
        .app_data_dir()
        .unwrap_or_default()
        .join("security");
    let rules_path = resource_root.join("security").join("rules.yaml");
    if !verify_pinned_asset(
        &pinned_asset_path(&security_root, "opengrep"),
        OPENGREP_SHA256,
    ) || !verify_pinned_asset(&pinned_asset_path(&security_root, "trivy"), TRIVY_SHA256)
        || count_original_rules(&rules_path) == 0
        || !security_root.join("trivy-cache/db/trivy.db").is_file()
        || !security_root.join("trivy-cache/db/metadata.json").is_file()
    {
        return Err(terminal_error(
            "security_runtime_incomplete",
            "Install the verified scanner tools, curated rules, and local vulnerability database before scanning.",
            &request.operation_id,
        ));
    }

    let started_at = now_ms();
    let operation_id = request.operation_id.clone();
    let scan_request = request.clone();
    let scan_result = tokio::task::spawn_blocking(move || {
        execute_scan(project_root, security_root, rules_path, scan_request)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "security_scan_interrupted",
            "The security scan was interrupted.",
            &operation_id,
        )
    })?;

    let pool = open_domain_database(&app, &database).await?;
    match scan_result {
        Ok(response) => {
            persist_security_scan(&pool, &canonical_project, &response, &operation_id).await?;
            Ok(response)
        }
        Err(error) => {
            let failed = SecurityScanResponse {
                scan_id: operation_id.clone(),
                scope: request.scope,
                lifecycle: "failed".to_owned(),
                baseline_ref: None,
                target_ref: None,
                pr_head_ref: request.pr_head_ref,
                pr_target_ref: request.pr_target_ref,
                opengrep_version: "2.0.0".to_owned(),
                trivy_version: "0.76.2".to_owned(),
                snapshot_digest: String::new(),
                file_count: 0,
                total_bytes: 0,
                baseline_file_count: 0,
                skipped_symlinks: 0,
                skipped_submodules: 0,
                skipped_policy_files: 0,
                skipped_ignored_files: 0,
                skipped_oversized_files: 0,
                opengrep: empty_opengrep_report(),
                trivy: empty_trivy_report(),
                baseline_opengrep: None,
                baseline_trivy: None,
                review_findings: serde_json::json!([]),
                verification_overrides: serde_json::json!({}),
                warnings: Vec::new(),
                error_message: Some(error.message.clone()),
                started_at,
                completed_at: now_ms(),
            };
            let _ = persist_security_scan(&pool, &canonical_project, &failed, &operation_id).await;
            Err(error)
        }
    }
}

#[tauri::command]
pub(crate) async fn list_security_scans(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: SecurityCapabilitiesRequest,
) -> Result<Vec<SecurityScanResponse>, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_security_request",
            "The security history request is invalid.",
            &request.operation_id,
        ));
    }
    let (_, canonical_project) =
        resolve_security_project(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &database).await?;
    let rows = sqlx::query(
        r#"
        SELECT
            id, scope, lifecycle, baseline_ref, target_ref, pr_head_ref, pr_target_ref,
            opengrep_version, trivy_version, snapshot_digest,
            file_count, total_bytes, baseline_file_count,
            skipped_symlinks, skipped_submodules, skipped_policy_files,
            skipped_ignored_files, skipped_oversized_files,
            warnings_json, opengrep_json, trivy_json,
            baseline_opengrep_json, baseline_trivy_json,
            review_findings_json, verification_overrides_json,
            error_message, started_at, completed_at
        FROM security_scans
        WHERE project_id = ?
        ORDER BY completed_at DESC
        LIMIT 50
        "#,
    )
    .bind(&canonical_project)
    .fetch_all(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "security_history_read_failed",
            "Saved security scan history could not be loaded.",
            &request.operation_id,
        )
    })?;

    let mut scans = Vec::with_capacity(rows.len());
    for row in rows {
        let warnings: Vec<String> = row
            .try_get::<String, _>("warnings_json")
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let opengrep: serde_json::Value = row
            .try_get::<String, _>("opengrep_json")
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(empty_opengrep_report);
        let trivy: serde_json::Value = row
            .try_get::<String, _>("trivy_json")
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(empty_trivy_report);
        let baseline_opengrep: Option<serde_json::Value> = row
            .try_get::<Option<String>, _>("baseline_opengrep_json")
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok());
        let baseline_trivy: Option<serde_json::Value> = row
            .try_get::<Option<String>, _>("baseline_trivy_json")
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str(&raw).ok());
        let review_findings: serde_json::Value = row
            .try_get::<String, _>("review_findings_json")
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(|| serde_json::json!([]));
        let verification_overrides: serde_json::Value = row
            .try_get::<String, _>("verification_overrides_json")
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        scans.push(SecurityScanResponse {
            scan_id: row.try_get("id").unwrap_or_default(),
            scope: row.try_get("scope").unwrap_or_default(),
            lifecycle: row.try_get("lifecycle").unwrap_or_default(),
            baseline_ref: row.try_get("baseline_ref").ok().flatten(),
            target_ref: row.try_get("target_ref").ok().flatten(),
            pr_head_ref: row.try_get("pr_head_ref").ok().flatten(),
            pr_target_ref: row.try_get("pr_target_ref").ok().flatten(),
            opengrep_version: row.try_get("opengrep_version").unwrap_or_default(),
            trivy_version: row.try_get("trivy_version").unwrap_or_default(),
            snapshot_digest: row.try_get("snapshot_digest").unwrap_or_default(),
            file_count: row.try_get::<i64, _>("file_count").unwrap_or(0).max(0) as usize,
            total_bytes: row.try_get::<i64, _>("total_bytes").unwrap_or(0).max(0) as u64,
            baseline_file_count: row
                .try_get::<i64, _>("baseline_file_count")
                .unwrap_or(0)
                .max(0) as usize,
            skipped_symlinks: row
                .try_get::<i64, _>("skipped_symlinks")
                .unwrap_or(0)
                .max(0) as usize,
            skipped_submodules: row
                .try_get::<i64, _>("skipped_submodules")
                .unwrap_or(0)
                .max(0) as usize,
            skipped_policy_files: row
                .try_get::<i64, _>("skipped_policy_files")
                .unwrap_or(0)
                .max(0) as usize,
            skipped_ignored_files: row
                .try_get::<i64, _>("skipped_ignored_files")
                .unwrap_or(0)
                .max(0) as usize,
            skipped_oversized_files: row
                .try_get::<i64, _>("skipped_oversized_files")
                .unwrap_or(0)
                .max(0) as usize,
            opengrep,
            trivy,
            baseline_opengrep,
            baseline_trivy,
            review_findings,
            verification_overrides,
            warnings,
            error_message: row.try_get("error_message").ok().flatten(),
            started_at: row.try_get("started_at").unwrap_or(0),
            completed_at: row.try_get("completed_at").unwrap_or(0),
        });
    }
    Ok(scans)
}

#[tauri::command]
pub(crate) async fn save_security_review_state(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: SecurityReviewSaveRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.scan_id)
    {
        return Err(terminal_error(
            "invalid_security_review_request",
            "The security review update request is invalid.",
            &request.operation_id,
        ));
    }
    let Some(review_array) = request.review_findings.as_array() else {
        return Err(terminal_error(
            "invalid_security_review_request",
            "Security review findings must be a list.",
            &request.operation_id,
        ));
    };
    if review_array.len() > 500
        || review_array.iter().any(|item| {
            item.get("origin").and_then(serde_json::Value::as_str) != Some("rook_review")
                || !matches!(
                    item.get("verification").and_then(serde_json::Value::as_str),
                    Some("needs_review" | "reviewer_confirmed" | "disputed")
                )
        })
    {
        return Err(terminal_error(
            "invalid_security_review_request",
            "Rook review findings must keep valid review origin and verification state.",
            &request.operation_id,
        ));
    }
    let Some(overrides_map) = request.verification_overrides.as_object() else {
        return Err(terminal_error(
            "invalid_security_review_request",
            "Finding verification overrides must be a mapping.",
            &request.operation_id,
        ));
    };
    if overrides_map.len() > 10_000
        || overrides_map.values().any(|value| {
            !matches!(
                value.as_str(),
                Some("scanner_reported" | "needs_review" | "reviewer_confirmed" | "disputed")
            )
        })
    {
        return Err(terminal_error(
            "invalid_security_review_request",
            "Finding verification overrides contain an unsupported state.",
            &request.operation_id,
        ));
    }
    let (_, canonical_project) =
        resolve_security_project(&request.project_id, &request.operation_id)?;
    let pool = open_domain_database(&app, &database).await?;
    let review_json =
        serde_json::to_string(&request.review_findings).unwrap_or_else(|_| "[]".to_owned());
    let overrides_json =
        serde_json::to_string(&request.verification_overrides).unwrap_or_else(|_| "{}".to_owned());
    let result = sqlx::query(
        "UPDATE security_scans SET review_findings_json = ?, verification_overrides_json = ? WHERE id = ? AND project_id = ?",
    )
    .bind(review_json)
    .bind(overrides_json)
    .bind(&request.scan_id)
    .bind(&canonical_project)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "security_review_save_failed",
            "Security review updates could not be saved.",
            &request.operation_id,
        )
    })?;
    if result.rows_affected() == 0 {
        return Err(terminal_error(
            "security_scan_missing",
            "The selected security scan was not found for this project.",
            &request.operation_id,
        ));
    }
    Ok(())
}

fn sanitize_trivy_output(
    output: serde_json::Value,
    snapshot_root: &Path,
) -> Result<serde_json::Value, String> {
    let results = match output.get("Results") {
        None | Some(serde_json::Value::Null) => &[][..],
        Some(serde_json::Value::Array(results)) => results.as_slice(),
        Some(_) => return Err("Trivy returned an invalid report".to_owned()),
    };
    let mut safe_results = Vec::new();
    for result in results {
        let Some(target) = result.get("Target").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let Some(target) = relative_snapshot_path(target, snapshot_root) else {
            continue;
        };
        let mut safe = serde_json::json!({ "Target": target });
        for key in ["Class", "Type"] {
            if let Some(value) = result.get(key) {
                safe[key] = value.clone();
            }
        }
        for (array_key, fields) in [
            (
                "Vulnerabilities",
                [
                    "VulnerabilityID",
                    "PkgName",
                    "PkgID",
                    "InstalledVersion",
                    "FixedVersion",
                    "Severity",
                    "Fingerprint",
                    "Title",
                    "CVSS",
                ]
                .as_slice(),
            ),
            (
                "Secrets",
                [
                    "RuleID",
                    "Category",
                    "Severity",
                    "Title",
                    "StartLine",
                    "EndLine",
                ]
                .as_slice(),
            ),
            (
                "Misconfigurations",
                ["ID", "Title", "Severity", "PrimaryURL", "CauseMetadata"].as_slice(),
            ),
        ] {
            if let Some(items) = result.get(array_key).and_then(serde_json::Value::as_array) {
                let safe_items: Vec<_> = items
                    .iter()
                    .map(|item| {
                        let mut safe_item = serde_json::Map::new();
                        for field in fields {
                            if let Some(value) = item.get(*field) {
                                if *field == "CauseMetadata" {
                                    let mut cause = serde_json::Map::new();
                                    for cause_field in
                                        ["Provider", "Service", "StartLine", "EndLine"]
                                    {
                                        if let Some(value) = value.get(cause_field) {
                                            cause.insert(cause_field.to_owned(), value.clone());
                                        }
                                    }
                                    safe_item.insert(
                                        field.to_string(),
                                        serde_json::Value::Object(cause),
                                    );
                                } else {
                                    safe_item.insert(field.to_string(), value.clone());
                                }
                            }
                        }
                        serde_json::Value::Object(safe_item)
                    })
                    .collect();
                if !safe_items.is_empty() {
                    safe[array_key] = serde_json::Value::Array(safe_items);
                }
            }
        }
        safe_results.push(safe);
    }
    Ok(serde_json::json!({
        "SchemaVersion": output.get("SchemaVersion").cloned().unwrap_or(serde_json::Value::Null),
        "Trivy": output.get("Trivy").and_then(|value| value.get("Version")).map(|version| serde_json::json!({"Version": version})).unwrap_or(serde_json::Value::Null),
        "Results": safe_results,
    }))
}

fn install_pinned_scanners(security_root: &Path, operation_id: &str) -> Result<(), IpcError> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return Err(terminal_error(
            "security_platform_unsupported",
            "Verified scanner setup is currently available only on Apple Silicon macOS.",
            operation_id,
        ));
    }
    let runtime_dir = security_root.join("runtime");
    fs::create_dir_all(&runtime_dir).map_err(|_| {
        terminal_error(
            "security_setup_failed",
            "Scanner storage could not be prepared.",
            operation_id,
        )
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&runtime_dir, fs::Permissions::from_mode(0o700)).map_err(|_| {
            terminal_error(
                "security_setup_failed",
                "Scanner storage permissions could not be secured.",
                operation_id,
            )
        })?;
    }

    let opengrep_path = pinned_asset_path(security_root, "opengrep");
    if hash_file(&opengrep_path).ok().as_deref() != Some(OPENGREP_SHA256) {
        let partial = runtime_dir.join(format!("opengrep-{}.partial", operation_id));
        let _ = fs::remove_file(&partial);
        let result =
            download_with_curl(OPENGREP_URL, &partial, MAX_OPENGREP_BYTES).and_then(|_| {
                let actual = hash_file(&partial)?;
                if actual != OPENGREP_SHA256 {
                    return Err("Opengrep checksum verification failed".to_owned());
                }
                fs::rename(&partial, &opengrep_path)
                    .map_err(|_| "Opengrep could not be installed atomically".to_owned())
            });
        if result.is_err() {
            let _ = fs::remove_file(&partial);
            return Err(terminal_error(
                "security_setup_failed",
                "Pinned Opengrep could not be installed and verified.",
                operation_id,
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&opengrep_path, fs::Permissions::from_mode(0o700)).map_err(
                |_| {
                    terminal_error(
                        "security_setup_failed",
                        "Opengrep executable permissions could not be set.",
                        operation_id,
                    )
                },
            )?;
        }
    }

    let license_path = runtime_dir.join("OPENGREP-LICENSE");
    if !license_path.is_file() {
        let partial = runtime_dir.join(format!("opengrep-license-{}.partial", operation_id));
        let _ = fs::remove_file(&partial);
        let license_result =
            download_with_curl(OPENGREP_LICENSE_URL, &partial, 100_000).and_then(|_| {
                let text = fs::read_to_string(&partial)
                    .map_err(|_| "Opengrep license text was invalid".to_owned())?;
                if !text.contains("GNU LESSER GENERAL PUBLIC LICENSE") {
                    return Err("Opengrep license text failed validation".to_owned());
                }
                fs::rename(&partial, &license_path)
                    .map_err(|_| "Opengrep license could not be stored".to_owned())
            });
        if license_result.is_err() {
            let _ = fs::remove_file(&partial);
            return Err(terminal_error(
                "security_setup_failed",
                "The Opengrep license notice could not be retrieved.",
                operation_id,
            ));
        }
    }

    let trivy_path = pinned_asset_path(security_root, "trivy");
    if hash_file(&trivy_path).ok().as_deref() != Some(TRIVY_SHA256) {
        let archive = runtime_dir.join(format!("trivy-{}.partial.tar.gz", operation_id));
        let staging = runtime_dir.join(format!("trivy-{}-staging", operation_id));
        let _ = fs::remove_file(&archive);
        let _ = fs::remove_dir_all(&staging);
        let result = (|| -> Result<(), String> {
            download_with_curl(TRIVY_ARCHIVE_URL, &archive, MAX_TRIVY_ARCHIVE_BYTES)?;
            if hash_file(&archive)? != TRIVY_ARCHIVE_SHA256 {
                return Err("Trivy archive checksum verification failed".to_owned());
            }
            fs::create_dir(&staging)
                .map_err(|_| "Trivy staging directory could not be created".to_owned())?;
            let status = Command::new("/usr/bin/tar")
                .args(["-xzf"])
                .arg(&archive)
                .args(["-C"])
                .arg(&staging)
                .args(["trivy", "LICENSE"])
                .env_clear()
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|_| "Trivy archive could not be safely extracted".to_owned())?;
            if !status.success() || hash_file(&staging.join("trivy"))? != TRIVY_SHA256 {
                return Err("extracted Trivy executable failed checksum verification".to_owned());
            }
            if !staging.join("LICENSE").is_file() {
                return Err("Trivy license notice was missing from its release archive".to_owned());
            }
            fs::rename(staging.join("trivy"), &trivy_path)
                .map_err(|_| "Trivy could not be installed atomically".to_owned())?;
            fs::rename(staging.join("LICENSE"), runtime_dir.join("TRIVY-LICENSE"))
                .map_err(|_| "Trivy license notice could not be installed".to_owned())?;
            Ok(())
        })();
        let _ = fs::remove_file(&archive);
        let _ = fs::remove_dir_all(&staging);
        if result.is_err() {
            let _ = fs::remove_file(&trivy_path);
            return Err(terminal_error(
                "security_setup_failed",
                "Pinned Trivy could not be installed and verified.",
                operation_id,
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&trivy_path, fs::Permissions::from_mode(0o700)).map_err(|_| {
                terminal_error(
                    "security_setup_failed",
                    "Trivy executable permissions could not be set.",
                    operation_id,
                )
            })?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn download_security_scanners(
    app: tauri::AppHandle,
    request: SecuritySetupRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_security_request",
            "The scanner setup request is invalid.",
            &request.operation_id,
        ));
    }
    let security_root = app
        .path()
        .app_data_dir()
        .map_err(|_| {
            terminal_error(
                "security_setup_failed",
                "App storage is unavailable.",
                &request.operation_id,
            )
        })?
        .join("security");
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || install_pinned_scanners(&security_root, &operation_id))
        .await
        .map_err(|_| {
            terminal_error(
                "security_setup_failed",
                "Scanner setup was interrupted.",
                &request.operation_id,
            )
        })?
}

fn download_vulnerability_database(
    security_root: &Path,
    operation_id: &str,
) -> Result<(), IpcError> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return Err(terminal_error(
            "security_platform_unsupported",
            "Verified scanner setup is currently available only on Apple Silicon macOS.",
            operation_id,
        ));
    }
    let trivy = pinned_asset_path(security_root, "trivy");
    if hash_file(&trivy).ok().as_deref() != Some(TRIVY_SHA256) {
        return Err(terminal_error(
            "security_scanner_missing",
            "Install and verify Trivy before downloading vulnerability data.",
            operation_id,
        ));
    }
    let cache_dir = security_root.join("trivy-cache");
    fs::create_dir_all(&cache_dir).map_err(|_| {
        terminal_error(
            "security_database_failed",
            "Security data storage could not be prepared.",
            operation_id,
        )
    })?;
    let cache = cache_dir.to_string_lossy().into_owned();
    run_bounded(
        &trivy,
        &[
            "fs",
            "--cache-dir",
            &cache,
            "--config",
            "",
            "--disable-telemetry",
            "--skip-version-check",
            "--skip-java-db-update",
            "--skip-check-update",
            "--skip-vex-repo-update",
            "--download-db-only",
        ],
        Duration::from_secs(30 * 60),
    )
    .map_err(|_| {
        terminal_error(
            "security_database_failed",
            "The Trivy vulnerability database could not be downloaded. No project scan was run.",
            operation_id,
        )
    })
}

#[tauri::command]
pub(crate) async fn download_security_database(
    app: tauri::AppHandle,
    request: SecuritySetupRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_security_request",
            "The vulnerability database request is invalid.",
            &request.operation_id,
        ));
    }
    let security_root = app
        .path()
        .app_data_dir()
        .map_err(|_| {
            terminal_error(
                "security_database_failed",
                "App storage is unavailable.",
                &request.operation_id,
            )
        })?
        .join("security");
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        download_vulnerability_database(&security_root, &operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "security_database_failed",
            "The database operation was interrupted.",
            &request.operation_id,
        )
    })?
}

#[tauri::command]
pub(crate) async fn get_security_capabilities(
    app: tauri::AppHandle,
    request: SecurityCapabilitiesRequest,
) -> Result<SecurityCapabilities, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_security_request",
            "The security capability request is invalid.",
            &request.operation_id,
        ));
    }
    let (project, _) = resolve_security_project(&request.project_id, &request.operation_id)?;
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        let resource_root = app.path().resource_dir().unwrap_or_default();
        let security_root = app
            .path()
            .app_data_dir()
            .unwrap_or_default()
            .join("security");
        let runtime_dir = security_root.join("runtime");
        let opengrep_path = pinned_asset_path(&security_root, "opengrep");
        let trivy_path = pinned_asset_path(&security_root, "trivy");
        let rules_path = resource_root.join("security").join("rules.yaml");
        let rules_count = count_original_rules(&rules_path);
        let database_path = security_root.join("trivy-cache").join("db");
        let (rook_available, rook_reason) =
            match rook_runtime::resolve_rook_runtime_for_launch(&app, &operation_id) {
                Ok(_) => (true, None),
                Err(error) => (false, Some(error.message)),
            };
        let git_worktree_usable = snapshot::is_usable_git_worktree(&project);
        let branch_info = if git_worktree_usable {
            snapshot::list_git_branches(&project)
        } else {
            snapshot::GitBranchInfo::default()
        };

        Ok(SecurityCapabilities {
            opengrep: engine_capability(
                "opengrep",
                verify_pinned_asset(&opengrep_path, OPENGREP_SHA256),
            ),
            trivy: engine_capability("trivy", verify_pinned_asset(&trivy_path, TRIVY_SHA256)),
            platform_supported: cfg!(all(target_os = "macos", target_arch = "aarch64")),
            rules_available: rules_count > 0,
            rules_count,
            opengrep_license_available: runtime_dir.join("OPENGREP-LICENSE").is_file(),
            trivy_license_available: runtime_dir.join("TRIVY-LICENSE").is_file(),
            database_available: database_path.join("trivy.db").is_file()
                && database_path.join("metadata.json").is_file(),
            rook_available,
            rook_reason,
            rook_isolation_enforced: true,
            git_branch: branch_info.current_branch,
            git_branches: branch_info.branches,
            default_target_branch: branch_info.default_target_branch,
            git_worktree_usable,
            network_required: false,
            trust_required: false,
        })
    })
    .await
    .map_err(|_| {
        terminal_error(
            "security_capabilities_interrupted",
            "Security runtime status could not be checked.",
            &request.operation_id,
        )
    })?
}

#[cfg(test)]
mod security_tests {
    use super::*;

    #[test]
    fn missing_engine_reports_explicit_reason() {
        let status = engine_capability("trivy", false);
        assert_eq!(status.status, "missing");
        assert!(status.reason.is_some());
    }

    #[test]
    fn scanner_assets_are_confined_to_the_private_runtime_directory() {
        let path = pinned_asset_path(Path::new("/app/data/security"), "opengrep");
        assert!(path.starts_with("/app/data/security/runtime"));
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some("opengrep")
        );
    }

    #[test]
    fn opengrep_normalization_omits_source_and_untrusted_fields() {
        let root = Path::new("/private/snapshot");
        let secret = "synthetic-source-secret-7e39";
        let raw = serde_json::json!({
            "errors": [],
            "paths": {"scanned": ["private path"]},
            "results": [{
                "path": "/private/snapshot/src/app.ts",
                "lines": secret,
                "check_id": "laplace.javascript.security.dynamic-eval",
                "start": {"line": 3, "col": 1},
                "extra": {
                    "message": "Avoid dynamic evaluation.",
                    "severity": "WARNING",
                    "lines": secret,
                    "metadata": {"category": "security"}
                }
            }]
        });

        let safe = sanitize_opengrep_output(raw, root).unwrap();
        let serialized = serde_json::to_string(&safe).unwrap();

        assert!(serialized.contains("src/app.ts"));
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("private path"));
    }

    #[test]
    fn trivy_normalization_omits_secret_values_and_source_lines() {
        let root = Path::new("/private/snapshot");
        let secret = "synthetic-token-value-86af";
        let raw = serde_json::json!({
            "SchemaVersion": 2,
            "Trivy": {"Version": "0.76.2", "Secret": secret},
            "Results": [{
                "Target": "/private/snapshot/src/config.ts",
                "Class": "lang-pkgs",
                "Type": "npm",
                "Secrets": [{
                    "RuleID": "generic-secret",
                    "Severity": "HIGH",
                    "Title": "Potential secret",
                    "Match": secret,
                    "Code": {"Lines": [{"Content": secret}]},
                    "StartLine": 4,
                    "EndLine": 4
                }]
            }]
        });

        let safe = sanitize_trivy_output(raw, root).unwrap();
        let serialized = serde_json::to_string(&safe).unwrap();

        assert!(serialized.contains("src/config.ts"));
        assert!(!serialized.contains(secret));
        assert!(serialized.contains("generic-secret"));
    }

    #[test]
    fn trivy_empty_success_report_normalizes_to_an_empty_results_list() {
        let raw = serde_json::json!({
            "SchemaVersion": 2,
            "Trivy": {"Version": "0.76.2"},
            "ArtifactType": "filesystem"
        });
        let safe = sanitize_trivy_output(raw, Path::new("/private/snapshot")).unwrap();
        assert_eq!(safe["Results"], serde_json::json!([]));
    }

    #[test]
    fn opengrep_scan_errors_fail_closed_instead_of_being_dropped() {
        let raw = serde_json::json!({
            "errors": [{"message": "synthetic failure"}],
            "results": []
        });
        assert!(sanitize_opengrep_output(raw, Path::new("/private/snapshot")).is_err());
    }

    #[test]
    fn opengrep_nonfatal_parse_warnings_preserve_results_and_strip_raw_spans() {
        let raw = serde_json::json!({
            "errors": [{
                "code": 3,
                "level": "warn",
                "message": "Syntax error with raw source snippet",
                "path": "/private/snapshot/src/App.tsx"
            }],
            "results": [{
                "path": "/private/snapshot/src/unsafe.ts",
                "check_id": "laplace.javascript.dynamic-code-eval",
                "start": {"line": 2, "col": 1},
                "extra": {"message": "Avoid eval"}
            }]
        });
        assert_eq!(opengrep_nonfatal_warning_count(&raw), 1);
        let safe = sanitize_opengrep_output(raw, Path::new("/private/snapshot")).unwrap();
        let serialized = serde_json::to_string(&safe).unwrap();
        assert!(serialized.contains("src/unsafe.ts"));
        assert!(!serialized.contains("raw source snippet"));
    }

    #[test]
    fn original_rules_pack_validates_laplace_header_and_rule_count() {
        let dir = std::env::temp_dir().join(format!("laplace-rules-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let valid = dir.join("rules.yaml");
        fs::write(
            &valid,
            "# Laplace-authored original rules.\nrules:\n  - id: laplace.js.eval\n  - id: laplace.js.fn\n",
        )
        .unwrap();
        assert_eq!(count_original_rules(&valid), 2);

        let third_party = dir.join("third_party.yaml");
        fs::write(&third_party, "rules:\n  - id: external.rule\n").unwrap();
        assert_eq!(count_original_rules(&third_party), 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
