CREATE TABLE quality_runs (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL,
    report_json TEXT NOT NULL,
    completed_at INTEGER NOT NULL
);

CREATE INDEX quality_runs_project_completed ON quality_runs(project_id, completed_at DESC);
