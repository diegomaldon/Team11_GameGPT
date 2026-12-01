// @vitest-environment jsdom

// Discover's Recent searches (TM11-78), as TM11-84 changed it: the same newest-first order
// as the History page, and a link to that page (PR #77 review).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getHistory } from "@/lib/api/client";
import { RecentSearches } from "./RecentSearches";

vi.mock("@/lib/api/client", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api/client")>()),
  getHistory: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("RecentSearches", () => {
  it("links to the full History page", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce({ items: [] });
    render(<RecentSearches refreshKey={0} onOpen={vi.fn()} />);
    expect(screen.getByRole("link", { name: "See all history" }).getAttribute("href")).toBe(
      "/history",
    );
  });

  it("lists searches newest first even if the API sends them out of order", async () => {
    vi.mocked(getHistory).mockResolvedValueOnce({
      items: [
        { query_id: "old", query: "older search", created_at: "2026-11-01T10:00:00Z", recommendations: [] },
        { query_id: "new", query: "newer search", created_at: "2026-11-20T10:00:00Z", recommendations: [] },
      ],
    });
    render(<RecentSearches refreshKey={0} onOpen={vi.fn()} />);
    const items = await screen.findAllByTestId("recent-search");
    expect(items.map((li) => li.querySelector("q")?.textContent)).toEqual([
      "newer search",
      "older search",
    ]);
  });
});
