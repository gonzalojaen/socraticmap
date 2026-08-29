import type { Metadata } from "next";
import "./globals.css";
import "@xyflow/react/dist/style.css";
import "katex/dist/katex.min.css";

export const metadata: Metadata = {
  title: "SocraticMap — Adaptive Socratic AI Tutor",
  description:
    "An adaptive Socratic AI tutor that understands text, screenshots, and images while building a live evidence-based knowledge map.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
