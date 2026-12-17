import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";
export const metadata: Metadata = { title: "ScoutDesk — Análise de futebol", description: "Dashboard pessoal para scout e análise de desempenho de ligas, clubes e jogadores." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body className={GeistSans.className}>{children}</body></html>;
}
