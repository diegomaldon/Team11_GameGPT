import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { docJsonLd, docMetadata } from "@/lib/seo";
import {
  Contents,
  DataTable,
  DocFooter,
  DocHero,
  DocSection,
  Panel,
  Pill,
} from "@/components/docs/DocParts";

// TM11-95: docs/RETROSPECTIVE.md (TM11-97) as a page. Sprint 12 uses the final report's
// later count (59 of 67 points done on 2026-12-03); the sprint closes on 2026-12-08.

const TITLE = "Retrospective";
const DESCRIPTION =
  "Velocity across 13 sprints, how well story points predicted effort, and what we would change.";

export const metadata: Metadata = docMetadata("/docs/retrospective", TITLE, DESCRIPTION);

const VELOCITY = [
  { sprint: "1", committed: 32, done: 32 },
  { sprint: "2", committed: 29, done: 29 },
  { sprint: "3", committed: 27, done: 27 },
  { sprint: "4", committed: 27, done: 27 },
  { sprint: "5", committed: 27, done: 26 },
  { sprint: "6", committed: 29, done: 29 },
  { sprint: "7", committed: 25, done: 25 },
  { sprint: "8", committed: 26, done: 26 },
  { sprint: "9", committed: 25, done: 25 },
  { sprint: "10", committed: 21, done: 21 },
  { sprint: "11", committed: 24, done: 24 },
  { sprint: "EC", committed: 22, done: 22 },
  { sprint: "12", committed: 67, done: 59 },
];

const ESTIMATES = [
  { points: 1, stories: 5, median: "2.0", range: "0.5 – 3.5" },
  { points: 2, stories: 7, median: "4.0", range: "2.0 – 6.5" },
  { points: 3, stories: 39, median: "3.3", range: "2.0 – 5.5" },
  { points: 4, stories: 1, median: "6.0", range: "6.0" },
  { points: 5, stories: 28, median: "4.1", range: "2.5 – 21.3" },
  { points: 8, stories: 5, median: "6.0", range: "3.5 – 8.8" },
];

const CHANGES = [
  {
    title: "Re-estimate when the ground moves",
    body: "If the first hour finds a hidden prerequisite, split it into its own ticket and re-point both.",
  },
  {
    title: "Size risk as a spike, not as points",
    body: "A 1-point spike to write the decision, then a story sized after it, would have been right both ways.",
  },
  {
    title: "Look at the code before pointing it",
    body: "A two-minute look at the files a story touches, during planning, would have caught the gap.",
  },
  {
    title: "Use the scale's full width",
    body: "With 79% of stories at 3 or 5, sizing against a reference story would spread estimates where they really differ.",
  },
];

export default function RetrospectivePage() {
  const max = Math.max(...VELOCITY.map((v) => v.committed));
  const steady = VELOCITY.slice(0, -1);
  const total = steady.reduce((n, v) => n + v.done, 0);
  const avg = (total / steady.length).toFixed(1);
  return (
    <article>
      <JsonLd data={docJsonLd("/docs/retrospective", TITLE, DESCRIPTION)} />
      <DocHero
        slug="retrospective"
        title="What 13 sprints taught us"
        lede="How fast the team delivered across the project, how well story points predicted the work, and the two estimates that missed in opposite directions. Every number comes from Jira."
        stats={[
          { value: String(total), label: "points done in Sprints 1 to 11 and EC" },
          { value: avg, label: "points per sprint, on average" },
          { value: "1", label: "story rolled over, a 1-point report" },
          { value: "0.36", label: "correlation between points and hours" },
        ]}
      />
      <Contents
        items={[
          { id: "velocity", label: "Velocity" },
          { id: "estimates", label: "Estimation accuracy" },
          { id: "misses", label: "Two misses" },
          { id: "change", label: "What we'd change" },
        ]}
      />

      <DocSection
        id="velocity"
        title="Velocity"
        intro="Points done per sprint, against points committed. The plan in September was 15 sprints; the board ran 13, with the extra-credit sprint (EC) between 11 and 12."
      >
        <Panel className="flex flex-col gap-5">
          <div
            role="img"
            aria-label={`Bar chart: Sprints 1 to 11 and EC finished between 21 and 32 points each, ${avg} on average. Sprint 12 committed 67 and had finished 59 by December 3.`}
            className="flex h-64 items-end gap-1 sm:h-72 sm:gap-3"
          >
            {VELOCITY.map((v) => (
              <div key={v.sprint} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
                <span className="text-[10px] font-semibold text-[var(--heading)] sm:text-[12px]">{v.done}</span>
                <div
                  className="relative w-full rounded-t-lg border border-dashed border-[var(--border-strong)]"
                  style={{ height: `${(v.committed / max) * 100}%` }}
                >
                  <div
                    className={`absolute inset-x-0 bottom-0 rounded-t-lg ${v.sprint === "12" ? "bg-rose-600" : "bg-emerald-700"}`}
                    style={{ height: `${(v.done / v.committed) * 100}%` }}
                  />
                </div>
                <span className="text-[10px] text-[var(--ink-faint)] sm:text-[12px]">{v.sprint}</span>
              </div>
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-[var(--ink-soft)]">
            <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded bg-emerald-700" />Points done</li>
            <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded border border-dashed border-[var(--border-strong)]" />Points committed</li>
            <li className="flex items-center gap-2"><span aria-hidden className="h-3 w-5 rounded bg-rose-600" />Sprint 12, done by December 3 (closes December 8)</li>
          </ul>
        </Panel>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Steady at about 26</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              A range of 21 to 32. Before Sprint 12, no sprint finished more than 6 points from the average.
            </p>
          </Panel>
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Commitments were met</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              Every sprint before 12 finished what it committed, except one 1-point report story that
              moved from Sprint 5 to 6.
            </p>
          </Panel>
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">A slow drift down</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              About 28 in Sprints 1 to 6, about 24 from 7 on. Later stories were bigger: 42% were 5
              points or more, against 34% before.
            </p>
          </Panel>
          <Panel tone="bad">
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Sprint 12, the outlier</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              It committed 67 points, about 2.6 times the average, to finish the backlog before the
              presentation: the one sprint planned past our velocity on purpose.
            </p>
          </Panel>
        </div>
      </DocSection>

      <DocSection
        id="estimates"
        title="Did points predict effort?"
        intro="Only loosely. Across the 85 finished stories with both points and logged time, bigger stories took longer, but not by as much as the scale claims."
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <DataTable
            caption="Hours by story points"
            columns={["Points", "Stories", "Median hours", "Range"]}
            rows={ESTIMATES.map((e) => [String(e.points), String(e.stories), e.median, e.range])}
          />
          <div className="flex flex-col gap-4">
            <Panel>
              <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">3 and 5 looked alike</h3>
              <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
                The median 5-pointer took 4.1 hours against 3.3 for a 3-pointer: 24% more, where the
                scale says 67%. 67 of 85 stories were sized 3 or 5.
              </p>
            </Panel>
            <Panel tone="good">
              <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">The average held</h3>
              <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
                1.1 logged hours per point overall. Misses in both directions cancelled out over a
                sprint, which is why velocity stayed flat.
              </p>
            </Panel>
          </div>
        </div>
      </DocSection>

      <DocSection id="misses" title="Two misses, in opposite directions">
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel tone="bad" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Pill tone="bad">5 points · 21.25 hours</Pill>
              <span className="text-[13px] text-[var(--ink-faint)]">TM11-61 · Sprint 8</span>
            </div>
            <h3 className="font-display text-[26px]">Disconnect a platform: five times the median</h3>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              It read like a UI change, since Disconnect already existed. But the old Disconnect
              left the platform&apos;s games in the library. Fixing that needed a new API route, a delete
              query for each database shape, a guard against a running import, and changes across the
              client, the API contract and CI.
            </p>
            <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
              Sized in September, before anyone read the existing code, and never re-estimated once
              the hidden work showed up. It was almost half of Sprint 8&apos;s 44.8 hours.
            </p>
          </Panel>
          <Panel tone="good" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Pill tone="good">8 points · 3.5 hours</Pill>
              <span className="text-[13px] text-[var(--ink-faint)]">TM11-53 · Sprint 5</span>
            </div>
            <h3 className="font-display text-[26px]">Link Xbox: a fraction of its estimate</h3>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              The 8 points priced in uncertainty: whether Xbox linking was possible at all. Writing the
              decision record answered that in the first hour, and building the sign-in, callback and
              link routes after it was quick.
            </p>
            <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
              The points paid for a risk that vanished once the decision was written, plus a live check
              that needed an Azure app and a real Xbox account and was left documented instead.
            </p>
          </Panel>
        </div>
      </DocSection>

      <DocSection id="change" title="What we would change">
        <ol className="grid gap-4 md:grid-cols-2">
          {CHANGES.map((c, i) => (
            <li key={c.title}>
              <Panel className="flex h-full gap-4">
                <span className="font-display text-[34px] leading-none text-rose-600">{i + 1}</span>
                <div className="flex flex-col gap-1">
                  <h3 className="text-[17px] font-semibold text-[var(--heading)]">{c.title}</h3>
                  <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">{c.body}</p>
                </div>
              </Panel>
            </li>
          ))}
        </ol>
      </DocSection>

      <DocFooter slug="retrospective" />
    </article>
  );
}
