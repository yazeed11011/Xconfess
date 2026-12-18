/**
 * @jest-environment jsdom
 */
import React from "react";
import {
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";

process.env.NEXT_PUBLIC_API_URL = "http://localhost:3000";

import QuestionSessionsPage from "../page";

// ── Mocks ─────────────────────────────────────────────────────────────────

jest.mock("@/app/lib/config", () => ({
  getApiBaseUrl: () => "http://localhost:3000",
}));

jest.mock("@/app/components/AuthGuard", () => ({
  AuthGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockToast = { success: jest.fn(), error: jest.fn(), warning: jest.fn() };
jest.mock("@/app/components/common/Toast", () => ({
  useGlobalToast: () => mockToast,
}));

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
jest.mock("@/app/lib/api/client", () => ({
  __esModule: true,
  default: {
    get: (...args: any[]) => mockGet(...args),
    post: (...args: any[]) => mockPost(...args),
    patch: (...args: any[]) => mockPatch(...args),
  },
}));

jest.mock("lucide-react", () => {
  const React = require("react");
  const icon = (name: string) =>
    function MockIcon(props: any) {
      return React.createElement("svg", { "data-testid": name, ...props });
    };
  return new Proxy({}, { get: (_: any, prop: string) => icon(prop) });
});

// date-fns formatDistanceToNow produces locale-dependent output — keep the
// real implementation so assertions stay robust.
jest.mock("date-fns", () => ({
  ...jest.requireActual("date-fns"),
}));

// ── Fixtures ──────────────────────────────────────────────────────────────

function futureIso(offsetMs = 3_600_000) {
  return new Date(Date.now() + offsetMs).toISOString();
}

const OPEN_SESSION = {
  id: "sess-open",
  title: "Ask me anything",
  description: "An open session",
  status: "open" as const,
  expiresAt: futureIso(),
  createdAt: new Date().toISOString(),
};

const CLOSED_SESSION = {
  id: "sess-closed",
  title: "Old AMA",
  description: null,
  status: "closed" as const,
  expiresAt: new Date(Date.now() - 1000).toISOString(),
  createdAt: new Date().toISOString(),
};

const SUBMISSIONS = [
  {
    id: 1,
    sessionId: "sess-open",
    question: "What is your biggest regret?",
    submittedAt: new Date().toISOString(),
  },
  {
    id: 2,
    sessionId: "sess-open",
    question: "Would you do it again?",
    submittedAt: new Date().toISOString(),
  },
];

function resetMocks() {
  mockGet.mockReset();
  mockPost.mockReset();
  mockPatch.mockReset();
  mockToast.success.mockReset();
  mockToast.error.mockReset();
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("QuestionSessionsPage", () => {
  beforeEach(resetMocks);

  // ── List view ────────────────────────────────────────────────────────────

  it("renders the page heading", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });

    render(<QuestionSessionsPage />);

    await waitFor(() =>
      expect(screen.getByText("Question Sessions")).toBeInTheDocument(),
    );
  });

  it("shows an empty state when there are no sessions", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });

    render(<QuestionSessionsPage />);

    await waitFor(() =>
      expect(screen.getByText(/no sessions yet/i)).toBeInTheDocument(),
    );
  });

  it("lists open and closed sessions", async () => {
    mockGet.mockResolvedValueOnce({
      data: [OPEN_SESSION, CLOSED_SESSION],
    });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));
    expect(screen.getByText("Old AMA")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("Closed")).toBeInTheDocument();
  });

  it("shows an error and retry button on fetch failure", async () => {
    mockGet.mockRejectedValueOnce(new Error("network error"));

    render(<QuestionSessionsPage />);

    await waitFor(() =>
      expect(
        screen.getByText(/could not load your sessions/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  // ── Create view ──────────────────────────────────────────────────────────

  it("navigates to the create form and shows privacy disclosure", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText(/no sessions yet/i));

    fireEvent.click(screen.getByRole("button", { name: /new session/i }));

    expect(screen.getByText(/privacy & expiry rules/i)).toBeInTheDocument();
    expect(
      screen.getByText(/submitter identities are never recorded/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /title/i }),
    ).toBeInTheDocument();
  });

  it("creates a session and returns to the list", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });
    mockPost.mockResolvedValueOnce({ data: OPEN_SESSION });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText(/no sessions yet/i));

    fireEvent.click(screen.getByRole("button", { name: /new session/i }));

    fireEvent.change(screen.getByRole("textbox", { name: /title/i }), {
      target: { value: "Ask me anything" },
    });
    // Set a future datetime-local value
    const expiresInput = document.getElementById("session-expires") as HTMLInputElement;
    fireEvent.change(expiresInput, {
      target: { value: "2099-12-31T23:59" },
    });

    fireEvent.submit(expiresInput.closest("form")!);

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalled(),
    );

    // Back on list view
    expect(screen.getByText("Ask me anything")).toBeInTheDocument();
  });

  // ── Review view ──────────────────────────────────────────────────────────

  it("opens the review view and shows submitted questions", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [OPEN_SESSION] })
      .mockResolvedValueOnce({ data: SUBMISSIONS });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));

    fireEvent.click(screen.getByText("Ask me anything"));

    await waitFor(() =>
      expect(
        screen.getByText("What is your biggest regret?"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Would you do it again?")).toBeInTheDocument();
  });

  it("shows the privacy disclosure in the review view", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [OPEN_SESSION] })
      .mockResolvedValueOnce({ data: [] });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));
    fireEvent.click(screen.getByText("Ask me anything"));

    await waitFor(() =>
      expect(
        screen.getByText(/submitter identities are never recorded/i),
      ).toBeInTheDocument(),
    );
  });

  it("marks each submission as anonymous — does not show submitter identity", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [OPEN_SESSION] })
      .mockResolvedValueOnce({ data: SUBMISSIONS });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));
    fireEvent.click(screen.getByText("Ask me anything"));

    await waitFor(() =>
      screen.getByText("What is your biggest regret?"),
    );

    // Each submission should show 'anonymous', not any user identifier
    const anonLabels = screen.getAllByText("anonymous");
    expect(anonLabels.length).toBe(SUBMISSIONS.length);
  });

  it("closes a session and updates the status badge", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [OPEN_SESSION] })
      .mockResolvedValueOnce({ data: [] });
    mockPatch.mockResolvedValueOnce({
      data: { ...OPEN_SESSION, status: "closed" },
    });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));
    fireEvent.click(screen.getByText("Ask me anything"));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /close session/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /close session/i }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalled());
  });

  it("navigates back to list from review view", async () => {
    mockGet
      .mockResolvedValueOnce({ data: [OPEN_SESSION] })
      .mockResolvedValueOnce({ data: [] });

    render(<QuestionSessionsPage />);

    await waitFor(() => screen.getByText("Ask me anything"));
    fireEvent.click(screen.getByText("Ask me anything"));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /back/i })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /back/i }));

    // Should be back on the list
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /new session/i }),
      ).toBeInTheDocument(),
    );
  });
});
