import type {
  BattleEvent,
  BattleSync,
  CommandId,
  CommandRejectReason,
  ContactId,
  DeployUnit,
  EndReason,
  EnemyContact,
  EventCursor,
  GameMinute,
  Ghost,
  Hex,
  MatchKind,
  MatchResult,
  OwnUnit,
  ScoreParts,
  Side,
  UnitId,
  Verdict,
} from "@/api/types";
import type { RawEvent, SimUnit, Truth } from "@/api/fake/sim";

// 진영별 걸러내기. 전체 상태에서 그 진영이 볼 수 있는 것만 허용 목록으로 골라 새 객체를 조립한다.
// 전투 정보를 내는 응답은 모두 이 파일의 함수를 거친다.
export type FogState = {
  ledger: Map<UnitId, EnemyContact>; // 마지막 갱신 경계에서 포착한 적
  issued: number; // 진영별 접촉 번호 계수기
  ghosts: Ghost[];
  asOf: GameMinute;
  refreshedAt: number; // 현실 ms
  events: BattleEvent[];
  seenLoss: number; // 내가 포착한 적 부대가 잃은 병력(명), 다음 갱신 경계에 반영
  enemyLoss: number; // 마지막 갱신 경계까지 반영한 seenLoss
};

export const createFog = (): FogState =>
  ({ ledger: new Map(), issued: 0, ghosts: [], asOf: 0, refreshedAt: 0, events: [], seenLoss: 0, enemyLoss: 0 });

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
const byPlace = (a: { hex: Hex }, b: { hex: Hex }) => a.hex.r - b.hex.r || a.hex.q - b.hex.q;
const GHOST_MIN = 90;

// 갱신 경계 한 번. 응답은 다음 경계까지 이 결과를 그대로 쓴다.
export function refresh(fog: FogState, t: Truth, side: Side, now: number) {
  const next = new Map<UnitId, EnemyContact>();
  const seen = [...t.seen[side]].map(([id, level]) => ({ u: t.units.find((x) => x.id === id)!, level }));
  seen.sort((a, b) => byPlace(a.u, b.u)); // 한 경계에서 새로 생긴 번호가 적의 편성 순서를 드러내지 않게
  for (const { u, level } of seen) {
    const id = u.id;
    const contactId = fog.ledger.get(id)?.contactId ?? (`c${++fog.issued}` as ContactId);
    const hex = { ...u.hex };
    next.set(
      id,
      level === 1
        ? { level: "unidentified", contactId, hex }
        : {
            level: "identified",
            contactId,
            hex,
            branch: u.branch,
            strengthApprox: Math.max(50, Math.round(u.strength / 100) * 100),
            entrenched: u.entrench >= 2,
            moving: u.moving,
          },
    );
  }
  for (const [id, c] of fog.ledger) if (!next.has(id)) fog.ghosts.push({ hex: c.hex, lastSeenAt: fog.asOf });
  fog.ghosts = fog.ghosts.filter((g) => t.time - g.lastSeenAt <= GHOST_MIN && !t.visible[side].has(g.hex.r * t.width + g.hex.q));
  fog.ledger = next;
  fog.enemyLoss = fog.seenLoss;
  fog.asOf = t.time;
  fog.refreshedAt = now;
}

// 접촉 번호를 마지막 갱신 경계의 장부로만 푼다. 그 뒤 대상이 어디로 갔는지, 살아 있는지는 보지 않는다.
export function resolveContact(fog: FogState, contactId: ContactId): { unitId: UnitId; hex: Hex } | null {
  for (const [unitId, c] of fog.ledger) if (c.contactId === contactId) return { unitId, hex: { ...c.hex } };
  return null;
}

type Unnumbered<E> = E extends unknown ? Omit<E, "seq"> : never;
const push = (fog: FogState, e: Unnumbered<BattleEvent>) => fog.events.push({ seq: fog.events.length + 1, ...e });

// 사건이 일어난 순간의 내 시야로 고른다. 적 부대 id·병과는 싣지 않는다.
export function recordEvents(fog: FogState, raw: RawEvent[], t: Truth, side: Side) {
  const seenHex = (h: Hex) =>
    t.visible[side].has(h.r * t.width + h.q) || t.units.some((u) => u.side === side && u.status !== "destroyed" && u.hex.q === h.q && u.hex.r === h.r);
  for (const e of raw) {
    if (e.kind === "engagement") {
      const own = e.units.find((id) => t.units.find((u) => u.id === id)?.side === side);
      if (own) push(fog, { at: e.at, kind: "engagement", hex: e.hex, unitId: own });
    } else if (e.kind === "shelling") {
      if (e.by === side || seenHex(e.hex)) push(fog, { at: e.at, kind: "shelling", hex: e.hex, by: e.by === side ? "mine" : "enemy" });
    } else if (e.kind === "retreat") {
      if (e.side === side) push(fog, { at: e.at, kind: "retreat", hex: e.hex, who: "mine", unitId: e.unitId });
      else if (seenHex(e.hex)) push(fog, { at: e.at, kind: "retreat", hex: e.hex, who: "enemy" });
    } else {
      push(fog, { at: e.at, kind: "objective", objectiveId: e.objectiveId, owner: e.owner });
    }
  }
}

// 게임 1분 동안의 적 손실 중 그 분 앞이나 뒤에 내가 포착하고 있던 부대의 것만 센다.
export function recordLosses(fog: FogState, before: Truth, after: Truth, side: Side) {
  for (const u of after.units) {
    if (u.side === side) continue;
    const drop = (before.units.find((x) => x.id === u.id)?.strength ?? u.strength) - u.strength;
    if (drop > 0 && (before.seen[side].has(u.id) || after.seen[side].has(u.id))) fog.seenLoss += drop;
  }
}

export function commandFailed(fog: FogState, at: GameMinute, commandId: CommandId, reason: CommandRejectReason) {
  push(fog, { at, kind: "command_failed", commandId, reason });
}

export function ownUnit(u: SimUnit, manual: boolean, attackContact: ContactId | undefined): OwnUnit {
  const o = u.order;
  const order: OwnUnit["order"] =
    o.type === "attack"
      ? attackContact
        ? { type: "attack", target: attackContact }
        : { type: "hold" }
      : o.type === "move"
        ? { type: "move", to: { ...o.to } }
        : o.type === "fire"
          ? { type: "fire", at: { ...o.at } }
          : { type: "hold" };
  return {
    id: u.id,
    typeId: u.typeId,
    name: u.name,
    branch: u.branch,
    group: u.group,
    hex: { ...u.hex },
    strength: u.strength,
    strengthMax: u.strengthMax,
    morale: u.morale,
    ammo: u.ammo,
    ammoMax: u.ammoMax,
    entrench: u.entrench,
    status: u.status,
    order,
    path: u.path.map((h) => ({ ...h })),
    nextHexAt: u.nextHexAt,
    manual,
    emplaced: u.emplaced,
    patrol: u.patrol && { to: { ...u.patrol.to }, returnsAt: u.patrol.returnsAt },
  };
}

export function deployUnits(roster: SimUnit[], side: Side, placed: Map<UnitId, Hex>): DeployUnit[] {
  return roster
    .filter((u) => u.side === side)
    .map((u) => ({ ...ownUnit(u, false, undefined), hex: placed.get(u.id) ?? null }));
}

export type ViewOptions = {
  since?: EventCursor;
  now: number;
  delaySec: number;
  points: Record<string, number>;
  manual: Set<UnitId>;
  attackContacts: Map<UnitId, ContactId>;
};

const LOSS_UNIT = 800;
const objectivePoints = (t: Truth, side: Side, points: Record<string, number>) =>
  t.objectives.filter((o) => o.owner === side).reduce((n, o) => n + (points[o.id] ?? 0), 0);
// 끝난 전투의 정확한 점수.
const score = (t: Truth, side: Side, points: Record<string, number>): ScoreParts => ({
  objectives: objectivePoints(t, side, points),
  enemyLosses: Math.floor(t.lost[other(side)] / LOSS_UNIT),
});

export type BattleView = Pick<
  BattleSync,
  "gameTime" | "myUnits" | "mapWidth" | "visibleHexes" | "contacts" | "ghosts" | "enemy" | "events" | "cursor" | "score" | "objectives"
>;

export function battleView(fog: FogState, t: Truth, side: Side, o: ViewOptions): BattleView {
  const since = Number(o.since ?? 0);
  return {
    gameTime: t.time,
    myUnits: t.units.filter((u) => u.side === side).map((u) => ownUnit(u, o.manual.has(u.id), o.attackContacts.get(u.id))),
    mapWidth: t.width,
    visibleHexes: [...t.visible[side]].sort((a, b) => a - b),
    contacts: [...fog.ledger.values()].sort(byPlace),
    ghosts: [...fog.ghosts].sort(byPlace),
    enemy: { asOf: fog.asOf, ageMs: o.delaySec === 0 ? 0 : o.now - fog.refreshedAt, refreshMs: 2000 * o.delaySec },
    events: fog.events.filter((e) => e.seq > since),
    cursor: String(fog.events.length) as EventCursor,
    // 전투 중 점수(host 결정 Q-2): 목표 지점은 공개. 내 몫의 적 손실은 내가 본 것만 갱신 경계에.
    // 상대 몫의 적 손실은 상대가 무엇을 봤는지 알 수 없으므로 내 실제 손실(내 부대로 이미 아는 값)로 준다.
    score: {
      mine: { objectives: objectivePoints(t, side, o.points), enemyLosses: Math.floor(fog.enemyLoss / LOSS_UNIT) },
      enemy: { objectives: objectivePoints(t, other(side), o.points), enemyLosses: Math.floor(t.lost[side] / LOSS_UNIT) },
    },
    objectives: t.objectives.map((x) => ({ ...x })),
  };
}

const BOARD: Partial<Record<MatchKind, "pvp" | "ai_league" | "vs_builtin">> = { ranked: "pvp", league: "ai_league", solo: "vs_builtin" };

// 끝난 전투의 결과. 끝난 뒤에는 양측이 공개되므로 손실을 양쪽 다 준다.
export function matchResult(t: Truth, side: Side, reason: EndReason, kind: MatchKind, points: Record<string, number>, resigned: Side | null): MatchResult {
  const mine = score(t, side, points), enemy = score(t, other(side), points);
  const diff = mine.objectives + mine.enemyLosses - enemy.objectives - enemy.enemyLosses;
  const verdict: Verdict = resigned
    ? resigned === side ? "loss" : "win"
    : diff >= 7 ? "decisive_win" : diff >= 2 ? "win" : diff > -2 ? "draw" : diff > -7 ? "loss" : "decisive_loss";
  const losses = (s: Side) => ({
    strengthLost: t.lost[s],
    unitsDestroyed: t.units.filter((u) => u.side === s && u.status === "destroyed").length,
  });
  const board = BOARD[kind];
  return {
    verdict,
    endReason: reason,
    score: { mine, enemy },
    losses: { mine: losses(side), enemy: losses(other(side)) },
    standing: board
      ? { board, pointsGained: verdict.endsWith("win") ? 3 : verdict === "draw" ? 1 : 0, rankBefore: null, rankAfter: null, counted: true }
      : null,
  };
}
