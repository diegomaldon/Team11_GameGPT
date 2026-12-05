// TM11-95: the public docs pages the Open House poster links to by QR code. Each page is
// a static server component, so rendering it to HTML is the whole behaviour under test.

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DOCS, REPO_URL, docBySlug } from "@/components/docs/DocParts";
import NotFound from "../not-found";

// The nav marks the current page from the URL.
const nav = vi.hoisted(() => ({ pathname: "/docs/testing" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
import DocsLayout from "./layout";
import DocsHome from "./page";
import ArchitecturePage from "./architecture/page";
import ModelsPage from "./models/page";
import RetrospectivePage from "./retrospective/page";
import RunbookPage from "./runbook/page";
import TestingPage from "./testing/page";

const WEB = join(__dirname, "..", "..");
const REPO = join(WEB, "..");

const PAGES = {
  architecture: ArchitecturePage,
  models: ModelsPage,
  testing: TestingPage,
  runbook: RunbookPage,
  retrospective: RetrospectivePage,
} as const;

function html(el: React.ReactElement) {
  return renderToStaticMarkup(el);
}

function attrs(markup: string, name: "href" | "src") {
  return [...markup.matchAll(new RegExp(`${name}="([^"]+)"`, "g"))].map((m) => m[1]);
}

describe("the docs hub", () => {
  it("links every published doc, in nav order", () => {
    const out = html(<DocsHome />);
    const links = attrs(out, "href").filter((h) => h.startsWith("/docs/"));
    expect(links).toEqual(DOCS.map((d) => `/docs/${d.slug}`));
  });

  it("is wrapped in a layout with the nav, a way back to the app and the source link", () => {
    const out = html(<DocsLayout><p>child</p></DocsLayout>);
    for (const d of DOCS) {
      expect(out).toContain(`href="/docs/${d.slug}"`);
    }
    expect(out).toContain('href="/"');
    expect(out).toContain(`href="${REPO_URL}"`);
    expect(out).toContain("<p>child</p>");
    expect(out).toContain('id="doc-main"');
  });
});

describe("the docs nav", () => {
  it("marks only the current page", () => {
    nav.pathname = "/docs/testing";
    const out = html(<DocsLayout><p /></DocsLayout>);
    expect(out.match(/aria-current="page"/g)).toHaveLength(1);
    expect(out).toMatch(/<a[^>]*aria-current="page"[^>]*>Testing</);
  });

  it("marks nothing on the hub", () => {
    nav.pathname = "/docs";
    expect(html(<DocsLayout><p /></DocsLayout>)).not.toContain("aria-current");
  });
});

describe("the 404 page", () => {
  const out = html(<NotFound />);

  it("says the page doesn't exist and offers the app and every doc", () => {
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(out).toContain("This page doesn&#x27;t exist");
    expect(out).toContain('href="/"');
    expect(out).toContain('href="/docs"');
    for (const d of DOCS) expect(out).toContain(`href="/docs/${d.slug}"`);
  });
});

describe.each(DOCS.map((d) => d.slug))("the %s page", (slug) => {
  const Page = PAGES[slug];
  const out = html(<Page />);

  it("has one h1 and names its source file", () => {
    expect(out.match(/<h1/g)).toHaveLength(1);
    expect(out).toContain(`${REPO_URL}/blob/main/${docBySlug(slug).source}`);
  });

  it("only links to docs pages that exist", () => {
    for (const href of attrs(out, "href").filter((h) => h.startsWith("/docs"))) {
      if (href === "/docs") continue;
      if (href.startsWith("/docs/models/")) continue; // a diagram file, checked below
      expect(Object.keys(PAGES)).toContain(href.replace("/docs/", ""));
    }
  });

  it("only links to sections that exist on the page", () => {
    for (const href of attrs(out, "href").filter((h) => h.startsWith("#"))) {
      expect(out).toContain(`id="${href.slice(1)}"`);
    }
  });

  it("only shows images that are in public/", () => {
    for (const src of attrs(out, "src")) {
      expect(existsSync(join(WEB, "public", src))).toBe(true);
    }
  });

  it("source file exists in the repo", () => {
    expect(existsSync(join(REPO, docBySlug(slug).source))).toBe(true);
  });

  it("carries parseable TechArticle JSON-LD for its own URL", () => {
    const [json] = [...out.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => m[1]);
    const graph = JSON.parse(json)["@graph"];
    expect(graph[0]["@type"]).toBe("TechArticle");
    expect(graph[0].url).toBe(`https://team11-gamegpt.vercel.app/docs/${slug}`);
  });
});

describe("page details", () => {
  it("models: one card per requirement, with the counts in the hero adding up", () => {
    const out = html(<ModelsPage />);
    const ids = [...new Set(out.match(/REQ0\d\d/g))];
    expect(ids).toHaveLength(20);
    expect(out).toMatch(/>16<.*met as designed/s);
    expect(out).toMatch(/>2<.*re-scoped/s);
  });

  it("retrospective: the hero total and average match the velocity table", () => {
    const out = html(<RetrospectivePage />);
    expect(out).toContain(">313<");
    expect(out).toContain(">26.1<");
  });

  it("the footer offers previous and next pages", () => {
    const first = html(<ArchitecturePage />);
    expect(first).toContain('href="/docs"');
    expect(first).toContain('href="/docs/models"');
    const last = html(<RetrospectivePage />);
    expect(last).toContain('href="/docs/runbook"');
  });
});

describe("the diagram copies in public/", () => {
  // The SVGs and PNGs are drawn into docs/models by scripts/models; public/ holds copies so
  // Next can serve them. Regenerating a diagram without recopying it fails here.
  const files = [
    "models/use-case-as-built.svg",
    "models/structure-as-built.svg",
    "models/recommend-sequence.svg",
    "models/cis453/use-case.png",
    "models/cis453/structure.png",
    "models/cis453/requirements.png",
  ];
  it.each(files)("%s matches docs/", (f) => {
    expect(readFileSync(join(WEB, "public", "docs", f))).toEqual(readFileSync(join(REPO, "docs", f)));
  });
});
