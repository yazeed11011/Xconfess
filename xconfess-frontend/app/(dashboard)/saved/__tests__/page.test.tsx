/**
 * @jest-environment jsdom
 */
import React from "react";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";

process.env.NEXT_PUBLIC_API_URL = "http://localhost:3000";

import SavedCollectionsPage from "../page";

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
const mockDelete = jest.fn();
jest.mock("@/app/lib/api/client", () => ({
  __esModule: true,
  default: {
    get: (...args: any[]) => mockGet(...args),
    post: (...args: any[]) => mockPost(...args),
    patch: (...args: any[]) => mockPatch(...args),
    delete: (...args: any[]) => mockDelete(...args),
  },
}));

// Silence lucide-react SVG warnings in jsdom
jest.mock("lucide-react", () => {
  const React = require("react");
  const icon = (name: string) =>
    function MockIcon(props: any) {
      return React.createElement("svg", { "data-testid": name, ...props });
    };
  return new Proxy(
    {},
    { get: (_: any, prop: string) => icon(prop) },
  );
});

// ── Fixtures ──────────────────────────────────────────────────────────────

const LABELS = [
  { id: 1, name: "favourites", createdAt: "2024-01-01T00:00:00Z" },
  { id: 2, name: "read-later", createdAt: "2024-01-02T00:00:00Z" },
];

const CONFESSIONS = [
  { id: "conf-1", message: "A deep secret", createdAt: "2024-02-01T00:00:00Z" },
  { id: "conf-2", message: "Another one", createdAt: "2024-02-02T00:00:00Z" },
];

function resetMocks() {
  mockGet.mockReset();
  mockPost.mockReset();
  mockPatch.mockReset();
  mockDelete.mockReset();
  mockToast.success.mockReset();
  mockToast.error.mockReset();
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("SavedCollectionsPage", () => {
  beforeEach(resetMocks);

  it("shows the Private badge and privacy note", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });

    render(<SavedCollectionsPage />);

    await waitFor(() =>
      expect(screen.getByText("Saved Collections")).toBeInTheDocument(),
    );

    expect(screen.getByText("Private")).toBeInTheDocument();
    expect(
      screen.getByText(/labels are private to your account/i),
    ).toBeInTheDocument();
  });

  it("renders labels returned by the API", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });

    render(<SavedCollectionsPage />);

    await waitFor(() =>
      expect(screen.getByText("favourites")).toBeInTheDocument(),
    );
    expect(screen.getByText("read-later")).toBeInTheDocument();
  });

  it("shows an empty state when there are no labels", async () => {
    mockGet.mockResolvedValueOnce({ data: [] });

    render(<SavedCollectionsPage />);

    await waitFor(() =>
      expect(
        screen.getByText(/no labels yet/i),
      ).toBeInTheDocument(),
    );
  });

  it("shows an error and retry button when the label fetch fails", async () => {
    mockGet.mockRejectedValueOnce(new Error("network error"));

    render(<SavedCollectionsPage />);

    await waitFor(() =>
      expect(
        screen.getByText(/could not load your labels/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("creates a label and adds it to the list", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });
    const newLabel = { id: 3, name: "new-label", createdAt: "2024-03-01T00:00:00Z" };
    mockPost.mockResolvedValueOnce({ data: newLabel });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));

    const input = screen.getByRole("textbox", { name: /new label name/i });
    fireEvent.change(input, { target: { value: "new-label" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(screen.getByText("new-label")).toBeInTheDocument());
    expect(mockToast.success).toHaveBeenCalled();
  });

  it("shows a conflict error when the label name already exists", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });
    mockPost.mockRejectedValueOnce({ response: { status: 409 } });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));

    const input = screen.getByRole("textbox", { name: /new label name/i });
    fireEvent.change(input, { target: { value: "favourites" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(
      expect.stringMatching(/already exists/i),
    ));
  });

  it("deletes a label and removes it from the list", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });
    mockDelete.mockResolvedValueOnce({ data: { deleted: true } });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));

    const deleteButton = screen.getByRole("button", {
      name: /delete label favourites/i,
    });
    fireEvent.click(deleteButton);

    await waitFor(() =>
      expect(screen.queryByText("favourites")).not.toBeInTheDocument(),
    );
    expect(mockToast.success).toHaveBeenCalled();
  });

  it("loads confessions when a label is selected", async () => {
    mockGet
      .mockResolvedValueOnce({ data: LABELS })
      .mockResolvedValueOnce({ data: CONFESSIONS });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));

    fireEvent.click(screen.getByText("favourites"));

    await waitFor(() =>
      expect(screen.getByText("A deep secret")).toBeInTheDocument(),
    );
    expect(screen.getByText("Another one")).toBeInTheDocument();
  });

  it("removes an assignment from the selected label", async () => {
    mockGet
      .mockResolvedValueOnce({ data: LABELS })
      .mockResolvedValueOnce({ data: CONFESSIONS });
    mockDelete.mockResolvedValueOnce({ data: { removed: true } });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));
    fireEvent.click(screen.getByText("favourites"));

    await waitFor(() => screen.getByText("A deep secret"));

    const removeButton = screen.getAllByRole("button", {
      name: /remove from this label/i,
    })[0];
    fireEvent.click(removeButton);

    await waitFor(() =>
      expect(screen.queryByText("A deep secret")).not.toBeInTheDocument(),
    );
  });

  it("renames a label inline and updates the list", async () => {
    mockGet.mockResolvedValueOnce({ data: LABELS });
    const updated = { ...LABELS[0], name: "best-of" };
    mockPatch.mockResolvedValueOnce({ data: updated });

    render(<SavedCollectionsPage />);

    await waitFor(() => screen.getByText("favourites"));

    fireEvent.click(
      screen.getByRole("button", { name: /rename label favourites/i }),
    );

    const renameInput = screen.getByRole("textbox", { name: /rename label/i });
    fireEvent.change(renameInput, { target: { value: "best-of" } });
    fireEvent.submit(renameInput.closest("form")!);

    await waitFor(() =>
      expect(screen.getByText("best-of")).toBeInTheDocument(),
    );
    expect(screen.queryByText("favourites")).not.toBeInTheDocument();
  });
});
