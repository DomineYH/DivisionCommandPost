import { describe, expect, test } from "vitest";
import { placeLabels, type Box, type LabelRequest } from "@/components/map/labels";

const marker = (x: number, y: number, r = 10): Box => ({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
const label = (x: number, y: number): LabelRequest => ({ x, y, w: 90, h: 16, r: 10 });
const boxOf = (req: LabelRequest, p: { dx: number; dy: number }): Box => ({ x: req.x + p.dx, y: req.y + p.dy, w: req.w, h: req.h });
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function noOverlaps(reqs: LabelRequest[], markers: Box[]) {
  const boxes = placeLabels(reqs, markers).map((p, i) => boxOf(reqs[i], p));
  for (let i = 0; i < boxes.length; i++) {
    for (const m of markers) expect(overlap(boxes[i], m)).toBe(false);
    for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false);
  }
}

describe("label placement", () => {
  test("a lone label sits right next to its marker without a leader line", () => {
    const req = label(200, 200);
    const [p] = placeLabels([req], [marker(200, 200)]);
    const box = boxOf(req, p);
    expect(overlap(box, marker(200, 200))).toBe(false);
    expect(box.x).toBeGreaterThan(200);
    expect(box.x - 210).toBeLessThan(10);
    expect(p.leader).toBe(false);
  });

  test("two markers side by side get labels that overlap neither markers nor each other", () => {
    const reqs = [label(200, 200), label(230, 200)];
    noOverlaps(reqs, [marker(200, 200), marker(230, 200)]);
  });

  test("a crowded cluster still separates every label, and labels moved far away get a leader line", () => {
    const pts = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => [300 + i * 24, 300 + j * 24] as const));
    const reqs = pts.map(([x, y]) => label(x, y));
    const markers = pts.map(([x, y]) => marker(x, y));
    noOverlaps(reqs, markers);
    const far = placeLabels(reqs, markers).filter((p) => p.leader);
    expect(far.length).toBeGreaterThan(0);
    for (const p of far) expect(Math.hypot(p.dx, p.dy)).toBeGreaterThan(20);
  });

  test("an earlier request keeps the first-choice spot when two labels compete for it", () => {
    const [a, b] = placeLabels([label(200, 200), label(200, 200)], [marker(200, 200)]);
    expect(a.dx).toBeGreaterThan(0);
    expect(b).not.toEqual(a);
  });
});
