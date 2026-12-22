// 경기 종류별 지휘 방식 규칙(#43): 편성과 전투 중 변경의 표, 꼴이 틀린 설정, 리그전에서 사람의 수동 지정·부대 명령.
import { expect, test, vi } from "vitest";
import type { BattleSync, Command, CommandId, GameApi, MatchId, MatchKind, Side, SideCommandSetup, UnitId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { catalog, DEFAULT_MAP } from "@/api/fake/data";
import { seedDemoMatch } from "@/api/fake/seed";
import { ATTACKER, DEFENDER, line, roomMatch } from "@/api/fake/testkit";

// 실제 엔진 전투를 여러 판 돌린다. 부하가 큰 기계에서 기본 5초를 넘긴다.
vi.setConfig({ testTimeout: 60_000 });

const KINDS: MatchKind[] = ["league", "practice", "ranked", "friendly", "solo"];
const external = (intervalMin: number) =>
  ({ mode: "external", provider: "anthropic", model: "claude-opus-5-5", effort: "high", intervalMin, callCap: 72, tokenCap: 400_000 }) as SideCommandSetup;
const SETUPS: SideCommandSetup[] = [{ mode: "manual" }, { mode: "builtin" }, external(15), external(30), external(60)];
const MALFORMED = [{ mode: "auto" }, external(0), external(7), undefined, null] as SideCommandSetup[];

// SETUPS 차례대로의 결과. null은 받아들임
const free = [null, null, null, null, null];
const practice = ["invalid_request", "invalid_request", null, null, null];
const ranked = [null, null, "external_ai_not_allowed", "external_ai_not_allowed", "external_ai_not_allowed"];
const LOADOUT: Record<MatchKind, (string | null)[]> = {
  league: ["invalid_request", "invalid_request", "invalid_request", null, "invalid_request"],
  practice, ranked, friendly: free, solo: free,
};
const BATTLE: Record<MatchKind, (string | null)[]> = { ...LOADOUT, league: Array(5).fill("forbidden") };

const fail = (p: Promise<unknown>) => p.then(() => null, (e) => (e instanceof ApiError ? e.code : e));
type Seat = { api: GameApi; side: Side; as?: Side };
let n = 0;
const id = () => `c-${++n}` as CommandId;

// 사람이 앉는 자리: 연습전은 한 사람이 두 진영, 혼자 연습은 공격측만
const seatsOf = (kind: MatchKind, atk: GameApi, def: GameApi): Seat[] =>
  kind === "practice" ? [{ api: atk, side: "attacker", as: "attacker" }, { api: atk, side: "defender", as: "defender" }]
    : kind === "solo" ? [{ api: atk, side: "attacker" }]
      : [{ api: atk, side: "attacker" }, { api: def, side: "defender" }];

// 편성 단계의 전투
async function loadoutMatch(kind: MatchKind) {
  const one = kind === "practice" || kind === "solo";
  const r = await roomMatch(one ? "friendly" : kind);
  for (const api of [r.atk, r.def]) await api.putKey("anthropic", "sk-test-0123456789");
  let { matchId } = r;
  if (one) {
    const room = await r.atk.createRoom({ kind, mapId: DEFAULT_MAP, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: false });
    matchId = (await r.atk.setReady(room.id, true)).matchId!;
  }
  const submit = (s: Seat, command: SideCommandSetup) => {
    const faction = s.side === "attacker" ? "rok" : "kpa";
    const units = kind === "league" ? catalog().standardLoadouts.find((l) => l.faction === faction)!.units : [line(`${faction}-reg`, 1)];
    return s.api.submitLoadout(matchId, { faction, units, command, as: s.as });
  };
  return { ...r, matchId, submit, seats: seatsOf(kind, r.atk, r.def) };
}

// 진행 중인 전투(실제 엔진). 지휘 방식은 그 경기에서 되는 것으로 시작한다
async function battle(kind: MatchKind) {
  const { srv, clock, atk, def } = await roomMatch();
  for (const api of [atk, def]) await api.putKey("anthropic", "sk-test-0123456789");
  const setup: SideCommandSetup = kind === "league" || kind === "practice" ? external(30) : { mode: "manual" };
  const matchId = seedDemoMatch(srv, {
    id: "live" as MatchId, kind, attacker: ATTACKER, defender: kind === "practice" ? ATTACKER : kind === "solo" ? null : DEFENDER,
    commanders: { attacker: setup, defender: kind === "solo" ? { mode: "builtin" } : setup },
  });
  const view = async (s: Seat, commands?: Command[]) => (await s.api.sync(matchId, { as: s.as, commands })) as BattleSync;
  return { srv, clock, matchId, view, setup, seats: seatsOf(kind, atk, def) };
}

test.each(KINDS)("loadout, %s: only the allowed commands and intervals are taken, and a refused one leaves the loadout unsubmitted", async (kind) => {
  for (const [i, setup] of SETUPS.entries())
    for (const k of seatsOf(kind, null!, null!).keys()) {
      const { submit, seats, matchId } = await loadoutMatch(kind);
      const seat = seats[k], expected = LOADOUT[kind][i];
      expect([kind, seat.side, setup, await fail(submit(seat, setup))]).toEqual([kind, seat.side, setup, expected]);
      const s = await seat.api.sync(matchId, { as: seat.as });
      expect(s.phase === "loadout" && !s.submitted).toBe(expected !== null);
    }
});

test.each(KINDS)("in battle, %s: only the allowed commands and intervals are taken, and a refused one never takes effect", async (kind) => {
  const { clock, matchId, view, seats, setup: first } = await battle(kind);
  for (const seat of seats) {
    let current = first;
    for (const [i, setup] of SETUPS.entries()) {
      const expected = BATTLE[kind][i];
      expect([seat.side, setup, await fail(seat.api.control(matchId, { id: id(), kind: "setup", setup, as: seat.as }))]).toEqual([seat.side, setup, expected]);
      if (!expected) current = setup;
      clock.advance(2000);
      expect((await view(seat)).command.setup).toEqual(current);
    }
  }
});

test.each(KINDS)("malformed setup, %s: refused as invalid_request in the loadout and in battle, and every side can still sync", async (kind) => {
  const l = await loadoutMatch(kind), b = await battle(kind);
  for (const setup of MALFORMED) {
    for (const seat of l.seats) expect([setup, await fail(l.submit(seat, setup))]).toEqual([setup, "invalid_request"]);
    for (const seat of b.seats) expect([setup, await fail(seat.api.control(b.matchId, { id: id(), kind: "setup", setup, as: seat.as }))]).toEqual([setup, "invalid_request"]);
  }
  b.clock.advance(5000);
  for (const seat of b.seats) expect((await b.view(seat)).command.setup).toEqual(b.setup);

  // 거부된 뒤에 바른 편성을 내면 전투가 시작된다. 사람이 배치하는 진영은 배치 시간(5분)을 넘긴다
  for (const seat of l.seats) await l.submit(seat, SETUPS[LOADOUT[kind].lastIndexOf(null)]);
  for (let turn = 0; turn < 2 && (await l.seats[0].api.sync(l.matchId, { as: l.seats[0].as })).phase === "deploy"; turn++) l.clock.advance(300_000);
  for (const seat of l.seats) expect((await seat.api.sync(l.matchId, { as: seat.as })).phase).toBe("battle");
});

test("league: people cannot take units into manual or order them, while the external AI and its fallback keep commanding", async () => {
  const { srv, clock, matchId, view, seats } = await battle("league");
  const refused = { accepted: false, reason: "league_ai_only" };
  for (const seat of seats) {
    const [u, v] = (await view(seat)).myUnits;
    for (const manual of [true, false])
      expect(await seat.api.control(matchId, { id: id(), kind: "manual", unitIds: [u.id], manual })).toMatchObject(refused);
    const commands: Command[] = [{ id: id(), unitId: u.id, type: "stop" }, { id: id(), unitId: v.id, type: "move", to: v.hex }];
    const sent = await view(seat, commands);
    expect(sent.acks).toEqual(commands.map((c) => ({ id: c.id, ...refused })));
    expect(sent.pending).toEqual([]);
  }
  clock.advance(100_000); // 외부 AI 호출 넷째(90분)가 실패해 대체 구간에 들어간다
  for (const seat of seats) {
    const s = await view(seat);
    expect(s.gameTime).toBe(100);
    expect(s.myUnits.filter((u) => u.manual)).toEqual([]);
    const applied = srv.matches.get(matchId)!.replay.filter((c) => c.side === seat.side);
    expect(new Set(applied.map((c) => c.issuer))).toEqual(new Set(["external_ai", "builtin_ai"]));
  }
});

test.each(["practice", "friendly"] as const)("%s: units can still be taken into manual and ordered by a person", async (kind) => {
  const { clock, matchId, view, seats } = await battle(kind);
  for (const seat of seats) {
    const [u, v] = (await view(seat)).myUnits;
    expect(await seat.api.control(matchId, { id: id(), kind: "manual", unitIds: [u.id], manual: true, as: seat.as })).toMatchObject({ accepted: true });
    expect((await view(seat, [{ id: id(), unitId: v.id, type: "stop" }])).acks).toMatchObject([{ accepted: true }]);
    clock.advance(1000);
    expect((await view(seat)).myUnits.find((x) => x.id === u.id)!.manual).toBe(true);
  }
});

test.each(KINDS)("malformed unitIds, %s: a manual request without a list of units is refused as invalid_request and changes nothing", async (kind) => {
  const { clock, matchId, view, seats } = await battle(kind);
  for (const seat of seats) {
    const units = (await view(seat)).myUnits;
    for (const unitIds of [undefined, null, units[0].id, { length: 1 }] as unknown as UnitId[][])
      expect([unitIds, await fail(seat.api.control(matchId, { id: id(), kind: "manual", unitIds, manual: true, as: seat.as }))]).toEqual([unitIds, "invalid_request"]);
  }
  clock.advance(2000);
  for (const seat of seats) expect((await view(seat)).myUnits.filter((u) => u.manual)).toEqual([]);
});
