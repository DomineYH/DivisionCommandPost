// 전장 준비, 거리, 시야선, 좌표. 데모 [Demo:306–335, 397].
import type { EngineMap, RawMap } from "./types";
import { clamp } from "./num";

export function prepMap(raw: RawMap): EngineMap {
  const n = raw.cols * raw.rows;
  const m: EngineMap = {
    ...raw, n,
    elA: Int16Array.from(raw.el), terA: Uint8Array.from(raw.ter, (c) => +c), stA: Uint8Array.from(raw.st, (c) => +c), rdA: Uint8Array.from(raw.rd, (c) => +c),
    townA: new Uint8Array(n), cx: new Int16Array(n), cz: new Int16Array(n), nb: [],
    objIdx: raw.objs.map((o) => o.r * raw.cols + o.q), los: new Map(),
  };
  raw.towns.forEach(([q, r]) => { m.townA[r * m.cols + q] = 1; });
  for (let r = 0; r < m.rows; r++) for (let q = 0; q < m.cols; q++) {
    const i = r * m.cols + q; m.cx[i] = q - ((r - (r & 1)) >> 1); m.cz[i] = r;
    const o = r & 1 ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]] : [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]], a: number[] = [];
    for (const [dq, dr] of o) { const qq = q + dq, rr = r + dr; if (qq >= 0 && qq < m.cols && rr >= 0 && rr < m.rows) a.push(rr * m.cols + qq); }
    m.nb.push(a);
  }
  return m;
}

export function dist(m: EngineMap, a: number, b: number) { const dx = m.cx[a] - m.cx[b], dz = m.cz[a] - m.cz[b]; return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz)); }

export function los(m: EngineMap, a: number, b: number): boolean {
  if (a === b) return true; if (a > b) { const t = a; a = b; b = t; }
  const key = a * m.n + b; let v = m.los.get(key); if (v !== undefined) return v;
  const N = dist(m, a, b), ax = m.cx[a] + 1e-6, az = m.cz[a] + 1e-6, bx = m.cx[b], bz = m.cz[b], ea = m.elA[a] + 8, eb = m.elA[b] + 8; v = true;
  for (let i = 1; i < N; i++) {
    const t = i / N, fx = ax + (bx - ax) * t, fz = az + (bz - az) * t, fy = -fx - fz;
    let rx = Math.round(fx), rz = Math.round(fz); const ry = Math.round(fy), dx = Math.abs(rx - fx), dy = Math.abs(ry - fy), dz = Math.abs(rz - fz);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
    const q = rx + ((rz - (rz & 1)) >> 1); if (q < 0 || q >= m.cols || rz < 0 || rz >= m.rows) continue;
    if (m.elA[rz * m.cols + q] > ea + (eb - ea) * t + 10) { v = false; break; }
  }
  m.los.set(key, v); return v;
}

export const ix = (m: EngineMap, q: number, r: number) => clamp(Math.round(r), 0, m.rows - 1) * m.cols + clamp(Math.round(q), 0, m.cols - 1);
