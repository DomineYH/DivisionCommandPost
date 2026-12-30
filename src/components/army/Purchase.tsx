import Link from "next/link";
import type { Faction, FactionId, Side, UnitType } from "@/api";
import { canAdd, type Counts } from "@/components/army/budget";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./army.module.css";

const t = ko.army;

// 이 공방에서 진영이 받는 보정의 글. 보정이 없으면 빈 글이다
export function bonusText(f: Faction, side: Side, form: "label" | "note"): string {
  const [value, none] = side === "attacker" ? [f.attackerPoints, 0] : [f.defenderCreditPct / 100, 1];
  return value === none ? "" : t.bonus[side][form](value);
}

// 시대가 다른 조합과 같은 진영끼리도 고를 수 있다. 상대 진영은 양측 편성 제출 뒤에 공개된다 (#11)
export function FactionPicker({ factions, side, value, onChange }: { factions: Faction[]; side: Side; value: FactionId; onChange: (f: FactionId) => void }) {
  return (
    <fieldset className={styles.factions}>
      <legend>{t.faction}</legend>
      {factions.map((f) => (
        <label key={f.id} className={styles.faction}>
          <input type="radio" name="faction" checked={value === f.id} onChange={() => onChange(f.id)} />
          <strong>{f.name}</strong>
          <span className={styles.note}>{t.era(f.era)}</span>
          {bonusText(f, side, "label") && <span>{bonusText(f, side, "label")}</span>}
        </label>
      ))}
    </fieldset>
  );
}

// onChange가 없으면 보기만 한다(리그전 표준 편성)
export function UnitTable({ types, counts, credits, onChange }: { types: UnitType[]; counts: Counts; credits: number; onChange?: (c: Counts) => void }) {
  const set = (u: UnitType, n: number) => onChange?.({ ...counts, [u.id]: n });
  return (
    <>
      <p className={styles.note}>{t.codexHint}</p>
      <Table>
        <thead>
          <tr>
            {Object.values(t.columns).map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {types.map((u) => {
            const n = counts[u.id] ?? 0;
            return (
              <tr key={u.id}>
                <th scope="row">
                  <Link href={`/units?unit=${u.id}`} target="_blank">
                    {u.name}
                  </Link>
                </th>
                <td>{ko.map.branch[u.branch]}</td>
                <td>{u.cost}</td>
                <td>{u.cap}</td>
                <td>
                  {onChange ? (
                    <span className={styles.stepper}>
                      <button type="button" aria-label={t.less(u.name)} disabled={n === 0} onClick={() => set(u, n - 1)}>
                        −
                      </button>
                      <output>{n}</output>
                      <button type="button" aria-label={t.more(u.name)} disabled={!canAdd(types, counts, credits, u)} onClick={() => set(u, n + 1)}>
                        +
                      </button>
                    </span>
                  ) : (
                    n
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {onChange && <p className={styles.note}>{t.blockedNote}</p>}
    </>
  );
}
