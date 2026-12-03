// History filters (TM11-87, REQ037): what the player types and picks in the filter bar,
// turned into GET /api/history's `q`, `from` and `to`. Kept free of React so the rules
// can be tested directly.

export type HistoryFilters = {
  /** Text the query should contain, any case. */
  text: string;
  /** "YYYY-MM-DD" from a date input, or "" for no bound. */
  fromDate: string;
  toDate: string;
};

export const NO_FILTERS: HistoryFilters = { text: "", fromDate: "", toDate: "" };

/** What GET /api/history is sent. Absent keys mean "no filter". */
export type HistoryQuery = { q?: string; from?: string; to?: string };

/** Midnight at the start of a "YYYY-MM-DD" day, in the player's own time zone. */
function startOfLocalDay(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The API query for a set of filters. Dates are whole days in the player's time zone:
 * `from` is the start of the "from" day and `to` the start of the day after "to", so
 * both days are included. Text is trimmed; blank means no text filter.
 */
export function toHistoryQuery(filters: HistoryFilters): HistoryQuery {
  const query: HistoryQuery = {};
  const text = filters.text.trim();
  if (text) query.q = text;
  const from = startOfLocalDay(filters.fromDate);
  if (from) query.from = from.toISOString();
  const to = startOfLocalDay(filters.toDate);
  if (to) {
    to.setDate(to.getDate() + 1);
    query.to = to.toISOString();
  }
  return query;
}

/** Why a set of filters can't be applied, or null when it can. */
export function filtersProblem(filters: HistoryFilters): string | null {
  if (filters.fromDate && filters.toDate && filters.fromDate > filters.toDate) {
    return "The start date has to be on or before the end date.";
  }
  if (filters.text.trim().length > 200) return "Search text can be at most 200 characters.";
  return null;
}

/** Whether any filter is set. */
export function hasFilters(filters: HistoryFilters): boolean {
  return Boolean(filters.text.trim() || filters.fromDate || filters.toDate);
}

/**
 * Whether a search saved at `createdAt` with `query` passes the filters, so a re-run
 * (always saved now) is only added to the list when the list would include it.
 */
export function matchesFilters(query: string, createdAt: Date, filters: HistoryFilters): boolean {
  const { q, from, to } = toHistoryQuery(filters);
  if (q && !query.toLowerCase().includes(q.toLowerCase())) return false;
  if (from && createdAt < new Date(from)) return false;
  if (to && createdAt >= new Date(to)) return false;
  return true;
}
