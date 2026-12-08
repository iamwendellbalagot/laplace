use super::*;

pub(super) fn parse_blame_porcelain(path: &str, revision: &str, raw: &[u8]) -> GitFileBlame {
    let text = String::from_utf8_lossy(raw);
    let mut commits: HashMap<String, GitBlameCommit> = HashMap::new();
    let mut lines: Vec<GitBlameLine> = Vec::new();
    let mut current_sha: Option<String> = None;
    let mut current_orig_line = 0usize;
    let mut current_final_line = 0usize;

    for raw_line in text.lines() {
        if raw_line.starts_with('\t') {
            if let Some(sha) = current_sha.take() {
                if current_final_line > 0 {
                    lines.push(GitBlameLine {
                        line: current_final_line,
                        sha,
                        orig_line: current_orig_line,
                    });
                }
            }
            continue;
        }
        if current_sha.is_none() {
            let mut parts = raw_line.split_whitespace();
            if let (Some(sha), Some(orig_s), Some(final_s)) =
                (parts.next(), parts.next(), parts.next())
            {
                if sha.len() == 40
                    && sha.bytes().all(|b| b.is_ascii_hexdigit())
                    && orig_s.parse::<usize>().is_ok()
                    && final_s.parse::<usize>().is_ok()
                {
                    let orig_line = orig_s.parse::<usize>().unwrap_or(0);
                    let final_line = final_s.parse::<usize>().unwrap_or(0);
                    let uncommitted = sha == ZERO_BLAME_SHA;
                    commits
                        .entry(sha.to_owned())
                        .or_insert_with(|| GitBlameCommit {
                            sha: sha.to_owned(),
                            short_sha: if uncommitted {
                                "LOCAL".to_owned()
                            } else {
                                sha[..8].to_owned()
                            },
                            author: if uncommitted {
                                "Uncommitted".to_owned()
                            } else {
                                "Unknown".to_owned()
                            },
                            authored_at: 0,
                            summary: if uncommitted {
                                "Working tree edit".to_owned()
                            } else {
                                String::new()
                            },
                            uncommitted,
                        });
                    current_sha = Some(sha.to_owned());
                    current_orig_line = orig_line;
                    current_final_line = final_line;
                }
            }
            continue;
        }

        if let Some(sha) = current_sha.as_deref() {
            if let Some(entry) = commits.get_mut(sha) {
                if let Some(author) = raw_line.strip_prefix("author ") {
                    if !entry.uncommitted {
                        entry.author = author.trim().to_owned();
                    }
                } else if let Some(ts) = raw_line.strip_prefix("author-time ") {
                    if let Ok(secs) = ts.trim().parse::<i64>() {
                        entry.authored_at = secs * 1000;
                    }
                } else if let Some(summary) = raw_line.strip_prefix("summary ") {
                    if !entry.uncommitted {
                        entry.summary = summary.trim().to_owned();
                    }
                }
            }
        }
    }

    lines.sort_by_key(|item| item.line);
    GitFileBlame {
        path: path.to_owned(),
        revision: revision.to_owned(),
        commits,
        lines,
        truncated: false,
    }
}

pub(crate) fn get_git_file_blame_at(
    root: &Path,
    relative_path: &str,
    revision: Option<&str>,
    operation_id: &str,
) -> Result<GitFileBlame, IpcError> {
    validate_safe_relative_path(relative_path, operation_id)?;
    let rev_label = match revision.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw_ref) => resolve_git_commit_or_empty_tree(root, raw_ref, operation_id)?,
        None => "WORKTREE".to_owned(),
    };
    if rev_label == EMPTY_TREE_SHA {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }

    if rev_label == "WORKTREE" {
        let full_path = root.join(relative_path);
        if !full_path.is_file() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        if let Ok(meta) = fs::metadata(&full_path) {
            if meta.len() > MAX_PROJECT_FILE_BYTES {
                return Ok(GitFileBlame {
                    path: relative_path.to_owned(),
                    revision: rev_label,
                    commits: HashMap::new(),
                    lines: Vec::new(),
                    truncated: true,
                });
            }
        }
        let tracked = git_read_raw(
            root,
            &["ls-files", "--error-unmatch", "--", relative_path],
            operation_id,
        )?;
        if !tracked.status.success() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        let output = git_read_raw(
            root,
            &["blame", "--line-porcelain", "-w", "--", relative_path],
            operation_id,
        )?;
        if !output.status.success() {
            return Ok(GitFileBlame {
                path: relative_path.to_owned(),
                revision: rev_label,
                commits: HashMap::new(),
                lines: Vec::new(),
                truncated: false,
            });
        }
        return Ok(parse_blame_porcelain(
            relative_path,
            &rev_label,
            &output.stdout,
        ));
    }

    let spec = format!("{rev_label}:{relative_path}");
    let exists = git_read_raw(root, &["cat-file", "-e", &spec], operation_id)?;
    if !exists.status.success() {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }
    let output = git_read_raw(
        root,
        &[
            "blame",
            "--line-porcelain",
            "-w",
            &rev_label,
            "--",
            relative_path,
        ],
        operation_id,
    )?;
    if !output.status.success() {
        return Ok(GitFileBlame {
            path: relative_path.to_owned(),
            revision: rev_label,
            commits: HashMap::new(),
            lines: Vec::new(),
            truncated: false,
        });
    }
    Ok(parse_blame_porcelain(
        relative_path,
        &rev_label,
        &output.stdout,
    ))
}

pub(crate) fn list_review_commits_at(
    root: &Path,
    relative_path: Option<&str>,
    limit: usize,
    operation_id: &str,
) -> Result<ReviewCommitsSnapshot, IpcError> {
    if let Some(rel) = relative_path {
        validate_safe_relative_path(rel, operation_id)?;
    }
    let status = read_git_status_at(root, operation_id)?;
    let head_sha = read_git_head(root, operation_id)?;
    let bounded_limit = limit.clamp(1, 60);
    let limit_arg = format!("-n{bounded_limit}");
    let mut args = vec![
        "log",
        &limit_arg,
        "--format=%H%x1f%h%x1f%P%x1f%D%x1f%s%x1f%an%x1f%at",
    ];
    if let Some(rel) = relative_path {
        args.push("--follow");
        args.push("--");
        args.push(rel);
    }
    let commits = match git_read_raw(root, &args, operation_id) {
        Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| {
                let mut parts = line.split('\x1f');
                let sha = parts.next()?.trim().to_owned();
                let short_sha = parts.next()?.trim().to_owned();
                let parents_raw = parts.next()?.trim();
                let refs_raw = parts.next()?.trim();
                let subject = parts.next()?.trim().to_owned();
                let author = parts.next()?.trim().to_owned();
                let secs: i64 = parts.next()?.trim().parse().ok()?;
                if sha.is_empty() {
                    return None;
                }
                let parent_shas = parents_raw.split_whitespace().map(str::to_owned).collect();
                let refs = refs_raw
                    .split(',')
                    .map(|item| item.trim().trim_start_matches("HEAD -> ").trim().to_owned())
                    .filter(|item| !item.is_empty() && item != "HEAD")
                    .collect();
                Some(ReviewCommitSummary {
                    sha,
                    short_sha,
                    parent_shas,
                    refs,
                    subject,
                    author,
                    committed_at: secs * 1000,
                })
            })
            .collect(),
        _ => Vec::new(),
    };

    let refs = match git_read_raw(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:short)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
        operation_id,
    ) {
        Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.ends_with("/HEAD"))
            .take(30)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    };

    Ok(ReviewCommitsSnapshot {
        branch: status.branch,
        head_sha,
        commits,
        refs,
    })
}

pub(crate) fn list_git_ref_diff_files_at(
    root: &Path,
    base_ref: &str,
    head_ref: &str,
    use_merge_base: bool,
    operation_id: &str,
) -> Result<Vec<GitRefDiffFile>, IpcError> {
    let raw_base_sha = resolve_git_commit_or_empty_tree(root, base_ref, operation_id)?;
    let head_sha = resolve_git_commit_or_empty_tree(root, head_ref, operation_id)?;
    if head_sha == EMPTY_TREE_SHA {
        return Err(terminal_error(
            "invalid_git_ref",
            "Target revision cannot be empty tree.",
            operation_id,
        ));
    }
    let base_sha =
        resolve_effective_base_sha(root, &raw_base_sha, &head_sha, use_merge_base, operation_id)?;

    let status_out = git_read_raw(
        root,
        &[
            "diff",
            "--no-renames",
            "--name-status",
            "-z",
            &base_sha,
            &head_sha,
            "--",
        ],
        operation_id,
    )?;
    if !status_out.status.success() {
        return Err(terminal_error(
            "git_diff_failed",
            "Git could not compare the selected revisions.",
            operation_id,
        ));
    }

    let numstat_out = git_read_raw(
        root,
        &[
            "diff",
            "--no-renames",
            "--numstat",
            "-z",
            &base_sha,
            &head_sha,
            "--",
        ],
        operation_id,
    )?;

    let mut stats_by_path: HashMap<String, (usize, usize)> = HashMap::new();
    if numstat_out.status.success() {
        let raw = String::from_utf8_lossy(&numstat_out.stdout);
        for rec in raw.split('\0').filter(|item| !item.is_empty()) {
            let mut cols = rec.splitn(3, '\t');
            if let (Some(add_s), Some(del_s), Some(path)) = (cols.next(), cols.next(), cols.next())
            {
                let added = add_s.trim().parse::<usize>().unwrap_or(0);
                let removed = del_s.trim().parse::<usize>().unwrap_or(0);
                stats_by_path.insert(path.to_owned(), (added, removed));
            }
        }
    }

    let status_raw = String::from_utf8_lossy(&status_out.stdout);
    let mut fields = status_raw.split('\0').filter(|item| !item.is_empty());
    let mut files = Vec::new();
    while let (Some(code), Some(path)) = (fields.next(), fields.next()) {
        if files.len() >= 500 {
            break;
        }
        let status = match code.chars().next() {
            Some('A') => "added",
            Some('D') => "deleted",
            Some('R') => "renamed",
            _ => "modified",
        };
        let (added_lines, removed_lines) = stats_by_path.get(path).copied().unwrap_or((0, 0));
        files.push(GitRefDiffFile {
            path: path.to_owned(),
            status: status.to_owned(),
            added_lines,
            removed_lines,
        });
    }
    Ok(files)
}
