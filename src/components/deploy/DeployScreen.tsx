"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getGameApi, type BattleMap, type DeploySync, type Hex, type LoadoutSync, type MatchId, type Side, type UnitId, type UnitType, type VoidReason } from "@/api";
import { BattleMapView } from "@/components/map/BattleMapView";
import { BattleView } from "@/components/battle/BattleView";
import { LoadoutBar, VoidNotice } from "@/components/deploy/LoadoutBar";
import { clock, confirmWith, draftSaver, mapInput, notice, place, remove, sendThenRead, serverPlaced, voidReason, type Placed } from "@/components/deploy/deploy";
import { useRemaining } from "@/components/deploy/useRemaining";
import { ResumedToast } from "@/components/lobby/ResumedToast";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";
import styles from "./deploy.module.css";

const t = ko.deploy;
type Loaded = { sync: DeploySync; map: BattleMap; unitTypes: UnitType[]; at: number };
type View =
  | { status: "loading" } | { status: "error" } | { status: "other" } | { status: "void"; reason: VoidReason }
  | { status: "wait"; submitted: boolean; remainingMs: number | null; at: number } | ({ status: "deploy" } & Loaded);

function deployError(e: unknown): string {
  if (!(e instanceof ApiError)) return t.errors.generic;
  const key = e.code === "invalid_deploy" ? e.detail : e.code;
  return key && key in t.errors ? t.errors[key as keyof typeof t.errors] : t.errors.generic;
}

// /battle?match=: 편성 단계면 대기 안내, 거기서 무효로 끝났으면 그 안내, 배치 단계면 배치 화면, 전투·끝은 전투 화면(#26).
// 서버가 단계·차례를 바꾸면 알림으로, 화면에 돌아오면 다시 읽는다
export function MatchScreen({ matchId }: { matchId: MatchId }) {
  return (
    <>
      <Phase matchId={matchId} />
      <ResumedToast />
    </>
  );
}

function Phase({ matchId }: { matchId: MatchId }) {
  const [view, setView] = useState<View>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [submitted, setSubmitted] = useState<Side[]>([]); // 차례가 넘어가 다시 마운트돼도 "내가 확정함"을 잃지 않는다
  const pull = useRef<() => Promise<unknown>>(async () => {});
  const refresh = useCallback(() => pull.current(), []);

  useEffect(() => {
    const api = getGameApi();
    let dead = false, map: BattleMap | null = null, unitTypes: UnitType[] = [];
    const revs: Record<string, number> = {};
    const offs: (() => void)[] = [];
    const stop = () => offs.splice(0).forEach((off) => off());
    const read = async (): Promise<DeploySync | LoadoutSync | null> => {
      try {
        let s = await api.sync(matchId);
        // 연습전은 한 사용자가 양 진영을 갖는다: 지금 차례인 진영으로 본다
        if (s.kind === "practice" && s.phase === "deploy" && s.turn !== s.mySide) s = await api.sync(matchId, { as: s.turn });
        if (dead || s.rev < (revs[s.mySide] ?? -1)) return null;
        revs[s.mySide] = s.rev;
        if (s.phase === "loadout") {
          setView({ status: "wait", submitted: s.submitted, remainingMs: s.remainingMs, at: Date.now() });
          return s;
        }
        if (s.phase !== "deploy") {
          stop();
          const reason = voidReason(s);
          setView(reason ? { status: "void", reason } : { status: "other" });
          return null;
        }
        map ??= await api.map(s.mapId);
        if (!unitTypes.length) unitTypes = (await api.catalog()).unitTypes;
        if (!dead) setView({ status: "deploy", sync: s, map, unitTypes, at: Date.now() });
        return s;
      } catch {
        if (!dead) setView((v) => (v.status === "deploy" ? v : { status: "error" }));
        return null;
      }
    };
    pull.current = read;
    void read().then((s) => {
      if (dead || !s) return;
      offs.push(api.onNotify({ kind: "match", matchId }, pull.current));
      if (s.kind === "practice") offs.push(api.onNotify({ kind: "match", matchId, side: s.mySide === "attacker" ? "defender" : "attacker" }, pull.current));
      const back = () => document.visibilityState === "visible" && pull.current();
      document.addEventListener("visibilitychange", back);
      offs.push(() => document.removeEventListener("visibilitychange", back));
    });
    return () => {
      dead = true;
      stop();
    };
  }, [matchId, reload]);

  if (view.status === "other") return <BattleView matchId={matchId} />;
  if (view.status === "loading") return <p role="status">{t.loading}</p>;
  if (view.status === "void") return <VoidNotice reason={view.reason} />;
  if (view.status === "wait")
    return (
      <>
        <p>
          <span role="status">{view.submitted ? t.wait.opponent : t.wait.mine}</span>{" "}
          {view.submitted ? <Link href="/lobby">{t.wait.lobby}</Link> : <Link href={`/army?match=${encodeURIComponent(matchId)}`}>{t.wait.army}</Link>}
        </p>
        <LoadoutBar matchId={matchId} remainingMs={view.remainingMs} at={view.at} refresh={refresh} />
      </>
    );
  if (view.status === "error")
    return (
      <>
        <p role="alert">{t.loadError}</p>
        <Button onClick={() => setReload((n) => n + 1)}>{t.retry}</Button>
      </>
    );
  const side = view.sync.mySide;
  return (
    <Deploy
      key={`${side}:${view.sync.turn}`}
      {...view}
      matchId={matchId}
      refresh={refresh}
      submitted={submitted.includes(side)}
      onSubmitted={(on) => setSubmitted((x) => (on ? [...x, side] : x.filter((y) => y !== side)))}
    />
  );
}

// 한 진영의 한 차례. 차례나 진영이 바뀌면 새로 마운트해 놓은 자리를 서버 상태에서 다시 시작한다
type DeployProps = Loaded & { matchId: MatchId; refresh: () => Promise<unknown>; submitted: boolean; onSubmitted: (on: boolean) => void };
function Deploy({ matchId, sync: s, map, unitTypes, at, refresh, submitted, onSubmitted }: DeployProps) {
  const [placed, setPlaced] = useState<Placed>(() => serverPlaced(s));
  const [picked, setPicked] = useState<UnitId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const note = notice(s, submitted);
  const mine = s.turn === s.mySide && note === null;
  const left = useRemaining(s.remainingMs, at, refresh)!;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const mapSync = useMemo(() => mapInput(s, mine ? placed : serverPlaced(s), map.width), [s, mine, placed, map.width]);
  const selection = useMemo(() => (picked ? [picked] : []), [picked]); // 초 단위 다시 그리기가 지도 장면까지 가지 않게
  const unplaced = s.myUnits.filter((u) => !placed[u.id]);
  const onBoard = s.myUnits.filter((u) => placed[u.id]);
  const name = (id: UnitId) => s.myUnits.find((u) => u.id === id)?.name ?? "";

  const request = (p: Placed) => ({ placements: s.myUnits.flatMap((u) => (p[u.id] ? [{ unitId: u.id, hex: p[u.id]! }] : [])) });
  // eslint-disable-next-line react-hooks/refs -- live는 렌더링이 아니라 거부 응답이 온 뒤에 읽는다
  const [drafts] = useState(() =>
    draftSaver(
      placed,
      (p) => getGameApi().submitDeploy(matchId, { ...request(p), draft: true }),
      (e, saved) => {
        if (!live.current) return;
        // 보내는 사이 시간이 다 됐다: 서버가 넘긴 차례를 받는다
        if (e instanceof ApiError && (e.code === "not_your_turn" || e.code === "wrong_phase")) return refresh();
        setPlaced(saved);
        setError(deployError(e));
      },
    ),
  );

  function change(next: Placed) {
    setPlaced(next);
    setError(null);
    drafts.save(next);
  }

  function put(hex: Hex) {
    const id = picked ?? unplaced[0]?.id;
    if (!mine || busy || !id) return;
    const next = place(placed, s.zone, id, hex);
    if (typeof next === "string") return setError(t.errors[next]);
    change(next);
    setPicked(null);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    await drafts.settled();
    const { error } = await sendThenRead(
      () => confirmWith(() => getGameApi().submitDeploy(matchId, request(placed)), onSubmitted),
      async () => live.current && refresh(),
    );
    if (!live.current) return;
    if (error) setError(deployError(error));
    setBusy(false);
  }

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <h1>{t.sideTitle(t.sides[s.mySide])}</h1>
        <Badge tone={s.turn === s.mySide ? "success" : "neutral"}>{s.turn === s.mySide ? t.myTurn : t.theirTurn}</Badge>
        <p className={styles.time}>
          {t.remaining} <output aria-label={t.remaining}>{clock(left)}</output>
        </p>
      </div>
      <div className={styles.body}>
        <div className={styles.map}>
          <BattleMapView
            map={map}
            sync={mapSync}
            unitTypes={unitTypes}
            selection={selection}
            mode="select"
            labels="summary"
            onHexClick={put}
            onUnitClick={(id) => mine && setPicked(id)}
          />
        </div>
        <aside className={styles.side}>
          {note && <p role="status">{t.notices[note]}</p>}
          {s.turn !== s.mySide && <p>{t.waitNote}</p>}
          {s.mySide === "defender" && <p className={styles.note}>{t.defenderNote}</p>}
          <p className={styles.note}>{t.timeNote}</p>
          {mine && (
            <>
              <p className={styles.note}>{t.zoneNote}</p>
              {picked && <p>{t.picked(name(picked))}</p>}
              <Panel title={t.unplaced}>
                {unplaced.length === 0 && <p>{t.none}</p>}
                <ul className={styles.list}>
                  {unplaced.map((u) => (
                    <li key={u.id}>
                      <Button variant={picked === u.id ? "primary" : "secondary"} aria-pressed={picked === u.id} onClick={() => setPicked(u.id)}>
                        {u.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Panel>
              <Panel title={t.placed}>
                {onBoard.length === 0 && <p>{t.none}</p>}
                <ul className={styles.list}>
                  {onBoard.map((u) => (
                    <li key={u.id}>
                      <Button variant={picked === u.id ? "primary" : "secondary"} aria-pressed={picked === u.id} onClick={() => setPicked(u.id)}>
                        {u.name} {t.at(placed[u.id]!.q, placed[u.id]!.r)}
                      </Button>
                      <Button aria-label={`${u.name} ${t.takeBack}`} disabled={busy} onClick={() => change(remove(placed, u.id))}>
                        {t.takeBack}
                      </Button>
                    </li>
                  ))}
                </ul>
              </Panel>
              {unplaced.length > 0 && <p className={styles.note}>{t.leftAuto(unplaced.length)}</p>}
              <Button variant="primary" disabled={busy} onClick={() => void submit()}>
                {t.submit}
              </Button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </aside>
      </div>
    </div>
  );
}
