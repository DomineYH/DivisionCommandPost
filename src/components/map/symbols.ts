import type { Graphics } from "pixi.js";
import type { Branch } from "@/api";
import { dashed } from "@/components/map/draw";

// 부대 표지를 기준 높이 BASE로 원점 중심에 그린다. 화면 크기는 장면이 scale로 맞춘다.
export const BASE = 22;
export const COLOR = {
  mine: 0x5b9be0, enemy: 0xe0675c, select: 0xffd866, fireRange: 0xffb347, observeRange: 0x6cc08b,
  ownFill: 0xa9cdf0, ownLine: 0x0d2138, idFill: 0xf0a093, unFill: 0xf3d3ce, enemyLine: 0x3d0d08, ghostLine: 0xf4b4aa,
  ownUnFill: 0xd3e4f5, ownGhostLine: 0xaacbee, // 리플레이 상대 시야에서 아군 색으로 그리는 미식별 표지·잔상
};

// foe: 장면이 상대 진영의 시야를 그린다(리플레이). 모양은 그대로 두고 아군·적 색만 바꾼다
export type Marker = (
  | { kind: "own"; branch: Branch; size: string; strength: number; morale: number; selected: boolean }
  | { kind: "identified"; branch: Branch }
  | { kind: "unidentified" }
  | { kind: "ghost" }
) & { foe?: boolean };

// 표지의 채움·선과 라벨 옆 띠 색
export function markerColors(m: Marker): { fill: number | null; line: number; side: number } {
  const friend = (m.kind === "own") !== !!m.foe;
  const side = friend ? COLOR.mine : COLOR.enemy;
  if (m.kind === "ghost") return { fill: null, line: friend ? COLOR.ownGhostLine : COLOR.ghostLine, side };
  const line = friend ? COLOR.ownLine : COLOR.enemyLine;
  if (m.kind === "unidentified") return { fill: friend ? COLOR.ownUnFill : COLOR.unFill, line, side };
  return { fill: friend ? COLOR.ownFill : COLOR.idFill, line, side };
}

const h = BASE, w = h * 1.5, d = h * 0.8;
const diamond = [0, -d, d * 1.15, 0, 0, d, -d * 1.15, 0];

function glyph(g: Graphics, b: Branch, bw: number, bh: number, color: number) {
  const line = { width: 1.6, color };
  switch (b) {
    case "inf": g.moveTo(-bw, -bh).lineTo(bw, bh).moveTo(-bw, bh).lineTo(bw, -bh).stroke(line); break;
    case "arm": g.ellipse(0, 0, bw * 0.6, bh * 0.55).stroke(line); break;
    case "art": g.circle(0, 0, h * 0.15).fill(color); break;
    case "mor": g.circle(0, bh * 0.4, h * 0.1).fill(color).moveTo(0, bh * 0.3).lineTo(0, -bh * 0.8).stroke(line); break;
    case "rec": g.moveTo(-bw, bh).lineTo(bw, -bh).stroke(line); break;
    case "eng":
      g.moveTo(-bw * 0.6, bh * 0.4).lineTo(-bw * 0.6, -bh * 0.3).lineTo(bw * 0.6, -bh * 0.3).lineTo(bw * 0.6, bh * 0.4)
        .moveTo(0, -bh * 0.3).lineTo(0, bh * 0.4).stroke(line);
      break;
    case "at": g.moveTo(-bw, bh).lineTo(0, -bh).lineTo(bw, bh).stroke(line); break;
    case "hq": {
      const s = h * 0.18;
      g.moveTo(-2.4 * s, -s).lineTo(-2.4 * s, s).moveTo(-0.6 * s, -s).lineTo(-0.6 * s, s).moveTo(-2.4 * s, 0).lineTo(-0.6 * s, 0)
        .stroke(line).ellipse(1.4 * s, 0, s * 0.85, s).moveTo(1.6 * s, 0.4 * s).lineTo(2.6 * s, 1.3 * s).stroke(line);
      break;
    }
  }
}

// 부대 크기 표시: I는 세로 획, X는 가위표.
function sizeMark(g: Graphics, size: string, y: number, color: number) {
  const gap = h * 0.28, x0 = (-(size.length - 1) * gap) / 2, t = h * 0.14;
  [...size].forEach((ch, k) => {
    const x = x0 + k * gap;
    if (ch === "X") g.moveTo(x - t, y - 2 * t).lineTo(x + t, y).moveTo(x - t, y).lineTo(x + t, y - 2 * t);
    else g.moveTo(x, y - 2 * t).lineTo(x, y);
  });
  g.stroke({ width: 1.6, color });
}

function question(g: Graphics, color: number) {
  const r = h * 0.17;
  g.arc(0, -h * 0.16, r, Math.PI, Math.PI * 2.5).lineTo(0, h * 0.14).stroke({ width: 2, color }).circle(0, h * 0.3, h * 0.06).fill(color);
}

export function drawMarker(g: Graphics, m: Marker) {
  g.clear();
  const { fill, line } = markerColors(m);
  if (m.kind === "own") {
    g.rect(-w / 2, -h / 2, w, h).fill(fill!).stroke({ width: 1.6, color: line });
    glyph(g, m.branch, w / 2, h / 2, line);
    sizeMark(g, m.size, -h / 2 - 2, 0xd9e8f7);
    g.rect(-w / 2, h / 2 + 2, w, 6).fill(0x111111);
    g.rect(-w / 2, h / 2 + 2, w * m.strength, 2.5).fill(0x7ccf8f);
    g.rect(-w / 2, h / 2 + 5, (w * m.morale) / 100, 2.5).fill(m.morale < 35 ? 0xff6a5c : 0xe8c34c);
    if (m.selected) g.rect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 16).stroke({ width: 2.5, color: COLOR.select });
    return;
  }
  if (m.kind === "ghost") {
    dashed(g, [0, 1, 2, 3, 0].map((k) => ({ x: diamond[2 * k], y: diamond[2 * k + 1] })), 4, 3);
    g.stroke({ width: 1.6, color: line, alpha: 0.8 });
    return;
  }
  g.poly(diamond).fill(fill!).stroke({ width: 1.6, color: line });
  if (m.kind === "identified") glyph(g, m.branch, h * 0.55, h * 0.4, line);
  else question(g, line);
}
