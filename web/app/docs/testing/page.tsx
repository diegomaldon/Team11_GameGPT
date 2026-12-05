import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { docJsonLd, docMetadata } from "@/lib/seo";
import {
  Code,
  Contents,
  DataTable,
  DocFooter,
  DocHero,
  DocSection,
  Panel,
  Pill,
  Shell,
} from "@/components/docs/DocParts";

// TM11-95: docs/TESTING.md as a page. The suite counts and main's coverage are from the
// final report (docs/FINAL_REPORT.md, Sprint metrics), counted on 2026-12-03.

const TITLE = "Testing";
const DESCRIPTION =
  "GameGPT's test suites, what CI runs on every change, and the coverage gate.";

export const metadata: Metadata = docMetadata("/docs/testing", TITLE, DESCRIPTION);

const SUITES = [
  { name: "Web unit and component", tool: "Vitest", job: "Unit tests", detail: "Pages, components and the API client, with the API mocked." },
  { name: "API, offline", tool: "pytest", job: "API tests", detail: "Every service and route, with faked providers and no network." },
  { name: "API against Postgres", tool: "pytest + pgvector", job: "Seeded DB tests", detail: "The same API on a real seeded database in a container." },
  { name: "Catalogue scripts", tool: "unittest", job: "API tests", detail: "The ingest, embedding and refresh tooling." },
  { name: "Demo path, end to end", tool: "Playwright", job: "E2E tests", detail: "A browser runs sign-up to feedback against the real API and a seeded database." },
];

const FLOORS = [
  { label: "API lines", floor: 90, measured: 92.9 },
  { label: "Web lines", floor: 78, measured: 79.8 },
  { label: "Web branches", floor: 88, measured: 90.0 },
  { label: "Web functions", floor: 82, measured: 84.0 },
];

export default function TestingPage() {
  return (
    <article>
      <JsonLd data={docJsonLd("/docs/testing", TITLE, DESCRIPTION)} />
      <DocHero
        slug="testing"
        title="How GameGPT is tested"
        lede="Every pull request runs lint, type checks, the unit and API suites, the API against a real database, a browser test of the whole demo path, and a coverage gate. A change can't merge until all of them pass."
        stats={[
          { value: "1,363", label: "API tests (1,279 offline, 84 on a seeded database)" },
          { value: "794", label: "web unit and component tests" },
          { value: "92.9%", label: "API line coverage on main" },
          { value: "80%", label: "of every PR's new lines must be covered" },
        ]}
      />
      <Contents
        items={[
          { id: "suites", label: "The suites" },
          { id: "gate", label: "Coverage gate" },
          { id: "measured", label: "How it's measured" },
          { id: "exclusions", label: "Exclusions" },
        ]}
      />

      <DocSection id="suites" title="The suites" intro="Counts as of December 3, from the final report.">
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SUITES.map((s) => (
            <li key={s.name}>
              <Panel className="flex h-full flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill>{s.tool}</Pill>
                  <span className="text-[12px] text-[var(--ink-faint)]">CI job: {s.job}</span>
                </div>
                <h3 className="text-[18px] font-semibold text-[var(--heading)]">{s.name}</h3>
                <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">{s.detail}</p>
              </Panel>
            </li>
          ))}
        </ul>
        <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
          Tests never touch the network: AI tests run with no keys, and embedding tests use the
          deterministic stub.
        </p>
      </DocSection>

      <DocSection
        id="gate"
        title="The coverage gate"
        intro="Two rules, checked on every PR and every push to main (TM11-98)."
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel className="flex flex-col gap-5">
            <h3 className="font-display text-[24px]">1 · Overall floors</h3>
            <ul className="flex flex-col gap-4">
              {FLOORS.map((f) => (
                <li key={f.label} className="flex flex-col gap-2">
                  <div className="flex justify-between text-[14px]">
                    <span className="text-[var(--heading)]">{f.label}</span>
                    <span className="text-[var(--ink-faint)]">
                      floor {f.floor}% · main {f.measured}%
                    </span>
                  </div>
                  <div
                    className="relative h-3 rounded-full bg-[var(--raised-2)]"
                    role="img"
                    aria-label={`${f.label}: ${f.measured}% measured against a ${f.floor}% floor`}
                  >
                    <span
                      className="absolute inset-y-0 left-0 rounded-full bg-emerald-700"
                      style={{ width: `${f.measured}%` }}
                    />
                    <span
                      className="absolute -inset-y-1 w-0.5 bg-rose-600"
                      style={{ left: `${f.floor}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-[13px] leading-relaxed text-[var(--ink-faint)]">
              The floors sit about 2 points under what main measured when the gate went in, so a
              real drop fails the build but noise doesn&apos;t. Web figures are from that day; API is
              main on December 3.
            </p>
          </Panel>
          <Panel tone="good" className="flex flex-col gap-4">
            <h3 className="font-display text-[24px]">2 · New code</h3>
            <p className="font-display text-[64px] leading-none text-emerald-700">80%</p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              of the lines a pull request adds or changes must be covered, for the API and the web,
              checked by <Code>diff-cover</Code> against the PR&apos;s base branch.
            </p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              This is what moves coverage up over time: nobody can add untested code, even next to
              old code that is.
            </p>
          </Panel>
        </div>
        <Panel className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
          <strong className="text-[var(--heading)]">Changing a threshold:</strong> raise a floor once
          coverage has grown past it. Never lower one to get a PR through; add the tests instead.
          Any change goes in the PR description, for the reviewers to agree.
        </Panel>
      </DocSection>

      <DocSection id="measured" title="How it's measured">
        <div className="grid gap-5 md:grid-cols-2">
          <Panel className="flex flex-col gap-3">
            <h3 className="font-display text-[22px]">API</h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-relaxed text-[var(--ink-soft)]">
              <li>Every pytest step in the API and seeded-database jobs appends to one coverage file per job.</li>
              <li>The Coverage job combines the two, so the floor counts what both jobs run.</li>
              <li>Its summary has the per-file table, and the XML report feeds the new-code check.</li>
            </ul>
          </Panel>
          <Panel className="flex flex-col gap-3">
            <h3 className="font-display text-[22px]">Web</h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-relaxed text-[var(--ink-soft)]">
              <li>Vitest with V8 coverage writes an lcov report, uploaded with the run.</li>
              <li>The Coverage job maps its paths onto the repo, then runs the new-code check.</li>
              <li>The floors live in <Code>web/vitest.config.ts</Code>.</li>
            </ul>
          </Panel>
        </div>
        <Shell
          label="Running coverage locally"
          lines={[
            "# API: the whole suite, or any subset",
            "python -m pytest api/tests --cov --cov-report=term",
            "",
            "# Web",
            "cd web && npx vitest run --coverage",
          ]}
        />
      </DocSection>

      <DocSection
        id="exclusions"
        title="What isn't counted, and why"
        intro="Only code that isn't unit-testable source. Untested logic stays in the numbers as known debt, so the report shows where tests are missing."
      >
        <DataTable
          caption="Coverage exclusions"
          columns={["Excluded", "Why"]}
          rows={[
            ["The tests themselves", "They're what does the measuring."],
            [<Code key="e">api/run.py</Code>, "It only starts the server."],
            ["Type-checking blocks and entry-point guards", "Never run under test, by design."],
            [<Code key="e">scripts/</Code>, "Tested in CI but not measured: mostly one-off ingest and evaluation tooling run by hand."],
            ["Generated types and tool config", "Not hand-written source."],
            ["The Playwright suites", "Run on their own, in the E2E job."],
            ["Next.js layout and error shells", "No logic of their own; the browser test exercises them."],
          ]}
        />
      </DocSection>

      <DocFooter slug="testing" />
    </article>
  );
}
