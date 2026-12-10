"use client";

import { useEffect, useState } from "react";
import { getGameApi, type BattleMap, type BattleSync, type Hex, type MatchId, type UnitId, type UnitType } from "@/api";
import { BattleMapView, type LabelMode, type MapMode } from "@/components/map/BattleMapView";
import { MapLegend } from "@/components/map/MapLegend";
import { ko } from "@/messages/ko";
import shell from "@/styles/shell.module.css";

const MATCH = "demo" as MatchId;
const POLL_MS = 1000;
type Loaded = { map: BattleMap; sync: BattleSync; unitTypes: UnitType[] };

// 전투 화면 틀과 명령 패널은 #26. 여기서는 지도, 범례, 라벨 단계, 지도 입력 확인만 둔다.
// ?fixture=200 은 렌더러 측정용 고정 자료(부대 표지 n개)를 그린다. &night=1, &mode=patrol 등을 붙일 수 있다.
export default function BattlePage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [mode, setMode] = useState<MapMode>("select");
  const [labels, setLabels] = useState<LabelMode>("summary");
  const [selection, setSelection] = useState<UnitId[]>([]);
  const [lastHex, setLastHex] = useState<{ hex: Hex; right: boolean } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const n = Number(q.get("fixture"));
    if (n > 0) {
      import("@/components/map/fixture").then((f) => {
        setData({ map: f.fixtureMap(), sync: f.fixtureSync(n, { night: q.get("night") === "1" }), unitTypes: f.fixtureUnitTypes });
        setMode((q.get("mode") as MapMode | null) ?? "select");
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
  }, []);

  return (
    <div className={shell.fullWidth}>
      <h1>{ko.battle.title}</h1>
      <div role="group" aria-label={ko.map.labels.title}>
        {ko.map.labels.title}{" "}
        {(["summary", "detail", "off"] as const).map((l) => (
          <button key={l} type="button" aria-pressed={labels === l} onClick={() => setLabels(l)}>
            {ko.map.labels[l]}
          </button>
        ))}{" "}
        <output>{lastHex && ko.map.lastHex(lastHex.hex.q, lastHex.hex.r, lastHex.right)}</output>
      </div>
      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1, height: 640 }}>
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
        <MapLegend />
      </div>
    </div>
  );
}
