import type { GameApi, MatchId, MatchKind, UnitId, UnitTypeId, UserId } from "@/api/types";
import { finish, startBattle } from "@/api/fake/battle";
import { GOOGLE_USER } from "@/api/fake/client";
import { demoMap } from "@/api/fake/data";
import { createMatch, createRoom } from "@/api/fake/rooms";
import { demoScenario } from "@/api/fake/script";
import { systemClock } from "@/api/fake/clock";
import { FakeServer, type Delay } from "@/api/fake/server";
import { ScriptedSim, type BattleSim } from "@/api/fake/sim";

// 처음 열었을 때의 가짜 서버 상태. 새로 고치면 다시 이 상태로 돌아간다.
export const DEV_USER = GOOGLE_USER; // 자동 로그인하면 가짜 구글 로그인 사용자로 시작한다
const DEV_NAME = "칠곡의밤";

// 각본 전투 하나를 지금 시작한다. 편성·배치를 건너뛴다.
export function seedDemoMatch(
  srv: FakeServer,
  o: { id: MatchId; kind: MatchKind; attacker: UserId; defender: UserId | null; sim?: BattleSim },
): MatchId {
  const m = createMatch(srv, {
    id: o.id,
    kind: o.kind,
    mapId: demoMap.id,
    season: "summer",
    credits: 100,
    speed: 1,
    players: { attacker: o.attacker, defender: o.defender },
  });
  m.duration = 180;
  m.sides.attacker.faction = "rok";
  m.sides.defender.faction = "kpa";
  const sim = o.sim ?? new ScriptedSim(demoScenario());
  for (const side of ["attacker", "defender"] as const) {
    const counts = new Map<string, number>();
    for (const u of sim.truth().units.filter((x) => x.side === side)) counts.set(u.typeId, (counts.get(u.typeId) ?? 0) + 1);
    m.sides[side].loadout = [...counts].map(([typeId, count]) => ({ typeId: typeId as UnitTypeId, count }));
  }
  startBattle(srv, m, sim, srv.clock.now());
  return m.id;
}

export function seed(srv: FakeServer) {
  const hosts = [
    ["user-seed-1", "백마고지"],
    ["user-seed-2", "다부동"],
  ] as const;
  for (const [id, name] of hosts) {
    srv.user(id as UserId).displayName = name;
    createRoom(srv, id as UserId, {
      kind: "friendly",
      mapId: demoMap.id,
      season: "autumn",
      speed: 2,
      credits: 100,
      sides: "random",
      public: true,
    });
  }
  srv.user(DEV_USER);
  seedDemoMatch(srv, { id: "demo" as MatchId, kind: "solo", attacker: DEV_USER, defender: null });
  seedPastMatch(srv);
}

// 내 전적의 지난 전투(past-1): 개발 사용자가 방어측으로 다부동에게 이긴 순위전. 각본을 끝까지 돌려 끝낸다.
function seedPastMatch(srv: FakeServer) {
  const s = demoScenario();
  const atk1 = "atk-1" as UnitId;
  const sim = new ScriptedSim({
    ...s,
    paths: { ...s.paths, [atk1]: s.paths[atk1]!.slice(0, 3) }, // 갈림길에 닿지 않는다
    events: [
      { at: 50, unitId: atk1, kind: "strength", value: 1600 },
      { at: 55, unitId: "def-2" as UnitId, kind: "strength", value: 1600 },
      { at: 60, unitId: "atk-3" as UnitId, kind: "destroy" },
    ],
  });
  const id = seedDemoMatch(srv, { id: "past-1" as MatchId, kind: "ranked", attacker: "user-seed-2" as UserId, defender: DEV_USER, sim });
  const m = srv.matches.get(id)!;
  m.sides.attacker.faction = "kpa";
  m.sides.defender.faction = "rok";
  while (!sim.ended()) sim.step();
  finish(srv, m, sim.ended()!, null);
}

let dev: FakeServer | null = null;

// 브라우저의 개발용 가짜 서버 하나. 처음 부를 때의 지연으로 만들고 seed한다.
export function devServer(delaySec: Delay): FakeServer {
  if (!dev) {
    dev = new FakeServer({ clock: systemClock, delaySec });
    seed(dev);
  }
  return dev;
}

// 접근자의 시작 클라이언트. 자동 로그인이면 표시 이름이 있는 개발 사용자, 아니면 로그아웃(구글 사용자는 이름 없이 첫 로그인)
export function devClient(delaySec: Delay, signedIn: boolean): GameApi {
  const srv = devServer(delaySec);
  if (!signedIn) return srv.clientFor(null);
  srv.user(DEV_USER).displayName = DEV_NAME;
  return srv.clientFor(DEV_USER);
}
