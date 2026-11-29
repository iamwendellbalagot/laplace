import { useEffect, useRef, useState } from "react";
import type { AppService } from "../../services/app-service";
import type { BranchContext } from "../../services/contracts";

export function BranchControl({
  service,
  projectId,
  branch,
  disabled,
  unsaved,
  onPendingChange,
  onSwitched,
}: {
  service: AppService;
  projectId: string;
  branch: string | null;
  disabled: boolean;
  unsaved: boolean;
  onPendingChange: (pending: boolean) => void;
  onSwitched: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [context, setContext] = useState<BranchContext>();
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<string>();
  const [carryChanges, setCarryChanges] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setContext(undefined);
    setError(undefined);
    setQuery("");
    setCreating(false);
    setName("");
    setTarget(undefined);
    setCarryChanges(false);
    void service
      .listLocalBranches(projectId)
      .then((next) => {
        if (!cancelled) setContext(next);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load local branches.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, service]);

  const blocked = disabled || unsaved || Boolean(context?.operationInProgress);
  const selectedName = creating ? name.trim() : target;
  const duplicate = Boolean(
    creating && context?.branches.includes(name.trim()),
  );

  async function submit() {
    if (
      !context ||
      !selectedName ||
      blocked ||
      pending ||
      duplicate ||
      (context.dirty && !carryChanges)
    )
      return;
    setPending(true);
    onPendingChange(true);
    setError(undefined);
    try {
      await service.switchLocalBranch(projectId, {
        name: selectedName,
        create: creating,
        allowDirty: carryChanges,
        expectedHead: context.headRevision,
        expectedBranch: context.currentBranch,
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not switch branches.",
      );
      setPending(false);
      onPendingChange(false);
      return;
    }
    // Close after Git succeeds; a refresh failure must not invite a duplicate switch.
    setOpen(false);
    try {
      await onSwitched();
    } finally {
      setPending(false);
      onPendingChange(false);
    }
  }

  function close() {
    if (!pending) setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className="rev-branch-picker"
        disabled={disabled || pending}
        title={`Switch or create a local branch (${branch ?? "detached HEAD"})`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">⑂</span>
        <span className="rev-branch-name">{branch ?? "detached HEAD"}</span>
        <span aria-hidden="true">▾</span>
      </button>
      <dialog
        ref={dialogRef}
        className="anime-modal close-window-modal rev-branch-modal"
        aria-labelledby="delta-branch-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <form
          className="anime-modal-frame"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <svg
            className="anime-modal-reticles"
            viewBox="0 0 520 320"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M2 16V2H16 M504 2H518V16 M2 304V318H16 M504 318H518V304" />
          </svg>
          <header className="anime-modal-head">
            <div className="anime-modal-head-left">
              <span className="anime-modal-beacon" aria-hidden="true" />
              <span className="anime-modal-code">DELTA // LOCAL BRANCHES</span>
            </div>
            <button
              type="button"
              className="anime-modal-close"
              aria-label="Close branch picker"
              disabled={pending}
              onClick={close}
            >
              ×
            </button>
          </header>
          <div className="close-window-body rev-branch-body">
            <h2 id="delta-branch-title" className="close-window-title">
              {creating ? "Create branch" : "Switch branch"}
            </h2>
            <p className="close-window-desc rev-branch-source">
              Current:{" "}
              <code>
                {context
                  ? (context.currentBranch ?? "detached HEAD")
                  : (branch ?? "detached HEAD")}
              </code>
              {context && (
                <>
                  {" "}
                  · <code>{context.headRevision.slice(0, 8)}</code>
                </>
              )}
            </p>
            {loading && <p role="status">Inspecting local branches…</p>}
            {context && (
              <>
                <div
                  className="rev-branch-modes"
                  role="group"
                  aria-label="Branch action"
                >
                  <button
                    type="button"
                    className={`rev-chip-btn${!creating ? " is-active" : ""}`}
                    aria-pressed={!creating}
                    disabled={pending}
                    onClick={() => {
                      setCreating(false);
                      setCarryChanges(false);
                    }}
                  >
                    Switch existing
                  </button>
                  <button
                    type="button"
                    className={`rev-chip-btn${creating ? " is-active" : ""}`}
                    aria-pressed={creating}
                    disabled={pending}
                    onClick={() => {
                      setCreating(true);
                      setCarryChanges(false);
                    }}
                  >
                    + Create branch
                  </button>
                </div>
                {creating ? (
                  <label className="rev-branch-field">
                    New branch name
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      value={name}
                      disabled={pending}
                      placeholder="feature/my-change"
                      autoFocus
                      onChange={(event) => {
                        setName(event.target.value);
                        setCarryChanges(false);
                      }}
                    />
                  </label>
                ) : (
                  <>
                    <label className="rev-branch-field">
                      Find local branch
                      <input
                        autoComplete="off"
                        spellCheck={false}
                        value={query}
                        disabled={pending}
                        placeholder="Filter branches…"
                        autoFocus
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    <div
                      className="rev-branch-list"
                      role="group"
                      aria-label="Local branches"
                    >
                      {context.branches
                        .filter((item) =>
                          item.toLowerCase().includes(query.toLowerCase()),
                        )
                        .map((item) => (
                          <button
                            key={item}
                            type="button"
                            className={`rev-branch-option${item === target ? " is-selected" : ""}`}
                            aria-pressed={item === target}
                            disabled={pending || item === context.currentBranch}
                            onClick={() => {
                              setTarget(item);
                              setCarryChanges(false);
                            }}
                          >
                            <span>{item}</span>
                            <small>
                              {item === context.currentBranch
                                ? "CURRENT"
                                : item === target
                                  ? "SELECTED"
                                  : "LOCAL"}
                            </small>
                          </button>
                        ))}
                      {!context.branches.some((item) =>
                        item.toLowerCase().includes(query.toLowerCase()),
                      ) && (
                        <p className="close-window-desc">
                          No matching local branches.
                        </p>
                      )}
                    </div>
                  </>
                )}
                {creating && (
                  <p className="close-window-desc">
                    Create from current HEAD and switch immediately. No remote
                    changes.
                  </p>
                )}
                {duplicate && (
                  <p className="inline-error" role="alert">
                    A local branch already has this name.
                  </p>
                )}
                {unsaved && (
                  <p className="rev-pr-warning" role="status">
                    Save all editor and Delta edits before changing branches.
                  </p>
                )}
                {context.operationInProgress && (
                  <p className="rev-pr-warning" role="status">
                    Finish the current Git operation before changing branches.
                  </p>
                )}
                {context.dirty && (
                  <div className="rev-branch-dirty">
                    <p className="rev-pr-warning">
                      Uncommitted changes exist. Git will refuse a switch that
                      would overwrite files. Nothing is stashed or discarded.
                    </p>
                    <label>
                      <input
                        type="checkbox"
                        checked={carryChanges}
                        disabled={pending}
                        onChange={(event) =>
                          setCarryChanges(event.target.checked)
                        }
                      />
                      Carry uncommitted changes into{" "}
                      {selectedName ? (
                        <code>{selectedName}</code>
                      ) : (
                        "the selected branch"
                      )}
                      .
                    </label>
                  </div>
                )}
              </>
            )}
            {error && (
              <p className="inline-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className="close-window-actions">
            <button
              type="button"
              className="button button-quiet"
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button button-primary anime-cta-chamfer"
              disabled={
                loading ||
                !context ||
                !selectedName ||
                blocked ||
                pending ||
                duplicate ||
                (context.dirty && !carryChanges)
              }
            >
              {pending
                ? "Switching…"
                : creating
                  ? "Create & switch ↗"
                  : "Switch branch ↗"}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
