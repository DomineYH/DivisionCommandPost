"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import type { BattleEvent, BattleMap, BattleSync, EnemyContact, Hex, OwnUnit, UnitId, UnitType } from "@/api";
import { ableFor, gameClock, type OrderKind } from "@/components/battle/orders";
import type { Queue } from "@/components/battle/outbox";
import type { MapMode } from "@/components/map/BattleMapView";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./battle.module.css";

const t = ko.battle;
const ORDERS: OrderKind[] = ["move", "attack", "stop", "fire", "patrol"];
const LOG_MAX = 40;
const fmt = (n: number) => Math.round(n).toLocaleString("ko-KR");

// 지역 시계: 막대와 "N초 전"만 다시 그린다(화면 전체를 매 틱 다시 그리지 않게)
export function useNow(start: number, ms: number) {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return Math.max(now, start);
}

type Props = {
  sync: BattleSync;
  map: BattleMap;
  unitTypes: UnitType[];
  at: number; // sync를 받은 performance.now()
  selected: OwnUnit[];
  contact: EnemyContact | null;
  mode: MapMode;
  note: string | null;
  queue: Queue;
  // 없으면 사람이 명령할 수 없는 전투(리그전)
  onOrder?: (kind: OrderKind) => void;
  onManual?: (ids: UnitId[], manual: boolean) => void;
  onSelect: (ids: UnitId[], add: boolean) => void;
  onFocus: (hex: Hex) => void;
};

export function SidePanel(p: Props) {
  const { onOrder } = p;
  const nameOf = (id: string) => p.sync.myUnits.find((u) => u.id === id)?.name ?? "";
  return (
    <aside aria-label={t.panel} className={styles.panel}>
      <Section title={t.selection}>
        <Selection {...p} />
        <Groups units={p.sync.myUnits.filter((u) => u.status !== "destroyed")} onSelect={p.onSelect} />
      </Section>
      {onOrder && (
        <Section title={t.commands}>
          <div className={styles.orders}>
            {ORDERS.map((k) => (
              <Button
                key={k}
                variant={p.mode === k ? "primary" : "secondary"}
                aria-pressed={p.mode === k}
                aria-keyshortcuts={t.keys[k]}
                data-blocked={p.selected.length > 0 && ableFor(p.selected, k).length === 0}
                onClick={() => onOrder(k)}
              >
                {ko.map.command[k]} <kbd>{t.keys[k]}</kbd>
              </Button>
            ))}
          </div>
          {p.mode !== "select" && <p role="status" className={styles.aim}>{t.aim[p.mode]}</p>}
          {p.note && <p role="alert" className={styles.note}>{p.note}</p>}
        </Section>
      )}
      <Section title={t.pending} aside={String(p.queue.count)}>
        {p.queue.count === 0 ? (
          <p className={styles.dim}>{t.noPending}</p>
        ) : (
          <ul className={styles.list}>
            {p.queue.sending.map((c) => (
              <li key={c.id}>
                <span>{t.pendingRow(nameOf(c.unitId), ko.map.command[c.type])}</span>
                <span className={styles.dim}>{t.sending}</span>
              </li>
            ))}
            {p.queue.pending.map((x) => (
              <PendingRow key={x.command.id} label={t.pendingRow(nameOf(x.command.unitId), ko.map.command[x.command.type])} at={p.at} dueAt={p.at + x.appliesInMs} />
            ))}
          </ul>
        )}
      </Section>
      <Section title={t.objectives}>
        <ul className={styles.list}>
          {p.map.objectives.map((o) => {
            const mine = p.sync.objectives.find((x) => x.id === o.id)?.owner === p.sync.mySide;
            return (
              <li key={o.id}>
                <span>{t.objective(o.points, o.name)}</span>
                <span className={mine ? styles.mine : styles.theirs}>{mine ? t.held.mine : t.held.enemy}</span>
              </li>
            );
          })}
        </ul>
      </Section>
      <Section title={t.log} aside={t.logNote}>
        <Log {...p} nameOf={nameOf} />
      </Section>
    </aside>
  );
}

function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.section}>
      <div className={styles.head}>
        <h2 id={id}>{title}</h2>
        {aside && <span>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

// 막대는 처음 본 남은 시간에서 0까지 줄어든다
function PendingRow({ label, at, dueAt }: { label: string; at: number; dueAt: number }) {
  const [total] = useState(Math.max(1, dueAt - at));
  const now = useNow(at, 100), left = Math.max(0, dueAt - now);
  return (
    <li>
      <span>{label}</span>
      <span className={styles.dim}>{t.secLeft((left / 1000).toFixed(1))}</span>
      <span className={styles.bar} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.round(left)}>
        <span style={{ width: `${(100 * left) / total}%` }} />
      </span>
    </li>
  );
}

function Selection({ sync, unitTypes, selected, contact, onOrder, onManual, onSelect }: Props) {
  const ai = sync.command.setup.mode !== "manual" ? t.setupModes[sync.command.setup.mode] : null;
  if (contact)
    return (
      <>
        <h3>{t.enemyMark}</h3>
        {contact.level === "identified" ? (
          <p>
            {ko.map.branch[contact.branch]} {t.approx(fmt(contact.strengthApprox))} · {contact.entrenched ? `${ko.map.entrenched} · ` : ""}
            {contact.moving ? ko.map.moving : ko.map.halted}
          </p>
        ) : (
          <p>
            {ko.map.unidentified} — {t.unidentifiedHelp}
          </p>
        )}
        {onOrder && <p className={styles.dim}>{t.enemyHelp}</p>}
      </>
    );
  if (!selected.length)
    return (
      <>
        <h3>{t.noneTitle}</h3>
        <p className={styles.dim}>{onOrder ? t.noneHelp : t.leagueHelp}</p>
      </>
    );
  const toAi = selected.filter((u) => u.manual), toManual = selected.filter((u) => !u.manual);
  const command = ai && (
    <div className={styles.row}>
      <Badge tone={toManual.length ? "success" : "neutral"}>{toManual.length ? t.aiCommand(ai) : t.manualMark}</Badge>
      {onManual && toManual.length > 0 && <Button onClick={() => onManual(toManual.map((u) => u.id), true)}>{t.toManual}</Button>}
      {onManual && toAi.length > 0 && <Button onClick={() => onManual(toAi.map((u) => u.id), false)}>{t.toAi(ai)}</Button>}
    </div>
  );
  if (selected.length > 1) {
    const men = selected.reduce((a, u) => a + u.strength, 0), max = selected.reduce((a, u) => a + u.strengthMax, 0);
    return (
      <>
        <h3>{t.many(selected.length)}</h3>
        <ul className={styles.chips}>
          {selected.map((u) => (
            <li key={u.id}>
              <button type="button" aria-label={t.onlyThis(u.name)} onClick={() => onSelect([u.id], false)}>
                {u.name}
              </button>
            </li>
          ))}
        </ul>
        {command}
        <dl className={styles.stats}>
          <Stat label={t.totalStrength} value={`${fmt(men)}/${fmt(max)}`} ratio={men / max} />
          <Stat label={t.avgMorale} value={String(Math.round(selected.reduce((a, u) => a + u.morale, 0) / selected.length))} />
        </dl>
      </>
    );
  }
  const u = selected[0], size = unitTypes.find((x) => x.id === u.typeId)?.size;
  return (
    <>
      <h3>{u.name}</h3>
      <p>
        {ko.map.branch[u.branch]}
        {size ? ` · ${size}` : ""} · {t.at(u.hex.q, u.hex.r)}
      </p>
      <p>
        {t.current} {orderText(u)}
        {u.patrol ? ` · ${t.patrolOut}` : ""}
      </p>
      {command}
      <dl className={styles.stats}>
        <Stat label={t.strength} value={`${fmt(u.strength)}/${fmt(u.strengthMax)}`} ratio={u.strength / u.strengthMax} />
        <Stat label={t.morale} value={String(Math.round(u.morale))} ratio={u.morale / 100} />
        <Stat label={t.entrench} value={`${u.entrench}/3`} />
        {u.ammoMax !== null && <Stat label={t.ammo} value={`${u.ammo ?? 0}/${u.ammoMax}`} />}
      </dl>
    </>
  );
}

function Groups({ units, onSelect }: { units: OwnUnit[]; onSelect: Props["onSelect"] }) {
  const groups = [...new Set(units.map((u) => u.group))];
  return (
    <div role="group" aria-label={t.groups} className={styles.groups}>
      <span className={styles.dim}>{t.groups}</span>
      {groups.map((g) => (
        <Button key={g} onClick={(e) => onSelect(units.filter((u) => u.group === g).map((u) => u.id), e.shiftKey)}>
          {g || t.noGroup}
        </Button>
      ))}
    </div>
  );
}

export function orderText(u: OwnUnit) {
  const o = u.order;
  return o.type === "move" ? `${t.orders.move} ${t.at(o.to.q, o.to.r)}` : o.type === "fire" ? `${t.orders.fire} ${t.at(o.at.q, o.at.r)}` : t.orders[o.type];
}

function Stat({ label, value, ratio }: { label: string; value: string; ratio?: number }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {ratio !== undefined && (
          <span className={styles.meter}>
            <span style={{ width: `${Math.round(100 * Math.min(1, ratio))}%` }} />
          </span>
        )}
        {value}
      </dd>
    </>
  );
}

function Log({ sync, map, onFocus, nameOf }: Props & { nameOf: (id: string) => string }) {
  const events = sync.events.slice(-LOG_MAX).reverse();
  if (!events.length) return <p className={styles.dim}>{t.noLog}</p>;
  return (
    <ul className={styles.log}>
      {events.map((e) => {
        const [text, hex] = eventLine(e, map, sync, nameOf), time = gameClock(map, e.at).hhmm;
        return (
          <li key={e.seq}>
            {hex ? (
              <button type="button" onClick={() => onFocus(hex)}>
                <time>{time}</time> {text} {t.at(hex.q, hex.r)}
              </button>
            ) : (
              <span>
                <time>{time}</time> {text}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function eventLine(e: BattleEvent, map: BattleMap, sync: BattleSync, nameOf: (id: string) => string): [string, Hex | null] {
  const E = t.events;
  switch (e.kind) {
    case "engagement":
      return [E.engagement(nameOf(e.unitId)), e.hex];
    case "shelling":
      return [e.by === "mine" ? E.shellingMine : E.shellingEnemy, e.hex];
    case "retreat":
      return [e.who === "mine" ? E.retreatMine(nameOf(e.unitId)) : E.retreatEnemy, e.hex];
    case "objective": {
      const o = map.objectives.find((x) => x.id === e.objectiveId);
      return [E.objective(o?.name ?? e.objectiveId, e.owner === sync.mySide ? t.held.mine : t.held.enemy), o?.hex ?? null];
    }
    case "command_failed":
      return [E.failed(t.reject[e.reason]), null];
  }
}
