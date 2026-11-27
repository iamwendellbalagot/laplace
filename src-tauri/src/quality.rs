use super::*;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

const MAX_FILES: usize = 12_000;
const MAX_REPORT: usize = 8 * 1024 * 1024;
const MAX_FINDINGS: usize = 5_000;
const TIME_LIMIT: Duration = Duration::from_secs(120);

#[derive(Default)]
pub(crate) struct QualityJobs(Mutex<Option<(PathBuf, Arc<AtomicBool>)>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Provider {
    id: String,
    language: String,
    available: bool,
    description: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityCapabilities {
    languages: Vec<String>,
    providers: Vec<Provider>,
    truncated: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Finding {
    provider: String,
    rule: String,
    message: String,
    path: String,
    line: u64,
    priority: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityRun {
    id: String,
    completed_at: i64,
    status: String,
    findings: Vec<Finding>,
    providers: Vec<Provider>,
    warnings: Vec<String>,
    source_digest: String,
}

fn validate(request: &QualityRequest) -> Result<PathBuf, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_quality_request",
            "Invalid quality request.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The project is no longer available.",
            &request.operation_id,
        )
    })?;
    if !root.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Quality analysis requires a project folder.",
            &request.operation_id,
        ));
    }
    Ok(root)
}

fn excluded(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | "node_modules"
            | "target"
            | "build"
            | "dist"
            | "vendor"
            | ".venv"
            | "venv"
            | ".next"
            | "Pods"
            | "DerivedData"
            | ".gradle"
            | "__pycache__"
    )
}

fn language(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" => Some("JavaScript / TypeScript"),
        "py" => Some("Python"),
        "php" => Some("PHP"),
        "java" => Some("Java"),
        "kt" | "kts" => Some("Kotlin"),
        "cs" => Some("C#"),
        "go" => Some("Go"),
        "rs" => Some("Rust"),
        "c" | "h" | "cpp" | "cc" | "hpp" => Some("C / C++"),
        "rb" => Some("Ruby"),
        "swift" => Some("Swift"),
        "dart" => Some("Dart / Flutter"),
        _ => None,
    }
}

fn source_inventory(root: &Path) -> (Vec<PathBuf>, bool) {
    let mut pending = vec![(root.to_path_buf(), 0usize)];
    let mut files = Vec::new();
    let mut truncated = false;
    while let Some((dir, depth)) = pending.pop() {
        if depth > 24 {
            truncated = true;
            continue;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            truncated = true;
            continue;
        };
        for entry in entries.flatten() {
            if files.len() >= MAX_FILES {
                truncated = true;
                break;
            }
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                truncated = true;
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                if !excluded(&entry.file_name().to_string_lossy()) {
                    pending.push((path, depth + 1));
                }
            } else if kind.is_file() && language(&path).is_some() {
                files.push(path);
            }
        }
        if truncated && files.len() >= MAX_FILES {
            break;
        }
    }
    files.sort();
    (files, truncated)
}

fn executable(root: &Path, name: &str) -> Option<PathBuf> {
    let local = root.join("node_modules").join(".bin").join(name);
    if local.is_file() {
        return Some(local);
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

fn capabilities(root: &Path) -> QualityCapabilities {
    let (files, truncated) = source_inventory(root);
    let languages: Vec<String> = files
        .iter()
        .filter_map(|p| language(p))
        .map(str::to_owned)
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    let providers = [
        ("ruff", "Python", "Python correctness and style"),
        (
            "eslint",
            "JavaScript / TypeScript",
            "JavaScript and TypeScript project rules",
        ),
    ]
    .into_iter()
    .filter(|(_, language, _)| languages.iter().any(|value| value == language))
    .map(|(id, language, description)| Provider {
        id: id.to_owned(),
        language: language.to_owned(),
        description: description.to_owned(),
        available: executable(root, id).is_some(),
    })
    .collect();
    QualityCapabilities {
        languages,
        providers,
        truncated,
    }
}

fn source_digest(root: &Path) -> (String, bool) {
    let (files, mut truncated) = source_inventory(root);
    let mut digest = Sha256::new();
    for file in files {
        let Ok(relative) = file.strip_prefix(root) else {
            truncated = true;
            continue;
        };
        digest.update(relative.to_string_lossy().as_bytes());
        match fs::metadata(&file) {
            Ok(meta) => {
                digest.update(meta.len().to_le_bytes());
                if let Ok(modified) = meta.modified().and_then(|time| {
                    time.duration_since(UNIX_EPOCH)
                        .map_err(std::io::Error::other)
                }) {
                    digest.update(modified.as_nanos().to_le_bytes());
                } else {
                    truncated = true;
                }
                if meta.len() <= 2 * 1024 * 1024 {
                    match fs::read(&file) {
                        Ok(bytes) => digest.update(&bytes),
                        Err(_) => truncated = true,
                    }
                } else {
                    truncated = true;
                }
            }
            Err(_) => truncated = true,
        }
    }
    (format!("{:x}", digest.finalize()), truncated)
}

fn safe_path(root: &Path, reported: &str) -> Option<String> {
    let path = Path::new(reported);
    let relative = if path.is_absolute() {
        path.strip_prefix(root).ok()?
    } else {
        path
    };
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return None;
    }
    let canonical = fs::canonicalize(root.join(relative)).ok()?;
    if !canonical.starts_with(root) || !canonical.is_file() {
        return None;
    }
    Some(relative.to_string_lossy().replace('\\', "/"))
}

fn parse_report(root: &Path, provider: &str, output: &[u8]) -> Result<Vec<Finding>, String> {
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Analyzer returned invalid JSON".to_owned())?;
    let items = data
        .as_array()
        .ok_or("Analyzer returned an invalid report")?;
    if items.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    let mut findings = Vec::new();
    for item in items {
        let (path, line, rule, message, priority) = if provider == "ruff" {
            (
                item["filename"].as_str(),
                item["location"]["row"].as_u64(),
                item["code"].as_str(),
                item["message"].as_str(),
                "warning",
            )
        } else {
            let path = item["filePath"]
                .as_str()
                .ok_or("ESLint report omitted a file path")?;
            let messages = item["messages"]
                .as_array()
                .ok_or("ESLint returned an invalid report")?;
            for entry in messages {
                let line = entry["line"]
                    .as_u64()
                    .ok_or("ESLint report omitted a line")?;
                let message = entry["message"]
                    .as_str()
                    .ok_or("ESLint report omitted a message")?;
                let path = safe_path(root, path).ok_or("Analyzer reported an inaccessible file")?;
                findings.push(Finding {
                    provider: provider.to_owned(),
                    rule: entry["ruleId"]
                        .as_str()
                        .unwrap_or("parser")
                        .chars()
                        .take(128)
                        .collect(),
                    message: message.chars().take(1000).collect(),
                    path,
                    line,
                    priority: if entry["severity"].as_u64() == Some(2) {
                        "error"
                    } else {
                        "warning"
                    }
                    .to_owned(),
                });
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
            continue;
        };
        let path = safe_path(root, path.ok_or("Analyzer report omitted a file path")?)
            .ok_or("Analyzer reported an inaccessible file")?;
        findings.push(Finding {
            provider: provider.to_owned(),
            rule: rule
                .ok_or("Analyzer report omitted a rule")?
                .chars()
                .take(128)
                .collect(),
            message: message
                .ok_or("Analyzer report omitted a message")?
                .chars()
                .take(1000)
                .collect(),
            path,
            line: line.ok_or("Analyzer report omitted a line")?,
            priority: priority.to_owned(),
        });
    }
    Ok(findings)
}

fn run_provider(
    root: &Path,
    provider: &Provider,
    cancel: &AtomicBool,
) -> Result<Vec<Finding>, String> {
    let program = executable(root, &provider.id).ok_or("Analyzer is no longer installed")?;
    let args: &[&str] = if provider.id == "ruff" {
        &["check", "--output-format", "json", "."]
    } else {
        &["--format", "json", "."]
    };
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .spawn()
        .map_err(|_| "Analyzer could not start".to_owned())?;
    let stdout = child.stdout.take().ok_or("Analyzer output unavailable")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take((MAX_REPORT + 1) as u64)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let start = Instant::now();
    let status = loop {
        if cancel.load(Ordering::Relaxed) || start.elapsed() > TIME_LIMIT {
            #[cfg(unix)]
            {
                let _ = Command::new("/bin/kill")
                    .args(["-KILL", "--", &format!("-{}", child.id())])
                    .status();
            }
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err(if cancel.load(Ordering::Relaxed) {
                "Analysis cancelled"
            } else {
                "Analyzer timed out"
            }
            .to_owned());
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err("Analyzer process failed".to_owned());
            }
        }
    };
    let output = reader
        .join()
        .map_err(|_| "Analyzer output failed")?
        .map_err(|_| "Analyzer output could not be read")?;
    if output.len() > MAX_REPORT {
        return Err("Analyzer report exceeded 8 MiB".to_owned());
    }
    if !status.success() && status.code() != Some(1) {
        return Err(format!(
            "Analyzer exited with status {}",
            status.code().unwrap_or(-1)
        ));
    }
    parse_report(root, &provider.id, &output)
}

#[tauri::command]
pub(crate) async fn get_quality_capabilities(
    request: QualityRequest,
) -> Result<QualityCapabilities, IpcError> {
    let root = validate(&request)?;
    tokio::task::spawn_blocking(move || capabilities(&root))
        .await
        .map_err(|_| {
            terminal_error(
                "quality_discovery_failed",
                "Quality checks could not be discovered.",
                &request.operation_id,
            )
        })
}

#[tauri::command]
pub(crate) async fn start_quality_scan(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    jobs: tauri::State<'_, QualityJobs>,
    trust: tauri::State<'_, TrustedWorkspaces>,
    request: QualityRequest,
) -> Result<QualityRun, IpcError> {
    let root = validate(&request)?;
    if !trust.contains(&root)? {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this project before running project-installed analyzers.",
            &request.operation_id,
        ));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = jobs.0.lock().map_err(|_| {
            terminal_error(
                "quality_busy",
                "Quality checks are busy.",
                &request.operation_id,
            )
        })?;
        if active.is_some() {
            return Err(terminal_error(
                "quality_busy",
                "Another quality analysis is running.",
                &request.operation_id,
            ));
        }
        *active = Some((root.clone(), cancel.clone()));
    }
    let operation_id = request.operation_id.clone();
    let root_for_scan = root.clone();
    let scan = tokio::task::spawn_blocking(move || {
        let caps = capabilities(&root_for_scan);
        let (before, before_truncated) = source_digest(&root_for_scan);
        let mut warnings = Vec::new();
        if caps.truncated || before_truncated {
            warnings.push("Source discovery reached a limit; coverage is incomplete.".to_owned());
        }
        let mut findings = Vec::new();
        for provider in caps.providers.iter().filter(|provider| provider.available) {
            if cancel.load(Ordering::Relaxed) {
                warnings.push("Analysis cancelled; results are incomplete.".to_owned());
                break;
            }
            match run_provider(&root_for_scan, provider, &cancel) {
                Ok(items) => findings.extend(items),
                Err(error) => warnings.push(format!("{}: {error}", provider.id)),
            }
            if findings.len() > MAX_FINDINGS {
                findings.truncate(MAX_FINDINGS);
                warnings.push("Finding limit reached; results are incomplete.".to_owned());
                break;
            }
        }
        let (after, after_truncated) = source_digest(&root_for_scan);
        if before != after || after_truncated {
            warnings.push("Saved source changed during analysis; results may be stale.".to_owned());
        }
        if caps.providers.is_empty()
            || caps.providers.iter().any(|provider| !provider.available)
            || caps.languages.iter().any(|language| {
                !caps
                    .providers
                    .iter()
                    .any(|provider| &provider.language == language)
            })
        {
            warnings.push(
                "Some detected languages have no available analyzer; coverage is partial."
                    .to_owned(),
            );
        }
        QualityRun {
            id: operation_id,
            completed_at: now_ms(),
            status: if warnings.is_empty() {
                "completed"
            } else {
                "partial"
            }
            .to_owned(),
            findings,
            providers: caps.providers,
            warnings,
            source_digest: before,
        }
    })
    .await;
    if let Ok(mut active) = jobs.0.lock() {
        *active = None;
    }
    let run = scan.map_err(|_| {
        terminal_error(
            "quality_scan_failed",
            "Quality analysis was interrupted.",
            &request.operation_id,
        )
    })?;
    let pool = open_domain_database(&app, &database).await?;
    let json = serde_json::to_string(&run).map_err(|_| {
        terminal_error(
            "quality_store_failed",
            "Quality results could not be saved.",
            &request.operation_id,
        )
    })?;
    sqlx::query(
        "INSERT INTO quality_runs (id, project_id, report_json, completed_at) VALUES (?, ?, ?, ?)",
    )
    .bind(&run.id)
    .bind(root.to_string_lossy().as_ref())
    .bind(json)
    .bind(run.completed_at)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_store_failed",
            "Quality results could not be saved.",
            &request.operation_id,
        )
    })?;
    sqlx::query("DELETE FROM quality_runs WHERE project_id = ? AND id NOT IN (SELECT id FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 25)")
        .bind(root.to_string_lossy().as_ref())
        .bind(root.to_string_lossy().as_ref())
        .execute(&pool)
        .await
        .map_err(|_| terminal_error("quality_store_failed", "Quality history could not be pruned.", &request.operation_id))?;
    Ok(run)
}

#[tauri::command]
pub(crate) async fn cancel_quality_scan(
    request: QualityRequest,
    jobs: tauri::State<'_, QualityJobs>,
) -> Result<(), IpcError> {
    let root = validate(&request)?;
    if let Ok(active) = jobs.0.lock() {
        if let Some((project, cancel)) = active.as_ref() {
            if project == &root {
                cancel.store(true, Ordering::Relaxed);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn list_quality_scans(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: QualityRequest,
) -> Result<Vec<QualityRun>, IpcError> {
    let root = validate(&request)?;
    let pool = open_domain_database(&app, &database).await?;
    let rows: Vec<String> = sqlx::query_scalar("SELECT report_json FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 25")
        .bind(root.to_string_lossy().as_ref()).fetch_all(&pool).await
        .map_err(|_| terminal_error("quality_history_failed", "Quality history could not be loaded.", &request.operation_id))?;
    rows.iter()
        .map(|json| {
            serde_json::from_str(json).map_err(|_| {
                terminal_error(
                    "quality_history_failed",
                    "Saved quality results are invalid.",
                    &request.operation_id,
                )
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_report_paths_outside_project() {
        let root = std::env::temp_dir();
        assert!(safe_path(&root, "../secret.py").is_none());
        assert!(safe_path(&root, "/etc/passwd").is_none());
    }

    #[test]
    fn detects_popular_language_extensions() {
        for name in [
            "a.tsx", "a.py", "a.php", "a.java", "a.kt", "a.cs", "a.go", "a.rs", "a.cpp", "a.rb",
            "a.swift", "a.dart",
        ] {
            assert!(language(Path::new(name)).is_some(), "{name}");
        }
    }

    #[test]
    fn ruff_report_rejects_traversal_and_keeps_local_finding() {
        let root =
            std::env::temp_dir().join(format!("laplace-quality-fixture-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let root = fs::canonicalize(root).unwrap();
        fs::write(root.join("sample.py"), "print('test')\n").unwrap();
        let report = format!(
            r#"[{{"filename":"{}","code":"F401","message":"unused import","location":{{"row":1}}}}]"#,
            root.join("sample.py").display()
        );
        let findings = parse_report(&root, "ruff", report.as_bytes()).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].path, "sample.py");
        let escaped =
            br#"[{"filename":"../escape.py","code":"X","message":"bad","location":{"row":1}}]"#;
        assert!(parse_report(&root, "ruff", escaped).is_err());
        fs::remove_file(root.join("sample.py")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
