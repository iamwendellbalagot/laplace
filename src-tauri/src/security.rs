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
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SecurityScanResponse {
    pub(crate) scan_id: String,
    pub(crate) scope: String,
    pub(crate) lifecycle: String,
    pub(crate) opengrep_version: String,
    pub(crate) trivy_version: String,
    pub(crate) snapshot_digest: String,
    pub(crate) file_count: usize,
    pub(crate) total_bytes: u64,
    pub(crate) skipped_symlinks: usize,
    pub(crate) skipped_submodules: usize,
    pub(crate) skipped_policy_files: usize,
    pub(crate) skipped_ignored_files: usize,
    pub(crate) skipped_oversized_files: usize,
    pub(crate) opengrep: serde_json::Value,
    pub(crate) trivy: serde_json::Value,
    pub(crate) warnings: Vec<String>,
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
    database_available: bool,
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
        return Err("scanner output exceeded its safe size limit".to_owned());
    }
    if !status.success() {
        return Err("scanner exited with an error".to_owned());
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

fn sanitize_opengrep_output(
    mut output: serde_json::Value,
    snapshot_root: &Path,
) -> Result<serde_json::Value, String> {
    if output
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|errors| !errors.is_empty())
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

fn execute_full_scan(
    project_root: PathBuf,
    security_root: PathBuf,
    rules_path: PathBuf,
    operation_id: String,
) -> Result<SecurityScanResponse, IpcError> {
    let started_at = now_ms();
    let snapshots_root = security_root.join("snapshots");
    let snapshot = snapshot::create_full_snapshot(&project_root, &snapshots_root, &operation_id)
        .map_err(|_| {
            terminal_error(
                "security_snapshot_failed",
                "A stable, bounded project snapshot could not be prepared. No scan was run.",
                &operation_id,
            )
        })?;
    let _cleanup = SnapshotCleanup(snapshot.path.clone());
    let opengrep = pinned_asset_path(&security_root, "opengrep");
    let trivy = pinned_asset_path(&security_root, "trivy");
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
    .map_err(|_| {
        terminal_error(
            "security_opengrep_failed",
            "Opengrep could not complete within its safe execution limits.",
            &operation_id,
        )
    })?;
    let opengrep_value: serde_json::Value =
        serde_json::from_slice(&opengrep_bytes).map_err(|_| {
            terminal_error(
                "security_opengrep_invalid_output",
                "Opengrep returned an invalid report. No raw scanner output was saved.",
                &operation_id,
            )
        })?;
    let opengrep_output =
        sanitize_opengrep_output(opengrep_value, &snapshot.path).map_err(|_| {
            terminal_error(
                "security_opengrep_invalid_output",
                "Opengrep returned an invalid report. No raw scanner output was saved.",
                &operation_id,
            )
        })?;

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
    .map_err(|_| {
        terminal_error(
            "security_trivy_failed",
            "Trivy could not complete within its safe offline execution limits.",
            &operation_id,
        )
    })?;
    let trivy_value: serde_json::Value = serde_json::from_slice(&trivy_bytes).map_err(|_| {
        terminal_error(
            "security_trivy_invalid_output",
            "Trivy returned an invalid report. No raw scanner output was saved.",
            &operation_id,
        )
    })?;
    let trivy_output = sanitize_trivy_output(trivy_value, &snapshot.path).map_err(|_| {
        terminal_error(
            "security_trivy_invalid_output",
            "Trivy returned an invalid report. No raw scanner output was saved.",
            &operation_id,
        )
    })?;

    let mut warnings = Vec::new();
    if snapshot.skipped_symlinks > 0 {
        warnings.push(format!(
            "{} symlink entries were excluded.",
            snapshot.skipped_symlinks
        ));
    }
    if snapshot.skipped_submodules > 0 {
        warnings.push(format!(
            "{} Git submodule directories were excluded.",
            snapshot.skipped_submodules
        ));
    }
    if snapshot.skipped_policy_files > 0 {
        warnings.push(format!(
            "{} unsupported or scanner-policy files were excluded.",
            snapshot.skipped_policy_files
        ));
    }
    if snapshot.skipped_ignored_files > 0 {
        warnings.push(format!(
            "{} Git-ignored files were excluded from scan coverage.",
            snapshot.skipped_ignored_files
        ));
    }
    if snapshot.skipped_oversized_files > 0 {
        warnings.push(format!(
            "{} files exceeded the snapshot limits and were excluded.",
            snapshot.skipped_oversized_files
        ));
    }
    Ok(SecurityScanResponse {
        scan_id: operation_id,
        scope: "full".to_owned(),
        lifecycle: "completed".to_owned(),
        opengrep_version: "2.0.0".to_owned(),
        trivy_version: "0.76.2".to_owned(),
        snapshot_digest: snapshot.digest,
        file_count: snapshot.file_count,
        total_bytes: snapshot.total_bytes,
        skipped_symlinks: snapshot.skipped_symlinks,
        skipped_submodules: snapshot.skipped_submodules,
        skipped_policy_files: snapshot.skipped_policy_files,
        skipped_ignored_files: snapshot.skipped_ignored_files,
        skipped_oversized_files: snapshot.skipped_oversized_files,
        opengrep: opengrep_output,
        trivy: trivy_output,
        warnings,
        started_at,
        completed_at: now_ms(),
    })
}

#[tauri::command]
pub(crate) async fn start_security_scan(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    request: SecurityScanRequest,
) -> Result<SecurityScanResponse, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || request.scope != "full"
    {
        return Err(terminal_error(
            "invalid_security_scan_request",
            "Only a valid Full project scan can run with the current security capabilities.",
            &request.operation_id,
        ));
    }
    let project_root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The security workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    if !project_root.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Security analysis requires a project folder.",
            &request.operation_id,
        ));
    }
    let canonical_project = project_root.to_string_lossy().into_owned();
    let mut is_trusted = trusted.contains(&project_root)?;
    if !is_trusted {
        let pool = open_domain_database(&app, &database).await?;
        let row = sqlx::query("SELECT project_id FROM trusted_workspaces WHERE project_id = ?")
            .bind(&canonical_project)
            .fetch_optional(&pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "trust_read_failed",
                    "Workspace trust could not be checked.",
                    &request.operation_id,
                )
            })?;
        is_trusted = row.is_some();
        if is_trusted {
            trusted
                .0
                .lock()
                .map_err(|_| {
                    terminal_error(
                        "trust_unavailable",
                        "Workspace trust is temporarily unavailable.",
                        &request.operation_id,
                    )
                })?
                .insert(canonical_project);
        }
    }
    if !is_trusted {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this project before starting a local security scan.",
            &request.operation_id,
        ));
    }
    let resource_root = app.path().resource_dir().unwrap_or_default();
    let security_root = app
        .path()
        .app_data_dir()
        .unwrap_or_default()
        .join("security");
    let rules_path = resource_root.join("security").join("rules.yaml");
    if hash_file(&pinned_asset_path(&security_root, "opengrep"))
        .ok()
        .as_deref()
        != Some(OPENGREP_SHA256)
        || hash_file(&pinned_asset_path(&security_root, "trivy"))
            .ok()
            .as_deref()
            != Some(TRIVY_SHA256)
        || !rules_path.is_file()
        || !security_root.join("trivy-cache/db/trivy.db").is_file()
        || !security_root.join("trivy-cache/db/metadata.json").is_file()
    {
        return Err(terminal_error(
            "security_runtime_incomplete",
            "Install the verified scanner tools, curated rules, and local vulnerability database before scanning.",
            &request.operation_id,
        ));
    }
    let operation_id = request.operation_id.clone();
    tokio::task::spawn_blocking(move || {
        execute_full_scan(project_root, security_root, rules_path, operation_id)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "security_scan_interrupted",
            "The security scan was interrupted.",
            &request.operation_id,
        )
    })?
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
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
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
    let project = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The security workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    if !project.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Security analysis requires a project folder.",
            &request.operation_id,
        ));
    }

    let canonical_project = project.to_string_lossy().into_owned();
    let mut is_trusted = trusted.contains(&project)?;
    if !is_trusted {
        let pool = open_domain_database(&app, &database).await?;
        let row = sqlx::query("SELECT project_id FROM trusted_workspaces WHERE project_id = ?")
            .bind(&canonical_project)
            .fetch_optional(&pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "trust_read_failed",
                    "Workspace trust could not be checked.",
                    &request.operation_id,
                )
            })?;
        is_trusted = row.is_some();
        if is_trusted {
            trusted
                .0
                .lock()
                .map_err(|_| {
                    terminal_error(
                        "trust_unavailable",
                        "Workspace trust is temporarily unavailable.",
                        &request.operation_id,
                    )
                })?
                .insert(canonical_project);
        }
    }

    let resource_root = app.path().resource_dir().unwrap_or_default();
    let security_root = app
        .path()
        .app_data_dir()
        .unwrap_or_default()
        .join("security");
    let opengrep_path = pinned_asset_path(&security_root, "opengrep");
    let trivy_path = pinned_asset_path(&security_root, "trivy");
    let rules_path = resource_root.join("security").join("rules.yaml");
    let database_path = security_root.join("trivy-cache").join("db");

    Ok(SecurityCapabilities {
        opengrep: engine_capability(
            "opengrep",
            hash_file(&opengrep_path).ok().as_deref() == Some(OPENGREP_SHA256),
        ),
        trivy: engine_capability(
            "trivy",
            hash_file(&trivy_path).ok().as_deref() == Some(TRIVY_SHA256),
        ),
        platform_supported: cfg!(all(target_os = "macos", target_arch = "aarch64")),
        rules_available: rules_path.is_file(),
        database_available: database_path.join("trivy.db").is_file()
            && database_path.join("metadata.json").is_file(),
        network_required: false,
        trust_required: !is_trusted,
    })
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
}
