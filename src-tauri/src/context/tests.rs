use super::*;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

async fn setup_fixture() -> (PathBuf, SqlitePool, ContextIndexState) {
    let root = std::env::temp_dir().join(format!(
        "laplace-ctx-{}-{}",
        std::process::id(),
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("src/auth")).unwrap();
    fs::create_dir_all(root.join("src/routes")).unwrap();
    fs::create_dir_all(root.join("tests")).unwrap();
    fs::create_dir_all(root.join("node_modules/pkg")).unwrap();

    fs::write(
        root.join("src/auth/session.ts"),
        "export function rotateSession(token: string) {\n  return token.trim();\n}\n",
    )
    .unwrap();
    fs::write(
        root.join("src/routes/refresh.ts"),
        "import { rotateSession } from '../auth/session';\nexport function handleRefresh(t: string) {\n  return rotateSession(t);\n}\n",
    )
    .unwrap();
    fs::write(
        root.join("src/auth/session.test.ts"),
        "import { rotateSession } from './session';\nconsole.log(rotateSession('a'));\n",
    )
    .unwrap();
    fs::write(
        root.join("tests/refresh.spec.ts"),
        "// mentions handleRefresh without importing it directly\nconst label = 'handleRefresh';\n",
    )
    .unwrap();
    fs::write(
        root.join("node_modules/pkg/ignored.ts"),
        "export const ignored = rotateSession;\n",
    )
    .unwrap();

    let db_dir = root.join(".laplace-test-db");
    fs::create_dir_all(&db_dir).unwrap();
    let options = SqliteConnectOptions::new()
        .filename(db_dir.join("context.db"))
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();
    let canonical = fs::canonicalize(&root).unwrap();
    (canonical, pool, ContextIndexState::default())
}

#[tokio::test]
async fn extracts_observed_imports_callers_symbol_refs_and_distinguishes_inferred_tests() {
    let (root, pool, state) = setup_fixture().await;

    let session_ctx = get_file_context_with_pool(
        &pool,
        &state,
        &root,
        "src/auth/session.ts",
        Some("rotateSession"),
        Some(1),
        "op-ctx-1",
    )
    .await
    .unwrap();

    assert_eq!(session_ctx.language, "typescript");
    assert_eq!(session_ctx.symbols.len(), 1);
    assert_eq!(session_ctx.symbols[0].name, "rotateSession");
    assert!(session_ctx
        .importers
        .iter()
        .any(|rel| rel.source_path == "src/routes/refresh.ts" && rel.provenance == "observed"));
    assert!(session_ctx
        .related_tests
        .iter()
        .any(|rel| rel.target_path == "src/auth/session.test.ts" && rel.provenance == "observed"));
    assert!(session_ctx
        .symbol_references
        .iter()
        .any(|hit| hit.file_path == "src/routes/refresh.ts" && hit.provenance == "observed"));
    assert!(session_ctx
        .symbol_references
        .iter()
        .all(|hit| !hit.file_path.contains("node_modules")));

    // `tests/refresh.spec.ts` does not import `src/routes/refresh.ts`, so test link is Inferred
    let refresh_ctx = get_file_context_with_pool(
        &pool,
        &state,
        &root,
        "src/routes/refresh.ts",
        Some("handleRefresh"),
        Some(2),
        "op-ctx-2",
    )
    .await
    .unwrap();
    assert!(refresh_ctx
        .imports
        .iter()
        .any(|rel| rel.target_path == "src/auth/session.ts" && rel.provenance == "observed"));
    assert!(refresh_ctx
        .related_tests
        .iter()
        .any(|rel| rel.target_path == "tests/refresh.spec.ts" && rel.provenance == "inferred"));
    assert!(refresh_ctx
        .symbol_references
        .iter()
        .any(|hit| hit.file_path == "tests/refresh.spec.ts" && hit.provenance == "inferred"));

    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn developer_confirmed_notes_and_pinned_links_persist_and_detect_staleness_on_edit() {
    let (root, pool, state) = setup_fixture().await;

    let saved_note = save_context_annotation_with_pool(
        &pool,
        &state,
        &root,
        "file",
        "src/auth/session.ts",
        "Rotates refresh tokens synchronously.",
        "op-ann-1",
    )
    .await
    .unwrap();
    assert_eq!(saved_note.provenance, "developer_confirmed");
    assert!(!saved_note.stale);

    let saved_link = save_context_pinned_link_with_pool(
        &pool,
        &root,
        "src/routes/refresh.ts",
        "tests/refresh.spec.ts",
        "tests",
        "Confirmed regression test",
        "op-lnk-1",
    )
    .await
    .unwrap();
    assert!(!saved_link.stale);

    // Fresh load reports non-stale confirmed note and test link
    let fresh = get_file_context_with_pool(
        &pool,
        &state,
        &root,
        "src/auth/session.ts",
        None,
        None,
        "op-ctx-fresh",
    )
    .await
    .unwrap();
    assert_eq!(
        fresh
            .annotation
            .as_ref()
            .map(|a| (a.summary.as_str(), a.stale)),
        Some(("Rotates refresh tokens synchronously.", false))
    );

    // Modify underlying source files -> both note and pinned link become stale
    fs::write(
        root.join("src/auth/session.ts"),
        "export function rotateSession(token: string) {\n  return token.trim().toUpperCase();\n}\n",
    )
    .unwrap();
    fs::write(
        root.join("src/routes/refresh.ts"),
        "import { rotateSession } from '../auth/session';\nexport function handleRefresh(t: string) {\n  return rotateSession(t) + '!';\n}\n",
    )
    .unwrap();

    let after_edit = get_file_context_with_pool(
        &pool,
        &state,
        &root,
        "src/auth/session.ts",
        None,
        None,
        "op-ctx-stale",
    )
    .await
    .unwrap();
    assert_eq!(after_edit.annotation.as_ref().map(|a| a.stale), Some(true));

    let system = get_system_context_with_pool(&pool, &state, &root, "op-sys-1")
        .await
        .unwrap();
    assert!(system.modules.iter().any(|m| m.key == "src/auth"));
    assert!(system
        .edges
        .iter()
        .any(|e| e.source_module == "src/routes" && e.target_module == "src/auth"));
    assert!(system
        .pinned_links
        .iter()
        .any(|l| l.id == saved_link.id && l.stale));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn cancellation_stops_index_scan_immediately() {
    let root = std::env::temp_dir().join(format!(
        "laplace-ctx-cancel-{}-{}",
        std::process::id(),
        EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/a.ts"), "export const a = 1;\n").unwrap();
    let state = ContextIndexState::default();
    let workspace_key = root.to_string_lossy().into_owned();
    let (token, gen_id) = state.begin_generation(&workspace_key);
    // Cancel before scanning starts
    state.cancel_workspace(&workspace_key);
    let (_cache, cancelled) = update_workspace_index(&root, &state, &token, gen_id);
    assert!(cancelled);
    let _ = fs::remove_dir_all(&root);
}

#[tokio::test]
async fn file_history_aggregates_git_commits_checkpoints_notes_and_checks() {
    let (root, pool, _state) = setup_fixture().await;
    let git = |args: &[&str]| {
        Command::new("git")
            .args(args)
            .current_dir(&root)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap()
    };
    assert!(git(&["init", "-b", "main"]).status.success());
    assert!(git(&["config", "user.email", "laplace@example.invalid"])
        .status
        .success());
    assert!(git(&["config", "user.name", "Laplace Test"])
        .status
        .success());
    assert!(git(&["add", "src/auth/session.ts"]).status.success());
    assert!(git(&["commit", "-m", "Add session rotation"])
        .status
        .success());

    let project_id = root.to_string_lossy().into_owned();
    sqlx::query("INSERT INTO changes (id, project_id, objective, status, created_at, updated_at) VALUES ('chg-1', ?, 'Session work', 'active', 100, 100)")
        .bind(&project_id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO review_snapshots (id, change_id, source_digest, created_at) VALUES ('snap-1', 'chg-1', 'lbl:Before Rook Build|abc', 200)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO review_snapshot_files (snapshot_id, file_path, content) VALUES ('snap-1', 'src/auth/session.ts', 'old')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO review_comments (id, change_id, file_path, line_number, body, resolved, created_at) VALUES ('cmt-1', 'chg-1', 'src/auth/session.ts', 2, 'Check trim edge case', 0, 300)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO executions (id, project_id, change_id, command_json, source_digest, status, exit_code, output, started_at, finished_at) VALUES ('exec-1', ?, 'chg-1', '[\"pnpm\",[\"test\"]]', 'dig-1', 'passed', 0, 'ok', 400, 450)")
        .bind(&project_id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO source_files (execution_id, path, digest) VALUES ('exec-1', 'src/auth/session.ts', 'file-dig-1')")
        .execute(&pool)
        .await
        .unwrap();

    let history = get_file_history_with_pool(&pool, &root, "src/auth/session.ts", "op-hist-1")
        .await
        .unwrap();
    assert_eq!(history.commits.len(), 1);
    assert_eq!(history.commits[0].subject, "Add session rotation");
    assert_eq!(history.checkpoints.len(), 1);
    assert_eq!(history.checkpoints[0].label, "Before Rook Build");
    assert_eq!(history.notes.len(), 1);
    assert_eq!(history.notes[0].body, "Check trim edge case");
    assert_eq!(history.checks.len(), 1);
    assert_eq!(history.checks[0].command, "pnpm test");

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn lists_project_symbols_across_workspace() {
    let root = std::env::temp_dir().join(format!(
        "laplace-symbols-test-{}-{}",
        std::process::id(),
        now_ms()
    ));
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(
        root.join("src/auth.ts"),
        "export function rotateSessionToken() { return true; }\nexport interface SessionClaim { id: string }\n",
    )
    .unwrap();
    fs::write(
        root.join("src/lib.rs"),
        "pub fn verify_claim() -> bool { true }\n",
    )
    .unwrap();

    let state = ContextIndexState::default();
    let symbols = list_project_symbols_at(&state, &root, "op-sym-1").unwrap();
    assert!(symbols
        .iter()
        .any(|s| s.name == "rotateSessionToken" && s.file_path == "src/auth.ts"));
    assert!(symbols
        .iter()
        .any(|s| s.name == "SessionClaim" && s.file_path == "src/auth.ts"));
    assert!(symbols
        .iter()
        .any(|s| s.name == "verify_claim" && s.file_path == "src/lib.rs"));

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn extract_signature_skeleton_compacts_contracts_and_reduces_tokens() {
    let ts_source = r#"
import { something } from "./other";

function internalHelper(x: number) {
  return x + 1 + 2 + 3 + 4 + 5 + 6 + 7 + 8;
}

export interface CompileResult {
  tokens: number;
}

export function compileRadarSlice(
  rootPath: string,
  budget: number,
): CompileResult {
  const bigBodyLine1 = rootPath.repeat(10);
  const bigBodyLine2 = bigBodyLine1.trim();
  const bigBodyLine3 = bigBodyLine2.toUpperCase();
  return { tokens: budget + bigBodyLine3.length };
}
"#;
    let skeleton = extract_signature_skeleton("typescript", ts_source);
    assert!(skeleton.contains("export interface CompileResult"));
    assert!(skeleton.contains("export function compileRadarSlice("));
    assert!(!skeleton.contains("bigBodyLine1"));
    assert!(!skeleton.contains("internalHelper"));
    assert!(approx_token_count(&skeleton) < approx_token_count(ts_source));

    let rust_source = r#"
fn private_detail() {
println!("secret implementation body");
}

#[tauri::command]
pub(crate) async fn get_radar_slice(path: String) -> Result<String, String> {
let local_noise = path.clone();
Ok(local_noise)
}
"#;
    let rust_skeleton = extract_signature_skeleton("rust", rust_source);
    assert!(rust_skeleton.contains("#[tauri::command]"));
    assert!(rust_skeleton.contains("pub(crate) async fn get_radar_slice"));
    assert!(!rust_skeleton.contains("private_detail"));
}

#[tokio::test]
async fn system_context_extracts_ts_rust_ipc_edges_and_git_co_changes() {
    let (root, pool, state) = setup_fixture().await;
    fs::create_dir_all(root.join("src-tauri/src")).unwrap();
    fs::write(
        root.join("src/client.ts"),
        "export async function savePrefs() {\n  return invoke<boolean>('save_prefs_cmd', {});\n}\n",
    )
    .unwrap();
    fs::write(
        root.join("src-tauri/src/prefs.rs"),
        "#[tauri::command]\npub(crate) fn save_prefs_cmd() -> bool {\n  true\n}\n",
    )
    .unwrap();
    fs::write(root.join("src/styles.css"), ".btn { color: green; }\n").unwrap();

    let git = |args: &[&str]| {
        Command::new("git")
            .args(args)
            .current_dir(&root)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap()
    };
    assert!(git(&["init", "-b", "main"]).status.success());
    assert!(git(&["config", "user.email", "laplace@example.invalid"])
        .status
        .success());
    assert!(git(&["config", "user.name", "Laplace Test"])
        .status
        .success());
    assert!(git(&["add", "src/client.ts", "src-tauri/src/prefs.rs"])
        .status
        .success());
    assert!(git(&["commit", "-m", "Co-change 1"]).status.success());

    fs::write(
        root.join("src/client.ts"),
        "export async function savePrefs(v: number) {\n  return invoke<boolean>('save_prefs_cmd', { v });\n}\n",
    )
    .unwrap();
    fs::write(
        root.join("src-tauri/src/prefs.rs"),
        "#[tauri::command]\npub(crate) fn save_prefs_cmd(v: i32) -> bool {\n  v > 0\n}\n",
    )
    .unwrap();
    assert!(git(&["add", "src/client.ts", "src-tauri/src/prefs.rs"])
        .status
        .success());
    assert!(git(&["commit", "-m", "Co-change 2"]).status.success());

    let system = get_system_context_with_pool(&pool, &state, &root, "op-ipc-1")
        .await
        .unwrap();
    assert!(system.relationships.iter().any(|r| r.relation_kind == "ipc"
        && r.source_path == "src/client.ts"
        && r.target_path == "src-tauri/src/prefs.rs"));
    assert!(system.file_nodes.iter().any(|n| n.path == "src/client.ts"
        && n.exported_symbols.iter().any(|s| s == "savePrefs")
        && n.signature_tokens > 0));
    assert!(system
        .co_changes
        .iter()
        .any(|c| ((c.source_path == "src/client.ts"
            && c.target_path == "src-tauri/src/prefs.rs")
            || (c.source_path == "src-tauri/src/prefs.rs" && c.target_path == "src/client.ts"))
            && c.co_change_count == 2
            && c.confidence_pct == 100));

    let file_ctx = get_file_context_with_pool(
        &pool,
        &state,
        &root,
        "src/client.ts",
        None,
        None,
        "op-ipc-file",
    )
    .await
    .unwrap();
    assert!(file_ctx
        .imports
        .iter()
        .any(|r| r.relation_kind == "ipc" && r.target_path == "src-tauri/src/prefs.rs"));
    assert!(!file_ctx.signature_skeleton.is_empty());
    assert!(!file_ctx.co_changes.is_empty());

    let _ = fs::remove_dir_all(&root);
}
