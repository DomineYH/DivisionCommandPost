"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getGameApi, type MapSummary, type Room, type RoomId } from "@/api";
import { boardText, capacity, lobbyError, thenIfStillHere } from "@/components/lobby/rules";
import { useSession } from "@/components/session/SessionProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { Toast } from "@/components/ui/Toast";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby;
const r = t.room;

// 방 상태는 서버가 가진다. 방 알림과 화면 복귀 때 다시 읽는다
export function WaitingRoom({ roomId }: { roomId: RoomId }) {
  const router = useRouter();
  const { state } = useSession();
  const me = state.status === "signedIn" ? state.session.userId : null;
  const [room, setRoom] = useState<Room | null>(null);
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const api = getGameApi();
    const load = () => api.room(roomId).then((x) => live && (setRoom(x), setError(null)), (e) => live && setError(lobbyError(e)));
    void load();
    void api.maps().then((m) => live && setMaps(m), () => {});
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    const off = api.onNotify({ kind: "room", roomId }, () => void load());
    return () => {
      live = false;
      off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomId]);

  useEffect(() => {
    if (room?.status === "started" && room.matchId) router.push(`/army?match=${room.matchId}`);
  }, [room, router]);

  async function act(call: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await call();
    } catch (e) {
      setError(lobbyError(e));
    }
    setBusy(false);
  }

  // 보안 맥락이 아니면 navigator.clipboard가 없다: 그 예외도 실패 안내로 보낸다
  function copy(text: string) {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setNotice({ ok: true, text: r.copied }),
        () => setNotice({ ok: false, text: r.copyFailed }),
      );
  }

  const alert = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );

  if (!room)
    return (
      <>
        <h1>{r.title}</h1>
        {alert ?? <p>{t.loading}</p>}
        {alert && <Link href="/lobby">{r.toLobby}</Link>}
      </>
    );

  if (room.status === "closed")
    return (
      <>
        <h1>{r.title}</h1>
        <p role="alert">{r.closed}</p>
        <Link href="/lobby">{r.toLobby}</Link>
      </>
    );

  const s = room.settings;
  const mine = room.members.find((m) => m.userId === me);
  const invite = `${window.location.origin}/lobby/join/${room.code}`;
  const empty = Math.max(0, capacity(s.kind) - room.members.length);

  return (
    <>
      <h1>{r.title}</h1>
      <div className={styles.room}>
        <Panel title={r.members}>
          <Table>
            <thead>
              <tr>
                {Object.values(r.columns).map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {room.members.map((m) => (
                <tr key={m.userId}>
                  <td>
                    {m.displayName} {m.userId === room.hostId && <Badge>{r.host}</Badge>} {m.userId === me && <Badge>{r.me}</Badge>}
                  </td>
                  <td>{m.side ? r[m.side] : r.sideLater}</td>
                  <td>{m.ready ? <Badge tone="success">{r.ready}</Badge> : <Badge>{r.notReady}</Badge>}</td>
                  <td>{m.connected ? <Badge tone="success">{r.connected}</Badge> : <Badge tone="danger">{r.disconnected}</Badge>}</td>
                </tr>
              ))}
              {Array.from({ length: empty }, (_, i) => (
                <tr key={`empty-${i}`}>
                  <td colSpan={4} className={styles.note}>
                    {r.empty}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          {mine && (
            <div className={styles.actions}>
              <Button variant="primary" disabled={busy} onClick={() => void act(() => getGameApi().setReady(room.id, !mine.ready).then(setRoom))}>
                {mine.ready ? r.unsetReady : r.setReady}
              </Button>
              <Button disabled={busy} onClick={() => void act(() => thenIfStillHere(getGameApi().leaveRoom(room.id), () => router.push("/lobby")))}>
                {r.leave}
              </Button>
            </div>
          )}
          {alert}
        </Panel>
        <div className={styles.side}>
          <Panel title={r.settings}>
            <dl className={styles.facts}>
              <dt>{t.kind}</dt>
              <dd>
                {t.kinds[s.kind]} · {boardText(s.kind)}
              </dd>
              <dt>{t.map}</dt>
              <dd>{maps.find((m) => m.id === s.mapId)?.name ?? s.mapId}</dd>
              <dt>{t.season}</dt>
              <dd>{t.seasons[s.season]}</dd>
              <dt>{t.speed}</dt>
              <dd>×{s.speed}</dd>
              <dt>{t.credits}</dt>
              <dd>{s.credits}</dd>
              <dt>{t.sides}</dt>
              <dd>{t.sideOptions[s.sides]}</dd>
            </dl>
          </Panel>
          {capacity(s.kind) > 1 && (
            <Panel title={r.invite}>
              <dl className={styles.facts}>
                <dt>{t.code}</dt>
                <dd className={styles.code}>{room.code}</dd>
                <dt>{r.invite}</dt>
                <dd className={styles.link}>{invite}</dd>
              </dl>
              <div className={styles.actions}>
                <Button onClick={() => copy(room.code)}>{r.copyCode}</Button>
                <Button onClick={() => copy(invite)}>{r.copyLink}</Button>
              </div>
              {notice && <Toast tone={notice.ok ? "success" : "warning"}>{notice.text}</Toast>}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
