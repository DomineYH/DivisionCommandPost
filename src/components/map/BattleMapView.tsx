"use client";

import { useEffect, useRef } from "react";
import type { ContactId, Hex, UnitId } from "@/api";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./BattleMapView.module.css";
import type { ContextTarget, MapScene, SceneInput } from "@/components/map/scene";

export type { ContextTarget, LabelMode, MapMode } from "@/components/map/scene";

export type BattleMapViewProps = SceneInput & {
  onHexClick?: (hex: Hex) => void;
  onUnitClick?: (id: UnitId, shift: boolean) => void;
  onContactClick?: (id: ContactId) => void;
  onContextMenu?: (target: ContextTarget) => void;
  focus?: { hex: Hex } | null; // 바뀔 때마다 그 칸을 가운데로 옮긴다(같은 칸도 새 객체면 다시)
};

const ZOOM_STEP = 1.25;

// 전투 지도. 카메라는 안에서, 선택·명령 모드·라벨 단계는 밖에서 갖는다. Pixi는 브라우저에서만 불러온다.
export function BattleMapView(props: BattleMapViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MapScene | null>(null);
  const latest = useRef(props);
  const { map, sync, unitTypes, selection, mode, labels, ownAs, focus } = props;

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
    scene.current?.update({ map, sync, unitTypes, selection, mode, labels, ownAs });
  }, [map, sync, unitTypes, selection, mode, labels, ownAs]);

  useEffect(() => {
    if (focus) scene.current?.centerOn(focus.hex);
  }, [focus]);

  return (
    <div className={styles.view}>
      {/* data-contacts: 화면이 받은(안개를 거친) 적 표지 좌표. 캔버스 밖에서 시험이 읽는다 */}
      <div
        ref={host} role="img" aria-label={ko.map.label} className={styles.canvas} data-mode={mode}
        data-contacts={JSON.stringify(sync.contacts.map((c) => ({ id: c.contactId, q: c.hex.q, r: c.hex.r, level: c.level })))}
      />
      <div className={styles.zoom}>
        <Button aria-label={ko.map.zoomIn} onClick={() => scene.current?.zoomBy(ZOOM_STEP)}>+</Button>
        <Button aria-label={ko.map.zoomOut} onClick={() => scene.current?.zoomBy(1 / ZOOM_STEP)}>−</Button>
        <Button onClick={() => scene.current?.fit()}>{ko.map.fit}</Button>
      </div>
    </div>
  );
}
