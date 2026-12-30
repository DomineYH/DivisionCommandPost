import type {
  DeployRequest,
  DeployUnit,
  FactionId,
  Hex,
  LoadoutRequest,
  MapId,
  MatchId,
  MatchKind,
  QueueStatus,
  Room,
  RoomId,
  RoomSettings,
  RoomSummary,
  Season,
  Side,
  Speed,
  UnitId,
  UnitTypeId,
  UserId,
} from "@/api/types";
import { autoDeploy, canPlace, dist } from "@/api/core";
import { deployUnits } from "@/api/core/data";
import { ApiError } from "@/api/errors";
import { DEPLOY_MS, ONE_PLAYER, SIDES, checkSetup, creditsFor, finish, loadoutLeft, notifyBoth, startBattle } from "@/api/fake/battle";
import { aiLoadout, catalog, DEFAULT_MAP, deployZone, itemIndex, mapOf, typeOf } from "@/api/fake/data";
import { newAi } from "@/api/fake/commander";
import type { Match, RoomState } from "@/api/fake/model";
import type { FakeServer } from "@/api/fake/server";
import { WasmSim } from "@/api/fake/wasmSim";

// 전투 전 경로: 방, 자동 매칭, 편성, 배치.
const KINDS: MatchKind[] = ["ranked", "friendly", "practice", "league", "solo"];
const AI_FACTION: FactionId = "kpa";

export function createMatch(
  srv: FakeServer,
  spec: { id?: MatchId; kind: MatchKind; mapId: MapId; season: Season; credits: 80 | 100 | 130; speed: Speed; players: Record<Side, UserId | null> },
): Match {
  const side = (userId: UserId | null) => ({
    userId,
    displayName: userId ? (srv.user(userId).displayName ?? "지휘관") : "내장 AI",
    faction: userId ? null : AI_FACTION,
    loadout: null,
    setup: userId ? { mode: "manual" as const } : { mode: "builtin" as const },
    attackContacts: new Map(),
    events: [],
    ai: newAi(),
    rev: 0,
  });
  const m: Match = {
    id: spec.id ?? (srv.nextId("match") as MatchId),
    kind: spec.kind,
    mapId: spec.mapId,
    season: spec.season,
    credits: spec.credits,
    createdAt: srv.clock.now(),
    phase: "loadout",
    sides: { attacker: side(spec.players.attacker), defender: side(spec.players.defender) },
    deploy: null,
    sim: null,
    duration: 2160,
    seed: srv.nextSeq(),
    commanders: null,
    pace: { anchorReal: 0, anchorGame: 0, speed: spec.speed, paused: false, fixed: spec.kind !== "solo" },
    fogAt: 0,
    queue: [],
    processed: new Map(),
    seq: 0,
    end: null,
    replay: [],
    deployment: { attacker: [], defender: [] },
  };
  // 내장 AI 상대의 편성은 데모 내장 AI의 편성 규칙(aiPick)으로 그 진영 크레딧만큼 [Demo:1080]
  for (const side of SIDES) if (!m.sides[side].userId) m.sides[side].loadout = aiLoadout(AI_FACTION, creditsFor(m, side, AI_FACTION));
  srv.matches.set(m.id, m);
  return m;
}

// ── 방 ──
const validSettings = (s: RoomSettings) =>
  KINDS.includes(s?.kind) && [1, 2, 5, 10].includes(s.speed) && (s.speed !== 10 || s.kind === "solo") &&
  [80, 100, 130].includes(s.credits) && (s.credits !== 80 || s.kind !== "league") && ["host_attacker", "host_defender", "random"].includes(s.sides) &&
  ["spring", "summer", "autumn", "winter"].includes(s.season) && !!mapOf(s.mapId) && typeof s.public === "boolean";

export function roomView(srv: FakeServer, r: RoomState): Room {
  return {
    id: r.id,
    code: r.code,
    hostId: r.hostId,
    settings: { ...r.settings },
    members: r.members.map((x) => ({
      userId: x.userId,
      displayName: srv.user(x.userId).displayName ?? "지휘관",
      ready: x.ready,
      connected: true,
      side: hostSide(r, x.userId),
    })),
    status: r.status,
    matchId: r.matchId,
  };
}

function hostSide(r: RoomState, userId: UserId): Side | null {
  if (r.settings.sides === "random") return null;
  const host: Side = r.settings.sides === "host_attacker" ? "attacker" : "defender";
  return userId === r.hostId ? host : host === "attacker" ? "defender" : "attacker";
}

export function createRoom(srv: FakeServer, userId: UserId, settings: RoomSettings): RoomState {
  if (!validSettings(settings)) throw new ApiError("invalid_request");
  const n = srv.nextSeq();
  const r: RoomState = {
    id: `room-${n}` as RoomId,
    code: ((n * 7919 + 100_000) % 900_000 + 100_000).toString(36).toUpperCase(),
    hostId: userId,
    settings: (({ kind, mapId, season, speed, credits, sides, public: open }) => ({ kind, mapId, season, speed, credits, sides, public: open }))(settings),
    members: [{ userId, ready: false }],
    status: "waiting",
    matchId: null,
  };
  srv.rooms.set(r.id, r);
  srv.notifier.notify("lobby");
  return r;
}

export function memberRoom(srv: FakeServer, userId: UserId, roomId: RoomId): RoomState {
  const r = srv.rooms.get(roomId);
  if (!r || !r.members.some((x) => x.userId === userId)) throw new ApiError("room_not_found");
  return r;
}

export function joinRoom(srv: FakeServer, userId: UserId, code: string): RoomState {
  const r = [...srv.rooms.values()].find((x) => x.code === String(code).trim().toUpperCase());
  if (!r) throw new ApiError("room_not_found");
  if (r.members.some((x) => x.userId === userId)) return r;
  if (r.status !== "waiting") throw new ApiError("room_closed");
  if (r.members.length >= (ONE_PLAYER.includes(r.settings.kind) ? 1 : 2)) throw new ApiError("room_full");
  r.members.push({ userId, ready: false });
  srv.notifier.notify(`room:${r.id}`);
  srv.notifier.notify("lobby");
  return r;
}

export function setReady(srv: FakeServer, userId: UserId, roomId: RoomId, ready: boolean): RoomState {
  const r = memberRoom(srv, userId, roomId);
  if (r.status !== "waiting") throw new ApiError("room_closed");
  r.members.find((x) => x.userId === userId)!.ready = ready === true;
  const full = r.members.length === (ONE_PLAYER.includes(r.settings.kind) ? 1 : 2);
  if (full && r.members.every((x) => x.ready)) {
    const [a, b] = r.members.map((x) => x.userId);
    const hostAttacks = r.settings.sides === "random" ? srv.flip() : r.settings.sides === "host_attacker";
    const opponent = r.settings.kind === "practice" ? a : (b ?? null);
    const players = hostAttacks ? { attacker: a, defender: opponent } : { attacker: opponent, defender: a };
    const m = createMatch(srv, { ...r.settings, players });
    Object.assign(r, { status: "started", matchId: m.id });
  }
  srv.notifier.notify(`room:${r.id}`);
  srv.notifier.notify("lobby");
  return r;
}

export function leaveRoom(srv: FakeServer, userId: UserId, roomId: RoomId) {
  const r = memberRoom(srv, userId, roomId);
  r.members = r.members.filter((x) => x.userId !== userId);
  if (userId === r.hostId && r.status === "waiting") r.status = "closed";
  srv.notifier.notify(`room:${r.id}`);
  srv.notifier.notify("lobby");
}

export function openRooms(srv: FakeServer): RoomSummary[] {
  return [...srv.rooms.values()]
    .filter((r) => r.settings.public && r.status === "waiting")
    .map((r) => ({
      id: r.id,
      code: r.code,
      hostName: srv.user(r.hostId).displayName ?? "지휘관",
      settings: { ...r.settings },
      memberCount: r.members.length,
    }));
}

// ── 자동 매칭: 배속 ×2, 크레딧 100, 공방은 번갈아 ──
// 진행 중인 매칭 경기. 끝난 경기면 이 사용자의 기록만 지운다(상대의 기록은 상대가 읽을 때 지워진다).
function currentMatch(srv: FakeServer, userId: UserId, now: number): MatchId | undefined {
  const matchId = srv.matched.get(userId);
  if (!matchId) return undefined;
  const m = srv.matches.get(matchId)!;
  srv.advance(m, now);
  if (m.phase !== "ended") return matchId;
  srv.matched.delete(userId);
  return undefined;
}

export function enterQueue(srv: FakeServer, userId: UserId): QueueStatus {
  const now = srv.clock.now();
  if (!currentMatch(srv, userId, now) && !srv.waiting.some((w) => w.userId === userId)) {
    const partner = srv.waiting.find((w) => w.userId !== userId);
    if (partner) {
      srv.waiting = srv.waiting.filter((w) => w !== partner);
      const first = srv.flip();
      const players = first ? { attacker: partner.userId, defender: userId } : { attacker: userId, defender: partner.userId };
      const m = createMatch(srv, { kind: "ranked", mapId: DEFAULT_MAP, season: "summer", credits: 100, speed: 2, players });
      srv.matched.set(userId, m.id);
      srv.matched.set(partner.userId, m.id);
    } else srv.waiting.push({ userId, since: now });
    srv.notifier.notify("lobby");
  }
  return queueStatus(srv, userId, now);
}

export function queueStatus(srv: FakeServer, userId: UserId, now = srv.clock.now()): QueueStatus {
  const matchId = currentMatch(srv, userId, now);
  if (matchId) return { state: "matched", matchId };
  const w = srv.waiting.find((x) => x.userId === userId);
  return w ? { state: "waiting", waitedMs: now - w.since } : { state: "idle" };
}

export function leaveQueue(srv: FakeServer, userId: UserId) {
  srv.waiting = srv.waiting.filter((w) => w.userId !== userId);
  srv.matched.delete(userId);
  srv.notifier.notify("lobby");
}

// ── 편성 ──
export function submitLoadout(srv: FakeServer, m: Match, side: Side, userId: UserId, req: LoadoutRequest) {
  if (m.phase === "ended") throw new ApiError("match_ended");
  if (m.phase !== "loadout") throw new ApiError("wrong_phase");
  if (!catalog().factions.some((f) => f.id === req?.faction) || !Array.isArray(req.units)) throw new ApiError("invalid_request");
  const counts = new Map<string, number>();
  for (const line of req.units) {
    if (!Number.isInteger(line?.count) || line.count < 1) throw new ApiError("invalid_request");
    const t = typeOf(line.typeId);
    if (!t || t.faction !== req.faction) throw new ApiError("invalid_loadout", "unknown_unit");
    counts.set(t.id, (counts.get(t.id) ?? 0) + line.count);
  }
  if (!counts.get(`${req.faction}-reg`)) throw new ApiError("invalid_loadout", "no_infantry"); // 보병연대 하나 이상
  const standard = catalog().standardLoadouts.find((l) => l.faction === req.faction)!.units;
  if (m.kind === "league" && (standard.length !== counts.size || standard.some((l) => counts.get(l.typeId) !== l.count)))
    throw new ApiError("invalid_loadout", "league_fixed");
  let cost = 0;
  for (const [id, n] of counts) {
    const t = typeOf(id as UnitTypeId)!;
    if (n > t.cap) throw new ApiError("invalid_loadout", "cap_exceeded");
    cost += t.cost * n;
  }
  if (cost > creditsFor(m, side, req.faction)) throw new ApiError("invalid_loadout", "credit_exceeded");
  checkSetup(srv, m, userId, req.command);
  Object.assign(m.sides[side], { faction: req.faction, loadout: req.units.map((l) => ({ ...l })), setup: req.command });
  if (SIDES.every((s) => m.sides[s].loadout)) toDeploy(srv, m, srv.clock.now());
  notifyBoth(srv, m);
}

// 양측이 제한 시간 안에 내지 않으면 무효다. 누가 내지 않았는지는 따지지 않는다
export function loadoutTimeout(srv: FakeServer, m: Match, now: number) {
  if (m.phase === "loadout" && loadoutLeft(m, now) === 0) finish(srv, m, "void", null);
}

// ── 배치: 방어측 먼저, 진영당 현실 5분. 빠진 부대는 서버가 코어의 자동 배치로 놓는다 ──
// 편성 → 부대(코어 buildRoster: 연대 = 대대 셋, 본부 자동, 이름·소속은 데모 규칙).
const rosterOf = (m: Match, side: Side) => deployUnits(m.mapId, side, { faction: m.sides[side].faction!, loadout: m.sides[side].loadout!, deployment: [] });
// 코어가 진영 전체에 고른 칸. -1이면 자리가 없다.
function autoHexes(m: Match, side: Side, roster: DeployUnit[]) {
  const faction = m.sides[side].faction!;
  return autoDeploy(m.mapId, side, faction, Uint8Array.from(roster, (u) => itemIndex(faction, u.typeId)));
}
// 외부 AI 진영은 배치도 서버가 한다(H8)
const autoSide = (m: Match, side: Side) => !m.sides[side].userId || m.sides[side].setup.mode === "external";

function toDeploy(srv: FakeServer, m: Match, now: number) {
  m.phase = "deploy";
  m.deploy = { turn: "defender", turnStart: now, roster: { attacker: rosterOf(m, "attacker"), defender: rosterOf(m, "defender") }, placed: new Map() };
  if (autoSide(m, "defender")) passTurn(srv, m, now);
}

// 빠진 부대: 코어 autoDeploy가 진영 전체에 고른 칸을 쓰고, 이미 찬 칸이면 가장 가까운 빈 배치 가능 칸.
function autoPlace(m: Match, side: Side) {
  const { mapId } = m, { width, terrain } = mapOf(mapId)!, d = m.deploy!, faction = m.sides[side].faction!;
  const occ = new Uint8Array(terrain.length), plan = autoHexes(m, side, d.roster[side]);
  for (const h of d.placed.values()) occ[h.r * width + h.q] = 1;
  d.roster[side].forEach((u, k) => {
    if (d.placed.has(u.id)) return;
    const item = itemIndex(faction, u.typeId), want = plan[k] >= 0 ? plan[k] : (deployZone(mapId, side)[0] ?? 0);
    let best = canPlace(mapId, side, faction, item, want, occ) ? want : -1;
    if (best < 0) {
      let bd = Infinity;
      for (let j = 0; j < terrain.length; j++) if (canPlace(mapId, side, faction, item, j, occ) && dist(mapId, want, j) < bd) { bd = dist(mapId, want, j); best = j; }
    }
    if (best < 0) return; // 자리가 없으면 배치되지 못한 채 시작과 함께 빠진다(데모 규칙)
    occ[best] = 1;
    d.placed.set(u.id, { q: best % width, r: Math.floor(best / width) });
  });
}

// 편성과 놓은 칸으로 코어의 전투를 만들어 시작한다.
function openBattle(srv: FakeServer, m: Match, roster: Record<Side, DeployUnit[]>, placed: Map<UnitId, Hex>, at: number) {
  const side = (s: Side) => ({
    displayName: "",
    faction: m.sides[s].faction!,
    loadout: m.sides[s].loadout!,
    deployment: roster[s].flatMap((u) => (placed.has(u.id) ? [{ unitId: u.id, typeId: u.typeId, hex: placed.get(u.id)! }] : [])),
  });
  const commanders = { attacker: m.sides.attacker.setup.mode, defender: m.sides.defender.setup.mode };
  startBattle(srv, m, new WasmSim({ mapId: m.mapId, seed: m.seed, sides: { attacker: side("attacker"), defender: side("defender") }, commanders }), at);
}

// 편성만으로 양측을 자동 배치해 시작한다. 개발용 시드 전투가 쓴다.
export function autoBattle(srv: FakeServer, m: Match, at: number) {
  const roster = { attacker: rosterOf(m, "attacker"), defender: rosterOf(m, "defender") }, { width } = mapOf(m.mapId)!;
  const placed = new Map<UnitId, Hex>();
  for (const side of SIDES)
    autoHexes(m, side, roster[side]).forEach((i, k) => {
      if (i >= 0) placed.set(roster[side][k].id, { q: i % width, r: Math.floor(i / width) });
    });
  openBattle(srv, m, roster, placed, at);
}

function passTurn(srv: FakeServer, m: Match, at: number) {
  const d = m.deploy!;
  autoPlace(m, d.turn);
  if (d.turn === "defender") {
    Object.assign(d, { turn: "attacker", turnStart: at });
    if (autoSide(m, "attacker")) passTurn(srv, m, at);
    return;
  }
  openBattle(srv, m, d.roster, d.placed, at);
}

export function deployTimeouts(srv: FakeServer, m: Match, now: number) {
  while (m.phase === "deploy" && now >= m.deploy!.turnStart + DEPLOY_MS) passTurn(srv, m, m.deploy!.turnStart + DEPLOY_MS);
}

export function submitDeploy(srv: FakeServer, m: Match, side: Side, req: DeployRequest, now: number) {
  if (m.phase === "ended") throw new ApiError("match_ended");
  if (m.phase !== "deploy") throw new ApiError("wrong_phase");
  const d = m.deploy!;
  if (d.turn !== side) throw new ApiError("not_your_turn");
  if (!Array.isArray(req?.placements)) throw new ApiError("invalid_request");
  const { width, height } = mapOf(m.mapId)!, occ = new Uint8Array(width * height), faction = m.sides[side].faction!;
  const placed = new Map<UnitId, Hex>();
  for (const p of req.placements) {
    if (!Number.isInteger(p?.hex?.q) || !Number.isInteger(p.hex.r)) throw new ApiError("invalid_request");
    const u = d.roster[side].find((x) => x.id === p.unitId);
    if (!u || placed.has(p.unitId)) throw new ApiError("invalid_deploy", "unknown_unit");
    const i = p.hex.r * width + p.hex.q;
    if (p.hex.q < 0 || p.hex.q >= width || p.hex.r < 0 || p.hex.r >= height) throw new ApiError("invalid_deploy", "out_of_zone");
    if (occ[i]) throw new ApiError("invalid_deploy", "occupied");
    if (!canPlace(m.mapId, side, faction, itemIndex(faction, u.typeId), i, occ)) throw new ApiError("invalid_deploy", "out_of_zone");
    occ[i] = 1;
    placed.set(p.unitId, { q: p.hex.q, r: p.hex.r });
  }
  for (const u of d.roster[side]) d.placed.delete(u.id);
  for (const [id, h] of placed) d.placed.set(id, h);
  if (req.draft) return; // 놓는 중이라는 것은 아무에게도 알리지 않는다
  passTurn(srv, m, now);
  notifyBoth(srv, m);
}
