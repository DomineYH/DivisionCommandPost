import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Nav } from "@/components/Nav";
import { ko } from "@/messages/ko";

export const metadata: Metadata = { title: ko.app.name };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <header>
          <p>{ko.app.name}</p>
          <Nav />
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
