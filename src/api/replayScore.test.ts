// F-1: 리플레이의 진영 시야 점수는 그 진영이 본 값이다(전투 중 점수와 같은 규칙). 전체 시야는 실제 값이다.
// 엔진 대신 손실이 정해진 대역 전투: 61분에 공격측이 관측하던 방어측 부대가 800명, 62분에 관측하지 못한 부대가 800명을 잃는다.
import { expect, test, vi } from "vitest";
import type { MapId, Replay, UnitId } from "@/api/types";
import { openReplay } from "@/api";
import { mapOf } from "@/api/fake/data";
import type { SimUnit, Truth } from "@/api/fake/sim";

const MAP = "dabu" as MapId;
const OBJ = mapOf(MAP)!.objectives[0];

vi.mock("@/api/fake/engineSim", async (load) => {
  const real = await load<typeof import("@/api/fake/engineSim")>();
  const unit = (id: string, side: SimUnit["side"], q: number): SimUnit => ({
    id: id as UnitId, side, typeId: "x" as never, name: id, branch: "inf", group: "", hex: { q, r: 5 }, strength: 2000, strengthMax: 2000,
    morale: 80, ammo: null, ammoMax: null, entrench: 0, status: "ok", order: { type: "hold" } as SimUnit["order"], path: [], nextHexAt: null,
    emplaced: null, patrol: null, moving: false, manual: false, lost: 0,
  });
  class ScriptedSim {
    time = 0;
    private lost = { seen: 0, unseen: 0 };
    feed() {}
    step() {
      this.time++;
      if (this.time === 61) this.lost.seen += 800;
      if (this.time === 62) this.lost.unseen += 800;
      return [];
    }
    save() {
      return { time: this.time, lost: { ...this.lost } };
    }
    restore(p: { time: number; lost: { seen: number; unseen: number } }) {
      this.time = p.time;
      this.lost = { ...p.lost };
    }
    hash() {
      return "scripted";
    }
    truth(): Truth {
      const seen = { ...unit("d-seen", "defender", 3), lost: this.lost.seen }, unseen = { ...unit("d-unseen", "defender", 9), lost: this.lost.unseen };
      return {
        time: this.time, width: 20, units: [unit("a-1", "attacker", 2), seen, unseen],
        seen: { attacker: new Map([[seen.id, 1]]), defender: new Map() },
        ledger: { attacker: new Map([[seen.id, { hex: seen.hex }]]), defender: new Map() },
        observed: { attacker: new Set([seen.id]), defender: new Set() },
        visible: { attacker: new Set([5 * 20 + 3]), defender: new Set() },
        objectives: [{ id: OBJ.id, owner: "attacker" }],
        lost: { attacker: 0, defender: this.lost.seen + this.lost.unseen },
        env: { weather: { kind: "clear", tempC: 20 }, night: false, sunsetAt: 780 },
      } as unknown as Truth;
    }
  }
  return { ...real, EngineSim: ScriptedSim, setupOf: () => ({}) };
});

const replay = {
  matchId: "m", ruleVersion: "demo-engine-1", dataVersion: "demo-data-1", seed: 1, mapId: MAP, duration: 130,
  inputs: [], end: { reason: "time" }, endHash: "scripted",
} as unknown as Replay;

test("F-1: a side's view scores only the enemy losses it observed; the full view scores them all; seeking back past a save point gives the same", async () => {
  const player = await openReplay(replay);
  const atk = (at: number) => player.frame(at, "attacker").score;
  const all = (at: number) => player.frame(at, "all").score;
  const before = { objectives: OBJ.points, enemyLosses: 0 };
  expect(atk(60).attacker).toEqual(before);
  expect(all(65).attacker).toEqual({ objectives: OBJ.points, enemyLosses: 2 }); // 실제 손실 1600 → 2
  expect(atk(65).attacker).toEqual({ objectives: OBJ.points, enemyLosses: 1 }); // 본 손실 800 → 1
  // 목표 점수와 상대 몫(상대가 잃은 내 병력은 내가 안다)은 실제 값과 같다
  expect(atk(65).defender).toEqual(all(65).defender);
  // 상대 진영 시야: 자기 몫도 상대 몫(공격측이 잃은 것 없음·목표 점수)도 실제 값과 같다
  expect(player.frame(65, "defender").score).toEqual(all(65));
  // 끝 프레임도 본 값이다
  expect(atk(130).attacker.enemyLosses).toBe(1);
  // 저장점(60분)을 넘겨 앞뒤로 가도 같은 값
  player.frame(125, "attacker");
  expect(atk(65).attacker.enemyLosses).toBe(1);
  player.frame(3, "attacker");
  expect(atk(65).attacker.enemyLosses).toBe(1);
  expect(all(65).attacker.enemyLosses).toBe(2);
});
