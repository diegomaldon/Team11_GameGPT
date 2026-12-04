import Link from "next/link";
import { DOCS, REPO_URL } from "@/components/docs/DocParts";

// TM11-95: the public project docs. Outside the (app) group on purpose, so no sign-in
// is needed: the Open House poster links here by QR code.
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <a
        href="#doc-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[var(--accent)] focus:px-4 focus:py-2 focus:text-[var(--on-accent)]"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 sm:px-8">
          <Link href="/docs" className="font-display text-[22px] leading-none">
            GameGPT <span className="text-[15px] text-[var(--ink-faint)]">docs</span>
          </Link>
          <nav aria-label="Docs" className="flex flex-1 flex-wrap gap-1">
            {DOCS.map((d) => (
              <Link
                key={d.slug}
                href={`/docs/${d.slug}`}
                className="rounded-full px-3 py-2 text-[14px] text-[var(--ink-soft)] transition-colors hover:bg-[var(--raised)] hover:text-[var(--heading)]"
              >
                {d.title}
              </Link>
            ))}
          </nav>
          <Link
            href="/"
            className="rounded-full bg-[var(--accent)] px-4 py-2 text-[14px] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
          >
            Try GameGPT
          </Link>
        </div>
      </header>
      <main id="doc-main" className="mx-auto max-w-6xl px-5 pb-20 pt-12 sm:px-8">
        {children}
      </main>
      <footer className="border-t border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-5 py-8 text-[13px] text-[var(--ink-faint)] sm:px-8">
          <span>CIS454 · Team 11 · Diego Maldonado, Fred Joseph, Maceo Morgan, Noah Merhai</span>
          <a href={REPO_URL} className="hover:text-[var(--heading)]">
            Source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
