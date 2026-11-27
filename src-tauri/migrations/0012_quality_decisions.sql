CREATE TABLE quality_decisions (
    project_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, fingerprint)
);

CREATE INDEX quality_decisions_project ON quality_decisions(project_id, updated_at DESC);
