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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityImportRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    report_path: String,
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
    source_digest: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Finding {
    provider: String,
    rule: String,
    message: String,
    path: String,
    line: u64,
    priority: String,
    #[serde(default)]
    change: Option<String>,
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
    #[serde(default)]
    environment_digest: Option<String>,
    #[serde(default)]
    compared_to: Option<String>,
    #[serde(default)]
    resolved_count: usize,
    #[serde(default)]
    introduced_count: usize,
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
    for local in [
        root.join("node_modules").join(".bin").join(name),
        root.join("vendor").join("bin").join(name),
        root.join("bin").join(name),
    ] {
        if local.is_file() {
            return Some(local);
        }
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

fn capabilities(root: &Path) -> QualityCapabilities {
    let (files, truncated) = source_inventory(root);
    let (source_digest, digest_truncated) = source_digest(root);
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
        ("phpstan", "PHP", "PHP static analysis"),
        ("rubocop", "Ruby", "Ruby correctness and style"),
        ("pmd", "Java", "Java defect and maintainability rules"),
        ("swiftlint", "Swift", "Swift quality rules"),
        ("staticcheck", "Go", "Go static analysis"),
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
        truncated: truncated || digest_truncated,
        source_digest,
    }
}

fn source_digest(root: &Path) -> (String, bool) {
    let (files, mut truncated) = source_inventory(root);
    let mut digest = Sha256::new();
    let mut hashed_bytes = 0u64;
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
                if meta.len() <= 2 * 1024 * 1024 && hashed_bytes + meta.len() <= 256 * 1024 * 1024 {
                    match fs::read(&file) {
                        Ok(bytes) => {
                            hashed_bytes += bytes.len() as u64;
                            digest.update(&bytes);
                        }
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

fn configuration_file(name: &str) -> bool {
    matches!(
        name,
        "package.json"
            | "package-lock.json"
            | "pnpm-lock.yaml"
            | "yarn.lock"
            | ".gitignore"
            | ".eslintignore"
            | ".prettierignore"
            | "pyproject.toml"
            | "ruff.toml"
            | ".ruff.toml"
            | "composer.json"
            | "composer.lock"
            | "phpstan.neon"
            | "phpstan.neon.dist"
            | "phpstan.dist.neon"
            | "Gemfile"
            | "Gemfile.lock"
            | ".rubocop.yml"
            | ".rubocop_todo.yml"
            | "pom.xml"
            | "build.gradle"
            | "build.gradle.kts"
            | "settings.gradle"
            | "settings.gradle.kts"
            | "go.mod"
            | "go.sum"
            | "Cargo.toml"
            | "Cargo.lock"
            | ".swiftlint.yml"
            | "analysis_options.yaml"
    ) || name.starts_with("eslint.config.")
        || name.starts_with(".eslintrc")
}

fn hash_input(path: &Path, digest: &mut Sha256, remaining: u64) -> Option<u64> {
    let mut file = fs::File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    if size > 128 * 1024 * 1024 || size > remaining {
        return None;
    }
    digest.update(size.to_le_bytes());
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut chunk).ok()?;
        if read == 0 {
            break;
        }
        digest.update(&chunk[..read]);
    }
    Some(size)
}

fn environment_digest(root: &Path, providers: &[Provider]) -> Option<String> {
    let mut digest = Sha256::new();
    let mut pending = vec![(root.to_path_buf(), 0usize)];
    let mut configs = Vec::new();
    let mut entries_seen = 0usize;
    while let Some((dir, depth)) = pending.pop() {
        if depth > 24 {
            return None;
        }
        for entry in fs::read_dir(dir).ok()? {
            entries_seen += 1;
            if entries_seen > 50_000 {
                return None;
            }
            let entry = entry.ok()?;
            let kind = entry.file_type().ok()?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_dir() && !excluded(&name) {
                pending.push((entry.path(), depth + 1));
            }
            if configuration_file(&name) {
                if !kind.is_file() || kind.is_symlink() {
                    return None;
                }
                configs.push(entry.path());
                if configs.len() > 512 {
                    return None;
                }
            }
        }
    }
    configs.sort();
    let mut hashed_bytes = 0u64;
    for path in configs {
        digest.update(path.strip_prefix(root).ok()?.to_string_lossy().as_bytes());
        hashed_bytes += hash_input(&path, &mut digest, 256 * 1024 * 1024 - hashed_bytes)?;
    }
    for provider in providers.iter().filter(|provider| provider.available) {
        let path = fs::canonicalize(executable(root, &provider.id)?).ok()?;
        digest.update(provider.id.as_bytes());
        digest.update(path.to_string_lossy().as_bytes());
        hashed_bytes += hash_input(&path, &mut digest, 256 * 1024 * 1024 - hashed_bytes)?;
    }
    Some(format!("{:x}", digest.finalize()))
}

fn issue_key(finding: &Finding) -> (String, String, String, String) {
    (
        finding.provider.clone(),
        finding.path.clone(),
        finding.rule.clone(),
        finding.message.clone(),
    )
}

fn compare_runs(current: &mut QualityRun, previous: &QualityRun) {
    if current.status != "completed"
        || previous.status != "completed"
        || current.environment_digest.is_none()
        || current.environment_digest != previous.environment_digest
        || current
            .providers
            .iter()
            .map(|provider| &provider.id)
            .collect::<Vec<_>>()
            != previous
                .providers
                .iter()
                .map(|provider| &provider.id)
                .collect::<Vec<_>>()
    {
        return;
    }
    let mut remaining = std::collections::HashMap::new();
    for finding in &previous.findings {
        *remaining.entry(issue_key(finding)).or_insert(0usize) += 1;
    }
    for finding in &mut current.findings {
        let count = remaining.entry(issue_key(finding)).or_insert(0);
        if *count > 0 {
            *count -= 1;
            finding.change = Some("existing".to_owned());
        } else {
            current.introduced_count += 1;
            finding.change = Some("introduced".to_owned());
        }
    }
    current.resolved_count = remaining.values().sum();
    current.compared_to = Some(previous.id.clone());
}

fn parse_sarif(root: &Path, output: &[u8]) -> Result<(Vec<Finding>, Vec<Provider>), String> {
    let report: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Invalid SARIF JSON")?;
    if report["version"].as_str() != Some("2.1.0") {
        return Err("Only SARIF 2.1.0 is supported".to_owned());
    }
    let runs = report["runs"]
        .as_array()
        .ok_or("SARIF report omitted runs")?;
    if runs.len() > 50 {
        return Err("SARIF report exceeded the run limit".to_owned());
    }
    let mut providers = Vec::new();
    let mut findings = Vec::new();
    for run in runs {
        let name = run["tool"]["driver"]["name"]
            .as_str()
            .ok_or("SARIF run omitted the tool name")?
            .chars()
            .take(100)
            .collect::<String>();
        if run["invocations"].as_array().is_some_and(|invocations| {
            invocations
                .iter()
                .any(|invocation| invocation["executionSuccessful"].as_bool() == Some(false))
        }) {
            return Err("SARIF tool reported incomplete execution".to_owned());
        }
        providers.push(Provider {
            id: name.clone(),
            language: "Imported report".to_owned(),
            available: false,
            description: "Imported SARIF; coverage unknown".to_owned(),
        });
        let results = run["results"]
            .as_array()
            .ok_or("SARIF run omitted results")?;
        if findings.len() + results.len() > MAX_FINDINGS {
            return Err("SARIF report exceeded the finding limit".to_owned());
        }
        for entry in results {
            if entry["suppressions"]
                .as_array()
                .is_some_and(|suppressions| !suppressions.is_empty())
            {
                continue;
            }
            let location = &entry["locations"][0]["physicalLocation"];
            let uri = location["artifactLocation"]["uri"]
                .as_str()
                .ok_or("SARIF result omitted a source URI")?;
            // Do not resolve URI schemes, encoded traversal, or remote sources from untrusted reports.
            if uri.contains('%')
                || uri.contains(':')
                || uri.contains('?')
                || uri.contains('#')
                || uri.contains('\\')
            {
                return Err("SARIF report contained an unsupported source URI".to_owned());
            }
            let path =
                safe_path(root, uri).ok_or("SARIF report referenced an inaccessible file")?;
            let message = entry["message"]["text"]
                .as_str()
                .ok_or("SARIF result omitted a message")?;
            findings.push(Finding {
                provider: name.clone(),
                rule: entry["ruleId"]
                    .as_str()
                    .unwrap_or("sarif")
                    .chars()
                    .take(128)
                    .collect(),
                message: message.chars().take(1000).collect(),
                path,
                line: location["region"]["startLine"]
                    .as_u64()
                    .ok_or("SARIF result omitted a line")?,
                priority: if entry["level"].as_str() == Some("error") {
                    "error"
                } else {
                    "warning"
                }
                .to_owned(),
                change: None,
            });
        }
    }
    Ok((findings, providers))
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
    if provider == "staticcheck" {
        let mut findings = Vec::new();
        for line in output
            .split(|byte| *byte == b'\n')
            .filter(|line| !line.is_empty())
        {
            let item: serde_json::Value =
                serde_json::from_slice(line).map_err(|_| "Staticcheck returned invalid JSON")?;
            let path = safe_path(
                root,
                item["location"]["file"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a file")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            findings.push(Finding {
                provider: provider.to_owned(),
                rule: item["code"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a rule")?
                    .chars()
                    .take(128)
                    .collect(),
                message: item["message"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a message")?
                    .chars()
                    .take(1000)
                    .collect(),
                path,
                line: item["location"]["line"]
                    .as_u64()
                    .ok_or("Staticcheck report omitted a line")?,
                priority: if item["severity"].as_str() == Some("error") {
                    "error"
                } else {
                    "warning"
                }
                .to_owned(),
                change: None,
            });
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Analyzer returned invalid JSON".to_owned())?;
    if provider == "phpstan" {
        let files = data["files"]
            .as_object()
            .ok_or("PHPStan returned an invalid report")?;
        let mut findings = Vec::new();
        for (file, result) in files {
            let path = safe_path(root, file).ok_or("Analyzer reported an inaccessible file")?;
            for entry in result["messages"]
                .as_array()
                .ok_or("PHPStan returned invalid messages")?
            {
                findings.push(Finding {
                    provider: provider.to_owned(),
                    rule: entry["identifier"]
                        .as_str()
                        .unwrap_or("phpstan")
                        .chars()
                        .take(128)
                        .collect(),
                    message: entry["message"]
                        .as_str()
                        .ok_or("PHPStan report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path: path.clone(),
                    line: entry["line"]
                        .as_u64()
                        .ok_or("PHPStan report omitted a line")?,
                    priority: "error".to_owned(),
                    change: None,
                });
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        // PHPStan's general errors have no file/line. Do not claim complete coverage.
        if data["errors"]
            .as_array()
            .is_some_and(|errors| !errors.is_empty())
        {
            return Err("PHPStan reported project errors without source locations".to_owned());
        }
        return Ok(findings);
    }
    if provider == "rubocop" {
        let files = data["files"]
            .as_array()
            .ok_or("RuboCop returned an invalid report")?;
        let mut findings = Vec::new();
        for file in files {
            let path = safe_path(
                root,
                file["path"]
                    .as_str()
                    .ok_or("RuboCop report omitted a path")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            for entry in file["offenses"]
                .as_array()
                .ok_or("RuboCop returned invalid offenses")?
            {
                findings.push(Finding {
                    provider: provider.to_owned(),
                    rule: entry["cop_name"]
                        .as_str()
                        .unwrap_or("rubocop")
                        .chars()
                        .take(128)
                        .collect(),
                    message: entry["message"]
                        .as_str()
                        .ok_or("RuboCop report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path: path.clone(),
                    line: entry["location"]["start_line"]
                        .as_u64()
                        .ok_or("RuboCop report omitted a line")?,
                    priority: if entry["severity"].as_str() == Some("error")
                        || entry["severity"].as_str() == Some("fatal")
                    {
                        "error"
                    } else {
                        "warning"
                    }
                    .to_owned(),
                    change: None,
                });
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        return Ok(findings);
    }
    if provider == "pmd" {
        if data["processingErrors"]
            .as_array()
            .is_some_and(|errors| !errors.is_empty())
            || data["configurationErrors"]
                .as_array()
                .is_some_and(|errors| !errors.is_empty())
        {
            return Err("PMD reported processing or rule configuration errors".to_owned());
        }
        let files = data["files"]
            .as_array()
            .ok_or("PMD returned an invalid report")?;
        let mut findings = Vec::new();
        for file in files {
            let path = safe_path(
                root,
                file["filename"]
                    .as_str()
                    .ok_or("PMD report omitted a file path")?,
            )
            .ok_or("Analyzer reported an inaccessible file")?;
            for entry in file["violations"]
                .as_array()
                .ok_or("PMD returned invalid violations")?
            {
                findings.push(Finding {
                    provider: provider.to_owned(),
                    rule: entry["rule"]
                        .as_str()
                        .ok_or("PMD report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    message: entry["description"]
                        .as_str()
                        .ok_or("PMD report omitted a description")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path: path.clone(),
                    line: entry["beginline"]
                        .as_u64()
                        .ok_or("PMD report omitted a line")?,
                    priority: if entry["priority"].as_u64().unwrap_or(5) <= 2 {
                        "error"
                    } else {
                        "warning"
                    }
                    .to_owned(),
                    change: None,
                });
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
        }
        return Ok(findings);
    }
    if provider == "swiftlint" {
        let entries = data
            .as_array()
            .ok_or("SwiftLint returned an invalid report")?;
        if entries.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
        return entries
            .iter()
            .map(|entry| {
                Ok(Finding {
                    provider: provider.to_owned(),
                    rule: entry["rule_id"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    message: entry["reason"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a reason")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path: safe_path(
                        root,
                        entry["file"]
                            .as_str()
                            .ok_or("SwiftLint report omitted a file")?,
                    )
                    .ok_or("Analyzer reported an inaccessible file")?,
                    line: entry["line"]
                        .as_u64()
                        .ok_or("SwiftLint report omitted a line")?,
                    priority: if entry["severity"].as_str() == Some("Error") {
                        "error"
                    } else {
                        "warning"
                    }
                    .to_owned(),
                    change: None,
                })
            })
            .collect();
    }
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
                    change: None,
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
            change: None,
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
    let args: &[&str] = match provider.id.as_str() {
        "ruff" => &["check", "--output-format", "json", "."],
        "eslint" => &["--format", "json", "."],
        "phpstan" => &["analyse", ".", "--error-format=json", "--no-progress"],
        "rubocop" => &["--format", "json", "."],
        "pmd" => &[
            "check",
            "-d",
            ".",
            "-R",
            "rulesets/java/quickstart.xml",
            "-f",
            "json",
            "--no-progress",
            "--threads",
            "0",
            "--no-fail-on-violation",
        ],
        "swiftlint" => &["lint", "--reporter", "json", "--quiet"],
        "staticcheck" => &["-f", "json", "./..."],
        _ => return Err("Unknown analyzer".to_owned()),
    };
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if provider.id == "staticcheck" {
        command
            .env("GOPROXY", "off")
            .env("GOTOOLCHAIN", "local")
            .env("GOSUMDB", "off");
    }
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
    if !status.success()
        && !matches!(
            (provider.id.as_str(), status.code()),
            (
                "ruff" | "eslint" | "phpstan" | "rubocop" | "swiftlint" | "staticcheck",
                Some(1)
            )
        )
    {
        return Err(format!(
            "Analyzer exited with status {}",
            status.code().unwrap_or(-1)
        ));
    }
    if !status.success() && output.is_empty() {
        return Err("Analyzer failed without a structured report".to_owned());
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
    let pool = open_domain_database(&app, &database).await?;
    let prior: Option<String> = sqlx::query_scalar("SELECT report_json FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 1")
        .bind(root.to_string_lossy().as_ref()).fetch_optional(&pool).await
        .map_err(|_| terminal_error("quality_history_failed", "The quality baseline could not be read.", &request.operation_id))?;
    let previous: Option<QualityRun> = prior.and_then(|report| serde_json::from_str(&report).ok());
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
        let before = caps.source_digest.clone();
        let environment_before = environment_digest(&root_for_scan, &caps.providers);
        let mut warnings = Vec::new();
        if caps.truncated {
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
        if environment_before.is_none() || environment_before != environment_digest(&root_for_scan, &caps.providers) {
            warnings.push("Analyzer or project configuration could not be pinned; results cannot verify fixes.".to_owned());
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
        let mut run = QualityRun {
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
            environment_digest: environment_before,
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
        };
        if let Some(previous) = previous.as_ref() { compare_runs(&mut run, previous); }
        run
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
    persist_run(&pool, &root, &run, &request.operation_id).await?;
    Ok(run)
}

async fn persist_run(
    pool: &SqlitePool,
    root: &Path,
    run: &QualityRun,
    operation_id: &str,
) -> Result<(), IpcError> {
    let json = serde_json::to_string(run).map_err(|_| {
        terminal_error(
            "quality_store_failed",
            "Quality results could not be saved.",
            operation_id,
        )
    })?;
    sqlx::query(
        "INSERT INTO quality_runs (id, project_id, report_json, completed_at) VALUES (?, ?, ?, ?)",
    )
    .bind(&run.id)
    .bind(root.to_string_lossy().as_ref())
    .bind(json)
    .bind(run.completed_at)
    .execute(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_store_failed",
            "Quality results could not be saved.",
            operation_id,
        )
    })?;
    sqlx::query("DELETE FROM quality_runs WHERE project_id = ? AND id NOT IN (SELECT id FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 25)")
        .bind(root.to_string_lossy().as_ref())
        .bind(root.to_string_lossy().as_ref())
        .execute(pool)
        .await
        .map_err(|_| terminal_error("quality_store_failed", "Quality history could not be pruned.", operation_id))?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn import_quality_sarif(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: QualityImportRequest,
) -> Result<QualityRun, IpcError> {
    let root = validate(&QualityRequest {
        schema_version: request.schema_version,
        operation_id: request.operation_id.clone(),
        project_id: request.project_id.clone(),
    })?;
    let report = fs::canonicalize(&request.report_path).map_err(|_| {
        terminal_error(
            "quality_import_invalid",
            "The selected report could not be opened.",
            &request.operation_id,
        )
    })?;
    if !report.starts_with(&root) || !report.is_file() {
        return Err(terminal_error(
            "quality_import_invalid",
            "Select a SARIF file inside the project.",
            &request.operation_id,
        ));
    }
    let operation_id = request.operation_id.clone();
    let run = tokio::task::spawn_blocking(move || {
        if fs::metadata(&report).map_err(|_| "The selected report could not be read")?.len() > MAX_REPORT as u64 {
            return Err("SARIF report exceeded 8 MiB".to_owned());
        }
        let bytes = fs::read(&report).map_err(|_| "The selected report could not be read".to_owned())?;
        if bytes.len() > MAX_REPORT { return Err("SARIF report exceeded 8 MiB".to_owned()); }
        let (findings, providers) = parse_sarif(&root, &bytes)?;
        Ok::<_, String>(QualityRun { id: operation_id, completed_at: now_ms(), status: "partial".to_owned(), findings, providers, warnings: vec!["Imported SARIF coverage and source version are unknown. Imported findings cannot verify resolved issues.".to_owned()], source_digest: String::new(), environment_digest: None, compared_to: None, resolved_count: 0, introduced_count: 0 })
    }).await.map_err(|_| terminal_error("quality_import_failed", "SARIF import was interrupted.", &request.operation_id))?
        .map_err(|error| terminal_error("quality_import_invalid", &error, &request.operation_id))?;
    let pool = open_domain_database(&app, &database).await?;
    let project = validate(&QualityRequest {
        schema_version: request.schema_version,
        operation_id: request.operation_id.clone(),
        project_id: request.project_id,
    })?;
    persist_run(&pool, &project, &run, &request.operation_id).await?;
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

    #[test]
    fn php_and_ruby_reports_preserve_findings_without_source_text() {
        let directory =
            std::env::temp_dir().join(format!("laplace-quality-adapters-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let root = fs::canonicalize(directory).unwrap();
        fs::write(root.join("a.php"), "<?php\n").unwrap();
        fs::write(root.join("b.rb"), "x = 1\n").unwrap();
        let php = br#"{"files":{"a.php":{"messages":[{"message":"Type mismatch","line":1,"identifier":"type.error"}]}},"errors":[]}"#;
        let ruby = br#"{"files":[{"path":"b.rb","offenses":[{"message":"Unexpected assignment","cop_name":"Lint/Syntax","severity":"error","location":{"start_line":1}}]}]}"#;
        let php_findings = parse_report(&root, "phpstan", php).unwrap();
        assert_eq!(php_findings.len(), 1);
        assert_eq!(php_findings[0].rule, "type.error");
        let ruby_findings = parse_report(&root, "rubocop", ruby).unwrap();
        assert_eq!(ruby_findings.len(), 1);
        assert_eq!(ruby_findings[0].priority, "error");
        fs::remove_file(root.join("a.php")).unwrap();
        fs::remove_file(root.join("b.rb")).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn pmd_and_swiftlint_reports_reject_processing_errors_and_unsafe_paths() {
        let directory =
            std::env::temp_dir().join(format!("laplace-quality-pmd-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let root = fs::canonicalize(directory).unwrap();
        fs::write(root.join("Example.java"), "class Example {}\n").unwrap();
        fs::write(root.join("Example.swift"), "let x = 0\n").unwrap();
        let pmd = br#"{"files":[{"filename":"Example.java","violations":[{"rule":"RuleOne","description":"Review this expression","beginline":1,"priority":2}]}],"processingErrors":[],"configurationErrors":[]}"#;
        assert_eq!(
            parse_report(&root, "pmd", pmd).unwrap()[0].priority,
            "error"
        );
        let failed = br#"{"files":[],"processingErrors":[{"filename":"Example.java"}]}"#;
        assert!(parse_report(&root, "pmd", failed).is_err());
        let swift = br#"[{"rule_id":"force_cast","reason":"Avoid forced casts","file":"Example.swift","line":1,"severity":"Warning"}]"#;
        assert_eq!(
            parse_report(&root, "swiftlint", swift).unwrap()[0].path,
            "Example.swift"
        );
        let unsafe_swift =
            br#"[{"rule_id":"force_cast","reason":"Oops","file":"../private.swift","line":1}]"#;
        assert!(parse_report(&root, "swiftlint", unsafe_swift).is_err());
        fs::remove_file(root.join("Example.java")).unwrap();
        fs::remove_file(root.join("Example.swift")).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn staticcheck_accepts_newline_delimited_findings() {
        let directory =
            std::env::temp_dir().join(format!("laplace-quality-go-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let root = fs::canonicalize(directory).unwrap();
        fs::write(root.join("main.go"), "package main\n").unwrap();
        let report = b"{\"code\":\"SA4006\",\"severity\":\"error\",\"location\":{\"file\":\"main.go\",\"line\":1},\"message\":\"Unused value\"}\n";
        let findings = parse_report(&root, "staticcheck", report).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].rule, "SA4006");
        fs::remove_file(root.join("main.go")).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn comparison_requires_complete_matching_configuration() {
        let original = Finding {
            provider: "ruff".to_owned(),
            rule: "F401".to_owned(),
            message: "unused import".to_owned(),
            path: "a.py".to_owned(),
            line: 1,
            priority: "warning".to_owned(),
            change: None,
        };
        let previous = QualityRun {
            id: "baseline".to_owned(),
            completed_at: 1,
            status: "completed".to_owned(),
            findings: vec![original],
            providers: vec![Provider {
                id: "ruff".to_owned(),
                language: "Python".to_owned(),
                available: true,
                description: String::new(),
            }],
            warnings: Vec::new(),
            source_digest: "old".to_owned(),
            environment_digest: Some("rules-a".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
        };
        let mut next = QualityRun {
            id: "candidate".to_owned(),
            completed_at: 2,
            status: "completed".to_owned(),
            findings: Vec::new(),
            providers: previous.providers.clone(),
            warnings: Vec::new(),
            source_digest: "new".to_owned(),
            environment_digest: Some("rules-b".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
        };
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 0);
        assert!(next.compared_to.is_none());
        next.environment_digest = previous.environment_digest.clone();
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 1);
        assert_eq!(next.compared_to.as_deref(), Some("baseline"));
        next.status = "partial".to_owned();
        next.compared_to = None;
        next.resolved_count = 0;
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 0);
    }

    #[test]
    fn comparison_matches_shifted_lines_without_double_counting() {
        let finding = Finding {
            provider: "ruff".to_owned(),
            rule: "F401".to_owned(),
            message: "unused import".to_owned(),
            path: "a.py".to_owned(),
            line: 1,
            priority: "warning".to_owned(),
            change: None,
        };
        let previous = QualityRun {
            id: "a".to_owned(),
            completed_at: 1,
            status: "completed".to_owned(),
            findings: vec![
                Finding {
                    line: 2,
                    ..finding.clone()
                },
                finding.clone(),
            ],
            providers: vec![Provider {
                id: "ruff".to_owned(),
                language: "Python".to_owned(),
                available: true,
                description: String::new(),
            }],
            warnings: Vec::new(),
            source_digest: "old".to_owned(),
            environment_digest: Some("same".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
        };
        let mut candidate = QualityRun {
            id: "b".to_owned(),
            completed_at: 2,
            status: "completed".to_owned(),
            findings: vec![Finding { line: 5, ..finding }],
            providers: previous.providers.clone(),
            warnings: Vec::new(),
            source_digest: "new".to_owned(),
            environment_digest: Some("same".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
        };
        compare_runs(&mut candidate, &previous);
        assert_eq!(candidate.resolved_count, 1);
        assert_eq!(candidate.introduced_count, 0);
        assert_eq!(candidate.findings[0].change.as_deref(), Some("existing"));
    }

    #[test]
    fn sarif_import_keeps_local_issues_but_rejects_remote_locations() {
        let directory =
            std::env::temp_dir().join(format!("laplace-quality-sarif-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let root = fs::canonicalize(directory).unwrap();
        fs::write(root.join("src.rs"), "fn main() {}\n").unwrap();
        let report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Clippy"}},"invocations":[{"executionSuccessful":true}],"results":[{"ruleId":"clippy::needless_return","level":"warning","message":{"text":"Needless return"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src.rs"},"region":{"startLine":1}}}]}]}]}"#;
        let (findings, providers) = parse_sarif(&root, report).unwrap();
        assert_eq!(findings[0].rule, "clippy::needless_return");
        assert_eq!(providers[0].id, "Clippy");
        let unsafe_report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"results":[{"message":{"text":"outside"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"https://host/file.rs"},"region":{"startLine":1}}}]}]}]}"#;
        assert!(parse_sarif(&root, unsafe_report).is_err());
        let failed_tool = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"invocations":[{"executionSuccessful":false}],"results":[]}]}"#;
        assert!(parse_sarif(&root, failed_tool).is_err());
        fs::remove_file(root.join("src.rs")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
