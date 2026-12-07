import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Notifications from "@/components/Notifications";
import ConfirmationProvider from "@/components/ConfirmationProvider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://med.nvcore.com.br"),
  openGraph: {
    siteName: "NV Med",
    images: [{ url: "/brand/med/og-v3.jpg", width: 1200, height: 630, alt: "NV Med" }],
  },
  twitter: { card: "summary_large_image", images: ["/brand/med/og-v3.jpg"] },
  title: "NV Med - Gestão Médica SaaS",
  description: "Plataforma multiempresas para gestão de equipes, plantões e documentos médicos.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background text-foreground antialiased">
        <ConfirmationProvider>{children}</ConfirmationProvider>
        <Notifications />
      </body>
    </html>
  );
}
