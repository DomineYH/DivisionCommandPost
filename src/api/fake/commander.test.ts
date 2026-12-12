// 지휘 방식(A6, 계획 6장): 내장 AI 기록, 가짜 외부 AI의 구간 호출·실패(네 번째마다)·대체 구간·상한, 수동 지정 건너뛰기.
import { expect, test, vi } from "vitest";
import type { BattleSync, CommandId, GameApi, MatchId, SideCommandSetup } from "@/api/types";
import type { EngineSim } from "@/api/fake/engineSim";
import { line, roomMatch } from "@/api/fake/testkit";

// 실제 엔진 전투를 여러 판 돌린다. 부하가 큰 기계에서 기본 5초를 넘긴다.
vi.setConfig({ testTimeout: 60_000 });

const external = (o: Partial<Extract<SideCommandSetup, { mode: "external" }>> = {}): SideCommandSetup => ({
  mode: "external", provider: "anthropic", model: "claude-opus-5-5", effort: "high", intervalMin: 15, callCap: 80, tokenCap: 400000, ...o,
});

async function battle(atkSetup: SideCommandSetup, defSetup: SideCommandSetup = { mode: "builtin" }) {
  const r = await roomMatch();
  await r.atk.putKey("anthropic", "sk-test-0123456789");
  await r.def.submitLoadout(r.matchId, { faction: "kpa", units: [line("kpa-reg", 2), line("kpa-a76", 1)], command: defSetup });
  await r.atk.submitLoadout(r.matchId, { faction: "rok", units: [line("rok-reg", 2), line("rok-m3", 1)], command: atkSetup });
  r.clock.advance(300_000); // 방어측 배치 시간 초과 → 엔진 자동 배치. 외부 AI 진영은 서버가 바로 배치한다(H8)
  if ((await r.atk.sync(r.matchId)).phase !== "battle") r.clock.advance(300_000);
  expect(await r.atk.sync(r.matchId)).toMatchObject({ phase: "battle", gameTime: 0 });
  const sim = () => r.srv.matches.get(r.matchId)!.sim as EngineSim;
  return { ...r, sim };
}
const until = async (api: GameApi, matchId: MatchId, clock: { advance(ms: number): void }, minute: number) => {
  for (let b = (await api.sync(matchId)) as BattleSync; b.gameTime < minute; b = (await api.sync(matchId)) as BattleSync) clock.advance(1000);
  return (await api.sync(matchId)) as BattleSync;
};

test("built-in AI: orders land in that side's log only, as builtin with a sentence, and in the replay commands", async () => {
  const { atk, def, matchId, clock, srv } = await battle({ mode: "builtin" });
  await until(atk, matchId, clock, 60);
  const mine = await atk.aiLog(matchId), theirs = await def.aiLog(matchId);
  expect(mine.entries.length).toBeGreaterThan(0);
  expect(mine.entries.every((e) => e.commander === "builtin" && e.unitId.startsWith("attacker-") && /[가-힣]/.test(e.reason))).toBe(true);
  expect(theirs.entries.every((e) => e.unitId.startsWith("defender-"))).toBe(true);
  expect(mine.summary).toEqual({ calls: 0, avgResponseMs: null, fallbacks: 0, tokens: 0 });
  expect(srv.matches.get(matchId)!.replay.some((c) => c.issuer === "builtin_ai" && c.side === "attacker")).toBe(true);
  expect(((await atk.sync(matchId)) as BattleSync).command.usage).toBeNull();
});

test("external AI: called at each interval boundary, every fourth call fails and that interval falls back to the built-in AI", async () => {
  const { atk, matchId, clock, sim } = await battle(external());
  const b = await until(atk, matchId, clock, 61);
  expect(b.command.usage).toEqual({ calls: 5, tokens: expect.any(Number), fallbacks: 1 }); // 0, 15, 30, 45(실패), 60
  const log = await atk.aiLog(matchId);
  expect(log.summary).toMatchObject({ calls: 5, fallbacks: 1, avgResponseMs: expect.any(Number) });
  expect(log.entries.some((e) => e.commander === "external" && e.at === 0)).toBe(true);
  const fallback = log.entries.filter((e) => e.commander === "builtin_fallback");
  expect(fallback.length).toBeGreaterThan(0);
  expect(fallback.every((e) => e.at > 45 && e.at <= 60)).toBe(true);
  expect(log.entries.some((e) => e.commander === "external" && e.at === 45)).toBe(false);
  // 대체 구간은 엔진 입력 기록에 남아 리플레이가 따라간다
  expect(sim().inputs().filter((x) => x.kind === "commander").map((x) => [x.at, x.kind === "commander" && x.mode])).toEqual([[45, "builtin"], [60, "external"]]);
  expect(sim().inputs().some((x) => x.kind === "order" && x.side === "attacker")).toBe(true);
});

test("external AI: past the call cap every interval is a fallback", async () => {
  const { atk, matchId, clock } = await battle(external({ callCap: 2 }));
  const b = await until(atk, matchId, clock, 61);
  expect(b.command.usage).toMatchObject({ calls: 2, fallbacks: 3 });
});

test("external AI: past the token cap every interval is a fallback", async () => {
  const { atk, matchId, clock } = await battle(external({ tokenCap: 1 }));
  const b = await until(atk, matchId, clock, 61);
  expect(b.command.usage).toMatchObject({ calls: 1, fallbacks: 4 });
  expect(b.command.usage!.tokens).toBeGreaterThanOrEqual(1);
});

test("external AI: changing the setup inside a fallback interval ends that fallback", async () => {
  const { atk, matchId, clock, sim } = await battle(external());
  await until(atk, matchId, clock, 46); // 45분 네 번째 호출 실패 → 그 구간은 대체
  for (const mode of ["manual", "external"] as const) {
    await atk.control(matchId, { id: `s-${mode}` as CommandId, kind: "setup", setup: mode === "manual" ? { mode } : external() });
    clock.advance(1000);
  }
  await until(atk, matchId, clock, 61);
  const modes = sim().inputs().flatMap((x) => (x.kind === "commander" && x.at >= 45 ? [x.mode] : []));
  expect(modes).toEqual(["builtin", "manual", "external"]); // 60분 경계에 대체를 거두는 지휘 방식 입력이 또 생기지 않는다
});

test("external AI: units under manual command are left alone", async () => {
  const { atk, matchId, clock, sim } = await battle(external());
  const b0 = (await atk.sync(matchId)) as BattleSync;
  const ids = b0.myUnits.map((u) => u.id);
  await atk.control(matchId, { id: "m" as CommandId, kind: "manual", unitIds: ids, manual: true });
  clock.advance(1000);
  await until(atk, matchId, clock, 31);
  // 0분 응답은 가짜 지연 뒤(실시간 대전) 도착해 수동 지정 뒤에 반영되므로, 엔진에 들어간 공격측 명령이 하나도 없어야 한다
  expect(sim().inputs().filter((x) => x.kind === "manual")).toHaveLength(ids.length);
  expect(sim().inputs().filter((x) => x.kind === "order")).toEqual([]);
  expect((await atk.aiLog(matchId)).entries.some((e) => e.commander === "external" && e.at === 0)).toBe(true);
});
