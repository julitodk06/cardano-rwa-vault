import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cardano RWA Milestone Vault — Preprod Terminal",
  description:
    "Institutional Plutus V3 eUTxO milestone escrow and fractional share issuance terminal for Real-World Assets on Cardano Preprod.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark">
      <body className="min-h-screen bg-[#090D16] text-slate-100 antialiased selection:bg-sky-500/20 selection:text-sky-200">
        {children}
      </body>
    </html>
  );
}
