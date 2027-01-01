"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getGameApi, type MatchId, type VoidReason } from "@/api";
import { clock } from "@/components/deploy/deploy";
import { useRemaining } from "@/components/deploy/useRemaining";
import { thenIfStillHere } from "@/components/lobby/rules";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./deploy.module.css";

const t = ko.deploy.loadout;

// 편성 단계의 남은 시간과 나가기. 편성 화면과 상대를 기다리는 화면이 함께 쓴다
export function LoadoutBar({ matchId, remainingMs, at, refresh }: { matchId: MatchId; remainingMs: number | null; at: number; refresh: () => void }) {
  const router = useRouter();
  const left = useRemaining(remainingMs, at, refresh);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function leave() {
    setBusy(true);
    setFailed(false);
    try {
      await thenIfStillHere(getGameApi().resign(matchId, { during: "loadout" }), () => router.push("/lobby"));
    } catch {
      setFailed(true);
      setBusy(false);
      refresh(); // 그 사이 끝났거나 배치·전투로 넘어갔을 수 있다
    }
  }

  return (
    <div className={styles.loadout}>
      {left !== null && (
        <p>
          {ko.deploy.remaining}{" "}
          <span role="timer" aria-label={ko.deploy.remaining}>
            {clock(left)}
          </span>
        </p>
      )}
      <Button onClick={() => void leave()} disabled={busy}>
        {t.leave}
      </Button>
      <p className={styles.note}>{left === null ? t.leaveNote : t.limitNote}</p>
      {failed && <p role="alert">{t.leaveFailed}</p>}
    </div>
  );
}

export function VoidNotice({ reason }: { reason: VoidReason }) {
  return (
    <p>
      <span role="status">{reason === "version" ? `${ko.result.voidVersion} ${ko.result.voidNote}` : t.voided}</span> <Link href="/lobby">{ko.deploy.wait.lobby}</Link>
    </p>
  );
}
