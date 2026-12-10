"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getGameApi, type QueueStatus } from "@/api";
import { lobbyError } from "@/components/lobby/rules";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby.auto;

// 성사는 로비 알림 뒤 queueStatus()로 읽는다. 성사되면 편성으로 옮긴다
export function AutoMatch() {
  const router = useRouter();
  const [status, setStatus] = useState<QueueStatus>({ state: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status.state === "matched") router.push(`/army?match=${status.matchId}`);
  }, [status, router]);

  // 화면에 돌아오면 기다리던 대기열만 이어 받는다. 지난 성사로 다시 편성에 보내지 않는다
  useEffect(() => {
    let live = true;
    getGameApi()
      .queueStatus()
      .then((s) => live && s.state === "waiting" && setStatus(s), (e) => live && setError(lobbyError(e)));
    return () => {
      live = false;
    };
  }, []);
  // 기다리는 동안은 로비 알림마다 다시 읽는다
  const waiting = status.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const api = getGameApi();
    const off = api.onNotify({ kind: "lobby" }, () =>
      void api.queueStatus().then((s) => live && setStatus(s), (e) => live && setError(lobbyError(e))),
    );
    return () => {
      live = false;
      off();
    };
  }, [waiting]);

  async function run(call: () => Promise<QueueStatus>) {
    setBusy(true);
    setError(null);
    try {
      setStatus(await call());
    } catch (e) {
      setError(lobbyError(e));
    }
    setBusy(false);
  }

  return (
    <Panel title={t.title}>
      <p className={styles.note}>{t.note}</p>
      {waiting ? (
        <div className={styles.actions}>
          <p role="status">{t.waiting}</p>
          <Button onClick={() => void run(async () => (await getGameApi().leaveQueue(), getGameApi().queueStatus()))} disabled={busy}>
            {t.leave}
          </Button>
        </div>
      ) : (
        <Button variant="primary" onClick={() => void run(() => getGameApi().enterQueue())} disabled={busy}>
          {t.enter}
        </Button>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </Panel>
  );
}
