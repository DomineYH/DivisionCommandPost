"use client";

import { useEffect, useState } from "react";
import { getGameApi, type AiLog, type AiModelOption, type BattleMap, type BattleSync, type SideCommandSetup, type UnitId } from "@/api";
import { filterLog, type LogFilter } from "@/components/battle/command/rules";
import { gameClock } from "@/components/battle/orders";
import { Button } from "@/components/ui/Button";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "../battle.module.css";

const t = ko.battle.window;
const FILTERS: LogFilter[] = ["all", "external", "fallback", "selected"];
const num = (n: number) => n.toLocaleString("ko-KR");

const setupText = (s: SideCommandSetup, models: AiModelOption[]) =>
  s.mode === "external"
    ? t.external(models.find((m) => m.model === s.model)?.label ?? s.model, ko.leaderboard.efforts[s.effort], s.intervalMin)
    : ko.battle.setupModes[s.mode];

// AI 명령 기록 탭: 본인 진영의 AI 명령과 이유, 요약 타일. 전투 화면의 sync마다 다시 읽는다
export function AiLogTab({ sync, map, models, selection }: { sync: BattleSync; map: BattleMap; models: AiModelOption[]; selection: UnitId[] }) {
  const [log, setLog] = useState<AiLog | null | "error">(null);
  const [filter, setFilter] = useState<LogFilter>("all");

  useEffect(() => {
    let live = true;
    getGameApi()
      .aiLog(sync.matchId)
      .then(
        (l) => live && setLog(l),
        () => live && setLog((x) => x ?? "error"),
      );
    return () => {
      live = false;
    };
  }, [sync.matchId, sync.rev]);

  if (log === "error") return <p role="alert">{t.logError}</p>;
  if (!log) return <p role="status">{t.loading}</p>;
  const { summary } = log;
  const rows = filterLog(log.entries, filter, selection).reverse();
  const name = (id: UnitId) => sync.myUnits.find((u) => u.id === id)?.name ?? id;
  const tiles: [string, string][] = [
    [t.tiles.calls, num(summary.calls)],
    [t.tiles.avg, summary.avgResponseMs === null ? t.none : t.sec(summary.avgResponseMs)],
    [t.tiles.fallbacks, num(summary.fallbacks)],
    [t.tiles.tokens, num(summary.tokens)],
    [t.tiles.setup, setupText(sync.command.setup, models)],
  ];

  return (
    <>
      <dl className={styles.tiles}>
        {tiles.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div role="group" aria-label={t.filter} className={styles.row}>
        {FILTERS.map((f) => (
          <Button key={f} variant={filter === f ? "primary" : "secondary"} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t.filters[f]}
          </Button>
        ))}
      </div>
      <div className={styles.logTable}>
        <Table aria-label={ko.battle.aiLog}>
          <thead>
            <tr>
              {Object.values(t.cols).map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((e, i) => {
              const c = gameClock(map, e.at);
              return (
                <tr key={i}>
                  <td>{ko.battle.clock(c.day, c.hhmm)}</td>
                  <td>{t.commanders[e.commander]}</td>
                  <td>{name(e.unitId)}</td>
                  <td>{ko.map.command[e.command]}</td>
                  <td>{e.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        {!rows.length && <p className={styles.dim}>{t.noLog}</p>}
      </div>
    </>
  );
}
