# GameGPT — Retrospective metrics (TM11-97)

How fast the team delivered across the project and how well its story-point estimates
predicted the work. Every number comes from Jira (project TM11, board 1), read on
2026-12-02 (evening). Sprint 12 is still running, so its row will change before the
sprint closes.

## Contents
- [Velocity](#velocity)
- [Estimation accuracy](#estimation-accuracy)
- [Miss 1: TM11-61 ran five times the median](#miss-1-tm11-61-ran-five-times-the-median)
- [Miss 2: TM11-53 took a fraction of its estimate](#miss-2-tm11-53-took-a-fraction-of-its-estimate)
- [What we would change](#what-we-would-change)
- [How the numbers were pulled](#how-the-numbers-were-pulled)

---

## Velocity

![Story points done per sprint, Sprints 1 to 12 and EC](retrospective/velocity.svg)

The plan in September was 15 sprints. The board ran 13: Sprints 1 to 12 plus the
extra-credit sprint (EC) between 11 and 12, and no sprints are scheduled after 12. The
chart covers all 13.

| Sprint | Dates | Items | Points committed | Points done | Rolled over |
|---|---|---|---|---|---|
| 1 | Sep 8 – Sep 15 | 9 | 32 | 32 | 0 |
| 2 | Sep 15 – Sep 22 | 9 | 29 | 29 | 0 |
| 3 | Sep 22 – Sep 29 | 7 | 27 | 27 | 0 |
| 4 | Sep 29 – Oct 6 | 8 | 27 | 27 | 0 |
| 5 | Oct 7 – Oct 13 | 8 | 27 | 26 | TM11-133 (1 pt) |
| 6 | Oct 14 – Oct 20 | 11 | 29 | 29 | 0 |
| 7 | Oct 22 – Oct 27 | 7 | 25 | 25 | 0 |
| 8 | Oct 28 – Nov 3 | 7 | 26 | 26 | 0 |
| 9 | Nov 3 – Nov 11 | 6 | 25 | 25 | 0 |
| 10 | Nov 11 – Nov 18 | 6 | 21 | 21 | 0 |
| 11 | Nov 18 – Nov 25 | 8 | 24 | 24 | 0 |
| EC | Nov 25 – Dec 1 | 7 | 22 | 22 | 0 |
| 12 | Dec 1 – Dec 8 | 19 | 67 | 31 so far | in progress |

Items are stories and tasks. Sprint report subtasks carry no points and aren't counted.
TM11-133 (the Sprint 6 Report story) is counted in both Sprint 5 and Sprint 6, because
it was committed in both.

- **Steady at about 26.** Sprints 1 to 11 and EC finished 313 points, an average of 26.1
  and a range of 21 to 32. Apart from Sprint 12, no sprint finished more than 6 points
  away from the average.
- **Commitments were met.** Every sprint before 12 finished everything it committed
  except one 1-point report story, which moved from Sprint 5 to 6. Commitment equalled
  completion, so the team planned to what it knew it could finish rather than stretching.
- **Slow drift down.** Velocity fell from about 28 in Sprints 1 to 6 to about 24 in
  Sprints 7 to EC. The later stories (ranking, explanations, feedback, history) were
  bigger: 42% were 5 points or more, against 34% before, and they averaged 4.0 points
  against 3.4. Fewer fit in a sprint: 6 to 8 items from Sprint 7 on, against 7 to 11
  before.
- **Sprint 12 is the outlier.** It committed 67 points, about 2.6 times the average,
  to finish the remaining backlog before the presentation. At 31 done after two days it
  has already passed a normal sprint. It's the one sprint where commitment and
  velocity were deliberately decoupled.

## Estimation accuracy

Points are a relative size, not hours, but if they work, bigger stories should take
longer. Across the 85 finished stories and tasks that have both points and logged time:

| Points | Stories | Median hours | Range |
|---|---|---|---|
| 1 | 5 | 2.0 | 0.5 – 3.5 |
| 2 | 7 | 4.0 | 2.0 – 6.5 |
| 3 | 39 | 3.3 | 2.0 – 5.5 |
| 4 | 1 | 6.0 | 6.0 |
| 5 | 28 | 4.1 | 2.5 – 21.3 |
| 8 | 5 | 6.0 | 3.5 – 8.8 |

- **Points only loosely predicted effort.** Points and hours correlate at 0.36 (Pearson).
  Without the two biggest overruns, TM11-61 and TM11-54 (both below), that rises to
  0.49.
- **3 and 5 were hard to tell apart.** The median 5-pointer took 4.1 hours against 3.3
  for a 3-pointer, only 24% more where the scale claims 67%. Most stories were sized
  3 or 5 (67 of 85), so this is where most of the error lives.
- **The average held up.** The team averaged 1.1 logged hours per point. Big misses in
  both directions mostly cancelled out over a sprint, which is why velocity stayed
  flat even though single stories didn't.

Two stories missed in opposite directions, and both show a pattern worth naming.

### Miss 1: TM11-61 ran five times the median

**TM11-61 · Disconnect platform account and recalculate library** (REQ003), Sprint 8,
5 points. **21.25 hours logged**, the most of any story in the project (20 h of
implementation and 1.25 h across three reviews). The median 5-pointer took 4.1 h, so
this one took about five times as long.

- **What we expected:** the ticket read like a UI change. Linked accounts already had a
  Disconnect button from TM11-52, so the work looked like a confirmation step and a
  library refresh.
- **What happened:** the existing Disconnect deleted the `platform_accounts` row but
  left the platform's games in `owned_games`, which is what the Library page reads.
  Meeting the AC needed:
  - a new `DELETE /api/library/platforms/{platform}` route;
  - `remove_platform_games` in `api/db/repositories.py`, with its own delete query
    for each database shape (the local `0001_init.sql` slice and the hosted schema);
  - a 409 guard so a running Steam import couldn't race the delete;
  - an order change so a failed clear leaves the account linked for a retry;
  - changes to the web client, fixtures, `openapi.json`, `docs/API.md` and CI.
- **Why the estimate missed:** the story was sized in September, before anyone looked
  at how TM11-52 had built Disconnect. The hidden prerequisite (games
  outliving their account) only showed up once work started, and the story wasn't
  re-estimated or split when it did.
- **Effect on the sprint:** Sprint 8 logged 44.8 hours, the most of any sprint, for an
  ordinary 26 points. TM11-61 accounts for almost half of that.

TM11-54 (manual title entry, Sprint 5, 5 points) shows the same shape: 16.5 h logged
for another library-changing story. It's also why Sprint 5 had the second-highest
hours (34.5).

### Miss 2: TM11-53 took a fraction of its estimate

**TM11-53 · Link Xbox account (conditional on the Sprint 00 ADR)** (REQ014), Sprint 5,
8 points. **3.5 hours logged** (3 h of implementation and a 30-minute review), tied
with TM11-86 for the lowest hours per point of any story. The median 8-pointer took
6 h.

- **What we expected:** 8 points priced in uncertainty, not effort. The story depended
  on an architecture decision ("Sprint 00 ADR") about whether Xbox linking was possible
  at all, with a fallback that re-scoped the points to manual import.
- **What happened:** the ADR had never been written, so it was written as part of the
  story (ADR 0001). It decided go: Microsoft identity platform OAuth with PKCE, then
  Xbox Live and XSTS tokens. Once the path was clear, building the login, callback and
  link routes and their error messages was quick.
- **Why the estimate missed:** the 8 points paid for a risk that went away as soon as
  the ADR was written. Part of the work also never happened inside the ticket: the
  live round trip needed an Azure app registration and a real Xbox account, so it was
  left unverified and documented in `docs/auth-xbox.md`. The points stayed at 8 for
  work that turned out to be a 3-pointer plus a deferred check.

TM11-86 (feedback-weighted retrieval, Sprint 12, 8 points, 3.5 h) missed in the same
direction.

## What we would change

1. **Re-estimate when the ground moves.** TM11-61 changed size once work started, and
   nobody changed the points or split it. A rule like "if the first hour finds a hidden
   prerequisite, split it into its own ticket and re-point both" would have shown the
   real cost in Sprint 8's plan.
2. **Size risk as a spike, not as points.** TM11-53's 8 points bought insurance against
   a decision. A 1-point spike to write the ADR, followed by a story sized after it,
   would have been accurate both ways.
3. **Look at the code before pointing it.** TM11-61 was sized in September, before
   anyone read how TM11-52 had built Disconnect. A two-minute look at the files a story
   touches, during planning, would have caught the gap.
4. **Use the scale's full width.** With 79% of stories at 3 or 5, the scale barely
   separated small from medium. Sizing against a reference story ("is this bigger than
   TM11-64?") would spread estimates out where they actually differ.

## How the numbers were pulled

- **Velocity:** every standard issue (story or task) with a sprint, by its points
  (`Story point estimate`) and status. A story counts toward "done" in the last sprint it
  belongs to, and toward "committed" in each sprint it was in.
- **Estimation:** time logged on the issue itself (not its subtasks), for issues that are
  Done, have points, aren't sprint report stories and have time logged. Two Sprint 1
  stories (TM11-17, TM11-32) have no logged time and are left out.
- The velocity totals match the sprint metrics table in `FINAL_REPORT.md`. Hours there
  are per sprint and include subtasks, so they can be slightly higher than the
  per-story hours here.
- Chart: `docs/retrospective/velocity.svg`, with its own light and dark colors.
