// TM11-77: the client gives up on a hung recommend, library or history read, so the
// page can show the rainy-day "try again" state instead of loading forever.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const token = vi.hoisted(() => ({
  getAccessToken: vi.fn((): string | null => null),
  refreshAccessToken: vi.fn(async (): Promise<string | null> => null),
}));
vi.mock("../auth/token", () => token);

const {
  ApiError,
  getHistory,
  NETWORK_ERROR_CODE,
  getLibrary,
  recommend,
  recordGameView,
  REQUEST_TIMEOUT_CODE,
  sendFeedback,
  startLibrarySync,
} = await import("./client");

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  } as Response;
}

/** A fetch that never answers, and rejects the way a browser does when it is aborted. */
function hangingFetch() {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      }),
  );
}

/** Rejects with whatever `promise` rejects with, after running the fake clock forward. */
async function rejectionAfter(promise: Promise<unknown>, ms: number): Promise<unknown> {
  const caught = promise.catch((err: unknown) => err);
  await vi.advanceTimersByTimeAsync(ms);
  return caught;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("request time limits", () => {
  it("gives up on a recommend after 45 seconds with a timeout error", async () => {
    vi.stubGlobal("fetch", hangingFetch());

    const err = await rejectionAfter(recommend("cozy farming"), 45_000);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe(REQUEST_TIMEOUT_CODE);
  });

  it("waits for a server that takes 30 seconds to wake up and answer", async () => {
    // Answers after 30 s, unless the client aborts first, as a browser fetch would.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            setTimeout(() => resolve(response(200, { recommendations: [] })), 30_000);
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("The operation was aborted.", "AbortError")),
            );
          }),
      ),
    );

    const pending = recommend("cozy farming");
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(pending).resolves.toEqual({ recommendations: [] });
  });

  it("lets a recommend that answers inside the limit through", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) =>
            setTimeout(() => resolve(response(200, { recommendations: [] })), 14_000),
          ),
      ),
    );

    const pending = recommend("cozy farming");
    await vi.advanceTimersByTimeAsync(14_000);

    await expect(pending).resolves.toEqual({ recommendations: [] });
  });

  it("gives up on reading the library after 10 seconds", async () => {
    vi.stubGlobal("fetch", hangingFetch());

    const err = await rejectionAfter(getLibrary(), 10_000);

    expect((err as InstanceType<typeof ApiError>).code).toBe(REQUEST_TIMEOUT_CODE);
  });

  it("does not put a time limit on starting a library import", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, { job_id: "job-1" }));
    vi.stubGlobal("fetch", fetchMock);

    await startLibrarySync("76561197960287930");

    expect(fetchMock.mock.calls[0][1].signal).toBeUndefined();
  });

  it("reports a network failure as one, not as a timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const err = await recommend("cozy farming").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe(NETWORK_ERROR_CODE);
    expect((err as InstanceType<typeof ApiError>).status).toBe(0);
  });
});

describe("getHistory", () => {
  it("reads the user's past searches with the requested limit", async () => {
    const body = { items: [] };
    const fetchMock = vi.fn().mockResolvedValue(response(200, body));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHistory(5)).resolves.toEqual(body);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/history\?limit=5$/);
  });

  it("asks for the next page with the cursor it was given (TM11-85)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, { items: [], next_cursor: null }));
    vi.stubGlobal("fetch", fetchMock);

    await getHistory(20, "abc_DEF-12");

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/history\?limit=20&cursor=abc_DEF-12$/);
  });

  it("passes on the server's db_unavailable code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response(503, { detail: { error: "db_unavailable", message: "Try again later." } }),
      ),
    );

    const err = await getHistory().catch((e: unknown) => e);

    expect((err as InstanceType<typeof ApiError>).code).toBe("db_unavailable");
  });

  it("gives up after 10 seconds", async () => {
    vi.stubGlobal("fetch", hangingFetch());

    const err = await rejectionAfter(getHistory(), 10_000);

    expect((err as InstanceType<typeof ApiError>).code).toBe(REQUEST_TIMEOUT_CODE);
  });
});

// TM11-83: feedback resolves with what the API stored, the first submission on a repeat.
describe("sendFeedback", () => {
  const QUERY = "5eee89fc-1c2a-4f3b-9a1e-8b0c7d2e5f10";
  const stored = {
    query_id: QUERY,
    rank: 1,
    feedback_type: "WISHLISTED",
    comment: "soon",
    created_at: "2026-11-30T12:00:00Z",
    duplicate: false,
  };

  it("posts the feedback and resolves with what was stored", async () => {
    const fetch = vi.fn().mockResolvedValue(response(201, stored));
    vi.stubGlobal("fetch", fetch);

    const result = await sendFeedback({
      query_id: QUERY,
      rank: 1,
      feedback_type: "WISHLISTED",
      comment: "soon",
    });

    expect(result).toEqual(stored);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/feedback$/);
    expect(JSON.parse(init.body as string)).toEqual({
      query_id: QUERY,
      rank: 1,
      feedback_type: "WISHLISTED",
      comment: "soon",
    });
  });

  it("resolves with the first feedback on a repeat, not an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(200, { ...stored, duplicate: true })));

    const result = await sendFeedback({ query_id: QUERY, rank: 1, feedback_type: "NOT_INTERESTED" });

    expect(result.duplicate).toBe(true);
    expect(result.feedback_type).toBe("WISHLISTED");
  });

  it("rejects with the API's code when there's no recommendation there", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response(404, { detail: { error: "recommendation_not_found", message: "x" } }),
      ),
    );
    const err = await sendFeedback({ query_id: QUERY, rank: 5, feedback_type: "WISHLISTED" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe("recommendation_not_found");
  });
});

// TM11-79: a page view is fire-and-forget; it must never break the detail panel.
describe("recordGameView", () => {
  const STARDEW = "11111111-1111-4111-8111-111111111111";

  it("posts the source to the game's views endpoint", async () => {
    const fetch = vi.fn().mockResolvedValue(response(204, null));
    vi.stubGlobal("fetch", fetch);

    await recordGameView(STARDEW, "history");

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/api/games/${STARDEW}/views$`));
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ source: "history" });
  });

  it("sends an empty body when the source isn't known", async () => {
    const fetch = vi.fn().mockResolvedValue(response(204, null));
    vi.stubGlobal("fetch", fetch);

    await recordGameView(STARDEW);

    expect(JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string)).toEqual({});
  });

  it("never throws: not on an error response, a network failure or a timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(503, {})));
    await expect(recordGameView(STARDEW)).resolves.toBeUndefined();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(recordGameView(STARDEW)).resolves.toBeUndefined();

    vi.stubGlobal("fetch", hangingFetch());
    const done = recordGameView(STARDEW);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toBeUndefined();
  });
});

// TM11-131: the API refuses a token it can't verify. An expired one is the usual
// cause, so the client refreshes the session once and retries before giving up.
describe("an expired session", () => {
  afterEach(() => {
    token.getAccessToken.mockReset().mockReturnValue(null);
    token.refreshAccessToken.mockReset().mockResolvedValue(null);
  });

  function bearer(call: unknown[]) {
    return ((call[1] as RequestInit).headers as Record<string, string>).Authorization;
  }

  it("refreshes once and retries with the new token", async () => {
    token.getAccessToken.mockReturnValue("old");  // the retry must not depend on this
    token.refreshAccessToken.mockResolvedValue("new");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(401, { detail: { error: "unauthorized" } }))
      .mockResolvedValueOnce(response(200, { items: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHistory()).resolves.toEqual({ items: [] });
    expect(token.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.map(bearer)).toEqual(["Bearer old", "Bearer new"]);
  });

  it("gives up with the 401 when the refresh fails, without looping", async () => {
    token.getAccessToken.mockReturnValue("old");
    const fetchMock = vi.fn().mockResolvedValue(
      response(401, { detail: { error: "unauthorized" } }));
    vi.stubGlobal("fetch", fetchMock);

    const err = await getHistory().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries at most once, even if the retry is refused too", async () => {
    token.getAccessToken.mockReturnValue("old");
    token.refreshAccessToken.mockResolvedValue("new");
    const fetchMock = vi.fn().mockResolvedValue(
      response(401, { detail: { error: "unauthorized" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHistory()).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(token.refreshAccessToken).toHaveBeenCalledTimes(1);
  });

  it("doesn't refresh when no one was signed in", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(401, {}));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHistory()).rejects.toBeInstanceOf(ApiError);
    expect(token.refreshAccessToken).not.toHaveBeenCalled();
  });
});
