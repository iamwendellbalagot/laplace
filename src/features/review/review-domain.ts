import type {
  GitBlameCommit,
  GitFileBlame,
  ReviewCommitSummary,
} from "../../services/contracts";

export type ReviewFileBadgeFilter = "all" | "new" | "mod" | "del";

export type BlameAgeBucket = "local" | "hot" | "warm" | "cool";

export interface ReviewCompareRange {
  baseRef: string;
  headRef: string;
  label: string;
  commit?: ReviewCommitSummary;
}

export interface ReviewListFile {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  addedLines?: number;
  removedLines?: number;
}

export function reviewFileBadge(
  indexStatus: string,
  worktreeStatus: string,
): string {
  if (indexStatus === "?" && worktreeStatus === "?") return "NEW";
  if (indexStatus === "D" || worktreeStatus === "D") return "DEL";
  if (indexStatus === "A") return "ADD";
  return "MOD";
}

export function reviewFileBadgeTone(
  indexStatus: string,
  worktreeStatus: string,
): "new" | "del" | "add" | "mod" {
  if (indexStatus === "?" && worktreeStatus === "?") return "new";
  if (indexStatus === "D" || worktreeStatus === "D") return "del";
  if (indexStatus === "A") return "add";
  return "mod";
}

export function filterReviewFiles<T extends ReviewListFile>(
  files: T[],
  query: string,
  badgeFilter: ReviewFileBadgeFilter,
): T[] {
  const q = query.trim().toLowerCase();
  return files.filter((file) => {
    if (badgeFilter !== "all") {
      const tone = reviewFileBadgeTone(file.indexStatus, file.worktreeStatus);
      if (badgeFilter === "new" && tone !== "new" && tone !== "add") {
        return false;
      }
      if (badgeFilter === "mod" && tone !== "mod") return false;
      if (badgeFilter === "del" && tone !== "del") return false;
    }
    if (q && !file.path.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });
}

export function formatRelativeAge(
  timestampMs: number,
  nowMs = Date.now(),
): string {
  if (!timestampMs || timestampMs <= 0) return "unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(months / 12)}y`;
}

export function computeBlameAgeBucket(
  authoredAtMs: number,
  uncommitted: boolean,
  nowMs = Date.now(),
): BlameAgeBucket {
  if (uncommitted) return "local";
  if (!authoredAtMs || authoredAtMs <= 0) return "cool";
  const ageHours = (nowMs - authoredAtMs) / (1000 * 60 * 60);
  if (ageHours <= 24) return "hot";
  if (ageHours <= 24 * 14) return "warm";
  return "cool";
}

export function lookupBlameForLine(
  blame: GitFileBlame | null | undefined,
  lineNumber: number | undefined,
): GitBlameCommit | null {
  if (!blame || !lineNumber || lineNumber < 1) return null;
  const lineEntry = blame.lines.find((item) => item.line === lineNumber);
  if (!lineEntry) return null;
  return blame.commits[lineEntry.sha] ?? null;
}

export function formatInlineBlameLabel(
  commit: GitBlameCommit,
  nowMs = Date.now(),
): string {
  if (commit.uncommitted) {
    return "⌖ Uncommitted · working tree";
  }
  const age = formatRelativeAge(commit.authoredAt, nowMs);
  const author = commit.author.split(/\s+/)[0] || commit.author;
  const summary =
    commit.summary.length > 46
      ? `${commit.summary.slice(0, 43)}…`
      : commit.summary;
  return summary
    ? `⌖ ${author} · ${age} · ${commit.shortSha} — ${summary}`
    : `⌖ ${author} · ${age} · ${commit.shortSha}`;
}

export function computeCommitCompareRefs(
  commit: ReviewCommitSummary,
): ReviewCompareRange {
  const baseRef = commit.parentShas[0] ?? "EMPTY_TREE";
  const subject =
    commit.subject.length > 36
      ? `${commit.subject.slice(0, 33)}…`
      : commit.subject;
  return {
    baseRef,
    headRef: commit.sha,
    label: `${commit.shortSha} (${subject})`,
    commit,
  };
}

export function refDiffStatusToGitChars(status: string): {
  indexStatus: string;
  worktreeStatus: string;
} {
  if (status === "added") return { indexStatus: "A", worktreeStatus: " " };
  if (status === "deleted") return { indexStatus: "D", worktreeStatus: " " };
  return { indexStatus: "M", worktreeStatus: " " };
}
