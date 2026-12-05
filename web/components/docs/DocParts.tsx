// TM11-95: building blocks for the public project docs at /docs/*. Each docs page is
// written by hand from its docs/*.md source and laid out with these, in the Deep Blue
// Spotlight theme (tokens in app/globals.css). Server components only: no state, so the
// pages prerender as static HTML.

import Link from "next/link";

// Not the one in components/ui: that module is "use client", and a server component
// can't call a function imported from it.
function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export const REPO_URL = "https://github.com/diegomaldon/Team11_GameGPT";

/** The five documents the site publishes, in the order the nav and the hub show them. */
export const DOCS = [
  {
    slug: "architecture",
    title: "Architecture",
    source: "docs/ARCHITECTURE.md",
    blurb: "How a query becomes three picks: the services, the data model and where it runs.",
  },
  {
    slug: "models",
    title: "Models",
    source: "docs/MODELS.md",
    blurb: "The CIS453 SysML and UML models reconciled with what we built, requirement by requirement.",
  },
  {
    slug: "testing",
    title: "Testing",
    source: "docs/TESTING.md",
    blurb: "The test suites, what CI runs on every change and the coverage gate.",
  },
  {
    slug: "runbook",
    title: "Runbook",
    source: "docs/RUNBOOK.md",
    blurb: "Setting it up, deploying, rolling back and resetting the demo account.",
  },
  {
    slug: "retrospective",
    title: "Retrospective",
    source: "docs/RETROSPECTIVE.md",
    blurb: "Velocity across 13 sprints, how well our estimates held, and what we would change.",
  },
] as const;

export type DocSlug = (typeof DOCS)[number]["slug"];

export function docBySlug(slug: DocSlug) {
  return DOCS.find((d) => d.slug === slug)!;
}

/** Top of every docs page: eyebrow, serif title, a lede and optional headline numbers. */
export function DocHero({
  slug,
  title,
  lede,
  stats,
}: {
  slug: DocSlug;
  title: string;
  lede: string;
  stats?: { value: string; label: string }[];
}) {
  const doc = docBySlug(slug);
  return (
    <header className="flex flex-col gap-6 border-b border-[var(--border)] pb-12">
      <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[var(--label)]">
        GameGPT docs · {doc.title}
      </p>
      <h1 className="font-display text-[36px] leading-[1.05] sm:text-[56px]">{title}</h1>
      <p className="max-w-3xl text-[17px] leading-relaxed text-[var(--ink-soft)] sm:text-[19px]">
        {lede}
      </p>
      {stats && (
        <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          {stats.map((s) => (
            <div
              key={s.label}
              className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
            >
              <dt className="sr-only">{s.label}</dt>
              <dd className="flex flex-col gap-1">
                <span className="font-display text-[28px] leading-none text-emerald-700 sm:text-[34px]">
                  {s.value}
                </span>
                <span className="text-[13px] leading-snug text-[var(--ink-faint)]">{s.label}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </header>
  );
}

/** A titled section with an anchor, so the contents strip can link to it. */
export function DocSection({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-6 py-12">
      <div className="flex flex-col gap-3">
        <h2 className="font-display text-[30px] leading-tight sm:text-[36px]">{title}</h2>
        {intro && (
          <div className="max-w-3xl text-[16px] leading-relaxed text-[var(--ink-soft)]">{intro}</div>
        )}
      </div>
      {children}
    </section>
  );
}

/** "On this page" links under the hero. */
export function Contents({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" className="flex flex-wrap gap-2 pt-8">
      {items.map((it) => (
        <a
          key={it.id}
          href={`#${it.id}`}
          className="rounded-full border border-[var(--border-strong)] px-4 py-2 text-[13px] text-[var(--ink-soft)] transition-colors hover:bg-[var(--raised-2)] hover:text-[var(--heading)]"
        >
          {it.label}
        </a>
      ))}
    </nav>
  );
}

/** A navy card. `tone` tints the border for status-coloured groups. */
export function Panel({
  children,
  className,
  tone = "plain",
}: {
  children: React.ReactNode;
  className?: string;
  tone?: "plain" | "good" | "warn" | "bad";
}) {
  const tones = {
    plain: "border-[var(--border)]",
    good: "border-emerald-200",
    warn: "border-amber-500/40",
    bad: "border-rose-300",
  };
  return (
    <div
      className={cx(
        "min-w-0 rounded-2xl border bg-[var(--surface)] p-5 sm:p-6",
        tones[tone],
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A small rounded label: status, stage or tag. */
export function Pill({
  children,
  tone = "plain",
}: {
  children: React.ReactNode;
  tone?: "plain" | "good" | "warn" | "bad";
}) {
  const tones = {
    plain: "border-[var(--border-strong)] text-[var(--ink-soft)]",
    good: "border-emerald-200 bg-emerald-50 text-emerald-700",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-500",
    bad: "border-rose-300 bg-rose-50 text-rose-700",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full border px-3 py-1 text-[12px] font-semibold",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

/** A diagram on a white board (the SVGs are drawn on white), opening full size on click. */
export function Diagram({ src, alt, caption }: { src: string; alt: string; caption: React.ReactNode }) {
  return (
    <figure className="flex min-w-0 flex-col gap-3">
      <a
        href={src}
        className="block overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-white p-3 transition-shadow hover:shadow-lift"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, no optimisation needed */}
        <img src={src} alt={alt} className="h-auto w-full" loading="lazy" />
      </a>
      <figcaption className="text-[14px] leading-relaxed text-[var(--ink-faint)]">
        {caption} <span className="text-[var(--ink-soft)]">Select it to open full size.</span>
      </figcaption>
    </figure>
  );
}

/** A plain data table that scrolls sideways on a phone instead of squashing. */
export function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="min-w-0 max-w-full overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full min-w-[640px] border-collapse text-left text-[14px]">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-[var(--raised)] text-[12px] uppercase tracking-[0.12em] text-[var(--label)]">
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col" className="px-4 py-3 font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-[var(--border)] align-top">
              {row.map((cell, j) => (
                <td key={j} className="px-4 py-3 leading-relaxed text-[var(--ink-soft)]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Inline code, in the app's mono style. */
export function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md bg-[var(--raised-2)] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--heading)]">
      {children}
    </code>
  );
}

/** A shell block for commands, one line each. */
export function Shell({ lines, label }: { lines: string[]; label: string }) {
  return (
    <pre
      aria-label={label}
      className="min-w-0 max-w-full overflow-x-auto rounded-2xl border border-[var(--border)] bg-[#030713] p-4 font-mono sm:p-5 text-[13px] leading-relaxed text-[var(--ink-soft)]"
    >
      {lines.map((l, i) => (
        <span key={i} className={cx("block", l.startsWith("#") && "text-[var(--ink-faint)]")}>
          {l}
        </span>
      ))}
    </pre>
  );
}

/** A numbered sequence of steps, joined by a rule on the left. */
export function Steps({ steps }: { steps: { title: string; body: React.ReactNode }[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex gap-5 pb-8 last:pb-0">
          {i < steps.length - 1 && (
            <span aria-hidden className="absolute left-[19px] top-11 h-[calc(100%-2.75rem)] w-px bg-[var(--border-strong)]" />
          )}
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-display text-[18px] text-[var(--on-accent)]">
            {i + 1}
          </span>
          <div className="flex min-w-0 flex-col gap-1 pt-1.5">
            <h3 className="text-[17px] font-semibold text-[var(--heading)]">{s.title}</h3>
            <div className="text-[15px] leading-relaxed text-[var(--ink-soft)]">{s.body}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Previous / next links at the bottom of each page, plus where the content comes from. */
export function DocFooter({ slug }: { slug: DocSlug }) {
  const i = DOCS.findIndex((d) => d.slug === slug);
  const prev = DOCS[i - 1];
  const next = DOCS[i + 1];
  const doc = DOCS[i];
  return (
    <footer className="mt-8 flex flex-col gap-6 border-t border-[var(--border)] pt-10">
      <div className="flex flex-wrap justify-between gap-4">
        {prev ? (
          <Link href={`/docs/${prev.slug}`} className="text-[15px] text-[var(--ink-soft)] hover:text-[var(--heading)]">
            ← {prev.title}
          </Link>
        ) : (
          <Link href="/docs" className="text-[15px] text-[var(--ink-soft)] hover:text-[var(--heading)]">
            ← All docs
          </Link>
        )}
        {next && (
          <Link href={`/docs/${next.slug}`} className="text-[15px] text-[var(--ink-soft)] hover:text-[var(--heading)]">
            {next.title} →
          </Link>
        )}
      </div>
      <p className="text-[13px] text-[var(--ink-faint)]">
        From <a className="underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--heading)]" href={`${REPO_URL}/blob/main/${doc.source}`}>{doc.source}</a> in the
        project repository, which has every detail and file path.
      </p>
    </footer>
  );
}
