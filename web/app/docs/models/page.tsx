import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { docJsonLd, docMetadata } from "@/lib/seo";
import {
  Code,
  Contents,
  DataTable,
  Diagram,
  DocFooter,
  DocHero,
  DocSection,
  Panel,
  Pill,
  Steps,
} from "@/components/docs/DocParts";

// TM11-95: docs/MODELS.md (TM11-92) as a page.

const TITLE = "Models, as built";
const DESCRIPTION =
  "The CIS453 SysML and UML models reconciled with what Team 11 built, requirement by requirement.";

export const metadata: Metadata = docMetadata("/docs/models", TITLE, DESCRIPTION);

type Status = "Met" | "Re-scoped" | "Partly met";

const REQUIREMENTS: { id: string; name: string; built: string; status: Status }[] = [
  { id: "REQ001", name: "Account creation", built: "Email and password through Supabase Auth.", status: "Met" },
  { id: "REQ002", name: "Sign-in with a third party", built: "Google sign-in through Supabase OAuth.", status: "Met" },
  { id: "REQ003", name: "Disconnect platform accounts", built: "Clears the platform's games, then removes the link.", status: "Met" },
  { id: "REQ004", name: "Import Epic Games library", built: "Add games by hand or by CSV, for Epic and Xbox.", status: "Re-scoped" },
  { id: "REQ005", name: "Account deletion and data control", built: "Revoke the session, then delete every row in a cascade.", status: "Met" },
  { id: "REQ006", name: "Library refresh", built: "Refresh on the Library page: a Steam background job, an Xbox re-import.", status: "Met" },
  { id: "REQ007", name: "Automatic ownership filtering", built: "Owned games are removed before ranking, with a refill.", status: "Met" },
  { id: "REQ008", name: "Multi-platform availability", built: "Stores on each card; stores and Owned in the detail panel.", status: "Met" },
  { id: "REQ009", name: "View game details", built: "Description, genres, tags, platforms and scores.", status: "Met" },
  { id: "REQ010", name: "Link Steam account", built: "Steam OpenID link, then owned games with playtime.", status: "Met" },
  { id: "REQ011", name: "Natural-language search", built: "A query parser and hybrid retrieval over the catalogue.", status: "Met" },
  { id: "REQ012", name: "Purchase links", built: "Store links in the detail panel.", status: "Met" },
  { id: "REQ014", name: "Link Xbox account", built: "Link by Microsoft sign-in; import title history on request.", status: "Re-scoped" },
  { id: "REQ015", name: "Personalised recommendations", built: "Three ranked picks, each with a reason.", status: "Met" },
  { id: "REQ016", name: "Recommendation feedback", built: "Not interested, Already played, Add to wishlist, with a comment.", status: "Met" },
  { id: "REQ037", name: "View past recommendations", built: "History with paging, filters and Run again.", status: "Met" },
  { id: "REQ038", name: "Persistent preferences", built: "Library, history and feedback are stored; feedback tunes retrieval.", status: "Met" },
  { id: "REQ039", name: "No installation required", built: "A web app on Vercel, the API on Render.", status: "Met" },
  { id: "REQ040", name: "Timely results", built: "p95 3.3 s at 5 users; 1 request in 20 fails at 10 users.", status: "Partly met" },
  { id: "REQ041", name: "Transparent privacy policy", built: "No third-party sharing; the policy isn't shown at registration.", status: "Partly met" },
];

const TONE = { Met: "good", "Re-scoped": "warn", "Partly met": "bad" } as const;

// The status stereotypes the model scripts draw with (scripts/models/svglib.py). The
// diagrams use the CIS453 Visual Paradigm style, so status is a keyword, not a colour.
const LEGEND = [
  { keyword: "no keyword", label: "As designed in CIS453" },
  { keyword: "«changed»", label: "Built, but changed or re-scoped" },
  { keyword: "«new»", label: "Added during the build" },
  { keyword: "«partial»", label: "Partly built" },
  { keyword: "«replaced»", label: "In CIS453, not built as one element" },
];

export default function ModelsPage() {
  const count = (s: Status) => REQUIREMENTS.filter((r) => r.status === s).length;
  return (
    <article>
      <JsonLd data={docJsonLd("/docs/models", TITLE, DESCRIPTION)} />
      <DocHero
        slug="models"
        title="The models, as built"
        lede="In CIS453 we designed GameGPT in SysML and UML: a use case diagram, a structure diagram and 20 requirement cards. At the end of CIS454 we checked every one against the code and redrew the diagrams to match what shipped."
        stats={[
          { value: String(REQUIREMENTS.length), label: "requirements checked against the code" },
          { value: String(count("Met")), label: "met as designed" },
          { value: String(count("Re-scoped")), label: "re-scoped, with the reason recorded" },
          { value: String(count("Partly met")), label: "partly met, with the gap named" },
        ]}
      />
      <Contents
        items={[
          { id: "requirements", label: "Requirements" },
          { id: "rescoped", label: "Re-scoped" },
          { id: "use-case", label: "Use cases" },
          { id: "structure", label: "Structure" },
          { id: "sequence", label: "Recommendation sequence" },
          { id: "originals", label: "CIS453 originals" },
        ]}
      />

      <DocSection
        id="requirements"
        title="Every requirement, checked"
        intro="The REQ numbers match the Jira labels and the final report's traceability table."
      >
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {REQUIREMENTS.map((r) => (
            <li key={r.id}>
              <Panel tone={TONE[r.status]} className="flex h-full flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[13px] text-[var(--ink-faint)]">{r.id}</span>
                  <Pill tone={TONE[r.status]}>{r.status}</Pill>
                </div>
                <h3 className="text-[17px] font-semibold text-[var(--heading)]">{r.name}</h3>
                <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">{r.built}</p>
              </Panel>
            </li>
          ))}
        </ul>
        <Panel className="flex flex-col gap-2 text-[14px] leading-relaxed text-[var(--ink-soft)]">
          <p>
            <strong className="text-[var(--heading)]">REQ041:</strong> the privacy policy and consent
            screen from Sprint 2 is a static prototype that the registration page doesn&apos;t link
            yet. The data-handling half is met: row-level security on every user table, verified
            sign-ins on the API, and user data sent only to the documented model and metadata providers.
          </p>
          <p>
            <strong className="text-[var(--heading)]">REQ040:</strong> the goal is under 10 seconds.
            At 10 concurrent users the hosted database ran out of connections; that&apos;s tracked as
            TM11-182.
          </p>
        </Panel>
      </DocSection>

      <DocSection
        id="rescoped"
        title="Two requirements we re-scoped, and why"
        intro="Both came down to what the platforms actually let an app like ours do."
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel tone="warn" className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <Pill tone="warn">REQ004</Pill>
              <h3 className="font-display text-[24px]">Import Epic Games library</h3>
            </div>
            <p className="text-[14px] italic text-[var(--ink-faint)]">
              CIS453: &ldquo;Users shall be able to add their Epic Games library by manually entering
              game titles or uploading a list of owned games.&rdquo;
            </p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              <strong className="text-[var(--heading)]">As built:</strong> add one game by searching
              the catalogue, or preview and commit a CSV of titles, for any platform without a
              library API: today Epic and Xbox.
            </p>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-relaxed text-[var(--ink-soft)]">
              <li>Epic has no public library API, so manual entry was always the only path for it.</li>
              <li>
                Only catalogue games can be added. Ownership filtering matches on the game, so a
                free-typed title could never hide a recommendation, which is the reason to import at all.
              </li>
              <li>Steam is left out because it has its own import.</li>
            </ul>
          </Panel>
          <Panel tone="warn" className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <Pill tone="warn">REQ014</Pill>
              <h3 className="font-display text-[24px]">Link Xbox account</h3>
            </div>
            <p className="text-[14px] italic text-[var(--ink-faint)]">
              CIS453: &ldquo;Users shall be able to connect their Microsoft/Xbox account so that their
              full library of owned games is automatically imported.&rdquo;
            </p>
            <p className="text-[15px] leading-relaxed text-[var(--ink-soft)]">
              <strong className="text-[var(--heading)]">As built:</strong> link with Microsoft sign-in,
              then import the account&apos;s title history, the games it has played, whenever the player
              asks.
            </p>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-[14px] leading-relaxed text-[var(--ink-soft)]">
              <li>
                Microsoft has no owned-games API for an app like ours; title history is the closest
                list we can read.
              </li>
              <li>No token is stored, so each import signs in again instead of syncing in the background.</li>
              <li>A third-party service (OpenXBL) was rejected, since it would hold players&apos; Xbox sessions.</li>
            </ul>
          </Panel>
        </div>
      </DocSection>

      <DocSection
        id="use-case"
        title="Use cases, as built"
        intro={
          <div className="flex flex-col gap-4">
            <p>
              The diagrams are drawn in the CIS453 Visual Paradigm style, so they sit next to
              the originals below. A stereotype on each element says how it changed:
            </p>
            <ul className="flex flex-wrap gap-x-6 gap-y-2">
              {LEGEND.map((l) => (
                <li key={l.label} className="flex items-center gap-2 text-[14px]">
                  <span className="font-semibold text-[var(--heading)]">{l.keyword}</span>
                  {l.label}
                </li>
              ))}
            </ul>
          </div>
        }
      >
        <Diagram
          src="/docs/models/use-case-as-built.svg"
          alt="Use case diagram as built: the player, Supabase, Steam, Microsoft and the LLM providers as actors around GameGPT's use cases"
          caption="Supabase, Steam, Microsoft and the LLM providers are drawn as actors, since the system calls each one."
        />
        <div className="grid gap-4 md:grid-cols-3">
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Added</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              Import Xbox Title History, and Filter &amp; Re-run Past Searches.
            </p>
          </Panel>
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Changed</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              Purchase links became part of View Game Details, and game details can also be opened
              from past recommendations.
            </p>
          </Panel>
          <Panel>
            <h3 className="mb-2 text-[16px] font-semibold text-[var(--heading)]">Moved to a note</h3>
            <p className="text-[14px] leading-relaxed text-[var(--ink-soft)]">
              Results in under 10 s, secure data handling and the like are quality requirements, not
              things a player does, so they&apos;re listed with their status instead.
            </p>
          </Panel>
        </div>
      </DocSection>

      <DocSection
        id="structure"
        title="Structure, as built"
        intro="Each block in the CIS453 structure diagram is one class in the code, under the same name, so the design traces straight to the source."
      >
        <Diagram
          src="/docs/models/structure-as-built.svg"
          alt="Block definition diagram as built: the API services, the web package, infrastructure and the core domain tables"
          caption="The service blocks, the new web package for the Next.js route handlers, and the database tables."
        />
        <DataTable
          caption="CIS453 blocks and what they became"
          columns={["CIS453 block", "As built"]}
          rows={[
            ["RAGPipeline", "As designed, with query parsing, hybrid retrieval and an ownership refill added."],
            ["EmbeddingService", <>As designed: a local <Code>all-MiniLM-L6-v2</Code> model, 384 dimensions.</>],
            ["VectorStore", "Top-k search over game embeddings with an HNSW index."],
            ["LLMService", "Gemini, then Anthropic, then a deterministic ranking, with a guard against picks that weren't candidates."],
            ["DeduplicationService", "As designed, plus the platforms each game is owned on, for the Owned badges."],
            ["LibrarySyncService", "Steam, as a background job the player starts. Xbox, Epic and CSV moved to their own import services."],
            ["AuthService", "Supabase Auth in the web app, and a token verifier on every API call."],
            ["SupabaseDB", "Postgres with pgvector and row-level security."],
          ]}
        />
        <p className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
          Added during the build: QueryParser, HybridRetriever, FeedbackWeighting, ResponseCache,
          QueryHistory, TokenVerifier, SemanticSearchService, SteamClient, TitleMatcher and the
          manual, CSV and Xbox import services.
        </p>
      </DocSection>

      <DocSection
        id="sequence"
        title="What happens when you search"
        intro="New in the as-built models: the sequence for one recommendation, in order."
      >
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Diagram
            src="/docs/models/recommend-sequence.svg"
            alt="Sequence diagram of one recommendation request, from Discover through each pipeline stage"
            caption="Each [stage] in the diagram is timed in the response's Server-Timing header."
          />
          <Steps
            steps={[
              { title: "Request", body: "Discover sends the query with the player's sign-in token. The API verifies it, or answers 401." },
              { title: "Reads in parallel", body: "The library fingerprint and the feedback profile load together. Both fail soft." },
              { title: "Cache", body: "The same player, query, library and feedback within 10 minutes gets the saved answer straight away." },
              {
                title: "Parse, embed, retrieve, filter, rank",
                body: "Genres, moods, platforms and named games are read from the words; the query becomes a 384-number vector; two searches are merged and scored; owned games are dropped; the AI picks three, inside 7.5 seconds, or a fallback does.",
              },
              { title: "Response", body: "Three picks come back, and are cached unless ranking had to fall back." },
              { title: "History", body: "After the response, the search and its picks are saved for the History page." },
            ]}
          />
        </div>
      </DocSection>

      <DocSection
        id="originals"
        title="Where we started: the CIS453 models"
        intro="Exported from Visual Paradigm, for comparison with the as-built versions above."
      >
        <div className="grid gap-6 md:grid-cols-3">
          <Diagram src="/docs/models/cis453/use-case.png" alt="CIS453 use case diagram" caption="Use cases." />
          <Diagram src="/docs/models/cis453/structure.png" alt="CIS453 SysML structure diagram" caption="SysML structure." />
          <Diagram src="/docs/models/cis453/requirements.png" alt="CIS453 requirement cards" caption="Requirement cards." />
        </div>
      </DocSection>

      <DocFooter slug="models" />
    </article>
  );
}
