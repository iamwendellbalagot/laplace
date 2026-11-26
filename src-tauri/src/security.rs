use super::*;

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

fn scanner_resource_path(resource_root: &Path, name: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    let name = format!("{name}.exe");
    #[cfg(not(target_os = "windows"))]
    let name = name.to_owned();
    resource_root.join("security").join(name)
}

#[tauri::command]
pub(crate) async fn get_security_capabilities(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    request: SecurityCapabilitiesRequest,
) -> Result<SecurityCapabilities, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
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
    let opengrep_path = scanner_resource_path(&resource_root, "opengrep");
    let trivy_path = scanner_resource_path(&resource_root, "trivy");
    let rules_path = resource_root.join("security").join("rules.yaml");
    let database_path = app
        .path()
        .app_data_dir()
        .unwrap_or_default()
        .join("security")
        .join("trivy-cache")
        .join("db");

    Ok(SecurityCapabilities {
        opengrep: engine_capability("opengrep", opengrep_path.is_file()),
        trivy: engine_capability("trivy", trivy_path.is_file()),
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
    fn scanner_paths_are_confined_to_resource_security_directory() {
        let path = scanner_resource_path(Path::new("/app/resources"), "opengrep");
        assert!(path.starts_with("/app/resources/security"));
        assert_eq!(path.file_name().and_then(|name| name.to_str()), Some("opengrep"));
    }
}
