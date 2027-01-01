"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { getGameApi, type BattleMap, type BattleSync, type Command, type CommandId, type ContactId, type ControlRequest, type Hex, type MatchId, type Speed, type UnitId, type UnitType } from "@/api";
import { ableFor, commandsFor, type OrderKind, type Target } from "@/components/battle/orders";
import { CommandWindow } from "@/components/battle/command/CommandWindow";
import { createSetupBox } from "@/components/battle/command/setupBox";
import { createOutbox, queueOf } from "@/components/battle/outbox";
import { usePauseHold } from "@/components/battle/pauseHold";
import { ResignForm } from "@/components/battle/ResignForm";
import { Roster } from "@/components/battle/roster/Roster";
import { SidePanel, useNow } from "@/components/battle/SidePanel";
import { StatusBar, type Dialog, type PaceChange } from "@/components/battle/StatusBar";
import { BattleMapView, type LabelMode, type MapMode } from "@/components/map/BattleMapView";
import { MapLegend } from "@/components/map/MapLegend";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Toast } from "@/components/ui/Toast";
import { ko } from "@/messages/ko";
import styles from "./battle.module.css";

const t = ko.battle;
const POLL_MS = 1000;
const TOAST_MS = 3000;
const KEY_SPEEDS: Record<string, Speed> = { "1": 1, "2": 2, "3": 5, "4": 10 };
const KEY_ORDERS: Record<string, OrderKind> = { m: "move", a: "attack", s: "stop", f: "fire", r: "patrol" };
const newId = () => crypto.randomUUID() as CommandId;
const blocked = (kind: OrderKind) => (kind in t.blocked ? t.blocked[kind as keyof typeof t.blocked] : t.noUnit);

type Loaded = { map: BattleMap; sync: BattleSync; unitTypes: UnitType[]; at: number };
type View = { status: "loading" } | { status: "error" } | { status: "ended" } | { status: "waiting" } | ({ status: "battle" } & Loaded);

// 전투 화면: 위 상태바 + 지도(아래에서 올라오는 부대 현황 서랍) + 오른쪽 명령 패널.
// 전장은 서버(sync)가 갖고, 화면은 선택·명령 모드와 아직 응답을 못 받은 보낸 명령만 갖는다.
export function BattleView({ matchId }: { matchId: MatchId }) {
  const [view, setView] = useState<View>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [link, setLink] = useState(true);
  const [box] = useState(createOutbox);
  const [outbox, setOutbox] = useState<Command[]>([]);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const pull = useRef<() => Promise<void>>(async () => {});
  const live = useRef(true);
  const say = (text: string) => setToast((x) => ({ text, n: (x?.n ?? 0) + 1 }));

  useEffect(() => {
    let active = true; // 이 effect의 폴링만: 다시 시도(reload)로 다시 돌면 앞선 read는 결과를 버린다
    live.current = true;
    const api = getGameApi();
    let map: BattleMap | null = null, unitTypes: UnitType[] = [], rev = -1;
    const read = async () => {
      try {
        const { response: s, rejected } = await box.sync((req) => api.sync(matchId, req));
        if (!active) return;
        setLink(true);
        setOutbox(box.commands);
        for (const r of rejected) {
          const name = s.phase === "battle" ? (s.myUnits.find((u) => u.id === r.command.unitId)?.name ?? "") : "";
          say(t.rejected(name, t.reject[r.reason]));
        }
        if (s.rev < rev) return;
        rev = s.rev;
        if (s.phase !== "battle") return setView({ status: s.phase === "ended" ? "ended" : "waiting" });
        map ??= await api.map(s.mapId);
        if (!unitTypes.length) unitTypes = (await api.catalog()).unitTypes;
        if (active) setView({ status: "battle", map, sync: s, unitTypes, at: performance.now() });
      } catch {
        if (!active) return;
        setLink(false);
        setView((v) => (v.status === "loading" ? { status: "error" } : v));
      }
    };
    pull.current = read;
    void read();
    const timer = setInterval(read, POLL_MS);
    const off = api.onNotify({ kind: "match", matchId }, () => void read());
    return () => {
      active = false;
      live.current = false;
      clearInterval(timer);
      off();
    };
  }, [box, matchId, reload]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  if (view.status === "loading") return <p role="status">{t.loading}</p>;
  if (view.status === "waiting") return <p role="status">{t.reject.wrong_phase}</p>;
  if (view.status === "error")
    return (
      <>
        <p role="alert">{t.loadError}</p>
        <Button onClick={() => setReload((n) => n + 1)}>{t.retry}</Button>
      </>
    );
  if (view.status === "ended")
    return (
      <p>
        {t.ended} <Link href={`/result?match=${encodeURIComponent(matchId)}`}>{t.toResult}</Link>
      </p>
    );
  return (
    <>
      <Battle
        {...view}
        link={link}
        outbox={outbox}
        say={say}
        send={(cmds) => {
          box.add(cmds);
          setOutbox(box.commands);
          void pull.current();
        }}
        control={(req) =>
          getGameApi()
            .control(matchId, req)
            .then((ack) => {
              if (!live.current) return;
              if (!ack.accepted) say(t.reject[ack.reason]);
              return pull.current();
            })
            .catch(() => live.current && setLink(false))
        }
        // 답이 무엇이든 결과를 읽는다: 답만 잃었거나 그 사이 끝났을 수 있다
        resign={() => getGameApi().resign(matchId).finally(() => pull.current())}
      />
      {toast && <Toast key={toast.n}>{toast.text}</Toast>}
    </>
  );
}

type BattleProps = Loaded & {
  link: boolean;
  outbox: Command[];
  say: (text: string) => void;
  send: (cmds: Command[]) => void;
  control: (req: ControlRequest) => Promise<unknown>; // 답을 받고 전투를 다시 읽은 뒤에 끝난다
  resign: () => Promise<void>;
};

export function Battle({ map, sync: read, unitTypes, at, link, outbox, say, send, control, resign }: BattleProps) {
  // 답이 오기 전에는 마지막에 누른 배속과 멈춤을 보인다. 낡은 값을 보고 뒤집으면 빠르게 누른 「재개」가 「멈춤」이 된다
  const [asked, setAsked] = useState<{ id: CommandId; pace: PaceChange } | null>(null);
  const sync = useMemo(() => (asked ? { ...read, pace: { ...read.pace, ...asked.pace } } : read), [read, asked]);
  const [selection, setSelection] = useState<UnitId[]>([]);
  const [contactId, setContactId] = useState<ContactId | null>(null);
  const [mode, setMode] = useState<MapMode>("select");
  const [labels, setLabels] = useState<LabelMode>("summary");
  const [note, setNote] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ hex: Hex } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [resigning, setResigning] = useState(false);
  const queue = queueOf(outbox, sync.pending);
  const league = sync.kind === "league"; // 리그전은 AI끼리의 전투다: 사람은 부대를 골라 보기만 한다
  const [setups] = useState(() => createSetupBox(newId)); // 창·탭이 닫혀도 응답 못 받은 적용 명령을 지킨다
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});

  const selected = sync.myUnits.filter((u) => selection.includes(u.id) && u.status !== "destroyed");
  const contact = sync.contacts.find((c) => c.contactId === contactId) ?? null;

  // 고른 부대 중 받을 수 있는 부대. 하나도 없으면 이유를, 일부만이면 "N개 중 M개만"을 알린다
  const able = (kind: OrderKind) => {
    if (!selected.length) return setNote(t.noUnit), null;
    const ok = ableFor(selected, kind);
    if (!ok.length) return setNote(blocked(kind)), null;
    setNote(ok.length < selected.length ? `${t.some(selected.length, ok.length)} — ${blocked(kind)}` : null);
    return ok;
  };

  const issue = (kind: OrderKind, target: Target | null) => {
    const ok = able(kind);
    setMode("select");
    if (!ok) return;
    send(commandsFor(kind, ok, target, map, newId));
    const auto = sync.command.setup.mode !== "manual" ? ok.filter((u) => !u.manual).length : 0;
    if (auto) say(t.toManualToast(auto));
  };

  const order = (kind: OrderKind) => {
    if (kind === "stop") return issue("stop", null);
    if (able(kind)) setMode(kind);
  };

  const setPace = (p: PaceChange) => {
    const id = newId();
    setAsked((a) => ({ id, pace: { ...a?.pace, ...p } }));
    void control({ id, kind: "pace", ...p }).finally(() => setAsked((a) => (a?.id === id ? null : a)));
  };

  const pace = (p: PaceChange) => {
    if (sync.pace.fixed) return say(p.speed ? t.fixedSpeed : t.fixedPause);
    setPace(p);
  };

  const manual = (unitIds: UnitId[], on: boolean) => void control({ id: newId(), kind: "manual", unitIds, manual: on });

  const openDialog = (d: Dialog) => setDialog(d);
  const closeDialog = () => setDialog(null);

  // 지휘 방식 창과 기권 창이 건 일시정지: 창을 닫든 전투 화면이 내려가든 한 번 되돌린다
  usePauseHold(dialog !== null || resigning, sync.pace, (paused) => setPace({ paused }));

  const clear = () => {
    setSelection([]);
    setContactId(null);
    setNote(null);
  };

  useEffect(() => {
    onKey.current = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      // 글자 입력은 막지 않는다. 체크박스는 Space(체크)만 가져간다
      const field = e.target instanceof HTMLElement ? e.target.closest("input, select, textarea") : null;
      if (field && !(field instanceof HTMLInputElement && field.type === "checkbox" && k !== " ")) return;
      if (k === "escape") return mode !== "select" ? setMode("select") : clear();
      if (k === " ") {
        e.preventDefault();
        if (e.target instanceof HTMLButtonElement) e.target.blur(); // 초점 둔 버튼이 keyup에서 다시 눌리지 않게
        return pace({ paused: !sync.pace.paused });
      }
      if (k in KEY_SPEEDS) return pace({ speed: KEY_SPEEDS[k], paused: false });
      if (k === "u") return setDrawer((d) => !d);
      if (!league && k in KEY_ORDERS) order(KEY_ORDERS[k]);
    };
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey.current(e);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  return (
    <div className={styles.screen}>
      <StatusBar sync={sync} map={map} link={link} onPace={pace} onRoster={() => setDrawer((d) => !d)} onDialog={openDialog} onResign={() => setResigning(true)} />
      <div className={styles.body}>
        <div className={styles.mapCol}>
          <div className={styles.map}>
            <BattleMapView
              map={map}
              sync={sync}
              unitTypes={unitTypes}
              selection={selection}
              mode={mode}
              labels={labels}
              focus={focus}
              onUnitClick={(id, shift) => {
                setContactId(null);
                setSelection((s) => (shift ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
              }}
              onContactClick={(id) => {
                const c = sync.contacts.find((x) => x.contactId === id)!;
                if (mode === "select") {
                  setSelection([]);
                  setContactId(id);
                } else issue(mode, { hex: c.hex, contactId: id });
              }}
              onHexClick={(hex) => {
                if (mode === "attack") setNote(t.attackNeedsEnemy);
                else if (mode !== "select") issue(mode, { hex });
                else clear();
              }}
              onContextMenu={(x) => {
                if (mode !== "select") setMode("select");
                else if (!league && selected.length) issue(x.contactId ? "attack" : "move", x);
              }}
            />
            <div className={styles.hud}>
              <div role="group" aria-label={ko.map.labels.title} className={styles.row}>
                <span>{ko.map.labels.title}</span>
                {(["summary", "detail", "off"] as const).map((l) => (
                  <Button key={l} variant={labels === l ? "primary" : "secondary"} aria-pressed={labels === l} onClick={() => setLabels(l)}>
                    {ko.map.labels[l]}
                  </Button>
                ))}
              </div>
              {sync.enemy.refreshMs > 0 && <EnemyAge sync={sync} at={at} />}
              <span>{t.queued(queue.count)}</span>
            </div>
            <div className={styles.dock}>
              <div className={styles.legend}>
                <MapLegend />
              </div>
              <Roster
                open={drawer}
                sync={sync}
                selection={selection}
                onClose={() => setDrawer(false)}
                onSelect={(ids) => {
                  setContactId(null);
                  setSelection(ids);
                }}
                onFocus={(hex) => setFocus({ hex })}
                onManual={league ? undefined : manual}
                onPace={pace}
              />
            </div>
          </div>
        </div>
        <SidePanel
          sync={sync}
          map={map}
          unitTypes={unitTypes}
          at={at}
          selected={selected}
          contact={contact}
          mode={mode}
          note={note}
          queue={queue}
          onOrder={league ? undefined : order}
          onManual={league ? undefined : manual}
          onSelect={(ids, add) => {
            setContactId(null);
            setSelection((s) => (add ? [...new Set([...s, ...ids])] : ids));
          }}
          onFocus={(hex) => setFocus({ hex })}
        />
      </div>
      <Modal open={dialog !== null} onClose={closeDialog} title={t.window.title}>
        {dialog && <CommandWindow sync={sync} map={map} tab={dialog} onTab={setDialog} selection={selection} setups={setups} />}
      </Modal>
      <Modal open={resigning} onClose={() => setResigning(false)} title={t.resign.title}>
        {resigning && <ResignForm resign={resign} onCancel={() => setResigning(false)} />}
      </Modal>
    </div>
  );
}

function EnemyAge({ sync, at }: { sync: BattleSync; at: number }) {
  const now = useNow(at, 100);
  return <span>{t.enemyRefresh(sync.enemy.refreshMs / 1000, ((sync.enemy.ageMs + now - at) / 1000).toFixed(1))}</span>;
}
