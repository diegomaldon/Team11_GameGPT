import type { Metadata } from "next";
import Link from "next/link";
import { DOCS } from "@/components/docs/DocParts";
import { JsonLd } from "@/components/JsonLd";
import { OG_IMAGE, hubJsonLd } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Docs · GameGPT",
  description: "How GameGPT was designed, built, tested and run.",
  alternates: { canonical: "/docs" },
  openGraph: {
    type: "website",
    url: "/docs",
    siteName: "GameGPT",
    title: "How GameGPT was built",
    description: "How GameGPT was designed, built, tested and run.",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "How GameGPT was built",
    description: "How GameGPT was designed, built, tested and run.",
    images: [OG_IMAGE],
  },
};

export default function DocsHome() {
  return (
    <div className="flex flex-col gap-12">
      <JsonLd data={hubJsonLd(DOCS)} />
      <header className="flex flex-col gap-5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[var(--label)]">
          CIS454 · Team 11 · Fall 2026
        </p>
        <h1 className="font-display text-[44px] leading-[1.05] sm:text-[60px]">How GameGPT was built</h1>
        <p className="max-w-3xl text-[18px] leading-relaxed text-[var(--ink-soft)]">
          GameGPT recommends games you don&apos;t own yet from a plain-words description. These
          pages cover how it&apos;s put together, how the design changed from CIS453, how it&apos;s
          tested and run, and what 13 sprints taught us.
        </p>
      </header>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {DOCS.map((d, i) => (
          <li key={d.slug}>
            <Link
              href={`/docs/${d.slug}`}
              className="group flex h-full flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--raised)]"
            >
              <span className="font-display text-[28px] text-rose-600">{String(i + 1).padStart(2, "0")}</span>
              <span className="font-display text-[26px]">{d.title}</span>
              <span className="text-[15px] leading-relaxed text-[var(--ink-soft)]">{d.blurb}</span>
              <span className="mt-auto pt-2 text-[14px] font-semibold text-[var(--heading)] group-hover:underline">
                Read →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
