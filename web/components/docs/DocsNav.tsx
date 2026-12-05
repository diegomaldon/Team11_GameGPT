"use client";

// TM11-95: the docs nav. A client component only so it can mark the current page
// (aria-current) from the URL. On a phone it's one row that scrolls sideways, so the
// header stays two lines tall instead of wrapping into five.

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavDoc = { slug: string; title: string };

export function DocsNav({ docs }: { docs: readonly NavDoc[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Docs"
      className="-mx-5 flex gap-1 overflow-x-auto whitespace-nowrap px-5 [scrollbar-width:none] sm:mx-0 sm:flex-1 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
    >
      {docs.map((d) => {
        const href = `/docs/${d.slug}`;
        const current = pathname === href;
        return (
          <Link
            key={d.slug}
            href={href}
            aria-current={current ? "page" : undefined}
            className={
              current
                ? "shrink-0 rounded-full bg-[var(--raised-2)] px-3 py-2 text-[14px] font-semibold text-[var(--heading)]"
                : "shrink-0 rounded-full px-3 py-2 text-[14px] text-[var(--ink-soft)] transition-colors hover:bg-[var(--raised)] hover:text-[var(--heading)]"
            }
          >
            {d.title}
          </Link>
        );
      })}
    </nav>
  );
}
