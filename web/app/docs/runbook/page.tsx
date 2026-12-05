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
  Steps,
} from "@/components/docs/DocParts";

// TM11-95: docs/RUNBOOK.md as a page. Variable names only; no values are ever shown.

const TITLE = "Runbook";
const DESCRIPTION =
  "Setting GameGPT up, deploying it, rolling it back and resetting the demo account.";

export const metadata: Metadata = docMetadata("/docs/runbook", TITLE, DESCRIPTION);

const TROUBLE = [
  {
    q: "Recommend returns 503 on Windows",
    a: <>Start the API with <Code>python -m api.run</Code>, not plain uvicorn. Windows needs the selector event loop for the async Postgres driver, and <Code>api.run</Code> sets it.</>,
  },
  {
    q: "The database won't connect",
    a: <><Code>DATABASE_URL</Code> must be a Postgres connection string, not the Supabase https project URL. For the hosted database use the Session pooler URI: the direct host is IPv6-only.</>,
  },
  {
    q: "Reasons look templated",
    a: "There's no AI key, so the deterministic ranker is answering: its reasons start with your query in quotes. Add GEMINI_API_KEY and restart the API.",
  },
  {
    q: "Gemini returns 404 or 503",
    a: "A 404 means the model id is retired for your key; use the default. A 503 is a temporary overload: the API retries once, then falls back.",
  },
  {
    q: "The first search is slow",
    a: "The embedding model loads once per process. The startup warm-up brings the first search down to about 7 seconds; after that it stays warm.",
  },
];

export default function RunbookPage() {
  return (
    <article>
      <JsonLd data={docJsonLd("/docs/runbook", TITLE, DESCRIPTION)} />
      <DocHero
        slug="runbook"
        title="Running GameGPT"
        lede="Everything needed to run GameGPT on a laptop, ship a change, undo a bad one and put the demo account back the way it was. Merging to main deploys, so most of this is about doing that safely."
        stats={[
          { value: "0", label: "API keys needed to run it locally" },
          { value: "3", label: "hosts, all deploying from main" },
          { value: "1", label: "command to reset the demo account" },
          { value: "Mon", label: "weekly catalogue refresh, 07:00 UTC" },
        ]}
      />
      <Contents
        items={[
          { id: "local", label: "Run it locally" },
          { id: "where", label: "What runs where" },
          { id: "deploy", label: "Deploying" },
          { id: "rollback", label: "Rolling back" },
          { id: "demo", label: "Demo reset" },
          { id: "catalogue", label: "Catalogue refresh" },
          { id: "trouble", label: "Troubleshooting" },
        ]}
      />

      <DocSection
        id="local"
        title="Run it locally"
        intro="Python 3.11 or newer, Node 18 or newer and Docker. No keys: without them the app uses its offline fallbacks. Every step is safe to rerun."
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <Shell
            label="Database and API"
            lines={[
              "# Config, then Postgres with pgvector",
              "cp .env.example .env",
              "docker run -d --name gamegpt-pg -e POSTGRES_PASSWORD=postgres \\",
              "  -e POSTGRES_DB=gamegpt -p 5433:5432 pgvector/pgvector:pg16",
              "",
              "# Python dependencies",
              "python -m venv .venv && . .venv/Scripts/activate",
              "pip install -r api/requirements.txt",
              "",
              "# Schema, catalogue and demo account, then embeddings",
              "python scripts/seed_demo.py",
              "python scripts/embed_games.py",
              "",
              "python -m api.run        # http://localhost:8000",
            ]}
          />
          <div className="flex min-w-0 flex-col gap-5">
            <Shell
              label="Web app"
              lines={["cd web && npm install && npm run dev   # http://localhost:3000"]}
            />
            <Panel className="flex flex-col gap-2 text-[14px] leading-relaxed text-[var(--ink-soft)]">
              <p>
                <strong className="text-[var(--heading)]">Health check:</strong>{" "}
                <Code>/api/health</Code> answers <Code>{'{"status":"ok"}'}</Code> and the commit it&apos;s
                running.
              </p>
              <p>
                <strong className="text-[var(--heading)]">Real AI ranking:</strong> put{" "}
                <Code>GEMINI_API_KEY</Code> in <Code>.env</Code> and restart. The order is Gemini, then
                Anthropic, then the deterministic ranker.
              </p>
              <p>
                <strong className="text-[var(--heading)]">Tests:</strong>{" "}
                <Code>python -m pytest api/tests -q</Code>. The database tests skip when no database is
                reachable.
              </p>
            </Panel>
          </div>
        </div>
      </DocSection>

      <DocSection id="where" title="What runs where">
        <DataTable
          caption="Hosts"
          columns={["Piece", "Host", "Deploys"]}
          rows={[
            ["API (FastAPI)", "Render web service, from render.yaml", "Every push to main"],
            ["Web (Next.js)", "Vercel, root directory web", "Every push to main; each PR gets a preview URL"],
            ["Database", "Supabase, from the dated migrations", "By hand, before the code that needs it"],
          ]}
        />
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[16px] font-semibold text-[var(--heading)]">Environment variables</h3>
          <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
            Set in each host&apos;s dashboard, never committed. Server-only secrets never take a{" "}
            <Code>NEXT_PUBLIC_</Code> prefix.
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              "DATABASE_URL",
              "SUPABASE_URL",
              "GEMINI_API_KEY",
              "ANTHROPIC_API_KEY",
              "CORS_ORIGINS",
              "STEAM_API_KEY",
              "NEXT_PUBLIC_API_URL",
              "NEXT_PUBLIC_SUPABASE_URL",
              "NEXT_PUBLIC_SUPABASE_ANON_KEY",
              "STEAM_LINK_SECRET",
              "XBOX_CLIENT_ID",
            ].map((v) => (
              <Pill key={v}>{v}</Pill>
            ))}
          </div>
        </Panel>
      </DocSection>

      <DocSection id="deploy" title="Deploying a change">
        <Steps
          steps={[
            {
              title: "Database first",
              body: "If the PR adds a migration, run it in the Supabase SQL editor before merging, or the new code meets a schema that isn't there yet. Every migration is guarded and safe to rerun.",
            },
            { title: "Merge once CI is green", body: "Render and Vercel pick up main within a few minutes." },
            {
              title: "Check it's live",
              body: <>Call <Code>/api/health</Code>: its commit should be the merge commit. Then sign in as the demo account and run one search.</>,
            },
            {
              title: "Before a live demo",
              body: "The free Render plan sleeps after about 15 idle minutes and takes a minute to wake, so call the health check a few minutes ahead.",
            },
          ]}
        />
      </DocSection>

      <DocSection
        id="rollback"
        title="Rolling back"
        intro="Roll the host back first to stop the damage, then revert the change on main, or the next merge ships it again."
      >
        <DataTable
          caption="Rollback by piece"
          columns={["Piece", "Roll back", "Then"]}
          rows={[
            ["API", "Render: Deploys, the last good deploy, Rollback. This turns auto-deploy off.", "Revert on main, check the health commit, turn auto-deploy back on."],
            ["Web", "Vercel: Deployments, the last good one, Promote to Production.", "The same revert PR deploys as usual."],
            ["Database", "Migrations only move forward: write a new guarded migration that undoes the change.", "Lost data comes back from the Supabase daily backup."],
            ["Demo data", "One reset command (below).", "Its check exits 0."],
          ]}
        />
        <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
          Rolling back code leaves the database alone. That&apos;s safe because every migration so far
          only adds columns and tables, never drops them.
        </p>
      </DocSection>

      <DocSection
        id="demo"
        title="Resetting the demo account"
        intro="One command puts the hosted demo account back to a known state, after a rehearsal or someone's testing."
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <Shell
            label="Demo reset"
            lines={[
              "# read-only: prints the target account's email",
              "python scripts/seed_demo.py --hosted --check",
              "",
              "# only once that email is the demo account",
              "python scripts/seed_demo.py --hosted --reset --yes",
              "",
              "python scripts/seed_demo.py --hosted --check   # exit 0 = complete",
            ]}
          />
          <Panel className="flex flex-col gap-3 text-[14px] leading-relaxed text-[var(--ink-soft)]">
            <p>It writes back:</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>a linked Steam account and a 7-game library</li>
              <li>3 past searches, a day apart, with 3 picks each</li>
              <li>5 feedback reactions</li>
            </ul>
            <p>
              <strong className="text-[var(--heading)]">Guarded:</strong> it names the target
              account&apos;s email before doing anything, and won&apos;t write without{" "}
              <Code>--yes</Code>, so a wrong user id can&apos;t rewrite a real player&apos;s account. It
              never touches other users, the schema or the catalogue.
            </p>
          </Panel>
        </div>
      </DocSection>

      <DocSection
        id="catalogue"
        title="The weekly catalogue refresh"
        intro="A GitHub Actions workflow runs every Monday at 07:00 UTC, or by hand from the Actions tab."
      >
        <Steps
          steps={[
            { title: "Pick", body: "The 100 games checked longest ago, plus up to 25 new ones from Steam's most-owned ranking." },
            { title: "Fetch", body: "Each from Steam and SteamSpy, paced for their rate limits: about 6 minutes a run." },
            { title: "Upsert", body: "Identical rows are left untouched, so only real changes count as updates." },
            { title: "Re-embed", body: "Only games whose text changed get a new vector." },
            { title: "Record", body: "The run and its counts go into the run history table." },
          ]}
        />
        <Panel className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
          <strong className="text-[var(--heading)]">Safe next to players:</strong> one run at a time,
          enforced by the workflow and a Postgres advisory lock; short batched writes; and lock and
          statement timeouts, so the job fails rather than block someone&apos;s search.
        </Panel>
      </DocSection>

      <DocSection id="trouble" title="Troubleshooting">
        <div className="flex flex-col gap-3">
          {TROUBLE.map((t) => (
            <details
              key={t.q}
              className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-6 py-4 open:bg-[var(--raised)]"
            >
              <summary className="cursor-pointer list-none text-[16px] font-semibold text-[var(--heading)]">
                <span className="mr-2 inline-block text-rose-600 transition-transform group-open:rotate-90">›</span>
                {t.q}
              </summary>
              <div className="pt-3 text-[14px] leading-relaxed text-[var(--ink-soft)]">{t.a}</div>
            </details>
          ))}
        </div>
      </DocSection>

      <DocFooter slug="runbook" />
    </article>
  );
}
