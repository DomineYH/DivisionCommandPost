import { expect, test } from "vitest";
import { routePoints } from "@/components/map/overlays";

const unit = { x: 0, y: 0 }, a = { x: 10, y: 0 }, b = { x: 20, y: 0 }, enemy = { x: 30, y: 5 };

test("a moving unit's arrow runs through its path, and an attacker's continues to the target", () => {
  expect(routePoints(unit, [a, b], null)).toEqual([unit, a, b]);
  expect(routePoints(unit, [a, b], enemy)).toEqual([unit, a, b, enemy]);
});

test("an attacker already next to its target (empty path) still gets an arrow to it", () => {
  expect(routePoints(unit, [], enemy)).toEqual([unit, enemy]);
});

test("a unit with no path and no target draws no arrow", () => {
  expect(routePoints(unit, [], null)).toEqual([]);
});

// #25 검토 F-1: 와해된 부대의 경로·공격 화살표는 남지 않는다.
test("a destroyed unit draws no route or attack arrow", async () => {
  const { drawOverlays } = await import("@/components/map/overlays");
  const { fixtureSync } = await import("@/components/map/fixture");
  const sync = fixtureSync(20);
  const strokes = (s: typeof sync) => {
    const calls: unknown[] = [];
    const g = new Proxy({}, { get: (_, k) => (...a: unknown[]) => (k === "stroke" && calls.push(a[0]), g) });
    drawOverlays(g as never, {
      sync: s, mode: "select", selected: new Set(), types: new Map(), now: s.gameTime, hover: null,
      toScreen: (p) => p, unitAt: (u) => u.hex && { x: u.hex.q, y: u.hex.r }, targetOf: () => ({ x: 99, y: 99 }), scale: 1,
    });
    return calls.filter((c) => (c as { color?: number }).color === 0xff6a5c).length;
  };
  expect(strokes(sync)).toBeGreaterThan(0);
  const gone = { ...sync, myUnits: sync.myUnits.map((u) => (u.order.type === "attack" ? { ...u, status: "destroyed" as const } : u)) };
  expect(strokes(gone)).toBe(0);
});
