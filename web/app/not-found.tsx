import type { Metadata } from "next";
import Link from "next/link";
import { DOCS } from "@/components/docs/DocParts";

// TM11-95: any URL with no page, including a mistyped /docs link from the poster.
// Served with a 404 status. Public, like the docs: it never asks anyone to sign in.

export const metadata: Metadata = {
  title: "Page not found · GameGPT",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-8 px-5 py-16 sm:px-8">
      <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[var(--label)]">Error 404</p>
      <h1 className="font-display text-[44px] leading-[1.05] sm:text-[64px]">This page doesn&apos;t exist</h1>
      <p className="max-w-xl text-[17px] leading-relaxed text-[var(--ink-soft)]">
        The link may be mistyped, or the page has moved. Try one of these instead.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/"
          className="inline-flex h-12 items-center rounded-full bg-[var(--accent)] px-6 text-[15px] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
        >
          Discover games
        </Link>
        <Link
          href="/docs"
          className="inline-flex h-12 items-center rounded-full border border-[var(--border-strong)] px-6 text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--raised-2)]"
        >
          Project docs
        </Link>
      </div>
      <nav aria-label="Docs pages" className="border-t border-[var(--border)] pt-6">
        <ul className="flex flex-wrap gap-2">
          {DOCS.map((d) => (
            <li key={d.slug}>
              <Link
                href={`/docs/${d.slug}`}
                className="inline-flex rounded-full border border-[var(--border)] px-4 py-2 text-[14px] text-[var(--ink-soft)] hover:bg-[var(--raised)] hover:text-[var(--heading)]"
              >
                {d.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
