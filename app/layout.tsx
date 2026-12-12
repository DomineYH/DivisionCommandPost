import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Nav } from "@/components/Nav";
import { RouteGate } from "@/components/session/RouteGate";
import { SessionProvider } from "@/components/session/SessionProvider";
import { ko } from "@/messages/ko";
import shell from "@/styles/shell.module.css";
import "./globals.css";

export const metadata: Metadata = { title: ko.app.name };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body className={shell.body}>
        <SessionProvider>
          <header className={shell.bar}>
            <p className={shell.brand}>{ko.app.name}</p>
            <Nav />
            <div className={shell.account} />
          </header>
          <main className={shell.main}>
            <RouteGate>{children}</RouteGate>
          </main>
        </SessionProvider>
      </body>
    </html>
  );
}
