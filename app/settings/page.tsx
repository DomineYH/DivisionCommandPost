"use client";

import { AccountCard } from "@/components/account/AccountCard";
import { ApiKeysCard } from "@/components/account/ApiKeys";
import { DisplayNameForm } from "@/components/account/DisplayName";
import styles from "@/components/account/account.module.css";
import { MyRecordSummary } from "@/components/leaderboard/MyRecord";
import { useSession } from "@/components/session/SessionProvider";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";

export default function SettingsPage() {
  const { state } = useSession();
  return (
    <>
      <h1>{ko.settings.title}</h1>
      <div className={styles.cards}>
        <Panel title={ko.account.name.label}>
          <DisplayNameForm initial={state.status === "signedIn" ? (state.session.displayName ?? "") : ""} />
          <p className={styles.note}>{ko.account.nameNote}</p>
        </Panel>
        <ApiKeysCard />
        <MyRecordSummary />
        <AccountCard />
      </div>
    </>
  );
}
