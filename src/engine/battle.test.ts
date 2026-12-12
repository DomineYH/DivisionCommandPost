// 명령 접수: 거부 사유 코드와, check가 상태를 바꾸지 않는다는 것.
import { expect, test } from "vitest";
import { createBattle } from "./index";
import { portSetup } from "./testkit/demo";

const at = (q: number, r: number) => r * 44 + q;
const battle = () => createBattle(portSetup({ map: "baek", attacker: "rok", defender: "pva", seed: 7, credits: 100, commanders: { attacker: "manual", defender: "manual" }, minutes: 0 }));

test("거부 사유: 없는 부대, 남의 부대, 같은 편 공격, 정찰 거리, 사격 거리", () => {
  const b = battle();
  expect(b.check("attacker", "u99", { kind: "stop" })).toBe("unknown_unit");
  expect(b.check("defender", "u2", { kind: "stop" })).toBe("not_own");
  expect(b.check("attacker", "u2", { kind: "attack", target: "u3", toward: at(21, 9) })).toBe("cannot_attack");
  expect(b.check("attacker", "u11", { kind: "attack", target: "u31", toward: at(21, 9) })).toBe("cannot_attack"); // 포병은 돌격하지 않는다
  expect(b.check("attacker", "u9", { kind: "patrol", to: at(6, 12) })).toBe("patrol_unavailable");
  expect(b.check("attacker", "u2", { kind: "fire", to: at(21, 9) })).toBe("not_artillery");
  expect(b.check("attacker", "u15", { kind: "fire", to: at(12, 20) })).toBe("out_of_range");
  expect(b.check("attacker", "u11", { kind: "fire", to: at(14, 1) })).toBe("too_close");
  expect(b.check("attacker", "u11", { kind: "fire", to: at(20, 9) })).toBeNull();
  expect(b.check("attacker", "u5", { kind: "move", to: at(20, 8) })).toBeNull();
});

test("이동 중인 포병은 쏠 수 없다", () => {
  const b = battle();
  expect(b.apply("attacker", "u12", { kind: "move", to: at(19, 2) })).toBeNull();
  b.step();
  expect(b.check("attacker", "u12", { kind: "fire", to: at(21, 11) })).toBe("moving");
});

test("거부된 명령은 apply해도 상태를 바꾸지 않는다(공격의 경로 없음 제외는 데모 그대로)", () => {
  const b = battle(), h = b.hash();
  expect(b.apply("attacker", "u15", { kind: "fire", to: at(12, 20) })).toBe("out_of_range");
  expect(b.apply("defender", "u2", { kind: "move", to: at(20, 8) })).toBe("not_own");
  expect(b.hash()).toBe(h);
});

test("내장 AI가 낸 명령은 사유 코드와 함께 한 번만 걷히고, 걷어도 해시가 같다", () => {
  const setup = portSetup({ map: "dabu", attacker: "rok", defender: "kpa", seed: 1, credits: 100, commanders: { attacker: "builtin", defender: "builtin" }, minutes: 0 });
  const a = createBattle(setup), b = createBattle(setup), taken = [];
  for (let m = 0; m < 30; m++) { a.step(); b.step(); taken.push(...a.takeAiOrders()); }
  expect(taken.length).toBeGreaterThan(0);
  expect(new Set(taken.map((o) => o.reason))).toContain("go_to_objective");
  for (const o of taken) expect(o.minute).toBeGreaterThan(0);
  expect(a.takeAiOrders()).toEqual([]);
  expect(a.hash()).toBe(b.hash());
});
