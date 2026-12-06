use super::*;
use std::collections::{BTreeMap, HashSet};

const MAX_SKILL_INSPECT_BYTES: usize = 64 * 1024;
const RPC_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
// Sign-in waits for the browser; Rook gives up on a redirect prompt after five minutes.
const MCP_ACTION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(330);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilitySkillSummary {
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) scope: String,
    pub(crate) precedence: String,
    pub(crate) base_dir: String,
    pub(crate) skill_file_path: String,
    pub(crate) digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilityMcpServerSummary {
    pub(crate) name: String,
    pub(crate) scope: String,
    pub(crate) source_path: String,
    pub(crate) override_path: Option<String>,
    pub(crate) transport: String,
    pub(crate) target: String,
    pub(crate) configured: String,
    pub(crate) config_enabled: bool,
    pub(crate) enabled: bool,
    pub(crate) connected: bool,
    pub(crate) connection_status: String,
    pub(crate) connection_note: String,
    pub(crate) authorization_policy: String,
    pub(crate) authorization_note: String,
    pub(crate) exposure: String,
    pub(crate) redacted_headers: Vec<String>,
    pub(crate) errors: Vec<String>,
    /// `None` for http/invalid servers; `Some` for stdio commands probed without executing.
    #[serde(default)]
    pub(crate) binary_available: Option<bool>,
    /// stdio command and secret-redacted args, so the editor can detect lossy edits.
    #[serde(default)]
    pub(crate) command: Option<String>,
    #[serde(default)]
    pub(crate) args: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilityWorkspaceProviderSummary {
    pub(crate) id: String,
    pub(crate) endpoint: Option<String>,
    pub(crate) endpoint_fingerprint: String,
    pub(crate) missing_environment_variables: Vec<String>,
    pub(crate) source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RookParityItem {
    pub(crate) id: String,
    pub(crate) feature: String,
    pub(crate) status: String,
    pub(crate) detail: String,
    #[serde(default)]
    pub(crate) terminal_command: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilityActivityRecord {
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) session_id: Option<String>,
    pub(crate) capability_kind: String,
    pub(crate) capability_name: String,
    pub(crate) source_scope: String,
    pub(crate) decision: String,
    pub(crate) detail: String,
    pub(crate) created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SkillDirectories {
    pub(crate) project: String,
    pub(crate) global: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilitiesSnapshot {
    pub(crate) runtime_source: String,
    pub(crate) arbitrary_mcp_enabled: bool,
    pub(crate) project_trusted: bool,
    pub(crate) unreviewed_project_changes: bool,
    pub(crate) changed_project_areas: Vec<String>,
    pub(crate) acknowledged_at: Option<i64>,
    pub(crate) skill_directories: SkillDirectories,
    pub(crate) mcp_config_paths: SkillDirectories,
    pub(crate) skills: Vec<CapabilitySkillSummary>,
    pub(crate) mcp_servers: Vec<CapabilityMcpServerSummary>,
    pub(crate) mcp_errors: Vec<String>,
    pub(crate) workspace_providers: Vec<CapabilityWorkspaceProviderSummary>,
    pub(crate) parity_inventory: Vec<RookParityItem>,
    pub(crate) recent_activity: Vec<CapabilityActivityRecord>,
    #[serde(default)]
    pub(crate) external_skills: Vec<CapabilityExternalSkillSummary>,
    #[serde(default)]
    pub(crate) steering_files: Vec<CapabilitySteeringFile>,
    #[serde(default)]
    pub(crate) subagents: Vec<CapabilitySubagentSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilitySubagentSummary {
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) source: String,
    pub(crate) tools: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilityExternalSkillSummary {
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) source_kind: String,
    pub(crate) source_path: String,
    pub(crate) dir_name: String,
    pub(crate) digest: String,
    /// `not_in_rook` | `synced` | `drifted`
    pub(crate) sync_status: String,
    pub(crate) rook_scope: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CapabilitySteeringFile {
    pub(crate) label: String,
    pub(crate) relative_path: String,
    pub(crate) exists: bool,
    pub(crate) digest: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveSkillRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    scope: String,
    slug: String,
    content: String,
    #[serde(default)]
    overwrite: bool,
    #[serde(default)]
    publish_to_agents: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeleteSkillRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    scope: String,
    name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportExternalSkillRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    source_kind: String,
    dir_name: String,
    target_scope: String,
    #[serde(default)]
    overwrite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SkillInspectResult {
    pub(crate) name: String,
    pub(crate) scope: String,
    pub(crate) skill_file_path: String,
    pub(crate) digest: String,
    pub(crate) content: String,
    pub(crate) truncated: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InspectSkillRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    name: String,
    scope: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateMcpServerRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    action: String,
    scope: String,
    name: String,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    transport: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Option<Vec<String>>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecordCapabilityActivityRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    #[serde(default)]
    session_id: Option<String>,
    capability_kind: String,
    capability_name: String,
    source_scope: String,
    decision: String,
    #[serde(default)]
    detail: String,
}

fn default_subagent_profiles() -> Vec<CapabilitySubagentSummary> {
    vec![
        CapabilitySubagentSummary {
            name: "explorer".to_owned(),
            description: "Fast read-only repository discovery for files, symbols, and call sites."
                .to_owned(),
            source: "builtin".to_owned(),
            tools: vec![
                "read".to_owned(),
                "find".to_owned(),
                "ls".to_owned(),
                "rook_search".to_owned(),
                "rook_map".to_owned(),
                "rook_code".to_owned(),
                "rook_inspect".to_owned(),
            ],
        },
        CapabilitySubagentSummary {
            name: "reviewer".to_owned(),
            description:
                "Independent read-only review for bugs, regressions, and contract mismatches."
                    .to_owned(),
            source: "builtin".to_owned(),
            tools: vec![
                "read".to_owned(),
                "rook_inspect".to_owned(),
                "rook_search".to_owned(),
                "rook_code".to_owned(),
            ],
        },
        CapabilitySubagentSummary {
            name: "verifier".to_owned(),
            description:
                "Read-only test & verification planner identifying relevant suites and gaps."
                    .to_owned(),
            source: "builtin".to_owned(),
            tools: vec![
                "read".to_owned(),
                "find".to_owned(),
                "rook_search".to_owned(),
                "rook_code".to_owned(),
                "rook_inspect".to_owned(),
            ],
        },
    ]
}

fn load_subagent_summaries(root: &Path) -> Vec<CapabilitySubagentSummary> {
    let mut include_builtins = true;
    let mut project_profiles: Vec<CapabilitySubagentSummary> = Vec::new();
    let agents_path = root.join(".rook").join("agents.json");
    if let Ok(raw) = fs::read_to_string(&agents_path) {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(flag) = parsed.get("includeBuiltins").and_then(|v| v.as_bool()) {
                include_builtins = flag;
            }
            if let Some(items) = parsed.get("agents").and_then(|v| v.as_array()) {
                for item in items {
                    let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let Some(description) = item.get("description").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let tools = item
                        .get("tools")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|t| t.as_str().map(str::to_owned))
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_else(|| {
                            vec![
                                "read".to_owned(),
                                "find".to_owned(),
                                "ls".to_owned(),
                                "rook_inspect".to_owned(),
                                "rook_search".to_owned(),
                                "rook_map".to_owned(),
                                "rook_code".to_owned(),
                            ]
                        });
                    project_profiles.push(CapabilitySubagentSummary {
                        name: name.to_owned(),
                        description: description.to_owned(),
                        source: "project".to_owned(),
                        tools,
                    });
                }
            }
        }
    }
    if !include_builtins {
        return project_profiles;
    }
    for builtin in default_subagent_profiles() {
        if !project_profiles.iter().any(|p| p.name == builtin.name) {
            project_profiles.push(builtin);
        }
    }
    project_profiles
}

fn default_parity_inventory() -> Vec<RookParityItem> {
    vec![
        RookParityItem {
            id: "provider-auth".to_owned(),
            feature: "Provider sign-in / sign-out".to_owned(),
            status: "native".to_owned(),
            detail: "Managed natively in Rook picker via stdio provider/login and provider/logout.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "model-selection".to_owned(),
            feature: "Model catalog & selection".to_owned(),
            status: "native".to_owned(),
            detail: "Rook-owned catalog and active model selection via model/list and model/select.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "ask-build-sessions".to_owned(),
            feature: "Ask & Build sessions with OS sandbox".to_owned(),
            status: "native".to_owned(),
            detail: "Process-pinned Ask (read-only) and Build (Seatbelt/bwrap sandbox) sessions.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "skills-inspect".to_owned(),
            feature: "Skills discovery & read-only SKILL.md inspection".to_owned(),
            status: "native".to_owned(),
            detail: "Inspects .rook/skills and ~/.rook/skills with precedence and digest provenance without executing skills.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "skills-manage".to_owned(),
            feature: "Install / remove skills from Git or local path".to_owned(),
            status: "terminal_handoff".to_owned(),
            detail: "Use Rook CLI in Terminal to install or remove skill directories.".to_owned(),
            terminal_command: Some("rook skills list".to_owned()),
        },
        RookParityItem {
            id: "mcp-config".to_owned(),
            feature: "MCP server configuration (mcp.json)".to_owned(),
            status: "native".to_owned(),
            detail: "Reads and edits Pi/Rook global and trusted project mcp.json files with secret redaction.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "mcp-runtime".to_owned(),
            feature: "Live MCP tool execution".to_owned(),
            status: "native".to_owned(),
            detail: "Runs in Rook stdio sessions with per-call approval in Ask mode; sign-in and status are native. Isolated security review never loads MCP.".to_owned(),
            terminal_command: None,
        },
        RookParityItem {
            id: "project-memory".to_owned(),
            feature: "Repository memory & context compaction".to_owned(),
            status: "terminal_handoff".to_owned(),
            detail: "Interactive /memory and /compact workflows run in Rook Terminal.".to_owned(),
            terminal_command: Some("rook".to_owned()),
        },
        RookParityItem {
            id: "worktrees".to_owned(),
            feature: "Rook CLI worktree commands".to_owned(),
            status: "terminal_handoff".to_owned(),
            detail: "Laplace edits directly in the open repository; use Rook Terminal for manual worktrees.".to_owned(),
            terminal_command: Some("rook worktree list".to_owned()),
        },
    ]
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn rook_skill_dirs(root: &Path) -> (PathBuf, PathBuf) {
    let project = root.join(".rook").join("skills");
    let global_root = std::env::var_os("ROOK_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".rook"));
    (project, global_root.join("skills"))
}

fn mcp_config_paths(root: &Path) -> (PathBuf, PathBuf) {
    let project = root.join(".pi").join("mcp.json");
    (project, pi_agent_dir().join("mcp.json"))
}

pub(crate) fn pi_agent_dir() -> PathBuf {
    std::env::var_os("PI_CODING_AGENT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".pi").join("agent"))
}

fn sha256_bytes(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn parse_skill_frontmatter(content: &str, fallback_name: &str) -> (String, String) {
    let mut name = fallback_name.to_owned();
    let mut description = String::new();
    let trimmed = content.trim_start_matches('\u{feff}');
    if let Some(rest) = trimmed.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let block = &rest[..end];
            for line in block.lines() {
                if let Some((key, value)) = line.split_once(':') {
                    let clean = value.trim().trim_matches('"').trim_matches('\'');
                    match key.trim() {
                        "name" if !clean.is_empty() => name = clean.to_owned(),
                        "description" if !clean.is_empty() => description = clean.to_owned(),
                        _ => {}
                    }
                }
            }
        }
    }
    (name, description)
}

fn scan_skills_in_dir(
    dir: &Path,
    scope: &str,
    seen: &mut HashSet<String>,
    out: &mut Vec<CapabilitySkillSummary>,
) {
    let Ok(meta) = fs::symlink_metadata(dir) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return;
    }
    let Ok(canonical_dir) = fs::canonicalize(dir) else {
        return;
    };
    let Ok(entries) = fs::read_dir(&canonical_dir) else {
        return;
    };
    let mut child_paths: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|entry| entry.path()))
        .collect();
    child_paths.sort();

    for path in child_paths {
        let Ok(child_meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if child_meta.file_type().is_symlink() || !child_meta.is_dir() {
            continue;
        }
        let skill_file = path.join("SKILL.md");
        let Ok(file_meta) = fs::symlink_metadata(&skill_file) else {
            continue;
        };
        if file_meta.file_type().is_symlink() || !file_meta.is_file() {
            continue;
        }
        let Ok(canonical_file) = fs::canonicalize(&skill_file) else {
            continue;
        };
        if !canonical_file.starts_with(&canonical_dir) {
            continue;
        }
        let Ok(bytes) = fs::read(&canonical_file) else {
            continue;
        };
        let fallback_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("skill");
        let text = String::from_utf8_lossy(&bytes);
        let (name, description) = parse_skill_frontmatter(&text, fallback_name);
        let precedence = if seen.insert(name.clone()) {
            "active".to_owned()
        } else {
            "shadowed".to_owned()
        };
        out.push(CapabilitySkillSummary {
            name,
            description,
            scope: scope.to_owned(),
            precedence,
            base_dir: path.to_string_lossy().into_owned(),
            skill_file_path: canonical_file.to_string_lossy().into_owned(),
            digest: sha256_bytes(&bytes),
        });
    }
}

fn sanitize_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("MCP HTTP transport requires an http:// or https:// URL.".to_owned());
    }
    let scheme_end = trimmed.find("://").unwrap() + 3;
    let rest = &trimmed[scheme_end..];
    let authority_end = rest.find('/').unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.contains('@') {
        return Err("Embedded URL credentials are not allowed in mcp.json.".to_owned());
    }
    if authority.is_empty() {
        return Err("Invalid HTTP(S) URL.".to_owned());
    }
    Ok(trimmed.to_owned())
}

fn redact_cli_args(args: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(args.len());
    for (idx, arg) in args.iter().enumerate() {
        let prev_sensitive = idx > 0 && {
            let p = args[idx - 1].to_ascii_lowercase();
            p.contains("token")
                || p.contains("key")
                || p.contains("secret")
                || p.contains("password")
                || p.contains("auth")
        };
        let lower = arg.to_ascii_lowercase();
        let arg_sensitive = lower.starts_with("--token=")
            || lower.starts_with("--api-key=")
            || lower.starts_with("--secret=")
            || lower.starts_with("--password=")
            || lower.contains("bearer ")
            || arg.starts_with("sk-")
            || arg.starts_with("ghp_");
        if prev_sensitive || arg_sensitive {
            if let Some(eq) = arg.find('=') {
                out.push(format!("{}[redacted]", &arg[..=eq]));
            } else {
                out.push("[redacted]".to_owned());
            }
        } else {
            out.push(arg.clone());
        }
    }
    out
}

fn parse_mcp_json_file(
    path: &Path,
    scope: &str,
    entries: &mut BTreeMap<String, (String, String, Option<String>, serde_json::Value)>,
    errors: &mut Vec<String>,
) {
    if !path.is_file() {
        return;
    }
    let Ok(raw) = fs::read_to_string(path) else {
        errors.push(format!("{}: could not be read.", path.display()));
        return;
    };
    let parsed: serde_json::Value = match serde_json::from_str(raw.trim_start_matches('\u{feff}')) {
        Ok(value) => value,
        Err(err) => {
            errors.push(format!("{}: invalid JSON ({err})", path.display()));
            return;
        }
    };
    let Some(obj) = parsed.as_object() else {
        errors.push(format!(
            "{}: expected a JSON object with \"mcpServers\".",
            path.display()
        ));
        return;
    };
    let Some(servers) = obj.get("mcpServers").and_then(|v| v.as_object()) else {
        return;
    };
    let path_str = path.to_string_lossy().into_owned();
    for (name, value) in servers {
        let Some(server_obj) = value.as_object() else {
            errors.push(format!(
                "{}: server \"{name}\" must be an object.",
                path_str
            ));
            continue;
        };
        let is_override = scope == "project"
            && !server_obj.contains_key("command")
            && !server_obj.contains_key("url")
            && !server_obj.contains_key("type");
        if is_override {
            if let Some((orig_scope, orig_source, _, orig_val)) = entries.get(name).cloned() {
                let mut merged = orig_val.as_object().cloned().unwrap_or_default();
                for (k, v) in server_obj {
                    merged.insert(k.clone(), v.clone());
                }
                entries.insert(
                    name.clone(),
                    (
                        orig_scope,
                        orig_source,
                        Some(path_str.clone()),
                        serde_json::Value::Object(merged),
                    ),
                );
            } else {
                errors.push(format!(
                    "{}: project override \"{name}\" requires a global server or a command/url.",
                    path_str
                ));
            }
            continue;
        }
        entries.insert(
            name.clone(),
            (scope.to_owned(), path_str.clone(), None, value.clone()),
        );
    }
}

fn summarize_mcp_server(
    name: String,
    scope: String,
    source_path: String,
    override_path: Option<String>,
    raw: &serde_json::Value,
    project_trusted: bool,
) -> CapabilityMcpServerSummary {
    let mut errors = Vec::new();
    let config_enabled = raw.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
    let exposure = raw
        .get("exposure")
        .and_then(|v| v.as_str())
        .unwrap_or("codemode")
        .to_owned();
    let mut redacted_headers = Vec::new();
    if let Some(headers) = raw.get("headers").and_then(|v| v.as_object()) {
        for key in headers.keys() {
            redacted_headers.push(format!("{key} (redacted)"));
        }
    }
    if let Some(env_map) = raw.get("env").and_then(|v| v.as_object()) {
        for key in env_map.keys() {
            redacted_headers.push(format!("env:{key} (redacted)"));
        }
    }

    let command_field = raw
        .get("command")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let binary_available = command_field.as_deref().map(command_on_path);
    let args_field = redact_cli_args(
        &raw.get("args")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::to_owned))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default(),
    );

    let (transport, target) = if let Some(cmd) = raw
        .get("command")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let args: Vec<String> = raw
            .get("args")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let redacted = redact_cli_args(&args);
        let full = if redacted.is_empty() {
            cmd.to_owned()
        } else {
            format!("{cmd} {}", redacted.join(" "))
        };
        ("stdio".to_owned(), full)
    } else if let Some(url) = raw
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if scope == "project" && raw.get("auth").is_some() {
            errors.push(
                "Project mcp.json cannot set \"auth\"; define auth only in global mcp.json."
                    .to_owned(),
            );
        }
        match sanitize_http_url(url) {
            Ok(clean) => ("http".to_owned(), clean),
            Err(err) => {
                errors.push(err);
                ("invalid".to_owned(), "[invalid or redacted URL]".to_owned())
            }
        }
    } else {
        errors.push(
            "Server entry must define either a non-empty \"command\" (stdio) or \"url\" (http)."
                .to_owned(),
        );
        ("invalid".to_owned(), "(unconfigured)".to_owned())
    };

    let configured = if errors.is_empty() {
        "valid".to_owned()
    } else {
        "invalid".to_owned()
    };
    let effective_enabled =
        configured == "valid" && config_enabled && (scope == "global" || project_trusted);

    let (connection_status, connection_note) = if configured == "invalid" {
        (
            "invalid_config".to_owned(),
            errors
                .first()
                .cloned()
                .unwrap_or_else(|| "Configuration is invalid.".to_owned()),
        )
    } else if scope == "project" && !project_trusted {
        (
            "untrusted_project".to_owned(),
            "Project MCP configuration is inactive until this workspace is trusted.".to_owned(),
        )
    } else if !config_enabled {
        ("disabled".to_owned(), "Disabled in mcp.json.".to_owned())
    } else {
        (
            "not_connected".to_owned(),
            "Not connected until a Rook session starts. Live status and sign-in appear once it runs.".to_owned(),
        )
    };

    CapabilityMcpServerSummary {
        name,
        scope,
        source_path,
        override_path,
        transport,
        target,
        configured,
        config_enabled,
        enabled: effective_enabled,
        connected: false,
        connection_status,
        connection_note,
        authorization_policy: "approval_required".to_owned(),
        authorization_note:
            "Enabled is not authorized: Rook enforces per-call or session approval before invoking any MCP tool."
                .to_owned(),
        exposure,
        redacted_headers,
        errors,
        binary_available,
        command: command_field,
        args: args_field,
    }
}

fn scan_workspace_providers(root: &Path) -> Vec<CapabilityWorkspaceProviderSummary> {
    let models_path = root.join("models.json");
    let Ok(raw) = fs::read_to_string(&models_path) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Vec::new();
    };
    let Some(providers) = parsed.get("providers").and_then(|v| v.as_object()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (id, value) in providers {
        let endpoint = value
            .get("baseUrl")
            .and_then(|v| v.as_str())
            .map(str::to_owned);
        let mut missing = Vec::new();
        if let Some(api_key) = value.get("apiKey").and_then(|v| v.as_str()) {
            if let Some(var_name) = api_key.strip_prefix('$') {
                if std::env::var_os(var_name).is_none() {
                    missing.push(var_name.to_owned());
                }
            }
        }
        let fingerprint = sha256_bytes(value.to_string().as_bytes())[..16].to_owned();
        out.push(CapabilityWorkspaceProviderSummary {
            id: id.clone(),
            endpoint,
            endpoint_fingerprint: fingerprint,
            missing_environment_variables: missing,
            source: "workspace".to_owned(),
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn compute_project_capability_digests(root: &Path) -> (String, String, String) {
    let mut skills_hasher = Sha256::new();
    let project_skills_dir = root.join(".rook").join("skills");
    let mut seen = HashSet::new();
    let mut project_skills = Vec::new();
    scan_skills_in_dir(
        &project_skills_dir,
        "project",
        &mut seen,
        &mut project_skills,
    );
    for skill in &project_skills {
        skills_hasher.update(skill.name.as_bytes());
        skills_hasher.update(b":");
        skills_hasher.update(skill.digest.as_bytes());
        skills_hasher.update(b"\n");
    }
    let skills_digest = if project_skills.is_empty() {
        String::new()
    } else {
        format!("{:x}", skills_hasher.finalize())
    };

    let mcp_digest = fs::read(root.join(".pi").join("mcp.json"))
        .map(|bytes| sha256_bytes(&bytes))
        .unwrap_or_default();

    let providers_digest = fs::read(root.join("models.json"))
        .map(|bytes| sha256_bytes(&bytes))
        .unwrap_or_default();

    (skills_digest, mcp_digest, providers_digest)
}

async fn check_workspace_trust(
    pool: &SqlitePool,
    trusted: &TrustedWorkspaces,
    root: &Path,
) -> bool {
    if trusted.contains(root).unwrap_or(false) {
        return true;
    }
    let row = sqlx::query("SELECT project_id FROM trusted_workspaces WHERE project_id = ?")
        .bind(root.to_string_lossy().as_ref())
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
    if row.is_some() {
        if let Ok(mut guard) = trusted.0.lock() {
            guard.insert(root.to_string_lossy().into_owned());
        }
        return true;
    }
    false
}

async fn send_rook_workspace_rpc(
    processes: &RookProcesses,
    root: &Path,
    method: &str,
    params: serde_json::Value,
    operation_id: &str,
    timeout: std::time::Duration,
) -> Result<Option<serde_json::Value>, IpcError> {
    let target_process = {
        let guard = processes.0.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook sessions are temporarily unavailable.",
                operation_id,
            )
        })?;
        guard.values().find_map(|proc_arc| {
            let matches = proc_arc
                .lock()
                .map(|p| p.workspace_path == root)
                .unwrap_or(false);
            matches.then(|| Arc::clone(proc_arc))
        })
    };
    let Some(process) = target_process else {
        return Ok(None);
    };

    let (id, receiver) = {
        let guard = process.lock().map_err(|_| {
            terminal_error(
                "rook_busy",
                "Rook session is temporarily unavailable.",
                operation_id,
            )
        })?;
        let id = guard.next_request.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = tokio::sync::oneshot::channel();
        guard
            .pending
            .lock()
            .map_err(|_| {
                terminal_error(
                    "rook_busy",
                    "Rook responses are temporarily unavailable.",
                    operation_id,
                )
            })?
            .insert(id, sender);
        let message = serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let write_failed = guard
            .stdin
            .lock()
            .map(|mut stdin| writeln!(stdin, "{message}").is_err())
            .unwrap_or(true);
        if write_failed {
            let _ = guard.pending.lock().map(|mut m| m.remove(&id));
            return Err(terminal_error(
                "rook_protocol_failed",
                "Could not send capability request to Rook.",
                operation_id,
            ));
        }
        (id, receiver)
    };

    let response = match tokio::time::timeout(timeout, receiver).await {
        Ok(Ok(response)) => response,
        _ => {
            if let Ok(guard) = process.lock() {
                let _ = guard.pending.lock().map(|mut m| m.remove(&id));
            }
            return Err(terminal_error(
                "rook_protocol_timeout",
                "Rook did not respond to the capability request in time.",
                operation_id,
            ));
        }
    };
    if !response["error"].is_null() {
        let code = response["error"]["code"].as_i64().unwrap_or(0);
        if code == -32601 {
            // Older Rook checkout without capabilities RPCs -> allow fallback
            return Ok(None);
        }
        return Err(terminal_error(
            "rook_capability_error",
            response["error"]["message"]
                .as_str()
                .unwrap_or("Rook rejected the capability request."),
            operation_id,
        ));
    }
    Ok(Some(response["result"].clone()))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpRuntimeServer {
    pub(crate) name: String,
    pub(crate) state: String,
    pub(crate) tool_count: Option<u32>,
    pub(crate) exposure: String,
    pub(crate) error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpRuntimeNotice {
    pub(crate) level: String,
    pub(crate) message: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpRuntimeStatus {
    pub(crate) live: bool,
    pub(crate) servers: Vec<McpRuntimeServer>,
    pub(crate) issues: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpActionRequest {
    schema_version: u16,
    operation_id: String,
    project_id: String,
    action: String,
    server_name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpActionResult {
    pub(crate) notices: Vec<McpRuntimeNotice>,
}

fn is_valid_mcp_server_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

fn parse_mcp_runtime_status(value: &serde_json::Value) -> McpRuntimeStatus {
    McpRuntimeStatus {
        live: true,
        servers: serde_json::from_value(value["servers"].clone()).unwrap_or_default(),
        issues: serde_json::from_value(value["issues"].clone()).unwrap_or_default(),
    }
}

#[tauri::command]
pub(crate) async fn get_mcp_runtime_status(
    processes: tauri::State<'_, RookProcesses>,
    request: GitRequest,
) -> Result<McpRuntimeStatus, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_mcp_status_request",
            "The MCP status request is invalid.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    let status = send_rook_workspace_rpc(
        &processes,
        &root,
        "mcp/status",
        serde_json::json!({}),
        &request.operation_id,
        RPC_TIMEOUT,
    )
    .await?;
    Ok(status
        .as_ref()
        .map(parse_mcp_runtime_status)
        .unwrap_or_default())
}

#[tauri::command]
pub(crate) async fn run_mcp_server_action(
    processes: tauri::State<'_, RookProcesses>,
    request: McpActionRequest,
) -> Result<McpActionResult, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !matches!(request.action.as_str(), "login" | "logout" | "reconnect")
        || !is_valid_mcp_server_name(&request.server_name)
    {
        return Err(terminal_error(
            "invalid_mcp_action",
            "MCP action and server name are required.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    let result = send_rook_workspace_rpc(
        &processes,
        &root,
        "mcp/action",
        serde_json::json!({ "action": request.action, "name": request.server_name }),
        &request.operation_id,
        MCP_ACTION_TIMEOUT,
    )
    .await?;
    let Some(value) = result else {
        return Err(terminal_error(
            "rook_session_unavailable",
            "Start a Rook chat in this workspace before managing MCP servers.",
            &request.operation_id,
        ));
    };
    Ok(McpActionResult {
        notices: serde_json::from_value(value["notices"].clone()).unwrap_or_default(),
    })
}

fn build_disk_snapshot(root: &Path, project_trusted: bool) -> CapabilitiesSnapshot {
    let (project_skills_dir, global_skills_dir) = rook_skill_dirs(root);
    let (project_mcp_path, global_mcp_path) = mcp_config_paths(root);

    let mut seen = HashSet::new();
    let mut skills = Vec::new();
    scan_skills_in_dir(&project_skills_dir, "project", &mut seen, &mut skills);
    scan_skills_in_dir(&global_skills_dir, "global", &mut seen, &mut skills);

    let mut entries = BTreeMap::new();
    let mut mcp_errors = Vec::new();
    parse_mcp_json_file(&global_mcp_path, "global", &mut entries, &mut mcp_errors);
    parse_mcp_json_file(&project_mcp_path, "project", &mut entries, &mut mcp_errors);
    let mcp_servers = entries
        .into_iter()
        .map(|(name, (scope, source_path, override_path, raw))| {
            summarize_mcp_server(
                name,
                scope,
                source_path,
                override_path,
                &raw,
                project_trusted,
            )
        })
        .collect();

    let workspace_providers = scan_workspace_providers(root);

    CapabilitiesSnapshot {
        runtime_source: "disk_fallback".to_owned(),
        arbitrary_mcp_enabled: false,
        project_trusted,
        unreviewed_project_changes: false,
        changed_project_areas: Vec::new(),
        acknowledged_at: None,
        skill_directories: SkillDirectories {
            project: project_skills_dir.to_string_lossy().into_owned(),
            global: global_skills_dir.to_string_lossy().into_owned(),
        },
        mcp_config_paths: SkillDirectories {
            project: project_mcp_path.to_string_lossy().into_owned(),
            global: global_mcp_path.to_string_lossy().into_owned(),
        },
        skills,
        mcp_servers,
        mcp_errors,
        workspace_providers,
        parity_inventory: default_parity_inventory(),
        recent_activity: Vec::new(),
        external_skills: Vec::new(),
        steering_files: Vec::new(),
        subagents: load_subagent_summaries(root),
    }
}

async fn attach_review_and_activity(
    pool: &SqlitePool,
    root: &Path,
    snapshot: &mut CapabilitiesSnapshot,
) {
    let project_id = root.to_string_lossy().into_owned();
    let (skills_digest, mcp_digest, providers_digest) = compute_project_capability_digests(root);
    let has_any_project_caps =
        !skills_digest.is_empty() || !mcp_digest.is_empty() || !providers_digest.is_empty();

    let saved = sqlx::query(
        "SELECT skills_digest, mcp_digest, providers_digest, acknowledged_at FROM workspace_capability_reviews WHERE project_id = ?",
    )
    .bind(&project_id)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let mut changed_areas = Vec::new();
    match saved {
        Some(row) => {
            let prev_skills: String = row.try_get("skills_digest").unwrap_or_default();
            let prev_mcp: String = row.try_get("mcp_digest").unwrap_or_default();
            let prev_providers: String = row.try_get("providers_digest").unwrap_or_default();
            snapshot.acknowledged_at = row.try_get("acknowledged_at").ok();
            if prev_skills != skills_digest && !skills_digest.is_empty() {
                changed_areas.push(".rook/skills".to_owned());
            }
            if prev_mcp != mcp_digest && !mcp_digest.is_empty() {
                changed_areas.push(".pi/mcp.json".to_owned());
            }
            if prev_providers != providers_digest && !providers_digest.is_empty() {
                changed_areas.push("models.json".to_owned());
            }
        }
        None if has_any_project_caps => {
            if !skills_digest.is_empty() {
                changed_areas.push(".rook/skills".to_owned());
            }
            if !mcp_digest.is_empty() {
                changed_areas.push(".pi/mcp.json".to_owned());
            }
            if !providers_digest.is_empty() {
                changed_areas.push("models.json".to_owned());
            }
        }
        None => {}
    }

    snapshot.unreviewed_project_changes = !changed_areas.is_empty();
    snapshot.changed_project_areas = changed_areas;
    snapshot.external_skills = scan_external_skills(root, &snapshot.skills);
    snapshot.steering_files = steering_files(root);

    let activity_rows = sqlx::query(
        "SELECT id, project_id, session_id, capability_kind, capability_name, source_scope, decision, detail, created_at FROM capability_activity WHERE project_id = ? ORDER BY created_at DESC LIMIT 30",
    )
    .bind(&project_id)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    snapshot.recent_activity = activity_rows
        .into_iter()
        .map(|row| CapabilityActivityRecord {
            id: row.try_get("id").unwrap_or_default(),
            project_id: row.try_get("project_id").unwrap_or_default(),
            session_id: row.try_get("session_id").ok(),
            capability_kind: row.try_get("capability_kind").unwrap_or_default(),
            capability_name: row.try_get("capability_name").unwrap_or_default(),
            source_scope: row.try_get("source_scope").unwrap_or_default(),
            decision: row.try_get("decision").unwrap_or_default(),
            detail: row.try_get("detail").unwrap_or_default(),
            created_at: row.try_get("created_at").unwrap_or_default(),
        })
        .collect();
}

fn parse_rook_snapshot_json(
    value: serde_json::Value,
    fallback: &CapabilitiesSnapshot,
) -> CapabilitiesSnapshot {
    CapabilitiesSnapshot {
        runtime_source: "rook_stdio".to_owned(),
        arbitrary_mcp_enabled: value["arbitraryMcpEnabled"].as_bool().unwrap_or(false),
        project_trusted: fallback.project_trusted,
        unreviewed_project_changes: false,
        changed_project_areas: Vec::new(),
        acknowledged_at: None,
        skill_directories: serde_json::from_value(value["skillDirectories"].clone())
            .unwrap_or_else(|_| fallback.skill_directories.clone()),
        mcp_config_paths: serde_json::from_value(value["mcpConfigPaths"].clone())
            .unwrap_or_else(|_| fallback.mcp_config_paths.clone()),
        skills: serde_json::from_value(value["skills"].clone())
            .unwrap_or_else(|_| fallback.skills.clone()),
        mcp_servers: serde_json::from_value(value["mcpServers"].clone())
            .unwrap_or_else(|_| fallback.mcp_servers.clone()),
        mcp_errors: serde_json::from_value(value["mcpErrors"].clone())
            .unwrap_or_else(|_| fallback.mcp_errors.clone()),
        workspace_providers: serde_json::from_value(value["workspaceProviders"].clone())
            .unwrap_or_else(|_| fallback.workspace_providers.clone()),
        parity_inventory: serde_json::from_value(value["parityInventory"].clone())
            .unwrap_or_else(|_| default_parity_inventory()),
        recent_activity: Vec::new(),
        external_skills: Vec::new(),
        steering_files: Vec::new(),
        subagents: serde_json::from_value(value["subagents"].clone())
            .unwrap_or_else(|_| fallback.subagents.clone()),
    }
}

#[tauri::command]
pub(crate) async fn get_capabilities_snapshot(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: GitRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_capabilities_request",
            "The capabilities request is invalid.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    snapshot_for_root(
        &app,
        &db,
        &trusted,
        &processes,
        &root,
        &request.operation_id,
    )
    .await
}

async fn snapshot_for_root(
    app: &tauri::AppHandle,
    db: &DomainDatabase,
    trusted: &TrustedWorkspaces,
    processes: &RookProcesses,
    root: &Path,
    operation_id: &str,
) -> Result<CapabilitiesSnapshot, IpcError> {
    let pool = open_domain_database(app, db).await?;
    let project_trusted = check_workspace_trust(&pool, trusted, root).await;
    let fallback = build_disk_snapshot(root, project_trusted);

    let mut snapshot = match send_rook_workspace_rpc(
        processes,
        root,
        "capabilities/snapshot",
        serde_json::json!({ "projectTrusted": project_trusted }),
        operation_id,
        RPC_TIMEOUT,
    )
    .await
    {
        Ok(Some(value)) => parse_rook_snapshot_json(value, &fallback),
        _ => fallback,
    };

    attach_review_and_activity(&pool, root, &mut snapshot).await;
    Ok(snapshot)
}

#[tauri::command]
pub(crate) async fn inspect_skill_source(
    processes: tauri::State<'_, RookProcesses>,
    request: InspectSkillRequest,
) -> Result<SkillInspectResult, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || request.name.trim().is_empty()
        || (request.scope != "project" && request.scope != "global")
    {
        return Err(terminal_error(
            "invalid_skill_inspect",
            "A valid skill name and scope are required.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;

    if let Ok(Some(value)) = send_rook_workspace_rpc(
        &processes,
        &root,
        "skills/inspect",
        serde_json::json!({ "name": request.name, "scope": request.scope }),
        &request.operation_id,
        RPC_TIMEOUT,
    )
    .await
    {
        if let Ok(parsed) = serde_json::from_value::<SkillInspectResult>(value) {
            return Ok(parsed);
        }
    }

    inspect_skill_from_disk(&root, &request.name, &request.scope, &request.operation_id)
}

fn inspect_skill_from_disk(
    root: &Path,
    name: &str,
    scope: &str,
    operation_id: &str,
) -> Result<SkillInspectResult, IpcError> {
    let (project_dir, global_dir) = rook_skill_dirs(root);
    let target_dir = if scope == "project" {
        project_dir
    } else {
        global_dir
    };
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    scan_skills_in_dir(&target_dir, scope, &mut seen, &mut found);
    let skill = found
        .into_iter()
        .find(|item| item.name == name)
        .ok_or_else(|| {
            terminal_error(
                "skill_not_found",
                &format!("No {scope} skill named \"{name}\" was found."),
                operation_id,
            )
        })?;
    let canonical_root = fs::canonicalize(&target_dir).map_err(|_| {
        terminal_error(
            "skill_read_denied",
            "Managed skill directory could not be verified.",
            operation_id,
        )
    })?;
    let canonical_file = fs::canonicalize(&skill.skill_file_path).map_err(|_| {
        terminal_error(
            "skill_read_denied",
            "Skill instruction file could not be verified.",
            operation_id,
        )
    })?;
    if !canonical_file.starts_with(&canonical_root) {
        return Err(terminal_error(
            "skill_read_denied",
            "Refusing to read skill instructions outside Rook's managed skill directory.",
            operation_id,
        ));
    }
    let bytes = fs::read(&canonical_file).map_err(|_| {
        terminal_error(
            "skill_read_failed",
            "Skill instructions could not be read.",
            operation_id,
        )
    })?;
    let truncated = bytes.len() > MAX_SKILL_INSPECT_BYTES;
    let slice = if truncated {
        &bytes[..MAX_SKILL_INSPECT_BYTES]
    } else {
        &bytes[..]
    };
    Ok(SkillInspectResult {
        name: skill.name,
        scope: skill.scope,
        skill_file_path: canonical_file.to_string_lossy().into_owned(),
        digest: sha256_bytes(&bytes),
        content: String::from_utf8_lossy(slice).into_owned(),
        truncated,
    })
}

#[tauri::command]
pub(crate) async fn update_mcp_server_config(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: UpdateMcpServerRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || !matches!(
            request.action.as_str(),
            "toggle" | "add" | "edit" | "remove"
        )
        || !matches!(request.scope.as_str(), "global" | "project")
        || request.name.trim().is_empty()
    {
        return Err(terminal_error(
            "invalid_mcp_update",
            "MCP server action, scope, and name are required.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    let pool = open_domain_database(&app, &db).await?;
    let project_trusted = check_workspace_trust(&pool, &trusted, &root).await;
    if request.scope == "project" && !project_trusted {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this workspace before changing project MCP configuration.",
            &request.operation_id,
        ));
    }

    let rpc_params = serde_json::json!({
        "action": request.action,
        "scope": request.scope,
        "name": request.name,
        "enabled": request.enabled,
        "transport": request.transport,
        "command": request.command,
        "args": request.args,
        "url": request.url,
        "projectTrusted": project_trusted,
    });
    let rpc_result = send_rook_workspace_rpc(
        &processes,
        &root,
        "mcp/update",
        rpc_params,
        &request.operation_id,
        RPC_TIMEOUT,
    )
    .await?;
    // No live Rook session (or older Rook without mcp/update): edit mcp.json directly.
    if rpc_result.is_none() {
        update_mcp_json_on_disk(&root, &request).map_err(|message| {
            terminal_error("invalid_mcp_update", &message, &request.operation_id)
        })?;
    }

    let project_id = root.to_string_lossy().into_owned();
    let _ = sqlx::query(
        "INSERT INTO capability_activity (id, project_id, session_id, capability_kind, capability_name, source_scope, decision, detail, created_at) VALUES (?, ?, NULL, 'mcp_config', ?, ?, ?, ?, ?)",
    )
    .bind(crypto_operation_id())
    .bind(&project_id)
    .bind(&request.name)
    .bind(&request.scope)
    .bind(&request.action)
    .bind(format!(
        "Updated {} MCP server \"{}\" ({})",
        request.scope, request.name, request.action
    ))
    .bind(now_ms())
    .execute(&pool)
    .await;

    let fallback = build_disk_snapshot(&root, project_trusted);
    let mut snapshot = match rpc_result {
        Some(value) => parse_rook_snapshot_json(value, &fallback),
        None => fallback,
    };
    attach_review_and_activity(&pool, &root, &mut snapshot).await;
    Ok(snapshot)
}

#[tauri::command]
pub(crate) async fn acknowledge_workspace_capabilities(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: GitRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(terminal_error(
            "invalid_capabilities_request",
            "The capability acknowledgement request is invalid.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    let pool = open_domain_database(&app, &db).await?;
    let project_id = root.to_string_lossy().into_owned();
    let (skills_digest, mcp_digest, providers_digest) = compute_project_capability_digests(&root);
    let now = now_ms();
    sqlx::query(
        "INSERT INTO workspace_capability_reviews (project_id, skills_digest, mcp_digest, providers_digest, acknowledged_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET skills_digest = excluded.skills_digest, mcp_digest = excluded.mcp_digest, providers_digest = excluded.providers_digest, acknowledged_at = excluded.acknowledged_at",
    )
    .bind(&project_id)
    .bind(&skills_digest)
    .bind(&mcp_digest)
    .bind(&providers_digest)
    .bind(now)
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "capability_review_save_failed",
            "Capability review acknowledgement could not be saved.",
            &request.operation_id,
        )
    })?;

    get_capabilities_snapshot(app, db, trusted, processes, request).await
}

#[tauri::command]
pub(crate) async fn record_capability_activity(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    request: RecordCapabilityActivityRequest,
) -> Result<(), IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION
        || !validate_operation_id(&request.operation_id)
        || request.capability_name.trim().is_empty()
    {
        return Err(terminal_error(
            "invalid_capability_activity",
            "Invalid capability activity record.",
            &request.operation_id,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            &request.operation_id,
        )
    })?;
    let pool = open_domain_database(&app, &db).await?;
    sqlx::query(
        "INSERT INTO capability_activity (id, project_id, session_id, capability_kind, capability_name, source_scope, decision, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crypto_operation_id())
    .bind(root.to_string_lossy().as_ref())
    .bind(&request.session_id)
    .bind(&request.capability_kind)
    .bind(&request.capability_name)
    .bind(&request.source_scope)
    .bind(&request.decision)
    .bind(request.detail.chars().take(400).collect::<String>())
    .bind(now_ms())
    .execute(&pool)
    .await
    .map_err(|_| {
        terminal_error(
            "capability_activity_write_failed",
            "Capability activity could not be saved.",
            &request.operation_id,
        )
    })?;
    Ok(())
}

const MAX_SKILL_BYTES: usize = 256 * 1024;
const MAX_IMPORT_FILES: usize = 50;
const MAX_IMPORT_BYTES: u64 = 2 * 1024 * 1024;

fn valid_skill_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    (1..=64).contains(&bytes.len())
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-' || *c == b'_')
}

fn slugify_skill_dir(raw: &str) -> String {
    let mapped: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    mapped.trim_matches('-').chars().take(64).collect()
}

fn agents_skills_dir() -> PathBuf {
    home_dir().join(".agents").join("skills")
}

fn command_on_path(cmd: &str) -> bool {
    let path = Path::new(cmd);
    if path.components().count() > 1 {
        return path.is_file();
    }
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|v| std::env::split_paths(&v).collect())
        .unwrap_or_default();
    let home = home_dir();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    dirs.extend([".cargo/bin", ".local/bin", "go/bin"].map(|d| home.join(d)));
    // GUI-launched apps often miss nvm's node bin dirs.
    if let Ok(entries) = fs::read_dir(home.join(".nvm").join("versions").join("node")) {
        dirs.extend(entries.flatten().map(|e| e.path().join("bin")));
    }
    dirs.iter().any(|dir| dir.join(cmd).is_file())
}

pub(crate) fn atomic_write(path: &Path, bytes: &[u8], private: bool) -> Result<(), String> {
    let parent = path.parent().ok_or("Invalid path.")?;
    fs::create_dir_all(parent).map_err(|_| "Could not create directory.".to_owned())?;
    let tmp = path.with_extension(format!("laplace-{}.tmp", crypto_operation_id()));
    fs::write(&tmp, bytes).map_err(|_| "Could not write file.".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = match fs::metadata(path) {
            Ok(meta) => meta.permissions().mode() & 0o777,
            Err(_) if private => 0o600,
            Err(_) => 0o644,
        };
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(mode));
    }
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        "Could not replace file.".to_owned()
    })
}

pub(crate) fn is_symlink(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

fn write_skill_to_root(
    skills_root: &Path,
    slug: &str,
    content: &str,
    overwrite: bool,
) -> Result<PathBuf, String> {
    if !valid_skill_slug(slug) {
        return Err("Skill folder name must be lowercase letters, digits, '-' or '_'.".to_owned());
    }
    if is_symlink(skills_root) || skills_root.parent().is_some_and(is_symlink) {
        return Err("Refusing to write through a symbolic link.".to_owned());
    }
    let dir = skills_root.join(slug);
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("Skill path is not a regular directory.".to_owned());
        }
        if !overwrite {
            return Err(format!("Skill \"{slug}\" already exists."));
        }
    }
    let file = dir.join("SKILL.md");
    if is_symlink(&file) {
        return Err("SKILL.md is a symbolic link.".to_owned());
    }
    atomic_write(&file, content.as_bytes(), false)?;
    Ok(dir)
}

fn copy_skill_tree(
    src: &Path,
    dst: &Path,
    files: &mut usize,
    bytes: &mut u64,
    depth: u8,
) -> Result<(), String> {
    if depth > 4 {
        return Err("Skill folder nests too deeply.".to_owned());
    }
    fs::create_dir_all(dst).map_err(|_| "Could not create skill folder.".to_owned())?;
    let entries = fs::read_dir(src).map_err(|_| "Could not read skill folder.".to_owned())?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            return Err("Skill contains a symbolic link; Rook rejects those.".to_owned());
        }
        if meta.is_dir() {
            copy_skill_tree(&path, &dst.join(&name), files, bytes, depth + 1)?;
        } else if meta.is_file() {
            *files += 1;
            *bytes += meta.len();
            if *files > MAX_IMPORT_FILES || *bytes > MAX_IMPORT_BYTES {
                return Err("Skill folder exceeds the 50 file / 2 MiB import limit.".to_owned());
            }
            fs::copy(&path, dst.join(&name)).map_err(|_| "Could not copy file.".to_owned())?;
        }
    }
    Ok(())
}

fn import_skill_dir(
    src: &Path,
    dest_root: &Path,
    slug: &str,
    overwrite: bool,
) -> Result<(), String> {
    if !valid_skill_slug(slug) {
        return Err("Skill folder name is not a valid slug.".to_owned());
    }
    let src_meta = fs::symlink_metadata(src).map_err(|_| "Source skill not found.".to_owned())?;
    if src_meta.file_type().is_symlink() || !src_meta.is_dir() {
        return Err("Source skill must be a real directory.".to_owned());
    }
    if is_symlink(&src.join("SKILL.md")) || !src.join("SKILL.md").is_file() {
        return Err("Source skill has no regular SKILL.md.".to_owned());
    }
    if is_symlink(dest_root) || dest_root.parent().is_some_and(is_symlink) {
        return Err("Refusing to write through a symbolic link.".to_owned());
    }
    let dest = dest_root.join(slug);
    if fs::symlink_metadata(&dest).is_ok() && !overwrite {
        return Err(format!("Skill \"{slug}\" already exists in the target."));
    }
    fs::create_dir_all(dest_root).map_err(|_| "Could not create skills directory.".to_owned())?;
    let staging = dest_root.join(format!(".laplace-import-{}", crypto_operation_id()));
    let (mut files, mut bytes) = (0usize, 0u64);
    let copied = copy_skill_tree(src, &staging, &mut files, &mut bytes, 0);
    if let Err(message) = copied {
        let _ = fs::remove_dir_all(&staging);
        return Err(message);
    }
    if fs::symlink_metadata(&dest).is_ok() {
        fs::remove_dir_all(&dest).map_err(|_| {
            let _ = fs::remove_dir_all(&staging);
            "Could not replace the existing skill.".to_owned()
        })?;
    }
    fs::rename(&staging, &dest).map_err(|_| {
        let _ = fs::remove_dir_all(&staging);
        "Could not finish import.".to_owned()
    })
}

fn external_skill_dirs(root: &Path) -> Vec<(&'static str, PathBuf)> {
    vec![
        ("global_agents", agents_skills_dir()),
        ("global_pi", pi_agent_dir().join("skills")),
        ("project_agents", root.join(".agents").join("skills")),
    ]
}

fn scan_external_skills_in(
    dirs: &[(&'static str, PathBuf)],
    rook: &[CapabilitySkillSummary],
) -> Vec<CapabilityExternalSkillSummary> {
    let mut out = Vec::new();
    for (kind, dir) in dirs {
        let mut found = Vec::new();
        scan_skills_in_dir(dir, kind, &mut HashSet::new(), &mut found);
        for skill in found {
            let exact = rook
                .iter()
                .find(|r| r.name == skill.name && r.digest == skill.digest);
            let any = rook.iter().find(|r| r.name == skill.name);
            let (sync_status, rook_scope) = match (exact, any) {
                (Some(r), _) => ("synced", Some(r.scope.clone())),
                (None, Some(r)) => ("drifted", Some(r.scope.clone())),
                _ => ("not_in_rook", None),
            };
            let dir_name = Path::new(&skill.base_dir)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            out.push(CapabilityExternalSkillSummary {
                name: skill.name,
                description: skill.description,
                source_kind: (*kind).to_owned(),
                source_path: skill.skill_file_path,
                dir_name,
                digest: skill.digest,
                sync_status: sync_status.to_owned(),
                rook_scope,
            });
        }
    }
    out
}

fn scan_external_skills(
    root: &Path,
    rook: &[CapabilitySkillSummary],
) -> Vec<CapabilityExternalSkillSummary> {
    scan_external_skills_in(&external_skill_dirs(root), rook)
}

fn steering_files(root: &Path) -> Vec<CapabilitySteeringFile> {
    [
        ("Agent rules", "AGENTS.md"),
        ("Model providers", "models.json"),
        ("Project MCP", ".pi/mcp.json"),
    ]
    .into_iter()
    .map(|(label, rel)| {
        let path = root.join(rel);
        let digest = if is_symlink(&path) {
            None
        } else {
            fs::read(&path).ok().map(|b| sha256_bytes(&b))
        };
        CapabilitySteeringFile {
            label: label.to_owned(),
            relative_path: rel.to_owned(),
            exists: digest.is_some(),
            digest,
        }
    })
    .collect()
}

fn apply_mcp_transport(
    entry: &mut serde_json::Map<String, serde_json::Value>,
    request: &UpdateMcpServerRequest,
) -> Result<(), String> {
    match request.transport.as_deref() {
        Some("stdio") => {
            let command = request.command.as_deref().map(str::trim).unwrap_or("");
            if command.is_empty() || command.chars().any(char::is_control) {
                return Err("A non-empty command is required for stdio servers.".to_owned());
            }
            entry.remove("url");
            entry.insert("command".to_owned(), command.into());
            entry.insert(
                "args".to_owned(),
                serde_json::json!(request.args.clone().unwrap_or_default()),
            );
        }
        Some("http") => {
            let url = sanitize_http_url(request.url.as_deref().unwrap_or(""))?;
            entry.remove("command");
            entry.remove("args");
            entry.insert("url".to_owned(), url.into());
        }
        _ => return Err("Transport must be stdio or http.".to_owned()),
    }
    Ok(())
}

fn update_mcp_json_on_disk(root: &Path, request: &UpdateMcpServerRequest) -> Result<(), String> {
    let (project_path, global_path) = mcp_config_paths(root);
    let path = if request.scope == "project" {
        project_path
    } else {
        global_path
    };
    let name = request.name.trim();
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Server name may only use letters, digits, '-', '_' and '.'.".to_owned());
    }
    if is_symlink(&path) {
        return Err("Refusing to edit a symbolic-linked mcp.json.".to_owned());
    }
    let mut doc: serde_json::Value = match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(raw.trim_start_matches('\u{feff}'))
            .map_err(|_| format!("{} is not valid JSON; fix it first.", path.display()))?,
        Err(_) => serde_json::json!({}),
    };
    let servers = doc
        .as_object_mut()
        .ok_or("mcp.json must be a JSON object.")?
        .entry("mcpServers")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or("\"mcpServers\" must be an object.")?;

    match request.action.as_str() {
        "toggle" => {
            let enabled = request.enabled.ok_or("Toggle needs an enabled value.")?;
            match servers.get_mut(name).and_then(|v| v.as_object_mut()) {
                Some(entry) => {
                    entry.insert("enabled".to_owned(), enabled.into());
                }
                None if request.scope == "project" => {
                    servers.insert(name.to_owned(), serde_json::json!({ "enabled": enabled }));
                }
                None => return Err(format!("Server \"{name}\" is not in this mcp.json.")),
            }
        }
        "add" => {
            if servers.contains_key(name) {
                return Err(format!("Server \"{name}\" already exists in this scope."));
            }
            let mut entry = serde_json::Map::new();
            apply_mcp_transport(&mut entry, request)?;
            servers.insert(name.to_owned(), serde_json::Value::Object(entry));
        }
        "edit" => {
            let entry = servers
                .get_mut(name)
                .and_then(|v| v.as_object_mut())
                .ok_or_else(|| format!("Server \"{name}\" is not in this mcp.json."))?;
            apply_mcp_transport(entry, request)?;
        }
        "remove" => {
            if servers.remove(name).is_none() {
                return Err(format!("Server \"{name}\" is not in this mcp.json."));
            }
        }
        _ => return Err("Unknown MCP action.".to_owned()),
    }
    let text = serde_json::to_string_pretty(&doc).map_err(|_| "Could not encode mcp.json.")?;
    atomic_write(&path, format!("{text}\n").as_bytes(), true)
}

fn resolve_capability_root(
    schema_version: u16,
    operation_id: &str,
    project_id: &str,
) -> Result<PathBuf, IpcError> {
    if schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(operation_id) {
        return Err(terminal_error(
            "invalid_capabilities_request",
            "The capabilities request is invalid.",
            operation_id,
        ));
    }
    fs::canonicalize(project_id).map_err(|_| {
        terminal_error(
            "workspace_unavailable",
            "The workspace is no longer available.",
            operation_id,
        )
    })
}

async fn log_skill_activity(
    pool: &SqlitePool,
    project_id: &str,
    name: &str,
    scope: &str,
    decision: &str,
    detail: String,
) {
    let _ = sqlx::query(
        "INSERT INTO capability_activity (id, project_id, session_id, capability_kind, capability_name, source_scope, decision, detail, created_at) VALUES (?, ?, NULL, 'skill_config', ?, ?, ?, ?, ?)",
    )
    .bind(crypto_operation_id())
    .bind(project_id)
    .bind(name)
    .bind(scope)
    .bind(decision)
    .bind(detail)
    .bind(now_ms())
    .execute(pool)
    .await;
}

#[tauri::command]
pub(crate) async fn save_skill(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: SaveSkillRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    let op = request.operation_id.as_str();
    let root = resolve_capability_root(request.schema_version, op, &request.project_id)?;
    let (name, _) = parse_skill_frontmatter(&request.content, "");
    if !matches!(request.scope.as_str(), "project" | "global")
        || !valid_skill_slug(&request.slug)
        || request.content.len() > MAX_SKILL_BYTES
        || name.trim().is_empty()
    {
        return Err(terminal_error(
            "invalid_skill",
            "A valid folder name, scope, and SKILL.md with a frontmatter name are required.",
            op,
        ));
    }
    let pool = open_domain_database(&app, &db).await?;
    if request.scope == "project" && !check_workspace_trust(&pool, &trusted, &root).await {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this workspace before changing project skills.",
            op,
        ));
    }
    let (project_dir, global_dir) = rook_skill_dirs(&root);
    let target = if request.scope == "project" {
        project_dir
    } else {
        global_dir
    };
    write_skill_to_root(&target, &request.slug, &request.content, request.overwrite)
        .map_err(|m| terminal_error("skill_save_failed", &m, op))?;
    if request.publish_to_agents {
        write_skill_to_root(&agents_skills_dir(), &request.slug, &request.content, true).map_err(
            |m| {
                terminal_error(
                    "skill_publish_failed",
                    &format!("Saved, but publish failed: {m}"),
                    op,
                )
            },
        )?;
    }
    log_skill_activity(
        &pool,
        root.to_string_lossy().as_ref(),
        &name,
        &request.scope,
        "save",
        format!("Saved {} skill \"{}\"", request.scope, name),
    )
    .await;
    snapshot_for_root(&app, &db, &trusted, &processes, &root, op).await
}

#[tauri::command]
pub(crate) async fn delete_skill(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: DeleteSkillRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    let op = request.operation_id.as_str();
    let root = resolve_capability_root(request.schema_version, op, &request.project_id)?;
    if !matches!(request.scope.as_str(), "project" | "global") || request.name.trim().is_empty() {
        return Err(terminal_error(
            "invalid_skill",
            "A skill name and scope are required.",
            op,
        ));
    }
    let pool = open_domain_database(&app, &db).await?;
    if request.scope == "project" && !check_workspace_trust(&pool, &trusted, &root).await {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this workspace before changing project skills.",
            op,
        ));
    }
    let (project_dir, global_dir) = rook_skill_dirs(&root);
    let target = if request.scope == "project" {
        project_dir
    } else {
        global_dir
    };
    delete_skill_from_root(&target, &request.scope, &request.name)
        .map_err(|m| terminal_error("skill_delete_failed", &m, op))?;
    log_skill_activity(
        &pool,
        root.to_string_lossy().as_ref(),
        &request.name,
        &request.scope,
        "delete",
        format!("Deleted {} skill \"{}\"", request.scope, request.name),
    )
    .await;
    snapshot_for_root(&app, &db, &trusted, &processes, &root, op).await
}

fn delete_skill_from_root(target: &Path, scope: &str, name: &str) -> Result<(), String> {
    let mut found = Vec::new();
    scan_skills_in_dir(target, scope, &mut HashSet::new(), &mut found);
    let skill = found
        .into_iter()
        .find(|s| s.name == name)
        .ok_or_else(|| format!("No {scope} skill named \"{name}\" was found."))?;
    let base = PathBuf::from(&skill.base_dir);
    let canonical_root = fs::canonicalize(target).map_err(|_| "Skills directory unavailable.")?;
    let canonical_base = fs::canonicalize(&base).map_err(|_| "Skill directory unavailable.")?;
    if is_symlink(&base) || canonical_base.parent() != Some(canonical_root.as_path()) {
        return Err("Refusing to delete outside Rook's managed skill directory.".to_owned());
    }
    fs::remove_dir_all(&canonical_base).map_err(|_| "Skill could not be deleted.".to_owned())
}

#[tauri::command]
pub(crate) async fn import_external_skill(
    app: tauri::AppHandle,
    db: tauri::State<'_, DomainDatabase>,
    trusted: tauri::State<'_, TrustedWorkspaces>,
    processes: tauri::State<'_, RookProcesses>,
    request: ImportExternalSkillRequest,
) -> Result<CapabilitiesSnapshot, IpcError> {
    let op = request.operation_id.as_str();
    let root = resolve_capability_root(request.schema_version, op, &request.project_id)?;
    let dir_ok = !request.dir_name.is_empty()
        && !request.dir_name.starts_with('.')
        && !request.dir_name.contains(['/', '\\']);
    let source = external_skill_dirs(&root)
        .into_iter()
        .find(|(kind, _)| *kind == request.source_kind);
    let (true, Some((_, source_dir)), true) = (
        dir_ok,
        source,
        matches!(request.target_scope.as_str(), "project" | "global"),
    ) else {
        return Err(terminal_error(
            "invalid_skill",
            "A known source, skill folder, and target scope are required.",
            op,
        ));
    };
    let pool = open_domain_database(&app, &db).await?;
    if request.target_scope == "project" && !check_workspace_trust(&pool, &trusted, &root).await {
        return Err(terminal_error(
            "workspace_not_trusted",
            "Trust this workspace before changing project skills.",
            op,
        ));
    }
    let (project_dir, global_dir) = rook_skill_dirs(&root);
    let dest = if request.target_scope == "project" {
        project_dir
    } else {
        global_dir
    };
    let slug = slugify_skill_dir(&request.dir_name);
    import_skill_dir(
        &source_dir.join(&request.dir_name),
        &dest,
        &slug,
        request.overwrite,
    )
    .map_err(|m| terminal_error("skill_import_failed", &m, op))?;
    log_skill_activity(
        &pool,
        root.to_string_lossy().as_ref(),
        &request.dir_name,
        &request.target_scope,
        "import",
        format!(
            "Imported \"{}\" from {}",
            request.dir_name, request.source_kind
        ),
    )
    .await;
    snapshot_for_root(&app, &db, &trusted, &processes, &root, op).await
}

#[cfg(test)]
mod capabilities_tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("laplace-{tag}-{}", crypto_operation_id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn skill_md(name: &str) -> String {
        format!("---\nname: {name}\ndescription: demo\n---\n\nBody\n")
    }

    #[test]
    fn validates_slugs_and_rejects_overwrite_and_symlinks() {
        assert!(valid_skill_slug("code-review_2"));
        assert!(!valid_skill_slug("../x"));
        assert!(!valid_skill_slug("Upper"));
        assert!(!valid_skill_slug(""));
        assert_eq!(slugify_skill_dir(" My Skill! "), "my-skill");

        let root = temp_dir("skillw");
        let skills = root.join(".rook").join("skills");
        write_skill_to_root(&skills, "demo", &skill_md("demo"), false).unwrap();
        assert!(write_skill_to_root(&skills, "demo", &skill_md("demo"), false).is_err());
        write_skill_to_root(&skills, "demo", &skill_md("demo2"), true).unwrap();
        let mut found = Vec::new();
        scan_skills_in_dir(&skills, "project", &mut HashSet::new(), &mut found);
        assert_eq!(found[0].name, "demo2");

        #[cfg(unix)]
        {
            let outside = temp_dir("outside");
            std::os::unix::fs::symlink(&outside, skills.join("evil")).unwrap();
            assert!(write_skill_to_root(&skills, "evil", &skill_md("evil"), true).is_err());
            assert!(delete_skill_from_root(&skills, "project", "evil").is_err());
            let _ = fs::remove_dir_all(&outside);
        }

        delete_skill_from_root(&skills, "project", "demo2").unwrap();
        assert!(!skills.join("demo").exists());
        assert!(delete_skill_from_root(&skills, "project", "demo2").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn external_scan_reports_sync_status_and_import_copies_files() {
        let base = temp_dir("ext");
        let ext = base.join("agents");
        let rook_dir = base.join("rook");
        write_skill_to_root(&ext, "alpha", &skill_md("alpha"), false).unwrap();
        fs::write(ext.join("alpha").join("notes.txt"), "hi").unwrap();
        let dirs = vec![("global_agents", ext.clone())];

        let status = |rook: &Vec<CapabilitySkillSummary>| {
            scan_external_skills_in(&dirs, rook)[0].sync_status.clone()
        };
        let mut rook = Vec::new();
        assert_eq!(status(&rook), "not_in_rook");

        import_skill_dir(&ext.join("alpha"), &rook_dir, "alpha", false).unwrap();
        assert!(rook_dir.join("alpha").join("notes.txt").is_file());
        assert!(import_skill_dir(&ext.join("alpha"), &rook_dir, "alpha", false).is_err());
        scan_skills_in_dir(&rook_dir, "global", &mut HashSet::new(), &mut rook);
        assert_eq!(status(&rook), "synced");

        fs::write(
            ext.join("alpha").join("SKILL.md"),
            skill_md("alpha") + "more",
        )
        .unwrap();
        assert_eq!(status(&rook), "drifted");
        import_skill_dir(&ext.join("alpha"), &rook_dir, "alpha", true).unwrap();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn mcp_disk_add_edit_toggle_remove_preserves_secrets() {
        let root = temp_dir("mcpd");
        let req =
            |action: &str, transport: Option<&str>, command: Option<&str>| UpdateMcpServerRequest {
                schema_version: 1,
                operation_id: "op".to_owned(),
                project_id: String::new(),
                action: action.to_owned(),
                scope: "project".to_owned(),
                name: "docs".to_owned(),
                enabled: Some(false),
                transport: transport.map(str::to_owned),
                command: command.map(str::to_owned),
                args: Some(vec!["-y".to_owned()]),
                url: Some("https://example.com/mcp".to_owned()),
            };
        update_mcp_json_on_disk(&root, &req("add", Some("stdio"), Some("npx"))).unwrap();
        assert!(update_mcp_json_on_disk(&root, &req("add", Some("stdio"), Some("npx"))).is_err());
        let path = root.join(".pi").join("mcp.json");
        let mut doc: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        doc["mcpServers"]["docs"]["env"] = serde_json::json!({ "TOKEN": "secret" });
        fs::write(&path, doc.to_string()).unwrap();

        update_mcp_json_on_disk(&root, &req("edit", Some("http"), None)).unwrap();
        update_mcp_json_on_disk(&root, &req("toggle", None, None)).unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let entry = &after["mcpServers"]["docs"];
        assert_eq!(entry["url"], "https://example.com/mcp");
        assert!(entry.get("command").is_none());
        assert_eq!(entry["enabled"], false);
        assert_eq!(entry["env"]["TOKEN"], "secret");

        assert!(update_mcp_json_on_disk(&root, &req("edit", Some("stdio"), Some(" "))).is_err());
        update_mcp_json_on_disk(&root, &req("remove", None, None)).unwrap();
        assert!(update_mcp_json_on_disk(&root, &req("remove", None, None)).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn probes_binaries_and_steering_files() {
        assert!(command_on_path("sh"));
        assert!(!command_on_path("definitely-not-a-real-binary-xyz"));
        let root = temp_dir("steer");
        fs::write(root.join("AGENTS.md"), "x").unwrap();
        let files = steering_files(&root);
        assert!(files[0].exists && files[0].digest.is_some());
        assert!(!files[1].exists);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn redacts_mcp_secrets_and_distinguishes_configured_enabled_connected_authorized() {
        let dir = std::env::temp_dir().join(format!("laplace-cap-{}", crypto_operation_id()));
        fs::create_dir_all(dir.join(".pi")).unwrap();
        fs::write(
            dir.join(".pi").join("mcp.json"),
            r#"{
              "mcpServers": {
                "docs": {
                  "url": "https://docs.example.com/mcp",
                  "headers": { "Authorization": "Bearer secret-token-999" }
                },
                "cli": {
                  "command": "npx",
                  "args": ["-y", "tool", "--token", "sk-secret-abc12345"]
                }
              }
            }"#,
        )
        .unwrap();

        let untrusted = build_disk_snapshot(&dir, false);
        let json = serde_json::to_string(&untrusted).unwrap();
        assert!(!json.contains("secret-token-999"));
        assert!(!json.contains("sk-secret-abc12345"));

        let docs = untrusted
            .mcp_servers
            .iter()
            .find(|s| s.name == "docs")
            .unwrap();
        assert_eq!(docs.configured, "valid");
        assert!(!docs.enabled);
        assert!(!docs.connected);
        assert_eq!(docs.connection_status, "untrusted_project");
        assert_eq!(docs.authorization_policy, "approval_required");

        let trusted = build_disk_snapshot(&dir, true);
        let docs_trusted = trusted
            .mcp_servers
            .iter()
            .find(|s| s.name == "docs")
            .unwrap();
        assert!(docs_trusted.enabled);
        assert!(!docs_trusted.connected);
        assert_eq!(docs_trusted.connection_status, "not_connected");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspects_project_skill_without_executing_and_rejects_outside_paths() {
        let dir = std::env::temp_dir().join(format!("laplace-skill-{}", crypto_operation_id()));
        let skill_dir = dir.join(".rook").join("skills").join("reviewer");
        fs::create_dir_all(&skill_dir).unwrap();
        fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: reviewer\ndescription: Inspect diffs safely\n---\n# Reviewer\nRead-only instructions.\n",
        )
        .unwrap();

        let inspected = inspect_skill_from_disk(&dir, "reviewer", "project", "op-1").unwrap();
        assert_eq!(inspected.name, "reviewer");
        assert!(inspected.content.contains("Read-only instructions."));
        assert!(!inspected.truncated);

        let missing = inspect_skill_from_disk(&dir, "../etc/passwd", "project", "op-2");
        assert!(missing.is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_project_capability_digests_for_review_warnings() {
        let dir = std::env::temp_dir().join(format!("laplace-dig-{}", crypto_operation_id()));
        fs::create_dir_all(dir.join(".pi")).unwrap();
        fs::write(dir.join(".pi").join("mcp.json"), r#"{"mcpServers":{}}"#).unwrap();

        let (skills1, mcp1, providers1) = compute_project_capability_digests(&dir);
        assert!(skills1.is_empty());
        assert!(!mcp1.is_empty());
        assert!(providers1.is_empty());

        fs::write(
            dir.join(".pi").join("mcp.json"),
            r#"{"mcpServers":{"a":{"command":"echo"}}}"#,
        )
        .unwrap();
        let (_, mcp2, _) = compute_project_capability_digests(&dir);
        assert_ne!(mcp1, mcp2);

        let _ = fs::remove_dir_all(&dir);
    }
}
