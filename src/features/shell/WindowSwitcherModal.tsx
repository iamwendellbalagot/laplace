import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

export interface WindowSwitcherItem {
  id: string;
  name: string;
  path: string;
  branch?: string | null;
  paneCount: number;
  tabCount: number;
  dirtyCount: number;
  isActive: boolean;
}

export function WindowSwitcherModal({
  open,
  items,
  browserPreview = false,
  onOpenChange,
  onSelectWindow,
  onRequestCloseWindow,
  onOpenNewProject,
}: {
  open: boolean;
  items: WindowSwitcherItem[];
  browserPreview?: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectWindow: (windowId: string) => void;
  onRequestCloseWindow: (windowId: string) => void;
  onOpenNewProject: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pressedOutsideRef = useRef(false);
  const wasOpenRef = useRef(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  function focusRow(index: number) {
    const row = rowRefs.current[index];
    if (row) {
      row.focus();
    } else {
      listRef.current?.focus();
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!wasOpenRef.current) {
        const activeIdx = items.findIndex((item) => item.isActive);
        const initialIndex = activeIdx >= 0 ? activeIdx : 0;
        setSelectedIndex(initialIndex);
        if (!dialog.open) {
          dialog.showModal();
        }
        // Move focus off header buttons (e.g. "+ Open project") onto the active row.
        focusRow(initialIndex);
        queueMicrotask(() => {
          if (dialogRef.current?.open) {
            focusRow(initialIndex);
          }
        });
      }
      wasOpenRef.current = true;
    } else {
      wasOpenRef.current = false;
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open, items]);

  useEffect(() => {
    if (selectedIndex >= items.length && items.length > 0) {
      setSelectedIndex(items.length - 1);
    }
  }, [items.length, selectedIndex]);

  function isOutsideDialog(
    clientX: number,
    clientY: number,
    dialog: HTMLDialogElement,
  ): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  }

  function selectAndClose(windowId: string) {
    onSelectWindow(windowId);
    onOpenChange(false);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDialogElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const lower = event.key.toLowerCase();
    if (event.key === "ArrowDown" || lower === "j") {
      if (items.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const next = (selectedIndex + 1) % items.length;
      setSelectedIndex(next);
      focusRow(next);
      return;
    }
    if (event.key === "ArrowUp" || lower === "k") {
      if (items.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const next = (selectedIndex - 1 + items.length) % items.length;
      setSelectedIndex(next);
      focusRow(next);
      return;
    }
    if (event.key >= "1" && event.key <= "9") {
      const target = items[Number(event.key) - 1];
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      selectAndClose(target.id);
      return;
    }
    if (lower === "c" && !browserPreview) {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      onOpenNewProject();
      return;
    }
    if (
      (lower === "x" || event.key === "Delete" || event.key === "Backspace") &&
      items[selectedIndex]
    ) {
      event.preventDefault();
      event.stopPropagation();
      onRequestCloseWindow(items[selectedIndex].id);
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && items[selectedIndex]) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-modal-action]")) return;
      event.preventDefault();
      event.stopPropagation();
      selectAndClose(items[selectedIndex].id);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="anime-modal window-switcher-modal"
      aria-labelledby="window-switcher-title"
      onClose={() => onOpenChange(false)}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        const dialog = dialogRef.current;
        pressedOutsideRef.current = dialog
          ? isOutsideDialog(event.clientX, event.clientY, dialog)
          : false;
      }}
      onPointerUp={(event) => {
        const dialog = dialogRef.current;
        if (
          dialog &&
          pressedOutsideRef.current &&
          isOutsideDialog(event.clientX, event.clientY, dialog)
        ) {
          dialog.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="anime-modal-frame">
        <svg
          className="anime-modal-reticles"
          viewBox="0 0 600 400"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M2 18V2H18" />
          <path d="M582 2H598V18" />
          <path d="M2 382V398H18" />
          <path d="M582 398H598V382" />
        </svg>

        <header className="anime-modal-head">
          <div className="anime-modal-head-left">
            <span className="anime-modal-beacon" aria-hidden="true" />
            <span className="anime-modal-code">WIN // SESSION INDEX</span>
            <h1 id="window-switcher-title" className="anime-modal-title">
              Workspace windows
            </h1>
          </div>
          <div className="anime-modal-head-right">
            <span className="anime-modal-count">{items.length} active</span>
            {!browserPreview && (
              <button
                type="button"
                data-modal-action="new"
                className="button button-primary anime-cta-chamfer anime-modal-new-btn"
                onClick={() => {
                  onOpenChange(false);
                  onOpenNewProject();
                }}
              >
                + Open project
                <kbd aria-hidden="true">C</kbd>
              </button>
            )}
            <button
              type="button"
              data-modal-action="dismiss"
              className="anime-modal-close"
              aria-label="Close window switcher"
              onClick={() => onOpenChange(false)}
            >
              ×
            </button>
          </div>
        </header>

        <div
          ref={listRef}
          tabIndex={-1}
          className="window-switcher-list"
          role="listbox"
          aria-label="Open workspace windows"
        >
          {items.length === 0 ? (
            <div className="window-switcher-empty">
              <p>No workspace windows open.</p>
              <span>
                Press <kbd>C</kbd> or click <strong>+ Open project</strong> to
                load a project window.
              </span>
            </div>
          ) : (
            items.map((item, index) => {
              const selected = index === selectedIndex;
              return (
                <div
                  key={item.id}
                  role="option"
                  aria-selected={selected}
                  className={`window-switcher-row${selected ? " is-selected" : ""}${item.isActive ? " is-active-window" : ""}`}
                  onMouseMove={() => {
                    setSelectedIndex(index);
                    const active = document.activeElement as HTMLElement | null;
                    if (active?.closest("[data-modal-action]")) {
                      focusRow(index);
                    }
                  }}
                >
                  <button
                    ref={(el) => {
                      rowRefs.current[index] = el;
                    }}
                    type="button"
                    className="window-switcher-select"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      selectAndClose(item.id);
                    }}
                  >
                    <kbd className="window-switcher-index" aria-hidden="true">
                      {index < 9 ? index + 1 : "·"}
                    </kbd>
                    <div className="window-switcher-info">
                      <div className="window-switcher-name-row">
                        <strong className="window-switcher-name">
                          {item.name}
                        </strong>
                        {item.isActive && (
                          <span className="window-switcher-badge is-active">
                            ACTIVE
                          </span>
                        )}
                        {item.branch && (
                          <span className="window-switcher-badge is-branch">
                            {item.branch}
                          </span>
                        )}
                        {item.dirtyCount > 0 && (
                          <span className="window-switcher-badge is-dirty">
                            {item.dirtyCount} unsaved
                          </span>
                        )}
                      </div>
                      <span className="window-switcher-path" title={item.path}>
                        {item.path}
                      </span>
                    </div>
                    <span className="window-switcher-meta">
                      {item.tabCount} {item.tabCount === 1 ? "tab" : "tabs"} ·{" "}
                      {item.paneCount} {item.paneCount === 1 ? "pane" : "panes"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-modal-action="close-window"
                    className="window-switcher-row-close"
                    aria-label={`Close ${item.name} window`}
                    title={`Close ${item.name} (x)`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onRequestCloseWindow(item.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })
          )}
        </div>

        <footer className="anime-modal-foot" aria-hidden="true">
          <span>↑↓ / j k Move</span>
          <span>↵ Switch</span>
          <span>1–9 Jump</span>
          <span>x Close</span>
          {!browserPreview && <span>c Open project</span>}
          <span>Esc Dismiss</span>
        </footer>
      </div>
    </dialog>
  );
}
