import { expect, test } from "vitest";
import type { AiLog, MatchKind, UnitId } from "@/api";
import { allowedModes, filterLog } from "@/components/battle/command/rules";

// 지시서의 허용 표 그대로: [수동, 내장 AI, 외부 AI]
const TABLE: Record<MatchKind, [boolean, boolean, boolean]> = {
  ranked: [true, true, false],
  friendly: [true, true, true],
  solo: [true, true, true],
  practice: [false, false, true],
  league: [false, false, false],
};

test.each(Object.entries(TABLE))("%s: which command modes can be chosen in battle, each refusal with a reason", (kind, expected) => {
  const rules = allowedModes(kind as MatchKind);
  expect([rules.manual.ok, rules.builtin.ok, rules.external.ok]).toEqual(expected);
  for (const r of Object.values(rules)) if (!r.ok) expect(r.reason).not.toBe("");
});

test("the ranked refusal names ranked, and league refuses every mode for the same reason", () => {
  const ranked = allowedModes("ranked").external;
  expect(!ranked.ok && ranked.reason).toContain("순위전");
  const league = Object.values(allowedModes("league")).map((r) => !r.ok && r.reason);
  expect(new Set(league).size).toBe(1);
  expect(league[0]).toContain("리그전");
});

const row = (unitId: string, commander: AiLog["entries"][number]["commander"]) =>
  ({ at: 0, commander, unitId: unitId as UnitId, command: "move", hex: null, reason: "" }) as const;
const LOG = [row("a", "external"), row("b", "builtin_fallback"), row("a", "builtin"), row("c", "external")];

test("log filters: all, external AI only, fallback only, selected units only", () => {
  const units = (f: Parameters<typeof filterLog>[1], sel: string[] = []) => filterLog(LOG, f, sel as UnitId[]).map((e) => `${e.unitId}:${e.commander}`);
  expect(units("all")).toEqual(["a:external", "b:builtin_fallback", "a:builtin", "c:external"]);
  expect(units("external")).toEqual(["a:external", "c:external"]);
  expect(units("fallback")).toEqual(["b:builtin_fallback"]);
  expect(units("selected", ["a"])).toEqual(["a:external", "a:builtin"]);
  expect(units("selected")).toEqual([]);
});
