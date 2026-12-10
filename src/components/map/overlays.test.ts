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
