"use client";

import { useEffect, useState } from "react";
import type { BattleMap, BattleSync, Hex, UnitId, UnitType } from "@/api";
import { BattleMapView, type LabelMode, type MapMode } from "@/components/map/BattleMapView";
import type { FixtureQuery } from "@/components/map/fixtureQuery";
import { MapLegend } from "@/components/map/MapLegend";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./BattleScreen.module.css";

type Loaded = { map: BattleMap; sync: BattleSync; unitTypes: UnitType[] };

// 렌더러 측정용 고정 자료(부대 표지 n개)를 지도, 범례, 라벨 단계, 지도 입력 확인과 함께 그린다(fixtureQuery.ts).
// 실제 경기 화면은 BattleView다(#26).
export function BattleScreen({ fixture }: { fixture: FixtureQuery }) {
  const [data, setData] = useState<Loaded | null>(null);
  const mode: MapMode = fixture.mode;
  const [labels, setLabels] = useState<LabelMode>("summary");
  const [selection, setSelection] = useState<UnitId[]>([]);
  const [lastHex, setLastHex] = useState<{ hex: Hex; right: boolean } | null>(null);

  useEffect(() => {
    import("@/components/map/fixture").then((f) => {
      setData({ map: f.fixtureMap(), sync: f.fixtureSync(fixture.n, { night: fixture.night }), unitTypes: f.fixtureUnitTypes });
    });
  }, [fixture]);

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <h1>{ko.battle.title}</h1>
        <div role="group" aria-label={ko.map.labels.title} className={styles.group}>
          <span>{ko.map.labels.title}</span>
          {(["summary", "detail", "off"] as const).map((l) => (
            <Button key={l} variant={labels === l ? "primary" : "secondary"} aria-pressed={labels === l} onClick={() => setLabels(l)}>
              {ko.map.labels[l]}
            </Button>
          ))}
        </div>
        <output>{lastHex && ko.map.lastHex(lastHex.hex.q, lastHex.hex.r, lastHex.right)}</output>
      </div>
      <div className={styles.body}>
        <div className={styles.map}>
          {data && (
            <BattleMapView
              {...data}
              selection={selection}
              mode={mode}
              labels={labels}
              onUnitClick={(id, shift) => setSelection((s) => (shift ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]))}
              onHexClick={(hex) => {
                setSelection([]);
                setLastHex({ hex, right: false });
              }}
              onContextMenu={(t) => setLastHex({ hex: t.hex, right: true })}
            />
          )}
        </div>
        <aside className={styles.side}>
          <MapLegend />
        </aside>
      </div>
    </div>
  );
}
