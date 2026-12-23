"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { getGameApi, type Catalog, type UnitType } from "@/api";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { StatValue } from "@/components/units/StatValue";
import { selectEntry } from "@/components/units/selection";
import { ko } from "@/messages/ko";
import styles from "./UnitCodex.module.css";

const t = ko.units;
const statKeys = Object.keys(t.stats) as (keyof UnitType["stats"])[];

export function UnitCodex() {
  const params = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getGameApi().catalog().then(setCatalog, () => setFailed(true));
  }, []);

  if (failed) return <p role="alert">{t.loadError}</p>;
  if (!catalog) return <p>{t.loading}</p>;

  const { faction, unit } = selectEntry(catalog, params.get("unit"), params.get("faction"));

  return (
    <div className={styles.codex}>
      <nav aria-label={t.factionsLabel} className={styles.factions}>
        <ul>
          {catalog.factions.map((f) => (
            <li key={f.id}>
              <Link href={`/units?faction=${f.id}`} aria-current={f.id === faction ? "true" : undefined}>
                {f.name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label={t.listLabel} className={styles.list}>
        <ul>
          {catalog.unitTypes
            .filter((u) => u.faction === faction)
            .map((u) => (
              <li key={u.id}>
                <Link href={`/units?unit=${u.id}`} aria-current={u.id === unit.id ? "true" : undefined}>
                  {u.name}
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      <article className={styles.detail}>
        <Panel title={unit.name}>
          <dl className={styles.facts}>
            <dt>{t.description}</dt>
            <dd>{unit.description}</dd>
            <dt>{t.organization}</dt>
            <dd>{unit.organization}</dd>
            <dt>{t.cost}</dt>
            <dd>
              <StatValue stat={{ value: unit.cost, ...unit.costBasis }} />
            </dd>
            <dt>{t.cap}</dt>
            <dd>
              <StatValue stat={{ value: unit.cap, ...unit.capBasis }} />
            </dd>
          </dl>
          <Table>
            <caption>{t.statsCaption}</caption>
            <tbody>
              {statKeys.map((k) => {
                const stat = unit.stats[k];
                return (
                  <tr key={k}>
                    <th scope="row">{t.stats[k]}</th>
                    <td>{stat ? <StatValue stat={stat} /> : t.notApplicable}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Panel>
      </article>
      <div className={styles.legend}>
        <Panel title={t.gradesTitle}>
          <dl className={styles.grades}>
            {Object.entries(t.grades).map(([g, def]) => (
              <div key={g}>
                <dt>{g}</dt>
                <dd>{def}</dd>
              </div>
            ))}
          </dl>
          <p className={styles.note}>{t.estimatedNote}</p>
          <p className={styles.note}>{t.ruledNote}</p>
        </Panel>
      </div>
    </div>
  );
}
