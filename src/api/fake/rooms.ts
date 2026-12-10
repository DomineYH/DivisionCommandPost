import type {
  DeployRequest,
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
import { ApiError } from "@/api/errors";
import { DEPLOY_MS, SIDES, checkSetup, creditsFor, notifyBoth, startBattle } from "@/api/fake/battle";
import { catalog, demoMap, deployZone, typeOf } from "@/api/fake/data";
import { createFog } from "@/api/fake/fog";
import type { Match, RoomState } from "@/api/fake/model";
import type { FakeServer } from "@/api/fake/server";
import { ScriptedSim, makeUnit } from "@/api/fake/sim";

// 전투 전 경로: 방, 자동 매칭, 편성, 배치.
const KINDS: MatchKind[] = ["ranked", "friendly", "practice", "league", "solo"];
const ONE_PLAYER: MatchKind[] = ["solo", "practice"];
const AI_FACTION: FactionId = "kpa";

export function createMatch(
  srv: FakeServer,
  spec: { id?: MatchId; kind: MatchKind; mapId: MapId; season: Season; credits: 80 | 100 | 130; speed: Speed; players: Record<Side, UserId | null> },
): Match {
  const side = (userId: UserId | null) => ({
    userId,
    displayName: userId ? (srv.user(userId).displayName ?? "지휘관") : "내장 AI",
    faction: userId ? null : AI_FACTION,
    loadout: userId ? null : catalog.standardLoadouts.find((l) => l.faction === AI_FACTION)!.units,
    setup: userId ? { mode: "manual" as const } : { mode: "builtin" as const },
    manual: new Set<UnitId>(),
    attackContacts: new Map(),
    fog: createFog(),
    rev: 0,
  });
  const m: Match = {
    id: spec.id ?? (srv.nextId("match") as MatchId),
    kind: spec.kind,
    mapId: spec.mapId,
    season: spec.season,
    credits: spec.credits,
    phase: "loadout",
    sides: { attacker: side(spec.players.attacker), defender: side(spec.players.defender) },
    deploy: null,
    sim: null,
    duration: 2160,
    pace: { anchorReal: 0, anchorGame: 0, speed: spec.speed, paused: false, fixed: spec.kind !== "solo" },
    fogAt: 0,
    queue: [],
    processed: new Map(),
    seq: 0,
    end: null,
    replay: [],
    deployment: { attacker: [], defender: [] },
    points: Object.fromEntries(demoMap.objectives.map((o) => [o.id, o.points])),
  };
  srv.matches.set(m.id, m);
  return m;
}

// ── 방 ──
const validSettings = (s: RoomSettings) =>
  KINDS.includes(s?.kind) && [1, 2, 5, 10].includes(s.speed) && (s.speed !== 10 || s.kind === "solo") &&
  [80, 100, 130].includes(s.credits) && ["host_attacker", "host_defender", "random"].includes(s.sides) &&
  ["spring", "summer", "autumn", "winter"].includes(s.season) && s.mapId === demoMap.id && typeof s.public === "boolean";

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
export function enterQueue(srv: FakeServer, userId: UserId): QueueStatus {
  const now = srv.clock.now();
  if (!srv.matched.has(userId) && !srv.waiting.some((w) => w.userId === userId)) {
    const partner = srv.waiting.find((w) => w.userId !== userId);
    if (partner) {
      srv.waiting = srv.waiting.filter((w) => w !== partner);
      const first = srv.flip();
      const players = first ? { attacker: partner.userId, defender: userId } : { attacker: userId, defender: partner.userId };
      const m = createMatch(srv, { kind: "ranked", mapId: demoMap.id, season: "summer", credits: 100, speed: 2, players });
      srv.matched.set(userId, m.id);
      srv.matched.set(partner.userId, m.id);
    } else srv.waiting.push({ userId, since: now });
    srv.notifier.notify("lobby");
  }
  return queueStatus(srv, userId);
}

export function queueStatus(srv: FakeServer, userId: UserId): QueueStatus {
  const matchId = srv.matched.get(userId);
  if (matchId) return { state: "matched", matchId };
  const w = srv.waiting.find((x) => x.userId === userId);
  return w ? { state: "waiting", waitedMs: srv.clock.now() - w.since } : { state: "idle" };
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
  if (!catalog.factions.some((f) => f.id === req?.faction) || !Array.isArray(req.units)) throw new ApiError("invalid_request");
  const counts = new Map<string, number>();
  for (const line of req.units) {
    if (!Number.isInteger(line?.count) || line.count < 1) throw new ApiError("invalid_request");
    const t = typeOf(line.typeId);
    if (!t || t.faction !== req.faction) throw new ApiError("invalid_loadout", "unknown_unit");
    counts.set(t.id, (counts.get(t.id) ?? 0) + line.count);
  }
  const standard = catalog.standardLoadouts.find((l) => l.faction === req.faction)!.units;
  if (m.kind === "league" && (standard.length !== counts.size || standard.some((l) => counts.get(l.typeId) !== l.count)))
    throw new ApiError("invalid_loadout", "league_fixed");
  let cost = 0;
  for (const [id, n] of counts) {
    const t = typeOf(id as UnitTypeId)!;
    if (n > t.cap) throw new ApiError("invalid_loadout", "cap_exceeded");
    cost += t.cost * n;
  }
  if (cost > creditsFor(m, side)) throw new ApiError("invalid_loadout", "credit_exceeded");
  checkSetup(srv, m, userId, req.command);
  Object.assign(m.sides[side], { faction: req.faction, loadout: req.units.map((l) => ({ ...l })), setup: req.command });
  if (SIDES.every((s) => m.sides[s].loadout)) toDeploy(srv, m, srv.clock.now());
  notifyBoth(srv, m);
}

// ── 배치: 방어측 먼저, 진영당 현실 5분. 빠진 부대는 서버가 자동 배치 ──
function toDeploy(srv: FakeServer, m: Match, now: number) {
  // 부대 id는 진영마다 따로 센다: 상대 편성의 크기·순서가 내 id에 드러나지 않게
  const roster = SIDES.flatMap((side) => {
    let n = 0;
    return m.sides[side].loadout!.flatMap((line) => {
      const t = typeOf(line.typeId)!;
      return Array.from({ length: line.count }, (_, k) =>
        makeUnit(`${side}-${++n}` as UnitId, side, t, `${t.name} ${k + 1}`, t.name, { q: 0, r: 0 }),
      );
    });
  });
  m.phase = "deploy";
  m.deploy = { turn: "defender", turnStart: now, roster, placed: new Map() };
  if (!m.sides.defender.userId) passTurn(srv, m, now);
}

function autoPlace(m: Match, side: Side) {
  const d = m.deploy!;
  const used = new Set([...d.placed.values()].map((h) => h.r * 44 + h.q));
  const free = deployZone[side].filter((i) => !used.has(i));
  for (const u of d.roster.filter((x) => x.side === side && !d.placed.has(x.id))) {
    const i = free.shift()!;
    d.placed.set(u.id, { q: i % 44, r: Math.floor(i / 44) });
  }
}

function passTurn(srv: FakeServer, m: Match, at: number) {
  const d = m.deploy!;
  autoPlace(m, d.turn);
  if (d.turn === "defender") {
    Object.assign(d, { turn: "attacker", turnStart: at });
    if (!m.sides.attacker.userId) passTurn(srv, m, at);
    return;
  }
  const units = d.roster.map((u) => ({ ...u, hex: d.placed.get(u.id)! }));
  const sim = new ScriptedSim({
    width: demoMap.width,
    height: demoMap.height,
    duration: m.duration,
    units,
    objectives: demoMap.objectives.map((o) => ({ id: o.id, hex: o.hex })),
    objectiveOwner: "defender",
    paths: {},
    events: [],
  });
  startBattle(srv, m, sim, at);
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
  const zone = new Set(deployZone[side]);
  const taken = new Set<number>();
  const placed = new Map<UnitId, Hex>();
  for (const p of req.placements) {
    if (!Number.isInteger(p?.hex?.q) || !Number.isInteger(p.hex.r)) throw new ApiError("invalid_request");
    if (!d.roster.some((u) => u.id === p.unitId && u.side === side) || placed.has(p.unitId))
      throw new ApiError("invalid_deploy", "unknown_unit");
    const i = p.hex.r * 44 + p.hex.q;
    if (p.hex.q < 0 || p.hex.q >= 44 || !zone.has(i)) throw new ApiError("invalid_deploy", "out_of_zone");
    if (taken.has(i)) throw new ApiError("invalid_deploy", "occupied");
    taken.add(i);
    placed.set(p.unitId, { q: p.hex.q, r: p.hex.r });
  }
  for (const [id, h] of placed) d.placed.set(id, h);
  passTurn(srv, m, now);
  notifyBoth(srv, m);
}
