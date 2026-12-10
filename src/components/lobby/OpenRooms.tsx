"use client";

import { useEffect, useState } from "react";
import { getGameApi, type RoomSummary } from "@/api";
import { capacity, lobbyError } from "@/components/lobby/rules";
import { useJoin } from "@/components/lobby/useJoin";
import { Button } from "@/components/ui/Button";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby;
const c = t.openColumns;

// 열린 방 목록. 로비 알림이 오면 다시 읽는다
export function OpenRooms() {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { join, error, busy } = useJoin();

  useEffect(() => {
    let live = true;
    const api = getGameApi();
    const load = () =>
      api.openRooms().then((r) => live && (setRooms(r), setLoadError(null)), (e) => live && setLoadError(lobbyError(e)));
    void load();
    const off = api.onNotify({ kind: "lobby" }, () => void load());
    return () => {
      live = false;
      off();
    };
  }, []);

  const alert = error ?? loadError;
  return (
    <>
      {!rooms ? (
        !loadError && <p>{t.loading}</p>
      ) : rooms.length === 0 ? (
        <p>{t.openEmpty}</p>
      ) : (
        <Table>
          <thead>
            <tr>
              {Object.values(c).map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.id}>
                <td>{r.hostName}</td>
                <td>{t.kinds[r.settings.kind]}</td>
                <td>{t.seasons[r.settings.season]}</td>
                <td>×{r.settings.speed}</td>
                <td>{r.settings.credits}</td>
                <td>
                  {r.memberCount}/{capacity(r.settings.kind)}
                </td>
                <td className={styles.code}>{r.code}</td>
                <td>
                  <Button onClick={() => void join(r.code)} disabled={busy} aria-label={`${r.hostName} ${t.join}`}>
                    {t.join}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {alert && (
        <p role="alert" className={styles.error}>
          {alert}
        </p>
      )}
    </>
  );
}
