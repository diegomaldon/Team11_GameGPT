import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { docJsonLd, docMetadata } from "@/lib/seo";
import Link from "next/link";
import {
  Code,
  Contents,
  DataTable,
  DocFooter,
  DocHero,
  DocSection,
  Panel,
  Pill,
} from "@/components/docs/DocParts";

// TM11-95: docs/ARCHITECTURE.md as a page.

const TITLE = "Architecture";
const DESCRIPTION =
  "How GameGPT turns a plain-words query into three games you don't own: the services, the data model and where it runs.";

export const metadata: Metadata = docMetadata("/docs/architecture", TITLE, DESCRIPTION);

const BLOCKS = [
  { block: "Embedding", cls: "EmbeddingService", job: "Turns text into a 384-number vector, locally." },
  { block: "Vector Store", cls: "VectorStore", job: "Finds the games whose vectors are closest to the query's." },
  { block: "LLM", cls: "LLMService", job: "Ranks the candidates and writes a reason for each pick." },
  { block: "Deduplication", cls: "DeduplicationService", job: "Knows which games you own, on which platforms." },
  { block: "RAG Pipeline", cls: "RAGPipeline", job: "Runs the stages in order, timing each one." },
  { block: "Library Sync", cls: "LibrarySyncService", job: "Pulls your owned games from Steam." },
];

const STAGES = [
  { name: "Verify", detail: "The sign-in token is checked; the API acts as that player." },
  { name: "Cache", detail: "A repeat of the same search returns at once." },
  { name: "Parse", detail: "Genres, moods, platforms and named games, read from the words." },
  { name: "Embed", detail: "The query becomes a 384-dimension vector." },
  { name: "Retrieve", detail: "A meaning search and a filtered search, merged and scored." },
  { name: "Filter", detail: "Owned games are dropped before ranking, then refilled." },
  { name: "Rank", detail: "The AI picks three and explains each." },
  { name: "Save", detail: "After the response, the search goes into History." },
];

const LLM_CHAIN = [
  { name: "Gemini", note: "Preferred. JSON output, one retry on a bad answer." },
  { name: "Anthropic", note: "Used if Gemini is missing or fails." },
  { name: "Deterministic", note: "Top three by similarity, with a written reason. Never fails." },
];

export default function ArchitecturePage() {
  return (
    <article>
      <JsonLd data={docJsonLd("/docs/architecture", TITLE, DESCRIPTION)} />
      <DocHero
        slug="architecture"
        title="How GameGPT is built"
        lede="One request path, from the search box to saved feedback, with every outside dependency behind its own service class so it can be faked in tests or swapped out. Each block of the CIS453 structure diagram is one class in the code."
        stats={[
          { value: "6", label: "SysML blocks, each one class of the same name" },
          { value: "5", label: "timed stages in every recommendation" },
          { value: "3", label: "AI rankers in a fallback chain" },
          { value: "384", label: "dimensions per game embedding" },
        ]}
      />
      <Contents
        items={[
          { id: "blocks", label: "Blocks to code" },
          { id: "request", label: "A request, step by step" },
          { id: "providers", label: "Search and ranking" },
          { id: "data", label: "Data model" },
          { id: "deploy", label: "Where it runs" },
          { id: "fallbacks", label: "Fallbacks" },
        ]}
      />

      <DocSection
        id="blocks"
        title="From SysML block to code"
        intro={
          <>
            The names are traceability anchors: they were never renamed or merged. The as-built
            diagrams are on the <Link className="underline underline-offset-4 hover:text-[var(--heading)]" href="/docs/models">Models</Link> page.
          </>
        }
      >
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {BLOCKS.map((b) => (
            <li key={b.block}>
              <Panel className="flex h-full flex-col gap-2">
                <span className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[var(--label)]">
                  {b.block}
                </span>
                <span className="font-mono text-[16px] text-[var(--heading)]">{b.cls}</span>
                <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">{b.job}</p>
              </Panel>
            </li>
          ))}
        </ul>
      </DocSection>

      <DocSection
        id="request"
        title="One search, step by step"
        intro="What happens between pressing Find games and seeing three cards."
      >
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STAGES.map((s, i) => (
            <li key={s.name}>
              <Panel className="flex h-full flex-col gap-2">
                <span className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] font-display text-[15px] text-[var(--on-accent)]">
                    {i + 1}
                  </span>
                  <span className="text-[17px] font-semibold text-[var(--heading)]">{s.name}</span>
                </span>
                <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">{s.detail}</p>
              </Panel>
            </li>
          ))}
        </ol>
        <Panel className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
          Then each card offers <strong className="text-[var(--heading)]">Not interested</strong>,{" "}
          <strong className="text-[var(--heading)]">Already played</strong> or{" "}
          <strong className="text-[var(--heading)]">Add to wishlist</strong>, with an optional comment.
          Feedback is stored once per pick, and it shifts the next searches: games like the ones you
          rejected score lower, and games like your wishlist score higher.
        </Panel>
      </DocSection>

      <DocSection id="providers" title="How search and ranking work">
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel className="flex flex-col gap-3">
            <h3 className="font-display text-[24px]">Reading the query</h3>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              A rule-based parser, with no model call, so each signal traces back to a word:
              &ldquo;jrpg&rdquo; is RPG, &ldquo;chill&rdquo; is relaxing, &ldquo;with friends&rdquo; is
              co-op and multiplayer, &ldquo;like Hades&rdquo; names a game.
            </p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              Negations count too: &ldquo;nothing scary&rdquo; or &ldquo;not on Xbox&rdquo; rule
              things out. Naming a game rules out its series as well, so &ldquo;I finished Hades&rdquo;
              won&apos;t suggest Hades II.
            </p>
          </Panel>
          <Panel className="flex flex-col gap-3">
            <h3 className="font-display text-[24px]">Hybrid retrieval</h3>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              Two searches run at once: the 50 closest games by meaning, and the 50 closest that
              match the parsed genres and platforms. Their union is scored:
            </p>
            <p className="rounded-xl bg-[var(--raised)] px-4 py-3 text-center font-mono text-[16px] text-[var(--heading)]">
              0.7 × similarity + 0.3 × match
            </p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              On the 20-prompt benchmark, over the local catalogue, this raised hits in the top
              three from 13 to 17 of 20.
            </p>
          </Panel>
          <Panel className="flex flex-col gap-3">
            <h3 className="font-display text-[24px]">Embeddings, locally</h3>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              <Code>all-MiniLM-L6-v2</Code> runs on the API server itself: no key, no cost, works
              offline. Each game is embedded from a versioned text template, and only new or changed
              games are re-embedded. Vectors are searched in Postgres with pgvector and an HNSW index.
            </p>
          </Panel>
          <Panel className="flex flex-col gap-4">
            <h3 className="font-display text-[24px]">Ranking that never gets stuck</h3>
            <ol className="flex flex-col gap-3">
              {LLM_CHAIN.map((p, i) => (
                <li key={p.name} className="flex items-start gap-3">
                  <Pill tone={i === LLM_CHAIN.length - 1 ? "good" : "plain"}>{p.name}</Pill>
                  <span className="pt-1 text-[14px] leading-relaxed text-[var(--ink-soft)]">{p.note}</span>
                </li>
              ))}
            </ol>
            <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
              A guard drops any pick that wasn&apos;t one of the candidates, so the AI can&apos;t make
              up a game.
            </p>
          </Panel>
        </div>
        <Panel className="flex flex-col gap-3">
          <h3 className="font-display text-[24px]">Never recommending a game you own</h3>
          <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
            Owned games are filtered out <em>before</em> ranking, so the AI never sees one. If fewer
            than three survive, retrieval runs once more with 100 candidates. Titles are compared
            loosely on purpose: owning <em>BioShock</em> also hides <em>BioShock Remastered</em>,
            and editions, accents, trademarks and punctuation are folded together.
          </p>
        </Panel>
      </DocSection>

      <DocSection id="data" title="Data model" intro="Postgres on Supabase, with row-level security on every user table.">
        <DataTable
          caption="Main tables"
          columns={["Table", "Holds"]}
          rows={[
            [<Code key="t">games</Code>, "The catalogue: title, description, genres, tags, release date, developer, scores, platforms and store links."],
            [<Code key="t">game_embeddings</Code>, "One vector per game and model, with a hash of the text it was made from."],
            [<Code key="t">platform_accounts</Code>, "Linked Steam and Xbox accounts."],
            [<Code key="t">owned_games</Code>, "Each player's library across platforms, the source for ownership filtering."],
            [<Code key="t">queries</Code>, "One row per search."],
            [<Code key="t">recommendations</Code>, "The ranked picks for each search, with their reasons."],
            [<Code key="t">recommendation_feedback</Code>, "One reaction per pick, read back as the player's taste profile."],
          ]}
        />
      </DocSection>

      <DocSection id="deploy" title="Where it runs" intro="Everything deploys from the main branch on GitHub.">
        <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
          {[
            { host: "Vercel", what: "Next.js web app", note: "Every PR gets a preview URL." },
            { host: "Render", what: "FastAPI service", note: "Health check at /api/health." },
            { host: "Supabase", what: "Postgres, pgvector, Auth", note: "Migrations in supabase/migrations." },
          ].map((h, i, all) => (
            <div key={h.host} className="flex flex-1 flex-col items-stretch gap-3 md:flex-row md:items-center">
              <Panel className="flex flex-1 flex-col gap-1 text-center">
                <span className="font-display text-[26px]">{h.host}</span>
                <span className="text-[15px] text-[var(--heading)]">{h.what}</span>
                <span className="text-[13px] text-[var(--ink-faint)]">{h.note}</span>
              </Panel>
              {i < all.length - 1 && (
                <span aria-hidden className="self-center font-display text-[28px] text-rose-600 md:rotate-0">
                  →
                </span>
              )}
            </div>
          ))}
        </div>
        <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
          Nothing secret is committed; each host holds its own environment variables. The embedding
          model runs inside the API, so there&apos;s no separate service to provision.
        </p>
      </DocSection>

      <DocSection
        id="fallbacks"
        title="Built to degrade gracefully"
        intro="Each outside dependency has a stand-in behind the same interface, so tests run offline and a missing key never breaks the app."
      >
        <DataTable
          caption="Fallbacks"
          columns={["When", "GameGPT uses", "Instead of"]}
          rows={[
            ["No model available, or EMBEDDING_STUB=1", "A deterministic hashed vector", "The local embedding model"],
            ["No AI key, or every provider fails", "A deterministic ranking with written reasons", "Gemini or Anthropic"],
            ["No Steam key", "The seeded demo library", "Steam's owned-games API"],
            ["No hosted API yet", "Sample data in the web app", "Live API calls"],
            ["Local development and CI", "A fixed dev user", "A verified Supabase sign-in"],
          ]}
        />
      </DocSection>

      <DocFooter slug="architecture" />
    </article>
  );
}
