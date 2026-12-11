use super::*;

pub(crate) static ROOK_DEV_SETTINGS_LOCK: Mutex<()> = Mutex::new(());

#[cfg(any(debug_assertions, test))]
pub(crate) fn write_rook_build_hmr_guard_at(
    marker_path: &Path,
    workspace_root: &Path,
    active: bool,
    timestamp_ms: i64,
) {
    let payload = if active {
        serde_json::json!({
            "workspacePath": workspace_root.to_string_lossy(),
            "active": true,
            "updatedAtMs": timestamp_ms,
        })
    } else {
        serde_json::json!({
            "workspacePath": workspace_root.to_string_lossy(),
            "active": false,
            "endedAtMs": timestamp_ms,
        })
    };
    if let Ok(bytes) = serde_json::to_vec(&payload) {
        let _ = fs::write(marker_path, bytes);
    }
}

#[cfg(debug_assertions)]
pub(crate) fn write_dev_rook_build_hmr_guard(workspace_root: &Path, active: bool) {
    let marker_path = std::env::temp_dir().join("laplace-dev-rook-build.json");
    write_rook_build_hmr_guard_at(&marker_path, workspace_root, active, now_ms());
}

#[cfg(not(debug_assertions))]
pub(crate) fn write_dev_rook_build_hmr_guard(_workspace_root: &Path, _active: bool) {}

pub(crate) struct DevHmrGuard {
    workspace_root: PathBuf,
}

impl DevHmrGuard {
    pub(crate) fn acquire(workspace_root: &Path) -> Self {
        write_dev_rook_build_hmr_guard(workspace_root, true);
        Self {
            workspace_root: workspace_root.to_path_buf(),
        }
    }
}

impl Drop for DevHmrGuard {
    fn drop(&mut self) {
        write_dev_rook_build_hmr_guard(&self.workspace_root, false);
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RookMode {
    Ask,
    Build,
}

impl RookMode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Build => "build",
        }
    }
}

#[derive(Default)]
pub(crate) struct RookProcesses(pub(crate) Mutex<HashMap<String, Arc<Mutex<RookProcess>>>>);

pub(crate) fn ephemeral_rook_session_dir(session_id: &str) -> PathBuf {
    std::env::temp_dir().join(format!("laplace-rook-ephemeral-{session_id}"))
}

pub(crate) fn isolated_rook_review_dir(session_id: &str) -> PathBuf {
    std::env::temp_dir().join(format!("laplace-rook-security-{session_id}"))
}

pub(crate) fn cleanup_ephemeral_rook_session_dir(dir: &Path) {
    let _ = fs::remove_dir_all(dir);
}

pub(crate) struct RookProcess {
    pub(crate) child: std::process::Child,
    pub(crate) stdin: Arc<Mutex<std::process::ChildStdin>>,
    pub(crate) pending: Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<serde_json::Value>>>>,
    pub(crate) next_request: Arc<AtomicU64>,
    pub(crate) pending_auth_logins: HashSet<String>,
    /// Directory the session runs in: the project root, or its worktree in worktree mode.
    pub(crate) workspace_path: PathBuf,
    /// Canonical project root, shared by a project's direct and worktree sessions.
    pub(crate) project_root: PathBuf,
    pub(crate) session_storage: bool,
    pub(crate) ephemeral_session_dir: Option<PathBuf>,
    pub(crate) isolated_review_dir: Option<PathBuf>,
    pub(crate) isolated_review: bool,
    pub(crate) mode: RookMode,
    pub(crate) active_run: Arc<AtomicBool>,
    /// Prompt request IDs awaiting a response; `true` marks steer/follow-up.
    pub(crate) prompt_requests: Arc<Mutex<HashMap<u64, bool>>>,
    #[allow(dead_code)]
    pub(crate) stderr_buffer: Arc<Mutex<Vec<u8>>>,
}

impl RookProcess {
    /// Build sessions in a project's root and in its worktrees both belong to the project.
    pub(crate) fn is_build_for_project(&self, project_root: &Path) -> bool {
        self.mode == RookMode::Build && self.project_root == project_root
    }
}

impl Drop for RookProcesses {
    fn drop(&mut self) {
        if let Ok(processes) = self.0.get_mut() {
            for process in processes.values() {
                if let Ok(mut process) = process.lock() {
                    if let Ok(mut pending) = process.pending.lock() {
                        pending.clear();
                    }
                    if process.mode == RookMode::Build && process.active_run.load(Ordering::SeqCst)
                    {
                        write_dev_rook_build_hmr_guard(&process.workspace_path, false);
                    }
                    let _ = process.child.kill();
                    if let Some(dir) = process.ephemeral_session_dir.take() {
                        cleanup_ephemeral_rook_session_dir(&dir);
                    }
                    if let Some(dir) = process.isolated_review_dir.take() {
                        cleanup_ephemeral_rook_session_dir(&dir);
                    }
                }
            }
        }
    }
}

impl RookProcesses {
    pub(crate) fn stop(&self, session_id: &str, operation_id: &str) -> Result<(), IpcError> {
        let child = self
            .0
            .lock()
            .map_err(|_| {
                terminal_error(
                    "rook_busy",
                    "Rook sessions are temporarily unavailable.",
                    operation_id,
                )
            })?
            .remove(session_id);
        if let Some(child) = child {
            let mut process = child.lock().map_err(|_| {
                terminal_error(
                    "rook_busy",
                    "Rook session shutdown is temporarily unavailable.",
                    operation_id,
                )
            })?;
            if let Ok(mut stdin) = process.stdin.lock() {
                let _ = writeln!(
                    stdin,
                    "{}",
                    serde_json::json!({"jsonrpc":"2.0","id":99,"method":"shutdown"})
                );
            }
            if let Ok(mut pending) = process.pending.lock() {
                pending.clear();
            }
            process.active_run.store(false, Ordering::SeqCst);
            if process.mode == RookMode::Build {
                write_dev_rook_build_hmr_guard(&process.workspace_path, false);
            }
            let _ = process.child.kill();
            if let Some(dir) = process.ephemeral_session_dir.take() {
                cleanup_ephemeral_rook_session_dir(&dir);
            }
            if let Some(dir) = process.isolated_review_dir.take() {
                cleanup_ephemeral_rook_session_dir(&dir);
            }
        }
        Ok(())
    }

    pub(crate) fn has_active_build(&self, workspace_root: &Path) -> bool {
        let Ok(processes) = self.0.lock() else {
            return false;
        };
        processes.values().any(|entry| {
            entry
                .lock()
                .map(|process| {
                    process.mode == RookMode::Build
                        && process.workspace_path == workspace_root
                        && process.active_run.load(Ordering::SeqCst)
                })
                .unwrap_or(false)
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookDevSettingsRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) checkout_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookDevSettings {
    pub(crate) enabled: bool,
    pub(crate) checkout_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) workspace_id: String,
    #[serde(default)]
    pub(crate) worktree_path: Option<String>,
    #[serde(default)]
    pub(crate) ephemeral: bool,
    #[serde(default)]
    pub(crate) isolated_review: bool,
    #[serde(default)]
    pub(crate) single_shot: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookInitResponse {
    pub(crate) session_id: String,
    pub(crate) active_session_id: String,
    pub(crate) sessions: serde_json::Value,
    pub(crate) messages: serde_json::Value,
    pub(crate) host_session_storage: bool,
    pub(crate) mode: RookMode,
    #[serde(default)]
    pub(crate) sandbox: Option<serde_json::Value>,
    #[serde(default)]
    pub(crate) context_usage: Option<serde_json::Value>,
    pub(crate) workspace_id: String,
    pub(crate) rook_version: String,
    pub(crate) capabilities: serde_json::Value,
    #[serde(default)]
    pub(crate) providers: Vec<RookProviderInfo>,
    #[serde(default)]
    pub(crate) current_model: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookProviderInfo {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) configured: bool,
    pub(crate) source: String,
    #[serde(default)]
    pub(crate) endpoint: Option<String>,
    #[serde(default)]
    pub(crate) auth_methods: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookPromptRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) context: Option<String>,
    #[serde(default)]
    pub(crate) disposition: Option<String>,
    #[serde(default)]
    pub(crate) images: Vec<RookPromptImage>,
}

/// A base64 image attached to a new Rook prompt. Only the MIME type and data cross to Rook.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookPromptImage {
    pub(crate) mime_type: String,
    pub(crate) data: String,
}

const MAX_PROMPT_IMAGES: usize = 4;
/// Base64 length of a 5 MiB image; matches Rook's per-image limit.
const MAX_PROMPT_IMAGE_BASE64_CHARS: usize = 6_990_508;
const PROMPT_IMAGE_MIME_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

fn prompt_images_are_valid(images: &[RookPromptImage]) -> bool {
    images.len() <= MAX_PROMPT_IMAGES
        && images.iter().all(|image| {
            PROMPT_IMAGE_MIME_TYPES.contains(&image.mime_type.as_str())
                && !image.data.is_empty()
                && image.data.len() <= MAX_PROMPT_IMAGE_BASE64_CHARS
                && image
                    .data
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
        })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookStopRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookCancelRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) run_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookPermissionRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) permission_id: String,
    pub(crate) choice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookProviderRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) method: String,
    pub(crate) params: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookAuthPromptResponse {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) session_id: String,
    pub(crate) prompt_id: String,
    pub(crate) value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookAuthUrlRequest {
    pub(crate) schema_version: u16,
    pub(crate) operation_id: String,
    pub(crate) url: String,
}

pub(crate) fn auth_url_is_safe(url: &str) -> bool {
    let Ok(url) = tauri::Url::parse(url) else {
        return false;
    };
    matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
}

pub(crate) fn validate_workspace_provider_config(root: &Path) -> Result<(), IpcError> {
    let path = root.join("models.json");
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => {
            return Err(terminal_error(
                "workspace_models_unavailable",
                "Workspace model configuration could not be read.",
                "rook-provider",
            ))
        }
    };
    if bytes.len() > 256 * 1024 {
        return Err(terminal_error(
            "workspace_models_invalid",
            "Workspace models.json exceeds the supported size limit.",
            "rook-provider",
        ));
    }
    let config: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| {
        terminal_error(
            "workspace_models_invalid",
            "Workspace models.json must contain valid JSON.",
            "rook-provider",
        )
    })?;
    if !workspace_provider_config_is_safe(&config) {
        return Err(terminal_error(
            "workspace_models_invalid",
            "Workspace provider settings are invalid; credentials and prompts are blocked.",
            "rook-provider",
        ));
    }
    for (id, provider) in config["providers"].as_object().into_iter().flatten() {
        let valid_http_url = |value: &str| {
            tauri::Url::parse(value).is_ok_and(|url| {
                matches!(url.scheme(), "http" | "https")
                    && url.username().is_empty()
                    && url.password().is_none()
            })
        };
        let key = provider["apiKey"].as_str();
        if key.is_some_and(|key| {
            let name = key.strip_prefix('$').unwrap_or("");
            let mut chars = name.chars();
            !chars
                .next()
                .is_some_and(|first| first == '_' || first.is_ascii_alphabetic())
                || !chars.all(|ch| ch == '_' || ch.is_ascii_alphanumeric())
                || key.len() != name.len() + 1
        }) || provider["baseUrl"]
            .as_str()
            .is_some_and(|url| !valid_http_url(url))
            || provider["models"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|model| {
                    model["id"].as_str().is_none()
                        || model["baseUrl"]
                            .as_str()
                            .is_some_and(|url| !valid_http_url(url))
                })
        {
            return Err(terminal_error(
                "workspace_models_invalid",
                &format!("Workspace models.json contains invalid settings for provider '{id}'."),
                "rook-provider",
            ));
        }
    }
    Ok(())
}

pub(crate) fn workspace_provider_config_is_safe(config: &serde_json::Value) -> bool {
    let Some(providers) = config["providers"].as_object() else {
        return true;
    };
    providers.values().all(|provider| {
        let http_url = |value: &str| {
            tauri::Url::parse(value).is_ok_and(|url| {
                matches!(url.scheme(), "https" | "http")
                    && url.username().is_empty()
                    && url.password().is_none()
            })
        };
        provider["apiKey"].as_str().is_none_or(|key| {
            let Some(name) = key.strip_prefix('$') else {
                return false;
            };
            let mut chars = name.chars();
            chars
                .next()
                .is_some_and(|first| first == '_' || first.is_ascii_alphabetic())
                && chars.all(|ch| ch == '_' || ch.is_ascii_alphanumeric())
        }) && provider["baseUrl"].as_str().is_none_or(http_url)
            && provider["models"]
                .as_array()
                .into_iter()
                .flatten()
                .all(|model| {
                    model["id"].as_str().is_some() && model["baseUrl"].as_str().is_none_or(http_url)
                })
    })
}

pub(crate) fn rook_dev_settings_path(app: &tauri::AppHandle) -> Result<PathBuf, IpcError> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("rook-dev-settings.json"))
        .map_err(|_| {
            IpcError::new(
                "rook_settings_unavailable",
                "Laplace could not locate its developer settings directory.",
                String::new(),
                true,
            )
        })
}

#[derive(Clone, PartialEq, Eq)]
struct RookCheckoutStamp {
    cli: Option<std::time::SystemTime>,
    dist: Option<std::time::SystemTime>,
    manifest: Option<std::time::SystemTime>,
}

/// Last checkout that passed `rook --version`, keyed by the files that version output depends on.
static VALIDATED_ROOK_CHECKOUT: Mutex<Option<(PathBuf, RookCheckoutStamp)>> = Mutex::new(None);

fn rook_checkout_stamp(checkout: &Path) -> RookCheckoutStamp {
    let modified = |relative: &str| {
        fs::metadata(checkout.join(relative))
            .and_then(|metadata| metadata.modified())
            .ok()
    };
    RookCheckoutStamp {
        cli: modified("bin/rook.mjs"),
        dist: modified("dist/index.js"),
        manifest: modified("package.json"),
    }
}

pub(crate) fn valid_rook_checkout(path: &Path) -> Option<PathBuf> {
    let checkout = fs::canonicalize(path).ok()?;
    let cli = checkout.join("bin/rook.mjs");
    if !checkout.is_dir()
        || !cli.is_file()
        || !checkout.join("dist/index.js").is_file()
        || !checkout.join("node_modules").is_dir()
    {
        return None;
    }
    let stamp = rook_checkout_stamp(&checkout);
    if let Ok(cached) = VALIDATED_ROOK_CHECKOUT.lock() {
        if matches!(cached.as_ref(), Some((path, cached_stamp)) if *path == checkout && *cached_stamp == stamp)
        {
            return Some(checkout);
        }
    }
    let version = Command::new("node")
        .arg(cli)
        .arg("--version")
        .output()
        .ok()?;
    if !version.status.success() || !String::from_utf8_lossy(&version.stdout).starts_with("rook ") {
        return None;
    }
    if let Ok(mut cached) = VALIDATED_ROOK_CHECKOUT.lock() {
        *cached = Some((checkout.clone(), stamp));
    }
    Some(checkout)
}

pub(crate) fn read_rook_dev_settings(path: &Path) -> Result<RookDevSettings, IpcError> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
            IpcError::new(
                "rook_settings_invalid",
                "Rook developer settings are invalid; choose the local Rook checkout again.",
                String::new(),
                false,
            )
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(RookDevSettings {
            enabled: tauri::is_dev(),
            checkout_path: None,
        }),
        Err(_) => Err(IpcError::new(
            "rook_settings_read_failed",
            "Rook developer settings could not be read.",
            String::new(),
            true,
        )),
    }
}

pub(crate) fn write_rook_dev_settings(
    path: &Path,
    settings: &RookDevSettings,
    operation_id: &str,
) -> Result<(), IpcError> {
    let _guard = ROOK_DEV_SETTINGS_LOCK.lock().map_err(|_| {
        terminal_error(
            "rook_settings_busy",
            "Rook developer settings are temporarily unavailable.",
            operation_id,
        )
    })?;
    let parent = path.parent().ok_or_else(|| {
        terminal_error(
            "rook_settings_invalid",
            "Rook developer settings could not be saved.",
            operation_id,
        )
    })?;
    fs::create_dir_all(parent).map_err(|_| {
        terminal_error(
            "rook_settings_write_failed",
            "Rook developer settings could not be saved.",
            operation_id,
        )
    })?;
    let temporary_path = parent.join(format!(".rook-dev-settings-{operation_id}.tmp"));
    let bytes = serde_json::to_vec_pretty(settings).map_err(|_| {
        terminal_error(
            "rook_settings_write_failed",
            "Rook developer settings could not be saved.",
            operation_id,
        )
    })?;
    fs::write(&temporary_path, bytes).map_err(|_| {
        terminal_error(
            "rook_settings_write_failed",
            "Rook developer settings could not be saved.",
            operation_id,
        )
    })?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path).map_err(|_| {
            terminal_error(
                "rook_settings_write_failed",
                "Rook developer settings could not be replaced.",
                operation_id,
            )
        })?;
    }
    if fs::rename(&temporary_path, path).is_err() {
        let _ = fs::remove_file(&temporary_path);
        return Err(terminal_error(
            "rook_settings_write_failed",
            "Rook developer settings could not be saved.",
            operation_id,
        ));
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_rook_dev_settings(
    app: tauri::AppHandle,
    request: PreferencesRequest,
) -> Result<RookDevSettings, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_rook_settings",
            "The Rook settings request is invalid.",
            &request.operation_id,
        ));
    }
    let mut settings = read_rook_dev_settings(&rook_dev_settings_path(&app)?)?;
    settings.enabled = tauri::is_dev();
    Ok(settings)
}

#[tauri::command]
pub(crate) async fn set_rook_dev_checkout(
    app: tauri::AppHandle,
    request: RookDevSettingsRequest,
) -> Result<RookDevSettings, IpcError> {
    if !tauri::is_dev() {
        return Err(terminal_error(
            "rook_dev_settings_unavailable",
            "The Rook checkout setting is available only in development builds.",
            &request.operation_id,
        ));
    }
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_rook_settings",
            "The Rook settings request is invalid.",
            &request.operation_id,
        ));
    }
    let checkout_path = match request.checkout_path {
        Some(path) => Some(
            valid_rook_checkout(Path::new(&path))
                .ok_or_else(|| {
                    terminal_error(
                        "rook_checkout_invalid",
                        "Choose a Rook checkout containing the built bin/rook.mjs and dist/index.js files.",
                        &request.operation_id,
                    )
                })?
                .to_string_lossy()
                .into_owned(),
        ),
        None => None,
    };
    let settings = RookDevSettings {
        enabled: true,
        checkout_path,
    };
    write_rook_dev_settings(
        &rook_dev_settings_path(&app)?,
        &settings,
        &request.operation_id,
    )?;
    Ok(settings)
}

#[tauri::command]
pub(crate) async fn start_rook_ask(
    app: tauri::AppHandle,
    processes: tauri::State<'_, RookProcesses>,
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    request: RookRequest,
) -> Result<RookInitResponse, IpcError> {
    start_rook_session(app, processes, database, trusted, request, RookMode::Ask).await
}

#[tauri::command]
pub(crate) async fn start_rook_build(
    app: tauri::AppHandle,
    processes: tauri::State<'_, RookProcesses>,
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    request: RookRequest,
) -> Result<RookInitResponse, IpcError> {
    start_rook_session(app, processes, database, trusted, request, RookMode::Build).await
}

pub(crate) fn validate_rook_request_flags(request: &RookRequest, mode: RookMode) -> bool {
    if request.ephemeral && mode != RookMode::Ask {
        return false;
    }
    if request.isolated_review && (!request.ephemeral || mode != RookMode::Ask) {
        return false;
    }
    if request.single_shot && (!request.ephemeral || mode != RookMode::Ask) {
        return false;
    }
    true
}

pub(crate) async fn start_rook_session(
    app: tauri::AppHandle,
    processes: tauri::State<'_, RookProcesses>,
    database: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    request: RookRequest,
    mode: RookMode,
) -> Result<RookInitResponse, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || !validate_rook_request_flags(&request, mode)
    {
        return Err(terminal_error(
            "invalid_rook_request",
            "The Rook request is invalid.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.workspace_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The Rook workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    if !root.is_dir() {
        return Err(terminal_error(
            "workspace_not_directory",
            "Rook requires a project folder.",
            &request.operation_id,
        ));
    }
    let pool = open_domain_database(&app, &database).await?;
    let project_trusted = crate::capabilities::check_workspace_trust(&pool, &trusted, &root).await;
    let mut auto_approve = false;
    if mode == RookMode::Build {
        let row = sqlx::query(
            "SELECT project_id, rook_auto_approve FROM trusted_workspaces WHERE project_id = ?",
        )
        .bind(root.to_string_lossy().as_ref())
        .fetch_optional(&pool)
        .await
        .map_err(|_| {
            terminal_error(
                "trust_read_failed",
                "Workspace trust could not be checked.",
                &request.operation_id,
            )
        })?;
        if let Some(r) = row {
            use sqlx::Row;
            auto_approve = r.try_get::<i64, _>("rook_auto_approve").unwrap_or(0) == 1;
        }
        if !project_trusted {
            return Err(terminal_error(
                "workspace_not_trusted",
                "Trust this project before starting Rook Build.",
                &request.operation_id,
            ));
        }
    }
    struct EphemeralDirCleanup(Option<PathBuf>, Option<PathBuf>);
    impl Drop for EphemeralDirCleanup {
        fn drop(&mut self) {
            if let Some(dir) = self.0.take() {
                cleanup_ephemeral_rook_session_dir(&dir);
            }
            if let Some(dir) = self.1.take() {
                cleanup_ephemeral_rook_session_dir(&dir);
            }
        }
    }
    let mut ephemeral_cleanup = EphemeralDirCleanup(None, None);
    let effective_root = if request.isolated_review {
        let isolated_dir = isolated_rook_review_dir(&request.session_id);
        fs::create_dir_all(&isolated_dir).map_err(|_| {
            terminal_error(
                "rook_isolation_unavailable",
                "Laplace could not prepare an isolated review directory for Rook.",
                &request.operation_id,
            )
        })?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&isolated_dir, fs::Permissions::from_mode(0o700)).map_err(
                |_| {
                    cleanup_ephemeral_rook_session_dir(&isolated_dir);
                    terminal_error(
                        "rook_isolation_unavailable",
                        "Laplace could not secure the isolated review directory for Rook.",
                        &request.operation_id,
                    )
                },
            )?;
        }
        ephemeral_cleanup.1 = Some(isolated_dir.clone());
        isolated_dir
    } else {
        match request.worktree_path.as_deref() {
            Some(wt) if !wt.trim().is_empty() => git_service::resolve_candidate_worktree_path(
                &app,
                &root,
                wt,
                &request.operation_id,
            )?,
            _ => root.clone(),
        }
    };
    let runtime = rook_runtime::resolve_rook_runtime_for_launch(&app, &request.operation_id)?;
    let workspace_sessions_dir = if request.ephemeral {
        let dir = ephemeral_rook_session_dir(&request.session_id);
        ephemeral_cleanup.0 = Some(dir.clone());
        dir
    } else {
        let app_data_dir = app.path().app_data_dir().map_err(|_| {
            terminal_error(
                "rook_session_path_unavailable",
                "Laplace could not locate local Rook session storage.",
                &request.operation_id,
            )
        })?;
        app_data_dir.join("rook-sessions").join(format!(
            "{:x}",
            Sha256::digest(effective_root.to_string_lossy().as_bytes())
        ))
    };
    fs::create_dir_all(&workspace_sessions_dir).map_err(|_| {
        terminal_error(
            "rook_session_path_unavailable",
            "Laplace could not prepare local Rook session storage.",
            &request.operation_id,
        )
    })?;
    let (mut child, stderr_buffer) = spawn_rook(
        &effective_root,
        &workspace_sessions_dir,
        &runtime,
        mode,
        auto_approve,
        request.isolated_review,
        project_trusted,
        &request.operation_id,
    )?;
    let pending: Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<serde_json::Value>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let next_request = Arc::new(AtomicU64::new(10));
    let active_run = Arc::new(AtomicBool::new(false));
    let prompt_requests: Arc<Mutex<HashMap<u64, bool>>> = Arc::new(Mutex::new(HashMap::new()));
    let mut stdin = child.stdin.take().ok_or_else(|| {
        terminal_error(
            "rook_start_failed",
            "Rook input could not be opened.",
            &request.operation_id,
        )
    })?;
    let mut stdout = std::io::BufReader::new(child.stdout.take().ok_or_else(|| {
        terminal_error(
            "rook_start_failed",
            "Rook output could not be opened.",
            &request.operation_id,
        )
    })?);
    let host_context = if !request.isolated_review {
        if let Ok(pool) = open_domain_database(&app, &database).await {
            let workspace_key = root.to_string_lossy();
            let annotations = context::load_annotations_for_project(
                &pool,
                workspace_key.as_ref(),
                &request.operation_id,
            )
            .await
            .unwrap_or_default();
            let pinned_links = context::load_pinned_links_for_project(
                &pool,
                workspace_key.as_ref(),
                &request.operation_id,
            )
            .await
            .unwrap_or_default();
            build_rook_host_context(&annotations, &pinned_links)
        } else {
            None
        }
    } else {
        None
    };
    let init = build_rook_initialize_message(host_context, request.ephemeral, request.single_shot);
    writeln!(stdin, "{}", init).map_err(|_| {
        terminal_error(
            "rook_protocol_failed",
            "The Rook connection could not be initialized.",
            &request.operation_id,
        )
    })?;
    let mut line = String::new();
    if std::io::BufRead::read_line(&mut stdout, &mut line).is_err() {
        let _ = child.kill();
        let stderr_hint = stderr_buffer.lock().ok().and_then(|buf| {
            let s = String::from_utf8_lossy(&buf);
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });
        return Err(terminal_error(
            "rook_protocol_failed",
            &format!(
                "Rook returned no initialization response.{}",
                stderr_hint
                    .map(|h| format!(" Stderr: {h}"))
                    .unwrap_or_default()
            ),
            &request.operation_id,
        ));
    }
    let value: serde_json::Value = serde_json::from_str(&line).map_err(|_| {
        let _ = child.kill();
        let stderr_hint = stderr_buffer.lock().ok().and_then(|buf| {
            let s = String::from_utf8_lossy(&buf);
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });
        terminal_error(
            "rook_protocol_invalid",
            &format!(
                "{}{}",
                if mode == RookMode::Build {
                    "Rook returned an invalid initialization response. Update your Rook checkout for Build mode."
                } else {
                    "Rook returned an invalid initialization response."
                },
                stderr_hint.map(|h| format!(" Stderr: {h}")).unwrap_or_default()
            ),
            &request.operation_id,
        )
    })?;
    let parsed = match mode {
        RookMode::Ask => parse_rook_initialize_response(&value, &request.operation_id),
        RookMode::Build => parse_rook_build_initialize_response(&value, &request.operation_id),
    };
    let result = match parsed {
        Ok(result) => result,
        Err(error) => {
            let _ = child.kill();
            return Err(error);
        }
    };
    let host_session_storage =
        !request.ephemeral && result["capabilities"]["hostSessionStorage"] == true;
    let mut session_summaries = serde_json::json!([]);
    let mut context_usage: Option<serde_json::Value> = None;
    let (active_session_id, history_messages) = if host_session_storage {
        let pool = open_domain_database(&app, &database).await?;
        let prior_session_id: Option<String> = sqlx::query_scalar(
            "SELECT session_id FROM rook_workspace_sessions WHERE project_id = ?",
        )
        .bind(effective_root.to_string_lossy().as_ref())
        .fetch_optional(&pool)
        .await
        .map_err(|_| {
            terminal_error(
                "rook_session_read_failed",
                "The selected Rook session could not be loaded.",
                &request.operation_id,
            )
        })?;
        let session_list = rook_rpc(
            &mut stdin,
            &mut stdout,
            2,
            "session/list",
            serde_json::json!({}),
            &request.operation_id,
        )?;
        let sessions = session_list["sessions"].as_array().ok_or_else(|| {
            terminal_error(
                "rook_protocol_invalid",
                "Rook returned an invalid session list.",
                &request.operation_id,
            )
        })?;
        let restore = prior_session_id
            .as_deref()
            .filter(|saved| sessions.iter().any(|session| session["id"] == *saved));
        let restored = restore.is_some();
        let session_id = if let Some(saved) = restore {
            let loaded = rook_rpc(
                &mut stdin,
                &mut stdout,
                3,
                "session/load",
                serde_json::json!({"sessionId": saved}),
                &request.operation_id,
            )?;
            if loaded["mode"] != mode.as_str() || loaded["sessionId"] != saved {
                let _ = child.kill();
                return Err(terminal_error(
                    "rook_session_failed",
                    "Rook could not reopen the selected session.",
                    &request.operation_id,
                ));
            }
            context_usage = Some(loaded["contextUsage"].clone()).filter(|value| !value.is_null());
            saved.to_owned()
        } else {
            let created = rook_rpc(
                &mut stdin,
                &mut stdout,
                3,
                "session/new",
                serde_json::json!({"mode": mode.as_str()}),
                &request.operation_id,
            )?;
            created["sessionId"]
                .as_str()
                .ok_or_else(|| {
                    terminal_error(
                        "rook_session_failed",
                        "Rook did not create a session.",
                        &request.operation_id,
                    )
                })?
                .to_owned()
        };
        // Reopening a saved session cannot change the listing, so only a newly created session needs a refresh.
        session_summaries = if restored {
            session_list["sessions"].clone()
        } else {
            rook_rpc(
                &mut stdin,
                &mut stdout,
                4,
                "session/list",
                serde_json::json!({}),
                &request.operation_id,
            )?["sessions"]
                .clone()
        };
        let history = rook_rpc(
            &mut stdin,
            &mut stdout,
            5,
            "session/history",
            serde_json::json!({"limit":200}),
            &request.operation_id,
        )?;
        save_rook_workspace_session(&pool, &effective_root, &session_id, &request.operation_id)
            .await?;
        (session_id, history["messages"].clone())
    } else {
        let created = rook_rpc(
            &mut stdin,
            &mut stdout,
            2,
            "session/new",
            serde_json::json!({"mode": mode.as_str()}),
            &request.operation_id,
        )?;
        let id = created["sessionId"]
            .as_str()
            .ok_or_else(|| {
                terminal_error(
                    "rook_session_failed",
                    "Rook did not create a session.",
                    &request.operation_id,
                )
            })?
            .to_owned();
        (id, serde_json::json!([]))
    };
    let app_events = app.clone();
    let process_id = request.session_id.clone();
    let pending_events = Arc::clone(&pending);
    let active_run_events = Arc::clone(&active_run);
    let prompt_requests_events = Arc::clone(&prompt_requests);
    let event_workspace_path = effective_root.clone();
    let isolated_review = request.isolated_review;
    let stdin = Arc::new(Mutex::new(stdin));
    let reader_stdin = Arc::clone(&stdin);
    std::thread::spawn(move || {
        let mut line = String::new();
        while std::io::BufRead::read_line(&mut stdout, &mut line).unwrap_or(0) > 0 {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                if isolated_review && value["method"] == "session/request_permission" {
                    if let Some(permission_id) = value["id"].as_str() {
                        if let Ok(mut stdin_guard) = reader_stdin.lock() {
                            let _ = writeln!(
                                stdin_guard,
                                "{}",
                                serde_json::json!({"jsonrpc":"2.0","id":permission_id,"result":{"choice":"deny"}})
                            );
                        }
                    }
                    line.clear();
                    continue;
                }
                if value["method"] == "session/update" {
                    if value["params"]["event"]["type"] == "run_settled" {
                        active_run_events.store(false, Ordering::SeqCst);
                        if mode == RookMode::Build {
                            write_dev_rook_build_hmr_guard(&event_workspace_path, false);
                        }
                    }
                    if let Some(request_id) = value["params"]["requestId"].as_u64() {
                        if let Ok(mut waiting) = pending_events.lock() {
                            if let Some(sender) = waiting.remove(&request_id) {
                                let _ = sender.send(value);
                                line.clear();
                                continue;
                            }
                        }
                    }
                }
                if let Some(id) = value["id"].as_u64() {
                    if let Ok(mut waiting) = pending_events.lock() {
                        if let Some(sender) = waiting.remove(&id) {
                            let prompt_kind = prompt_requests_events
                                .lock()
                                .ok()
                                .and_then(|mut requests| requests.remove(&id));
                            if value["result"]["settled"] == true {
                                active_run_events.store(false, Ordering::SeqCst);
                                if mode == RookMode::Build {
                                    write_dev_rook_build_hmr_guard(&event_workspace_path, false);
                                }
                                if let Some(run_id) = value["result"]["runId"].as_str() {
                                    let settled = serde_json::json!({
                                        "method": "session/update",
                                        "params": {
                                            "runId": run_id,
                                            "event": { "type": "run_settled", "aborted": false }
                                        }
                                    });
                                    let _ = app_events.emit(
                                        "rook-event",
                                        serde_json::json!({"sessionId":process_id,"message":settled}),
                                    );
                                }
                            } else if !value["error"].is_null() {
                                if prompt_kind != Some(true) {
                                    active_run_events.store(false, Ordering::SeqCst);
                                    if mode == RookMode::Build {
                                        write_dev_rook_build_hmr_guard(
                                            &event_workspace_path,
                                            false,
                                        );
                                    }
                                }
                                if prompt_kind == Some(false) {
                                    let _ = app_events.emit(
                                        "rook-event",
                                        serde_json::json!({"sessionId":process_id,"message":{"method":"session/update","params":{"event":{"type":"error","message":value["error"]["message"].as_str().unwrap_or("Rook rejected the prompt.")}}}}),
                                    );
                                }
                            }
                            let _ = sender.send(value);
                            line.clear();
                            continue;
                        }
                    }
                }
                if value["method"] == "provider/auth_prompt"
                    || value["method"] == "provider/auth_event"
                    || value["method"] == "workspace/providers_changed"
                {
                    let _ = app_events.emit(
                        "rook-event",
                        serde_json::json!({"sessionId":process_id,"message":value}),
                    );
                    line.clear();
                    continue;
                }
                let _ = app_events.emit(
                    "rook-event",
                    serde_json::json!({"sessionId":process_id,"message":value}),
                );
            }
            line.clear();
        }
        active_run_events.store(false, Ordering::SeqCst);
        if mode == RookMode::Build {
            write_dev_rook_build_hmr_guard(&event_workspace_path, false);
        }
    });
    let response = RookInitResponse {
        session_id: request.session_id.clone(),
        active_session_id: active_session_id.clone(),
        sessions: session_summaries,
        context_usage,
        messages: history_messages,
        host_session_storage,
        mode,
        sandbox: result["capabilities"]
            .get("sandbox")
            .filter(|value| !value.is_null())
            .cloned(),
        workspace_id: result["workspaceId"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        rook_version: result["rookVersion"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        capabilities: result["capabilities"].clone(),
        providers: serde_json::from_value(result["providers"].clone()).unwrap_or_default(),
        current_model: result
            .get("currentModel")
            .filter(|value| !value.is_null())
            .cloned(),
    };
    let ephemeral_session_dir = ephemeral_cleanup.0.take();
    let isolated_review_dir = ephemeral_cleanup.1.take();
    processes
        .0
        .lock()
        .map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                &request.operation_id,
            )
        })?
        .insert(
            request.session_id,
            Arc::new(Mutex::new(RookProcess {
                child,
                stdin,
                pending,
                next_request,
                pending_auth_logins: HashSet::new(),
                workspace_path: effective_root.clone(),
                project_root: root.clone(),
                session_storage: host_session_storage,
                ephemeral_session_dir,
                isolated_review_dir,
                isolated_review: request.isolated_review,
                mode,
                active_run,
                prompt_requests,
                stderr_buffer,
            })),
        );
    Ok(response)
}

pub(crate) fn parse_rook_initialize_response<'a>(
    value: &'a serde_json::Value,
    operation_id: &str,
) -> Result<&'a serde_json::Value, IpcError> {
    if !value["error"].is_null() {
        return Err(terminal_error(
            "rook_protocol_failed",
            value["error"]["message"]
                .as_str()
                .unwrap_or("Rook rejected initialization."),
            operation_id,
        ));
    }
    let result = &value["result"];
    if result["protocolVersion"] != 1
        || result["capabilities"]["buildSessions"] != false
        || result["capabilities"]["immutableReadOnlyTools"]
            .as_array()
            .is_none()
    {
        return Err(terminal_error(
            "rook_capability_mismatch",
            "Rook did not advertise the immutable read-only Ask capability.",
            operation_id,
        ));
    }
    Ok(result)
}

pub(crate) fn parse_rook_build_initialize_response<'a>(
    value: &'a serde_json::Value,
    operation_id: &str,
) -> Result<&'a serde_json::Value, IpcError> {
    if !value["error"].is_null() {
        return Err(terminal_error(
            "rook_protocol_failed",
            value["error"]["message"]
                .as_str()
                .unwrap_or("Rook rejected Build initialization."),
            operation_id,
        ));
    }
    let result = &value["result"];
    if result["protocolVersion"] != 1
        || result["capabilities"]["mode"] != "build"
        || result["capabilities"]["buildSessions"] != true
        || result["capabilities"]["buildTools"].as_array().is_none()
    {
        return Err(terminal_error(
            "rook_build_unsupported",
            "This Rook version does not advertise authorized Build sessions.",
            operation_id,
        ));
    }
    Ok(result)
}

pub(crate) type SpawnedRook = (std::process::Child, Arc<Mutex<Vec<u8>>>);

#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_rook(
    root: &Path,
    session_dir: &Path,
    runtime: &rook_runtime::RookRuntimeResolution,
    mode: RookMode,
    auto_approve: bool,
    isolated_review: bool,
    project_trusted: bool,
    operation_id: &str,
) -> Result<SpawnedRook, IpcError> {
    let mut command = Command::new(&runtime.node_bin);
    command.arg(&runtime.rook_entry);
    command.args(["--stdio", "--cwd"]).arg(root);
    if mode == RookMode::Build {
        command.args(["--mode", "build"]);
        if auto_approve {
            command.arg("--auto-approve");
        }
    }
    if isolated_review {
        command.arg("--isolated-review");
    }
    if project_trusted {
        command.arg("--project-trusted");
    }
    let mut child = command
        .env("LAPLACE_ROOK_SESSION_DIR", session_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| {
            terminal_error(
                "rook_unavailable",
                "Rook could not be started from Laplace's runtime. Reinstall or repair Laplace.",
                operation_id,
            )
        })?;

    let stderr_buffer = Arc::new(Mutex::new(Vec::new()));
    let stderr_copy = Arc::clone(&stderr_buffer);
    if let Some(mut err_reader) = child.stderr.take() {
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = [0u8; 1024];
            while let Ok(n) = err_reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if let Ok(mut lock) = stderr_copy.lock() {
                    if lock.len() + n > 64 * 1024 {
                        let cur_len = lock.len();
                        let overflow = (cur_len + n) - 64 * 1024;
                        lock.drain(0..overflow.min(cur_len));
                    }
                    lock.extend_from_slice(&buf[..n]);
                }
            }
        });
    }

    Ok((child, stderr_buffer))
}

pub(crate) fn rook_rpc(
    stdin: &mut std::process::ChildStdin,
    stdout: &mut std::io::BufReader<std::process::ChildStdout>,
    id: u64,
    method: &str,
    params: serde_json::Value,
    operation_id: &str,
) -> Result<serde_json::Value, IpcError> {
    writeln!(
        stdin,
        "{}",
        serde_json::json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
    )
    .map_err(|_| {
        terminal_error(
            "rook_protocol_failed",
            "The Rook session request could not be sent.",
            operation_id,
        )
    })?;
    let mut line = String::new();
    std::io::BufRead::read_line(stdout, &mut line).map_err(|_| {
        terminal_error(
            "rook_protocol_failed",
            "Rook returned no session response.",
            operation_id,
        )
    })?;
    let response: serde_json::Value = serde_json::from_str(&line).map_err(|_| {
        terminal_error(
            "rook_protocol_invalid",
            "Rook returned an invalid session response.",
            operation_id,
        )
    })?;
    if !response["error"].is_null() || response["id"] != id {
        return Err(terminal_error(
            "rook_session_failed",
            response["error"]["message"]
                .as_str()
                .unwrap_or("Rook rejected the session request."),
            operation_id,
        ));
    }
    Ok(response["result"].clone())
}

pub(crate) async fn save_rook_workspace_session(
    pool: &SqlitePool,
    root: &Path,
    session_id: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    sqlx::query("INSERT INTO rook_workspace_sessions (project_id, session_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at")
        .bind(root.to_string_lossy().as_ref())
        .bind(session_id)
        .bind(now_ms())
        .execute(pool)
        .await
        .map(|_| ())
        .map_err(|_| {
            terminal_error(
                "rook_session_write_failed",
                "The selected Rook session could not be saved.",
                operation_id,
            )
        })
}

#[tauri::command]
pub(crate) async fn prompt_rook_ask(
    processes: tauri::State<'_, RookProcesses>,
    request: RookPromptRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || request.text.trim().is_empty()
        || request.text.len() > 64_000
        || request.context.as_deref().map(str::len).unwrap_or(0) > 32_000
    {
        return Err(terminal_error(
            "invalid_rook_prompt",
            "The Ask prompt exceeds supported limits.",
            &request.operation_id,
        ));
    }
    if !request.images.is_empty() {
        if !prompt_images_are_valid(&request.images) {
            return Err(terminal_error(
                "invalid_rook_prompt_image",
                "Attached images must be PNG, JPEG, GIF, or WebP files up to 5 MiB each.",
                &request.operation_id,
            ));
        }
        if request
            .disposition
            .as_deref()
            .is_some_and(|disposition| disposition != "normal")
        {
            return Err(terminal_error(
                "invalid_rook_prompt_image",
                "Images can only be sent with a new prompt, not as a steer or follow-up.",
                &request.operation_id,
            ));
        }
    }
    let process = {
        let processes = processes.0.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        Arc::clone(processes.get(&request.session_id).ok_or_else(|| {
            terminal_error(
                "rook_session_missing",
                "This Rook Ask session is no longer active.",
                &request.operation_id,
            )
        })?)
    };
    let workspace_path = process
        .lock()
        .map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?
        .workspace_path
        .clone();
    validate_workspace_provider_config(&workspace_path)?;
    let steer_receiver = {
        let process = process.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        let mut prompt = rook_prompt_message(
            &request.text,
            request.context.as_deref().unwrap_or(""),
            &request.images,
        );
        let is_steer_or_follow_up = request
            .disposition
            .as_deref()
            .map(|d| d == "steer" || d == "follow_up")
            .unwrap_or(false);
        if let Some(disposition) = request.disposition.as_deref() {
            prompt["params"]["disposition"] = serde_json::json!(disposition);
        }
        process.next_request.fetch_max(10, Ordering::Relaxed);
        let request_id = process.next_request.fetch_add(1, Ordering::Relaxed);
        prompt["id"] = serde_json::json!(request_id);
        let (sender, receiver) = tokio::sync::oneshot::channel();
        process
            .pending
            .lock()
            .map_err(|_| {
                terminal_error(
                    "rook_busy",
                    "Rook responses are temporarily unavailable.",
                    &request.operation_id,
                )
            })?
            .insert(request_id, sender);
        if let Ok(mut requests) = process.prompt_requests.lock() {
            requests.insert(request_id, is_steer_or_follow_up);
        }
        if !is_steer_or_follow_up {
            process.active_run.store(true, Ordering::SeqCst);
            if process.mode == RookMode::Build {
                write_dev_rook_build_hmr_guard(&process.workspace_path, true);
            }
        }
        if writeln!(
            process
                .stdin
                .lock()
                .map_err(|_| terminal_error(
                    "rook_busy",
                    "This Rook session is temporarily unavailable.",
                    &request.operation_id,
                ))?
                .by_ref(),
            "{}",
            prompt
        )
        .is_err()
        {
            process.active_run.store(false, Ordering::SeqCst);
            if process.mode == RookMode::Build {
                write_dev_rook_build_hmr_guard(&process.workspace_path, false);
            }
            if let Ok(mut pending) = process.pending.lock() {
                pending.remove(&request_id);
            }
            if let Ok(mut requests) = process.prompt_requests.lock() {
                requests.remove(&request_id);
            }
            return Err(terminal_error(
                "rook_protocol_failed",
                "The prompt could not be sent.",
                &request.operation_id,
            ));
        }
        is_steer_or_follow_up.then_some(receiver)
    };
    let Some(receiver) = steer_receiver else {
        return Ok(());
    };
    match tokio::time::timeout(std::time::Duration::from_secs(10), receiver).await {
        Ok(Ok(value)) if value["error"].is_null() => Ok(()),
        _ => Err(terminal_error(
            "rook_steer_rejected",
            "Rook did not accept the steering message; the run may have already finished.",
            &request.operation_id,
        )),
    }
}

pub(crate) fn build_rook_host_context(
    annotations: &[context::ContextAnnotationRecord],
    pinned_links: &[context::ContextPinnedLinkRecord],
) -> Option<serde_json::Value> {
    if annotations.is_empty() && pinned_links.is_empty() {
        return None;
    }
    let compact_annotations: Vec<serde_json::Value> = annotations
        .iter()
        .take(32)
        .map(|item| {
            serde_json::json!({
                "targetKind": item.target_kind,
                "targetKey": item.target_key,
                "summary": item.summary,
            })
        })
        .collect();
    let compact_links: Vec<serde_json::Value> = pinned_links
        .iter()
        .take(32)
        .map(|item| {
            serde_json::json!({
                "sourcePath": item.source_path,
                "targetPath": item.target_path,
                "relationKind": item.relation_kind,
                "note": item.note,
            })
        })
        .collect();
    Some(serde_json::json!({
        "annotations": compact_annotations,
        "pinnedLinks": compact_links,
    }))
}

pub(crate) fn build_rook_initialize_message(
    host_context: Option<serde_json::Value>,
    ephemeral: bool,
    single_shot: bool,
) -> serde_json::Value {
    let mut params = serde_json::json!({ "protocolVersion": 1 });
    if ephemeral {
        params["ephemeral"] = serde_json::json!(true);
    }
    if single_shot {
        params["singleShot"] = serde_json::json!(true);
    }
    if let Some(ctx) = host_context {
        params["hostContext"] = ctx;
    }
    serde_json::json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": params,
    })
}

pub(crate) fn rook_prompt_message(
    text: &str,
    context: &str,
    images: &[RookPromptImage],
) -> serde_json::Value {
    let mut message = serde_json::json!({"jsonrpc":"2.0","id":3,"method":"session/prompt","params":{"text":text,"context":context}});
    if !images.is_empty() {
        message["params"]["images"] = serde_json::json!(images);
    }
    message
}

#[tauri::command]
pub(crate) async fn stop_rook_ask(
    processes: tauri::State<'_, RookProcesses>,
    request: RookStopRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
    {
        return Err(terminal_error(
            "invalid_rook_request",
            "The Rook stop request is invalid.",
            &request.operation_id,
        ));
    }
    processes.stop(&request.session_id, &request.operation_id)
}

#[tauri::command]
pub(crate) async fn cancel_rook_ask(
    processes: tauri::State<'_, RookProcesses>,
    request: RookCancelRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || !validate_operation_id(&request.run_id)
    {
        return Err(terminal_error(
            "invalid_rook_request",
            "The Rook cancel request is invalid.",
            &request.operation_id,
        ));
    }
    let processes = processes.0.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "Rook sessions are temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    let process = processes.get(&request.session_id).ok_or_else(|| {
        terminal_error(
            "rook_session_missing",
            "This Rook Ask session is no longer active.",
            &request.operation_id,
        )
    })?;
    let process = process.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "This Rook session is temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    let mut stdin = process.stdin.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "This Rook session is temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    writeln!(
        stdin,
        "{}",
        serde_json::json!({"jsonrpc":"2.0","id":5,"method":"session/cancel","params":{"runId":request.run_id}})
    )
    .map_err(|_| {
        terminal_error(
            "rook_protocol_failed",
            "The Ask run could not be cancelled.",
            &request.operation_id,
        )
    })?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn respond_rook_permission(
    processes: tauri::State<'_, RookProcesses>,
    request: RookPermissionRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || !request.permission_id.starts_with("rook:permission:")
        || request.permission_id.len() > 64
    {
        return Err(terminal_error(
            "invalid_rook_permission",
            "The Rook permission response is invalid.",
            &request.operation_id,
        ));
    }
    let choice = match request.choice.as_str() {
        "once" | "session" | "always" | "deny" => request.choice,
        _ => {
            return Err(terminal_error(
                "invalid_rook_permission",
                "Choose once, session, always, or deny.",
                &request.operation_id,
            ))
        }
    };
    let processes = processes.0.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "Rook sessions are temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    let process = processes.get(&request.session_id).ok_or_else(|| {
        terminal_error(
            "rook_session_missing",
            "This Rook Ask session is no longer active.",
            &request.operation_id,
        )
    })?;
    let process = process.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "This Rook session is temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    if process.isolated_review {
        return Err(terminal_error(
            "rook_isolated_review_denied",
            "External access permissions cannot be granted in isolated security review mode.",
            &request.operation_id,
        ));
    }
    let mut stdin = process.stdin.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "This Rook session is temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    writeln!(
        stdin,
        "{}",
        serde_json::json!({"jsonrpc":"2.0","id":request.permission_id,"result":{"choice":choice}})
    )
    .map_err(|_| {
        terminal_error(
            "rook_protocol_failed",
            "The Rook permission response could not be sent.",
            &request.operation_id,
        )
    })?;
    Ok(())
}

pub(crate) fn forward_set_auto_approve_if_active(
    processes: &RookProcesses,
    project_root: &Path,
    enabled: bool,
) {
    if let Ok(processes_guard) = processes.0.lock() {
        for process_arc in processes_guard.values() {
            if let Ok(process) = process_arc.lock() {
                if process.is_build_for_project(project_root) {
                    if let Ok(mut stdin_guard) = process.stdin.lock() {
                        let id = process.next_request.fetch_add(1, Ordering::Relaxed);
                        let msg = serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "method": "permissions/set_auto_approve",
                            "params": { "enabled": enabled }
                        });
                        let _ = writeln!(stdin_guard, "{}", msg);
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn rook_provider_request(
    app: tauri::AppHandle,
    processes: tauri::State<'_, RookProcesses>,
    database: tauri::State<'_, DomainDatabase>,
    request: RookProviderRequest,
) -> Result<serde_json::Value, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || !matches!(
            request.method.as_str(),
            "provider/list"
                | "provider/login"
                | "provider/logout"
                | "provider/auth_cancel"
                | "model/list"
                | "model/select"
                | "model/thinking"
                | "execution/profile"
                | "session/prompt"
                | "session/list"
                | "session/new"
                | "session/load"
                | "session/history"
                | "session/compact"
                | "session/undo"
                | "permissions/list"
                | "permissions/set_auto_approve"
        )
    {
        return Err(terminal_error(
            "invalid_rook_provider_request",
            "The provider or model request is invalid.",
            &request.operation_id,
        ));
    }
    if request.method == "provider/auth_cancel" {
        let processes = processes.0.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        let process = processes.get(&request.session_id).ok_or_else(|| {
            terminal_error(
                "rook_session_missing",
                "This Rook Ask session is no longer active.",
                &request.operation_id,
            )
        })?;
        let process = process.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        let params = request.params;
        let login_id = params["loginId"].as_str().ok_or_else(|| {
            terminal_error(
                "invalid_rook_provider_request",
                "loginId is required.",
                &request.operation_id,
            )
        })?;
        let id = process.next_request.fetch_add(1, Ordering::Relaxed);
        if !process.pending_auth_logins.contains(login_id) {
            return Ok(serde_json::json!({"accepted":false}));
        }
        let mut stdin = process.stdin.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        writeln!(
            stdin,
            "{}",
            serde_json::json!({"jsonrpc":"2.0","id":id,"method":"provider/auth_cancel","params":params})
        )
        .map_err(|_| {
            terminal_error(
                "rook_protocol_failed",
                "Sign-in cancellation could not be sent.",
                &request.operation_id,
            )
        })?;
        return Ok(serde_json::json!({"accepted":true}));
    }
    let process = {
        let processes = processes.0.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        Arc::clone(processes.get(&request.session_id).ok_or_else(|| {
            terminal_error(
                "rook_session_missing",
                "This Rook Ask session is no longer active.",
                &request.operation_id,
            )
        })?)
    };
    let (workspace_path, session_storage) = {
        let process = process.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        (process.workspace_path.clone(), process.session_storage)
    };
    validate_workspace_provider_config(&workspace_path)?;
    let login_id = request.params["loginId"].as_str().map(str::to_owned);
    let (id, receiver) = {
        let mut process = process.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })?;

        let id = process.next_request.fetch_add(1, Ordering::Relaxed);
        if request.method == "provider/login" {
            if let Some(login_id) = login_id.as_deref() {
                process.pending_auth_logins.insert(login_id.to_owned());
            }
        }
        let (sender, receiver) = tokio::sync::oneshot::channel();
        process
            .pending
            .lock()
            .map_err(|_| {
                terminal_error(
                    "rook_busy",
                    "Rook responses are temporarily unavailable.",
                    &request.operation_id,
                )
            })?
            .insert(id, sender);
        let mut params = request.params;
        if request.method == "session/prompt" {
            params["context"] = serde_json::json!("");
            let is_steer_or_follow_up = params
                .get("disposition")
                .and_then(|d| d.as_str())
                .map(|d| d == "steer" || d == "follow_up")
                .unwrap_or(false);
            if !is_steer_or_follow_up {
                process.active_run.store(true, Ordering::SeqCst);
                if process.mode == RookMode::Build {
                    write_dev_rook_build_hmr_guard(&process.workspace_path, true);
                }
            }
        } else if request.method == "session/new" && params.get("mode").is_none() {
            params["mode"] = serde_json::json!(process.mode.as_str());
        }
        let message =
            serde_json::json!({"jsonrpc":"2.0","id":id,"method":request.method,"params":params});
        let write_failed = process
            .stdin
            .lock()
            .map(|mut stdin| writeln!(stdin, "{message}").is_err())
            .unwrap_or(true);
        if write_failed {
            if request.method == "session/prompt" {
                process.active_run.store(false, Ordering::SeqCst);
                if process.mode == RookMode::Build {
                    write_dev_rook_build_hmr_guard(&process.workspace_path, false);
                }
            }
            process
                .pending
                .lock()
                .ok()
                .map(|mut waiting| waiting.remove(&id));
            if request.method == "provider/login" {
                if let Some(login_id) = login_id.as_deref() {
                    process.pending_auth_logins.remove(login_id);
                }
            }
            return Err(terminal_error(
                "rook_protocol_failed",
                "The provider or model request could not be sent.",
                &request.operation_id,
            ));
        }
        (id, receiver)
    };
    let response = match tokio::time::timeout(std::time::Duration::from_secs(300), receiver).await {
        Ok(Ok(response)) => response,
        Ok(Err(_)) => {
            process.lock().ok().and_then(|mut process| {
                if request.method == "provider/login" {
                    if let Some(login_id) = login_id.as_deref() {
                        process.pending_auth_logins.remove(login_id);
                    }
                }
                process
                    .pending
                    .lock()
                    .ok()
                    .map(|mut pending| pending.remove(&id))
            });
            return Err(terminal_error(
                "rook_protocol_failed",
                "Rook disconnected before completing the provider or model request.",
                &request.operation_id,
            ));
        }
        Err(_) => {
            process.lock().ok().and_then(|mut process| {
                if request.method == "provider/login" {
                    if let Some(login_id) = login_id.as_deref() {
                        process.pending_auth_logins.remove(login_id);
                    }
                }
                process
                    .pending
                    .lock()
                    .ok()
                    .map(|mut pending| pending.remove(&id))
            });
            return Err(terminal_error(
                "rook_protocol_timeout",
                "Rook did not answer the provider or model request.",
                &request.operation_id,
            ));
        }
    };
    if let Some(error) = response.get("error") {
        if request.method == "session/prompt" {
            if let Ok(p) = process.lock() {
                p.active_run.store(false, Ordering::SeqCst);
                if p.mode == RookMode::Build {
                    write_dev_rook_build_hmr_guard(&p.workspace_path, false);
                }
            }
            let _ = app.emit(
                "rook-event",
                serde_json::json!({
                    "sessionId": request.session_id,
                    "message": {
                        "method": "session/update",
                        "params": {
                            "event": {
                                "type": "error",
                                "message": error["message"].as_str().unwrap_or("Rook rejected prompt.")
                            }
                        }
                    }
                }),
            );
        }
        return Err(terminal_error(
            "rook_provider_error",
            error["message"]
                .as_str()
                .unwrap_or("Rook rejected the provider or model request."),
            &request.operation_id,
        ));
    }
    let result = response
        .get("result")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    if session_storage && matches!(request.method.as_str(), "session/new" | "session/load") {
        if let Some(active) = result["sessionId"].as_str() {
            let pool = open_domain_database(&app, &database).await?;
            save_rook_workspace_session(&pool, &workspace_path, active, &request.operation_id)
                .await?;
        }
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn respond_rook_auth_prompt(
    processes: tauri::State<'_, RookProcesses>,
    mut request: RookAuthPromptResponse,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !validate_operation_id(&request.session_id)
        || !request.prompt_id.starts_with("rook:auth:")
        || request.prompt_id.len() > 128
        || request.value.len() > 16_384
    {
        return Err(terminal_error(
            "invalid_rook_auth_response",
            "The sign-in response is invalid.",
            &request.operation_id,
        ));
    }
    if request.value.contains('\0') {
        return Err(terminal_error(
            "invalid_rook_auth_response",
            "The sign-in response contains an invalid character.",
            &request.operation_id,
        ));
    }
    let login_id = request
        .prompt_id
        .split(':')
        .nth(2)
        .unwrap_or_default()
        .to_owned();
    let encoded =
        serde_json::json!({"jsonrpc":"2.0","id":request.prompt_id,"result":{"value":request.value}})
            .to_string();
    let process = {
        let processes = processes.0.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                &request.operation_id,
            )
        })?;
        Arc::clone(processes.get(&request.session_id).ok_or_else(|| {
            terminal_error(
                "rook_session_missing",
                "This Rook Ask session is no longer active.",
                &request.operation_id,
            )
        })?)
    };
    let mut process = process.lock().map_err(|_| {
        terminal_error(
            "rook_busy",
            "This Rook session is temporarily unavailable.",
            &request.operation_id,
        )
    })?;
    process.pending_auth_logins.insert(login_id);
    let result = process
        .stdin
        .lock()
        .map_err(|_| {
            terminal_error(
                "rook_busy",
                "This Rook session is temporarily unavailable.",
                &request.operation_id,
            )
        })
        .and_then(|mut stdin| {
            writeln!(stdin, "{encoded}").map_err(|_| {
                terminal_error(
                    "rook_protocol_failed",
                    "The sign-in response could not be sent.",
                    &request.operation_id,
                )
            })
        });
    request.value.clear();
    result
}

#[tauri::command]
pub(crate) async fn open_rook_auth_url(
    app: tauri::AppHandle,
    request: RookAuthUrlRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_auth_url",
            "The sign-in link request is invalid.",
            &request.operation_id,
        ));
    }
    let parsed = tauri::Url::parse(&request.url).map_err(|_| {
        terminal_error(
            "invalid_auth_url",
            "The sign-in link is invalid.",
            &request.operation_id,
        )
    })?;
    if !auth_url_is_safe(&request.url) {
        return Err(terminal_error(
            "invalid_auth_url",
            "Only HTTP(S) sign-in links without embedded credentials may be opened.",
            &request.operation_id,
        ));
    }
    app.opener()
        .open_url(parsed.as_str(), None::<String>)
        .map_err(|_| {
            terminal_error(
                "opener_failed",
                "The system browser could not open the sign-in link.",
                &request.operation_id,
            )
        })
}

#[cfg(test)]
mod rook_prompt_image_tests {
    use super::*;

    fn image(mime_type: &str, data: &str) -> RookPromptImage {
        RookPromptImage {
            mime_type: mime_type.to_owned(),
            data: data.to_owned(),
        }
    }

    #[test]
    fn prompt_message_carries_images_only_when_attached() {
        let plain = rook_prompt_message("hi", "", &[]);
        assert!(plain["params"].get("images").is_none());

        let with_image = rook_prompt_message("hi", "", &[image("image/png", "iVBORw0K")]);
        assert_eq!(
            with_image["params"]["images"],
            serde_json::json!([{ "mimeType": "image/png", "data": "iVBORw0K" }])
        );
    }

    #[test]
    fn prompt_images_reject_unsupported_types_and_malformed_data() {
        assert!(prompt_images_are_valid(&[image("image/png", "iVBORw0K==")]));
        assert!(!prompt_images_are_valid(&[image(
            "image/svg+xml",
            "PHN2Zz4="
        )]));
        assert!(!prompt_images_are_valid(&[image("image/png", "")]));
        assert!(!prompt_images_are_valid(&[image(
            "image/png",
            "not base64!"
        )]));
        assert!(!prompt_images_are_valid(
            &(0..5)
                .map(|_| image("image/png", "iVBORw0K"))
                .collect::<Vec<_>>()
        ));
    }
}

#[cfg(test)]
mod rook_build_hmr_guard_tests {
    use super::*;

    #[test]
    fn writes_active_and_inactive_hmr_guard_markers() {
        let marker = std::env::temp_dir().join(format!(
            "laplace-hmr-guard-test-{}-{}.json",
            std::process::id(),
            now_ms()
        ));
        let workspace = PathBuf::from("/tmp/laplace-self");

        write_rook_build_hmr_guard_at(&marker, &workspace, true, 1_000);
        let active_json: serde_json::Value =
            serde_json::from_slice(&fs::read(&marker).unwrap()).unwrap();
        assert_eq!(active_json["workspacePath"], "/tmp/laplace-self");
        assert_eq!(active_json["active"], true);
        assert_eq!(active_json["updatedAtMs"], 1_000);

        write_rook_build_hmr_guard_at(&marker, &workspace, false, 2_500);
        let inactive_json: serde_json::Value =
            serde_json::from_slice(&fs::read(&marker).unwrap()).unwrap();
        assert_eq!(inactive_json["workspacePath"], "/tmp/laplace-self");
        assert_eq!(inactive_json["active"], false);
        assert_eq!(inactive_json["endedAtMs"], 2_500);

        let _ = fs::remove_file(&marker);
    }

    #[test]
    fn ephemeral_session_dir_is_isolated_and_cleaned_up() {
        let session_id = format!("test-{}-{}", std::process::id(), now_ms());
        let dir = ephemeral_rook_session_dir(&session_id);
        assert!(dir
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("laplace-rook-ephemeral-")));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("session.json"), b"{}").unwrap();
        assert!(dir.exists());

        cleanup_ephemeral_rook_session_dir(&dir);
        assert!(!dir.exists());
    }

    #[test]
    fn isolated_review_requires_ephemeral_ask_mode() {
        let mut req = RookRequest {
            schema_version: IPC_SCHEMA_VERSION,
            operation_id: "op-1".to_owned(),
            session_id: "sess-1".to_owned(),
            workspace_id: "/tmp".to_owned(),
            worktree_path: None,
            ephemeral: false,
            isolated_review: true,
            single_shot: false,
        };
        assert!(!validate_rook_request_flags(&req, RookMode::Ask));
        req.ephemeral = true;
        assert!(!validate_rook_request_flags(&req, RookMode::Build));
        assert!(validate_rook_request_flags(&req, RookMode::Ask));
    }

    #[test]
    fn single_shot_requires_ephemeral_ask_mode() {
        let mut req = RookRequest {
            schema_version: IPC_SCHEMA_VERSION,
            operation_id: "op-1".to_owned(),
            session_id: "sess-1".to_owned(),
            workspace_id: "/tmp".to_owned(),
            worktree_path: None,
            ephemeral: false,
            isolated_review: false,
            single_shot: true,
        };
        assert!(!validate_rook_request_flags(&req, RookMode::Ask));
        req.ephemeral = true;
        assert!(!validate_rook_request_flags(&req, RookMode::Build));
        assert!(validate_rook_request_flags(&req, RookMode::Ask));
    }

    #[test]
    fn builds_bounded_host_context_initialize_payload() {
        let mut annotations = Vec::new();
        for i in 0..40 {
            annotations.push(context::ContextAnnotationRecord {
                id: format!("a-{i}"),
                target_kind: "file".to_owned(),
                target_key: format!("src/f{i}.ts"),
                summary: format!("Note {i}"),
                provenance: "developer_confirmed".to_owned(),
                source_digest: "abc".to_owned(),
                stale: false,
                created_at: 0,
                updated_at: 0,
            });
        }
        let links = vec![context::ContextPinnedLinkRecord {
            id: "l-1".to_owned(),
            source_path: "src/a.ts".to_owned(),
            target_path: "src-tauri/src/lib.rs".to_owned(),
            relation_kind: "feeds".to_owned(),
            note: "Tauri IPC".to_owned(),
            source_digest: "def".to_owned(),
            stale: false,
            created_at: 0,
            updated_at: 0,
        }];
        let host = build_rook_host_context(&annotations, &links).unwrap();
        assert_eq!(host["annotations"].as_array().unwrap().len(), 32);
        assert_eq!(host["pinnedLinks"].as_array().unwrap().len(), 1);
        let init = build_rook_initialize_message(Some(host), true, true);
        assert_eq!(init["method"], "initialize");
        assert_eq!(init["params"]["protocolVersion"], 1);
        assert_eq!(init["params"]["ephemeral"], true);
        assert_eq!(init["params"]["singleShot"], true);
        assert_eq!(
            init["params"]["hostContext"]["pinnedLinks"][0]["relationKind"],
            "feeds"
        );
        let empty_init =
            build_rook_initialize_message(build_rook_host_context(&[], &[]), false, false);
        assert!(empty_init["params"].get("hostContext").is_none());
        assert!(empty_init["params"].get("ephemeral").is_none());
        assert!(empty_init["params"].get("singleShot").is_none());
    }
}
