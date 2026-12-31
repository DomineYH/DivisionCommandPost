"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./battle.module.css";

const t = ko.battle.resign;

// 기권 창의 본문. 기권이 되면 전투 화면이 결과를 읽어 창째로 내려가므로 여기서는 닫지 않는다
export function ResignForm({ resign, onCancel }: { resign: () => Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await resign();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <>
      <p>{t.text}</p>
      <div className={styles.row}>
        <Button variant="danger" onClick={() => void confirm()} disabled={busy}>
          {t.confirm}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          {t.cancel}
        </Button>
      </div>
      {failed && <p role="alert">{t.failed}</p>}
    </>
  );
}
