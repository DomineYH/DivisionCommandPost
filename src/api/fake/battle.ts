import type {
  BattleEvent,
  Command,
  CommandAck,
  ControlRequest,
  EventCursor,
  FactionId,
  MatchKind,
  Side,
  SideCommandSetup,
  SyncResponse,
  UserId,
} from "@/api/types";
import { credits } from "@/api/core";
import { ApiError } from "@/api/errors";
import { collectAi, commandTick, showCommand, usageOf } from "@/api/fake/commander";
import { catalog, deployZone, mapOf } from "@/api/fake/data";
import type { Ctx, Match, Pace, Queued } from "@/api/fake/model";
import { matchResult, voidResult } from "@/api/fake/result";
import type { BattleSim, NewEvent, SimCommand } from "@/api/fake/sim";

// 전투 경로: 요청이 올 때 따라잡기, 명령 접수와 반영, 진영별 응답 조립(전투 정보는 BattleSim이 진영별로 걸러 낸 것만 쓴다).
export const SIDES: readonly Side[] = ["attacker", "defender"];
export const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
export const matchKey = (m: Match, side: Side) => `match:${m.id}:${side}`;
export const DEPLOY_MS = 5 * 60_000;
const LOADOUT_MS = 5 * 60_000;
export const ONE_PLAYER: MatchKind[] = ["solo", "practice"];
const SPEEDS = [1, 2, 5, 10];

const gameUnits = (p: Pace, now: number) => p.anchorGame + (p.paused ? 0 : (now - p.anchorReal) * p.speed);
const realAtMinute = (p: Pace, minute: number) =>
  p.paused ? Infinity : p.anchorReal + Math.ceil((minute * 1000 - p.anchorGame) / p.speed);

export function notifyBoth(ctx: Ctx, m: Match, delayMs = 0) {
  for (const side of SIDES) ctx.notifier.notify(matchKey(m, side), delayMs);
}

export function addEvents(log: BattleEvent[], events: NewEvent[]) {
  for (const e of events) log.push({ seq: log.length + 1, ...e });
}

// 갱신 경계마다 공격 중인 부대의 목표 칸을 새 장부로 바꾼다. 장부에서 사라진 대상은 마지막 칸까지만 쫓는다.
export function refreshAll(m: Match, at: number) {
  for (const side of SIDES) {
    const links = m.sides[side].attackContacts;
    for (const unitId of m.sim!.refresh(side, links).cut) links.delete(unitId);
  }
  m.fogAt = at;
}

export function startBattle(ctx: Ctx, m: Match, sim: BattleSim, at: number) {
  Object.assign(m, { phase: "battle", sim, deploy: null, commanders: { attacker: m.sides.attacker.setup.mode, defender: m.sides.defender.setup.mode } });
  m.pace.anchorReal = at;
  m.pace.anchorGame = 0;
  refreshAll(m, at);
  const { units } = sim.all();
  for (const side of SIDES)
    // 놓이지 못해 시작과 함께 빠진 부대는 배치에 넣지 않는다(리플레이가 같은 판을 다시 만든다)
    m.deployment[side] = units.filter((u) => u.side === side && u.status !== "destroyed").map((u) => ({ unitId: u.id, typeId: u.typeId, hex: { ...u.hex } }));
  notifyBoth(ctx, m);
  // 1초 알림: 실제 서비스에서 상대의 sync가 상태를 진행시키는 것을 흉내 낸다. 상태는 바꾸지 않는다.
  const tick = () => {
    if (m.phase !== "battle" || realAtMinute(m.pace, m.duration) <= ctx.clock.now()) return;
    notifyBoth(ctx, m);
    ctx.clock.setTimeout(tick, 1000);
  };
  ctx.clock.setTimeout(tick, 1000);
}

export function finish(ctx: Ctx, m: Match, reason: NonNullable<Match["end"]>["reason"], resigned: Side | null) {
  Object.assign(m, { phase: "ended", end: { reason, resigned }, queue: [] });
  notifyBoth(ctx, m);
}

// 지금 시각까지 게임 분 진행, 반영 시각이 된 명령, 고정된 적 갱신 경계를 현실 시각 순서로 재현한다.
export function catchUp(ctx: Ctx, m: Match, now: number) {
  while (m.phase === "battle") {
    const sim = m.sim!;
    const tStep = realAtMinute(m.pace, sim.time + 1);
    const next = m.queue.reduce<Queued | null>(
      (a, q) => (!a || q.applyAt < a.applyAt || (q.applyAt === a.applyAt && q.seq < a.seq) ? q : a),
      null,
    );
    const tCmd = next?.applyAt ?? Infinity;
    const tFog = ctx.delaySec > 0 ? m.fogAt + 2000 * ctx.delaySec : Infinity;
    const t = Math.min(tStep, tCmd, tFog);
    if (t > now) return;
    if (t === tStep) {
      commandTick(m, t, (q) => (q.applyAt <= t ? applyQueued(m, q) : m.queue.push(q)));
      sim.step();
      collectAi(m);
      for (const side of SIDES) addEvents(m.sides[side].events, sim.takeEvents(side));
      if (ctx.delaySec === 0) refreshAll(m, t);
      const end = sim.ended() ?? (sim.time >= m.duration ? "time" : null); // 전투 시간(m.duration)이 엔진의 36시간보다 짧을 수 있다
      if (end) finish(ctx, m, end, null);
    } else if (t === tCmd) {
      m.queue = m.queue.filter((q) => q !== next);
      applyQueued(m, next!);
    } else {
      refreshAll(m, t);
    }
  }
}

function toOrder(sim: BattleSim, side: Side, c: Command): SimCommand | null {
  switch (c.type) {
    case "attack": {
      const known = sim.resolve(side, c.target);
      return known && { type: "attack", target: known.unitId, toward: known.hex };
    }
    case "move":
      return { type: "move", to: c.to };
    case "fire":
      return { type: "fire", at: c.at };
    case "patrol":
      return { type: "patrol", to: c.to };
    case "stop":
      return { type: "stop" };
  }
}

function applyQueued(m: Match, q: Queued) {
  const s = m.sides[q.side];
  if (q.kind === "control") {
    const r = q.req;
    if (r.kind === "setup") {
      s.setup = r.setup;
      s.ai.fallback = false; // 대체 구간은 새 설정으로 끝난다
    }
    if (r.kind === "setup" && m.sim) m.sim.setCommander(q.side, r.setup.mode);
    if (r.kind === "manual") for (const id of r.unitIds) m.sim!.setManual(id, r.manual);
    return;
  }
  const sim = m.sim!, c = q.command, order = toOrder(sim, q.side, c), external = q.by === "external";
  // 가짜 외부 AI는 그 사이 수동 지정된 부대를 건너뛴다 [Demo:858]. 거부된 AI 명령은 사건으로 알리지 않는다
  if (external && sim.all().units.find((u) => u.id === c.unitId)?.manual) return;
  const reason = order ? sim.apply(q.side, c.unitId, order) : "target_not_visible";
  if (reason) return external ? undefined : addEvents(s.events, [{ at: sim.time, kind: "command_failed", commandId: c.id, reason }]);
  if (c.type === "attack") s.attackContacts.set(c.unitId, c.target);
  else if (c.type !== "patrol") s.attackContacts.delete(c.unitId);
  // AI가 지휘하던 부대에 사람이 명령하면 수동 지정
  if (!external && s.setup.mode !== "manual" && !sim.all().units.find((u) => u.id === c.unitId)!.manual) sim.setManual(c.unitId, true);
  showCommand(m, q.side, c.unitId, external ? "external_ai" : "human", order!.type === "attack" ? { type: "attack", target: order!.target } : order!);
}

const isHex = (h: unknown) =>
  typeof h === "object" && h !== null && Number.isInteger((h as { q: unknown }).q) && Number.isInteger((h as { r: unknown }).r);
const validCommand = (c: Command) =>
  typeof c?.id === "string" && c.id !== "" && typeof c.unitId === "string" &&
  (c.type === "stop" || (c.type === "attack" && typeof c.target === "string") ||
    ((c.type === "move" || c.type === "patrol") && isHex(c.to)) || (c.type === "fire" && isHex(c.at)));

// 같은 CommandId는 처음 접수 결정과 반영 예정 시각을 보존하고 남은 시간만 다시 계산한다.
function remembered(m: Match, key: string, now: number): CommandAck | null {
  const prior = m.processed.get(key);
  if (!prior) return null;
  return prior.ack.accepted ? { ...prior.ack, appliesInMs: Math.max(0, prior.applyAt - now) } : prior.ack;
}

export function acceptCommands(ctx: Ctx, m: Match, side: Side, commands: Command[], now: number): CommandAck[] {
  if (!Array.isArray(commands) || !commands.every(validCommand)) throw new ApiError("invalid_request");
  const acks = commands.map((c): CommandAck => {
    const key = `${side}:${c.id}`;
    const seen = remembered(m, key, now);
    if (seen) return seen;
    const applyAt = now + ctx.delaySec * 1000;
    let ack: CommandAck;
    if (m.phase !== "battle") ack = { id: c.id, accepted: false, reason: m.phase === "ended" ? "match_ended" : "wrong_phase" };
    else if (m.kind === "league") ack = { id: c.id, accepted: false, reason: "league_ai_only" };
    else {
      const order = toOrder(m.sim!, side, c);
      const reason = order ? m.sim!.check(side, c.unitId, order) : "target_not_visible";
      ack = reason ? { id: c.id, accepted: false, reason } : { id: c.id, accepted: true, appliesInMs: applyAt - now };
      if (!reason) {
        m.queue.push({ side, applyAt, seq: ++m.seq, kind: "command", command: c });
        notifyBoth(ctx, m, applyAt - now);
      }
    }
    m.processed.set(key, { ack, applyAt });
    return ack;
  });
  if (ctx.delaySec === 0) catchUp(ctx, m, now);
  return acks;
}

const MODES = ["manual", "builtin", "external"];
const INTERVALS = [15, 30, 60];

// 편성과 전투 중 변경이 함께 쓴다. 리그전은 편성 때 정한 설정이 전투 내내 간다(AA-2)
export function checkSetup(ctx: Ctx, m: Match, userId: UserId, setup: SideCommandSetup) {
  if (!MODES.includes(setup?.mode) || (setup.mode === "external" && !INTERVALS.includes(setup.intervalMin))) throw new ApiError("invalid_request");
  if (m.kind === "league" && m.phase === "battle") throw new ApiError("forbidden");
  if (setup.mode !== "external") {
    if (m.kind === "league" || m.kind === "practice") throw new ApiError("invalid_request");
    return;
  }
  if (m.kind === "ranked") throw new ApiError("external_ai_not_allowed");
  if (m.kind === "league" && setup.intervalMin !== 30) throw new ApiError("invalid_request");
  if (!ctx.hasKey(userId, setup.provider)) throw new ApiError("key_missing");
}

export function control(ctx: Ctx, m: Match, side: Side, userId: UserId, req: ControlRequest, now: number): CommandAck {
  if (m.phase === "ended") throw new ApiError("match_ended");
  if (m.phase !== "battle") throw new ApiError("wrong_phase");
  if (typeof req?.id !== "string" || req.id === "") throw new ApiError("invalid_request");
  const key = `${side}:${req.id}`;
  const seen = remembered(m, key, now);
  if (seen) return seen;
  let ack: CommandAck = { id: req.id, accepted: true, appliesInMs: 0 };
  let applyAt = now;
  if (req.kind === "pace") {
    if (m.pace.fixed) throw new ApiError("forbidden");
    if ((req.speed !== undefined && !SPEEDS.includes(req.speed)) || (req.paused !== undefined && typeof req.paused !== "boolean"))
      throw new ApiError("invalid_request");
    Object.assign(m.pace, { anchorGame: gameUnits(m.pace, now), anchorReal: now });
    if (req.speed !== undefined) m.pace.speed = req.speed;
    if (req.paused !== undefined) m.pace.paused = req.paused;
    notifyBoth(ctx, m);
  } else if (req.kind === "setup" || req.kind === "manual") {
    if (req.kind === "setup") checkSetup(ctx, m, userId, req.setup);
    else if (!Array.isArray(req.unitIds)) throw new ApiError("invalid_request");
    const own = new Set(m.sim!.all().units.filter((u) => u.side === side).map((u) => u.id));
    if (req.kind === "manual" && m.kind === "league") ack = { id: req.id, accepted: false, reason: "league_ai_only" };
    else if (req.kind === "manual" && !req.unitIds.every((id) => own.has(id))) ack = { id: req.id, accepted: false, reason: "not_your_unit" };
    else {
      applyAt = now + ctx.delaySec * 1000;
      ack = { id: req.id, accepted: true, appliesInMs: applyAt - now };
      m.queue.push({ side, applyAt, seq: ++m.seq, kind: "control", req });
      notifyBoth(ctx, m, applyAt - now);
    }
  } else throw new ApiError("invalid_request");
  m.processed.set(key, { ack, applyAt });
  if (ctx.delaySec === 0) catchUp(ctx, m, now);
  return ack;
}

// 편성 제한 시간의 남은 시간. 혼자 하는 경기에는 제한 시간이 없다(null)
export const loadoutLeft = (m: Match, now: number) => (ONE_PLAYER.includes(m.kind) ? null : Math.max(0, m.createdAt + LOADOUT_MS - now));

export const creditsFor = (m: Match, side: Side, faction: FactionId) => credits(faction, side, m.credits);

export function syncResponse(m: Match, side: Side, acks: CommandAck[], since: EventCursor | undefined, now: number, delaySec: number): SyncResponse {
  const s = m.sides[side], o = m.sides[other(side)];
  const base = {
    matchId: m.id,
    kind: m.kind,
    mySide: side,
    mapId: m.mapId,
    rev: ++s.rev,
    opponent: { displayName: o.displayName, connected: true, faction: m.deploy || m.sim ? o.faction : null },
    acks,
  };
  if (m.phase === "loadout")
    return {
      ...base,
      phase: "loadout",
      remainingMs: loadoutLeft(m, now),
      credits: Object.fromEntries(catalog().factions.map((f) => [f.id, creditsFor(m, side, f.id)])) as Record<FactionId, number>,
      submitted: s.loadout !== null,
      opponentSubmitted: o.loadout !== null,
    };
  if (m.phase === "deploy") {
    const d = m.deploy!, w = mapOf(m.mapId)!.width;
    return {
      ...base,
      phase: "deploy",
      turn: d.turn,
      remainingMs: Math.max(0, d.turnStart + DEPLOY_MS - now),
      zone: deployZone(m.mapId, side).map((i) => ({ q: i % w, r: Math.floor(i / w) })),
      myUnits: d.roster[side].map((u) => ({ ...u, hex: d.placed.get(u.id) ?? null })),
    };
  }
  if (m.phase === "ended")
    return { ...base, phase: "ended", result: m.sim ? matchResult(m.sim.all(), side, m.end!.reason, m.kind, m.end!.resigned) : voidResult() };
  const sim = m.sim!;
  const { asOf, ...view } = sim.view(side, s.attackContacts);
  return {
    ...base,
    phase: "battle",
    ...view,
    enemy: { asOf, ageMs: delaySec === 0 ? 0 : now - m.fogAt, refreshMs: 2000 * delaySec },
    events: s.events.filter((e) => e.seq > Number(since ?? 0)),
    cursor: String(s.events.length) as EventCursor,
    remainingMin: m.duration - sim.time,
    pace: { speed: m.pace.speed, paused: m.pace.paused, fixed: m.pace.fixed },
    command: { setup: s.setup, usage: usageOf(m, side) },
    pending: m.queue.flatMap((q) => (q.side === side && q.kind === "command" ? [{ command: q.command, appliesInMs: q.applyAt - now }] : [])),
  };
}
