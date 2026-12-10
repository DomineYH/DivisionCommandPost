"use client";

import { useEffect, useRef } from "react";
import type { ContactId, Hex, UnitId } from "@/api";
import { ko } from "@/messages/ko";
import type { ContextTarget, MapScene, SceneInput } from "@/components/map/scene";

export type { ContextTarget, LabelMode, MapMode } from "@/components/map/scene";

export type BattleMapViewProps = SceneInput & {
  onHexClick?: (hex: Hex) => void;
  onUnitClick?: (id: UnitId, shift: boolean) => void;
  onContactClick?: (id: ContactId) => void;
  onContextMenu?: (target: ContextTarget) => void;
};

const ZOOM_STEP = 1.25;

// 전투 지도. 카메라는 안에서, 선택·명령 모드·라벨 단계는 밖에서 갖는다. Pixi는 브라우저에서만 불러온다.
export function BattleMapView(props: BattleMapViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MapScene | null>(null);
  const latest = useRef(props);
  const { map, sync, unitTypes, selection, mode, labels } = props;

  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    let dead = false;
    import("@/components/map/scene").then(async ({ MapScene }) => {
      if (dead || !host.current) return;
      const s = await MapScene.create(host.current, {
        hexClick: (h) => latest.current.onHexClick?.(h),
        unitClick: (id, shift) => latest.current.onUnitClick?.(id, shift),
        contactClick: (id) => latest.current.onContactClick?.(id),
        contextMenu: (t) => latest.current.onContextMenu?.(t),
      });
      if (dead) return s.destroy();
      scene.current = s;
      s.update(latest.current);
    });
    return () => {
      dead = true;
      scene.current?.destroy();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    scene.current?.update({ map, sync, unitTypes, selection, mode, labels });
  }, [map, sync, unitTypes, selection, mode, labels]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={host} role="img" aria-label={ko.map.label} style={{ position: "absolute", inset: 0, cursor: mode === "select" ? "default" : "crosshair" }} />
      <div style={{ position: "absolute", top: 8, right: 8, display: "flex", gap: 4 }}>
        <button type="button" aria-label={ko.map.zoomIn} onClick={() => scene.current?.zoomBy(ZOOM_STEP)}>+</button>
        <button type="button" aria-label={ko.map.zoomOut} onClick={() => scene.current?.zoomBy(1 / ZOOM_STEP)}>−</button>
        <button type="button" onClick={() => scene.current?.fit()}>{ko.map.fit}</button>
      </div>
    </div>
  );
}
