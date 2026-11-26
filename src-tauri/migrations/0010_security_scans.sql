CREATE TABLE security_scans (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    lifecycle TEXT NOT NULL,
    baseline_ref TEXT,
    target_ref TEXT,
    pr_head_ref TEXT,
    pr_target_ref TEXT,
    opengrep_version TEXT NOT NULL DEFAULT '',
    trivy_version TEXT NOT NULL DEFAULT '',
    snapshot_digest TEXT NOT NULL DEFAULT '',
    file_count INTEGER NOT NULL DEFAULT 0,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    baseline_file_count INTEGER NOT NULL DEFAULT 0,
    skipped_symlinks INTEGER NOT NULL DEFAULT 0,
    skipped_submodules INTEGER NOT NULL DEFAULT 0,
    skipped_policy_files INTEGER NOT NULL DEFAULT 0,
    skipped_ignored_files INTEGER NOT NULL DEFAULT 0,
    skipped_oversized_files INTEGER NOT NULL DEFAULT 0,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    opengrep_json TEXT NOT NULL DEFAULT '{"results":[]}',
    trivy_json TEXT NOT NULL DEFAULT '{"Results":[]}',
    baseline_opengrep_json TEXT,
    baseline_trivy_json TEXT,
    review_findings_json TEXT NOT NULL DEFAULT '[]',
    verification_overrides_json TEXT NOT NULL DEFAULT '{}',
    error_message TEXT,
    started_at INTEGER NOT NULL,
    completed_at INTEGER NOT NULL
);

CREATE INDEX security_scans_project_completed
    ON security_scans(project_id, completed_at DESC);
