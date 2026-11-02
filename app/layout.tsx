import type { Metadata } from "next";
import { Geist, Geist_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

const ibmPlexSans = IBM_Plex_Sans({subsets:['latin'],variable:'--font-sans'});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Peta Zonasi — Distributor & Toko Kaca",
  description:
    "Peta sebaran distributor, prosesor, dan toko kaca lembaran di Indonesia, dengan Customer MGF yang sudah terpetakan.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={cn("h-full", "antialiased", geistSans.variable, geistMono.variable, "font-sans", ibmPlexSans.variable)}
    >
      {/* h-full, not min-h-full: a percentage height needs a definite
          parent, and overflow-hidden is what keeps the app to one screen. */}
      <body className="h-full overflow-hidden">{children}</body>
    </html>
  );
}
