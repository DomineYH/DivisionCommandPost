import type { Graphics } from "pixi.js";
import type { BattleMap, Terrain } from "@/api";
import { center, corners, indexHex, mapSize, neighbors, R } from "@/components/map/hex";

const BASE: Record<Terrain, [number, number, number]> = {
  plain: [176, 182, 134], hill: [160, 158, 112], mountain: [136, 124, 96], river: [92, 134, 170], sea: [70, 105, 150],
};
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rgb = (r: number, g: number, b: number) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);

// 지형 색 + 고도 + 경사 음영(북서쪽에서 빛). 한 번만 그린다.
export function drawTerrain(g: Graphics, map: BattleMap) {
  const { width: W, height: H, elevation: el } = map;
  for (let i = 0; i < W * H; i++) {
    const hex = indexHex(i, W), t = map.terrain[i];
    const nb = neighbors(hex, W, H), nw = nb.find((n) => n.r < hex.r) ?? hex, se = nb.findLast((n) => n.r > hex.r) ?? hex;
    const water = t === "river" || t === "sea";
    const shade = water ? 1 : clamp(1 + (el[se.r * W + se.q] - el[nw.r * W + nw.q]) / 260, 0.78, 1.2);
    const k = water ? 1 : clamp(1.08 - el[i] / 2200, 0.8, 1.1);
    const [r, gr, b] = BASE[t];
    g.poly(corners(center(hex), R + 0.4)).fill(rgb(Math.min(255, r * shade * k), Math.min(255, gr * shade * k), Math.min(255, b * shade * k)));
  }
  for (let i = 0; i < W * H; i++) g.poly(corners(center(indexHex(i, W)), R));
  g.stroke({ width: 0.6, color: 0x000000, alpha: 0.13 });
  links(g, map.streams, W, H);
  g.stroke({ width: 5, color: 0x4d84b6, cap: "round", join: "round" });
  links(g, map.roads, W, H);
  g.stroke({ width: 4, color: 0x5e4c33, cap: "round" });
  links(g, map.roads, W, H);
  g.stroke({ width: 2.2, color: 0xefe3c4, cap: "round" });
  for (const i of map.towns) {
    const c = center(indexHex(i, W));
    for (let k = 0; k < 5; k++) g.rect(c.x - 7 + ((k * 7) % 13), c.y - 6 + ((k * 5) % 11), 4, 4);
  }
  g.fill(0x4a3b2c);
}

// 같은 집합의 이웃 칸끼리 중심을 잇는다(강·도로).
function links(g: Graphics, cells: number[], W: number, H: number) {
  const set = new Set(cells);
  for (const i of cells) {
    const h = indexHex(i, W), a = center(h);
    for (const n of neighbors(h, W, H)) {
      const j = n.r * W + n.q;
      if (j > i && set.has(j)) {
        const b = center(n);
        g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      }
    }
  }
}

// 관측 밖 칸은 어둡게, 지형은 비쳐 보이게.
export function drawFog(g: Graphics, map: BattleMap, visible: Set<number>) {
  g.clear();
  for (let i = 0; i < map.width * map.height; i++) if (!visible.has(i)) g.poly(corners(center(indexHex(i, map.width)), R + 0.5));
  g.fill({ color: 0x080b12, alpha: 0.6 });
}

export function drawNight(g: Graphics, map: BattleMap, night: boolean) {
  g.clear();
  if (!night) return;
  const { w, h } = mapSize(map.width, map.height);
  g.rect(0, 0, w, h).fill({ color: 0x0f1946, alpha: 0.35 });
}
