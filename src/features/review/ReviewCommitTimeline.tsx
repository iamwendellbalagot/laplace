import type { ReviewCommitSummary } from "../../services/contracts";
import { formatRelativeAge } from "./review-domain";

export function ReviewCommitTimeline({
  commits,
  activeHeadSha,
  loading,
  error,
  onInspectCommit,
  onCompareToHead,
}: {
  commits: ReviewCommitSummary[];
  activeHeadSha?: string;
  loading: boolean;
  error?: string;
  onInspectCommit: (commit: ReviewCommitSummary) => void;
  onCompareToHead: (commit: ReviewCommitSummary) => void;
}) {
  if (loading && commits.length === 0) {
    return <div className="rev-timeline-empty">Loading commit telemetry…</div>;
  }
  if (error) {
    return <p className="inline-error">{error}</p>;
  }
  if (commits.length === 0) {
    return (
      <div className="rev-timeline-empty">
        No Git commits found in this repository.
      </div>
    );
  }

  return (
    <div
      className="rev-commit-timeline"
      role="list"
      aria-label="Recent repository commits"
    >
      {commits.map((commit) => {
        const isActive = activeHeadSha === commit.sha;
        return (
          <div
            key={commit.sha}
            role="listitem"
            className={`rev-commit-card${isActive ? " is-active" : ""}`}
          >
            <button
              type="button"
              className="rev-commit-select"
              onClick={() => onInspectCommit(commit)}
            >
              <div className="rev-commit-top">
                <code className="rev-commit-sha">{commit.shortSha}</code>
                <span className="rev-commit-age">
                  {formatRelativeAge(commit.committedAt)}
                </span>
              </div>
              <strong className="rev-commit-subject">{commit.subject}</strong>
              <div className="rev-commit-meta">
                <span>{commit.author}</span>
                {commit.refs.slice(0, 2).map((refName) => (
                  <span key={refName} className="rev-ref-badge">
                    {refName}
                  </span>
                ))}
              </div>
            </button>
            <div className="rev-commit-actions">
              <button
                type="button"
                className="rev-mini-btn"
                title="Compare this commit against its parent"
                onClick={() => onInspectCommit(commit)}
              >
                Inspect
              </button>
              <button
                type="button"
                className="rev-mini-btn"
                title="Compare this commit against HEAD"
                onClick={() => onCompareToHead(commit)}
              >
                ..HEAD
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
