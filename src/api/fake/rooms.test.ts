// 방 경로가 규칙 엔진 위에서 돈다(A4): 편성 → 엔진 부대(C8), 옛 typeId 판정, 내장 AI 상대의 편성.
import { expect, test } from "vitest";
import type { BattleSync, CommandId, DeploySync, MapId, MatchKind } from "@/api/types";
import { ApiError } from "@/api/errors";
import { aiLoadout, catalog } from "@/api/fake/data";
import { line, roomMatch } from "@/api/fake/testkit";

const fail = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => [e.code, e.detail]);

test("C8: one regiment becomes three battalions and the HQ; the second battalion's order survives a JSON round trip", async () => {
  const { clock, atk, def, matchId } = await roomMatch();
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  const d = (await def.sync(matchId)) as DeploySync;
  const reg = "제19연대";
  expect(d.myUnits.map((u) => [u.typeId, u.name, u.group])).toEqual([
    ["kpa-hq", "제13보병사단 본부", ""],
    ["kpa-reg", `${reg} 1대대`, reg],
    ["kpa-reg", `${reg} 2대대`, reg],
    ["kpa-reg", `${reg} 3대대`, reg],
  ]);
  expect(new Set(d.myUnits.map((u) => u.id)).size).toBe(4);

  clock.advance(600_000); // 두 진영 모두 시간 초과 → 엔진 자동 배치 → 전투
  const b = (await atk.sync(matchId)) as BattleSync;
  expect(b.phase).toBe("battle");
  const second = b.myUnits[2];
  expect(second.name).toBe("제11연대 2대대");
  const to = { q: second.hex.q, r: second.hex.r + 1 };
  const sent = await atk.sync(matchId, { commands: [{ id: "c1" as CommandId, unitId: second.id, type: "move", to }] });
  expect(JSON.parse(JSON.stringify(sent))).toEqual(sent);
  clock.advance(2000);
  const after = (await atk.sync(matchId)) as BattleSync;
  const unit = JSON.parse(JSON.stringify(after)).myUnits.find((u: { id: string }) => u.id === second.id);
  expect(unit.order).toEqual({ type: "move", to });
});

test("C8: catalog ids from before the engine are refused, never swapped for a new one", async () => {
  const { atk, matchId } = await roomMatch();
  expect(await fail(atk.saveLoadout({ name: "옛 편성", faction: "rok", units: [line("rok-inf", 2)] }))).toEqual(["invalid_loadout", "unknown_unit"]);
  expect(await atk.savedLoadouts()).toEqual([]);
  expect(await fail(atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-inf", 2)], command: { mode: "manual" } }))).toEqual(["invalid_loadout", "unknown_unit"]);
  expect(await atk.saveLoadout({ name: "새 편성", faction: "rok", units: [line("rok-reg", 1)] })).toMatchObject({ units: [line("rok-reg", 1)] });
});

test("a solo opponent takes the built-in AI's loadout for its credits (aiPick)", async () => {
  const { srv, atk } = await roomMatch();
  const room = await atk.createRoom({ kind: "solo", mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: false });
  const ready = await atk.setReady(room.id, true);
  const m = srv.matches.get(ready.matchId!)!;
  expect(m.sides.defender.loadout).toEqual(catalog().standardLoadouts.find((l) => l.faction === "kpa")!.units);
});

test("a solo opponent that attacks buys for the 1.3 times of an attacker", async () => {
  const { srv, atk } = await roomMatch();
  const room = await atk.createRoom({ kind: "solo", mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_defender", public: false });
  const { loadout } = srv.matches.get((await atk.setReady(room.id, true)).matchId!)!.sides.attacker;
  expect(loadout).toEqual(aiLoadout("kpa", 130));
  expect(loadout).not.toEqual(aiLoadout("kpa", 100));
});

test("a league room cannot be created with 80 credits; at 100 the defender can submit every standard loadout", async () => {
  const { atk } = await roomMatch();
  const create = (kind: MatchKind, credits: 80 | 100 | 130) =>
    atk.createRoom({ kind, mapId: "dabu" as MapId, season: "summer", speed: 2, credits, sides: "host_attacker", public: false });
  expect(await fail(create("league", 80))).toEqual(["invalid_request", undefined]);
  for (const kind of ["ranked", "friendly", "practice", "solo"] as const) expect((await create(kind, 80)).settings.credits).toBe(80);
  for (const credits of [100, 130] as const) expect((await create("league", credits)).settings.credits).toBe(credits);

  const command = { mode: "external", provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium", intervalMin: 30, callCap: 72, tokenCap: 400_000 } as const;
  for (const { faction, units } of catalog().standardLoadouts) {
    const { def, matchId } = await roomMatch("league");
    await def.putKey("anthropic", "sk-test-0123456789");
    expect(await fail(def.submitLoadout(matchId, { faction, units, command }))).toBeNull();
  }
});
