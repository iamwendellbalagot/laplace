use super::*;
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

const MAX_FILES: usize = 12_000;
const MAX_REPORT: usize = 8 * 1024 * 1024;
const MAX_FINDINGS: usize = 5_000;
const TIME_LIMIT: Duration = Duration::from_secs(120);
const QUALITY_PROGRESS_EVENT: &str = "quality:progress";
const QUALITY_INSTALL_PROGRESS_EVENT: &str = "quality:install-progress";

const BIOME_VERSION: &str = "2.6.9";
const BIOME_URL: &str =
    "https://github.com/biomejs/biome/releases/download/%40biomejs/biome%402.6.9/biome-darwin-arm64";
const BIOME_SHA256: &str = "7c046458c6505ebb043f2e3402f17fbe185bf311e288ed51ed80cc38b102c6f5";
const BIOME_BYTES: u64 = 88_233_152;

const RUFF_VERSION: &str = "0.17.6";
const RUFF_URL: &str =
    "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-aarch64-apple-darwin.tar.gz";
const RUFF_SHA256: &str = "72a886253072cd1bb6a5978a33a5a7add848ee315a8b0f1589f164a11c26328d";
const RUFF_BYTES: u64 = 9_496_139;

#[derive(Default)]
pub(crate) struct QualityJobs(Mutex<Option<(PathBuf, Arc<AtomicBool>)>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    #[serde(default)]
    allow_build_checks: bool,
    #[serde(default)]
    scope: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityImportRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    report_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityDecisionRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    fingerprint: String,
    status: String,
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityPruneRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    keep_count: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityInstallRequest {
    schema_version: u16,
    operation_id: String,
    providers: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Provider {
    id: String,
    language: String,
    available: bool,
    description: String,
    #[serde(default)]
    role: String,
    #[serde(default)]
    requires_build: bool,
    #[serde(default)]
    install_hint: String,
    #[serde(default)]
    installable: bool,
    #[serde(default)]
    managed_version: Option<String>,
    #[serde(default)]
    download_bytes: Option<u64>,
    #[serde(default)]
    managed_installed: bool,
    #[serde(default)]
    tested_version: Option<String>,
    #[serde(default)]
    installed_version: Option<String>,
    #[serde(default)]
    version_compatible: Option<bool>,
    #[serde(default)]
    resolved_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityCapabilities {
    languages: Vec<String>,
    providers: Vec<Provider>,
    catalog: Vec<Provider>,
    truncated: bool,
    source_digest: String,
    roots: Vec<String>,
    is_git_repo: bool,
    changed_files: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RelatedLocation {
    path: String,
    line: u64,
    #[serde(default)]
    message: Option<String>,
}

fn default_category() -> String {
    "correctness".to_owned()
}

fn default_scope() -> String {
    "project".to_owned()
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
    #[serde(default)]
    column: Option<u64>,
    #[serde(default)]
    end_line: Option<u64>,
    #[serde(default = "default_category")]
    category: String,
    #[serde(default)]
    fingerprint: String,
    #[serde(default)]
    related_locations: Vec<RelatedLocation>,
    #[serde(default)]
    documentation_url: Option<String>,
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
    #[serde(default = "default_scope")]
    scope: String,
    #[serde(default)]
    changed_files: Vec<String>,
    #[serde(default)]
    duration_ms: u64,
    #[serde(default)]
    completed_providers: Vec<String>,
    #[serde(default)]
    failed_providers: Vec<String>,
    #[serde(default)]
    baseline_eligible: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityDecision {
    fingerprint: String,
    status: String,
    reason: String,
    updated_at: i64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct QualityProgressEvent {
    operation_id: String,
    project_id: String,
    stage: String,
    provider_id: Option<String>,
    completed_providers: usize,
    total_providers: usize,
    elapsed_ms: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct QualityInstallProgressEvent {
    operation_id: String,
    provider_id: String,
    stage: String,
    provider_index: usize,
    total_providers: usize,
    bytes_downloaded: u64,
    total_bytes: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityAutofixRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    providers: Vec<String>,
    paths: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QualityAutofixResult {
    modified_files: Vec<String>,
    providers_run: Vec<String>,
    warnings: Vec<String>,
}

struct TempPathGuard(PathBuf);

impl Drop for TempPathGuard {
    fn drop(&mut self) {
        if self.0.is_dir() {
            let _ = fs::remove_dir_all(&self.0);
        } else if self.0.exists() {
            let _ = fs::remove_file(&self.0);
        }
    }
}

fn validate_root(
    schema_version: u16,
    operation_id: &str,
    project_id: &str,
) -> Result<PathBuf, IpcError> {
    if schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(operation_id) {
        return Err(terminal_error(
            "invalid_quality_request",
            "Invalid quality request.",
            operation_id,
        ));
    }
    let root = fs::canonicalize(project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The project is no longer available.",
            operation_id,
        )
    })?;
    if !root.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Quality analysis requires a project folder.",
            operation_id,
        ));
    }
    Ok(root)
}

fn validate(request: &QualityRequest) -> Result<PathBuf, IpcError> {
    validate_root(
        request.schema_version,
        &request.operation_id,
        &request.project_id,
    )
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

fn is_root_manifest(name: &str) -> bool {
    matches!(
        name,
        "package.json"
            | "pyproject.toml"
            | "Cargo.toml"
            | "go.mod"
            | "pom.xml"
            | "build.gradle"
            | "build.gradle.kts"
            | "composer.json"
            | "pubspec.yaml"
            | "Gemfile"
            | "Package.swift"
    ) || name.ends_with(".csproj")
        || name.ends_with(".sln")
}

fn source_inventory_with_roots(root: &Path) -> (Vec<PathBuf>, Vec<String>, bool) {
    let mut pending = vec![(root.to_path_buf(), 0usize)];
    let mut files = Vec::new();
    let mut roots = std::collections::BTreeSet::new();
    let mut truncated = false;
    while let Some((dir, depth)) = pending.pop() {
        if depth > 24 {
            truncated = true;
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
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
            let name_os = entry.file_name();
            let name = name_os.to_string_lossy();
            if kind.is_dir() {
                if !excluded(&name) {
                    pending.push((path, depth + 1));
                }
            } else if kind.is_file() {
                if is_root_manifest(&name) && roots.len() < 50 {
                    if let Ok(rel_dir) = dir.strip_prefix(root) {
                        let label = rel_dir.to_string_lossy().replace('\\', "/");
                        roots.insert(if label.is_empty() {
                            ".".to_owned()
                        } else {
                            label
                        });
                    }
                }
                if language(&path).is_some() {
                    files.push(path);
                }
            }
        }
        if truncated && files.len() >= MAX_FILES {
            break;
        }
    }
    files.sort();
    (files, roots.into_iter().collect(), truncated)
}

fn managed_bin_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("quality").join("bin"))
}

fn extra_tool_dirs(managed_bin: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(bin) = managed_bin {
        dirs.push(bin.to_path_buf());
    }
    if let Some(path_os) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path_os));
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.extend([
            home.join(".cargo").join("bin"),
            home.join(".local").join("bin"),
            home.join(".local").join("share").join("pnpm"),
            home.join("go").join("bin"),
            home.join(".pub-cache").join("bin"),
            home.join(".rbenv").join("shims"),
            home.join(".pyenv").join("shims"),
            home.join(".volta").join("bin"),
            home.join(".local").join("share").join("mise").join("shims"),
            home.join(".asdf").join("shims"),
            home.join(".local")
                .join("share")
                .join("fnm")
                .join("aliases")
                .join("default")
                .join("bin"),
            home.join("Library")
                .join("Application Support")
                .join("fnm")
                .join("aliases")
                .join("default")
                .join("bin"),
            home.join(".composer").join("vendor").join("bin"),
            home.join(".sdkman")
                .join("candidates")
                .join("java")
                .join("current")
                .join("bin"),
            home.join(".sdkman")
                .join("candidates")
                .join("kotlin")
                .join("current")
                .join("bin"),
            home.join(".sdkman")
                .join("candidates")
                .join("gradle")
                .join("current")
                .join("bin"),
        ]);
        let nvm_versions = home.join(".nvm").join("versions").join("node");
        if let Ok(entries) = fs::read_dir(&nvm_versions) {
            let mut nvm_bins: Vec<PathBuf> = entries
                .filter_map(Result::ok)
                .take(16)
                .map(|entry| entry.path().join("bin"))
                .filter(|path| path.is_dir())
                .collect();
            nvm_bins.sort();
            nvm_bins.reverse();
            dirs.extend(nvm_bins);
        }
    }
    dirs.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/opt/homebrew/sbin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    dirs
}

fn augmented_path_env(root: &Path, roots: &[String], managed_bin: Option<&Path>) -> OsString {
    let mut dirs = Vec::new();
    for rel in roots {
        let base = if rel == "." {
            root.to_path_buf()
        } else {
            root.join(rel)
        };
        dirs.push(base.join("node_modules").join(".bin"));
        dirs.push(base.join("vendor").join("bin"));
        dirs.push(base.join(".venv").join("bin"));
        dirs.push(base.join("venv").join("bin"));
        dirs.push(base.join("bin"));
    }
    dirs.extend(extra_tool_dirs(managed_bin));
    std::env::join_paths(dirs).unwrap_or_default()
}

fn executable_with_roots(
    root: &Path,
    roots: &[String],
    managed_bin: Option<&Path>,
    name: &str,
) -> Option<PathBuf> {
    let search_roots: Vec<PathBuf> = if roots.is_empty() {
        vec![root.to_path_buf()]
    } else {
        roots
            .iter()
            .map(|rel| {
                if rel == "." {
                    root.to_path_buf()
                } else {
                    root.join(rel)
                }
            })
            .collect()
    };
    for base in &search_roots {
        for local in [
            base.join("node_modules").join(".bin").join(name),
            base.join("vendor").join("bin").join(name),
            base.join(".venv").join("bin").join(name),
            base.join("venv").join("bin").join(name),
            base.join("bin").join(name),
        ] {
            if local.is_file() {
                return Some(local);
            }
        }
        if name == "tsc" {
            let direct = base
                .join("node_modules")
                .join("typescript")
                .join("bin")
                .join("tsc");
            if direct.is_file() {
                return Some(direct);
            }
        }
        if name == "eslint" {
            let direct = base
                .join("node_modules")
                .join("eslint")
                .join("bin")
                .join("eslint.js");
            if direct.is_file() {
                return Some(direct);
            }
        }
    }
    extra_tool_dirs(managed_bin)
        .into_iter()
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
}

fn git_changed_files(root: &Path) -> (bool, Vec<String>) {
    let git_dir = root.join(".git");
    if !git_dir.exists() {
        return (false, Vec::new());
    }
    let output = Command::new("git")
        .args(["-C"])
        .arg(root)
        .args(["status", "--porcelain=v1", "-z", "-uall"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output();
    let Ok(out) = output else {
        return (false, Vec::new());
    };
    if !out.status.success() {
        return (false, Vec::new());
    }
    let mut files = Vec::new();
    let mut parts = out.stdout.split(|b| *b == 0);
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let status_bytes = &entry[..2];
        let raw_path = String::from_utf8_lossy(&entry[3..]).replace('\\', "/");
        // Rename/copy entries carry the original path as the next NUL record.
        if status_bytes[0] == b'R' || status_bytes[0] == b'C' {
            let _ = parts.next();
        }
        if !raw_path.is_empty() {
            files.push(raw_path);
        }
        if files.len() >= 2_000 {
            break;
        }
    }
    (true, files)
}

fn provider_role(id: &str) -> &'static str {
    match id {
        "tsc" => "type",
        "ruff" | "eslint" | "biome" | "rubocop" | "swiftlint" => "lint",
        "jscpd" => "duplication",
        _ => "static",
    }
}

fn provider_tested_spec(id: &str) -> &'static str {
    match id {
        "ruff" => "0.17.x",
        "biome" => "2.x",
        "eslint" => "8.x / 9.x",
        "tsc" => "5.x",
        "phpstan" => "1.x / 2.x",
        "rubocop" => "1.x",
        "pmd" => "7.x",
        "detekt" => "1.x",
        "swiftlint" => "0.5x / 0.6x",
        "staticcheck" => "2024.x / 2025.x",
        "cppcheck" => "2.x",
        "dart" => "3.x",
        "cargo" => "1.x",
        "dotnet" => "8.x / 9.x",
        "jscpd" => "4.x",
        "knip" => "5.x",
        _ => "pinned",
    }
}

fn provider_catalog() -> &'static [(&'static str, &'static str, &'static str, bool, &'static str)] {
    &[
        (
            "ruff",
            "Python",
            "Python correctness and style",
            false,
            "pip install 'ruff==0.17.6' or brew install ruff",
        ),
        (
            "eslint",
            "JavaScript / TypeScript",
            "JavaScript and TypeScript project rules",
            false,
            "npm install -D eslint@^9",
        ),
        (
            "biome",
            "JavaScript / TypeScript",
            "Biome JS/TS lint and correctness checks",
            false,
            "npm install -D @biomejs/biome@2.6.9",
        ),
        (
            "tsc",
            "JavaScript / TypeScript",
            "TypeScript compiler type checks",
            false,
            "npm install -D typescript@^5",
        ),
        (
            "phpstan",
            "PHP",
            "PHP static analysis",
            false,
            "composer require --dev phpstan/phpstan:^2.1",
        ),
        (
            "rubocop",
            "Ruby",
            "Ruby correctness and style",
            false,
            "gem install rubocop -v '~> 1.75'",
        ),
        (
            "pmd",
            "Java",
            "Java defect and maintainability rules",
            false,
            "brew install pmd",
        ),
        (
            "detekt",
            "Kotlin",
            "Kotlin static code analysis",
            false,
            "brew install detekt",
        ),
        (
            "swiftlint",
            "Swift",
            "Swift quality rules",
            false,
            "brew install swiftlint",
        ),
        (
            "staticcheck",
            "Go",
            "Go static analysis",
            false,
            "go install honnef.co/go/tools/cmd/staticcheck@2025.1.1",
        ),
        (
            "cppcheck",
            "C / C++",
            "C and C++ static defect analysis",
            false,
            "brew install cppcheck",
        ),
        (
            "dart",
            "Dart / Flutter",
            "Dart SDK static analysis",
            false,
            "Install Dart or Flutter SDK",
        ),
        (
            "cargo",
            "Rust",
            "Clippy compiler diagnostics (runs build scripts)",
            true,
            "rustup component add clippy",
        ),
        (
            "dotnet",
            "C#",
            ".NET SDK Roslyn analyzers (runs build)",
            true,
            "Install .NET SDK",
        ),
        (
            "jscpd",
            "Duplication",
            "Cross-language copy/paste duplication signal (ranking signal only)",
            false,
            "npm install -D jscpd@^4",
        ),
        (
            "knip",
            "JavaScript / TypeScript",
            "Dead files, unused exports, and unused dependencies",
            false,
            "npm install -D knip@^5",
        ),
    ]
}

fn managed_metadata(id: &str) -> Option<(&'static str, &'static str, &'static str, u64)> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return None;
    }
    match id {
        "biome" => Some((BIOME_VERSION, BIOME_URL, BIOME_SHA256, BIOME_BYTES)),
        "ruff" => Some((RUFF_VERSION, RUFF_URL, RUFF_SHA256, RUFF_BYTES)),
        _ => None,
    }
}

fn extract_semver_token(raw: &str) -> Option<String> {
    for token in raw.split(|c: char| !(c.is_ascii_alphanumeric() || c == '.' || c == '-')) {
        let trimmed = token.trim_start_matches('v').trim_matches('.');
        let mut parts = trimmed.split('.');
        let Some(first) = parts.next() else {
            continue;
        };
        let Some(second) = parts.next() else {
            continue;
        };
        if !first.is_empty()
            && !second.is_empty()
            && first.chars().all(|c| c.is_ascii_digit())
            && second
                .split('-')
                .next()
                .is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        {
            return Some(trimmed.chars().take(32).collect());
        }
    }
    None
}

fn is_version_compatible(id: &str, version: &str) -> bool {
    let mut parts = version.split('.').filter_map(|p| {
        p.split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|d| d.parse::<u64>().ok())
    });
    let Some(major) = parts.next() else {
        return true;
    };
    let minor = parts.next().unwrap_or(0);
    match id {
        "biome" => major == 2,
        "ruff" => major == 0 && minor <= 25,
        "eslint" => matches!(major, 8 | 9),
        "tsc" => major == 5,
        "phpstan" => matches!(major, 1 | 2),
        "rubocop" => major == 1,
        "pmd" => major == 7,
        "detekt" => major == 1,
        "swiftlint" => major == 0 && minor >= 45,
        "staticcheck" => matches!(major, 2023..=2026),
        "cppcheck" => major == 2,
        "dart" => major == 3,
        "cargo" => major == 1,
        "dotnet" => matches!(major, 8 | 9),
        "jscpd" => major == 4,
        "knip" => matches!(major, 5 | 6),
        _ => true,
    }
}

fn node_package_version(root: &Path, roots: &[String], provider_id: &str) -> Option<String> {
    let pkg = match provider_id {
        "biome" => "@biomejs/biome",
        "eslint" => "eslint",
        "tsc" => "typescript",
        "jscpd" => "jscpd",
        "knip" => "knip",
        _ => return None,
    };
    let search_roots = if roots.is_empty() {
        vec![root.to_path_buf()]
    } else {
        roots
            .iter()
            .map(|rel| {
                if rel == "." {
                    root.to_path_buf()
                } else {
                    root.join(rel)
                }
            })
            .collect()
    };
    for base in search_roots {
        let mut pkg_json = base.join("node_modules");
        for part in pkg.split('/') {
            pkg_json.push(part);
        }
        pkg_json.push("package.json");
        if let Ok(bytes) = fs::read(&pkg_json) {
            if bytes.len() <= 256 * 1024 {
                if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                    if let Some(version) = json["version"].as_str() {
                        return Some(version.chars().take(32).collect());
                    }
                }
            }
        }
    }
    None
}

fn probe_native_version(id: &str, program: &Path) -> Option<String> {
    let arg = match id {
        "biome" | "ruff" | "cppcheck" | "cargo" => "--version",
        "staticcheck" => "-version",
        "swiftlint" => "version",
        _ => return None,
    };
    let mut cmd = Command::new(program);
    cmd.arg(arg)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().ok()?;
    let start = Instant::now();
    loop {
        if start.elapsed() > Duration::from_millis(800) {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let out = child.wait_with_output().ok()?;
                let text = String::from_utf8_lossy(&out.stdout);
                return extract_semver_token(&text);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn detect_provider_version(
    root: &Path,
    roots: &[String],
    managed_bin: Option<&Path>,
    id: &str,
    program: &Path,
) -> (Option<String>, Option<bool>) {
    if let (Some(bin_dir), Some((managed_ver, _, _, _))) = (managed_bin, managed_metadata(id)) {
        if program == bin_dir.join(id) {
            return (Some(managed_ver.to_owned()), Some(true));
        }
    }
    if let Some(ver) = node_package_version(root, roots, id) {
        let compat = is_version_compatible(id, &ver);
        return (Some(ver), Some(compat));
    }
    // Never spawn binaries residing inside an untrusted repo before execution consent.
    if !program.starts_with(root) {
        if let Some(ver) = probe_native_version(id, program) {
            let compat = is_version_compatible(id, &ver);
            return (Some(ver), Some(compat));
        }
    }
    (None, None)
}

fn build_provider_entry(
    root: &Path,
    roots: &[String],
    managed_bin: Option<&Path>,
    entry: &(&'static str, &'static str, &'static str, bool, &'static str),
) -> Provider {
    let (id, lang, description, requires_build, install_hint) = *entry;
    let managed = managed_metadata(id);
    let managed_installed = managed_bin.is_some_and(|dir| dir.join(id).is_file());
    let resolved = executable_with_roots(root, roots, managed_bin, id);
    let available = resolved.is_some();
    let (installed_version, version_compatible) = match resolved.as_deref() {
        Some(program) => detect_provider_version(root, roots, managed_bin, id, program),
        None => (None, None),
    };
    let resolved_path = resolved.map(|path| path.to_string_lossy().into_owned());
    Provider {
        id: id.to_owned(),
        language: lang.to_owned(),
        description: description.to_owned(),
        role: provider_role(id).to_owned(),
        available,
        requires_build,
        install_hint: install_hint.to_owned(),
        installable: managed.is_some() && (!available || !managed_installed),
        managed_version: managed.map(|(v, _, _, _)| v.to_owned()),
        download_bytes: managed.map(|(_, _, _, b)| b),
        managed_installed,
        tested_version: Some(provider_tested_spec(id).to_owned()),
        installed_version,
        version_compatible,
        resolved_path,
    }
}

fn capabilities_with_managed(root: &Path, managed_bin: Option<&Path>) -> QualityCapabilities {
    let (files, roots, truncated) = source_inventory_with_roots(root);
    let (source_digest, digest_truncated) = source_digest_from_files(root, &files, truncated);
    let (is_git_repo, changed_files) = git_changed_files(root);
    let languages: Vec<String> = files
        .iter()
        .filter_map(|p| language(p))
        .map(str::to_owned)
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    let has_biome_config = root.join("biome.json").is_file() || root.join("biome.jsonc").is_file();
    let has_eslint_config = [
        "eslint.config.js",
        "eslint.config.mjs",
        "eslint.config.cjs",
        "eslint.config.ts",
        ".eslintrc",
        ".eslintrc.js",
        ".eslintrc.cjs",
        ".eslintrc.json",
        ".eslintrc.yml",
        ".eslintrc.yaml",
    ]
    .iter()
    .any(|name| root.join(name).is_file());
    let has_tsconfig = root.join("tsconfig.json").is_file()
        || roots
            .iter()
            .any(|rel| root.join(rel).join("tsconfig.json").is_file());
    let has_knip_config = [
        "knip.json",
        "knip.jsonc",
        "knip.ts",
        "knip.config.ts",
        "knip.config.js",
    ]
    .iter()
    .any(|name| root.join(name).is_file());
    let has_biome_bin = executable_with_roots(root, &roots, managed_bin, "biome").is_some();
    let has_eslint_bin = executable_with_roots(root, &roots, managed_bin, "eslint").is_some();
    let has_tsc_bin = executable_with_roots(root, &roots, managed_bin, "tsc").is_some();
    let has_jscpd_bin = executable_with_roots(root, &roots, managed_bin, "jscpd").is_some();
    let has_knip_bin = executable_with_roots(root, &roots, managed_bin, "knip").is_some();

    let all_entries: Vec<Provider> = provider_catalog()
        .iter()
        .map(|entry| build_provider_entry(root, &roots, managed_bin, entry))
        .collect();

    let providers = all_entries
        .iter()
        .filter(|item| {
            let id = item.id.as_str();
            let lang = item.language.as_str();
            let lang_present = languages.iter().any(|value| value == lang);
            if id == "tsc" {
                return lang_present && (has_tsconfig || has_tsc_bin);
            }
            if id == "biome" {
                return lang_present
                    && (has_biome_config
                        || has_biome_bin
                        || (!has_eslint_bin
                            && !has_eslint_config
                            && managed_metadata("biome").is_some()));
            }
            if id == "eslint" {
                return lang_present
                    && (has_eslint_bin
                        || has_eslint_config
                        || (!has_biome_config
                            && !has_biome_bin
                            && managed_metadata("biome").is_none()));
            }
            if id == "jscpd" {
                return !files.is_empty() && has_jscpd_bin;
            }
            if id == "knip" {
                return lang_present && (has_knip_bin || has_knip_config);
            }
            lang_present
        })
        .cloned()
        .collect();
    QualityCapabilities {
        languages,
        providers,
        catalog: all_entries,
        truncated: truncated || digest_truncated,
        source_digest,
        roots,
        is_git_repo,
        changed_files,
    }
}

#[cfg(test)]
fn capabilities(root: &Path) -> QualityCapabilities {
    capabilities_with_managed(root, None)
}

fn source_digest_from_files(
    root: &Path,
    files: &[PathBuf],
    initial_truncated: bool,
) -> (String, bool) {
    let mut truncated = initial_truncated;
    let mut digest = Sha256::new();
    let mut hashed_bytes = 0u64;
    for file in files {
        let Ok(relative) = file.strip_prefix(root) else {
            truncated = true;
            continue;
        };
        digest.update(relative.to_string_lossy().as_bytes());
        match fs::metadata(file) {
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
                    match fs::read(file) {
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

fn source_digest(root: &Path) -> (String, bool) {
    let (files, _, truncated) = source_inventory_with_roots(root);
    source_digest_from_files(root, &files, truncated)
}

fn configuration_file(name: &str) -> bool {
    matches!(
        name,
        "package.json"
            | "package-lock.json"
            | "pnpm-lock.yaml"
            | "yarn.lock"
            | "biome.json"
            | "biome.jsonc"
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
            | "detekt.yml"
            | "go.mod"
            | "go.sum"
            | "Cargo.toml"
            | "Cargo.lock"
            | ".swiftlint.yml"
            | "analysis_options.yaml"
            | "Directory.Build.props"
            | "tsconfig.json"
            | "tsconfig.app.json"
            | "tsconfig.node.json"
    ) || name.starts_with("eslint.config.")
        || name.starts_with(".eslintrc")
        || name.ends_with(".csproj")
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

fn environment_digest(
    root: &Path,
    roots: &[String],
    managed_bin: Option<&Path>,
    providers: &[Provider],
    allow_build_checks: bool,
) -> Option<String> {
    let mut digest = Sha256::new();
    digest.update([u8::from(allow_build_checks)]);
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
    for provider in providers
        .iter()
        .filter(|provider| provider.available && (!provider.requires_build || allow_build_checks))
    {
        let path = fs::canonicalize(executable_with_roots(
            root,
            roots,
            managed_bin,
            &provider.id,
        )?)
        .ok()?;
        digest.update(provider.id.as_bytes());
        digest.update(path.to_string_lossy().as_bytes());
        hashed_bytes += hash_input(&path, &mut digest, 256 * 1024 * 1024 - hashed_bytes)?;
    }
    Some(format!("{:x}", digest.finalize()))
}

fn finding_fingerprint(provider: &str, path: &str, rule: &str, message: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(provider.as_bytes());
    digest.update([0]);
    digest.update(path.as_bytes());
    digest.update([0]);
    digest.update(rule.as_bytes());
    digest.update([0]);
    digest.update(message.trim().as_bytes());
    format!("{:x}", digest.finalize())[..24].to_owned()
}

fn infer_category(provider: &str, rule: &str) -> &'static str {
    let lower = rule.to_ascii_lowercase();
    if provider == "jscpd" || lower.contains("duplicat") {
        return "duplication";
    }
    if provider == "phpstan"
        || provider == "tsc"
        || lower.contains("type")
        || lower.starts_with("ts")
        || lower.starts_with("e0")
        || lower.contains("undefined")
    {
        return "type";
    }
    if provider == "swiftlint"
        || lower.starts_with("layout/")
        || lower.starts_with("style/")
        || lower.contains("format")
        || lower.contains("indent")
        || lower.contains("whitespace")
    {
        return "style";
    }
    if lower.contains("complex")
        || lower.contains("too_many")
        || lower.contains("design")
        || lower.contains("maintain")
        || lower.contains("dead")
        || lower.contains("unused")
    {
        return "maintainability";
    }
    "correctness"
}

fn safe_doc_url(raw: Option<&str>) -> Option<String> {
    let url = raw?.trim();
    if url.len() <= 300 && url.starts_with("https://") && !url.chars().any(char::is_whitespace) {
        Some(url.to_owned())
    } else {
        None
    }
}

fn make_finding(
    provider: &str,
    rule: String,
    message: String,
    path: String,
    line: u64,
    priority: &str,
) -> Finding {
    let fingerprint = finding_fingerprint(provider, &path, &rule, &message);
    let category = infer_category(provider, &rule).to_owned();
    Finding {
        provider: provider.to_owned(),
        rule,
        message,
        path,
        line,
        priority: priority.to_owned(),
        change: None,
        column: None,
        end_line: None,
        category,
        fingerprint,
        related_locations: Vec::new(),
        documentation_url: None,
    }
}

fn issue_key(finding: &Finding) -> String {
    if !finding.fingerprint.is_empty() {
        return finding.fingerprint.clone();
    }
    finding_fingerprint(
        &finding.provider,
        &finding.path,
        &finding.rule,
        &finding.message,
    )
}

fn is_comparable_baseline(run: &QualityRun) -> bool {
    if run.status == "completed" {
        return true;
    }
    run.baseline_eligible && !run.completed_providers.is_empty() && run.failed_providers.is_empty()
}

fn comparable_provider_ids(run: &QualityRun) -> Vec<String> {
    if !run.completed_providers.is_empty() {
        return run.completed_providers.clone();
    }
    run.providers
        .iter()
        .filter(|provider| provider.available)
        .map(|provider| provider.id.clone())
        .collect()
}

fn compare_runs(current: &mut QualityRun, previous: &QualityRun) {
    if current.environment_digest.is_none()
        || current.environment_digest != previous.environment_digest
        || !is_comparable_baseline(previous)
        || !current.failed_providers.is_empty()
    {
        return;
    }
    let current_ids = comparable_provider_ids(current);
    let previous_ids = comparable_provider_ids(previous);
    if current_ids.is_empty() || current_ids != previous_ids {
        return;
    }
    let changed_set: HashSet<&str> = current.changed_files.iter().map(String::as_str).collect();
    let changes_only = current.scope == "changes";
    let mut remaining = std::collections::HashMap::new();
    for finding in &previous.findings {
        if changes_only && !changed_set.contains(finding.path.as_str()) {
            continue;
        }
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

fn sanitize_sarif_uri(uri: &str) -> Result<&str, String> {
    // Do not resolve URI schemes, encoded traversal, or remote sources from untrusted reports.
    if uri.contains('%')
        || uri.contains(':')
        || uri.contains('?')
        || uri.contains('#')
        || uri.contains('\\')
    {
        return Err("SARIF report contained an unsupported source URI".to_owned());
    }
    Ok(uri)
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
        let mut rule_docs = std::collections::HashMap::new();
        if let Some(rules) = run["tool"]["driver"]["rules"].as_array() {
            for r in rules {
                if let Some(id) = r["id"].as_str() {
                    if let Some(url) = safe_doc_url(r["helpUri"].as_str()) {
                        rule_docs.insert(id.to_owned(), url);
                    }
                }
            }
        }
        providers.push(Provider {
            id: name.clone(),
            language: "Imported report".to_owned(),
            available: false,
            description: "Imported SARIF; coverage unknown".to_owned(),
            role: "static".to_owned(),
            requires_build: false,
            install_hint: String::new(),
            installable: false,
            managed_version: None,
            download_bytes: None,
            managed_installed: false,
            tested_version: None,
            installed_version: None,
            version_compatible: None,
            resolved_path: None,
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
            let uri = sanitize_sarif_uri(uri)?;
            let path =
                safe_path(root, uri).ok_or("SARIF report referenced an inaccessible file")?;
            let message = entry["message"]["text"]
                .as_str()
                .ok_or("SARIF result omitted a message")?;
            let rule: String = entry["ruleId"]
                .as_str()
                .unwrap_or("sarif")
                .chars()
                .take(128)
                .collect();
            let line = location["region"]["startLine"]
                .as_u64()
                .ok_or("SARIF result omitted a line")?;
            let priority = if entry["level"].as_str() == Some("error") {
                "error"
            } else {
                "warning"
            };
            let mut finding = make_finding(
                &name,
                rule.clone(),
                message.chars().take(1000).collect(),
                path,
                line,
                priority,
            );
            finding.column = location["region"]["startColumn"].as_u64();
            finding.end_line = location["region"]["endLine"].as_u64();
            finding.documentation_url = rule_docs.get(&rule).cloned();
            if let Some(related) = entry["relatedLocations"].as_array() {
                for rel in related.iter().take(8) {
                    let loc = &rel["physicalLocation"];
                    if let (Some(rel_uri), Some(rel_line)) = (
                        loc["artifactLocation"]["uri"].as_str(),
                        loc["region"]["startLine"].as_u64(),
                    ) {
                        if let Ok(clean) = sanitize_sarif_uri(rel_uri) {
                            if let Some(rel_path) = safe_path(root, clean) {
                                finding.related_locations.push(RelatedLocation {
                                    path: rel_path,
                                    line: rel_line,
                                    message: rel["message"]["text"]
                                        .as_str()
                                        .map(|m| m.chars().take(240).collect()),
                                });
                            }
                        }
                    }
                }
            }
            findings.push(finding);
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
    let mut clean = PathBuf::new();
    for part in relative.components() {
        match part {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        return None;
    }
    let canonical = fs::canonicalize(root.join(&clean)).ok()?;
    if !canonical.starts_with(root) || !canonical.is_file() {
        return None;
    }
    Some(clean.to_string_lossy().replace('\\', "/"))
}

fn xml_attr(tag: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(
        tag[start..end]
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    )
}

fn parse_cppcheck_xml(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let xml = std::str::from_utf8(output).map_err(|_| "Cppcheck returned invalid UTF-8")?;
    if xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY") {
        return Err("Cppcheck XML contained disallowed declarations".to_owned());
    }
    let mut findings = Vec::new();
    let mut cursor = xml;
    while let Some(err_start) = cursor.find("<error ") {
        cursor = &cursor[err_start..];
        let Some(tag_end) = cursor.find('>') else {
            break;
        };
        let header = &cursor[..=tag_end];
        let is_self_closing = header.ends_with("/>");
        let block = if is_self_closing {
            cursor = &cursor[tag_end + 1..];
            header
        } else {
            let Some(close_rel) = cursor.find("</error>") else {
                break;
            };
            let full = &cursor[..close_rel];
            cursor = &cursor[close_rel + "</error>".len()..];
            full
        };
        let Some(id) = xml_attr(header, "id") else {
            continue;
        };
        if id == "missingInclude" || id == "missingIncludeSystem" {
            continue;
        }
        let message = xml_attr(header, "msg").unwrap_or_else(|| id.clone());
        let severity = xml_attr(header, "severity").unwrap_or_default();
        let priority = if severity == "error" {
            "error"
        } else {
            "warning"
        };
        if let Some(loc_pos) = block.find("<location ") {
            let loc_slice = &block[loc_pos..];
            if let Some(loc_end) = loc_slice.find('>') {
                let loc_tag = &loc_slice[..=loc_end];
                if let (Some(file), Some(line_str)) =
                    (xml_attr(loc_tag, "file"), xml_attr(loc_tag, "line"))
                {
                    let line = line_str
                        .parse::<u64>()
                        .map_err(|_| "Cppcheck report omitted a valid line")?;
                    let path =
                        safe_path(root, &file).ok_or("Analyzer reported an inaccessible file")?;
                    let mut finding = make_finding(
                        "cppcheck",
                        id.chars().take(128).collect(),
                        message.chars().take(1000).collect(),
                        path,
                        line,
                        priority,
                    );
                    finding.column = xml_attr(loc_tag, "column").and_then(|v| v.parse().ok());
                    findings.push(finding);
                    if findings.len() > MAX_FINDINGS {
                        return Err("Analyzer exceeded the finding limit".to_owned());
                    }
                }
            }
        }
    }
    Ok(findings)
}

fn parse_jscpd_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "jscpd returned invalid JSON")?;
    let duplicates = data["duplicates"]
        .as_array()
        .ok_or("jscpd report omitted duplicates")?;
    if duplicates.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    let mut findings = Vec::new();
    for dup in duplicates {
        let first_file = dup["firstFile"]["name"]
            .as_str()
            .ok_or("jscpd duplicate omitted first file")?;
        let second_file = dup["secondFile"]["name"]
            .as_str()
            .ok_or("jscpd duplicate omitted second file")?;
        let path_a = safe_path(root, first_file).ok_or("Analyzer reported an inaccessible file")?;
        let path_b =
            safe_path(root, second_file).ok_or("Analyzer reported an inaccessible file")?;
        let line_a = dup["firstFile"]["startLoc"]["line"]
            .as_u64()
            .or_else(|| dup["firstFile"]["start"].as_u64())
            .unwrap_or(1);
        let line_b = dup["secondFile"]["startLoc"]["line"]
            .as_u64()
            .or_else(|| dup["secondFile"]["start"].as_u64())
            .unwrap_or(1);
        let lines = dup["lines"].as_u64().unwrap_or(0);
        let message = format!("Duplicated block ({lines} lines) shared with {path_b}:{line_b}");
        let mut finding = make_finding(
            "jscpd",
            "duplication/block".to_owned(),
            message,
            path_a,
            line_a,
            "warning",
        );
        finding.category = "duplication".to_owned();
        finding.end_line = dup["firstFile"]["endLoc"]["line"].as_u64();
        finding.related_locations.push(RelatedLocation {
            path: path_b,
            line: line_b,
            message: Some(format!("Matching block ({lines} lines)")),
        });
        findings.push(finding);
    }
    Ok(findings)
}

fn biome_message_text(entry: &serde_json::Value) -> String {
    if let Some(text) = entry["description"].as_str() {
        return text.to_owned();
    }
    if let Some(text) = entry["message"].as_str() {
        return text.to_owned();
    }
    if let Some(nodes) = entry["message"].as_array() {
        let joined: String = nodes
            .iter()
            .filter_map(|node| node["content"].as_str())
            .collect::<Vec<_>>()
            .join("");
        if !joined.is_empty() {
            return joined;
        }
    }
    "Biome diagnostic".to_owned()
}

fn parse_biome_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Biome returned invalid JSON")?;
    let diagnostics = data["diagnostics"]
        .as_array()
        .ok_or("Biome returned an invalid report")?;
    let mut findings = Vec::new();
    for entry in diagnostics {
        let severity = entry["severity"].as_str().unwrap_or("warning");
        if severity == "information" || severity == "hint" {
            continue;
        }
        let Some(file) = entry["location"]["path"]
            .as_str()
            .or_else(|| entry["location"]["path"]["file"].as_str())
            .or_else(|| entry["location"]["resource"]["file"].as_str())
        else {
            continue;
        };
        let path = safe_path(root, file).ok_or("Analyzer reported an inaccessible file")?;
        let rule = entry["category"]
            .as_str()
            .unwrap_or("biome")
            .chars()
            .take(128)
            .collect::<String>();
        let message: String = biome_message_text(entry).chars().take(1000).collect();
        let line = entry["location"]["start"]["line"]
            .as_u64()
            .or_else(|| {
                entry["location"]["span"]
                    .as_array()
                    .and_then(|s| s.first())
                    .and_then(|v| v.as_u64())
                    .map(|offset| line_for_byte_offset(&root.join(&path), offset))
            })
            .unwrap_or(1);
        let priority = if severity == "error" || severity == "fatal" {
            "error"
        } else {
            "warning"
        };
        let mut finding = make_finding("biome", rule, message, path, line, priority);
        finding.column = entry["location"]["start"]["column"].as_u64();
        finding.end_line = entry["location"]["end"]["line"].as_u64();
        findings.push(finding);
        if findings.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
    }
    Ok(findings)
}

fn parse_tsc_output(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    let text = std::str::from_utf8(output).map_err(|_| "TypeScript returned invalid UTF-8")?;
    let mut findings = Vec::new();
    for raw_line in text.lines() {
        let line_trimmed = raw_line.trim_end();
        if line_trimmed.is_empty() || line_trimmed.starts_with(' ') {
            continue;
        }
        let Some((left, rest)) = line_trimmed.split_once("): ") else {
            continue;
        };
        let Some((raw_path, coords)) = left.rsplit_once('(') else {
            continue;
        };
        let Some((line_str, col_str)) = coords.split_once(',') else {
            continue;
        };
        let Ok(line_num) = line_str.trim().parse::<u64>() else {
            continue;
        };
        let col_num = col_str.trim().parse::<u64>().ok();
        let (priority, after_level) = if let Some(r) = rest.strip_prefix("error ") {
            ("error", r)
        } else if let Some(r) = rest.strip_prefix("warning ") {
            ("warning", r)
        } else {
            continue;
        };
        let Some((code, msg)) = after_level.split_once(": ") else {
            continue;
        };
        let Some(path) = safe_path(root, raw_path.trim()) else {
            continue;
        };
        let mut finding = make_finding(
            "tsc",
            code.trim().chars().take(128).collect(),
            msg.trim().chars().take(1000).collect(),
            path,
            line_num,
            priority,
        );
        finding.column = col_num;
        findings.push(finding);
        if findings.len() > MAX_FINDINGS {
            return Err("Analyzer exceeded the finding limit".to_owned());
        }
    }
    Ok(findings)
}

fn line_for_byte_offset(path: &Path, offset: u64) -> u64 {
    let Ok(bytes) = fs::read(path) else {
        return 1;
    };
    let end = (offset as usize).min(bytes.len());
    (bytes[..end].iter().filter(|b| **b == b'\n').count() as u64) + 1
}

fn knip_item_name(item: &serde_json::Value) -> Option<&str> {
    item.as_str()
        .or_else(|| item["name"].as_str())
        .or_else(|| item["symbol"].as_str())
        .or_else(|| item["specifier"].as_str())
}

fn push_knip_finding(
    findings: &mut Vec<Finding>,
    path: String,
    rule: &str,
    message: String,
    line: u64,
    col: Option<u64>,
) -> Result<(), String> {
    let mut finding = make_finding(
        "knip",
        rule.to_owned(),
        message.chars().take(1000).collect(),
        path,
        line.max(1),
        "warning",
    );
    finding.category = "maintainability".to_owned();
    finding.column = col;
    findings.push(finding);
    if findings.len() > MAX_FINDINGS {
        return Err("Analyzer exceeded the finding limit".to_owned());
    }
    Ok(())
}

fn parse_knip_json(root: &Path, output: &[u8]) -> Result<Vec<Finding>, String> {
    if output.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(Vec::new());
    }
    let data: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| "Knip returned invalid JSON")?;
    let mut findings = Vec::new();

    if let Some(files) = data["files"].as_array() {
        for entry in files {
            let raw = entry
                .as_str()
                .or_else(|| entry["file"].as_str())
                .ok_or("Knip unused file entry omitted a path")?;
            let path = safe_path(root, raw).ok_or("Analyzer reported an inaccessible file")?;
            push_knip_finding(
                &mut findings,
                path,
                "knip/unused-file",
                "Unused file (never imported from any project entry point)".to_owned(),
                1,
                None,
            )?;
        }
    }

    const KNIP_KINDS: &[(&str, &str, &str)] = &[
        ("exports", "knip/unused-export", "Unused export"),
        ("types", "knip/unused-type", "Unused exported type"),
        (
            "enumMembers",
            "knip/unused-enum-member",
            "Unused enum member",
        ),
        (
            "dependencies",
            "knip/unused-dependency",
            "Unused dependency",
        ),
        (
            "devDependencies",
            "knip/unused-dev-dependency",
            "Unused devDependency",
        ),
        (
            "optionalPeerDependencies",
            "knip/unused-peer-dependency",
            "Unused optionalPeerDependency",
        ),
        (
            "unlisted",
            "knip/unlisted-dependency",
            "Unlisted dependency imported in code",
        ),
        (
            "binaries",
            "knip/unlisted-binary",
            "Unlisted binary referenced",
        ),
        (
            "unresolved",
            "knip/unresolved-import",
            "Unresolved import specifier",
        ),
        (
            "duplicates",
            "knip/duplicate-export",
            "Duplicate exported symbol",
        ),
    ];

    if let Some(issues) = data["issues"].as_array() {
        for record in issues {
            let Some(raw_file) = record["file"].as_str() else {
                continue;
            };
            let path = safe_path(root, raw_file).ok_or("Analyzer reported an inaccessible file")?;
            if record["fileIssues"]
                .as_array()
                .is_some_and(|arr| !arr.is_empty())
            {
                push_knip_finding(
                    &mut findings,
                    path.clone(),
                    "knip/unused-file",
                    "Unused file (never imported from any project entry point)".to_owned(),
                    1,
                    None,
                )?;
            }
            for (field, rule, prefix) in KNIP_KINDS {
                if let Some(entries) = record[*field].as_array() {
                    for entry in entries {
                        let name = knip_item_name(entry).unwrap_or("symbol");
                        let line = entry["line"].as_u64().unwrap_or(1);
                        let col = entry["col"].as_u64();
                        push_knip_finding(
                            &mut findings,
                            path.clone(),
                            rule,
                            format!("{prefix}: {name}"),
                            line,
                            col,
                        )?;
                    }
                } else if let Some(obj) = record[*field].as_object() {
                    for (parent_name, nested) in obj {
                        if let Some(entries) = nested.as_array() {
                            for entry in entries {
                                let name = knip_item_name(entry).unwrap_or(parent_name);
                                let line = entry["line"].as_u64().unwrap_or(1);
                                let col = entry["col"].as_u64();
                                push_knip_finding(
                                    &mut findings,
                                    path.clone(),
                                    rule,
                                    format!("{prefix}: {parent_name}.{name}"),
                                    line,
                                    col,
                                )?;
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(findings)
}

fn parse_report(root: &Path, provider: &str, output: &[u8]) -> Result<Vec<Finding>, String> {
    if provider == "detekt" || provider == "dotnet" {
        let (mut findings, _) = parse_sarif(root, output)?;
        for f in &mut findings {
            f.provider = provider.to_owned();
            f.fingerprint = finding_fingerprint(&f.provider, &f.path, &f.rule, &f.message);
        }
        return Ok(findings);
    }
    if provider == "cppcheck" {
        return parse_cppcheck_xml(root, output);
    }
    if provider == "jscpd" {
        return parse_jscpd_json(root, output);
    }
    if provider == "knip" {
        return parse_knip_json(root, output);
    }
    if provider == "biome" {
        return parse_biome_json(root, output);
    }
    if provider == "tsc" {
        return parse_tsc_output(root, output);
    }
    if provider == "cargo" {
        let mut findings = Vec::new();
        for line in output
            .split(|byte| *byte == b'\n')
            .filter(|line| !line.is_empty())
        {
            let item: serde_json::Value =
                serde_json::from_slice(line).map_err(|_| "Clippy returned invalid JSON")?;
            if item["reason"].as_str() != Some("compiler-message") {
                continue;
            }
            let message = &item["message"];
            if !matches!(message["level"].as_str(), Some("warning" | "error")) {
                continue;
            }
            let Some(span) = message["spans"].as_array().and_then(|spans| {
                spans
                    .iter()
                    .find(|span| span["is_primary"].as_bool() == Some(true))
            }) else {
                continue;
            };
            let raw_file = span["file_name"]
                .as_str()
                .ok_or("Clippy diagnostic omitted a source file")?;
            let Some(path) = safe_path(root, raw_file) else {
                // Skip diagnostics pointing into external Cargo registry crates.
                continue;
            };
            let rule: String = message["code"]["code"]
                .as_str()
                .unwrap_or("rustc")
                .chars()
                .take(128)
                .collect();
            let msg: String = message["message"]
                .as_str()
                .ok_or("Clippy diagnostic omitted a message")?
                .chars()
                .take(1000)
                .collect();
            let line_num = span["line_start"]
                .as_u64()
                .ok_or("Clippy diagnostic omitted a line")?;
            let priority = if message["level"].as_str() == Some("error") {
                "error"
            } else {
                "warning"
            };
            let mut finding = make_finding(provider, rule, msg, path, line_num, priority);
            finding.column = span["column_start"].as_u64();
            finding.end_line = span["line_end"].as_u64();
            findings.push(finding);
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
    if provider == "dart" {
        let report =
            std::str::from_utf8(output).map_err(|_| "Dart analyzer returned invalid UTF-8")?;
        let mut findings = Vec::new();
        for row in report.lines().filter(|row| !row.trim().is_empty()) {
            let fields: Vec<&str> = row.splitn(8, '|').collect();
            if fields.len() != 8 || !matches!(fields[0], "ERROR" | "WARNING" | "INFO") {
                return Err("Dart analyzer returned an invalid machine report".to_owned());
            }
            let line = fields[4]
                .parse::<u64>()
                .map_err(|_| "Dart report omitted a valid line")?;
            let mut finding = make_finding(
                provider,
                fields[2].chars().take(128).collect(),
                fields[7].chars().take(1000).collect(),
                safe_path(root, fields[3]).ok_or("Analyzer reported an inaccessible file")?,
                line,
                if fields[0] == "ERROR" {
                    "error"
                } else {
                    "warning"
                },
            );
            finding.column = fields[5].parse::<u64>().ok();
            findings.push(finding);
            if findings.len() > MAX_FINDINGS {
                return Err("Analyzer exceeded the finding limit".to_owned());
            }
        }
        return Ok(findings);
    }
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
            let mut finding = make_finding(
                provider,
                item["code"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a rule")?
                    .chars()
                    .take(128)
                    .collect(),
                item["message"]
                    .as_str()
                    .ok_or("Staticcheck report omitted a message")?
                    .chars()
                    .take(1000)
                    .collect(),
                path,
                item["location"]["line"]
                    .as_u64()
                    .ok_or("Staticcheck report omitted a line")?,
                if item["severity"].as_str() == Some("error") {
                    "error"
                } else {
                    "warning"
                },
            );
            finding.column = item["location"]["column"].as_u64();
            findings.push(finding);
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
                findings.push(make_finding(
                    provider,
                    entry["identifier"]
                        .as_str()
                        .unwrap_or("phpstan")
                        .chars()
                        .take(128)
                        .collect(),
                    entry["message"]
                        .as_str()
                        .ok_or("PHPStan report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["line"]
                        .as_u64()
                        .ok_or("PHPStan report omitted a line")?,
                    "error",
                ));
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
                let mut finding = make_finding(
                    provider,
                    entry["cop_name"]
                        .as_str()
                        .unwrap_or("rubocop")
                        .chars()
                        .take(128)
                        .collect(),
                    entry["message"]
                        .as_str()
                        .ok_or("RuboCop report omitted a message")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["location"]["start_line"]
                        .as_u64()
                        .ok_or("RuboCop report omitted a line")?,
                    if entry["severity"].as_str() == Some("error")
                        || entry["severity"].as_str() == Some("fatal")
                    {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["location"]["start_column"].as_u64();
                finding.end_line = entry["location"]["last_line"].as_u64();
                findings.push(finding);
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
                let mut finding = make_finding(
                    provider,
                    entry["rule"]
                        .as_str()
                        .ok_or("PMD report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    entry["description"]
                        .as_str()
                        .ok_or("PMD report omitted a description")?
                        .chars()
                        .take(1000)
                        .collect(),
                    path.clone(),
                    entry["beginline"]
                        .as_u64()
                        .ok_or("PMD report omitted a line")?,
                    if entry["priority"].as_u64().unwrap_or(5) <= 2 {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["begincolumn"].as_u64();
                finding.end_line = entry["endline"].as_u64();
                finding.documentation_url = safe_doc_url(entry["externalInfoUrl"].as_str());
                findings.push(finding);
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
                let mut finding = make_finding(
                    provider,
                    entry["rule_id"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a rule")?
                        .chars()
                        .take(128)
                        .collect(),
                    entry["reason"]
                        .as_str()
                        .ok_or("SwiftLint report omitted a reason")?
                        .chars()
                        .take(1000)
                        .collect(),
                    safe_path(
                        root,
                        entry["file"]
                            .as_str()
                            .ok_or("SwiftLint report omitted a file")?,
                    )
                    .ok_or("Analyzer reported an inaccessible file")?,
                    entry["line"]
                        .as_u64()
                        .ok_or("SwiftLint report omitted a line")?,
                    if entry["severity"].as_str() == Some("Error") {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["character"].as_u64();
                Ok(finding)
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
        let (path, line, col, end_line, doc_url, rule, message, priority) = if provider == "ruff" {
            (
                item["filename"].as_str(),
                item["location"]["row"].as_u64(),
                item["location"]["column"].as_u64(),
                item["end_location"]["row"].as_u64(),
                safe_doc_url(item["url"].as_str()),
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
                let mut finding = make_finding(
                    provider,
                    entry["ruleId"]
                        .as_str()
                        .unwrap_or("parser")
                        .chars()
                        .take(128)
                        .collect(),
                    message.chars().take(1000).collect(),
                    path,
                    line,
                    if entry["severity"].as_u64() == Some(2) {
                        "error"
                    } else {
                        "warning"
                    },
                );
                finding.column = entry["column"].as_u64();
                finding.end_line = entry["endLine"].as_u64();
                findings.push(finding);
                if findings.len() > MAX_FINDINGS {
                    return Err("Analyzer exceeded the finding limit".to_owned());
                }
            }
            continue;
        };
        let path = safe_path(root, path.ok_or("Analyzer report omitted a file path")?)
            .ok_or("Analyzer reported an inaccessible file")?;
        let mut finding = make_finding(
            provider,
            rule.ok_or("Analyzer report omitted a rule")?
                .chars()
                .take(128)
                .collect(),
            message
                .ok_or("Analyzer report omitted a message")?
                .chars()
                .take(1000)
                .collect(),
            path,
            line.ok_or("Analyzer report omitted a line")?,
            priority,
        );
        finding.column = col;
        finding.end_line = end_line;
        finding.documentation_url = doc_url;
        findings.push(finding);
    }
    Ok(findings)
}

fn read_bounded_file(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|_| "Analyzer did not produce a report".to_owned())?;
    if meta.len() > MAX_REPORT as u64 {
        return Err("Analyzer report exceeded 8 MiB".to_owned());
    }
    let bytes = fs::read(path).map_err(|_| "Analyzer report could not be read".to_owned())?;
    if bytes.len() > MAX_REPORT {
        return Err("Analyzer report exceeded 8 MiB".to_owned());
    }
    Ok(bytes)
}

fn tsconfig_targets(root: &Path) -> Vec<Option<String>> {
    let config_path = root.join("tsconfig.json");
    let Ok(bytes) = fs::read(&config_path) else {
        return vec![None];
    };
    if bytes.len() > 256 * 1024 {
        return vec![None];
    }
    if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&bytes) {
        let empty_files = json["files"].as_array().is_some_and(|arr| arr.is_empty());
        if empty_files {
            if let Some(refs) = json["references"].as_array() {
                let mut targets = Vec::new();
                for entry in refs.iter().take(8) {
                    if let Some(raw) = entry["path"].as_str() {
                        let trimmed = raw.trim().strip_prefix("./").unwrap_or(raw.trim());
                        let candidate = if trimmed.ends_with(".json") {
                            trimmed.to_owned()
                        } else {
                            format!("{trimmed}/tsconfig.json")
                        };
                        if let Some(rel) = safe_path(root, &candidate) {
                            targets.push(Some(rel));
                        }
                    }
                }
                if !targets.is_empty() {
                    return targets;
                }
            }
        }
    }
    vec![None]
}

fn concise_stderr_hint(stderr_bytes: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(stderr_bytes);
    let line = text.lines().map(str::trim).find(|line| {
        !line.is_empty()
            && !line.contains("reporters are experimental")
            && !line.contains("Some errors were emitted")
            && !line.starts_with("lint ━")
    })?;
    let clean: String = line
        .chars()
        .filter(|ch| !ch.is_control() || *ch == ' ')
        .take(200)
        .collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn spawn_bounded_process(
    root: &Path,
    path_env: &std::ffi::OsStr,
    provider_id: &str,
    program: &Path,
    owned_args: &[String],
    cancel: &AtomicBool,
) -> Result<(std::process::ExitStatus, Vec<u8>, Vec<u8>), String> {
    const MAX_STDERR: u64 = 64 * 1024;
    let mut command = Command::new(program);
    command
        .args(owned_args)
        .current_dir(root)
        .env("PATH", path_env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if provider_id == "staticcheck" {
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
    let stderr = child
        .stderr
        .take()
        .ok_or("Analyzer error output unavailable")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take((MAX_REPORT + 1) as u64)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let stderr_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr
            .take(MAX_STDERR)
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
            let _ = stderr_reader.join();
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
                let _ = stderr_reader.join();
                return Err("Analyzer process failed".to_owned());
            }
        }
    };
    let stdout_bytes = reader
        .join()
        .map_err(|_| "Analyzer output failed")?
        .map_err(|_| "Analyzer output could not be read")?;
    let stderr_bytes = stderr_reader
        .join()
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    if stdout_bytes.len() > MAX_REPORT {
        return Err("Analyzer report exceeded 8 MiB".to_owned());
    }
    Ok((status, stdout_bytes, stderr_bytes))
}

fn spawn_and_parse(
    root: &Path,
    path_env: &std::ffi::OsStr,
    provider_id: &str,
    program: &Path,
    owned_args: &[String],
    temp_report_path: Option<&Path>,
    cancel: &AtomicBool,
) -> Result<Vec<Finding>, String> {
    let (status, stdout_bytes, stderr_bytes) =
        spawn_bounded_process(root, path_env, provider_id, program, owned_args, cancel)?;
    if !status.success()
        && !matches!(
            (provider_id, status.code()),
            (
                "ruff"
                    | "eslint"
                    | "biome"
                    | "phpstan"
                    | "rubocop"
                    | "swiftlint"
                    | "staticcheck"
                    | "dotnet"
                    | "knip",
                Some(1)
            ) | ("tsc", Some(1 | 2))
                | ("detekt", Some(2))
                | ("dart", Some(1..=3))
                | ("cargo", Some(101))
        )
    {
        let code = status.code().unwrap_or(-1);
        return Err(match concise_stderr_hint(&stderr_bytes) {
            Some(hint) => format!("Analyzer exited with status {code}: {hint}"),
            None => format!("Analyzer exited with status {code}"),
        });
    }
    let output = match temp_report_path {
        Some(path) => read_bounded_file(path)?,
        None => {
            if !status.success() && stdout_bytes.is_empty() {
                return Err(match concise_stderr_hint(&stderr_bytes) {
                    Some(hint) => format!("Analyzer failed without a report: {hint}"),
                    None => "Analyzer failed without a structured report".to_owned(),
                });
            }
            stdout_bytes
        }
    };
    parse_report(root, provider_id, &output).map_err(|error| {
        match concise_stderr_hint(&stderr_bytes) {
            Some(hint) if status.code().is_some_and(|c| c != 0) => format!("{error} ({hint})"),
            _ => error,
        }
    })
}

fn provider_matches_dir(dir: &Path, provider_id: &str) -> bool {
    let any = |names: &[&str]| names.iter().any(|name| dir.join(name).is_file());
    match provider_id {
        "tsc" => any(&["tsconfig.json"]),
        "eslint" => any(&[
            "package.json",
            "eslint.config.js",
            "eslint.config.mjs",
            "eslint.config.cjs",
            "eslint.config.ts",
            ".eslintrc",
            ".eslintrc.js",
            ".eslintrc.cjs",
            ".eslintrc.json",
        ]),
        "biome" => any(&["package.json", "biome.json", "biome.jsonc"]),
        "knip" => any(&[
            "package.json",
            "knip.json",
            "knip.jsonc",
            "knip.ts",
            "knip.config.ts",
            "knip.config.js",
        ]),
        "ruff" => any(&["pyproject.toml", "ruff.toml", ".ruff.toml"]),
        "phpstan" => any(&[
            "composer.json",
            "phpstan.neon",
            "phpstan.neon.dist",
            "phpstan.dist.neon",
        ]),
        "rubocop" => any(&["Gemfile", ".rubocop.yml"]),
        "pmd" => any(&["pom.xml", "build.gradle", "build.gradle.kts"]),
        "detekt" => any(&["build.gradle", "build.gradle.kts", "detekt.yml"]),
        "swiftlint" => any(&["Package.swift", ".swiftlint.yml"]),
        "staticcheck" => any(&["go.mod"]),
        "dart" => any(&["pubspec.yaml", "analysis_options.yaml"]),
        "cargo" => any(&["Cargo.toml"]),
        "dotnet" => fs::read_dir(dir).ok().is_some_and(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.ends_with(".csproj") || name.ends_with(".sln")
            })
        }),
        _ => false,
    }
}

fn provider_target_roots(root: &Path, roots: &[String], provider_id: &str) -> Vec<PathBuf> {
    if provider_matches_dir(root, provider_id) {
        let mut matched: Vec<PathBuf> = roots
            .iter()
            .filter(|rel| rel.as_str() != ".")
            .map(|rel| root.join(rel))
            .filter(|dir| dir.is_dir() && provider_matches_dir(dir, provider_id))
            .collect();
        // If root itself is the manifest host (e.g. Cargo workspace or root tsconfig), run at root plus independent subprojects unless root handles them cleanly.
        if matched.is_empty()
            || matches!(
                provider_id,
                "tsc" | "eslint" | "biome" | "cargo" | "ruff" | "knip"
            )
        {
            return vec![root.to_path_buf()];
        }
        matched.insert(0, root.to_path_buf());
        return matched;
    }
    let matched: Vec<PathBuf> = roots
        .iter()
        .filter(|rel| rel.as_str() != ".")
        .map(|rel| root.join(rel))
        .filter(|dir| dir.is_dir() && provider_matches_dir(dir, provider_id))
        .collect();
    if matched.is_empty() {
        vec![root.to_path_buf()]
    } else {
        matched
    }
}

fn rebase_path(repo_root: &Path, scan_root: &Path, rel: &str) -> Option<String> {
    if repo_root == scan_root {
        return Some(rel.to_owned());
    }
    let full = fs::canonicalize(scan_root.join(rel)).ok()?;
    let from_repo = full.strip_prefix(repo_root).ok()?;
    Some(from_repo.to_string_lossy().replace('\\', "/"))
}

fn changed_targets_for_provider(
    repo_root: &Path,
    scan_root: &Path,
    provider: &Provider,
    changed_files: &[String],
) -> Vec<String> {
    if !matches!(
        provider.id.as_str(),
        "ruff" | "eslint" | "biome" | "rubocop" | "swiftlint"
    ) || changed_files.is_empty()
    {
        return Vec::new();
    }
    let mut targets = Vec::new();
    for rel in changed_files {
        let Some(clean_repo_rel) = safe_path(repo_root, rel) else {
            continue;
        };
        let abs = repo_root.join(&clean_repo_rel);
        if language(&abs) != Some(provider.language.as_str()) {
            continue;
        }
        if let Ok(in_scan) = abs.strip_prefix(scan_root) {
            let formatted = in_scan.to_string_lossy().replace('\\', "/");
            if !formatted.is_empty() {
                targets.push(formatted);
            }
        }
        if targets.len() >= 150 {
            return Vec::new();
        }
    }
    targets
}

fn rebase_finding(repo_root: &Path, scan_root: &Path, mut finding: Finding) -> Option<Finding> {
    if repo_root == scan_root {
        return Some(finding);
    }
    let path = rebase_path(repo_root, scan_root, &finding.path)?;
    finding.path = path;
    for rel in &mut finding.related_locations {
        if let Some(rebased) = rebase_path(repo_root, scan_root, &rel.path) {
            rel.path = rebased;
        }
    }
    finding.fingerprint = finding_fingerprint(
        &finding.provider,
        &finding.path,
        &finding.rule,
        &finding.message,
    );
    Some(finding)
}

struct ProviderExecContext<'a> {
    repo_root: &'a Path,
    roots: &'a [String],
    managed_bin: Option<&'a Path>,
    scope: &'a str,
    changed_files: &'a [String],
    cancel: &'a AtomicBool,
}

fn run_provider_in_dir(
    ctx: &ProviderExecContext<'_>,
    scan_root: &Path,
    program: &Path,
    path_env: &std::ffi::OsStr,
    provider: &Provider,
) -> Result<Vec<Finding>, String> {
    let repo_root = ctx.repo_root;
    let cancel = ctx.cancel;
    if provider.id == "tsc" {
        let mut all = Vec::new();
        let mut seen = HashSet::new();
        for target in tsconfig_targets(scan_root) {
            let mut args = Vec::new();
            if let Some(cfg) = target {
                args.push("-p".to_owned());
                args.push(cfg);
            }
            args.push("--noEmit".to_owned());
            args.push("--pretty".to_owned());
            args.push("false".to_owned());
            for item in spawn_and_parse(scan_root, path_env, "tsc", program, &args, None, cancel)? {
                let Some(rebased) = rebase_finding(repo_root, scan_root, item) else {
                    continue;
                };
                let key = (rebased.fingerprint.clone(), rebased.line);
                if seen.insert(key) {
                    all.push(rebased);
                }
            }
        }
        return Ok(all);
    }
    let temp_root = std::env::temp_dir().join(format!(
        "laplace-quality-{}-{}",
        provider.id,
        crypto_operation_id()
    ));
    let _temp_guard = if matches!(
        provider.id.as_str(),
        "detekt" | "cppcheck" | "dotnet" | "jscpd"
    ) {
        fs::create_dir_all(&temp_root).map_err(|_| "Could not allocate temp output directory")?;
        Some(TempPathGuard(temp_root.clone()))
    } else {
        None
    };

    let changed_targets = if ctx.scope == "changes"
        && matches!(
            provider.id.as_str(),
            "ruff" | "eslint" | "biome" | "rubocop"
        ) {
        changed_targets_for_provider(repo_root, scan_root, provider, ctx.changed_files)
    } else {
        Vec::new()
    };

    let mut owned_args: Vec<String>;
    let mut temp_report_path: Option<PathBuf> = None;
    match provider.id.as_str() {
        "ruff" => {
            owned_args = vec![
                "check".to_owned(),
                "--output-format".to_owned(),
                "json".to_owned(),
            ];
            if changed_targets.is_empty() {
                owned_args.push(".".to_owned());
            } else {
                owned_args.extend(changed_targets);
            }
        }
        "eslint" => {
            owned_args = vec!["--format".to_owned(), "json".to_owned()];
            if changed_targets.is_empty() {
                owned_args.push(".".to_owned());
            } else {
                owned_args.extend(changed_targets);
            }
        }
        "biome" => {
            owned_args = biome_base_args(repo_root, scan_root, false);
            if changed_targets.is_empty() {
                owned_args.push(".".to_owned());
            } else {
                owned_args.extend(changed_targets);
            }
        }
        "phpstan" => {
            owned_args = ["analyse", ".", "--error-format=json", "--no-progress"]
                .map(str::to_owned)
                .to_vec()
        }
        "rubocop" => {
            owned_args = vec!["--format".to_owned(), "json".to_owned()];
            if changed_targets.is_empty() {
                owned_args.push(".".to_owned());
            } else {
                owned_args.extend(changed_targets);
            }
        }
        "pmd" => {
            owned_args = [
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
            ]
            .map(str::to_owned)
            .to_vec()
        }
        "swiftlint" => {
            owned_args = ["lint", "--reporter", "json", "--quiet"]
                .map(str::to_owned)
                .to_vec()
        }
        "staticcheck" => owned_args = ["-f", "json", "./..."].map(str::to_owned).to_vec(),
        "dart" => {
            owned_args = ["analyze", "--format=machine", "."]
                .map(str::to_owned)
                .to_vec()
        }
        "cargo" => {
            owned_args = [
                "clippy",
                "--offline",
                "--message-format=json",
                "--all-targets",
            ]
            .map(str::to_owned)
            .to_vec()
        }
        "detekt" => {
            let report = temp_root.join("detekt.sarif");
            owned_args = vec![
                "--input".to_owned(),
                ".".to_owned(),
                "--report".to_owned(),
                format!("sarif:{}", report.display()),
            ];
            temp_report_path = Some(report);
        }
        "cppcheck" => {
            let report = temp_root.join("cppcheck.xml");
            owned_args = vec![
                "--xml".to_owned(),
                "--xml-version=2".to_owned(),
                "--quiet".to_owned(),
                format!("--output-file={}", report.display()),
                ".".to_owned(),
            ];
            temp_report_path = Some(report);
        }
        "dotnet" => {
            let report = temp_root.join("dotnet.sarif");
            owned_args = vec![
                "build".to_owned(),
                "--no-restore".to_owned(),
                "-v:q".to_owned(),
                format!("-p:ErrorLog={},version=2.1", report.display()),
            ];
            temp_report_path = Some(report);
        }
        "jscpd" => {
            let report = temp_root.join("jscpd-report.json");
            owned_args = vec![
                "--silent".to_owned(),
                "--reporters".to_owned(),
                "json".to_owned(),
                "--output".to_owned(),
                temp_root.to_string_lossy().into_owned(),
                ".".to_owned(),
            ];
            temp_report_path = Some(report);
        }
        "knip" => {
            owned_args = vec![
                "--reporter".to_owned(),
                "json".to_owned(),
                "--no-progress".to_owned(),
            ];
        }
        _ => return Err("Unknown analyzer".to_owned()),
    }

    let items = spawn_and_parse(
        scan_root,
        path_env,
        &provider.id,
        program,
        &owned_args,
        temp_report_path.as_deref(),
        cancel,
    )?;
    Ok(items
        .into_iter()
        .filter_map(|item| rebase_finding(repo_root, scan_root, item))
        .collect())
}

fn run_provider(
    ctx: &ProviderExecContext<'_>,
    provider: &Provider,
) -> Result<Vec<Finding>, String> {
    let program = executable_with_roots(ctx.repo_root, ctx.roots, ctx.managed_bin, &provider.id)
        .ok_or("Analyzer is no longer installed")?;
    let path_env = augmented_path_env(ctx.repo_root, ctx.roots, ctx.managed_bin);
    let targets = provider_target_roots(ctx.repo_root, ctx.roots, &provider.id);
    let mut combined = Vec::new();
    let mut seen = HashSet::new();
    for scan_root in targets {
        for item in run_provider_in_dir(ctx, &scan_root, &program, &path_env, provider)? {
            let key = (item.fingerprint.clone(), item.line);
            if seen.insert(key) {
                combined.push(item);
            }
        }
    }
    Ok(combined)
}

#[tauri::command]
pub(crate) async fn get_quality_capabilities(
    app: tauri::AppHandle,
    request: QualityRequest,
) -> Result<QualityCapabilities, IpcError> {
    let root = validate(&request)?;
    let managed_bin = managed_bin_dir(&app);
    tokio::task::spawn_blocking(move || capabilities_with_managed(&root, managed_bin.as_deref()))
        .await
        .map_err(|_| {
            terminal_error(
                "quality_discovery_failed",
                "Quality checks could not be discovered.",
                &request.operation_id,
            )
        })
}

fn emit_progress(app: &tauri::AppHandle, event: QualityProgressEvent) {
    let _ = app.emit(QUALITY_PROGRESS_EVENT, event);
}

async fn load_latest_completed_baseline(
    pool: &SqlitePool,
    root: &Path,
    operation_id: &str,
) -> Result<Option<QualityRun>, IpcError> {
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT report_json FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 25",
    )
    .bind(root.to_string_lossy().as_ref())
    .fetch_all(pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_history_failed",
            "The quality baseline could not be read.",
            operation_id,
        )
    })?;
    Ok(rows
        .into_iter()
        .filter_map(|report| serde_json::from_str::<QualityRun>(&report).ok())
        .find(|run| run.scope != "changes" && is_comparable_baseline(run)))
}

fn autofix_provider_language(provider_id: &str) -> Option<&'static str> {
    match provider_id {
        "biome" | "eslint" => Some("JavaScript / TypeScript"),
        "ruff" => Some("Python"),
        _ => None,
    }
}

fn biome_base_args(repo_root: &Path, scan_root: &Path, write_fixes: bool) -> Vec<String> {
    let has_config =
        scan_root.join("biome.json").is_file() || scan_root.join("biome.jsonc").is_file();
    let subcmd = if has_config { "check" } else { "lint" };
    let mut args = vec![
        subcmd.to_owned(),
        if write_fixes {
            "--write".to_owned()
        } else {
            "--reporter=json".to_owned()
        },
    ];
    if !has_config {
        args.push("--files-ignore-unknown=true".to_owned());
        if repo_root.join(".git").exists() || scan_root.join(".git").exists() {
            args.extend(
                [
                    "--vcs-enabled=true",
                    "--vcs-client-kind=git",
                    "--vcs-use-ignore-file=true",
                ]
                .map(str::to_owned),
            );
        }
    }
    args
}

fn file_sha256_bytes(path: &Path) -> Option<Vec<u8>> {
    let bytes = fs::read(path).ok()?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Some(hasher.finalize().to_vec())
}

fn run_safe_autofix_blocking(
    root: &Path,
    managed_bin: Option<&Path>,
    providers: &[String],
    paths: &[String],
) -> Result<QualityAutofixResult, String> {
    let (_, roots, _) = source_inventory_with_roots(root);
    let mut safe_paths = Vec::new();
    let mut seen_paths = HashSet::new();
    for raw in paths {
        let Some(clean) = safe_path(root, raw) else {
            return Err("Auto-fix rejected an invalid or out-of-workspace path.".to_owned());
        };
        if seen_paths.insert(clean.clone()) && root.join(&clean).is_file() {
            safe_paths.push(clean);
        }
    }
    if safe_paths.is_empty() {
        return Err("No existing target files were provided for auto-fix.".to_owned());
    }

    let path_env = augmented_path_env(root, &roots, managed_bin);
    let cancel = AtomicBool::new(false);
    let mut modified_set = std::collections::BTreeSet::new();
    let mut providers_run = Vec::new();
    let mut warnings = Vec::new();

    for provider_id in providers {
        let Some(expected_lang) = autofix_provider_language(provider_id) else {
            return Err(format!("Unsupported safe auto-fix provider: {provider_id}"));
        };
        let Some(program) = executable_with_roots(root, &roots, managed_bin, provider_id) else {
            warnings.push(format!("{provider_id} is not installed."));
            continue;
        };
        let matching_rel: Vec<String> = safe_paths
            .iter()
            .filter(|rel| language(&root.join(rel)) == Some(expected_lang))
            .cloned()
            .collect();
        if matching_rel.is_empty() {
            continue;
        }
        let target_roots = provider_target_roots(root, &roots, provider_id);
        let mut ran_provider = false;
        for scan_root in &target_roots {
            let mut in_scan = Vec::new();
            let mut before_hashes: Vec<(String, PathBuf, Option<Vec<u8>>)> = Vec::new();
            for rel in &matching_rel {
                let abs = root.join(rel);
                if let Ok(local) = abs.strip_prefix(scan_root) {
                    let formatted = local.to_string_lossy().replace('\\', "/");
                    if !formatted.is_empty() {
                        in_scan.push(formatted);
                        before_hashes.push((rel.clone(), abs.clone(), file_sha256_bytes(&abs)));
                    }
                }
            }
            if in_scan.is_empty() {
                continue;
            }
            let mut args = match provider_id.as_str() {
                "biome" => biome_base_args(root, scan_root, true),
                "ruff" => vec!["check".to_owned(), "--fix".to_owned()],
                "eslint" => vec!["--fix".to_owned()],
                _ => unreachable!(),
            };
            args.extend(in_scan);
            let (status, _, stderr_bytes) =
                spawn_bounded_process(scan_root, &path_env, provider_id, &program, &args, &cancel)?;
            if !status.success() && status.code() != Some(1) {
                let code = status.code().unwrap_or(-1);
                let msg = match concise_stderr_hint(&stderr_bytes) {
                    Some(hint) => format!("{provider_id} auto-fix failed (status {code}): {hint}"),
                    None => format!("{provider_id} auto-fix failed with status {code}."),
                };
                return Err(msg);
            }
            ran_provider = true;
            for (rel, abs, prev) in before_hashes {
                let next = file_sha256_bytes(&abs);
                if prev != next {
                    modified_set.insert(rel);
                }
            }
        }
        if ran_provider {
            providers_run.push(provider_id.clone());
        }
    }

    Ok(QualityAutofixResult {
        modified_files: modified_set.into_iter().collect(),
        providers_run,
        warnings,
    })
}

#[tauri::command]
pub(crate) async fn apply_quality_autofix(
    app: tauri::AppHandle,
    request: QualityAutofixRequest,
) -> Result<QualityAutofixResult, IpcError> {
    if request.providers.is_empty()
        || request.providers.len() > 4
        || request.paths.is_empty()
        || request.paths.len() > 150
    {
        return Err(terminal_error(
            "invalid_quality_autofix",
            "Invalid quality auto-fix request.",
            &request.operation_id,
        ));
    }
    let root = validate_root(
        request.schema_version,
        &request.operation_id,
        &request.project_id,
    )?;
    let managed_bin = managed_bin_dir(&app);
    let op = request.operation_id.clone();
    let providers = request.providers;
    let paths = request.paths;
    tokio::task::spawn_blocking(move || {
        run_safe_autofix_blocking(&root, managed_bin.as_deref(), &providers, &paths)
    })
    .await
    .map_err(|_| {
        terminal_error(
            "quality_autofix_failed",
            "Safe auto-fix was interrupted.",
            &op,
        )
    })?
    .map_err(|message| terminal_error("quality_autofix_failed", &message, &op))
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
    let previous = load_latest_completed_baseline(&pool, &root, &request.operation_id).await?;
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
    let allow_build_checks = request.allow_build_checks;
    let scope = match request.scope.as_deref() {
        Some("changes") => "changes".to_owned(),
        _ => "project".to_owned(),
    };
    let root_for_scan = root.clone();
    let project_id_for_events = request.project_id.clone();
    let app_for_events = app.clone();
    let managed_bin = managed_bin_dir(&app);
    let scan = tokio::task::spawn_blocking(move || {
        let started = Instant::now();
        emit_progress(
            &app_for_events,
            QualityProgressEvent {
                operation_id: operation_id.clone(),
                project_id: project_id_for_events.clone(),
                stage: "discovering".to_owned(),
                provider_id: None,
                completed_providers: 0,
                total_providers: 0,
                elapsed_ms: 0,
            },
        );
        let caps = capabilities_with_managed(&root_for_scan, managed_bin.as_deref());
        let before = caps.source_digest.clone();
        let environment_before = environment_digest(
            &root_for_scan,
            &caps.roots,
            managed_bin.as_deref(),
            &caps.providers,
            allow_build_checks,
        );
        let mut warnings = Vec::new();
        if caps.truncated {
            warnings.push("Source discovery reached a limit; coverage is incomplete.".to_owned());
        }
        let runnable: Vec<&Provider> = caps
            .providers
            .iter()
            .filter(|provider| provider.available)
            .collect();
        let mut completed_providers = Vec::new();
        let mut failed_providers = Vec::new();
        let mut cancelled = false;
        let mut finding_limit_hit = false;
        let skip_for_empty_git_changes =
            scope == "changes" && caps.is_git_repo && caps.changed_files.is_empty();
        if skip_for_empty_git_changes {
            warnings.push("No uncommitted Git changes found to analyze.".to_owned());
        } else if scope == "changes" && !caps.is_git_repo {
            warnings.push(
                "Changes scope requires a Git repository; analyzed saved project files.".to_owned(),
            );
        }
        let total_providers = if skip_for_empty_git_changes {
            0
        } else {
            runnable.len()
        };
        let mut findings = Vec::new();
        if !skip_for_empty_git_changes {
            for (idx, provider) in runnable.into_iter().enumerate() {
                if provider.requires_build && !allow_build_checks {
                    warnings.push(format!(
                        "{}: Build-backed check was not approved for this run.",
                        provider.id
                    ));
                    failed_providers.push(provider.id.clone());
                    continue;
                }
                if cancel.load(Ordering::Relaxed) {
                    warnings.push("Analysis cancelled; results are incomplete.".to_owned());
                    cancelled = true;
                    break;
                }
                emit_progress(
                    &app_for_events,
                    QualityProgressEvent {
                        operation_id: operation_id.clone(),
                        project_id: project_id_for_events.clone(),
                        stage: "analyzing".to_owned(),
                        provider_id: Some(provider.id.clone()),
                        completed_providers: idx,
                        total_providers,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                    },
                );
                let exec_ctx = ProviderExecContext {
                    repo_root: &root_for_scan,
                    roots: &caps.roots,
                    managed_bin: managed_bin.as_deref(),
                    scope: &scope,
                    changed_files: &caps.changed_files,
                    cancel: &cancel,
                };
                match run_provider(&exec_ctx, provider) {
                    Ok(items) => {
                        completed_providers.push(provider.id.clone());
                        findings.extend(items);
                    }
                    Err(error) => {
                        failed_providers.push(provider.id.clone());
                        warnings.push(format!("{}: {error}", provider.id));
                    }
                }
                if findings.len() > MAX_FINDINGS {
                    findings.truncate(MAX_FINDINGS);
                    warnings.push("Finding limit reached; results are incomplete.".to_owned());
                    finding_limit_hit = true;
                    break;
                }
            }
        }
        let (after, after_truncated) = source_digest(&root_for_scan);
        let stale_during_scan = before != after || after_truncated;
        if stale_during_scan {
            warnings.push("Saved source changed during analysis; results may be stale.".to_owned());
        }
        let env_pinned = environment_before.is_some()
            && environment_before
                == environment_digest(
                    &root_for_scan,
                    &caps.roots,
                    managed_bin.as_deref(),
                    &caps.providers,
                    allow_build_checks,
                );
        if !env_pinned {
            warnings.push(
                "Analyzer or project configuration could not be pinned; results cannot verify fixes."
                    .to_owned(),
            );
        }
        let completed_langs: HashSet<&str> = caps
            .providers
            .iter()
            .filter(|provider| completed_providers.contains(&provider.id))
            .map(|provider| provider.language.as_str())
            .collect();
        let uncovered_langs: Vec<String> = caps
            .languages
            .iter()
            .filter(|lang| !completed_langs.contains(lang.as_str()))
            .cloned()
            .collect();
        let missing_secondary: Vec<String> = caps
            .providers
            .iter()
            .filter(|provider| !provider.available && completed_langs.contains(provider.language.as_str()))
            .map(|provider| format!("{} ({})", provider.id, provider.role))
            .collect();
        if !caps.languages.is_empty() && !uncovered_langs.is_empty() {
            warnings.push(format!(
                "No analyzer ran for: {}. Uncovered languages are not treated as clean.",
                uncovered_langs.join(", ")
            ));
        } else if !missing_secondary.is_empty() {
            warnings.push(format!(
                "Partial coverage: completed checks ran, missing optional checks: {}.",
                missing_secondary.join(", ")
            ));
        }
        let duration_ms = started.elapsed().as_millis() as u64;
        emit_progress(
            &app_for_events,
            QualityProgressEvent {
                operation_id: operation_id.clone(),
                project_id: project_id_for_events,
                stage: "finalizing".to_owned(),
                provider_id: None,
                completed_providers: total_providers,
                total_providers,
                elapsed_ms: duration_ms,
            },
        );
        let baseline_eligible = !completed_providers.is_empty()
            && failed_providers.is_empty()
            && !caps.truncated
            && !cancelled
            && !finding_limit_hit
            && !stale_during_scan
            && env_pinned;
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
            scope: scope.clone(),
            changed_files: caps.changed_files.clone(),
            duration_ms,
            completed_providers,
            failed_providers,
            baseline_eligible,
        };
        if let Some(previous) = previous.as_ref() {
            compare_runs(&mut run, previous);
        }
        if scope == "changes" && caps.is_git_repo {
            let changed_set: HashSet<&str> = run.changed_files.iter().map(String::as_str).collect();
            run.findings.retain(|finding| {
                changed_set.contains(finding.path.as_str())
                    || finding.change.as_deref() == Some("introduced")
                    || finding
                        .related_locations
                        .iter()
                        .any(|rel| changed_set.contains(rel.path.as_str()))
            });
        }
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
    let root = validate_root(
        request.schema_version,
        &request.operation_id,
        &request.project_id,
    )?;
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
    let root_for_parse = root.clone();
    let run = tokio::task::spawn_blocking(move || {
        let bytes = read_bounded_file(&report)?;
        let (findings, providers) = parse_sarif(&root_for_parse, &bytes)?;
        Ok::<_, String>(QualityRun {
            id: operation_id,
            completed_at: now_ms(),
            status: "partial".to_owned(),
            findings,
            providers,
            warnings: vec!["Imported SARIF coverage and source version are unknown. Imported findings cannot verify resolved issues.".to_owned()],
            source_digest: String::new(),
            environment_digest: None,
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 0,
            completed_providers: Vec::new(),
            failed_providers: Vec::new(),
            baseline_eligible: false,
        })
    }).await.map_err(|_| terminal_error("quality_import_failed", "SARIF import was interrupted.", &request.operation_id))?
        .map_err(|error| terminal_error("quality_import_invalid", &error, &request.operation_id))?;
    let pool = open_domain_database(&app, &database).await?;
    persist_run(&pool, &root, &run, &request.operation_id).await?;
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
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT report_json FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT 25",
    )
    .bind(root.to_string_lossy().as_ref())
    .fetch_all(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_history_failed",
            "Quality history could not be loaded.",
            &request.operation_id,
        )
    })?;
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

#[tauri::command]
pub(crate) async fn list_quality_decisions(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: QualityRequest,
) -> Result<Vec<QualityDecision>, IpcError> {
    let root = validate(&request)?;
    let pool = open_domain_database(&app, &database).await?;
    let rows = sqlx::query(
        "SELECT fingerprint, status, reason, updated_at FROM quality_decisions WHERE project_id = ? ORDER BY updated_at DESC",
    )
    .bind(root.to_string_lossy().as_ref())
    .fetch_all(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_decisions_failed",
            "Finding decisions could not be loaded.",
            &request.operation_id,
        )
    })?;
    Ok(rows
        .into_iter()
        .map(|row| QualityDecision {
            fingerprint: row.get("fingerprint"),
            status: row.get("status"),
            reason: row.get("reason"),
            updated_at: row.get("updated_at"),
        })
        .collect())
}

#[tauri::command]
pub(crate) async fn save_quality_decision(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    request: QualityDecisionRequest,
) -> Result<Vec<QualityDecision>, IpcError> {
    let root = validate_root(
        request.schema_version,
        &request.operation_id,
        &request.project_id,
    )?;
    let fingerprint = request.fingerprint.trim();
    if fingerprint.is_empty() || fingerprint.len() > 128 {
        return Err(terminal_error(
            "invalid_quality_decision",
            "Invalid finding fingerprint.",
            &request.operation_id,
        ));
    }
    let reason = request.reason.trim();
    if reason.len() > 500 {
        return Err(terminal_error(
            "invalid_quality_decision",
            "Decision reason is too long (max 500 characters).",
            &request.operation_id,
        ));
    }
    if !matches!(
        request.status.as_str(),
        "open" | "ignored" | "needs_verification" | "verified_resolved"
    ) {
        return Err(terminal_error(
            "invalid_quality_decision",
            "Invalid finding decision status.",
            &request.operation_id,
        ));
    }
    if request.status == "ignored" && reason.is_empty() {
        return Err(terminal_error(
            "invalid_quality_decision",
            "Ignoring a finding requires an explicit reason.",
            &request.operation_id,
        ));
    }
    let pool = open_domain_database(&app, &database).await?;
    let project_key = root.to_string_lossy().into_owned();
    if request.status == "open" {
        sqlx::query("DELETE FROM quality_decisions WHERE project_id = ? AND fingerprint = ?")
            .bind(&project_key)
            .bind(fingerprint)
            .execute(&pool)
            .await
            .map_err(|_| {
                terminal_error(
                    "quality_decisions_failed",
                    "Finding decision could not be saved.",
                    &request.operation_id,
                )
            })?;
    } else {
        sqlx::query(
            "INSERT INTO quality_decisions (project_id, fingerprint, status, reason, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(project_id, fingerprint) DO UPDATE SET
               status = excluded.status,
               reason = excluded.reason,
               updated_at = excluded.updated_at",
        )
        .bind(&project_key)
        .bind(fingerprint)
        .bind(&request.status)
        .bind(reason)
        .bind(now_ms())
        .execute(&pool)
        .await
        .map_err(|_| {
            terminal_error(
                "quality_decisions_failed",
                "Finding decision could not be saved.",
                &request.operation_id,
            )
        })?;
    }
    list_quality_decisions(
        app,
        database,
        QualityRequest {
            schema_version: request.schema_version,
            operation_id: request.operation_id,
            project_id: request.project_id,
            allow_build_checks: false,
            scope: None,
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn prune_quality_history(
    app: tauri::AppHandle,
    database: tauri::State<'_, DomainDatabase>,
    jobs: tauri::State<'_, QualityJobs>,
    request: QualityPruneRequest,
) -> Result<Vec<QualityRun>, IpcError> {
    let root = validate_root(
        request.schema_version,
        &request.operation_id,
        &request.project_id,
    )?;
    if let Ok(active) = jobs.0.lock() {
        if let Some((project, _)) = active.as_ref() {
            if project == &root {
                return Err(terminal_error(
                    "quality_busy",
                    "Wait for the active analysis to finish before pruning history.",
                    &request.operation_id,
                ));
            }
        }
    }
    let keep = request.keep_count.clamp(1, 25) as i64;
    let pool = open_domain_database(&app, &database).await?;
    let project_key = root.to_string_lossy().into_owned();
    sqlx::query(
        "DELETE FROM quality_runs WHERE project_id = ? AND id NOT IN (SELECT id FROM quality_runs WHERE project_id = ? ORDER BY completed_at DESC LIMIT ?)",
    )
    .bind(&project_key)
    .bind(&project_key)
    .bind(keep)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "quality_store_failed",
            "Quality history could not be pruned.",
            &request.operation_id,
        )
    })?;
    list_quality_scans(
        app,
        database,
        QualityRequest {
            schema_version: request.schema_version,
            operation_id: request.operation_id,
            project_id: request.project_id,
            allow_build_checks: false,
            scope: None,
        },
    )
    .await
}

fn download_pinned_tool(
    url: &str,
    target: &Path,
    max_bytes: u64,
    expected_bytes: Option<u64>,
    expected_sha256: &str,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<(), String> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|_| "Could not create download staging file".to_owned())?;
    let mut cmd = Command::new("/usr/bin/curl");
    cmd.arg("-q")
        .args([
            "--fail",
            "--location",
            "--silent",
            "--show-error",
            "--retry",
            "2",
            "--retry-delay",
            "2",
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
            "900",
            "--",
            url,
        ])
        .env_clear()
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
        "NO_PROXY",
        "no_proxy",
    ] {
        if let Some(val) = std::env::var_os(key) {
            cmd.env(key, val);
        }
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| "HTTPS downloader could not start".to_owned())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or("HTTPS download stream unavailable")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("HTTPS error stream unavailable")?;
    let stderr_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.take(8 * 1024).read_to_end(&mut bytes).map(|_| bytes)
    });
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut last_emit = Instant::now();
    on_progress(0, expected_bytes);
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = stdout
            .read(&mut buffer)
            .map_err(|_| "HTTPS response could not be read".to_owned())?;
        if read == 0 {
            break;
        }
        total = total.saturating_add(read as u64);
        if total > max_bytes {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stderr_reader.join();
            return Err("Downloaded tool exceeded allowed size".to_owned());
        }
        hasher.update(&buffer[..read]);
        file.write_all(&buffer[..read])
            .map_err(|_| "Downloaded tool could not be written".to_owned())?;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            on_progress(total, expected_bytes);
            last_emit = Instant::now();
        }
    }
    on_progress(total, expected_bytes.or(Some(total)));
    file.flush()
        .map_err(|_| "Downloaded tool could not be finalized".to_owned())?;
    drop(file);
    let status = child
        .wait()
        .map_err(|_| "HTTPS downloader did not complete".to_owned())?;
    let stderr_bytes = stderr_reader
        .join()
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    if !status.success() {
        return Err(match concise_stderr_hint(&stderr_bytes) {
            Some(hint) => format!("Pinned quality tool download failed: {hint}"),
            None => format!(
                "Pinned quality tool download failed (curl status {})",
                status.code().unwrap_or(-1)
            ),
        });
    }
    let digest = format!("{:x}", hasher.finalize());
    if digest != expected_sha256 {
        return Err("Downloaded quality tool checksum verification failed".to_owned());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn install_quality_tools(
    app: tauri::AppHandle,
    request: QualityInstallRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || request.providers.is_empty()
        || request.providers.len() > 4
    {
        return Err(terminal_error(
            "invalid_quality_install",
            "Invalid quality tool setup request.",
            &request.operation_id,
        ));
    }
    let Some(bin_dir) = managed_bin_dir(&app) else {
        return Err(terminal_error(
            "quality_install_failed",
            "App data directory is unavailable.",
            &request.operation_id,
        ));
    };
    let providers = request.providers;
    let op = request.operation_id.clone();
    let app_handle = app.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        fs::create_dir_all(&bin_dir)
            .map_err(|_| "Could not create quality tool directory".to_owned())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&bin_dir, fs::Permissions::from_mode(0o700));
        }
        let total_providers = providers.len();
        let emit_install = |provider_id: &str,
                            stage: &str,
                            provider_index: usize,
                            bytes_downloaded: u64,
                            total_bytes: Option<u64>| {
            let _ = app_handle.emit(
                QUALITY_INSTALL_PROGRESS_EVENT,
                QualityInstallProgressEvent {
                    operation_id: op.clone(),
                    provider_id: provider_id.to_owned(),
                    stage: stage.to_owned(),
                    provider_index,
                    total_providers,
                    bytes_downloaded,
                    total_bytes,
                },
            );
        };
        for (provider_index, id) in providers.iter().enumerate() {
            let Some((_, url, sha256, max_bytes)) = managed_metadata(id) else {
                return Err(format!("Unsupported managed quality tool: {id}"));
            };
            let dest = bin_dir.join(id);
            let partial = bin_dir.join(format!("{id}-{}.partial", crypto_operation_id()));
            let _guard = TempPathGuard(partial.clone());
            download_pinned_tool(
                url,
                &partial,
                max_bytes + 4096,
                Some(max_bytes),
                sha256,
                |downloaded, total| {
                    emit_install(id, "downloading", provider_index, downloaded, total);
                },
            )?;
            if id == "ruff" {
                emit_install(id, "extracting", provider_index, max_bytes, None);
                let staging = bin_dir.join(format!("ruff-stage-{}", crypto_operation_id()));
                fs::create_dir_all(&staging)
                    .map_err(|_| "Could not create extraction staging directory".to_owned())?;
                let _stage_guard = TempPathGuard(staging.clone());
                let status = Command::new("/usr/bin/tar")
                    .args(["-xzf"])
                    .arg(&partial)
                    .args(["-C"])
                    .arg(&staging)
                    .args(["ruff-aarch64-apple-darwin/ruff"])
                    .env_clear()
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map_err(|_| "Could not extract Ruff archive".to_owned())?;
                if !status.success() {
                    return Err("Ruff archive extraction failed".to_owned());
                }
                emit_install(id, "finalizing", provider_index, max_bytes, None);
                let extracted = staging.join("ruff-aarch64-apple-darwin").join("ruff");
                fs::rename(&extracted, &dest)
                    .map_err(|_| "Could not install extracted Ruff binary".to_owned())?;
            } else {
                emit_install(id, "finalizing", provider_index, max_bytes, Some(max_bytes));
                fs::rename(&partial, &dest)
                    .map_err(|_| format!("Could not finalize installed {id} binary"))?;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&dest, fs::Permissions::from_mode(0o700))
                    .map_err(|_| format!("Could not set executable permissions on {id}"))?;
            }
            emit_install(
                id,
                "completed",
                provider_index + 1,
                max_bytes,
                Some(max_bytes),
            );
        }
        Ok(())
    })
    .await
    .map_err(|_| {
        terminal_error(
            "quality_install_failed",
            "Quality tool setup was interrupted.",
            &request.operation_id,
        )
    })?
    .map_err(|message| terminal_error("quality_install_failed", &message, &request.operation_id))
}

#[tauri::command]
pub(crate) async fn remove_quality_tools(
    app: tauri::AppHandle,
    request: QualityInstallRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || request.providers.is_empty()
        || request.providers.len() > 4
    {
        return Err(terminal_error(
            "invalid_quality_remove",
            "Invalid quality tool cleanup request.",
            &request.operation_id,
        ));
    }
    let Some(bin_dir) = managed_bin_dir(&app) else {
        return Ok(());
    };
    for id in request.providers {
        if managed_metadata(&id).is_none() {
            return Err(terminal_error(
                "invalid_quality_remove",
                "Unsupported managed quality tool.",
                &request.operation_id,
            ));
        }
        let dest = bin_dir.join(&id);
        if dest.is_file() {
            fs::remove_file(&dest).map_err(|_| {
                terminal_error(
                    "quality_remove_failed",
                    "Could not remove managed quality binary.",
                    &request.operation_id,
                )
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "laplace-quality-{label}-{}-{}",
            std::process::id(),
            crypto_operation_id()
        ));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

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
        let root = test_dir("fixture");
        fs::write(root.join("sample.py"), "print('test')\n").unwrap();
        let report = format!(
            r#"[{{"filename":"{}","code":"F401","message":"unused import","location":{{"row":1}}}}]"#,
            root.join("sample.py").display()
        );
        let findings = parse_report(&root, "ruff", report.as_bytes()).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].path, "sample.py");
        assert!(!findings[0].fingerprint.is_empty());
        let escaped =
            br#"[{"filename":"../escape.py","code":"X","message":"bad","location":{"row":1}}]"#;
        assert!(parse_report(&root, "ruff", escaped).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn php_and_ruby_reports_preserve_findings_without_source_text() {
        let root = test_dir("adapters");
        fs::write(root.join("a.php"), "<?php\n").unwrap();
        fs::write(root.join("b.rb"), "x = 1\n").unwrap();
        let php = br#"{"files":{"a.php":{"messages":[{"message":"Type mismatch","line":1,"identifier":"type.error"}]}},"errors":[]}"#;
        let ruby = br#"{"files":[{"path":"b.rb","offenses":[{"message":"Unexpected assignment","cop_name":"Lint/Syntax","severity":"error","location":{"start_line":1}}]}]}"#;
        let php_findings = parse_report(&root, "phpstan", php).unwrap();
        assert_eq!(php_findings.len(), 1);
        assert_eq!(php_findings[0].rule, "type.error");
        assert_eq!(php_findings[0].category, "type");
        let ruby_findings = parse_report(&root, "rubocop", ruby).unwrap();
        assert_eq!(ruby_findings.len(), 1);
        assert_eq!(ruby_findings[0].priority, "error");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn pmd_and_swiftlint_reports_reject_processing_errors_and_unsafe_paths() {
        let root = test_dir("pmd");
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
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn staticcheck_accepts_newline_delimited_findings() {
        let root = test_dir("go");
        fs::write(root.join("main.go"), "package main\n").unwrap();
        let report = b"{\"code\":\"SA4006\",\"severity\":\"error\",\"location\":{\"file\":\"main.go\",\"line\":1},\"message\":\"Unused value\"}\n";
        let findings = parse_report(&root, "staticcheck", report).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].rule, "SA4006");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn comparison_requires_complete_matching_configuration() {
        let original = make_finding(
            "ruff",
            "F401".to_owned(),
            "unused import".to_owned(),
            "a.py".to_owned(),
            1,
            "warning",
        );
        let provider = Provider {
            id: "ruff".to_owned(),
            language: "Python".to_owned(),
            available: true,
            description: String::new(),
            role: "lint".to_owned(),
            requires_build: false,
            install_hint: String::new(),
            installable: false,
            managed_version: None,
            download_bytes: None,
            managed_installed: false,
            tested_version: None,
            installed_version: None,
            version_compatible: None,
            resolved_path: None,
        };
        let previous = QualityRun {
            id: "baseline".to_owned(),
            completed_at: 1,
            status: "completed".to_owned(),
            findings: vec![original],
            providers: vec![provider.clone()],
            warnings: Vec::new(),
            source_digest: "old".to_owned(),
            environment_digest: Some("rules-a".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 10,
            completed_providers: vec!["ruff".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        let mut next = QualityRun {
            id: "candidate".to_owned(),
            completed_at: 2,
            status: "completed".to_owned(),
            findings: Vec::new(),
            providers: vec![provider],
            warnings: Vec::new(),
            source_digest: "new".to_owned(),
            environment_digest: Some("rules-b".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 10,
            completed_providers: vec!["ruff".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 0);
        assert!(next.compared_to.is_none());
        next.environment_digest = previous.environment_digest.clone();
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 1);
        assert_eq!(next.compared_to.as_deref(), Some("baseline"));
        next.status = "partial".to_owned();
        next.baseline_eligible = false;
        next.failed_providers = vec!["ruff".to_owned()];
        next.compared_to = None;
        next.resolved_count = 0;
        compare_runs(&mut next, &previous);
        assert_eq!(next.resolved_count, 0);
    }

    #[test]
    fn comparison_matches_shifted_lines_without_double_counting() {
        let finding = make_finding(
            "ruff",
            "F401".to_owned(),
            "unused import".to_owned(),
            "a.py".to_owned(),
            1,
            "warning",
        );
        let provider = Provider {
            id: "ruff".to_owned(),
            language: "Python".to_owned(),
            available: true,
            description: String::new(),
            role: "lint".to_owned(),
            requires_build: false,
            install_hint: String::new(),
            installable: false,
            managed_version: None,
            download_bytes: None,
            managed_installed: false,
            tested_version: None,
            installed_version: None,
            version_compatible: None,
            resolved_path: None,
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
            providers: vec![provider.clone()],
            warnings: Vec::new(),
            source_digest: "old".to_owned(),
            environment_digest: Some("same".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 10,
            completed_providers: vec!["ruff".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        let mut candidate = QualityRun {
            id: "b".to_owned(),
            completed_at: 2,
            status: "completed".to_owned(),
            findings: vec![Finding { line: 5, ..finding }],
            providers: vec![provider],
            warnings: Vec::new(),
            source_digest: "new".to_owned(),
            environment_digest: Some("same".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 10,
            completed_providers: vec!["ruff".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        compare_runs(&mut candidate, &previous);
        assert_eq!(candidate.resolved_count, 1);
        assert_eq!(candidate.introduced_count, 0);
        assert_eq!(candidate.findings[0].change.as_deref(), Some("existing"));
    }

    #[test]
    fn sarif_import_keeps_local_issues_but_rejects_remote_locations() {
        let root = test_dir("sarif");
        fs::write(root.join("src.rs"), "fn main() {}\n").unwrap();
        let report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Clippy"}},"invocations":[{"executionSuccessful":true}],"results":[{"ruleId":"clippy::needless_return","level":"warning","message":{"text":"Needless return"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src.rs"},"region":{"startLine":1}}}]}]}]}"#;
        let (findings, providers) = parse_sarif(&root, report).unwrap();
        assert_eq!(findings[0].rule, "clippy::needless_return");
        assert_eq!(providers[0].id, "Clippy");
        let unsafe_report = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"results":[{"message":{"text":"outside"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"https://host/file.rs"},"region":{"startLine":1}}}]}]}]}"#;
        assert!(parse_sarif(&root, unsafe_report).is_err());
        let failed_tool = br#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Tool"}},"invocations":[{"executionSuccessful":false}],"results":[]}]}"#;
        assert!(parse_sarif(&root, failed_tool).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn dart_machine_report_is_bounded_and_rejects_non_diagnostics() {
        let root = test_dir("dart");
        fs::write(root.join("main.dart"), "void main() {}\n").unwrap();
        let machine = b"ERROR|COMPILE_TIME_ERROR|UNDEFINED_IDENTIFIER|main.dart|1|1|4|Undefined name 'value'.\n";
        let findings = parse_report(&root, "dart", machine).unwrap();
        assert_eq!(findings[0].rule, "UNDEFINED_IDENTIFIER");
        assert_eq!(findings[0].priority, "error");
        assert_eq!(findings[0].category, "type");
        assert!(parse_report(&root, "dart", b"No issues found!\n").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn cargo_clippy_parses_primary_local_diagnostics_and_skips_notes() {
        let root = test_dir("cargo");
        fs::write(root.join("lib.rs"), "pub fn f() {}\n").unwrap();
        let output = b"{\"reason\":\"compiler-message\",\"message\":{\"code\":{\"code\":\"clippy::dead_code\"},\"level\":\"warning\",\"message\":\"function is never used\",\"spans\":[{\"file_name\":\"lib.rs\",\"line_start\":1,\"line_end\":1,\"column_start\":8,\"is_primary\":true}]}}\n{\"reason\":\"build-finished\",\"success\":true}\n";
        let findings = parse_report(&root, "cargo", output).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].rule, "clippy::dead_code");
        assert_eq!(findings[0].column, Some(8));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn cppcheck_and_jscpd_parsers_validate_paths_and_capture_duplicates() {
        let root = test_dir("cpp-dup");
        fs::write(root.join("main.cpp"), "int main() { return 0; }\n").unwrap();
        fs::write(root.join("a.ts"), "export const a = 1;\n").unwrap();
        fs::write(root.join("b.ts"), "export const b = 1;\n").unwrap();

        let xml = br#"<?xml version="1.0" encoding="UTF-8"?><results version="2"><errors><error id="nullPointer" severity="error" msg="Null pointer dereference"><location file="main.cpp" line="1" column="5"/></error></errors></results>"#;
        let cpp = parse_report(&root, "cppcheck", xml).unwrap();
        assert_eq!(cpp.len(), 1);
        assert_eq!(cpp[0].priority, "error");
        assert_eq!(cpp[0].column, Some(5));
        assert!(parse_report(&root, "cppcheck", b"<!DOCTYPE foo><results/>").is_err());

        let jscpd = br#"{"duplicates":[{"lines":12,"firstFile":{"name":"a.ts","startLoc":{"line":1},"endLoc":{"line":12}},"secondFile":{"name":"b.ts","startLoc":{"line":4}}}]}"#;
        let dups = parse_report(&root, "jscpd", jscpd).unwrap();
        assert_eq!(dups.len(), 1);
        assert_eq!(dups[0].category, "duplication");
        assert_eq!(dups[0].related_locations.len(), 1);
        assert_eq!(dups[0].related_locations[0].path, "b.ts");
        assert_eq!(dups[0].related_locations[0].line, 4);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn biome_report_maps_diagnostics_and_line_numbers() {
        let root = test_dir("biome");
        fs::write(root.join("app.ts"), "const x = 1;\nconst y = x;\n").unwrap();
        let v1_json = br#"{"diagnostics":[{"category":"lint/correctness/noUnusedVariables","severity":"error","description":"This variable is unused.","location":{"path":{"file":"app.ts"},"span":[13,14]}}]}"#;
        let v1_findings = parse_report(&root, "biome", v1_json).unwrap();
        assert_eq!(v1_findings.len(), 1);
        assert_eq!(v1_findings[0].line, 2);
        assert_eq!(v1_findings[0].priority, "error");

        let v2_json = br#"{"diagnostics":[{"category":"lint/correctness/noUnusedVariables","severity":"warning","message":"This variable is unused.","location":{"path":"app.ts","start":{"line":2,"column":7},"end":{"line":2,"column":8}}},{"severity":"information","message":"ignored info","location":{"path":"app.ts"}}]}"#;
        let v2_findings = parse_report(&root, "biome", v2_json).unwrap();
        assert_eq!(v2_findings.len(), 1);
        assert_eq!(v2_findings[0].line, 2);
        assert_eq!(v2_findings[0].column, Some(7));
        assert_eq!(v2_findings[0].end_line, Some(2));
        assert_eq!(v2_findings[0].priority, "warning");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn tsc_parser_and_solution_tsconfig_work_without_bin_symlinks() {
        let root = test_dir("tsc");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/typescript/bin")).unwrap();
        fs::write(root.join("src/app.ts"), "const x: number = 'bad';\n").unwrap();
        fs::write(
            root.join("node_modules/typescript/bin/tsc"),
            "#!/usr/bin/env node\n",
        )
        .unwrap();
        fs::write(
            root.join("tsconfig.json"),
            r#"{"files":[],"references":[{"path":"./tsconfig.app.json"}]}"#,
        )
        .unwrap();
        fs::write(root.join("tsconfig.app.json"), "{}").unwrap();

        let targets = tsconfig_targets(&root);
        assert_eq!(targets, vec![Some("tsconfig.app.json".to_owned())]);

        let caps = capabilities(&root);
        let tsc = caps.providers.iter().find(|p| p.id == "tsc").unwrap();
        assert!(tsc.available);

        let diag =
            b"src/app.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.\n";
        let findings = parse_report(&root, "tsc", diag).unwrap();
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].rule, "TS2322");
        assert_eq!(findings[0].category, "type");
        assert_eq!(findings[0].column, Some(7));
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn baseline_query_matches_migrated_schema_and_picks_latest_completed() {
        let dir = test_dir("db");
        let db_path = dir.join("laplace.sqlite3");
        let options = SqliteConnectOptions::new()
            .filename(&db_path)
            .create_if_missing(true)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        MIGRATOR.run(&pool).await.unwrap();

        let make_run = |id: &str, status: &str, completed_at: i64| QualityRun {
            id: id.to_owned(),
            completed_at,
            status: status.to_owned(),
            findings: Vec::new(),
            providers: Vec::new(),
            warnings: Vec::new(),
            source_digest: "d".to_owned(),
            environment_digest: None,
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 1,
            completed_providers: Vec::new(),
            failed_providers: Vec::new(),
            baseline_eligible: false,
        };

        persist_run(&pool, &dir, &make_run("r-old", "completed", 10), "op1")
            .await
            .unwrap();
        persist_run(&pool, &dir, &make_run("r-partial", "partial", 20), "op2")
            .await
            .unwrap();
        let mut role_partial = make_run("r-tsc", "partial", 30);
        role_partial.completed_providers = vec!["tsc".to_owned()];
        role_partial.baseline_eligible = true;
        persist_run(&pool, &dir, &role_partial, "op3")
            .await
            .unwrap();
        let mut changes_run = make_run("r-chg", "completed", 40);
        changes_run.scope = "changes".to_owned();
        changes_run.completed_providers = vec!["tsc".to_owned()];
        changes_run.baseline_eligible = true;
        persist_run(&pool, &dir, &changes_run, "op4").await.unwrap();

        let baseline = load_latest_completed_baseline(&pool, &dir, "op5")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(baseline.id, "r-tsc");

        pool.close().await;
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn changes_comparison_does_not_mark_untouched_files_resolved() {
        let provider = Provider {
            id: "tsc".to_owned(),
            language: "JavaScript / TypeScript".to_owned(),
            available: true,
            description: String::new(),
            role: "type".to_owned(),
            requires_build: false,
            install_hint: String::new(),
            installable: false,
            managed_version: None,
            download_bytes: None,
            managed_installed: false,
            tested_version: None,
            installed_version: None,
            version_compatible: None,
            resolved_path: None,
        };
        let untouched = make_finding(
            "tsc",
            "TS2322".to_owned(),
            "old bug".to_owned(),
            "untouched.ts".to_owned(),
            4,
            "error",
        );
        let touched = make_finding(
            "tsc",
            "TS2322".to_owned(),
            "fixed bug".to_owned(),
            "edited.ts".to_owned(),
            9,
            "error",
        );
        let previous = QualityRun {
            id: "base".to_owned(),
            completed_at: 1,
            status: "partial".to_owned(),
            findings: vec![untouched, touched],
            providers: vec![provider.clone()],
            warnings: vec!["Partial coverage".to_owned()],
            source_digest: "a".to_owned(),
            environment_digest: Some("env".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "project".to_owned(),
            changed_files: Vec::new(),
            duration_ms: 10,
            completed_providers: vec!["tsc".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        let new_issue = make_finding(
            "tsc",
            "TS2345".to_owned(),
            "new arg err".to_owned(),
            "edited.ts".to_owned(),
            12,
            "error",
        );
        let mut candidate = QualityRun {
            id: "cand".to_owned(),
            completed_at: 2,
            status: "partial".to_owned(),
            findings: vec![new_issue],
            providers: vec![provider],
            warnings: vec!["Partial coverage".to_owned()],
            source_digest: "b".to_owned(),
            environment_digest: Some("env".to_owned()),
            compared_to: None,
            resolved_count: 0,
            introduced_count: 0,
            scope: "changes".to_owned(),
            changed_files: vec!["edited.ts".to_owned()],
            duration_ms: 10,
            completed_providers: vec!["tsc".to_owned()],
            failed_providers: Vec::new(),
            baseline_eligible: true,
        };
        compare_runs(&mut candidate, &previous);
        assert_eq!(candidate.resolved_count, 1);
        assert_eq!(candidate.introduced_count, 1);
        assert_eq!(candidate.findings[0].change.as_deref(), Some("introduced"));
    }

    #[test]
    fn provider_targets_subproject_roots_and_extracts_stderr_hint() {
        let root = test_dir("subroots");
        fs::create_dir_all(root.join("apps/web")).unwrap();
        fs::write(root.join("apps/web/tsconfig.json"), "{}").unwrap();
        let targets = provider_target_roots(&root, &["apps/web".to_owned()], "tsc");
        assert_eq!(targets, vec![root.join("apps/web")]);
        assert_eq!(
            concise_stderr_hint(b"\n   error: invalid biome.json line 2\nmore details"),
            Some("error: invalid biome.json line 2".to_owned())
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn autofix_rejects_unsupported_providers_and_traversal_paths() {
        let root = test_dir("autofix-guards");
        fs::write(root.join("app.ts"), "const x = 1;\n").unwrap();
        let bad_provider =
            run_safe_autofix_blocking(&root, None, &["tsc".to_owned()], &["app.ts".to_owned()]);
        assert!(bad_provider.is_err());

        let bad_path = run_safe_autofix_blocking(
            &root,
            None,
            &["biome".to_owned()],
            &["../secret.ts".to_owned()],
        );
        assert!(bad_path.is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn autofix_executes_safe_stub_and_tracks_modified_files() {
        let root = test_dir("autofix-exec");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("dirty.py"), "import os\nx = 1\n").unwrap();
        let stub = root.join("bin").join("ruff");
        fs::write(&stub, "#!/bin/sh\necho 'fixed' > dirty.py\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&stub, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let result =
            run_safe_autofix_blocking(&root, None, &["ruff".to_owned()], &["dirty.py".to_owned()])
                .unwrap();
        assert_eq!(result.providers_run, vec!["ruff".to_owned()]);
        assert_eq!(result.modified_files, vec!["dirty.py".to_owned()]);
        assert_eq!(
            fs::read_to_string(root.join("dirty.py")).unwrap(),
            "fixed\n"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn version_pinning_and_full_catalog_discovery_work() {
        assert_eq!(
            extract_semver_token("Biome version 2.6.9"),
            Some("2.6.9".to_owned())
        );
        assert_eq!(
            extract_semver_token("staticcheck 2025.1.1 (0.6.1)"),
            Some("2025.1.1".to_owned())
        );
        assert!(is_version_compatible("biome", "2.6.9"));
        assert!(!is_version_compatible("biome", "3.0.0"));
        assert!(is_version_compatible("eslint", "9.22.0"));
        assert!(!is_version_compatible("eslint", "10.0.0"));

        let root = test_dir("pinned-catalog");
        fs::create_dir_all(root.join("node_modules/@biomejs/biome")).unwrap();
        fs::create_dir_all(root.join("node_modules/.bin")).unwrap();
        fs::write(root.join("index.ts"), "export const ok = 1;\n").unwrap();
        fs::write(
            root.join("node_modules/@biomejs/biome/package.json"),
            r#"{"name":"@biomejs/biome","version":"3.0.0"}"#,
        )
        .unwrap();
        fs::write(root.join("node_modules/.bin/biome"), "#!/bin/sh\n").unwrap();

        let caps = capabilities(&root);
        assert_eq!(caps.catalog.len(), provider_catalog().len());
        let biome = caps.providers.iter().find(|p| p.id == "biome").unwrap();
        assert_eq!(biome.installed_version.as_deref(), Some("3.0.0"));
        assert_eq!(biome.version_compatible, Some(false));
        assert_eq!(biome.tested_version.as_deref(), Some("2.x"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn knip_report_maps_unused_files_exports_dependencies_and_rejects_traversal() {
        let root = test_dir("knip-parse");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/unused.ts"), "export const dead = 1;\n").unwrap();
        fs::write(root.join("src/api.ts"), "export const unusedHelper = 2;\n").unwrap();
        fs::write(root.join("package.json"), "{}\n").unwrap();

        let report = br#"{
            "files": ["src/unused.ts"],
            "issues": [
                {
                    "file": "src/api.ts",
                    "exports": [{"name": "unusedHelper", "line": 1, "col": 14}],
                    "unlisted": [{"name": "zod", "line": 3, "col": 1}]
                },
                {
                    "file": "package.json",
                    "dependencies": [{"name": "lodash", "line": 5, "col": 5}]
                }
            ]
        }"#;
        let findings = parse_knip_json(&root, report).unwrap();
        assert_eq!(findings.len(), 4);
        assert_eq!(findings[0].rule, "knip/unused-file");
        assert_eq!(findings[0].category, "maintainability");
        assert_eq!(findings[1].rule, "knip/unused-export");
        assert_eq!(findings[2].rule, "knip/unlisted-dependency");
        assert_eq!(findings[3].rule, "knip/unused-dependency");

        let bad_report = br#"{"files": ["../escape.ts"], "issues": []}"#;
        assert!(parse_knip_json(&root, bad_report).is_err());
        let _ = fs::remove_dir_all(root);
    }
}
