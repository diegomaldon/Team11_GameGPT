import { serializeJsonLd } from "@/lib/seo";

/** schema.org structured data for search engines and link previews (TM11-95). */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // The data is built in lib/seo.ts from fixed strings, and serializeJsonLd escapes `<`.
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
