// 걸러내기 단위 테스트: 접촉 번호 발급·유지·폐기, 잔상 생성과 두 가지 삭제 규칙(Q2), 사건 선별.
import { expect, test } from "vitest";
import type { BattleEvent, Hex, Side, UnitId } from "@/api/types";
import { addEvents } from "@/api/fake/battle";
import { createFog, refresh, sideEvents } from "@/api/fake/fog";
import { ledgerOf, makeUnit, scriptType } from "@/api/fake/scripted";
import type { Level, SimUnit, Truth } from "@/api/fake/sim";

const W = 44;
const idx = (h: Hex) => h.r * W + h.q;
const enemy = (hex: Hex, extra: Partial<SimUnit> = {}): SimUnit => ({
  ...makeUnit("def-9" as UnitId, "defender", scriptType("kpa-inf"), "방어 9대대", "방어 연대", hex),
  ...extra,
});
const mine = makeUnit("atk-9" as UnitId, "attacker", scriptType("rok-inf"), "공격 9대대", "1연대", { q: 1, r: 1 });

function truth(time: number, e: SimUnit, level: Level | 0, visible: Hex[] = []): Truth {
  const seen = { attacker: new Map<UnitId, Level>(), defender: new Map<UnitId, Level>() };
  if (level) seen.attacker.set(e.id, level);
  return {
    time,
    width: W,
    units: [mine, e],
    seen,
    ledger: { attacker: ledgerOf([mine, e], seen.attacker), defender: new Map() },
    observed: { attacker: new Set(seen.attacker.keys()), defender: new Set() },
    visible: { attacker: new Set(visible.map(idx)), defender: new Set() },
    objectives: [],
    lost: { attacker: 0, defender: 0 },
    env: { weather: { kind: "clear", tempC: 24 }, night: false, sunsetAt: 780 },
  };
}

test("a contact keeps its number while seen, changes level in place, and is retired when lost", () => {
  const fog = createFog();
  refresh(fog, truth(10, enemy({ q: 14, r: 15 }), 1), "attacker");
  const first = [...fog.ledger.values()];
  expect(first).toEqual([{ level: "unidentified", contactId: "c1", hex: { q: 14, r: 15 } }]);
  expect(Object.keys(first[0]).sort()).toEqual(["contactId", "hex", "level"]);

  refresh(fog, truth(20, enemy({ q: 14, r: 15 }, { strength: 2351, entrench: 2 }), 2), "attacker");
  const identified = [...fog.ledger.values()][0];
  expect(identified).toEqual({
    level: "identified",
    contactId: "c1",
    hex: { q: 14, r: 15 },
    branch: "inf",
    strengthApprox: 2400,
    entrenched: true,
    moving: false,
  });

  refresh(fog, truth(30, enemy({ q: 30, r: 15 }), 0), "attacker");
  expect(fog.ledger.size).toBe(0);
  expect(fog.ghosts).toEqual([{ hex: { q: 14, r: 15 }, lastSeenAt: 20 }]);

  refresh(fog, truth(40, enemy({ q: 8, r: 25 }), 1), "attacker");
  expect([...fog.ledger.values()][0].contactId).toBe("c2");
  expect(fog.ghosts).toHaveLength(1); // 재포착으로는 옛 잔상을 지우지 않는다
});

test("a ghost goes only when its hex is seen again or 90 minutes pass", () => {
  const fog = createFog();
  refresh(fog, truth(10, enemy({ q: 5, r: 5 }), 1), "attacker");
  refresh(fog, truth(12, enemy({ q: 9, r: 9 }), 0), "attacker");
  expect(fog.ghosts).toHaveLength(1);
  refresh(fog, truth(50, enemy({ q: 9, r: 9 }, { status: "destroyed", strength: 0 }), 0), "attacker");
  expect(fog.ghosts).toHaveLength(1); // 보지 못한 와해로는 지우지 않는다
  refresh(fog, truth(100, enemy({ q: 9, r: 9 }), 0), "attacker");
  expect(fog.ghosts).toHaveLength(1);
  refresh(fog, truth(101, enemy({ q: 9, r: 9 }), 0), "attacker");
  expect(fog.ghosts).toHaveLength(0);

  const fog2 = createFog();
  refresh(fog2, truth(10, enemy({ q: 5, r: 5 }), 1), "attacker");
  refresh(fog2, truth(12, enemy({ q: 9, r: 9 }), 0), "attacker");
  refresh(fog2, truth(14, enemy({ q: 9, r: 9 }), 0, [{ q: 5, r: 5 }]), "attacker");
  expect(fog2.ghosts).toHaveLength(0);
});

test("an enemy lost on a hex we still watch leaves no ghost", () => {
  const fog = createFog();
  refresh(fog, truth(10, enemy({ q: 5, r: 5 }), 2, [{ q: 5, r: 5 }]), "attacker");
  refresh(fog, truth(11, enemy({ q: 5, r: 5 }, { status: "destroyed", strength: 0 }), 0, [{ q: 5, r: 5 }]), "attacker");
  expect(fog.ledger.size).toBe(0);
  expect(fog.ghosts).toHaveLength(0);
});

test("events are picked by what the side saw then, numbered per side", () => {
  const t = truth(30, enemy({ q: 14, r: 15 }), 0, [{ q: 2, r: 2 }]);
  const pick = (side: Side) => {
    const log: BattleEvent[] = [];
    addEvents(log, sideEvents([
      { at: 30, kind: "retreat", hex: { q: 14, r: 15 }, side: "defender", unitId: "def-9" as UnitId },
      { at: 30, kind: "retreat", hex: { q: 2, r: 2 }, side: "defender", unitId: "def-9" as UnitId },
      { at: 30, kind: "engagement", hex: { q: 2, r: 2 }, units: ["atk-9" as UnitId, "def-9" as UnitId] },
      { at: 30, kind: "shelling", hex: { q: 40, r: 1 }, by: "defender" },
      { at: 30, kind: "objective", objectiveId: "obj1", owner: "defender" },
    ], t, side));
    return log;
  };
  expect(pick("attacker")).toEqual([
    { seq: 1, at: 30, kind: "retreat", hex: { q: 2, r: 2 }, who: "enemy" },
    { seq: 2, at: 30, kind: "engagement", hex: { q: 2, r: 2 }, unitId: "atk-9" },
    { seq: 3, at: 30, kind: "objective", objectiveId: "obj1", owner: "defender" },
  ]);
  expect(pick("defender").map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
});
