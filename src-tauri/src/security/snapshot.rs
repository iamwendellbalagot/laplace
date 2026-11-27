use super::*;

const MAX_FILES: usize = 50_000;
const MAX_ENTRIES: usize = 100_000;
const MAX_PATH_MANIFEST_BYTES: usize = 32 * 1024 * 1024;
const MAX_DEPTH: usize = 64;
const MAX_FILE_BYTES: u64 = 40 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnapshotSummary {
    pub(crate) path: PathBuf,
    pub(crate) digest: String,
    pub(crate) file_count: usize,
    pub(crate) total_bytes: u64,
    pub(crate) skipped_symlinks: usize,
    pub(crate) skipped_submodules: usize,
    pub(crate) skipped_policy_files: usize,
    pub(crate) skipped_ignored_files: usize,
    pub(crate) skipped_oversized_files: usize,
    pub(crate) git_ignore_unavailable: bool,
}

#[derive(Default)]
struct IgnoredEntries {
    files: std::collections::HashSet<PathBuf>,
    dirs: std::collections::HashSet<PathBuf>,
    unavailable: bool,
}

impl IgnoredEntries {
    fn contains(&self, relative: &Path) -> bool {
        if self.files.contains(relative) {
            return true;
        }
        relative
            .ancestors()
            .any(|ancestor| !ancestor.as_os_str().is_empty() && self.dirs.contains(ancestor))
    }
}

struct SnapshotBuilder {
    source_root: PathBuf,
    destination_root: PathBuf,
    ignored: IgnoredEntries,
    manifest: Sha256,
    file_count: usize,
    total_bytes: u64,
    skipped_symlinks: usize,
    skipped_submodules: usize,
    skipped_policy_files: usize,
    skipped_ignored_files: usize,
    skipped_oversized_files: usize,
    visited_entries: usize,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitBranchInfo {
    pub(crate) current_branch: Option<String>,
    pub(crate) branches: Vec<String>,
    pub(crate) default_target_branch: Option<String>,
}

fn cleanup_stale_snapshots(snapshots_root: &Path) {
    let Ok(entries) = fs::read_dir(snapshots_root) else {
        return;
    };
    let now = std::time::SystemTime::now();
    let stale_after = Duration::from_secs(2 * 60 * 60);
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if !name_str.starts_with("scan-") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_dir() {
            continue;
        }
        let is_stale = meta
            .modified()
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= stale_after);
        if is_stale {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn prepare_snapshot_dir(snapshots_root: &Path, operation_id: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(snapshots_root)
        .map_err(|_| "private snapshot storage could not be prepared".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(snapshots_root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "private snapshot permissions could not be secured".to_owned())?;
    }
    cleanup_stale_snapshots(snapshots_root);
    let destination_root = snapshots_root.join(format!("scan-{operation_id}"));
    fs::create_dir(&destination_root)
        .map_err(|_| "a private snapshot with this operation id already exists".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::set_permissions(&destination_root, fs::Permissions::from_mode(0o700)).is_err() {
            let _ = fs::remove_dir_all(&destination_root);
            return Err("private snapshot permissions could not be secured".to_owned());
        }
    }
    Ok(destination_root)
}

fn git_command(root: &Path) -> Command {
    let mut command = Command::new("/usr/bin/git");
    command
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.untrackedCache=false",
        ])
        .current_dir(root)
        .env_clear()
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .envs(
            std::env::var_os("HOME")
                .map(|home| [("HOME", home)])
                .into_iter()
                .flatten(),
        );
    command
}

fn has_excluded_component(relative: &Path) -> bool {
    relative.components().any(|component| match component {
        std::path::Component::Normal(part) => part.to_str().is_none_or(excluded_directory),
        _ => true,
    })
}

fn safe_relative_path(raw: &str) -> Option<PathBuf> {
    if raw.is_empty() || raw.contains('\0') {
        return None;
    }
    let path = PathBuf::from(raw);
    if path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return None;
    }
    Some(path)
}

pub(crate) fn validate_git_ref(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 256
        || trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.contains("@{")
        || trimmed.contains('\\')
        || trimmed
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return Err("the selected Git ref is invalid".to_owned());
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn resolve_commit_oid(root: &Path, rev: &str) -> Result<Option<String>, String> {
    let valid = validate_git_ref(rev)?;
    let spec = format!("{valid}^{{commit}}");
    let output = git_command(root)
        .args(["rev-parse", "--verify", "--end-of-options", &spec])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Git could not inspect repository commits".to_owned())?;
    if !output.status.success() {
        return Ok(None);
    }
    let oid = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if oid.len() < 7 || !oid.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("Git returned an invalid commit identifier".to_owned());
    }
    Ok(Some(oid))
}

pub(crate) fn git_merge_base(
    root: &Path,
    target_oid: &str,
    head_oid: &str,
) -> Result<String, String> {
    let output = git_command(root)
        .args(["merge-base", target_oid, head_oid])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Git merge-base could not be computed".to_owned())?;
    if !output.status.success() {
        return Err("the PR head and target branch do not share a common commit".to_owned());
    }
    let oid = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if oid.len() < 7 || !oid.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("Git returned an invalid merge-base identifier".to_owned());
    }
    Ok(oid)
}

pub(crate) fn list_git_branches(root: &Path) -> GitBranchInfo {
    if !root.join(".git").exists() {
        return GitBranchInfo::default();
    }
    let current_branch = git_command(root)
        .args(["symbolic-ref", "--short", "HEAD"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned())
        .filter(|name| !name.is_empty());

    let refs_output = git_command(root)
        .args([
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/heads",
            "refs/remotes",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok();
    let mut branches = Vec::new();
    if let Some(output) = refs_output.filter(|out| out.status.success()) {
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() && !trimmed.ends_with("/HEAD") {
                branches.push(trimmed.to_owned());
            }
        }
    }
    let default_target_branch = ["origin/main", "main", "origin/master", "master"]
        .into_iter()
        .find(|candidate| branches.iter().any(|b| b == candidate))
        .map(str::to_owned)
        .or_else(|| {
            branches
                .iter()
                .find(|branch| current_branch.as_deref() != Some(branch.as_str()))
                .cloned()
        });

    GitBranchInfo {
        current_branch,
        branches,
        default_target_branch,
    }
}

fn parse_nul_paths(bytes: &[u8]) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    for entry in bytes
        .split(|byte| *byte == 0)
        .filter(|part| !part.is_empty())
    {
        let raw =
            std::str::from_utf8(entry).map_err(|_| "Git returned a non-UTF8 path".to_owned())?;
        if let Some(relative) = safe_relative_path(raw) {
            paths.push(relative);
        }
    }
    Ok(paths)
}

pub(crate) fn changed_paths_working_tree_vs_head(
    root: &Path,
    head_oid: Option<&str>,
) -> Result<Vec<PathBuf>, String> {
    let mut set = std::collections::BTreeSet::new();
    if let Some(oid) = head_oid {
        let diff_out = git_command(root)
            .args(["diff", "--name-only", "-z", oid, "--"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
            .map_err(|_| "Git diff could not be collected".to_owned())?;
        if !diff_out.status.success() {
            return Err("Git diff could not inspect working tree changes".to_owned());
        }
        for path in parse_nul_paths(&diff_out.stdout)? {
            set.insert(path);
        }
    } else {
        let cached_out = git_command(root)
            .args(["ls-files", "--cached", "-z"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
            .map_err(|_| "Git tracked files could not be listed".to_owned())?;
        if cached_out.status.success() {
            for path in parse_nul_paths(&cached_out.stdout)? {
                set.insert(path);
            }
        }
    }
    let untracked_out = git_command(root)
        .args(["ls-files", "--others", "--exclude-standard", "-z"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Git untracked files could not be listed".to_owned())?;
    if !untracked_out.status.success() {
        return Err("Git could not list untracked workspace files".to_owned());
    }
    for path in parse_nul_paths(&untracked_out.stdout)? {
        set.insert(path);
    }
    Ok(set.into_iter().take(MAX_FILES).collect())
}

pub(crate) fn changed_paths_between_commits(
    root: &Path,
    base_oid: Option<&str>,
    target_oid: &str,
) -> Result<Vec<PathBuf>, String> {
    let output = match base_oid {
        Some(base) => git_command(root)
            .args(["diff", "--name-only", "-z", base, target_oid, "--"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output(),
        None => git_command(root)
            .args(["ls-tree", "-r", "--name-only", "-z", target_oid])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output(),
    }
    .map_err(|_| "Git commit changes could not be listed".to_owned())?;
    if !output.status.success() {
        return Err("Git could not compare the selected commits".to_owned());
    }
    let mut set = std::collections::BTreeSet::new();
    for path in parse_nul_paths(&output.stdout)? {
        set.insert(path);
    }
    Ok(set.into_iter().take(MAX_FILES).collect())
}

impl SnapshotBuilder {
    fn copy_regular_file(&mut self, relative: &Path, entry_path: &Path) -> Result<(), String> {
        let Some(name_str) = relative.file_name().and_then(|name| name.to_str()) else {
            self.skipped_policy_files += 1;
            return Ok(());
        };
        if let Some(parent) = relative.parent() {
            if has_excluded_component(parent) {
                self.skipped_policy_files += 1;
                return Ok(());
            }
        }
        let metadata = match fs::symlink_metadata(entry_path) {
            Ok(meta) => meta,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("a workspace file changed during snapshot creation".to_owned()),
        };
        if metadata.file_type().is_symlink() {
            self.skipped_symlinks += 1;
            return Ok(());
        }
        if !metadata.is_file() {
            self.skipped_policy_files += 1;
            return Ok(());
        }
        if excluded_file(name_str) {
            self.skipped_policy_files += 1;
            return Ok(());
        }
        if self.ignored.contains(relative) {
            self.skipped_ignored_files += 1;
            return Ok(());
        }
        if metadata.len() > MAX_FILE_BYTES
            || self.total_bytes.saturating_add(metadata.len()) > MAX_TOTAL_BYTES
            || self.file_count >= MAX_FILES
        {
            self.skipped_oversized_files += 1;
            return Ok(());
        }

        let canonical = fs::canonicalize(entry_path)
            .map_err(|_| "a workspace file changed during snapshot creation".to_owned())?;
        if !canonical.starts_with(&self.source_root) {
            self.skipped_symlinks += 1;
            return Ok(());
        }
        let mut source = fs::File::open(&canonical)
            .map_err(|_| "a workspace file could not be copied".to_owned())?;
        let before = source
            .metadata()
            .map_err(|_| "a workspace file could not be inspected".to_owned())?;
        if !before.is_file() || before.len() != metadata.len() {
            return Err("a workspace file changed during snapshot creation".to_owned());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if before.dev() != metadata.dev() || before.ino() != metadata.ino() {
                return Err("a workspace file changed during snapshot creation".to_owned());
            }
        }

        let destination = self.destination_root.join(relative);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)
                .map_err(|_| "private snapshot storage could not be prepared".to_owned())?;
        }
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .map_err(|_| "private snapshot file could not be created".to_owned())?;
        let mut file_digest = Sha256::new();
        let mut copied = 0u64;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = source
                .read(&mut buffer)
                .map_err(|_| "a workspace file could not be copied".to_owned())?;
            if read == 0 {
                break;
            }
            copied = copied.saturating_add(read as u64);
            if copied > MAX_FILE_BYTES || copied > before.len() {
                return Err("a workspace file grew beyond the snapshot limit".to_owned());
            }
            file_digest.update(&buffer[..read]);
            output
                .write_all(&buffer[..read])
                .map_err(|_| "private snapshot storage could not be written".to_owned())?;
        }
        output
            .flush()
            .map_err(|_| "private snapshot storage could not be finalized".to_owned())?;
        let after_open = source
            .metadata()
            .map_err(|_| "a workspace file changed during snapshot creation".to_owned())?;
        let after_path = fs::metadata(&canonical)
            .map_err(|_| "a workspace file changed during snapshot creation".to_owned())?;
        if copied != before.len()
            || after_open.len() != before.len()
            || after_path.len() != metadata.len()
            || after_open.modified().ok() != before.modified().ok()
            || after_path.modified().ok() != before.modified().ok()
            || {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    after_path.dev() != metadata.dev() || after_path.ino() != metadata.ino()
                }
                #[cfg(not(unix))]
                {
                    false
                }
            }
        {
            return Err("a workspace file changed during snapshot creation".to_owned());
        }

        let relative_string = relative.to_string_lossy();
        self.manifest.update(relative_string.as_bytes());
        self.manifest.update([0]);
        self.manifest.update(file_digest.finalize());
        self.manifest.update([0xff]);
        self.file_count += 1;
        self.total_bytes += copied;
        Ok(())
    }

    fn walk(&mut self, relative_dir: &Path, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err("workspace directory nesting exceeded the snapshot limit".to_owned());
        }
        let source_dir = self.source_root.join(relative_dir);
        let dir_metadata = match fs::symlink_metadata(&source_dir) {
            Ok(meta) => meta,
            Err(error) if depth > 0 && error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(())
            }
            Err(_) => {
                return Err("a workspace directory changed during snapshot creation".to_owned())
            }
        };
        let canonical_dir = match fs::canonicalize(&source_dir) {
            Ok(path) => path,
            Err(error) if depth > 0 && error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(())
            }
            Err(_) => {
                return Err("a workspace directory changed during snapshot creation".to_owned())
            }
        };
        if dir_metadata.file_type().is_symlink()
            || !dir_metadata.is_dir()
            || !canonical_dir.starts_with(&self.source_root)
        {
            return Err("a workspace directory changed during snapshot creation".to_owned());
        }
        let read_dir = match fs::read_dir(&source_dir) {
            Ok(iter) => iter,
            Err(error) if depth > 0 && error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(())
            }
            Err(_) => return Err("workspace files could not be read consistently".to_owned()),
        };
        let mut entries = read_dir
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| "workspace files could not be read consistently".to_owned())?;
        entries.sort_by_key(|entry| entry.file_name());

        for entry in entries {
            self.visited_entries = self.visited_entries.saturating_add(1);
            if self.visited_entries > MAX_ENTRIES {
                return Err("workspace entry count exceeded the snapshot limit".to_owned());
            }
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else {
                self.skipped_policy_files += 1;
                continue;
            };
            let relative = relative_dir.join(name_str);
            let metadata = match fs::symlink_metadata(entry.path()) {
                Ok(meta) => meta,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => {
                    return Err("a workspace file changed during snapshot creation".to_owned())
                }
            };
            if metadata.file_type().is_symlink() {
                self.skipped_symlinks += 1;
                continue;
            }
            if metadata.is_dir() {
                if excluded_directory(name_str) {
                    continue;
                }
                if self.ignored.dirs.contains(&relative) {
                    self.skipped_ignored_files += 1;
                    continue;
                }
                if entry.path().join(".git").exists() {
                    self.skipped_submodules += 1;
                    continue;
                }
                fs::create_dir_all(self.destination_root.join(&relative))
                    .map_err(|_| "private snapshot storage could not be prepared".to_owned())?;
                self.walk(&relative, depth + 1)?;
                continue;
            }
            self.copy_regular_file(&relative, &entry.path())?;
        }
        Ok(())
    }

    fn finish(self) -> SnapshotSummary {
        let git_ignore_unavailable = self.ignored.unavailable;
        SnapshotSummary {
            path: self.destination_root,
            digest: format!("{:x}", self.manifest.finalize()),
            file_count: self.file_count,
            total_bytes: self.total_bytes,
            skipped_symlinks: self.skipped_symlinks,
            skipped_submodules: self.skipped_submodules,
            skipped_policy_files: self.skipped_policy_files,
            skipped_ignored_files: self.skipped_ignored_files,
            skipped_oversized_files: self.skipped_oversized_files,
            git_ignore_unavailable,
        }
    }
}

pub(crate) fn create_full_snapshot(
    source: &Path,
    snapshots_root: &Path,
    operation_id: &str,
) -> Result<SnapshotSummary, String> {
    let source_root = fs::canonicalize(source)
        .map_err(|_| "the selected project is no longer available".to_owned())?;
    if !source_root.is_dir() {
        return Err("security analysis requires a project folder".to_owned());
    }
    let destination_root = prepare_snapshot_dir(snapshots_root, operation_id)?;
    let ignored = match ignored_entries(&source_root) {
        Ok(entries) => entries,
        Err(error) => {
            let _ = fs::remove_dir_all(&destination_root);
            return Err(error);
        }
    };

    let mut builder = SnapshotBuilder {
        source_root,
        destination_root: destination_root.clone(),
        ignored,
        manifest: Sha256::new(),
        file_count: 0,
        total_bytes: 0,
        skipped_symlinks: 0,
        skipped_submodules: 0,
        skipped_policy_files: 0,
        skipped_ignored_files: 0,
        skipped_oversized_files: 0,
        visited_entries: 0,
    };
    if let Err(error) = builder.walk(Path::new(""), 0) {
        let _ = fs::remove_dir_all(&destination_root);
        return Err(error);
    }
    Ok(builder.finish())
}

pub(crate) fn create_working_tree_subset_snapshot(
    source: &Path,
    snapshots_root: &Path,
    operation_id: &str,
    paths: &[PathBuf],
) -> Result<SnapshotSummary, String> {
    let source_root = fs::canonicalize(source)
        .map_err(|_| "the selected project is no longer available".to_owned())?;
    if !source_root.is_dir() {
        return Err("security analysis requires a project folder".to_owned());
    }
    let destination_root = prepare_snapshot_dir(snapshots_root, operation_id)?;
    let ignored = match ignored_entries(&source_root) {
        Ok(entries) => entries,
        Err(error) => {
            let _ = fs::remove_dir_all(&destination_root);
            return Err(error);
        }
    };

    let mut builder = SnapshotBuilder {
        source_root: source_root.clone(),
        destination_root: destination_root.clone(),
        ignored,
        manifest: Sha256::new(),
        file_count: 0,
        total_bytes: 0,
        skipped_symlinks: 0,
        skipped_submodules: 0,
        skipped_policy_files: 0,
        skipped_ignored_files: 0,
        skipped_oversized_files: 0,
        visited_entries: 0,
    };
    for relative in paths {
        // Ensure no ancestor directory is a symlink or git submodule before reading.
        let mut cursor = PathBuf::new();
        let mut blocked = false;
        if let Some(parent) = relative.parent() {
            for component in parent.components() {
                cursor.push(component);
                let dir_path = source_root.join(&cursor);
                match fs::symlink_metadata(&dir_path) {
                    Ok(meta) if meta.file_type().is_symlink() => {
                        builder.skipped_symlinks += 1;
                        blocked = true;
                        break;
                    }
                    Ok(meta) if meta.is_dir() && dir_path.join(".git").exists() => {
                        builder.skipped_submodules += 1;
                        blocked = true;
                        break;
                    }
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        blocked = true;
                        break;
                    }
                    Err(_) => {
                        let _ = fs::remove_dir_all(&destination_root);
                        return Err(
                            "a workspace directory changed during snapshot creation".to_owned()
                        );
                    }
                }
            }
        }
        if blocked {
            continue;
        }
        let entry_path = source_root.join(relative);
        if let Err(error) = builder.copy_regular_file(relative, &entry_path) {
            let _ = fs::remove_dir_all(&destination_root);
            return Err(error);
        }
    }
    Ok(builder.finish())
}

pub(crate) fn create_git_tree_snapshot(
    source: &Path,
    snapshots_root: &Path,
    operation_id: &str,
    commit_oid: &str,
    paths_filter: Option<&[PathBuf]>,
) -> Result<SnapshotSummary, String> {
    let source_root = fs::canonicalize(source)
        .map_err(|_| "the selected project is no longer available".to_owned())?;
    let destination_root = prepare_snapshot_dir(snapshots_root, operation_id)?;
    let filter_set: Option<std::collections::HashSet<&PathBuf>> =
        paths_filter.map(|paths| paths.iter().collect());

    let result = (|| -> Result<SnapshotSummary, String> {
        let ls_out = git_command(&source_root)
            .args(["ls-tree", "-r", "-z", commit_oid])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
            .map_err(|_| "Git tree entries could not be listed".to_owned())?;
        if !ls_out.status.success() {
            return Err("Git could not read the selected commit tree".to_owned());
        }

        let mut builder = SnapshotBuilder {
            source_root: source_root.clone(),
            destination_root: destination_root.clone(),
            ignored: IgnoredEntries::default(),
            manifest: Sha256::new(),
            file_count: 0,
            total_bytes: 0,
            skipped_symlinks: 0,
            skipped_submodules: 0,
            skipped_policy_files: 0,
            skipped_ignored_files: 0,
            skipped_oversized_files: 0,
            visited_entries: 0,
        };

        let mut candidates: Vec<(PathBuf, String)> = Vec::new();
        for record in ls_out
            .stdout
            .split(|byte| *byte == 0)
            .filter(|r| !r.is_empty())
        {
            let record_str = std::str::from_utf8(record)
                .map_err(|_| "Git tree contained a non-UTF8 path".to_owned())?;
            let Some((meta_part, path_part)) = record_str.split_once('\t') else {
                continue;
            };
            let Some(relative) = safe_relative_path(path_part) else {
                continue;
            };
            if let Some(filter) = &filter_set {
                if !filter.contains(&relative) {
                    continue;
                }
            }
            let mut meta_fields = meta_part.split_whitespace();
            let mode = meta_fields.next().unwrap_or("");
            let obj_type = meta_fields.next().unwrap_or("");
            let blob_oid = meta_fields.next().unwrap_or("");
            if mode == "120000" {
                builder.skipped_symlinks += 1;
                continue;
            }
            if mode == "160000" || obj_type == "commit" {
                builder.skipped_submodules += 1;
                continue;
            }
            if obj_type != "blob" || (mode != "100644" && mode != "100755") {
                builder.skipped_policy_files += 1;
                continue;
            }
            if let Some(parent) = relative.parent() {
                if has_excluded_component(parent) {
                    builder.skipped_policy_files += 1;
                    continue;
                }
            }
            let Some(name_str) = relative.file_name().and_then(|name| name.to_str()) else {
                builder.skipped_policy_files += 1;
                continue;
            };
            if excluded_file(name_str) {
                builder.skipped_policy_files += 1;
                continue;
            }
            if !blob_oid.chars().all(|ch| ch.is_ascii_hexdigit()) || blob_oid.len() < 7 {
                return Err("Git returned an invalid blob identifier".to_owned());
            }
            candidates.push((relative, blob_oid.to_owned()));
        }

        if !candidates.is_empty() {
            let mut batch = git_command(&source_root)
                .args(["cat-file", "--batch"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| "Git blob stream could not be started".to_owned())?;
            let mut batch_in = batch
                .stdin
                .take()
                .ok_or_else(|| "Git blob stream input was unavailable".to_owned())?;
            let oids: Vec<String> = candidates.iter().map(|(_, oid)| oid.clone()).collect();
            let writer = std::thread::spawn(move || -> std::io::Result<()> {
                for oid in oids {
                    writeln!(batch_in, "{oid}")?;
                }
                batch_in.flush()
            });
            let batch_stdout = batch
                .stdout
                .take()
                .ok_or_else(|| "Git blob stream output was unavailable".to_owned())?;
            let mut reader = std::io::BufReader::new(batch_stdout);
            let mut header = String::new();

            let stream_result = (|| -> Result<(), String> {
                for (relative, expected_oid) in candidates {
                    header.clear();
                    let n = std::io::BufRead::read_line(&mut reader, &mut header)
                        .map_err(|_| "Git blob size could not be checked".to_owned())?;
                    if n == 0 {
                        return Err("Git blob stream ended unexpectedly".to_owned());
                    }
                    let mut parts = header.trim_end_matches(['\r', '\n']).split_whitespace();
                    let oid = parts.next().unwrap_or("");
                    let obj_type = parts.next().unwrap_or("");
                    let size_str = parts.next().unwrap_or("");
                    if oid != expected_oid || obj_type != "blob" {
                        return Err("Git blob content could not be verified".to_owned());
                    }
                    let blob_size: u64 = size_str
                        .parse()
                        .map_err(|_| "Git returned an invalid blob size".to_owned())?;
                    if blob_size > MAX_FILE_BYTES
                        || builder.total_bytes.saturating_add(blob_size) > MAX_TOTAL_BYTES
                        || builder.file_count >= MAX_FILES
                    {
                        builder.skipped_oversized_files += 1;
                        let drained = std::io::copy(
                            &mut std::io::Read::take(&mut reader, blob_size),
                            &mut std::io::sink(),
                        )
                        .map_err(|_| "Git blob content could not be skipped".to_owned())?;
                        let mut lf = [0u8; 1];
                        reader
                            .read_exact(&mut lf)
                            .map_err(|_| "Git blob trailer could not be read".to_owned())?;
                        if drained != blob_size || lf[0] != b'\n' {
                            return Err("Git blob content could not be verified".to_owned());
                        }
                        continue;
                    }
                    let mut content = vec![0u8; blob_size as usize];
                    reader
                        .read_exact(&mut content)
                        .map_err(|_| "Git blob content could not be read".to_owned())?;
                    let mut lf = [0u8; 1];
                    reader
                        .read_exact(&mut lf)
                        .map_err(|_| "Git blob content could not be verified".to_owned())?;
                    if lf[0] != b'\n' {
                        return Err("Git blob content could not be verified".to_owned());
                    }

                    let destination = builder.destination_root.join(&relative);
                    if let Some(parent) = destination.parent() {
                        fs::create_dir_all(parent).map_err(|_| {
                            "private snapshot storage could not be prepared".to_owned()
                        })?;
                    }
                    let mut output = fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&destination)
                        .map_err(|_| "private snapshot file could not be created".to_owned())?;
                    output
                        .write_all(&content)
                        .and_then(|_| output.flush())
                        .map_err(|_| "private snapshot storage could not be written".to_owned())?;

                    let file_digest = Sha256::digest(&content);
                    let relative_string = relative.to_string_lossy();
                    builder.manifest.update(relative_string.as_bytes());
                    builder.manifest.update([0]);
                    builder.manifest.update(file_digest);
                    builder.manifest.update([0xff]);
                    builder.file_count += 1;
                    builder.total_bytes += blob_size;
                }
                Ok(())
            })();

            drop(reader);
            if let Err(err) = stream_result {
                let _ = batch.kill();
                let _ = batch.wait();
                let _ = writer.join();
                return Err(err);
            }
            let status = batch
                .wait()
                .map_err(|_| "Git blob stream could not be monitored".to_owned())?;
            let write_res = writer
                .join()
                .map_err(|_| "Git blob stream writer failed".to_owned())?;
            if !status.success() || write_res.is_err() {
                return Err("Git blob content could not be verified".to_owned());
            }
        }
        Ok(builder.finish())
    })();

    if result.is_err() {
        let _ = fs::remove_dir_all(&destination_root);
    }
    result
}

fn collect_ignored_ls_files(
    root: &Path,
    args: &[&str],
    ignored: &mut IgnoredEntries,
) -> Result<(), String> {
    let output = git_command(root)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Git ignore rules could not be checked safely".to_owned())?;
    if !output.status.success() {
        return Err("Git ignore rules could not be checked safely".to_owned());
    }
    if output.stdout.len() > MAX_PATH_MANIFEST_BYTES {
        return Err("workspace ignore manifest exceeded the snapshot limit".to_owned());
    }
    for bytes in output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
    {
        let raw = std::str::from_utf8(bytes)
            .map_err(|_| "an ignored file path was invalid".to_owned())?;
        if let Some(dir_raw) = raw.strip_suffix('/') {
            let Some(relative) = safe_relative_path(dir_raw) else {
                return Err("Git returned an unsafe ignored directory path".to_owned());
            };
            ignored.dirs.insert(relative);
        } else {
            let Some(relative) = safe_relative_path(raw) else {
                return Err("Git returned an unsafe ignored path".to_owned());
            };
            ignored.files.insert(relative);
        }
    }
    Ok(())
}

pub(crate) fn is_usable_git_worktree(root: &Path) -> bool {
    git_command(root)
        .args(["rev-parse", "--is-inside-work-tree"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .is_some_and(|out| String::from_utf8_lossy(&out.stdout).trim() == "true")
}

fn ignored_entries(root: &Path) -> Result<IgnoredEntries, String> {
    let mut ignored = IgnoredEntries::default();
    if !root.join(".git").exists() {
        return Ok(ignored);
    }
    if !is_usable_git_worktree(root) {
        // Incomplete or evicted `.git` folders (common in synced workspaces) should fall back
        // to standard directory/file exclusions instead of blocking full-project scans.
        ignored.unavailable = true;
        return Ok(ignored);
    }
    // Use git ls-files directly so glob characters in filenames (e.g. `[id].tsx`), submodules,
    // and large ignored directories do not abort or pipe-deadlock git check-ignore.
    collect_ignored_ls_files(
        root,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
        &mut ignored,
    )?;
    collect_ignored_ls_files(
        root,
        &[
            "ls-files",
            "--cached",
            "--ignored",
            "--exclude-standard",
            "-z",
        ],
        &mut ignored,
    )?;
    Ok(ignored)
}

fn excluded_directory(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git"
            | ".laplace"
            | "node_modules"
            | "vendor"
            | "target"
            | "dist"
            | "build"
            | ".next"
            | ".nuxt"
            | "coverage"
            | ".cache"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".pytest_cache"
            | ".gradle"
            | "deriveddata"
            | "pods"
    )
}

fn excluded_file(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".semgrepignore"
            | ".opengrepignore"
            | ".trivyignore"
            | "trivy.yaml"
            | "trivy.yml"
            | ".trivy.yaml"
            | ".trivy.yml"
            | ".semgrep.yml"
            | ".semgrep.yaml"
            | ".opengrep.yml"
            | ".opengrep.yaml"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "laplace-security-snapshot-{}-{name}",
            std::process::id()
        ))
    }

    #[test]
    fn copies_regular_files_and_excludes_git_build_outputs_and_scanner_policy() {
        let root = temp_path("source");
        let output = temp_path("output");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&output);
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/app.ts"), "const safe = true;\n").unwrap();
        fs::write(root.join(".trivyignore"), "CVE-should-not-suppress\n").unwrap();
        fs::write(root.join(".gitignore"), "ignored.txt\n").unwrap();
        fs::write(root.join("ignored.txt"), "ignored local content").unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "generated").unwrap();
        let git_init = Command::new("/usr/bin/git")
            .args(["init", "--quiet", "--template="])
            .current_dir(&root)
            .env_clear()
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .status()
            .unwrap();
        assert!(git_init.success());

        let snapshot = create_full_snapshot(&root, &output, "test-run-1").unwrap();

        assert_eq!(snapshot.file_count, 2);
        assert_eq!(snapshot.skipped_ignored_files, 1);
        assert_eq!(
            fs::read_to_string(snapshot.path.join("src/app.ts")).unwrap(),
            "const safe = true;\n"
        );
        assert!(!snapshot.path.join(".trivyignore").exists());
        assert!(!snapshot.path.join("ignored.txt").exists());
        assert!(!snapshot.path.join(".git").exists());
        assert!(!snapshot.path.join("node_modules").exists());
        assert_eq!(snapshot.digest.len(), 64);
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(output);
    }

    #[cfg(unix)]
    #[test]
    fn skips_symlinks_without_following_them_outside_the_project() {
        use std::os::unix::fs::symlink;

        let root = temp_path("symlink-source");
        let output = temp_path("symlink-output");
        let outside = temp_path("outside-file");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&output);
        let _ = fs::remove_file(&outside);
        fs::create_dir_all(&root).unwrap();
        fs::write(&outside, "outside secret").unwrap();
        symlink(&outside, root.join("outside-link")).unwrap();

        let snapshot = create_full_snapshot(&root, &output, "test-run-2").unwrap();

        assert_eq!(snapshot.skipped_symlinks, 1);
        assert!(!snapshot.path.join("outside-link").exists());
        assert_eq!(snapshot.file_count, 0);
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(output);
        let _ = fs::remove_file(outside);
    }

    #[test]
    fn validates_git_refs_and_creates_bounded_git_tree_snapshots() {
        assert!(validate_git_ref("-evil").is_err());
        assert!(validate_git_ref("main..other").is_err());
        assert!(validate_git_ref("HEAD@{1}").is_err());
        assert!(validate_git_ref("feature/auth-fix").is_ok());

        let root = temp_path("git-tree-source");
        let output = temp_path("git-tree-output");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&output);
        fs::create_dir_all(root.join("src")).unwrap();
        let run_git = |args: &[&str]| {
            let status = Command::new("/usr/bin/git")
                .args(args)
                .current_dir(&root)
                .env_clear()
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_AUTHOR_NAME", "Test")
                .env("GIT_AUTHOR_EMAIL", "test@example.com")
                .env("GIT_COMMITTER_NAME", "Test")
                .env("GIT_COMMITTER_EMAIL", "test@example.com")
                .status()
                .unwrap();
            assert!(status.success());
        };
        run_git(&["init", "--quiet", "--template="]);
        fs::write(root.join("src/index.ts"), "export const a = 1;\n").unwrap();
        fs::write(root.join(".trivyignore"), "CVE-1\n").unwrap();
        run_git(&["add", "."]);
        run_git(&["commit", "--quiet", "-m", "init"]);
        let base_oid = resolve_commit_oid(&root, "HEAD").unwrap().unwrap();

        fs::write(root.join("src/index.ts"), "export const a = eval('1');\n").unwrap();
        run_git(&["add", "src/index.ts"]);
        run_git(&["commit", "--quiet", "-m", "second"]);
        let head_oid = resolve_commit_oid(&root, "HEAD").unwrap().unwrap();

        let changed = changed_paths_between_commits(&root, Some(&base_oid), &head_oid).unwrap();
        assert_eq!(changed, vec![PathBuf::from("src/index.ts")]);

        let base_snap =
            create_git_tree_snapshot(&root, &output, "base-1", &base_oid, Some(&changed)).unwrap();
        assert_eq!(base_snap.file_count, 1);
        assert!(!base_snap.path.join(".trivyignore").exists());
        assert_eq!(
            fs::read_to_string(base_snap.path.join("src/index.ts")).unwrap(),
            "export const a = 1;\n"
        );

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(output);
    }

    #[test]
    fn handles_glob_filenames_ignored_dirs_and_nested_submodules() {
        let root = temp_path("special-names");
        let output = temp_path("special-names-output");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&output);
        fs::create_dir_all(root.join("app/[id]")).unwrap();
        fs::create_dir_all(root.join("ignored_venv/lib")).unwrap();
        fs::create_dir_all(root.join("submod")).unwrap();
        fs::write(root.join("app/[id]/page.tsx"), "export const ok = true;\n").unwrap();
        fs::write(root.join(".gitignore"), "ignored_venv/\n").unwrap();
        fs::write(root.join("ignored_venv/lib/pkg.py"), "ignored").unwrap();
        fs::write(root.join("submod/inner.rs"), "fn inner() {}\n").unwrap();

        let run_git = |dir: &Path, args: &[&str]| {
            let status = Command::new("/usr/bin/git")
                .args(args)
                .current_dir(dir)
                .env_clear()
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .status()
                .unwrap();
            assert!(status.success());
        };
        run_git(&root, &["init", "--quiet", "--template="]);
        run_git(&root.join("submod"), &["init", "--quiet", "--template="]);

        let snapshot = create_full_snapshot(&root, &output, "test-run-special").unwrap();

        assert!(snapshot.path.join("app/[id]/page.tsx").exists());
        assert!(!snapshot.path.join("ignored_venv").exists());
        assert!(!snapshot.path.join("submod").exists());
        assert_eq!(snapshot.skipped_ignored_files, 1);
        assert_eq!(snapshot.skipped_submodules, 1);

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(output);
    }

    #[test]
    fn allows_full_snapshot_when_git_metadata_is_incomplete() {
        let root = temp_path("incomplete-git");
        let output = temp_path("incomplete-git-output");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&output);
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join(".venv/lib")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(root.join("src/main.ts"), "export const ready = true;\n").unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "ignored build").unwrap();
        fs::write(root.join(".venv/lib/site.py"), "ignored venv").unwrap();

        let snapshot = create_full_snapshot(&root, &output, "test-run-incomplete-git").unwrap();

        assert!(snapshot.git_ignore_unavailable);
        assert!(snapshot.path.join("src/main.ts").exists());
        assert!(!snapshot.path.join("node_modules").exists());
        assert!(!snapshot.path.join(".venv").exists());
        assert!(!snapshot.path.join(".git").exists());

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(output);
    }
}
