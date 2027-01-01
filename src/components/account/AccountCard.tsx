"use client";

import { useId, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { errorText } from "@/components/account/errors";
import { SignOutButton } from "@/components/account/SignOutButton";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

const t = ko.account.accountCard;

export function AccountCard() {
  const { withdraw } = useSession();
  const router = useRouter();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<{ text: string; seen: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm(e: MouseEvent) {
    const dialog = e.currentTarget.closest("dialog")!;
    setBusy(true);
    setError(null);
    try {
      await withdraw();
      router.push("/");
    } catch (err) {
      setError({ text: errorText(err, {}), seen: dialog.open });
      setBusy(false);
    }
  }

  // 창에서 이미 본 오류는 카드에 다시 띄우지 않는다
  const close = () => (setOpen(false), setError((e) => (e?.seen ? null : e)));

  const failed = error && (
    <p role="alert" className={styles.error}>
      {error.text}
    </p>
  );

  return (
    <Panel title={t.title}>
      <div className={styles.actions}>
        <SignOutButton onSignedOut={() => router.push("/")} />
        <Button variant="danger" onClick={() => (setError(null), setOpen(true))} aria-describedby={noteId}>
          {t.withdraw}
        </Button>
      </div>
      <p id={noteId} className={styles.note}>
        {t.withdrawNote}
      </p>
      {/* 보내는 동안 창을 닫았으면 여기서 알린다 */}
      {!open && failed}
      <Modal open={open} onClose={close} title={t.withdraw}>
        <Lines title={t.removesTitle} lines={t.removes} />
        <Lines title={t.keepsTitle} lines={t.keeps} />
        <p>{t.warning}</p>
        <div className={styles.actions}>
          <Button variant="danger" onClick={confirm} disabled={busy}>
            {t.confirm}
          </Button>
          <Button onClick={close} disabled={busy}>
            {t.cancel}
          </Button>
        </div>
        {open && failed}
      </Modal>
    </Panel>
  );
}

function Lines({ title, lines }: { title: string; lines: readonly string[] }) {
  const id = useId();
  return (
    <>
      <h3 id={id}>{title}</h3>
      <ul aria-labelledby={id}>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}
