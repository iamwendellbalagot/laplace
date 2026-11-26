use super::*;
use std::time::Instant;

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
}
