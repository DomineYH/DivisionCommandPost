"use client";

import { useEffect, useState } from "react";
import { getGameApi, type Board, type Leaderboard } from "@/api";
import { BoardTable } from "@/components/leaderboard/BoardTable";
import { seasonOptions } from "@/components/leaderboard/season";
import { Panel } from "@/components/ui/Panel";
import { Select } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import { ko } from "@/messages/ko";
import styles from "./Leaderboard.module.css";

const t = ko.leaderboard;
const BOARDS: Board[] = ["pvp", "ai_league", "vs_builtin"];

// 순위표 3종. 로그인 없이 본다. 시즌을 고르지 않으면 서버의 이번 시즌이다.
export function Leaderboards() {
  const [season, setSeason] = useState<string>();
  const [current, setCurrent] = useState<string>();
  const [boards, setBoards] = useState<Leaderboard[] | "failed" | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all(BOARDS.map((b) => getGameApi().leaderboard(b, season))).then(
      (d) => {
        if (!live) return;
        setBoards(d);
        setCurrent((c) => c ?? d[0].season);
      },
      () => live && setBoards("failed"),
    );
    return () => {
      live = false;
    };
  }, [season]);

  if (boards === "failed") return <p role="alert">{t.loadError}</p>;
  if (!boards || !current) return <p>{t.loading}</p>;

  return (
    <div className={styles.layout}>
      <div className={styles.boards}>
        <div className={styles.season}>
          <Select label={t.season} value={season ?? current} onChange={(e) => setSeason(e.target.value)}>
            {seasonOptions(current).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <Tabs
          label={t.tabsLabel}
          items={boards.map((b) => ({
            id: b.board,
            label: t.boards[b.board],
            panel: (
              <>
                <BoardTable data={b} />
                {b.board === "ai_league" && <p className={styles.note}>{t.leagueNote}</p>}
              </>
            ),
          }))}
        />
      </div>
      <Panel title={t.rules}>
        <dl className={styles.rules}>
          {t.rulesList.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}
