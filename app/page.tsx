"use client";

import Link from "next/link";
import { SignInPanel } from "@/components/account/SignInPanel";
import { useSession } from "@/components/session/SessionProvider";
import { ko } from "@/messages/ko";

const t = ko.account;

export default function HomePage() {
  const { state } = useSession();
  return (
    <>
      <h1>{ko.home.title}</h1>
      <p>{t.intro}</p>
      {state.status === "signedIn" && (
        <p>
          {t.signedInAs} <strong>{state.session.displayName}</strong> <Link href="/lobby">{t.toLobby}</Link>
        </p>
      )}
      {state.status === "signedOut" && <SignInPanel />}
      <p>
        {t.publicLinks} <Link href="/leaderboard">{ko.leaderboard.title}</Link> · <Link href="/units">{ko.units.title}</Link>
      </p>
    </>
  );
}
