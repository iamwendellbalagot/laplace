import { afterEach, describe, expect, it } from "vitest";
import type { RookEvent } from "../services/contracts";
import {
  hasParkedRookEvents,
  isParkedRookSession,
  parkRookEvent,
  routeRookEvent,
  takeParkedRookEvents,
  useRookStore,
} from "./rook-store";

const event = (sessionId: string, text: string): RookEvent => ({
  sessionId,
  message: { params: { event: { type: "text_delta", text } } },
});

describe("rook store project parking", () => {
  afterEach(() => {
    useRookStore.getState().dropParkedProject("project-a");
    useRookStore.getState().dropParkedProject("project-b");
    useRookStore.getState().restoreProject(undefined, "");
  });

  it("keeps a session and its chat when its project is parked and restored", () => {
    const store = useRookStore.getState();
    store.restoreProject(undefined, "");
    store.setSession("session-a");
    store.setMessages([{ role: "user", text: "hello" }]);
    store.setRunId("run-1");

    store.parkProject("project-a");
    expect(isParkedRookSession("session-a")).toBe(true);

    useRookStore.getState().restoreProject("project-b", "");
    expect(useRookStore.getState().session).toBeUndefined();
    expect(useRookStore.getState().messages).toEqual([]);

    useRookStore.getState().restoreProject("project-a", "");
    const restored = useRookStore.getState();
    expect(restored.session).toBe("session-a");
    expect(restored.messages).toEqual([{ role: "user", text: "hello" }]);
    expect(restored.runId).toBe("run-1");
    expect(isParkedRookSession("session-a")).toBe(false);
  });

  it("does not keep a project that has no live session", () => {
    const store = useRookStore.getState();
    store.restoreProject(undefined, "");
    store.parkProject("project-a");
    expect(isParkedRookSession("anything")).toBe(false);
    store.restoreProject("project-a", "draft");
    expect(useRookStore.getState().draft).toBe("draft");
  });

  it("drops a parked session and returns it for shutdown", () => {
    const store = useRookStore.getState();
    store.restoreProject(undefined, "");
    store.setSession("session-a");
    store.parkProject("project-a");
    parkRookEvent(event("session-a", "late"));

    expect(store.dropParkedProject("project-a")).toBe("session-a");
    expect(isParkedRookSession("session-a")).toBe(false);
    expect(hasParkedRookEvents("session-a")).toBe(false);
  });
});

describe("rook event routing", () => {
  afterEach(() => {
    takeParkedRookEvents("session-a");
  });

  it("handles events for the active session and drops unknown sessions", () => {
    expect(routeRookEvent("session-a", "session-a")).toBe("handle");
    expect(routeRookEvent("stale", "session-a")).toBe("drop");
  });

  it("buffers events for a parked session in arrival order", () => {
    useRookStore.getState().restoreProject(undefined, "");
    useRookStore.getState().setSession("session-a");
    useRookStore.getState().parkProject("project-a");

    expect(routeRookEvent("session-a", undefined)).toBe("park");
    parkRookEvent(event("session-a", "one"));
    parkRookEvent(event("session-a", "two"));

    const texts = takeParkedRookEvents("session-a").map(
      (item) => (item.message.params as { event: { text: string } }).event.text,
    );
    expect(texts).toEqual(["one", "two"]);
    expect(hasParkedRookEvents("session-a")).toBe(false);
    useRookStore.getState().dropParkedProject("project-a");
  });

  it("keeps new events for the active session behind any not-yet-replayed ones", () => {
    parkRookEvent(event("session-a", "buffered"));
    expect(routeRookEvent("session-a", "session-a")).toBe("park");
    takeParkedRookEvents("session-a");
    expect(routeRookEvent("session-a", "session-a")).toBe("handle");
  });
});
