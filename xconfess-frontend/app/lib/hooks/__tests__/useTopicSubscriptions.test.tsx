/**
 * Tests for useTopicSubscriptions hook.
 * Uses synthetic fixtures — no network or production credentials required.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { useTopicSubscriptions } from "@/app/lib/hooks/useTopicSubscriptions";
import * as api from "@/app/lib/api/topicSubscriptions";
import type { TopicSubscription } from "@/app/lib/api/topicSubscriptions";

jest.mock("@/app/lib/api/topicSubscriptions");
jest.mock("@/app/lib/hooks/useApiError", () => ({
  useApiError: () => ({ handleError: jest.fn() }),
}));

const mockList = api.listSubscriptions as jest.MockedFunction<typeof api.listSubscriptions>;
const mockSubscribe = api.subscribeTopic as jest.MockedFunction<typeof api.subscribeTopic>;
const mockUpdate = api.updateSubscription as jest.MockedFunction<typeof api.updateSubscription>;
const mockRemove = api.removeSubscription as jest.MockedFunction<typeof api.removeSubscription>;

function makeSub(overrides: Partial<TopicSubscription> = {}): TopicSubscription {
  return {
    id: "sub-1",
    topic: "mental-health",
    isActive: true,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

// ── success path ─────────────────────────────────────────────────────────────

describe("useTopicSubscriptions — success path", () => {
  it("loads subscriptions on mount and transitions to idle state", async () => {
    mockList.mockResolvedValue({ ok: true, data: [makeSub()] });

    const { result } = renderHook(() => useTopicSubscriptions());

    expect(result.current.state).toBe("loading");

    await waitFor(() => expect(result.current.state).toBe("idle"));
    expect(result.current.subscriptions).toHaveLength(1);
    expect(result.current.subscriptions[0].topic).toBe("mental-health");
  });

  it("transitions to empty state when the user has no subscriptions", async () => {
    mockList.mockResolvedValue({ ok: true, data: [] });

    const { result } = renderHook(() => useTopicSubscriptions());

    await waitFor(() => expect(result.current.state).toBe("empty"));
    expect(result.current.subscriptions).toHaveLength(0);
  });

  it("follow adds an optimistic entry and replaces it with the server record", async () => {
    mockList.mockResolvedValue({ ok: true, data: [] });
    const serverRecord = makeSub({ id: "sub-server" });
    mockSubscribe.mockResolvedValue({ ok: true, data: serverRecord });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("empty"));

    await act(async () => {
      await result.current.follow("mental-health");
    });

    // Optimistic placeholder is replaced by server record
    expect(result.current.subscriptions.some((s) => s.id === "sub-server")).toBe(true);
    expect(result.current.subscriptions.some((s) => s.id.startsWith("optimistic-"))).toBe(false);
  });

  it("toggleActive updates isActive optimistically", async () => {
    mockList.mockResolvedValue({ ok: true, data: [makeSub()] });
    mockUpdate.mockResolvedValue({ ok: true, data: makeSub({ isActive: false }) });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("idle"));

    await act(async () => {
      await result.current.toggleActive("sub-1", false);
    });

    expect(result.current.subscriptions[0].isActive).toBe(false);
  });

  it("unfollow removes the subscription optimistically", async () => {
    mockList.mockResolvedValue({ ok: true, data: [makeSub()] });
    mockRemove.mockResolvedValue({ ok: true });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("idle"));

    await act(async () => {
      await result.current.unfollow("sub-1");
    });

    expect(result.current.subscriptions).toHaveLength(0);
  });
});

// ── authorization / privacy boundaries ───────────────────────────────────────

describe("useTopicSubscriptions — authorization boundaries", () => {
  it("surfaces a 403 error message when the API rejects the request", async () => {
    mockList.mockResolvedValue({
      ok: false,
      error: { message: "Forbidden", code: "FORBIDDEN", status: 403 },
    });

    const { result } = renderHook(() => useTopicSubscriptions());

    await waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.errorMessage).toBe("Forbidden");
  });
});

// ── retry / failure behaviour ─────────────────────────────────────────────────

describe("useTopicSubscriptions — failure behavior", () => {
  it("rolls back an optimistic follow on API failure", async () => {
    mockList.mockResolvedValue({ ok: true, data: [] });
    mockSubscribe.mockResolvedValue({
      ok: false,
      error: { message: "Server error", status: 500 },
    });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("empty"));

    await act(async () => {
      await result.current.follow("mental-health");
    });

    // Placeholder is removed after the rollback
    expect(result.current.subscriptions.some((s) => s.id.startsWith("optimistic-"))).toBe(false);
  });

  it("rolls back an optimistic toggleActive on API failure", async () => {
    mockList.mockResolvedValue({ ok: true, data: [makeSub({ isActive: true })] });
    mockUpdate.mockResolvedValue({
      ok: false,
      error: { message: "Server error", status: 500 },
    });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("idle"));

    await act(async () => {
      await result.current.toggleActive("sub-1", false);
    });

    // Rolled back to true
    expect(result.current.subscriptions[0].isActive).toBe(true);
  });

  it("restores the list on unfollow failure", async () => {
    mockList.mockResolvedValue({ ok: true, data: [makeSub()] });
    mockRemove.mockResolvedValue({
      ok: false,
      error: { message: "Server error", status: 500 },
    });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("idle"));

    await act(async () => {
      await result.current.unfollow("sub-1");
    });

    // Restored
    expect(result.current.subscriptions).toHaveLength(1);
    expect(result.current.state).toBe("idle");
  });

  it("re-fetches when refresh is called after an error", async () => {
    mockList
      .mockResolvedValueOnce({
        ok: false,
        error: { message: "Network error", status: 0 },
      })
      .mockResolvedValueOnce({ ok: true, data: [makeSub()] });

    const { result } = renderHook(() => useTopicSubscriptions());
    await waitFor(() => expect(result.current.state).toBe("error"));

    act(() => {
      result.current.refresh();
    });

    await waitFor(() => expect(result.current.state).toBe("idle"));
    expect(result.current.subscriptions).toHaveLength(1);
  });
});
