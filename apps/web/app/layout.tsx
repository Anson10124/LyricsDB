import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Outfit, Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { MotionProvider } from "@/components/motion-provider";
import { ArtworkFlightLayer } from "@/components/artwork-flight-layer";

// The site's one typeface: Allo (OFL-1.1). The full variable font, so the
// roundness axis ("ROND") can be animated, not only the weight
const allo = localFont({
  src: "../node_modules/allo-font/fonts/webfonts/AlloVariable.woff2",
  variable: "--font-allo",
  weight: "100 900",
  display: "swap",
});

// The embeddable player keeps its own look (Outfit, with Inter for lyrics),
// since other sites and the browser extension frame it. Not preloaded: only
// that route uses them
const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
  preload: false,
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  preload: false,
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
  // Only code blocks use it, so it shouldn't compete with the page's own fonts
  preload: false,
});

export const metadata: Metadata = {
  title: "LyricsDB",
  description: "A massive database of word-synced lyrics",
  icons: {
    // The site is dark only, so the light mark is used everywhere
    icon: "/favicon-light.svg",
    apple: "/logo-light.png",
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={cn(
        "dark font-sans",
        allo.variable,
        outfit.variable,
        inter.variable,
        geistMono.variable,
      )}
      suppressHydrationWarning
    >
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          forcedTheme="dark"
          defaultTheme="dark"
          enableSystem={false}
          disableTransitionOnChange
        >
          <MotionProvider>
            {children}
            <ArtworkFlightLayer />
          </MotionProvider>
          <Toaster position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
