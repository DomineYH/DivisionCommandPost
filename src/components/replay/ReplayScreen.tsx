"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ApiError, getGameApi, openReplay, type AiLog, type BattleMap, type MatchId, type Replay, type ReplayPlayer, type ReplayView, type Side,
  type UnitType,
} from "@/api";
import { BattleMapView } from "@/components/map/BattleMapView";
import { toSync } from "@/components/replay/toSync";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./ReplayScreen.module.css";

const t = ko.replay;
const SPEEDS = [1, 5, 15, 60] as const; // 현실 1초에 보는 게임 분
const STEP_S = 0.1; // 재생 중 지도를 다시 그리는 최소 간격(현실 초). 빠른 배속은 여러 분을 한 번에 건넌다
const NO_SELECTION: never[] = [];
type Loaded = { replay: Replay; player: ReplayPlayer; mySide: Side; map: BattleMap; unitTypes: UnitType[]; aiLog: AiLog };
type Failure = "notReady" | "unavailable" | "loadError";

// /replay?match=<id>. 끝난 전투를 기록으로 브라우저에서 다시 돌린다(openReplay). 재생 위치·배속·시야는 이 화면의 상태다.
export function ReplayScreen() {
  const matchId = useSearchParams().get("match") as MatchId | null;
  const [data, setData] = useState<Loaded | Failure | null>(null);

  useEffect(() => {
    if (!matchId) return;
    const api = getGameApi();
    let dead = false;
    (async () => {
      const [sync, replay, aiLog] = await Promise.all([api.sync(matchId), api.replay(matchId), api.aiLog(matchId)]);
      const [map, catalog, player] = await Promise.all([api.map(replay.mapId), api.catalog(), openReplay(replay)]);
      if (!dead) setData({ replay, player, mySide: sync.mySide, map, unitTypes: catalog.unitTypes, aiLog });
    })().catch((e) => {
      if (dead) return;
      const code = e instanceof ApiError ? e.code : null;
      setData(code === "replay_not_ready" ? "notReady" : code === "unavailable" ? "unavailable" : "loadError");
    });
    return () => {
      dead = true;
    };
  }, [matchId]);

  const body = !matchId ? <p role="alert">{t.noMatch}</p>
    : !data ? <p role="status">{t.loading}</p>
      : typeof data === "string" ? <p role="alert">{t[data]}</p>
        : <Player {...data} />;
  return (
    <div className={styles.screen}>
      {!(data && typeof data === "object") && <h1 className={styles.title}>{t.title}</h1>}
      {body}
    </div>
  );
}

function Player({ replay, player, mySide, map, unitTypes, aiLog }: Loaded) {
  const duration = player.duration;
  const [at, setAt] = useState(0);
  const [draft, setDraft] = useState<number | null>(null); // 시간 막대를 끄는 동안의 표시 위치. 놓을 때 그 시각의 프레임을 계산한다
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(SPEEDS[1]);
  const [view, setView] = useState<ReplayView>("all");
  const frame = useMemo(() => player.frame(at, view), [player, at, view]);
  const sync = useMemo(() => toSync(frame, mySide, map, replay.matchId), [frame, mySide, map, replay.matchId]);
  const running = playing && at < duration;

  useEffect(() => {
    if (!running) return;
    let raf = 0, last = performance.now(), carry = 0;
    const tick = (now: number) => {
      carry += ((now - last) / 1000) * speed;
      last = now;
      if (carry >= Math.max(1, speed * STEP_S)) {
        const whole = Math.floor(carry);
        carry -= whole;
        setAt((a) => Math.min(duration, a + whole));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, speed, duration]);

  const other: Side = mySide === "attacker" ? "defender" : "attacker";
  const views: [ReplayView, string][] = [[mySide, t.views.mine], [other, t.views.theirs], ["all", t.views.all]];
  const names = useMemo(() => new Map(player.frame(0, "all").units.map((u) => [u.id as string, u.name])), [player]);
  const log = aiLog.entries.filter((e) => e.at <= at).reverse();
  const shown = draft ?? at;
  const commit = () => {
    if (draft !== null) setAt(draft);
    setDraft(null);
  };

  return (
    <div className={styles.player}>
      <div className={styles.toolbar}>
        <h1 className={styles.title}>{t.title}</h1>
        <Button variant="primary" onClick={() => (at >= duration ? (setAt(0), setPlaying(true)) : setPlaying(!running))}>
          {running ? t.pause : t.play}
        </Button>
        <div role="group" aria-label={t.speed} className={styles.group}>
          <span>{t.speed}</span>
          {SPEEDS.map((s) => (
            <Button key={s} variant={speed === s ? "primary" : "secondary"} aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              {t.speedLabel(s)}
            </Button>
          ))}
        </div>
        <div role="group" aria-label={t.view} className={styles.group}>
          <span>{t.view}</span>
          {views.map(([v, label]) => (
            <Button key={v} variant={view === v ? "primary" : "secondary"} aria-pressed={view === v} onClick={() => setView(v)}>
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div className={styles.timeline}>
        <input
          type="range"
          aria-label={t.timeline}
          min={0}
          max={duration}
          step={1}
          value={shown}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraft(at);
          }}
          onChange={(e) => (draft === null ? setAt(+e.target.value) : setDraft(+e.target.value))}
          onPointerUp={commit}
          onPointerCancel={commit}
        />
        <output>{t.clock(shown, duration)}</output>
        {frame.ended && <span>{t.ended(ko.result.endReasons[frame.ended])}</span>}
      </div>
      <div className={styles.body}>
        <div className={styles.map}>
          <BattleMapView map={map} sync={sync} unitTypes={unitTypes} selection={NO_SELECTION} mode="select" labels="summary" />
        </div>
        <aside className={styles.side}>
          <Panel title={t.score}>
            <dl className={styles.facts}>
              {(["attacker", "defender"] as const).map((s) => (
                <div key={s}>
                  <dt>{t.sides[s]} · {replay.sides[s].displayName}</dt>
                  <dd>{frame.score[s].objectives + frame.score[s].enemyLosses}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          {aiLog.entries.length > 0 && (
            <Panel title={t.aiLog}>
              <p className={styles.note}>{t.aiLogNote}</p>
              {log.length === 0 ? <p>{t.aiLogEmpty}</p> : (
                <div className={styles.log}>
                  <Table aria-label={t.aiLog}>
                    <thead>
                      <tr>
                        {(["at", "commander", "unit", "command", "reason"] as const).map((c) => <th key={c} scope="col">{t.aiColumns[c]}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {log.map((e, i) => (
                        <tr key={`${e.at}-${e.unitId}-${i}`}>
                          <td>{e.at}</td>
                          <td>{t.commanders[e.commander]}</td>
                          <td>{names.get(e.unitId) ?? e.unitId}</td>
                          <td>{ko.map.command[e.command]}</td>
                          <td>{e.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}
