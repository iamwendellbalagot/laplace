import { useEffect, useState } from "react";
import type { RookChatTool } from "../../state/rook-store";
import type {
  RookSandboxStatus,
  RookSessionSummary,
} from "../../services/contracts";
import { GUARDRAIL_TARGETS, type GuardrailTarget } from "../review/code-review";
import { extractToolJumpPath, formatToolDuration } from "./rook-markdown";

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

export function rookSessionTitle(session: RookSessionSummary) {
  return (session.name || session.firstMessage || "Untitled Ask").trim();
}

export function RookToolRow({
  tool,
  variant,
  projectPath,
  onOpenFileRef,
}: {
  tool: RookChatTool;
  variant: "docked" | "expanded";
  projectPath?: string;
  onOpenFileRef?: (relPath: string, line?: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const docked = variant === "docked";
  const running = tool.status === "running";
  const now = useNow(running);
  const elapsedMs = running
    ? tool.startedAt === undefined
      ? undefined
      : Math.max(0, now - tool.startedAt)
    : tool.durationMs;
  const jumpPath = extractToolJumpPath(
    tool.name,
    tool.summary ?? "",
    projectPath,
  );
  const icon = running ? "◌" : tool.status === "ok" ? "✓" : docked ? "✗" : "!";
  const statusLabel = docked
    ? running
      ? "running"
      : tool.status === "ok"
        ? "ok"
        : "err"
    : running
      ? "Running"
      : tool.status === "ok"
        ? "Done"
        : "Failed";
  const name = tool.isSubagent
    ? `[AGENT // ${tool.name ?? "subagent"}]`
    : docked
      ? (tool.name ?? "tool")
      : (tool.name ?? "tool").replaceAll("_", " ");
  return (
    <div className={`rook-tool-item${tool.isSubagent ? " is-subagent" : ""}`}>
      <button
        type="button"
        className={`rook-tool-activity rook-tool-toggle rook-tool-${tool.status}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{icon}</span>
        <span className={tool.isSubagent ? "rook-subagent-pill" : undefined}>
          {name}
        </span>
        <span>{tool.summary ?? ""}</span>
        <span className="rook-tool-meta">
          {tool.addedLines !== undefined && (
            <span className="rook-tool-added">+{tool.addedLines}</span>
          )}
          {tool.removedLines !== undefined && (
            <span className="rook-tool-removed">−{tool.removedLines}</span>
          )}
          {elapsedMs !== undefined && (
            <span className={running ? "rook-tool-elapsed" : undefined}>
              {formatToolDuration(elapsedMs)}
            </span>
          )}
          <span>{statusLabel}</span>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <RookToolDetail
          tool={tool}
          jumpPath={jumpPath}
          elapsedMs={elapsedMs}
          onOpenFileRef={onOpenFileRef}
        />
      )}
    </div>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function RookToolDetail({
  tool,
  jumpPath,
  elapsedMs,
  onOpenFileRef,
}: {
  tool: RookChatTool;
  jumpPath?: string | null;
  elapsedMs?: number;
  onOpenFileRef?: (relPath: string, line?: number) => void;
}) {
  const [copiedLog, setCopiedLog] = useState(false);
  const hasContent = Boolean(
    tool.detail ||
      tool.diff ||
      tool.output ||
      tool.error ||
      tool.fullOutputPath ||
      jumpPath,
  );
  return (
    <div className="rook-tool-detail">
      {jumpPath && onOpenFileRef && (
        <div className="rook-tool-actions-row">
          <button
            type="button"
            className="rook-tool-action-btn"
            onClick={() => onOpenFileRef(jumpPath, tool.firstChangedLine ?? 1)}
          >
            {`Open ${jumpPath}${tool.firstChangedLine ? `:${tool.firstChangedLine}` : ""} ↗`}
          </button>
        </div>
      )}
      {tool.detail && <pre className="rook-tool-code">{tool.detail}</pre>}
      {tool.diff && (
        <pre className="rook-tool-diff">
          {tool.diff.split("\n").map((line, index) => (
            <span
              key={index}
              className={
                line.startsWith("+")
                  ? "rook-tool-diff-line is-add"
                  : line.startsWith("-")
                    ? "rook-tool-diff-line is-remove"
                    : "rook-tool-diff-line"
              }
            >
              {line}
            </span>
          ))}
        </pre>
      )}
      {tool.output && <pre className="rook-tool-output">{tool.output}</pre>}
      {tool.error && <p className="rook-tool-error-text">{tool.error}</p>}
      {tool.status === "running" && !tool.output && !tool.error && (
        <p className="rook-tool-running-note">
          Running
          {elapsedMs !== undefined
            ? ` · ${formatToolDuration(elapsedMs)}`
            : ""}{" "}
          — output appears when it finishes
        </p>
      )}
      {(tool.truncated || tool.fullOutputPath) && (
        <div className="rook-tool-actions-row">
          <span className="rook-tool-note">
            {tool.fullOutputPath
              ? `Truncated · full log: ${tool.fullOutputPath}`
              : "Output truncated for display."}
          </span>
          {tool.fullOutputPath && (
            <button
              type="button"
              className="rook-tool-action-btn"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(tool.fullOutputPath!)
                  .then(() => setCopiedLog(true))
                  .catch(() => {});
              }}
            >
              {copiedLog ? "Copied path ✓" : "Copy log path"}
            </button>
          )}
        </div>
      )}
      {!hasContent && tool.status !== "running" && (
        <p className="rook-tool-note">No details recorded.</p>
      )}
    </div>
  );
}

export function groupRookSessions(
  sessions: RookSessionSummary[],
  query: string,
) {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const yesterdayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
  const needle = query.trim().toLowerCase();
  const groups = [
    { label: "Today", items: [] as RookSessionSummary[] },
    { label: "Yesterday", items: [] as RookSessionSummary[] },
    { label: "Older", items: [] as RookSessionSummary[] },
  ];
  for (const session of [...sessions].sort((left, right) =>
    right.modified.localeCompare(left.modified),
  )) {
    if (needle && !rookSessionTitle(session).toLowerCase().includes(needle))
      continue;
    const time = new Date(session.modified).getTime();
    groups[time >= todayStart ? 0 : time >= yesterdayStart ? 1 : 2].items.push(
      session,
    );
  }
  return groups.filter((group) => group.items.length);
}

export function sandboxSummary(sandbox: RookSandboxStatus | null): string {
  if (!sandbox) return "Sandbox policy active";
  if (!sandbox.enabled) return "Unsandboxed host opt-out";
  if (!sandbox.available) return "Sandbox unavailable · shell blocked";
  if (sandbox.runtime === "seatbelt") return "Seatbelt sandbox · network off";
  if (sandbox.runtime === "bwrap") return "Bubblewrap sandbox · network off";
  return "OS sandbox active · network off";
}

export const ROOK_COMMANDS = [
  {
    command: "/bug",
    description: "[task] Activate bug-fix playbook & seed checklist",
  },
  {
    command: "/feature",
    description: "[task] Activate feature playbook & seed checklist",
  },
  {
    command: "/refactor",
    description: "[task] Activate refactor playbook & seed checklist",
  },
  {
    command: "/interrogate",
    description: "Interrogate uncommitted changes (or HEAD if clean)",
  },
  {
    command: "/interrogate commit",
    description: "Interrogate latest HEAD commit",
  },
  {
    command: "/interrogate branch",
    description: "Interrogate all commits ahead of base branch",
  },
  {
    command: "/compact",
    description: "[instructions] Summarize older session context",
  },
  { command: "/undo", description: "Preview restoring Rook's last file edit" },
  {
    command: "/undo confirm",
    description: "Restore Rook's last file edit",
  },
];

const PLAYBOOK_SLASH_MAP: Record<"bug" | "feature" | "refactor", string> = {
  bug: "bug-fix",
  feature: "feature",
  refactor: "refactor",
};

export type RookCommand =
  | { name: "compact"; instructions?: string }
  | { name: "undo"; confirm: boolean }
  | { name: "undo-usage" }
  | { name: "interrogate"; target: "working" | "commit" | "branch" }
  | { name: "interrogate-usage" }
  | { name: "playbook"; playbook: string; task: string; usage?: string };

export function parseRookCommand(text: string): RookCommand | null {
  const match =
    /^\/(compact|undo|interrogate|bug|feature|refactor)(?:\s+([\s\S]*))?$/.exec(
      text,
    );
  if (!match) return null;
  const cmd = match[1]!;
  const args = (match[2] ?? "").trim();
  if (cmd === "compact")
    return { name: "compact", instructions: args || undefined };
  if (cmd === "interrogate") {
    const normalized = args.toLowerCase();
    if (!normalized) return { name: "interrogate", target: "working" };
    if (normalized === "commit" || normalized === "current") {
      return { name: "interrogate", target: "commit" };
    }
    if (normalized === "branch" || normalized === "pr") {
      return { name: "interrogate", target: "branch" };
    }
    return { name: "interrogate-usage" };
  }
  if (cmd === "bug" || cmd === "feature" || cmd === "refactor") {
    return {
      name: "playbook",
      playbook: PLAYBOOK_SLASH_MAP[cmd],
      task: args,
      ...(args ? {} : { usage: `Usage: /${cmd} <describe task>` }),
    };
  }
  if (!args) return { name: "undo", confirm: false };
  if (args === "confirm") return { name: "undo", confirm: true };
  return { name: "undo-usage" };
}

export function GuardrailTargetBar({
  onSelect,
}: {
  onSelect: (target: GuardrailTarget) => void;
}) {
  return (
    <div
      className="rook-guardrail-bar"
      role="group"
      aria-label="Promote as repository guardrail"
    >
      <span>Promote as code:</span>
      {GUARDRAIL_TARGETS.map((target) => (
        <button
          key={target.id}
          type="button"
          className="button button-quiet"
          onClick={() => onSelect(target.id)}
        >
          {target.label}
        </button>
      ))}
    </div>
  );
}
