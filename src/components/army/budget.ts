import type { LoadoutLine, UnitType, UnitTypeId } from "@/api/types";

// 화면이 미리 막기 위한 판정. 최종 판정은 서버(submitLoadout)가 한다
export type Counts = Partial<Record<UnitTypeId, number>>;
export type Problem = "cap_exceeded" | "credit_exceeded";

export function toCounts(lines: LoadoutLine[]): Counts {
  const counts: Counts = {};
  for (const l of lines) counts[l.typeId] = (counts[l.typeId] ?? 0) + l.count;
  return counts;
}

// 도감 순서로, 0개인 부대는 뺀다
export const toLines = (types: UnitType[], counts: Counts): LoadoutLine[] =>
  types.filter((t) => counts[t.id]).map((t) => ({ typeId: t.id, count: counts[t.id]! }));

export const spent = (types: UnitType[], counts: Counts) => types.reduce((sum, t) => sum + t.cost * (counts[t.id] ?? 0), 0);

export function problem(types: UnitType[], counts: Counts, credits: number): Problem | null {
  if (types.some((t) => (counts[t.id] ?? 0) > t.cap)) return "cap_exceeded";
  return spent(types, counts) > credits ? "credit_exceeded" : null;
}

export const canAdd = (types: UnitType[], counts: Counts, credits: number, t: UnitType) =>
  (counts[t.id] ?? 0) < t.cap && spent(types, counts) + t.cost <= credits;
