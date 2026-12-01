import { describe, it, expect } from "vitest";

import { ApiError } from "./apiError";
import {
  clearFixtureFeedback,
  fixtureAddManualGame,
  fixtureFeedback,
  fixtureGetLibrary,
  fixtureGetSyncJob,
  fixtureRecommend,
  fixtureRemovePlatformGames,
  fixtureStartSync,
} from "./fixtures";

/**
 * TM11-21 — fixture mode is the stub the frontend builds against, so it has to
 * follow docs/API.md where the generated types can't check it: value ranges
 * and error codes.
 */

describe("fixture disconnect (TM11-61)", () => {
  it("removes one platform's games and keeps the others, like DELETE /api/library/platforms", () => {
    const gameId = "00000000-0000-4000-9000-000000000001";
    fixtureAddManualGame("epic", gameId);
    fixtureAddManualGame("xbox", gameId);

    expect(fixtureRemovePlatformGames("epic")).toEqual({ platform: "epic", removed: 1 });
    expect(fixtureGetLibrary().items.map((i) => i.platform)).toEqual(["xbox"]);
    expect(fixtureRemovePlatformGames("epic").removed).toBe(0);
  });
});

describe("fixture stubs follow the API contract", () => {
  it("sends review_score as 0..1, like /api/recommend", () => {
    const { recommendations } = fixtureRecommend("cozy");

    for (const rec of recommendations) {
      expect(rec.review_score).toBeGreaterThanOrEqual(0);
      expect(rec.review_score).toBeLessThanOrEqual(1);
    }
  });

  it("answers an unknown sync job with 404 job_not_found, like the API", () => {
    let caught: unknown;
    try {
      fixtureGetSyncJob("no-such-job");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 404, code: "job_not_found" });
  });

  it("still polls a known job to completion", () => {
    const { job_id } = fixtureStartSync("76561197960287930");

    let job = fixtureGetSyncJob(job_id);
    while (job.state !== "succeeded") job = fixtureGetSyncJob(job_id);

    expect(job.processed).toBe(job.total);
  });
});

describe("fixture feedback (TM11-83)", () => {
  const QUERY = "5eee89fc-1c2a-4f3b-9a1e-8b0c7d2e5f10";

  it("keeps the first feedback per recommendation, like POST /api/feedback", () => {
    clearFixtureFeedback();
    const first = fixtureFeedback({
      query_id: QUERY,
      rank: 1,
      feedback_type: "WISHLISTED",
      comment: "  soon ",
    });
    const again = fixtureFeedback({ query_id: QUERY, rank: 1, feedback_type: "NOT_INTERESTED" });

    expect(first).toMatchObject({ feedback_type: "WISHLISTED", comment: "soon", duplicate: false });
    expect(again).toEqual({ ...first, duplicate: true });
    expect(fixtureFeedback({ query_id: QUERY, rank: 2, vote: "down" })).toMatchObject({
      feedback_type: "NOT_INTERESTED",
      duplicate: false,
    });
  });
});
