CREATE TABLE workspace_checkpoints (
    id TEXT PRIMARY KEY NOT NULL,
    change_id TEXT NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('manual', 'automatic')),
    source_digest TEXT NOT NULL,
    base_head TEXT NOT NULL,
    file_count INTEGER NOT NULL,
    payload_bytes INTEGER NOT NULL,
    complete INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);

CREATE INDEX workspace_checkpoints_change
    ON workspace_checkpoints(change_id, created_at DESC);

CREATE TABLE workspace_checkpoint_files (
    checkpoint_id TEXT NOT NULL REFERENCES workspace_checkpoints(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'symlink', 'missing')),
    content BLOB,
    executable INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (checkpoint_id, file_path)
);
