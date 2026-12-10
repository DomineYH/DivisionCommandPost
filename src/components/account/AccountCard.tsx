"use client";

import { useId } from "react";
import { useRouter } from "next/navigation";
import { SignOutButton } from "@/components/account/SignOutButton";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

const t = ko.account.accountCard;

// 탈퇴는 계약에 없다(M1). 비활성 버튼과 안내문만 둔다
export function AccountCard() {
  const router = useRouter();
  const noteId = useId();
  return (
    <Panel title={t.title}>
      <div className={styles.actions}>
        <SignOutButton onSignedOut={() => router.push("/")} />
        <Button variant="danger" disabled aria-describedby={noteId}>
          {t.withdraw}
        </Button>
      </div>
      <p id={noteId} className={styles.note}>
        {t.withdrawNote}
      </p>
    </Panel>
  );
}
