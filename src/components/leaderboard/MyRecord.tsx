"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getGameApi, type MyRecord as RecordData } from "@/api";
import { useSession } from "@/components/session/SessionProvider";
import { Badge } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./Leaderboard.module.css";

const t = ko.leaderboard;
const tone = (v: string) => (v.endsWith("win") ? "success" : v === "draw" ? "neutral" : "danger");

// 내 전적과 지난 전투. 로그인한 사용자에게만 보이고, 사용자가 바뀌면 새로 읽는다.
export function MyRecord() {
  const { state } = useSession();
  // error: "다시 확인" 안내는 RouteGate가 화면 위에 띄운다
  if (state.status === "loading" || state.status === "error") return null;
  if (state.status === "signedOut")
    return (
      <Panel title={t.mine}>
        <p>{t.signInForMine}</p>
      </Panel>
    );
  return <RecordPanel key={state.session.userId} />;
}

function RecordPanel() {
  const [rec, setRec] = useState<RecordData | "failed" | null>(null);
  useEffect(() => {
    getGameApi().myRecord().then(setRec, () => setRec("failed"));
  }, []);

  return (
    <Panel title={t.mine}>
      {rec === "failed" ? (
        <p role="alert">{t.mineLoadError}</p>
      ) : !rec ? (
        <p>{t.loading}</p>
      ) : (
        <>
          <Table aria-label={t.mine}>
            <thead>
              <tr>
                <th scope="col">{t.boardNow}</th>
                <th scope="col">{t.columns.points}</th>
                <th scope="col">{t.columns.record}</th>
                <th scope="col">{t.columns.rank}</th>
              </tr>
            </thead>
            <tbody>
              {rec.boards.map((b) => (
                <tr key={`${b.board}-${b.season}`}>
                  <th scope="row">{t.boards[b.board]}</th>
                  <td>{b.points}</td>
                  <td>{`${b.wins}·${b.draws}·${b.losses}`}</td>
                  <td>{b.rank ?? t.notListed(b.wins + b.draws + b.losses)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <h3>{t.pastMatches}</h3>
          {rec.matches.length ? (
            <Table aria-label={t.pastMatches}>
              <thead>
                <tr>
                  <th scope="col">{t.endedAt}</th>
                  <th scope="col">{t.opponent}</th>
                  <th scope="col" className={styles.wide}>{t.kind}</th>
                  <th scope="col" className={styles.wide}>{t.factionsVs}</th>
                  <th scope="col">{t.verdict}</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {rec.matches.map((m) => (
                  <tr key={m.matchId}>
                    <td>{new Date(m.endedAt).toLocaleDateString("ko-KR")}</td>
                    <td>{m.opponentName}</td>
                    <td className={styles.wide}>{ko.lobby.kinds[m.kind]}</td>
                    <td className={styles.wide}>{t.vs(t.factions[m.myFaction], t.factions[m.opponentFaction])}</td>
                    <td>
                      <Badge tone={tone(m.verdict)}>{ko.result.verdicts[m.verdict]}</Badge>
                    </td>
                    <td>
                      <Link href={`/result?match=${encodeURIComponent(m.matchId)}`}>{t.open}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p>{t.noMatches}</p>
          )}
        </>
      )}
    </Panel>
  );
}

// 설정 화면의 내 전적: 이번 시즌의 순위표 전적 합계 한 줄과 순위표로 가는 길(3). 전체 표는 순위표 화면의 MyRecord
export function MyRecordSummary() {
  const [rec, setRec] = useState<RecordData | "failed" | null>(null);
  useEffect(() => {
    getGameApi().myRecord().then(setRec, () => setRec("failed"));
  }, []);
  const sum = (k: "wins" | "draws" | "losses") => (rec && rec !== "failed" ? rec.boards.reduce((n, b) => n + b[k], 0) : 0);
  return (
    <Panel title={t.mine}>
      {rec === "failed" ? <p role="alert">{t.mineLoadError}</p> : <p>{rec ? t.mineSummary(sum("wins"), sum("draws"), sum("losses")) : t.loading}</p>}
      <Link href="/leaderboard">{t.toBoards}</Link>
    </Panel>
  );
}
