// TM11-87 AC-01: turning the filter bar into GET /api/history's q, from and to.
import { describe, expect, it } from "vitest";
import {
  NO_FILTERS,
  filtersProblem,
  hasFilters,
  matchesFilters,
  toHistoryQuery,
} from "./filters";

describe("toHistoryQuery", () => {
  it("sends nothing when no filter is set", () => {
    expect(toHistoryQuery(NO_FILTERS)).toEqual({});
  });

  it("trims the text and drops it when blank", () => {
    expect(toHistoryQuery({ ...NO_FILTERS, text: "  cozy  " })).toEqual({ q: "cozy" });
    expect(toHistoryQuery({ ...NO_FILTERS, text: "   " })).toEqual({});
  });

  it("makes whole local days: from the start of 'from' to the start of the day after 'to'", () => {
    const { from, to } = toHistoryQuery({ text: "", fromDate: "2026-11-01", toDate: "2026-11-30" });
    expect(new Date(from!)).toEqual(new Date(2026, 10, 1));
    expect(new Date(to!)).toEqual(new Date(2026, 11, 1));
  });

  it("allows a single day", () => {
    const { from, to } = toHistoryQuery({ text: "", fromDate: "2026-11-15", toDate: "2026-11-15" });
    const span = new Date(to!).getTime() - new Date(from!).getTime();
    expect(span).toBeGreaterThanOrEqual(23 * 3600_000);
  });

  it("ignores a date that isn't YYYY-MM-DD", () => {
    expect(toHistoryQuery({ text: "", fromDate: "11/01/2026", toDate: "" })).toEqual({});
  });
});

describe("filtersProblem", () => {
  it("rejects a range that ends before it starts", () => {
    const backwards = { text: "", fromDate: "2026-12-01", toDate: "2026-11-01" };
    expect(filtersProblem(backwards)).toMatch(/start date/);
  });

  it("accepts a same-day range and open-ended ranges", () => {
    expect(filtersProblem({ text: "", fromDate: "2026-11-01", toDate: "2026-11-01" })).toBeNull();
    expect(filtersProblem({ text: "", fromDate: "2026-11-01", toDate: "" })).toBeNull();
    expect(filtersProblem({ text: "", fromDate: "", toDate: "2026-11-01" })).toBeNull();
  });

  it("rejects text over the API's 200 characters", () => {
    expect(filtersProblem({ ...NO_FILTERS, text: "x".repeat(201) })).toMatch(/200/);
  });
});

describe("hasFilters", () => {
  it("is true when any filter is set", () => {
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, text: " " })).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, fromDate: "2026-11-01" })).toBe(true);
  });
});

describe("matchesFilters (is a re-run shown at the top?)", () => {
  const today = new Date(2026, 11, 2, 15, 0);

  it("matches with no filters", () => {
    expect(matchesFilters("anything", today, NO_FILTERS)).toBe(true);
  });

  it("checks the text any case", () => {
    expect(matchesFilters("A Cozy game", today, { ...NO_FILTERS, text: "cozy" })).toBe(true);
    expect(matchesFilters("roguelike", today, { ...NO_FILTERS, text: "cozy" })).toBe(false);
  });

  it("checks the date range", () => {
    const inRange = { text: "", fromDate: "2026-12-01", toDate: "2026-12-02" };
    const endsBefore = { text: "", fromDate: "", toDate: "2026-11-30" };
    expect(matchesFilters("x", today, inRange)).toBe(true);
    expect(matchesFilters("x", today, endsBefore)).toBe(false);
  });
});
