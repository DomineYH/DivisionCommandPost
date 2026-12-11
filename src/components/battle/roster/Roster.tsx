"use client";

import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { BattleSync, Hex, OwnUnit, UnitId } from "@/api";
import { LOW_MORALE, rows, SORTS, summary, type Sort, type Summary } from "@/components/battle/roster/rows";
import { orderText } from "@/components/battle/SidePanel";
import type { PaceChange } from "@/components/battle/StatusBar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ko } from "@/messages/ko";
import styles from "../battle.module.css";

const t = ko.battle.rosterView, b = ko.battle;
const fmt = (n: number) => Math.round(n).toLocaleString("ko-KR");
const MIN_VH = 15, MAX_VH = 75, STEP_VH = 5;
const clamp = (vh: number) => Math.min(MAX_VH, Math.max(MIN_VH, Math.round(vh)));

type Props = {
  open: boolean;
  sync: BattleSync;
  selection: UnitId[];
  onClose: () => void;
  onSelect: (ids: UnitId[]) => void;
  onFocus: (hex: Hex) => void;
  onManual: (ids: UnitId[], manual: boolean) => void;
  onPace: (p: PaceChange) => void;
};

// 부대 현황: 지도 아래에서 올라오는 서랍. 선택은 전투 화면의 것을 같이 읽고 바꾼다.
// 1인 대전(배속을 바꿀 수 있는 전투)에서만 모달로 볼 수 있고, 모달이 열린 동안 일시정지한다.
export function Roster(p: Props) {
  const [height, setHeight] = useState(40); // 화면 높이의 %
  const [folded, setFolded] = useState(false);
  const [sort, setSort] = useState<Sort>("org");
  const [asModal, setAsModal] = useState(false);
  const grab = useRef({ y: 0, height: 0 }); // 끌기 시작한 포인터 위치와 그때의 높이
  const modal = p.open && asModal && !p.sync.pace.fixed;

  // 이미 멈춰 있었으면 닫을 때도 그대로 둔다
  const hold = useEffectEvent(() => {
    if (p.sync.pace.paused) return false;
    p.onPace({ paused: true });
    return true;
  });
  const release = useEffectEvent(() => p.onPace({ paused: false }));
  useEffect(() => {
    if (!modal) return;
    const resume = hold();
    return () => {
      if (resume) release();
    };
  }, [modal]);

  if (!p.open) return null;
  const s = summary(p.sync.myUnits);
  if (modal)
    return (
      <Modal open onClose={p.onClose} title={b.roster}>
        <div className={styles.row}>
          <span className={styles.dim}>{t.modalNote}</span>
          <Button onClick={() => setAsModal(false)}>{t.asDrawer}</Button>
        </div>
        <Body {...p} s={s} sort={sort} onSort={setSort} />
      </Modal>
    );

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setHeight(clamp(grab.current.height + ((grab.current.y - e.clientY) / innerHeight) * 100));
  };
  const nudge = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === "ArrowUp" ? STEP_VH : e.key === "ArrowDown" ? -STEP_VH : 0;
    if (!d) return;
    e.preventDefault();
    setHeight((h) => clamp(h + d));
  };
  return (
    <section aria-label={b.roster} className={styles.drawer} style={folded ? undefined : { height: `${height}vh` }}>
      {!folded && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t.resize}
          aria-valuemin={MIN_VH}
          aria-valuemax={MAX_VH}
          aria-valuenow={height}
          tabIndex={0}
          className={styles.grip}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            grab.current = { y: e.clientY, height };
          }}
          onPointerMove={drag}
          onKeyDown={nudge}
        />
      )}
      <div className={styles.head}>
        <h2>{b.roster}</h2>
        {folded && <Tiles s={s} sync={p.sync} brief />}
        <div className={styles.row}>
          {!p.sync.pace.fixed && <Button onClick={() => setAsModal(true)}>{t.asModal}</Button>}
          <Button aria-expanded={!folded} onClick={() => setFolded((f) => !f)}>
            {folded ? t.unfold : t.fold}
          </Button>
          <Button onClick={p.onClose}>{b.close}</Button>
        </div>
      </div>
      {!folded && (
        <div className={styles.drawerBody}>
          <Body {...p} s={s} sort={sort} onSort={setSort} />
        </div>
      )}
    </section>
  );
}

function Tiles({ s, sync, brief }: { s: Summary; sync: BattleSync; brief?: boolean }) {
  const mode = sync.command.setup.mode;
  return (
    <dl className={styles.tiles}>
      <div>
        <dt>{t.men}</dt>
        <dd>
          {fmt(s.men)}
          {!brief && <span className={styles.dim}> ({t.lost(fmt(s.lost))})</span>}
        </dd>
      </div>
      <div>
        <dt>{t.morale}</dt>
        <dd data-low={s.morale !== null && s.morale < LOW_MORALE}>{s.morale ?? t.none}</dd>
      </div>
      <div>
        <dt>{t.ready}</dt>
        <dd>{t.of(s.ready, s.maneuver)}</dd>
      </div>
      <div>
        <dt>{t.ammo}</dt>
        <dd>{s.ammo === null ? t.none : t.percent(s.ammo)}</dd>
      </div>
      {!brief && (
        <div>
          <dt>{t.command}</dt>
          <dd>
            {b.setupModes[mode]}
            {mode !== "manual" && ` · ${t.manualCount(s.manual)}`}
          </dd>
        </div>
      )}
    </dl>
  );
}

type BodyProps = Props & { s: Summary; sort: Sort; onSort: (s: Sort) => void };

function Body({ sync, selection, s, sort, onSort, onSelect, onFocus, onManual }: BodyProps) {
  const ai = sync.command.setup.mode !== "manual" ? b.setupModes[sync.command.setup.mode] : null;
  const picked = sync.myUnits.filter((u) => selection.includes(u.id) && u.status !== "destroyed");
  const toManual = picked.filter((u) => !u.manual), toAi = picked.filter((u) => u.manual);
  const toggle = (ids: UnitId[], on: boolean) =>
    onSelect(on ? [...new Set([...selection, ...ids])] : selection.filter((id) => !ids.includes(id)));
  return (
    <>
      <Tiles s={s} sync={sync} />
      <div className={styles.row}>
        <div role="group" aria-label={t.sort} className={styles.row}>
          <span className={styles.dim}>{t.sort}</span>
          {SORTS.map((k) => (
            <Button key={k} variant={sort === k ? "primary" : "secondary"} aria-pressed={sort === k} onClick={() => onSort(k)}>
              {t.sorts[k]}
            </Button>
          ))}
        </div>
        <span className={styles.dim}>{t.picked(picked.length)}</span>
        {ai && toManual.length > 0 && <Button onClick={() => onManual(toManual.map((u) => u.id), true)}>{b.toManual}</Button>}
        {ai && toAi.length > 0 && <Button onClick={() => onManual(toAi.map((u) => u.id), false)}>{b.toAi(ai)}</Button>}
      </div>
      <table aria-label={t.table} className={styles.roster}>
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
          {rows(sync.myUnits, sort).map((r) => {
            if (r.kind === "group") {
              const name = r.group || b.noGroup, all = r.ids.length > 0 && r.ids.every((id) => selection.includes(id));
              return (
                <tr key={`group:${r.group}`} className={styles.groupRow}>
                  <td>
                    <input type="checkbox" aria-label={t.pickGroup(name)} checked={all} disabled={!r.ids.length} onChange={() => toggle(r.ids, !all)} />
                  </td>
                  <th scope="rowgroup" colSpan={8}>
                    {name}
                  </th>
                </tr>
              );
            }
            // 와해된 부대는 고를 수도 명령할 수도 없다: 누르면 그 자리로 지도만 옮긴다
            const u = r.unit, gone = u.status === "destroyed", on = !gone && selection.includes(u.id);
            return (
              <tr
                key={u.id}
                data-picked={on}
                data-gone={gone}
                onClick={() => {
                  if (!gone) onSelect([u.id]);
                  onFocus(u.hex);
                }}
              >
                <td>
                  <input
                    type="checkbox"
                    aria-label={t.pickUnit(u.name)}
                    checked={on}
                    disabled={gone}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggle([u.id], !on)}
                  />
                </td>
                <td>
                  {/* 키보드로도 행을 고른다: 누르면 행의 click으로 올라간다 */}
                  <button type="button" className={styles.unitName}>
                    {u.name}
                  </button>
                </td>
                <td>{ko.map.branch[u.branch]}</td>
                <td>
                  <span className={styles.cellBar}>
                    <span className={styles.meter}>
                      <span style={{ width: `${Math.round((100 * u.strength) / u.strengthMax)}%` }} />
                    </span>
                    {fmt(u.strength)}/{fmt(u.strengthMax)}
                  </span>
                </td>
                <td data-low={u.morale < LOW_MORALE}>{Math.round(u.morale)}</td>
                <td>{u.entrench}/3</td>
                <td>{u.ammoMax === null ? t.none : `${u.ammo ?? 0}/${u.ammoMax}`}</td>
                <td>{gone ? t.none : orderText(u)}</td>
                <td>{gone ? <Badge tone="danger">{t.destroyed}</Badge> : <Command unit={u} ai={ai} onManual={onManual} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function Command({ unit, ai, onManual }: { unit: OwnUnit; ai: string | null; onManual: Props["onManual"] }) {
  if (!ai) return <span className={styles.dim}>{b.setupModes.manual}</span>;
  return (
    <span className={styles.row}>
      <Badge tone={unit.manual ? "neutral" : "success"}>{unit.manual ? b.manualMark : ai}</Badge>
      <Button
        onClick={(e) => {
          e.stopPropagation();
          onManual([unit.id], !unit.manual);
        }}
      >
        {unit.manual ? b.toAi(ai) : b.toManual}
      </Button>
    </span>
  );
}
