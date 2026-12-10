// 지시서 ③의 엔진 결정: 진영 지식(접촉 장부)은 관측 순간의 사본이고(O2), 내장 AI는 식별 수준이 허락하는 값만 쓴다(O1, R2-F3).
// 식별 수준이 허락하는 값 = 병과, 대략 병력(100명 단위, 최소 50), 진지(ent ≥ 2) 여부, 이동 여부 [types.ts IdentifiedContact].
import { expect, test } from "vitest";
import type { Battle } from "./battle";
import { edit, hex, KEEP, mini, type Put } from "./testkit/mini";
import type { Side, State } from "./types";

const memOf = (b: Battle, side: Side) => Object.fromEntries([...b.save().mem[side]].map(([n, c]) => [n, { ...c }]));

test("O2: 장부 항목은 관측한 순간의 사본이다. 식별이면 병과·대략 병력·진지 여부·이동 여부, 미식별이면 칸·시각·수준뿐", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ["defender", "reg", 24, 10], ...KEEP]);
  edit(b, (s) => { s.units[1].str = 57.3; });
  b.step();
  const men = b.save().units[1].t.men;
  expect(memOf(b, "attacker")).toEqual({
    2: { idx: hex(24, 11), t: 1, lv: 2, br: "inf", ap: Math.max(50, Math.round((men * 57.3) / 100 / 100) * 100), en: false, mv: false },
    3: { idx: hex(24, 10), t: 1, lv: 1 },
  });
  // 관측 뒤 실제 값이 바뀌어도 장부는 다음 관측 전까지 그대로다
  edit(b, (s) => { s.units[1].str = 20; s.units[1].ent = 2.5; });
  const ap = (str: number) => Math.max(50, Math.round((men * str) / 100 / 100) * 100);
  expect(memOf(b, "attacker")[2]).toMatchObject({ ap: ap(57.3), en: false });
  expect(ap(57.3)).not.toBe(ap(20));
  b.step();
  expect(memOf(b, "attacker")[2]).toMatchObject({ t: 2, lv: 2, ap: ap(20), en: true });
});

// 공격측 u1·u2 보병이 2칸 앞의 u4·u5를 식별한다. u3 포병(외부 AI 진영: 자동 사격)이 둘 가운데 하나를 고른다.
const FIRE: Put[] = [["attacker", "reg", 24, 13], ["attacker", "reg", 27, 13], ["attacker", "m2", 24, 16], ["defender", "reg", 24, 11], ["defender", "reg", 27, 11], ...KEEP];
const fireWorld = (f: (s: State) => void) => {
  const b = mini(FIRE, { attacker: "external", defender: "manual" });
  edit(b, f);
  const log: unknown[] = [];
  for (let m = 1; m <= 6; m++) { b.step(); const s = b.save(); log.push([...s.seen.attacker], s.units[2].mission?.idx ?? null); }
  return { b, log };
};

test("O1 두 세계: 식별된 두 접촉 가운데 하나의 진지만 ent 0 / 1.5(둘 다 '진지 없음')로 다른 판에서 자동 사격 대상이 같다", () => {
  const plain = fireWorld(() => {}), dug = fireWorld((s) => { s.units[3].ent = 1.5; });
  expect([plain, dug].map(({ b }) => Math.floor(b.save().units[3].ent))).toEqual([0, 1]); // 두 판은 실제로 다르다
  for (const { b } of [plain, dug]) expect([...b.save().seen.attacker]).toEqual([[4, 2], [5, 2]]);
  expect(dug.log).toEqual(plain.log);
  expect(plain.b.save().units[2].mission?.idx).toBe(hex(24, 11)); // 같은 점수면 편성 순서가 앞선 접촉
});

// 공격측 내장 AI 보병 u9(첫 판단이 1분: (1 + 9) % 10 = 0)가 붙어 있는 식별된 적 u10을 칠지 정한다. 1분의 판단은 교전 전이다.
const ADJ: Put[] = [
  ...KEEP, ["attacker", "reg", 2, 6], ["attacker", "reg", 2, 9], ["attacker", "reg", 2, 12], ["attacker", "reg", 2, 15],
  ["attacker", "reg", 2, 18], ["attacker", "reg", 2, 21], ["attacker", "reg", 24, 13], ["defender", "reg", 24, 12],
];
const adjWorld = (org: number, ent: number) => {
  const b = mini(ADJ, { attacker: "builtin", defender: "manual" });
  edit(b, (s) => { Object.assign(s.units[9], { org, ent }); });
  b.step();
  return { b, orders: b.takeAiOrders().filter((o) => o.n === 9) };
};

test("O1 두 세계: 붙은 식별 적의 사기(숨은 값)와 진지 ent 0~2 미만만 다른 판에서 내장 AI의 공격 판단(명령·사유)이 같다", () => {
  const strong = adjWorld(100, 1.5), weak = adjWorld(30, 0);
  const hidden = [strong, weak].map(({ b }) => b.save().units[9]); // 두 판은 실제로 다르다(1분 회복 뒤)
  expect(hidden[0].org - hidden[1].org).toBeGreaterThan(60);
  expect(hidden.map((u) => Math.floor(u.ent))).toEqual([1, 0]);
  expect([...strong.b.save().seen.attacker].find(([n]) => n === 10)).toEqual([10, 2]);
  expect(weak.orders).toEqual(strong.orders);
  expect(strong.b.save().units[8].order).toEqual(weak.b.save().units[8].order);
});
