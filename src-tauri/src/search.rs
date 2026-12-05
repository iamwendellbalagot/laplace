use super::*;

const MAX_SEARCH_RESULTS_CAP: usize = 500;
const DEFAULT_SEARCH_RESULTS: usize = 200;
const MAX_SEARCH_LINE_CHARS: usize = 280;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchProjectRequest {
    pub schema_version: u16,
    pub operation_id: String,
    pub project_id: String,
    pub query: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub max_results: Option<usize>,
    #[serde(default)]
    pub git_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line: usize,
    pub column: usize,
    pub match_length: usize,
    pub line_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileMatches {
    pub relative_path: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchProjectResponse {
    pub schema_version: u16,
    pub operation_id: String,
    pub files: Vec<SearchFileMatches>,
    pub total_matches: usize,
    pub searched_files: usize,
    pub truncated: bool,
}

fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

fn truncate_line_preview(line: &str) -> String {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    if trimmed.chars().count() <= MAX_SEARCH_LINE_CHARS {
        return trimmed.to_owned();
    }
    let mut preview: String = trimmed.chars().take(MAX_SEARCH_LINE_CHARS).collect();
    preview.push('…');
    preview
}

// shortcut: case-insensitive matching folds ASCII only so byte ranges stay valid for replace, upgrade with per-char case folding.
fn find_line_matches(
    line: &str,
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
) -> Vec<(usize, usize)> {
    if query.is_empty() {
        return Vec::new();
    }
    let fold = |text: &str| {
        if case_sensitive {
            text.to_owned()
        } else {
            text.to_ascii_lowercase()
        }
    };
    let haystack = fold(line);
    let needle = fold(query);
    let mut matches = Vec::new();
    let mut offset = 0usize;
    while let Some(found) = haystack[offset..].find(&needle) {
        let byte_start = offset + found;
        let byte_end = byte_start + needle.len();
        let word_ok = if !whole_word {
            true
        } else {
            let prev_ok = haystack[..byte_start]
                .chars()
                .next_back()
                .map(|c| !is_word_char(c))
                .unwrap_or(true);
            let next_ok = haystack[byte_end..]
                .chars()
                .next()
                .map(|c| !is_word_char(c))
                .unwrap_or(true);
            prev_ok && next_ok
        };
        if word_ok {
            matches.push((byte_start, byte_end));
        }
        offset = byte_end;
    }
    matches
}

fn read_searchable_text(root: &Path, relative_path: &str) -> Option<String> {
    let full_path = root.join(relative_path);
    let meta = fs::symlink_metadata(&full_path).ok()?;
    if meta.file_type().is_symlink()
        || !meta.is_file()
        || meta.len() > fs_service::MAX_PROJECT_FILE_BYTES
    {
        return None;
    }
    let bytes = fs::read(&full_path).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn replace_in_text(
    text: &str,
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    whole_word: bool,
) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut count = 0usize;
    for chunk in text.split_inclusive('\n') {
        let body = chunk.trim_end_matches(['\r', '\n']);
        let mut last = 0usize;
        for (start, end) in find_line_matches(body, query, case_sensitive, whole_word) {
            out.push_str(&body[last..start]);
            out.push_str(replacement);
            last = end;
            count += 1;
        }
        out.push_str(&body[last..]);
        out.push_str(&chunk[body.len()..]);
    }
    (out, count)
}

pub(crate) fn search_project_text_at(
    root: &Path,
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
    max_results: usize,
    git_only: bool,
    operation_id: &str,
) -> Result<(Vec<SearchFileMatches>, usize, usize, bool), IpcError> {
    if query.is_empty() {
        return Ok((Vec::new(), 0, 0, false));
    }
    let files = if git_only {
        git_service::list_git_files_at(root, operation_id)?
    } else {
        workspace_state::list_project_files_at(root, operation_id)?
    };
    let limit = max_results.clamp(1, MAX_SEARCH_RESULTS_CAP);
    let mut results = Vec::new();
    let mut total_matches = 0usize;
    let mut searched_files = 0usize;
    let mut truncated = false;

    for relative_path in files {
        if total_matches >= limit {
            truncated = true;
            break;
        }
        let Some(text) = read_searchable_text(root, &relative_path) else {
            continue;
        };
        searched_files += 1;

        let mut file_matches = Vec::new();
        for (line_idx, line) in text.lines().enumerate() {
            let line_hits = find_line_matches(line, query, case_sensitive, whole_word);
            if line_hits.is_empty() {
                continue;
            }
            let preview = truncate_line_preview(line);
            for (start, end) in line_hits {
                if total_matches >= limit {
                    truncated = true;
                    break;
                }
                file_matches.push(SearchMatch {
                    line: line_idx + 1,
                    column: line[..start].chars().count() + 1,
                    match_length: line[start..end].chars().count(),
                    line_text: preview.clone(),
                });
                total_matches += 1;
            }
            if truncated {
                break;
            }
        }
        if !file_matches.is_empty() {
            results.push(SearchFileMatches {
                relative_path,
                matches: file_matches,
            });
        }
    }

    Ok((results, total_matches, searched_files, truncated))
}

#[tauri::command]
pub(crate) async fn search_project_text(
    request: SearchProjectRequest,
) -> Result<SearchProjectResponse, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(IpcError::new(
            "invalid_search_request",
            "The search request is invalid or uses an unsupported schema.",
            request.operation_id,
            false,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        IpcError::new(
            "project_unavailable",
            "The project folder is no longer available.",
            request.operation_id.clone(),
            true,
        )
    })?;
    let operation_id = request.operation_id.clone();
    let query = request.query.clone();
    let max_results = request.max_results.unwrap_or(DEFAULT_SEARCH_RESULTS);
    let git_only = request.git_only;
    let (files, total_matches, searched_files, truncated) =
        tokio::task::spawn_blocking(move || {
            search_project_text_at(
                &root,
                &query,
                request.case_sensitive,
                request.whole_word,
                max_results,
                git_only,
                &operation_id,
            )
        })
        .await
        .map_err(|_| {
            IpcError::new(
                "search_failed",
                "Workspace search did not finish cleanly.",
                request.operation_id.clone(),
                true,
            )
        })??;

    Ok(SearchProjectResponse {
        schema_version: IPC_SCHEMA_VERSION,
        operation_id: request.operation_id,
        files,
        total_matches,
        searched_files,
        truncated,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceProjectTextRequest {
    pub schema_version: u16,
    pub operation_id: String,
    pub project_id: String,
    pub query: String,
    pub replacement: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub git_only: bool,
    pub skip_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceProjectTextResponse {
    pub schema_version: u16,
    pub operation_id: String,
    pub replaced_matches: usize,
    pub replaced_files: usize,
    pub skipped_files: usize,
}

pub(crate) fn replace_project_text_at(
    root: &Path,
    request: &ReplaceProjectTextRequest,
) -> Result<(usize, usize, usize), IpcError> {
    if request.query.is_empty() {
        return Ok((0, 0, 0));
    }
    let files = if request.git_only {
        git_service::list_git_files_at(root, &request.operation_id)?
    } else {
        workspace_state::list_project_files_at(root, &request.operation_id)?
    };
    let (mut replaced_matches, mut replaced_files, mut skipped_files) = (0usize, 0usize, 0usize);
    for relative_path in files {
        let Some(text) = read_searchable_text(root, &relative_path) else {
            continue;
        };
        let (updated, count) = replace_in_text(
            &text,
            &request.query,
            &request.replacement,
            request.case_sensitive,
            request.whole_word,
        );
        if count == 0 {
            continue;
        }
        if request.skip_paths.contains(&relative_path) {
            skipped_files += 1;
            continue;
        }
        match fs_service::save_project_file_contents(
            &request.project_id,
            &relative_path,
            &text,
            &updated,
            &request.operation_id,
        ) {
            Ok(()) => {
                replaced_matches += count;
                replaced_files += 1;
            }
            Err(_) => skipped_files += 1,
        }
    }
    Ok((replaced_matches, replaced_files, skipped_files))
}

#[tauri::command]
pub(crate) async fn replace_project_text(
    request: ReplaceProjectTextRequest,
) -> Result<ReplaceProjectTextResponse, IpcError> {
    if request.schema_version != IPC_SCHEMA_VERSION || !validate_operation_id(&request.operation_id)
    {
        return Err(IpcError::new(
            "invalid_replace_request",
            "The replace request is invalid or uses an unsupported schema.",
            request.operation_id,
            false,
        ));
    }
    let root = fs::canonicalize(&request.project_id).map_err(|_| {
        IpcError::new(
            "project_unavailable",
            "The project folder is no longer available.",
            request.operation_id.clone(),
            true,
        )
    })?;
    let operation_id = request.operation_id.clone();
    let (replaced_matches, replaced_files, skipped_files) =
        tokio::task::spawn_blocking(move || replace_project_text_at(&root, &request))
            .await
            .map_err(|_| {
                IpcError::new(
                    "replace_failed",
                    "Workspace replace did not finish cleanly.",
                    operation_id.clone(),
                    true,
                )
            })??;

    Ok(ReplaceProjectTextResponse {
        schema_version: IPC_SCHEMA_VERSION,
        operation_id,
        replaced_matches,
        replaced_files,
        skipped_files,
    })
}

#[cfg(test)]
mod search_tests {
    use super::*;

    #[test]
    fn replace_keeps_line_endings_and_respects_whole_word_and_skip() {
        let temp = tempfile_dir("replace-basic");
        fs::write(temp.join("a.txt"), "alpha Alpha\r\nalphabet\nkeep\n").unwrap();
        let mut request = ReplaceProjectTextRequest {
            schema_version: IPC_SCHEMA_VERSION,
            operation_id: "op-replace-1".to_owned(),
            project_id: temp.to_string_lossy().into_owned(),
            query: "alpha".to_owned(),
            replacement: "beta".to_owned(),
            case_sensitive: false,
            whole_word: true,
            git_only: false,
            skip_paths: Vec::new(),
        };

        request.skip_paths = vec!["a.txt".to_owned()];
        assert_eq!(replace_project_text_at(&temp, &request).unwrap(), (0, 0, 1));
        request.skip_paths.clear();
        assert_eq!(replace_project_text_at(&temp, &request).unwrap(), (2, 1, 0));
        assert_eq!(
            fs::read_to_string(temp.join("a.txt")).unwrap(),
            "beta beta\r\nalphabet\nkeep\n"
        );

        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn searches_with_case_and_whole_word_and_skips_binary() {
        let temp = tempfile_dir("search-basic");
        fs::create_dir_all(temp.join("src")).unwrap();
        fs::create_dir_all(temp.join("node_modules/pkg")).unwrap();
        fs::write(
            temp.join("src/main.ts"),
            "const alpha = 1;\nconst alphabet = 2;\nconst AlphaBeta = 3;\n",
        )
        .unwrap();
        fs::write(temp.join("src/bin.dat"), b"alpha\0binary").unwrap();
        fs::write(temp.join("node_modules/pkg/index.ts"), "alpha\n").unwrap();

        let (files, total, searched, truncated) =
            search_project_text_at(&temp, "alpha", false, false, 50, false, "op-search-1").unwrap();
        assert_eq!(searched, 1);
        assert_eq!(total, 3);
        assert!(!truncated);
        assert_eq!(files[0].relative_path, "src/main.ts");

        let (word_files, word_total, _, _) =
            search_project_text_at(&temp, "alpha", true, true, 50, false, "op-search-2").unwrap();
        assert_eq!(word_total, 1);
        assert_eq!(word_files[0].matches[0].line, 1);
        assert_eq!(word_files[0].matches[0].column, 7);

        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn truncates_at_max_results() {
        let temp = tempfile_dir("search-trunc");
        fs::write(temp.join("a.txt"), "hit one\nhit two\nhit three\n").unwrap();

        let (files, total, _, truncated) =
            search_project_text_at(&temp, "hit", true, false, 2, false, "op-search-3").unwrap();
        assert_eq!(total, 2);
        assert!(truncated);
        assert_eq!(files[0].matches.len(), 2);

        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn git_only_searches_tracked_and_untracked_non_ignored_files() {
        let temp = tempfile_dir("search-git");
        fs::create_dir_all(temp.join("src")).unwrap();
        fs::write(temp.join(".gitignore"), "ignored.txt\n").unwrap();
        fs::write(temp.join("src/main.ts"), "alpha\n").unwrap();
        fs::write(temp.join("ignored.txt"), "alpha\n").unwrap();
        fs::write(temp.join("plain.txt"), "beta\n").unwrap();
        assert!(Command::new("git")
            .args(["init", "-q"])
            .current_dir(&temp)
            .status()
            .unwrap()
            .success());

        let (files, total, _, _) =
            search_project_text_at(&temp, "alpha", false, false, 50, true, "op-search-git")
                .unwrap();
        assert_eq!(total, 1);
        assert_eq!(files[0].relative_path, "src/main.ts");

        let _ = fs::remove_dir_all(&temp);
    }

    fn tempfile_dir(prefix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("laplace-{prefix}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
}
