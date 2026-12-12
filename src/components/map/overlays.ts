import type { Graphics } from "pixi.js";
import type { BattleSync, Hex, OwnUnit, UnitType } from "@/api";
import { arrowHead, circlePoints, dashed, polyline } from "@/components/map/draw";
import { center, corners, HEX_STEP, R, type Point } from "@/components/map/hex";
import type { MapMode } from "@/components/map/scene";
import { COLOR } from "@/components/map/symbols";

export const SHELL_FADE_MIN = 5; // 탄착 표시를 게임 몇 분 동안 남길지

export type OverlayCtx = {
  sync: BattleSync;
  mode: MapMode;
  selected: Set<string>;
  types: Map<string, UnitType>;
  now: number; // 게임 분
  hover: Hex | null;
  toScreen: (p: Point) => Point;
  unitAt: (u: OwnUnit) => Point; // 화면 좌표
  targetOf: (u: OwnUnit) => Point | null; // 공격 대상 접촉의 화면 좌표
  scale: number;
};

// 경로·전송 중 명령·탄착·정찰대·사거리 원·관측 범위 원·지정 칸. 매 프레임 화면 좌표로 다시 그린다.
export function drawOverlays(g: Graphics, c: OverlayCtx) {
  g.clear();
  const hexPt = (h: Hex) => c.toScreen(center(h));
  if (c.hover && c.mode !== "select") {
    const p = hexPt(c.hover);
    g.poly(corners(p, (R - 1) * c.scale)).stroke({ width: 2, color: 0xffd866 });
  }
  for (const u of c.sync.myUnits) {
    if (!c.selected.has(u.id)) continue;
    const type = c.types.get(u.typeId), p = c.unitAt(u);
    const range = type?.stats.range.value ?? 0;
    if (range > 0) {
      dashed(g, circlePoints(p, range * HEX_STEP * c.scale), 6, 4);
      g.stroke({ width: c.mode === "fire" ? 2 : 1, color: COLOR.fireRange, alpha: c.mode === "fire" ? 1 : 0.55 });
    }
    // 관측 범위(stats.detection). 정찰대 파견 거리는 API에 없어 그리지 않는다(#26 이후).
    if (c.mode === "patrol" && type) {
      dashed(g, circlePoints(p, type.stats.detection.value * HEX_STEP * c.scale), 4, 4);
      g.stroke({ width: 1.5, color: COLOR.observeRange, alpha: 0.85 });
    }
  }
  for (const u of c.sync.myUnits) {
    if (u.status === "destroyed") continue;
    const pts = routePoints(c.unitAt(u), u.path.map(hexPt), u.order.type === "attack" ? c.targetOf(u) : null);
    if (!pts.length) continue;
    const color = u.order.type === "attack" ? 0xff6a5c : 0x6fb1ff;
    polyline(g, pts);
    g.stroke({ width: c.selected.has(u.id) ? 2.6 : 1.6, color });
    arrowHead(g, pts[pts.length - 2], pts[pts.length - 1]);
    g.fill(color);
  }
  for (const u of c.sync.myUnits) {
    if (!u.patrol) continue;
    const a = c.unitAt(u), b = hexPt(u.patrol.to);
    dashed(g, [a, b], 2, 4);
    g.stroke({ width: 2, color: 0x6cc08b });
    g.circle(b.x, b.y, 4).fill(0x6cc08b);
  }
  for (const e of c.sync.events) {
    if (e.kind !== "shelling") continue;
    const age = c.now - e.at;
    if (age < 0 || age > SHELL_FADE_MIN) continue;
    const p = hexPt(e.hex), color = e.by === "mine" ? 0xff9f2e : 0xff4f4f;
    g.circle(p.x, p.y, 10).moveTo(p.x - 15, p.y).lineTo(p.x + 15, p.y).moveTo(p.x, p.y - 15).lineTo(p.x, p.y + 15);
    g.stroke({ width: 2, color, alpha: 1 - age / SHELL_FADE_MIN });
  }
}

// 경로 화살표의 꼭짓점: 부대 → 경로 칸들 → (공격이면) 대상. 그릴 것이 없으면 빈 배열.
export function routePoints(from: Point, path: Point[], target: Point | null): Point[] {
  const pts = target ? [from, ...path, target] : [from, ...path];
  return pts.length > 1 ? pts : [];
}

// 전송 중 명령의 화살표 끝(목적 칸 또는 대상). 정지는 부대 자리.
export function pendingTarget(cmd: BattleSync["pending"][number]["command"], from: Point, c: OverlayCtx, contactAt: (id: string) => Point | null) {
  switch (cmd.type) {
    case "move":
    case "patrol":
      return c.toScreen(center(cmd.to));
    case "fire":
      return c.toScreen(center(cmd.at));
    case "attack":
      return contactAt(cmd.target) ?? from;
    case "stop":
      return from;
  }
}

export function drawPending(g: Graphics, from: Point, to: Point) {
  if (from.x === to.x && from.y === to.y) return;
  dashed(g, [from, to], 5, 4);
  g.stroke({ width: 1.5, color: 0xffffff, alpha: 0.85 });
  arrowHead(g, from, to, 8);
  g.fill({ color: 0xffffff, alpha: 0.85 });
}
