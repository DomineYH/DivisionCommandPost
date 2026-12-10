import { expect, test } from "vitest";
import type { UnitType, UnitTypeId } from "@/api/types";
import { canAdd, problem, spent, toCounts, toLines } from "@/components/army/budget";

const id = (s: string) => s as UnitTypeId;
const unit = (key: string, cost: number, cap: number) => ({ id: id(key), cost, cap }) as UnitType;
const inf = unit("inf", 10, 6);
const art = unit("art", 12, 3);
const hq = unit("hq", 0, 1);
const types = [hq, inf, art];

test("spending adds cost × count over the faction's units", () => {
  expect(spent(types, { [inf.id]: 3, [art.id]: 2 })).toBe(54);
  expect(spent(types, {})).toBe(0);
});

test("a unit can be added only while under its cap and within the credits", () => {
  expect(canAdd(types, { [inf.id]: 5 }, 100, inf)).toBe(true);
  expect(canAdd(types, { [inf.id]: 6 }, 100, inf)).toBe(false);
  expect(canAdd(types, { [inf.id]: 5, [art.id]: 3 }, 100, inf)).toBe(true); // 50 + 36 + 10 = 96
  expect(canAdd(types, { [inf.id]: 6, [art.id]: 3 }, 100, art)).toBe(false);
  expect(canAdd(types, { [inf.id]: 5, [art.id]: 3 }, 95, inf)).toBe(false);
  expect(canAdd(types, { [inf.id]: 6, [art.id]: 3 }, 96, hq)).toBe(true); // 비용 0은 크레딧을 다 써도 산다
});

test("a loadout over the credits or a cap is a problem; exactly at the limit is not", () => {
  expect(problem(types, { [inf.id]: 6, [art.id]: 3 }, 96)).toBeNull();
  expect(problem(types, { [inf.id]: 6, [art.id]: 3 }, 95)).toBe("credit_exceeded");
  expect(problem(types, { [inf.id]: 7 }, 130)).toBe("cap_exceeded");
});

test("lines round-trip through counts in catalog order, summing repeated lines and dropping zeros", () => {
  const counts = toCounts([
    { typeId: art.id, count: 1 },
    { typeId: inf.id, count: 2 },
    { typeId: art.id, count: 1 },
  ]);
  expect(counts).toEqual({ [art.id]: 2, [inf.id]: 2 });
  expect(toLines(types, { ...counts, [hq.id]: 0 })).toEqual([
    { typeId: inf.id, count: 2 },
    { typeId: art.id, count: 2 },
  ]);
});
