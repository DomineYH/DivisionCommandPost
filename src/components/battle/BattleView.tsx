"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getGameApi, type BattleMap, type BattleSync, type Command, type CommandId, type ContactId, type ControlRequest, type Hex, type MatchId, type Speed, type UnitId, type UnitType } from "@/api";
import { ableFor, commandsFor, settle, type OrderKind, type Target } from "@/components/battle/orders";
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

// 전투 화면: 위 상태바 + 지도(아래에서 올라오는 부대 현황 서랍 자리) + 오른쪽 명령 패널.
// 전장은 서버(sync)가 갖고, 화면은 선택·명령 모드와 아직 응답을 못 받은 보낸 명령만 갖는다.
export function BattleView({ matchId }: { matchId: MatchId }) {
  const [view, setView] = useState<View>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [link, setLink] = useState(true);
  const [outbox, setOutbox] = useState<Command[]>([]);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const sent = useRef<Command[]>([]); // 응답(acks)을 받기 전까지 매 sync에 같은 id로 다시 싣는다
  const pull = useRef<() => void>(() => {});
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    const api = getGameApi();
    let map: BattleMap | null = null, unitTypes: UnitType[] = [], rev = -1;
    const say = (text: string) => setToast((x) => ({ text, n: (x?.n ?? 0) + 1 }));
    const read = async () => {
      const commands = sent.current;
      try {
        const s = await api.sync(matchId, commands.length ? { commands } : undefined);
        if (!live.current) return;
        setLink(true);
        const { left, rejected } = settle(sent.current, s.acks);
        if (left.length !== sent.current.length) setOutbox((sent.current = left));
        for (const r of rejected) {
          const unitId = commands.find((c) => c.id === r.id)?.unitId;
          const name = s.phase === "battle" ? (s.myUnits.find((u) => u.id === unitId)?.name ?? "") : "";
          if (!r.accepted) say(t.rejected(name, t.reject[r.reason]));
        }
        if (s.rev < rev) return;
        rev = s.rev;
        if (s.phase !== "battle") return setView({ status: s.phase === "ended" ? "ended" : "waiting" });
        map ??= await api.map(s.mapId);
        if (!unitTypes.length) unitTypes = (await api.catalog()).unitTypes;
        if (live.current) setView({ status: "battle", map, sync: s, unitTypes, at: performance.now() });
      } catch {
        if (!live.current) return;
        setLink(false);
        setView((v) => (v.status === "loading" ? { status: "error" } : v));
      }
    };
    pull.current = () => void read();
    void read();
    const timer = setInterval(read, POLL_MS);
    const off = api.onNotify({ kind: "match", matchId }, pull.current);
    return () => {
      live.current = false;
      clearInterval(timer);
      off();
    };
  }, [matchId, reload]);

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
        matchId={matchId}
        link={link}
        outbox={outbox}
        say={(text) => setToast((x) => ({ text, n: (x?.n ?? 0) + 1 }))}
        send={(cmds) => {
          setOutbox((sent.current = [...sent.current, ...cmds]));
          pull.current();
        }}
        control={(req) =>
          getGameApi()
            .control(matchId, req)
            .then((ack) => {
              if (!live.current) return;
              if (!ack.accepted) setToast((x) => ({ text: t.reject[ack.reason], n: (x?.n ?? 0) + 1 }));
              pull.current();
            })
            .catch(() => live.current && setLink(false))
        }
      />
      {toast && <Toast key={toast.n}>{toast.text}</Toast>}
    </>
  );
}

type BattleProps = Loaded & {
  matchId: MatchId;
  link: boolean;
  outbox: Command[];
  say: (text: string) => void;
  send: (cmds: Command[]) => void;
  control: (req: ControlRequest) => void;
};

function Battle({ map, sync, unitTypes, at, link, outbox, say, send, control }: BattleProps) {
  const [selection, setSelection] = useState<UnitId[]>([]);
  const [contactId, setContactId] = useState<ContactId | null>(null);
  const [mode, setMode] = useState<MapMode>("select");
  const [labels, setLabels] = useState<LabelMode>("summary");
  const [note, setNote] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ hex: Hex } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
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

  const pace = (p: PaceChange) => {
    if (sync.pace.fixed) return say(p.speed ? t.fixedSpeed : t.fixedPause);
    control({ id: newId(), kind: "pace", ...p });
  };

  const clear = () => {
    setSelection([]);
    setContactId(null);
    setNote(null);
  };

  useEffect(() => {
    onKey.current = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, select, textarea")) return;
      const k = e.key.toLowerCase();
      if (k === "escape") return mode !== "select" ? setMode("select") : clear();
      if (k === " ") {
        e.preventDefault();
        if (e.target instanceof HTMLButtonElement) e.target.blur(); // 초점 둔 버튼이 keyup에서 다시 눌리지 않게
        return pace({ paused: !sync.pace.paused });
      }
      if (k in KEY_SPEEDS) return pace({ speed: KEY_SPEEDS[k], paused: false });
      if (k === "u") return setDrawer((d) => !d);
      if (k in KEY_ORDERS) order(KEY_ORDERS[k]);
    };
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey.current(e);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  return (
    <div className={styles.screen}>
      <StatusBar sync={sync} mapName={map.name} link={link} onPace={pace} onRoster={() => setDrawer((d) => !d)} onDialog={setDialog} />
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
                else if (selected.length) issue(x.contactId ? "attack" : "move", x);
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
              <EnemyAge sync={sync} at={at} />
              <span>{t.queued(outbox.length + sync.pending.length)}</span>
            </div>
            <div className={styles.legend}>
              <MapLegend />
            </div>
          </div>
          {drawer && (
            <section aria-label={t.roster} className={styles.drawer}>
              <div className={styles.head}>
                <h2>{t.roster}</h2>
                <Button onClick={() => setDrawer(false)}>{t.close}</Button>
              </div>
              <p className={styles.dim}>{t.later}</p>
            </section>
          )}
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
          outbox={outbox}
          onOrder={order}
          onManual={(unitIds, manual) => control({ id: newId(), kind: "manual", unitIds, manual })}
          onSelect={(ids, add) => {
            setContactId(null);
            setSelection((s) => (add ? [...new Set([...s, ...ids])] : ids));
          }}
          onFocus={(hex) => setFocus({ hex })}
        />
      </div>
      <Modal open={dialog !== null} onClose={() => setDialog(null)} title={dialog === "aiLog" ? t.aiLog : t.commandSetup}>
        <p>{t.later}</p>
      </Modal>
    </div>
  );
}

function EnemyAge({ sync, at }: { sync: BattleSync; at: number }) {
  const now = useNow(at, 100);
  return <span>{t.enemyRefresh(sync.enemy.refreshMs / 1000, ((sync.enemy.ageMs + now - at) / 1000).toFixed(1))}</span>;
}
