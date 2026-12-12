import type { Graphics } from "pixi.js";
import type { Point } from "@/components/map/hex";

// Pixi에는 점선이 없어 선분을 잘라 그린다. 호출한 쪽이 stroke한다.
export function dashed(g: Graphics, pts: Point[], on = 5, off = 4) {
  let phase = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    let d = 0;
    while (d < len) {
      const inOn = phase < on, step = Math.min(len - d, inOn ? on - phase : on + off - phase);
      if (inOn) g.moveTo(a.x + ux * d, a.y + uy * d).lineTo(a.x + ux * (d + step), a.y + uy * (d + step));
      d += step;
      phase = (phase + step) % (on + off);
    }
  }
}

export const circlePoints = (c: Point, r: number, n = 72): Point[] =>
  Array.from({ length: n + 1 }, (_, k) => ({ x: c.x + r * Math.cos((2 * Math.PI * k) / n), y: c.y + r * Math.sin((2 * Math.PI * k) / n) }));

export function polyline(g: Graphics, pts: Point[]) {
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
}

export function arrowHead(g: Graphics, from: Point, to: Point, size = 9) {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  g.poly([to.x, to.y, to.x - size * Math.cos(a - 0.45), to.y - size * Math.sin(a - 0.45), to.x - size * Math.cos(a + 0.45), to.y - size * Math.sin(a + 0.45)]);
}
