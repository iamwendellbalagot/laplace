import { useState } from "react";
import {
  MAX_WORKTREE_WORKERS,
  type WorktreeWorkerSlot,
} from "../../state/worker-store";

function workerStatusTag(worker: WorktreeWorkerSlot): {
  label: string;
  tone: string;
} {
  if (worker.pendingPermission || worker.status === "waiting_approval") {
    return { label: "APPROVE", tone: "is-warn" };
  }
  if (worker.status === "running" || worker.status === "preparing") {
    return { label: "RUN", tone: "is-active" };
  }
  if (worker.status === "failed") {
    return { label: "ERR", tone: "is-danger" };
  }
  if (worker.receipt?.verificationStatus === "verified") {
    return { label: "VERIFIED", tone: "is-good" };
  }
  if (worker.receipt?.verificationStatus === "failed") {
    return { label: "FAIL", tone: "is-danger" };
  }
  if (worker.snapshot && worker.snapshot.files.length > 0) {
    return { label: `${worker.snapshot.files.length}Δ`, tone: "is-idle" };
  }
  return { label: "CLEAN", tone: "is-idle" };
}

export function WorkerStrip({
  workers,
  activeWorkerId,
  canSpawn,
  spawning,
  onSelectWorker,
  onSpawnWorker,
}: {
  workers: readonly WorktreeWorkerSlot[];
  activeWorkerId: string | null;
  canSpawn: boolean;
  spawning: boolean;
  onSelectWorker: (workerId: string | null) => void;
  onSpawnWorker: (initialPrompt?: string) => Promise<void>;
}) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [taskDraft, setTaskDraft] = useState("");
  const atCap = workers.length >= MAX_WORKTREE_WORKERS;

  return (
    <div
      className="rook-worker-strip"
      role="region"
      aria-label="Worktree workers"
    >
      <div className="rook-worker-tabs">
        <button
          type="button"
          className={`rook-worker-tab${activeWorkerId === null ? " is-selected" : ""}`}
          title="Main workspace checkout"
          onClick={() => onSelectWorker(null)}
        >
          <span>MAIN</span>
        </button>
        {workers.map((worker) => {
          const tag = workerStatusTag(worker);
          return (
            <button
              key={worker.id}
              type="button"
              className={`rook-worker-tab${activeWorkerId === worker.id ? " is-selected" : ""}`}
              title={`${worker.branch} (${worker.status})`}
              onClick={() => onSelectWorker(worker.id)}
            >
              <span>{worker.label}</span>
              <span className={`rook-worker-badge ${tag.tone}`}>
                {tag.label}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className="rook-worker-add"
          disabled={!canSpawn || atCap || spawning}
          title={
            !canSpawn
              ? "Requires a trusted Git repository"
              : atCap
                ? `Maximum ${MAX_WORKTREE_WORKERS} concurrent worktrees reached`
                : "Create an isolated Git worktree for parallel Build"
          }
          onClick={() => setComposerOpen((open) => !open)}
        >
          {spawning
            ? "Preparing…"
            : `+ Worktree (${workers.length}/${MAX_WORKTREE_WORKERS})`}
        </button>
      </div>
      {composerOpen && (
        <form
          className="rook-worker-spawn-form"
          onSubmit={(event) => {
            event.preventDefault();
            const prompt = taskDraft.trim();
            setComposerOpen(false);
            setTaskDraft("");
            void onSpawnWorker(prompt || undefined);
          }}
        >
          <input
            type="text"
            value={taskDraft}
            placeholder="Task for new isolated worktree (optional)…"
            onChange={(event) => setTaskDraft(event.target.value)}
            autoFocus
          />
          <button
            type="submit"
            className="button button-primary"
            disabled={spawning}
          >
            Launch →
          </button>
          <button
            type="button"
            className="button button-quiet"
            onClick={() => {
              setComposerOpen(false);
              setTaskDraft("");
            }}
          >
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
