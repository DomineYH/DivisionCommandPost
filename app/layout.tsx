import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Nav } from "@/components/Nav";
import { RouteGate } from "@/components/session/RouteGate";
import { SessionProvider } from "@/components/session/SessionProvider";
import { ko } from "@/messages/ko";

export const metadata: Metadata = { title: ko.app.name };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <SessionProvider>
          <header>
            <p>{ko.app.name}</p>
            <Nav />
          </header>
          <main>
            <RouteGate>{children}</RouteGate>
          </main>
        </SessionProvider>
      </body>
    </html>
  );
}
