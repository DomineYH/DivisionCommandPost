import type { FactionId, GameApi, MatchId, MatchKind, Side, SideCommandSetup, UnitTypeId, UserId } from "@/api/types";
import { creditsFor, SIDES, startBattle } from "@/api/fake/battle";
import { GOOGLE_USER } from "@/api/fake/client";
import { aiLoadout, DEFAULT_MAP } from "@/api/fake/data";
import { autoBattle } from "@/api/fake/engineSim";
import { FromTruth } from "@/api/fake/fromTruth";
import { createMatch, createRoom, enterQueue, joinRoom, setReady, submitLoadout } from "@/api/fake/rooms";
import { systemClock } from "@/api/fake/clock";
import { FakeServer, type Delay } from "@/api/fake/server";
import type { BattleSim } from "@/api/fake/sim";

// 처음 열었을 때의 가짜 서버 상태. 새로 고치면 다시 이 상태로 돌아간다.
export const DEV_USER = GOOGLE_USER; // 자동 로그인하면 가짜 구글 로그인 사용자로 시작한다
const DEV_NAME = "칠곡의밤";
// 두 명이 이미 찬 공개 방의 코드. 생성 코드(4자)와 겹치지 않게 6자로 둔다
const SEED_FULL_ROOM_CODE = "CHEOLW";

// 전투 하나를 지금 시작한다(다부동, 180분). 편성·배치를 건너뛴다: 진영마다 데모 내장 AI의 편성(aiPick)과 엔진 자동 배치.
// sim을 넘기면(테스트 대역) 그 전투를 쓰고, 편성은 그 부대들로 적는다.
export function seedDemoMatch(
  srv: FakeServer,
  o: {
    id: MatchId;
    kind: MatchKind;
    attacker: UserId;
    defender: UserId | null;
    sim?: BattleSim;
    factions?: Record<Side, FactionId>;
    commanders?: Record<Side, SideCommandSetup>;
    seed?: number;
    startedAt?: number;
  },
): MatchId {
  const m = createMatch(srv, {
    id: o.id,
    kind: o.kind,
    mapId: DEFAULT_MAP,
    season: "summer",
    credits: 100,
    speed: 1,
    players: { attacker: o.attacker, defender: o.defender },
  });
  m.duration = 180;
  if (o.seed !== undefined) m.seed = o.seed;
  const factions = o.factions ?? { attacker: "rok", defender: "kpa" };
  for (const side of SIDES) {
    m.sides[side].faction = factions[side];
    if (o.commanders) m.sides[side].setup = o.commanders[side];
  }
  let sim = o.sim;
  if (sim) {
    for (const side of SIDES) {
      const counts = new Map<string, number>();
      for (const u of sim.all().units.filter((x) => x.side === side)) counts.set(u.typeId, (counts.get(u.typeId) ?? 0) + 1);
      m.sides[side].loadout = [...counts].map(([typeId, count]) => ({ typeId: typeId as UnitTypeId, count }));
    }
  } else {
    for (const side of SIDES) m.sides[side].loadout = aiLoadout(factions[side], creditsFor(m, side));
    const sides = Object.fromEntries(SIDES.map((s) => [s, { faction: factions[s], loadout: m.sides[s].loadout! }])) as Record<Side, { faction: FactionId; loadout: NonNullable<typeof m.sides.attacker.loadout> }>;
    const engine = autoBattle({ mapId: m.mapId, seed: m.seed, commanders: { attacker: m.sides.attacker.setup.mode, defender: m.sides.defender.setup.mode }, sides });
    sim = new FromTruth(engine, m.points);
  }
  startBattle(srv, m, sim, o.startedAt ?? srv.clock.now());
  return m.id;
}

export function seed(srv: FakeServer) {
  const hosts = [
    ["user-seed-1", "백마고지"],
    ["user-seed-2", "다부동"],
  ] as const;
  const settings = { kind: "friendly", mapId: DEFAULT_MAP, season: "autumn", speed: 2, credits: 100, sides: "random", public: true } as const;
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
  // 진행 중인 친선전(versus): 배속 고정 대전. 개발 사용자 진영도 내장 AI가 지휘해 부대를 수동 지정으로 빼 볼 수 있다
  const builtin = { mode: "builtin" } as const;
  seedDemoMatch(srv, { id: "versus" as MatchId, kind: "friendly", attacker: DEV_USER, defender: "user-seed-2" as UserId, commanders: { attacker: builtin, defender: builtin } });
  seedPastMatch(srv);
  seedAiMatches(srv);
  seedDeployMatch(srv, "deploy-atk" as MatchId, "attacker");
  seedDeployMatch(srv, "deploy-def" as MatchId, "defender");
  seedDuel(srv);
}

// 상대가 편성을 먼저 낸 순위전(duel, 배속 ×5): 개발 사용자가 방어측, 상대(철원1952)는 배치하지 않는 사람.
// 두 사용자의 방 흐름(M4) 대신 편성부터 결과까지 잇는다(#36 시나리오 2·3)
function seedDuel(srv: FakeServer) {
  const rival = "user-seed-3" as UserId;
  const m = createMatch(srv, { id: "duel" as MatchId, kind: "ranked", mapId: DEFAULT_MAP, season: "summer", credits: 100, speed: 5, players: { attacker: rival, defender: DEV_USER } });
  submitLoadout(srv, m, "attacker", rival, { faction: "kpa", units: [{ typeId: "kpa-reg" as UnitTypeId, count: 1 }], command: { mode: "manual" } });
}

// 지휘 방식 창(#28)의 경기 종류별 전투. ranked: 순위전(외부 AI 불가). practice: 연습전, 개발 사용자가 양 진영(외부 AI).
// league: 리그전, 양측 외부 AI 구간 30분. 100분 전에 시작해 두어 외부 AI 호출 넷째(실패 → 내장 AI 대체)까지 기록이 있다.
// 셋 다 엔진 길이(36시간)대로 둔다: 데모 180분이면 리그전은 연 뒤 80초 만에 끝난다
function seedAiMatches(srv: FakeServer) {
  const ai = { mode: "external", provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium", intervalMin: 30, callCap: 72, tokenCap: 400_000 } as const;
  const rival = "user-seed-3" as UserId;
  seedDemoMatch(srv, { id: "ranked" as MatchId, kind: "ranked", attacker: DEV_USER, defender: rival });
  seedDemoMatch(srv, { id: "practice" as MatchId, kind: "practice", attacker: DEV_USER, defender: DEV_USER, commanders: { attacker: ai, defender: { ...ai, provider: "google", model: "gemini-pro" } } });
  seedDemoMatch(srv, { id: "league" as MatchId, kind: "league", attacker: DEV_USER, defender: rival, commanders: { attacker: ai, defender: ai }, startedAt: srv.clock.now() - 100 * 1000 });
  for (const id of ["ranked", "practice", "league"]) srv.matches.get(id as MatchId)!.duration = 2160;
}

// 배치 단계의 친선전(deploy-atk·deploy-def): 개발 사용자가 공격측·방어측, 상대는 배치하지 않는 사람(다부동). 연 순간부터 방어측 5분
function seedDeployMatch(srv: FakeServer, id: MatchId, side: "attacker" | "defender") {
  const rival = "user-seed-2" as UserId;
  const players = side === "attacker" ? { attacker: DEV_USER, defender: rival } : { attacker: rival, defender: DEV_USER };
  const m = createMatch(srv, { id, kind: "friendly", mapId: DEFAULT_MAP, season: "summer", credits: 100, speed: 1, players });
  const army = (faction: "rok" | "kpa") => ({
    faction,
    units: [{ typeId: `${faction}-reg` as UnitTypeId, count: 1 }, { typeId: (faction === "rok" ? "rok-m3" : "kpa-a76") as UnitTypeId, count: 1 }], // 본부·대대 셋·포병
    command: { mode: "manual" as const },
  });
  submitLoadout(srv, m, "defender", players.defender, army("kpa"));
  submitLoadout(srv, m, "attacker", players.attacker, army("rok"));
}

// 내 전적의 지난 전투(past-1): 개발 사용자(국군)가 방어측으로 다부동(북한군)에게 이긴 순위전. 양측 내장 AI의 180분 전투를 전투 길이만큼 전에 시작해 둔다.
// seed 때 돌리지 않는다(화면을 열 때마다 seed한다): 처음 읽을 때 끝까지 따라잡는다.
// 시드는 개발 사용자가 "승"(결정적 승이 아닌)이 되는 것으로 골랐다: 내 전적(data.ts)의 판정과 맞아야 한다.
export const PAST_SEED = 0;
function seedPastMatch(srv: FakeServer) {
  const builtin = { mode: "builtin" } as const;
  seedDemoMatch(srv, {
    id: "past-1" as MatchId,
    kind: "ranked",
    attacker: "user-seed-2" as UserId,
    defender: DEV_USER,
    factions: { attacker: "kpa", defender: "rok" },
    commanders: { attacker: builtin, defender: builtin },
    seed: PAST_SEED,
    startedAt: srv.clock.now() - 180 * 1000,
  });
}

let dev: FakeServer | null = null;

// 브라우저의 개발용 가짜 서버 하나. 처음 부를 때의 지연으로 만들고 seed한다.
function devServer(delaySec: Delay): FakeServer {
  if (!dev) {
    dev = new FakeServer({ clock: systemClock, delaySec });
    seed(dev);
  }
  return dev;
}

// 이미 만든 서버. 아직 없으면 null(만들지 않는다)
export const liveServer = (): FakeServer | null => dev;

// 접근자의 시작 클라이언트. 자동 로그인이면 표시 이름이 있는 개발 사용자, 아니면 로그아웃(구글 사용자는 이름 없이 첫 로그인)
export function devClient(delaySec: Delay, signedIn: boolean): GameApi {
  const srv = devServer(delaySec);
  if (!signedIn) return srv.clientFor(null);
  srv.user(DEV_USER).displayName = DEV_NAME;
  return srv.clientFor(DEV_USER);
}
