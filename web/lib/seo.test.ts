// TM11-95: page metadata and schema.org JSON-LD for the public pages.

import { describe, expect, it } from "vitest";
import {
  SITE_URL,
  TEAM,
  docJsonLd,
  docMetadata,
  hubJsonLd,
  serializeJsonLd,
  siteJsonLd,
} from "./seo";

describe("docMetadata", () => {
  it("sets the title, canonical path and article link preview", () => {
    const m = docMetadata("/docs/runbook", "Runbook", "How to run it.");
    expect(m.title).toBe("Runbook · GameGPT docs");
    expect(m.alternates?.canonical).toBe("/docs/runbook");
    expect(m.openGraph).toMatchObject({ type: "article", url: "/docs/runbook", title: "Runbook · GameGPT docs" });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", description: "How to run it." });
  });
});

describe("JSON-LD", () => {
  it("describes the site and the web app, credited to the team", () => {
    const graph = siteJsonLd()["@graph"] as Record<string, unknown>[];
    expect(graph.map((n) => n["@type"])).toEqual(["WebSite", "WebApplication"]);
    const app = graph[1];
    expect(app.url).toBe(SITE_URL);
    expect((app.creator as { name: string }[]).map((c) => c.name)).toEqual([...TEAM]);
  });

  it("makes each doc a TechArticle in the site, with a two-step breadcrumb", () => {
    const graph = docJsonLd("/docs/models", "Models", "The models.")["@graph"] as Record<string, unknown>[];
    const [article, crumbs] = graph;
    expect(article).toMatchObject({
      "@type": "TechArticle",
      headline: "Models",
      url: `${SITE_URL}/docs/models`,
      isPartOf: { "@id": `${SITE_URL}/#website` },
    });
    expect(crumbs).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [
        { position: 1, name: "Docs", item: `${SITE_URL}/docs` },
        { position: 2, name: "Models", item: `${SITE_URL}/docs/models` },
      ],
    });
  });

  it("lists every doc on the hub, in order", () => {
    const hub = hubJsonLd([
      { slug: "a", title: "A" },
      { slug: "b", title: "B" },
    ]);
    expect(hub["@type"]).toBe("CollectionPage");
    expect((hub.mainEntity as { itemListElement: unknown[] }).itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "A", url: `${SITE_URL}/docs/a` },
      { "@type": "ListItem", position: 2, name: "B", url: `${SITE_URL}/docs/b` },
    ]);
  });

  it("escapes < so no value can close the script tag", () => {
    const out = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(JSON.parse(out).name).toBe("</script><script>alert(1)</script>");
  });
});

describe("link previews", () => {
  it("give every docs page the same 1200 × 630 preview image, with alt text", () => {
    const m = docMetadata("/docs/testing", "Testing", "Tests.");
    const og = (m.openGraph as { images: { url: string; width: number; height: number; alt: string }[] }).images[0];
    expect(og).toMatchObject({ url: "/og.png", width: 1200, height: 630 });
    expect(og.alt.length).toBeGreaterThan(20);
    expect((m.twitter as { images: unknown[] }).images).toEqual([og]);
  });
});
