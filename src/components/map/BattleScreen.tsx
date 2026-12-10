"use client";

import { useEffect, useState } from "react";
import { getGameApi, type BattleMap, type BattleSync, type Hex, type MatchId, type UnitId, type UnitType } from "@/api";
import { BattleMapView, type LabelMode, type MapMode } from "@/components/map/BattleMapView";
import type { FixtureQuery } from "@/components/map/fixtureQuery";
import { MapLegend } from "@/components/map/MapLegend";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./BattleScreen.module.css";

const MATCH = "demo" as MatchId;
const POLL_MS = 1000;
type Loaded = { map: BattleMap; sync: BattleSync; unitTypes: UnitType[] };

// 전투 화면 틀과 명령 패널은 #26. 여기서는 지도, 범례, 라벨 단계, 지도 입력 확인만 둔다.
// fixture가 있으면 렌더러 측정용 고정 자료(부대 표지 n개)를 그린다(fixtureQuery.ts).
export function BattleScreen({ fixture }: { fixture: FixtureQuery | null }) {
  const [data, setData] = useState<Loaded | null>(null);
  const mode: MapMode = fixture?.mode ?? "select"; // 명령 모드 전환은 #26
  const [labels, setLabels] = useState<LabelMode>("summary");
  const [selection, setSelection] = useState<UnitId[]>([]);
  const [lastHex, setLastHex] = useState<{ hex: Hex; right: boolean } | null>(null);

  useEffect(() => {
    if (fixture) {
      import("@/components/map/fixture").then((f) => {
        setData({ map: f.fixtureMap(), sync: f.fixtureSync(fixture.n, { night: fixture.night }), unitTypes: f.fixtureUnitTypes });
      });
      return;
    }
    const api = getGameApi();
    let dead = false, map: BattleMap | null = null, unitTypes: UnitType[] = [], rev = -1;
    const pull = async () => {
      const s = await api.sync(MATCH);
      if (dead || s.phase !== "battle" || s.rev < rev) return;
      rev = s.rev;
      map ??= await api.map(s.mapId);
      if (!unitTypes.length) unitTypes = (await api.catalog()).unitTypes;
      if (!dead) setData({ map, sync: s, unitTypes });
    };
    pull();
    const timer = setInterval(pull, POLL_MS);
    const unsubscribe = api.onNotify({ kind: "match", matchId: MATCH }, pull);
    return () => {
      dead = true;
      clearInterval(timer);
      unsubscribe();
    };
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
