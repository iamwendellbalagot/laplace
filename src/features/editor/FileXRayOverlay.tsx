import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AppService } from "../../services/app-service";
import { useAppStore } from "../../state/app-store";
import { useXRayStore } from "../../state/xray-store";
import {
  computeContentHash,
  findActiveBlockForLine,
  xrayDocKey,
  type FileXRayBlock,
} from "./file-xray";
import { cancelFileXRay, runFileXRay } from "./xray-runner";

const isMac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const XRAY_SHORTCUT = isMac ? "⌘⇧X" : "Ctrl+Shift+X";

function clampSheetCoords(
  x: number,
  y: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const maxX = Math.max(8, window.innerWidth - width - 8);
  const maxY = Math.max(44, window.innerHeight - height - 28);
  return {
    x: Math.round(Math.max(8, Math.min(x, maxX))),
    y: Math.round(Math.max(44, Math.min(y, maxY))),
  };
}

export function FileXRayOverlay({
  service,
  projectId,
  filePath,
  content,
  cursorLine,
  triggerNonce = 0,
  onJumpToLine,
  onAskRookBlock,
  onConfigureRookModel,
}: {
  service: AppService;
  projectId: string;
  filePath: string;
  content: string;
  cursorLine: number | null;
  triggerNonce?: number;
  onJumpToLine: (line: number) => void;
  onAskRookBlock: (block: FileXRayBlock) => void;
  onConfigureRookModel: () => void;
}) {
  const docKey = xrayDocKey(projectId, filePath);
  const isEditorPage = useAppStore((state) => state.page === "editor");
  const entry = useXRayStore((state) => state.entries[docKey]);
  const sheetPosition = useXRayStore((state) => state.sheetPosition);
  const toggleOverlay = useXRayStore((state) => state.toggleOverlay);
  const setOverlayOpen = useXRayStore((state) => state.setOverlayOpen);
  const setHoveredBlock = useXRayStore((state) => state.setHoveredBlock);
  const setSelectedBlock = useXRayStore((state) => state.setSelectedBlock);
  const setSheetPosition = useXRayStore((state) => state.setSheetPosition);
  const clearError = useXRayStore((state) => state.clearError);

  const status = entry?.status ?? "idle";
  const overlayOpen = Boolean(entry?.overlayOpen) && isEditorPage;
  const result = entry?.result ?? null;
  const error = entry?.error ?? null;

  const fabRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [defaultPos, setDefaultPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  const currentHash = useMemo(() => computeContentHash(content), [content]);
  const isStale = Boolean(result && result.contentHash !== currentHash);

  const cursorBlockId = useMemo(() => {
    if (!overlayOpen || !result || cursorLine === null) return null;
    return findActiveBlockForLine(result.blocks, cursorLine);
  }, [cursorLine, overlayOpen, result]);

  const activeBlockId =
    cursorBlockId ?? entry?.selectedBlockId ?? result?.blocks[0]?.id ?? null;

  const activeBlockRef = useRef<HTMLDivElement | null>(null);
  const lastTriggerRef = useRef(triggerNonce);

  function startScan() {
    void runFileXRay({ service, projectId, filePath, content });
  }

  function handleFabClick() {
    if (status === "idle") {
      startScan();
      return;
    }
    toggleOverlay(docKey);
  }

  useEffect(() => {
    if (triggerNonce === lastTriggerRef.current) return;
    lastTriggerRef.current = triggerNonce;
    if (status === "idle") {
      void runFileXRay({ service, projectId, filePath, content });
    } else {
      toggleOverlay(docKey);
    }
  }, [
    content,
    docKey,
    filePath,
    projectId,
    service,
    status,
    toggleOverlay,
    triggerNonce,
  ]);

  useEffect(() => {
    if (!overlayOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("dialog[open], [role='dialog']")) return;
      setOverlayOpen(docKey, false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [docKey, overlayOpen, setOverlayOpen]);

  useEffect(() => {
    if (!overlayOpen || !activeBlockRef.current) return;
    activeBlockRef.current.scrollIntoView?.({
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeBlockId, overlayOpen]);

  useLayoutEffect(() => {
    if (!overlayOpen || sheetPosition) return;
    const paneRect = fabRef.current
      ?.closest(".editor-group")
      ?.getBoundingClientRect();
    const sheetWidth =
      sheetRef.current?.offsetWidth || Math.min(392, window.innerWidth - 32);
    const sheetHeight = sheetRef.current?.offsetHeight || 320;
    if (paneRect && paneRect.width > 0) {
      setDefaultPos(
        clampSheetCoords(
          paneRect.right - sheetWidth - 16,
          paneRect.top + 44,
          sheetWidth,
          sheetHeight,
        ),
      );
    } else {
      setDefaultPos(
        clampSheetCoords(
          window.innerWidth - sheetWidth - 16,
          82,
          sheetWidth,
          sheetHeight,
        ),
      );
    }
  }, [overlayOpen, sheetPosition, status, result?.blocks.length]);

  useEffect(() => {
    if (!overlayOpen || !sheetPosition) return;
    const onResize = () => {
      const sheet = sheetRef.current;
      if (!sheet) return;
      const clamped = clampSheetCoords(
        sheetPosition.x,
        sheetPosition.y,
        sheet.offsetWidth,
        sheet.offsetHeight,
      );
      if (clamped.x !== sheetPosition.x || clamped.y !== sheetPosition.y) {
        setSheetPosition(clamped);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [overlayOpen, setSheetPosition, sheetPosition]);

  const fileName = filePath.split(/[\\/]/).at(-1) ?? filePath;
  const showConfigureCta =
    error?.kind === "no_model" || error?.kind === "provider_unconfigured";
  const resolvedPos = sheetPosition ?? defaultPos;
  const portalHost =
    typeof document !== "undefined"
      ? (document.querySelector(".app-shell") ?? document.body)
      : null;

  const sheetNode = overlayOpen ? (
    <aside
      ref={sheetRef}
      className={`editor-xray-sheet${status === "error" ? " is-error" : ""}${dragging ? " is-dragging" : ""}`}
      style={
        resolvedPos
          ? { left: `${resolvedPos.x}px`, top: `${resolvedPos.y}px` }
          : { top: "82px", right: "16px" }
      }
      aria-label={`X-Ray summary for ${fileName}`}
    >
      <header
        className="editor-xray-header"
        title="Drag to move anywhere · Double-click to reset position"
        onDoubleClick={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          setSheetPosition(null);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          if ((event.target as HTMLElement).closest("button")) return;
          const sheet = sheetRef.current;
          if (!sheet) return;
          const rect = sheet.getBoundingClientRect();
          dragRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            originX: rect.left,
            originY: rect.top,
            width: rect.width,
            height: rect.height,
          };
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          const next = clampSheetCoords(
            drag.originX + (event.clientX - drag.startX),
            drag.originY + (event.clientY - drag.startY),
            drag.width,
            drag.height,
          );
          setSheetPosition(next);
        }}
        onPointerUp={(event) => {
          if (!dragRef.current) return;
          dragRef.current = null;
          setDragging(false);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
      >
        <div className="editor-xray-title-wrap">
          <span className="editor-xray-beacon" aria-hidden="true" />
          <span className="editor-xray-eyebrow">X-RAY</span>
          <span className="editor-xray-sep" aria-hidden="true">
            //
          </span>
          <strong title={filePath}>{fileName}</strong>
        </div>
        <div className="editor-xray-header-actions">
          {result?.modelName && status !== "error" && (
            <span className="editor-xray-model-tag" title={result.modelName}>
              {result.modelName}
            </span>
          )}
          {(isStale || status === "ready") && (
            <button
              type="button"
              className={`editor-xray-mini-btn${isStale ? " is-stale" : ""}`}
              title={
                isStale
                  ? "Buffer changed — refresh X-Ray summary"
                  : "Re-scan file with Rook"
              }
              onClick={startScan}
            >
              {isStale ? "Edited · Refresh" : "Refresh"}
            </button>
          )}
          <button
            type="button"
            className="anime-modal-close editor-xray-close"
            aria-label="Close X-Ray overlay"
            title="Close X-Ray (Esc)"
            onClick={() => setOverlayOpen(docKey, false)}
          >
            ×
          </button>
        </div>
      </header>

      {status === "running" && !result && (
        <div className="editor-xray-body editor-xray-scanning" role="status">
          <div className="editor-xray-scanline" aria-hidden="true" />
          <p className="editor-xray-scan-text">
            Analyzing <code>{fileName}</code> in background with Rook…
          </p>
          <button
            type="button"
            className="button button-quiet"
            onClick={() => cancelFileXRay(service, docKey)}
          >
            Cancel scan
          </button>
        </div>
      )}

      {status === "error" && error && (
        <div className="editor-xray-body editor-xray-error-body" role="alert">
          <span className="editor-xray-error-badge">
            {error.kind === "no_model"
              ? "NO MODEL"
              : error.kind === "provider_unconfigured"
                ? "AUTH REQUIRED"
                : error.kind === "empty_file"
                  ? "EMPTY BUFFER"
                  : "SCAN FAILED"}
          </span>
          <p className="editor-xray-error-message">{error.message}</p>
          <div className="editor-xray-error-actions">
            {showConfigureCta && (
              <button
                type="button"
                className="button button-primary anime-cta-chamfer"
                onClick={() => {
                  setOverlayOpen(docKey, false);
                  onConfigureRookModel();
                }}
              >
                Configure model in Rook ↗
              </button>
            )}
            {error.kind !== "empty_file" && (
              <button
                type="button"
                className="button button-quiet"
                onClick={startScan}
              >
                Retry
              </button>
            )}
            <button
              type="button"
              className="button button-quiet"
              onClick={() => clearError(docKey)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {result && (status === "ready" || status === "running") && (
        <div
          className="editor-xray-body"
          onMouseLeave={() => setHoveredBlock(docKey, null)}
        >
          {status === "running" && (
            <div className="editor-xray-refreshing" role="status">
              <span>Refreshing X-Ray in background…</span>
              <button
                type="button"
                onClick={() => cancelFileXRay(service, docKey)}
              >
                Cancel
              </button>
            </div>
          )}
          <section className="editor-xray-overview" aria-label="File summary">
            <span className="editor-xray-section-label">FILE BRIEF</span>
            <p>{result.summary}</p>
            {result.truncated && (
              <p className="editor-xray-truncated">
                Analyzed lines 1–{result.includedLines} of {result.totalLines}{" "}
                (size cap).
              </p>
            )}
          </section>

          <section
            className="editor-xray-blocks"
            aria-label="Code block explanations"
          >
            <span className="editor-xray-section-label">
              CODE BLOCKS ({result.blocks.length})
            </span>
            {result.blocks.map((block, index) => {
              const isHovered = entry?.hoveredBlockId === block.id;
              const isActive = activeBlockId === block.id;
              return (
                <div
                  key={block.id}
                  ref={isActive ? activeBlockRef : undefined}
                  className={`editor-xray-block${isActive ? " is-active" : ""}${isHovered ? " is-hovered" : ""}`}
                  onMouseEnter={() => setHoveredBlock(docKey, block.id)}
                >
                  <button
                    type="button"
                    className="editor-xray-block-trigger"
                    onClick={() => {
                      setSelectedBlock(docKey, block.id);
                      onJumpToLine(block.startLine);
                    }}
                  >
                    <div className="editor-xray-block-head">
                      <span className="editor-xray-block-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="editor-xray-block-title">
                        {block.title}
                      </span>
                      <span className="editor-xray-block-range">
                        L{block.startLine}
                        {block.endLine > block.startLine
                          ? `–${block.endLine}`
                          : ""}
                      </span>
                    </div>
                    <p className="editor-xray-block-summary">{block.summary}</p>
                  </button>
                  <div className="editor-xray-block-foot">
                    <span className="editor-xray-block-kind">{block.kind}</span>
                    <button
                      type="button"
                      className="editor-xray-ask-btn"
                      title={`Attach L${block.startLine}–${block.endLine} to Rook`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onAskRookBlock(block);
                      }}
                    >
                      Ask Rook ↗
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      {result && (status === "ready" || status === "running") && (
        <footer className="editor-xray-foot">
          <span>Click block · Drag header</span>
          <span>
            <kbd>Esc</kbd> close · <kbd>{XRAY_SHORTCUT}</kbd> toggle
          </span>
        </footer>
      )}
    </aside>
  ) : null;

  return (
    <>
      {sheetNode && portalHost
        ? createPortal(sheetNode, portalHost)
        : sheetNode}

      <div
        ref={fabRef}
        className={`editor-xray-fab-group is-${status}${overlayOpen ? " is-open" : ""}${isStale ? " is-stale" : ""}`}
      >
        <button
          type="button"
          className="editor-xray-fab"
          aria-pressed={overlayOpen}
          title={
            status === "running"
              ? "X-Ray scanning in background (click to view)"
              : isStale
                ? `File edited since last X-Ray (${XRAY_SHORTCUT})`
                : `Summarize code blocks with Rook (${XRAY_SHORTCUT})`
          }
          onClick={handleFabClick}
        >
          <span className="editor-xray-fab-dot" aria-hidden="true" />
          <span className="editor-xray-fab-label">
            {status === "running" ? "Scanning…" : "X-Ray"}
          </span>
          {isStale && status === "ready" && (
            <span
              className="editor-xray-fab-stale"
              aria-label="Summary may be outdated"
            />
          )}
        </button>
        {status === "running" && (
          <button
            type="button"
            className="editor-xray-fab-cancel"
            aria-label="Cancel background X-Ray"
            title="Cancel scan"
            onClick={() => cancelFileXRay(service, docKey)}
          >
            ×
          </button>
        )}
      </div>
    </>
  );
}
