use super::*;

pub(crate) const MAX_CHECKPOINT_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CapturedFile {
    pub(crate) path: String,
    pub(crate) kind: &'static str,
    pub(crate) content: Option<Vec<u8>>,
    pub(crate) executable: bool,
}

#[derive(Debug)]
pub(crate) struct CapturedWorkspace {
    pub(crate) files: Vec<CapturedFile>,
    pub(crate) payload_bytes: u64,
    pub(crate) digest: String,
}

pub(crate) fn ensure_safe_parent_chain(
    root: &Path,
    relative: &str,
    operation_id: &str,
) -> Result<(), IpcError> {
    let relative_path = Path::new(relative);
    crate::review::validate_safe_relative_path(relative, operation_id)?;
    let components: Vec<_> = relative_path.components().collect();
    let mut parent = root.to_path_buf();
    for component in components.iter().take(components.len().saturating_sub(1)) {
        if let Component::Normal(name) = component {
            parent.push(name);
            match fs::symlink_metadata(&parent) {
                Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
                    return Err(terminal_error(
                        "checkpoint_symlink_unsupported",
                        "Checkpoint paths cannot pass through symbolic links.",
                        operation_id,
                    ));
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
                Err(_) => {
                    return Err(terminal_error(
                        "checkpoint_file_read_failed",
                        "A checkpoint parent directory could not be inspected.",
                        operation_id,
                    ));
                }
            }
        }
    }
    Ok(())
}

pub(crate) fn capture_workspace(
    root: &Path,
    operation_id: &str,
) -> Result<CapturedWorkspace, IpcError> {
    let listed = Command::new("git")
        .args([
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
        ])
        .current_dir(root)
        .output()
        .map_err(|_| {
            terminal_error(
                "checkpoint_git_failed",
                "Git could not list checkpoint files.",
                operation_id,
            )
        })?;
    if !listed.status.success() {
        return Err(terminal_error(
            "checkpoint_git_failed",
            "Git could not list non-ignored checkpoint files.",
            operation_id,
        ));
    }

    let mut paths = listed
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .map(|path| {
            std::str::from_utf8(path).map(str::to_owned).map_err(|_| {
                terminal_error(
                    "checkpoint_path_unsupported",
                    "A checkpoint path is not valid UTF-8 and cannot be restored safely.",
                    operation_id,
                )
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    paths.sort();
    paths.dedup();

    let mut files = Vec::with_capacity(paths.len());
    let mut payload_bytes = 0u64;
    let mut hasher = Sha256::new();
    for relative in paths {
        let relative_path = Path::new(&relative);
        if relative_path.is_absolute()
            || relative_path
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err(terminal_error(
                "checkpoint_path_invalid",
                "Git returned an unsafe checkpoint path.",
                operation_id,
            ));
        }

        let full_path = root.join(relative_path);
        ensure_safe_parent_chain(root, &relative, operation_id)?;
        let mut parent = root.to_path_buf();
        let components: Vec<_> = relative_path.components().collect();
        let mut missing_parent = false;
        for component in components.iter().take(components.len().saturating_sub(1)) {
            if let Component::Normal(name) = component {
                parent.push(name);
                let metadata = match fs::symlink_metadata(&parent) {
                    Ok(metadata) => metadata,
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        missing_parent = true;
                        break;
                    }
                    Err(_) => {
                        return Err(terminal_error(
                            "checkpoint_file_read_failed",
                            "A checkpoint file parent could not be inspected.",
                            operation_id,
                        ))
                    }
                };
                if metadata.file_type().is_symlink() || !metadata.is_dir() {
                    return Err(terminal_error(
                        "checkpoint_symlink_unsupported",
                        "Checkpoint paths cannot pass through symbolic links.",
                        operation_id,
                    ));
                }
            }
        }

        let (kind, content, executable) = if missing_parent {
            ("missing", None, false)
        } else {
            match fs::symlink_metadata(&full_path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    ("missing", None, false)
                }
                Err(_) => {
                    return Err(terminal_error(
                        "checkpoint_file_read_failed",
                        "A checkpoint file could not be inspected.",
                        operation_id,
                    ));
                }
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    let target = fs::read_link(&full_path).map_err(|_| {
                        terminal_error(
                            "checkpoint_file_read_failed",
                            "A symbolic-link target could not be read.",
                            operation_id,
                        )
                    })?;
                    let target = target.to_str().ok_or_else(|| {
                        terminal_error(
                        "checkpoint_path_unsupported",
                        "A symbolic-link target is not valid UTF-8 and cannot be restored safely.",
                        operation_id,
                    )
                    })?;
                    ("symlink", Some(target.as_bytes().to_vec()), false)
                }
                Ok(metadata) if metadata.is_file() => {
                    if payload_bytes.saturating_add(metadata.len()) > MAX_CHECKPOINT_BYTES {
                        return Err(terminal_error(
                        "checkpoint_too_large",
                        &format!(
                        "Checkpoint exceeds 100 MiB (at least {} bytes at {}). No checkpoint was saved.",
                        payload_bytes.saturating_add(metadata.len()),
                        relative
                        ),
                        operation_id,
                    ));
                    }
                    let remaining = MAX_CHECKPOINT_BYTES.saturating_sub(payload_bytes);
                    let file = fs::File::open(&full_path).map_err(|_| {
                        terminal_error(
                            "checkpoint_file_read_failed",
                            "A checkpoint file could not be read.",
                            operation_id,
                        )
                    })?;
                    let mut bytes = Vec::new();
                    file.take(remaining.saturating_add(1))
                        .read_to_end(&mut bytes)
                        .map_err(|_| {
                            terminal_error(
                                "checkpoint_file_read_failed",
                                "A checkpoint file could not be read.",
                                operation_id,
                            )
                        })?;
                    if bytes.len() as u64 > remaining {
                        return Err(terminal_error(
                            "checkpoint_too_large",
                            &format!(
                            "Checkpoint exceeds 100 MiB at {relative}. No checkpoint was saved."
                        ),
                            operation_id,
                        ));
                    }
                    let executable = is_executable(&metadata);
                    ("file", Some(bytes), executable)
                }
                Ok(_) => {
                    return Err(terminal_error(
                        "checkpoint_file_type_unsupported",
                        "Checkpoint supports regular files and symbolic links only.",
                        operation_id,
                    ));
                }
            }
        };

        if let Some(bytes) = &content {
            payload_bytes = payload_bytes.saturating_add(bytes.len() as u64);
            if payload_bytes > MAX_CHECKPOINT_BYTES {
                return Err(terminal_error(
                    "checkpoint_too_large",
                    &format!(
                        "Checkpoint exceeds 100 MiB ({} bytes captured). No checkpoint was saved.",
                        payload_bytes
                    ),
                    operation_id,
                ));
            }
        }
        hasher.update((relative.len() as u64).to_be_bytes());
        hasher.update(relative.as_bytes());
        hasher.update(kind.as_bytes());
        hasher.update([u8::from(executable)]);
        if let Some(bytes) = &content {
            hasher.update((bytes.len() as u64).to_be_bytes());
            hasher.update(bytes);
        }
        files.push(CapturedFile {
            path: relative,
            kind,
            content,
            executable,
        });
    }

    Ok(CapturedWorkspace {
        files,
        payload_bytes,
        digest: format!("{:x}", hasher.finalize()),
    })
}

#[cfg(unix)]
fn is_executable(metadata: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    metadata.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn is_executable(_: &fs::Metadata) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(root: &Path, args: &[&str]) {
        let output = Command::new("git")
            .args(args)
            .current_dir(root)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn fixture() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "laplace-checkpoint-{}-{}",
            std::process::id(),
            EVENT_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-b", "main"]);
        git(&root, &["config", "user.email", "checkpoint@example.test"]);
        git(&root, &["config", "user.name", "Checkpoint Test"]);
        fs::write(root.join("tracked.txt"), b"tracked").unwrap();
        git(&root, &["add", "tracked.txt"]);
        git(&root, &["commit", "-m", "fixture"]);
        root
    }

    #[test]
    fn captures_tracked_and_non_ignored_untracked_files_without_file_count_truncation() {
        let root = fixture();
        fs::write(root.join("tracked.txt"), b"modified tracked").unwrap();
        fs::write(root.join(".gitignore"), "ignored.bin\ntracked.txt\n").unwrap();
        fs::write(root.join("ignored.bin"), [0, 255, 1]).unwrap();
        fs::write(root.join("binary.bin"), [0, 255, 1]).unwrap();
        for index in 0..260 {
            fs::write(root.join(format!("new-{index:03}.txt")), b"new").unwrap();
        }

        let captured = capture_workspace(&root, "test-checkpoint").unwrap();
        let files: HashMap<_, _> = captured
            .files
            .iter()
            .map(|file| (file.path.as_str(), file))
            .collect();
        assert_eq!(
            files["tracked.txt"].content.as_deref(),
            Some(&b"modified tracked"[..])
        );
        assert_eq!(
            files["binary.bin"].content.as_deref(),
            Some(&[0, 255, 1][..])
        );
        assert!(files.contains_key("new-259.txt"));
        assert!(!files.contains_key("ignored.bin"));
        assert_eq!(captured.files.len(), 263);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_checkpoint_over_100_mib_before_reading_oversized_file() {
        let root = fixture();
        let large = fs::File::create(root.join("large.bin")).unwrap();
        large.set_len(MAX_CHECKPOINT_BYTES + 1).unwrap();
        let error = capture_workspace(&root, "test-checkpoint").unwrap_err();
        assert_eq!(error.code, "checkpoint_too_large");
        let _ = fs::remove_dir_all(root);
    }
}
