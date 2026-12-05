import Link from "next/link";
import { DOCS, REPO_URL } from "@/components/docs/DocParts";
import { DocsNav } from "@/components/docs/DocsNav";

// TM11-95: the public project docs. Outside the (app) group on purpose, so no sign-in
// is needed: the Open House poster links here by QR code.
//
// On a phone the header is two rows (name and Try GameGPT, then the nav scrolling
// sideways) and scrolls away with the page; from md up it's one row and stays put.
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <a
        href="#doc-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[var(--accent)] focus:px-4 focus:py-2 focus:text-[var(--on-accent)]"
      >
        Skip to content
      </a>
      <header className="z-40 border-b border-[var(--border)] bg-[var(--bg)]/90 backdrop-blur md:sticky md:top-0">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 sm:gap-x-6 py-3 sm:px-8 sm:py-4">
          <Link href="/docs" className="font-display text-[22px] leading-none">
            GameGPT <span className="text-[15px] text-[var(--ink-faint)]">docs</span>
          </Link>
          <Link
            href="/"
            className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-2 text-[14px] font-semibold sm:px-4 text-[var(--on-accent)] hover:bg-[var(--accent-hover)] sm:order-last"
          >
            Try GameGPT
          </Link>
          <div className="w-full sm:w-auto sm:flex-1">
            <DocsNav docs={DOCS} />
          </div>
        </div>
      </header>
      <main id="doc-main" className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8 sm:pt-12">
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
