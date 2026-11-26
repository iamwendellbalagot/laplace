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
}

struct SnapshotBuilder {
    source_root: PathBuf,
    destination_root: PathBuf,
    ignored_paths: std::collections::HashSet<PathBuf>,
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

impl SnapshotBuilder {
    fn walk(&mut self, relative_dir: &Path, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err("workspace directory nesting exceeded the snapshot limit".to_owned());
        }
        let source_dir = self.source_root.join(relative_dir);
        let dir_metadata = fs::symlink_metadata(&source_dir)
            .map_err(|_| "a workspace directory changed during snapshot creation".to_owned())?;
        let canonical_dir = fs::canonicalize(&source_dir)
            .map_err(|_| "a workspace directory changed during snapshot creation".to_owned())?;
        if dir_metadata.file_type().is_symlink()
            || !dir_metadata.is_dir()
            || !canonical_dir.starts_with(&self.source_root)
        {
            return Err("a workspace directory changed during snapshot creation".to_owned());
        }
        let mut entries = fs::read_dir(&source_dir)
            .map_err(|_| "workspace files could not be read consistently".to_owned())?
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
            let metadata = fs::symlink_metadata(entry.path())
                .map_err(|_| "a workspace file changed during snapshot creation".to_owned())?;
            if metadata.file_type().is_symlink() {
                self.skipped_symlinks += 1;
                continue;
            }
            if metadata.is_dir() {
                if excluded_directory(name_str) {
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
            if !metadata.is_file() {
                self.skipped_policy_files += 1;
                continue;
            }
            if excluded_file(name_str) {
                self.skipped_policy_files += 1;
                continue;
            }
            if self.ignored_paths.contains(&relative) {
                self.skipped_ignored_files += 1;
                continue;
            }
            if metadata.len() > MAX_FILE_BYTES
                || self.total_bytes.saturating_add(metadata.len()) > MAX_TOTAL_BYTES
                || self.file_count >= MAX_FILES
            {
                self.skipped_oversized_files += 1;
                continue;
            }

            let canonical = fs::canonicalize(entry.path())
                .map_err(|_| "a workspace file changed during snapshot creation".to_owned())?;
            if !canonical.starts_with(&self.source_root) {
                self.skipped_symlinks += 1;
                continue;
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

            let destination = self.destination_root.join(&relative);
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
        }
        Ok(())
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
    fs::create_dir_all(snapshots_root)
        .map_err(|_| "private snapshot storage could not be prepared".to_owned())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(snapshots_root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "private snapshot permissions could not be secured".to_owned())?;
    }
    let ignored_paths = ignored_paths(&source_root)?;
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

    let mut builder = SnapshotBuilder {
        source_root,
        destination_root: destination_root.clone(),
        ignored_paths,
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
    Ok(SnapshotSummary {
        path: destination_root,
        digest: format!("{:x}", builder.manifest.finalize()),
        file_count: builder.file_count,
        total_bytes: builder.total_bytes,
        skipped_symlinks: builder.skipped_symlinks,
        skipped_submodules: builder.skipped_submodules,
        skipped_policy_files: builder.skipped_policy_files,
        skipped_ignored_files: builder.skipped_ignored_files,
        skipped_oversized_files: builder.skipped_oversized_files,
    })
}

fn ignored_paths(root: &Path) -> Result<std::collections::HashSet<PathBuf>, String> {
    if !root.join(".git").exists() {
        return Ok(std::collections::HashSet::new());
    }
    let mut candidates = Vec::new();
    let mut manifest_bytes = 0;
    collect_paths(root, Path::new(""), 0, &mut candidates, &mut manifest_bytes)?;
    if candidates.is_empty() {
        return Ok(std::collections::HashSet::new());
    }
    if candidates.iter().any(|path| {
        path.to_string_lossy()
            .chars()
            .any(|character| matches!(character, '*' | '?' | '[' | ']'))
            || path.to_string_lossy().starts_with(":(")
    }) {
        return Err(
            "a project filename cannot be checked against Git ignore rules safely".to_owned(),
        );
    }
    let mut child = Command::new("/usr/bin/git")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.untrackedCache=false",
            "check-ignore",
            "-z",
            "--stdin",
        ])
        .current_dir(root)
        .env_clear()
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .envs(
            std::env::var_os("HOME")
                .map(|home| [("HOME", home)])
                .into_iter()
                .flatten(),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Git ignore rules could not be checked safely".to_owned())?;
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| "Git ignore input was unavailable".to_owned())?;
        for path in &candidates {
            stdin
                .write_all(path.to_string_lossy().as_bytes())
                .and_then(|_| stdin.write_all(&[0]))
                .map_err(|_| "Git ignore rules could not be checked safely".to_owned())?;
        }
    }
    let output = child
        .wait_with_output()
        .map_err(|_| "Git ignore rules could not be checked safely".to_owned())?;
    if !output.status.success() && output.status.code() != Some(1) {
        return Err("Git ignore rules could not be checked safely".to_owned());
    }
    let mut ignored = std::collections::HashSet::new();
    for bytes in output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
    {
        let path = std::str::from_utf8(bytes)
            .map_err(|_| "an ignored file path was invalid".to_owned())?;
        let relative = PathBuf::from(path);
        if relative.is_absolute()
            || relative
                .components()
                .any(|component| !matches!(component, std::path::Component::Normal(_)))
        {
            return Err("Git returned an unsafe ignored path".to_owned());
        }
        ignored.insert(relative);
    }
    Ok(ignored)
}

fn collect_paths(
    root: &Path,
    relative_dir: &Path,
    depth: usize,
    paths: &mut Vec<PathBuf>,
    manifest_bytes: &mut usize,
) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Err("workspace directory nesting exceeded the snapshot limit".to_owned());
    }
    let mut entries = fs::read_dir(root.join(relative_dir))
        .map_err(|_| "workspace ignore inputs could not be read".to_owned())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "workspace ignore inputs could not be read".to_owned())?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let relative = relative_dir.join(&name);
        let metadata = fs::symlink_metadata(entry.path())
            .map_err(|_| "workspace ignore inputs changed during inspection".to_owned())?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            if !excluded_directory(&name) {
                collect_paths(root, &relative, depth + 1, paths, manifest_bytes)?;
            }
        } else if metadata.is_file() && !excluded_file(&name) {
            *manifest_bytes =
                (*manifest_bytes).saturating_add(relative.to_string_lossy().len() + 1);
            if *manifest_bytes > MAX_PATH_MANIFEST_BYTES {
                return Err("workspace path manifest exceeded its snapshot limit".to_owned());
            }
            paths.push(relative);
            if paths.len() > MAX_FILES {
                return Err("workspace file count exceeded the snapshot limit".to_owned());
            }
        }
    }
    Ok(())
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
}
