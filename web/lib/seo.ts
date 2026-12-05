// TM11-95: page metadata and schema.org JSON-LD for the public pages (the app's home and
// the /docs pages the Open House poster links to). One place for the site URL, so links
// in previews and structured data always point at production.

import type { Metadata } from "next";

export const SITE_URL = "https://team11-gamegpt.vercel.app";
export const SITE_NAME = "GameGPT";
export const SITE_DESCRIPTION =
  "Describe a vibe in plain words and get three games you don't own yet, each with a reason and where to buy it.";

export const TEAM = ["Diego Maldonado", "Fred Joseph", "Maceo Morgan", "Noah Merhai"] as const;

type Json = Record<string, unknown>;

/** The link-preview image (public/og.png), for every page's Open Graph and Twitter card. */
export const OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "GameGPT: describe a vibe and get three games you don't own yet. A search for a cozy farming game to play with friends, with ranked picks.",
};

/** Metadata for one docs page: title, description, canonical URL and link previews. */
export function docMetadata(path: string, title: string, description: string): Metadata {
  const fullTitle = `${title} · GameGPT docs`;
  return {
    title: fullTitle,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "article",
      url: path,
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [OG_IMAGE] },
  };
}

const authors = TEAM.map((name) => ({ "@type": "Person", name }));

/** The site itself and the app it hosts, for the root layout. */
export function siteJsonLd(): Json {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "WebApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_NAME,
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        applicationCategory: "EntertainmentApplication",
        operatingSystem: "Any (web browser)",
        browserRequirements: "Requires JavaScript",
        isAccessibleForFree: true,
        creator: authors,
      },
    ],
  };
}

const breadcrumb = (items: { name: string; path: string }[]) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map((it, i) => ({
    "@type": "ListItem",
    position: i + 1,
    name: it.name,
    item: `${SITE_URL}${it.path}`,
  })),
});

/** One docs page: a technical article in the docs, with its breadcrumb. */
export function docJsonLd(path: string, title: string, description: string): Json {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        "@id": `${SITE_URL}${path}#article`,
        headline: title,
        description,
        url: `${SITE_URL}${path}`,
        inLanguage: "en",
        author: authors,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#app` },
      },
      breadcrumb([
        { name: "Docs", path: "/docs" },
        { name: title, path },
      ]),
    ],
  };
}

/** The docs hub: a collection page listing every doc. */
export function hubJsonLd(docs: readonly { slug: string; title: string }[]): Json {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${SITE_URL}/docs#page`,
    name: "GameGPT docs",
    url: `${SITE_URL}/docs`,
    isPartOf: { "@id": `${SITE_URL}/#website` },
    mainEntity: {
      "@type": "ItemList",
      itemListElement: docs.map((d, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: d.title,
        url: `${SITE_URL}/docs/${d.slug}`,
      })),
    },
  };
}

/**
 * The JSON for a <script type="application/ld+json">. `<` is escaped so no string in the
 * data can close the script tag early.
 */
export function serializeJsonLd(data: Json): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
