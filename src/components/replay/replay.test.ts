// 리플레이 화면이 쓰는 길 그대로(getGameApi → replay → openReplay): 지난 전투 past-1을 두 번 재생하면 끝 해시가 같고,
// 그 값이 실제 전투가 끝 상태에서 낸 해시(endHash)와 같다(#24 C5).
import { afterEach, expect, test, vi } from "vitest";
import type { BattleMap, MatchId, ReplayFrame, UnitId } from "@/api";
import { toSync } from "@/components/replay/toSync";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const PAST = "past-1" as MatchId;

test("replaying past-1 twice gives the same end hash, and it is the live battle's endHash", async () => {
  const store = new Map([["dcp.dev.signIn", "1"], ["dcp.dev.delaySec", "0"]]);
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  const { getGameApi, openReplay } = await import("@/api");
  const replay = await getGameApi().replay(PAST);
  expect(replay.endHash).toMatch(/\S/);

  const first = await openReplay(structuredClone(replay));
  first.frame(90, "defender"); // 가운데로 갔다가 되돌아와도 끝 상태는 같다
  const second = await openReplay(structuredClone(replay));
  expect(first.hash()).toBe(second.hash());
  expect(first.hash()).toBe(replay.endHash);
});

const map = { id: "m", width: 2, terrain: ["plain", "plain", "plain", "plain"] } as unknown as BattleMap;
const unit = (id: string, side: "attacker" | "defender", status: "ok" | "destroyed" = "ok") => ({
  id: id as UnitId, side, status, branch: "inf", hex: { q: 0, r: 0 }, strength: 900, entrench: 1, path: [], order: { type: "hold" },
});
const base = { at: 30, ended: null, weather: { kind: "clear", tempC: 20 }, night: false, objectives: [], score: {
  attacker: { objectives: 1, enemyLosses: 0 }, defender: { objectives: 4, enemyLosses: 2 },
} };

test("the whole view draws my side as my units, the other side's live units as identified enemies, and no fog", () => {
  const frame = { ...base, view: "all", units: [unit("d1", "defender"), unit("a1", "attacker"), unit("a2", "attacker", "destroyed")] } as unknown as ReplayFrame;
  const s = toSync(frame, "defender", map, PAST);
  expect(s.mySide).toBe("defender");
  expect(s.myUnits.map((u) => u.id)).toEqual(["d1"]);
  expect(s.contacts).toEqual([{ level: "identified", contactId: "a1", hex: { q: 0, r: 0 }, branch: "inf", strengthApprox: 900, entrenched: true, moving: false }]);
  expect(s.visibleHexes).toEqual([0, 1, 2, 3]);
  expect(s.score).toEqual({ mine: base.score.defender, enemy: base.score.attacker });
});

test("a side's view is drawn from that side, with its fog, contacts and score", () => {
  const frame = { ...base, view: "attacker", units: [unit("a1", "attacker")], visibleHexes: [1], contacts: [], ghosts: [{ hex: { q: 1, r: 1 }, lastSeenAt: 20 }] } as unknown as ReplayFrame;
  const s = toSync(frame, "defender", map, PAST);
  expect(s.mySide).toBe("attacker");
  expect(s.visibleHexes).toEqual([1]);
  expect(s.ghosts).toHaveLength(1);
  expect(s.score).toEqual({ mine: base.score.attacker, enemy: base.score.defender });
});

// 25: 리플레이의 진영색은 리플레이를 여는 사용자의 진영 기준이다(상대 시야에서도 내 부대는 아군 색)
test("only the other side's view draws its own units in enemy colours", async () => {
  const { ownAsFor } = await import("@/components/replay/toSync");
  for (const mySide of ["attacker", "defender"] as const) {
    const other = mySide === "attacker" ? "defender" : "attacker";
    expect(ownAsFor(mySide, mySide)).toBe("friend");
    expect(ownAsFor("all", mySide)).toBe("friend");
    expect(ownAsFor(other, mySide)).toBe("foe");
  }
});
