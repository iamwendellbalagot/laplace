use super::*;

pub(super) fn sanitize_trivy_output(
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

pub(super) fn install_pinned_scanners(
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

pub(super) fn download_vulnerability_database(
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
