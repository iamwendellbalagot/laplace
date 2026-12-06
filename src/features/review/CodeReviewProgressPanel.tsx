import { useEffect, useRef, useState } from "react";
import { formatToolDuration } from "../rook/rook-markdown";
import type {
  CodeReviewEntry,
  CodeReviewPhase,
  CodeReviewProgress,
  CodeReviewStatus,
} from "./code-review-runner";

const REVIEW_STAGES = [
  { code: "01", label: "SCOPE" },
  { code: "02", label: "SESSION" },
  { code: "03", label: "INSPECT" },
  { code: "04", label: "VERDICT" },
] as const;

const QUIET_THRESHOLD_MS = 25_000;

/** Format elapsed milliseconds as a compact digital MM:SS (or H:MM:SS) clock. */
export function formatReviewClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

/** Describe how recently the reviewer emitted a live event. */
export function formatLastActivity(lastEventAt: number, now: number): string {
  const deltaSeconds = Math.max(0, Math.floor((now - lastEventAt) / 1000));
  if (deltaSeconds < 2) return "just now";
  if (deltaSeconds < 60) return `${deltaSeconds}s ago`;
  const minutes = Math.floor(deltaSeconds / 60);
  const seconds = deltaSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s ago` : `${minutes}m ago`;
}

/** Tick every second only while an AI review is actively running. */
export function useReviewClockTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);

  return now;
}

/** Build shared button label, tone class, and tooltip for Review triggers. */
export function getCodeReviewButtonPresentation(
  entry: CodeReviewEntry | undefined,
  now: number,
  idleTitle: string,
): {
  label: string;
  title: string;
  busy: boolean;
  toneClass: string;
} {
  if (!entry || entry.status === "idle") {
    return {
      label: "AI Review ↗",
      title: idleTitle,
      busy: false,
      toneClass: "",
    };
  }
  if (entry.status === "collecting" || entry.status === "running") {
    const progress = entry.progress;
    const elapsed = progress
      ? formatReviewClock(now - progress.startedAt)
      : "00:00";
    const step =
      progress && progress.toolCalls > 0
        ? `${elapsed} · ${progress.toolCalls} tool${progress.toolCalls === 1 ? "" : "s"}`
        : elapsed;
    return {
      label: `Reviewing · ${step} ↗`,
      title: progress
        ? `${progress.phaseLabel} — ${progress.detail} (click to inspect progress)`
        : "AI Review in progress (click to inspect progress)",
      busy: true,
      toneClass: "is-reviewing",
    };
  }
  if (entry.status === "ready" && entry.result) {
    const mustFix = entry.result.defects.filter(
      (defect) => defect.severity === "must_fix",
    ).length;
    if (entry.result.verdict === "good_to_go") {
      return {
        label: "AI Review · GOOD ↗",
        title: entry.result.summary || "Last review: GOOD TO GO",
        busy: false,
        toneClass: "is-review-good",
      };
    }
    if (entry.result.verdict === "ship_with_caution") {
      return {
        label: "AI Review · CAUTION ↗",
        title: entry.result.summary || "Last review: SHIP WITH CAUTION",
        busy: false,
        toneClass: "is-review-caution",
      };
    }
    return {
      label: `AI Review · ${mustFix || entry.result.defects.length} FIX ↗`,
      title: entry.result.summary || "Last review: FIX BEFORE MERGE",
      busy: false,
      toneClass: "is-review-fix",
    };
  }
  if (entry.status === "error") {
    return {
      label: "AI Review · ERR ↗",
      title: entry.error ?? "Last AI Review failed — click to inspect",
      busy: false,
      toneClass: "is-review-error",
    };
  }
  return {
    label: "AI Review ↗",
    title: idleTitle,
    busy: false,
    toneClass: "",
  };
}

function stageIndexForProgress(progress: CodeReviewProgress): {
  activeIndex: number;
  allDone: boolean;
} {
  const phase: CodeReviewPhase = progress.phase;
  if (phase === "done") return { activeIndex: 3, allDone: true };
  if (phase === "drafting" || phase === "parsing") {
    return { activeIndex: 3, allDone: false };
  }
  if (phase === "thinking" || phase === "tooling" || phase === "compacting") {
    return { activeIndex: 2, allDone: false };
  }
  if (phase === "starting") return { activeIndex: 1, allDone: false };
  if (phase === "collecting") return { activeIndex: 0, allDone: false };
  if (progress.outputChars > 0) return { activeIndex: 3, allDone: false };
  if (progress.turns > 0 || progress.toolCalls > 0) {
    return { activeIndex: 2, allDone: false };
  }
  if (progress.fileCount > 0) return { activeIndex: 1, allDone: false };
  return { activeIndex: 0, allDone: false };
}

function TraceLog({
  progress,
  now,
  busy,
}: {
  progress: CodeReviewProgress;
  now: number;
  busy: boolean;
}) {
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el || !busy) return;
    el.scrollTop = el.scrollHeight;
  }, [busy, progress.activities.length]);

  if (progress.activities.length === 0) {
    return (
      <p className="rev-review-trace-empty">
        {busy
          ? "Waiting for Rook's first inspection step…"
          : "No tool calls were recorded during this review."}
      </p>
    );
  }

  return (
    <ol ref={listRef} className="rev-review-trace">
      {progress.activities.map((item) => {
        const badge =
          item.status === "running"
            ? "RUN"
            : item.status === "ok"
              ? "OK"
              : "ERR";
        const durationLabel =
          item.status === "running"
            ? formatToolDuration(Math.max(0, now - item.startedAt))
            : item.durationMs !== undefined
              ? formatToolDuration(item.durationMs)
              : "";
        return (
          <li
            key={item.id}
            className={`rev-review-trace-item is-${item.status}`}
          >
            <span className={`rev-review-trace-badge is-${item.status}`}>
              {badge}
            </span>
            <span className="rev-review-trace-tool">{item.name}</span>
            <span className="rev-review-trace-summary" title={item.summary}>
              {item.summary}
            </span>
            {durationLabel && (
              <span className="rev-review-trace-time">{durationLabel}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function CodeReviewProgressPanel({
  status,
  progress,
  modelLabel,
  error,
}: {
  status: CodeReviewStatus;
  progress: CodeReviewProgress | null | undefined;
  modelLabel?: string | null;
  error?: string | null;
}) {
  const busy = status === "collecting" || status === "running";
  const now = useReviewClockTick(busy);

  if (!progress) return null;

  const elapsedMs = busy
    ? Math.max(0, now - progress.startedAt)
    : Math.max(0, progress.lastEventAt - progress.startedAt);
  const quiet = busy && now - progress.lastEventAt >= QUIET_THRESHOLD_MS;
  const { activeIndex, allDone } = stageIndexForProgress(progress);

  if (!busy) {
    const metricsSummary = [
      formatReviewClock(elapsedMs),
      progress.turns > 0
        ? `${progress.turns} turn${progress.turns === 1 ? "" : "s"}`
        : null,
      progress.toolCalls > 0
        ? `${progress.toolCalls} tool${progress.toolCalls === 1 ? "" : "s"}`
        : null,
      progress.readFiles.length > 0
        ? `${progress.readFiles.length} file${progress.readFiles.length === 1 ? "" : "s"} read`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <details
        className="rev-review-trace-disclosure"
        open={status === "error"}
      >
        <summary>
          <span>
            {status === "error"
              ? "Failure trace (where review stopped)"
              : "Inspection trace"}
          </span>
          <span className="rev-review-trace-meta">{metricsSummary}</span>
        </summary>
        {error && status === "error" && (
          <p className="rev-review-trace-fail-phase">
            Stopped during <strong>{progress.phaseLabel}</strong>
          </p>
        )}
        <TraceLog progress={progress} now={now} busy={false} />
      </details>
    );
  }

  return (
    <section
      className="rev-review-live"
      role="status"
      aria-live="polite"
      aria-label="Live AI review progress"
    >
      <div className="rev-review-stages" aria-hidden="true">
        {REVIEW_STAGES.map((stage, index) => {
          const isDone =
            allDone ||
            index < activeIndex ||
            (index === 0 && progress.fileCount > 0 && activeIndex > 0);
          const isActive = !allDone && index === activeIndex;
          return (
            <span
              key={stage.code}
              className={`rev-review-stage${isDone ? " is-done" : ""}${isActive ? " is-active" : ""}`}
            >
              <span className="rev-review-stage-code">{stage.code}</span>
              <span>{stage.label}</span>
            </span>
          );
        })}
      </div>

      <div className="rev-review-live-head">
        <span className="rev-review-pulse" aria-hidden="true" />
        <span className="rev-review-phase-tag">{progress.phaseLabel}</span>
        {modelLabel && (
          <span className="rev-review-model-chip">{modelLabel}</span>
        )}
        <span className="rev-review-live-clock">
          <span className={`rev-review-heartbeat${quiet ? " is-quiet" : ""}`}>
            {quiet
              ? `model quiet ${formatReviewClock(now - progress.lastEventAt)}`
              : `active ${formatLastActivity(progress.lastEventAt, now)}`}
          </span>
          <strong>{formatReviewClock(elapsedMs)}</strong>
        </span>
      </div>

      <p className="rev-review-live-detail">{progress.detail}</p>

      <div className="rev-review-telemetry">
        <span>{progress.fileCount} in scope</span>
        <span>Turn {progress.turns}</span>
        <span>
          {progress.toolCalls} tool{progress.toolCalls === 1 ? "" : "s"}
          {progress.activeTools > 0 ? ` (${progress.activeTools} running)` : ""}
        </span>
        <span>{progress.readFiles.length} read</span>
        {progress.outputChars > 0 && (
          <span>{progress.outputChars.toLocaleString()} chars</span>
        )}
        {(progress.inputTokens > 0 || progress.outputTokens > 0) && (
          <span>
            {progress.inputTokens.toLocaleString()} in /{" "}
            {progress.outputTokens.toLocaleString()} out tok
          </span>
        )}
      </div>

      <TraceLog progress={progress} now={now} busy />

      <p className="rev-review-live-hint">
        Safe to close this dialog — review keeps running in the background.
      </p>
    </section>
  );
}
