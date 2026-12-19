import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { THEME_COOKIE } from "@/lib/prefs";
import { IBM_Plex_Sans_Condensed, Literata } from "next/font/google";
import "./globals.css";
import { SearchableSelects } from "@/components/SearchableSelects";

// Paper White (Manas, 18 Dec): Nivi's paper look with Kindle-style reading type. Literata is self-hosted by next/font
// at build time; only Paper White uses it (Default keeps the system font).
const literata = Literata({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-literata", display: "swap" });
// Grids (Manas, 19 Dec): a narrower face, one point smaller, so more text fits in each cell. Used only by the grid CSS.
const gridFont = IBM_Plex_Sans_Condensed({ subsets: ["latin"], weight: ["400", "500", "600", "700"], style: ["normal", "italic"], variable: "--font-grid", display: "swap" });

export const metadata: Metadata = {
  title: "Orane Pulse",
  description: "Orane Pulse · Delivery Hub",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.png", apple: "/apple-touch-icon.png" },
};
export const viewport: Viewport = { themeColor: "#0073B1" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Paper White (e-ink) theme is a per-device choice (status bar); every module inherits it through the CSS tokens.
  const theme = (await cookies()).get(THEME_COOKIE)?.value;
  const paper = theme === "paper";
  return (
    <html lang="en" data-theme={paper ? "paper" : undefined} className={`${literata.variable} ${gridFont.variable}`}>
      <body>
        {children}
        <SearchableSelects />
        <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(function(e){console.warn('Pulse service worker not registered:',e)})` }} />
      </body>
    </html>
  );
}
