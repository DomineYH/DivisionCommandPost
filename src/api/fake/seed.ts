import type { GameApi, MatchId, MatchKind, UnitId, UnitTypeId, UserId } from "@/api/types";
import { finish, startBattle } from "@/api/fake/battle";
import { GOOGLE_USER } from "@/api/fake/client";
import { demoMap } from "@/api/fake/data";
import { createMatch, createRoom, enterQueue, joinRoom, setReady, submitLoadout } from "@/api/fake/rooms";
import { demoScenario } from "@/api/fake/script";
import { systemClock } from "@/api/fake/clock";
import { FakeServer, type Delay } from "@/api/fake/server";
import { ScriptedSim, type BattleSim } from "@/api/fake/sim";

// 처음 열었을 때의 가짜 서버 상태. 새로 고치면 다시 이 상태로 돌아간다.
export const DEV_USER = GOOGLE_USER; // 자동 로그인하면 가짜 구글 로그인 사용자로 시작한다
const DEV_NAME = "칠곡의밤";
// 두 명이 이미 찬 공개 방의 코드. 생성 코드(4자)와 겹치지 않게 6자로 둔다
const SEED_FULL_ROOM_CODE = "CHEOLW";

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
  const settings = { kind: "friendly", mapId: demoMap.id, season: "autumn", speed: 2, credits: 100, sides: "random", public: true } as const;
  const rooms = hosts.map(([id, name]) => {
    srv.user(id as UserId).displayName = name;
    return createRoom(srv, id as UserId, settings);
  });
  // 첫 방의 방장은 준비를 마쳐 두었다: 들어간 사람이 준비하면 바로 시작한다
  setReady(srv, rooms[0].hostId, rooms[0].id, true);
  // 준비를 마친 리그전 방: 들어가 준비하면 표준 편성 단계가 열린다
  const leagueHost = "user-seed-6" as UserId;
  srv.user(leagueHost).displayName = "장진호";
  const league = createRoom(srv, leagueHost, { ...settings, kind: "league" });
  setReady(srv, leagueHost, league.id, true);

  const [a, b, q] = (["철원1952", "횡성", "압록강"] as const).map((name, i) => {
    const id = `user-seed-${i + 3}` as UserId;
    srv.user(id).displayName = name;
    return id;
  });
  const full = createRoom(srv, a, { ...settings, kind: "ranked", season: "winter" });
  joinRoom(srv, b, full.code);
  full.code = SEED_FULL_ROOM_CODE;
  // 자동 매칭 대기열에서 기다리는 상대 하나
  enterQueue(srv, q);
  srv.user(DEV_USER);
  seedDemoMatch(srv, { id: "demo" as MatchId, kind: "solo", attacker: DEV_USER, defender: null });
  seedPastMatch(srv);
  seedDeployMatch(srv, "deploy-atk" as MatchId, "attacker");
  seedDeployMatch(srv, "deploy-def" as MatchId, "defender");
}

// 배치 단계의 친선전(deploy-atk·deploy-def): 개발 사용자가 공격측·방어측, 상대는 배치하지 않는 사람(다부동). 연 순간부터 방어측 5분
function seedDeployMatch(srv: FakeServer, id: MatchId, side: "attacker" | "defender") {
  const rival = "user-seed-2" as UserId;
  const players = side === "attacker" ? { attacker: DEV_USER, defender: rival } : { attacker: rival, defender: DEV_USER };
  const m = createMatch(srv, { id, kind: "friendly", mapId: demoMap.id, season: "summer", credits: 100, speed: 1, players });
  const army = (faction: "rok" | "kpa") => ({
    faction,
    units: [{ typeId: `${faction}-inf` as UnitTypeId, count: 3 }, { typeId: `${faction}-art` as UnitTypeId, count: 1 }],
    command: { mode: "manual" as const },
  });
  submitLoadout(srv, m, "defender", players.defender, army("kpa"));
  submitLoadout(srv, m, "attacker", players.attacker, army("rok"));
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
