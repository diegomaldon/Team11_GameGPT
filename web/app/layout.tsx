import type { Metadata, Viewport } from "next";
import { DM_Sans, DM_Serif_Display } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { JsonLd } from "@/components/JsonLd";
import { OG_IMAGE, SITE_DESCRIPTION, SITE_NAME, SITE_URL, siteJsonLd } from "@/lib/seo";

// TM11-142: DM Sans for UI and body text, DM Serif Display for headings.
const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const dmSerifDisplay = DM_Serif_Display({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-display",
  display: "swap",
});

// TM11-95: metadataBase makes the OG image, icons and canonical links absolute, so link
// previews (and the poster's QR codes) always point at production. The icon, apple-icon
// and favicon.ico files next to this layout are picked up by Next; the preview image is
// public/og.png, set explicitly because a page's own openGraph replaces this one.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "GameGPT — describe a vibe, get games",
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: "/",
    title: "GameGPT — describe a vibe, get games",
    description: SITE_DESCRIPTION,
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "GameGPT — describe a vibe, get games",
    description: SITE_DESCRIPTION,
    images: [OG_IMAGE],
  },
};

// REQ039: must run in a mobile browser with no install.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#050a18",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${dmSans.variable} ${dmSerifDisplay.variable}`}>
      <body>
        <JsonLd data={siteJsonLd()} />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
