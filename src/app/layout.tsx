import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { THEME_COOKIE } from "@/lib/prefs";
import "./globals.css";

export const metadata: Metadata = {
  title: "Orane Pulse",
  description: "Orane Pulse · Delivery Hub",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.png", apple: "/icon.png" },
};
export const viewport: Viewport = { themeColor: "#0073B1" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Paper White (e-ink) theme is a per-device choice (status bar); every module inherits it through the CSS tokens.
  const paper = (await cookies()).get(THEME_COOKIE)?.value === "paper";
  return (
    <html lang="en" data-theme={paper ? "paper" : undefined}>
      <body>
        {children}
        <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js')` }} />
      </body>
    </html>
  );
}
