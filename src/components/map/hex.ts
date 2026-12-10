import type { Hex } from "@/api";

// 뾰족한 위(pointy-top), 홀수 줄 오른쪽 밀기(odd-r) 육각 격자. 데모와 가짜 서버(sim.ts)의 좌표계와 같다.
export const R = 16; // 칸 반지름(세계 픽셀)
const SQ3 = Math.sqrt(3);
export const HEX_STEP = SQ3 * R; // 이웃 칸 중심 사이 거리

export type Point = { x: number; y: number };

export const hexIndex = (h: Hex, width: number) => h.r * width + h.q;
export const indexHex = (i: number, width: number): Hex => ({ q: i % width, r: Math.floor(i / width) });

export function center(h: Hex): Point {
  return { x: HEX_STEP * (h.q + 0.5 * (h.r & 1)) + HEX_STEP / 2, y: 1.5 * R * h.r + R };
}

export function mapSize(width: number, height: number) {
  return { w: HEX_STEP * (width + 0.5), h: R * (1.5 * (height - 1) + 2) };
}

export function corners(p: Point, radius = R): number[] {
  const out: number[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 3) * k - Math.PI / 6;
    out.push(p.x + radius * Math.cos(a), p.y + radius * Math.sin(a));
  }
  return out;
}

// 세계 좌표의 칸. 지도 밖이면 null.
export function hexAt(p: Point, width: number, height: number): Hex | null {
  const px = p.x - HEX_STEP / 2, py = p.y - R;
  const fr = (2 / 3) * py / R, fq = (SQ3 / 3 * px - py / 3) / R, fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr);
  const s = Math.round(fs), dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  const h = { q: q + ((r - (r & 1)) >> 1), r };
  return h.q >= 0 && h.q < width && h.r >= 0 && h.r < height ? h : null;
}

// odd-r 이웃 여섯.
const NB = [
  [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]],
  [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]],
];
export function neighbors(h: Hex, width: number, height: number): Hex[] {
  return NB[h.r & 1]
    .map(([dq, dr]) => ({ q: h.q + dq, r: h.r + dr }))
    .filter((n) => n.q >= 0 && n.q < width && n.r >= 0 && n.r < height);
}
