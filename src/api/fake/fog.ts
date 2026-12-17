import type {
  ContactId,
  DeployUnit,
  EndReason,
  EnemyContact,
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
import type { AllView, AttackLinks, RawEvent, SideEvent, SideView, SimUnit, Truth } from "@/api/fake/sim";

// 진영별 걸러내기. 전체 상태에서 그 진영이 볼 수 있는 것만 허용 목록으로 골라 새 객체를 조립한다.
// FromTruth(fromTruth.ts)와 리플레이 재생기가 쓴다.
export type FogState = {
  ledger: Map<UnitId, EnemyContact>; // 마지막 갱신 경계에서 포착한 적
  issued: number; // 진영별 접촉 번호 계수기
  ghosts: Ghost[];
  asOf: GameMinute;
  seenLoss: number; // 내가 포착한 적 부대가 잃은 병력(명), 다음 갱신 경계에 반영
  enemyLoss: number; // 마지막 갱신 경계까지 반영한 seenLoss
};

export const createFog = (): FogState =>
  ({ ledger: new Map(), issued: 0, ghosts: [], asOf: 0, seenLoss: 0, enemyLoss: 0 });

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
const byPlace = (a: { hex: Hex }, b: { hex: Hex }) => a.hex.r - b.hex.r || a.hex.q - b.hex.q;
const GHOST_MIN = 90;

// 갱신 경계 한 번. 응답은 다음 경계까지 이 결과를 그대로 쓴다.
export function refresh(fog: FogState, t: Truth, side: Side) {
  const next = new Map<UnitId, EnemyContact>();
  // 접촉은 진영 장부(관측 순간의 사본)로만 만든다: 그 뒤 옮겨 간 칸·교전 뒤 병력·진지를 읽지 않는다(C3·O2)
  const seen = [...t.ledger[side]].map(([id, c]) => ({ id, c, hex: c.hex }));
  seen.sort(byPlace); // 한 경계에서 새로 생긴 번호가 적의 편성 순서를 드러내지 않게
  for (const { id, c } of seen) {
    const contactId = fog.ledger.get(id)?.contactId ?? (`c${++fog.issued}` as ContactId);
    const hex = { ...c.hex };
    next.set(
      id,
      c.branch === undefined
        ? { level: "unidentified", contactId, hex }
        : { level: "identified", contactId, hex, branch: c.branch, strengthApprox: c.strengthApprox!, entrenched: c.entrenched!, moving: c.moving! },
    );
  }
  for (const [id, c] of fog.ledger) if (!next.has(id)) fog.ghosts.push({ hex: c.hex, lastSeenAt: fog.asOf });
  fog.ghosts = fog.ghosts.filter((g) => t.time - g.lastSeenAt <= GHOST_MIN && !t.visible[side].has(g.hex.r * t.width + g.hex.q));
  fog.ledger = next;
  fog.enemyLoss = fog.seenLoss;
  fog.asOf = t.time;
}

// 접촉 번호를 마지막 갱신 경계의 장부로만 푼다. 그 뒤 대상이 어디로 갔는지, 살아 있는지는 보지 않는다.
export function resolveContact(fog: FogState, contactId: ContactId): { unitId: UnitId; hex: Hex } | null {
  for (const [unitId, c] of fog.ledger) if (c.contactId === contactId) return { unitId, hex: { ...c.hex } };
  return null;
}

// 사건이 일어난 순간의 내 시야로 고른다. 적 부대 id·병과는 싣지 않는다.
export function sideEvents(raw: RawEvent[], t: Truth, side: Side): SideEvent[] {
  const out: SideEvent[] = [];
  const seenHex = (h: Hex) =>
    t.visible[side].has(h.r * t.width + h.q) || t.units.some((u) => u.side === side && u.status !== "destroyed" && u.hex.q === h.q && u.hex.r === h.r);
  for (const e of raw) {
    if (e.kind === "engagement") {
      const own = e.units.find((id) => t.units.find((u) => u.id === id)?.side === side);
      if (own) out.push({ at: e.at, kind: "engagement", hex: e.hex, unitId: own });
    } else if (e.kind === "shelling") {
      if (e.by === side || seenHex(e.hex)) out.push({ at: e.at, kind: "shelling", hex: e.hex, by: e.by === side ? "mine" : "enemy" });
    } else if (e.kind === "retreat") {
      if (e.side === side) out.push({ at: e.at, kind: "retreat", hex: e.hex, who: "mine", unitId: e.unitId });
      else if (seenHex(e.hex)) out.push({ at: e.at, kind: "retreat", hex: e.hex, who: "enemy" });
    } else {
      out.push({ at: e.at, kind: "objective", objectiveId: e.objectiveId, owner: e.owner });
    }
  }
  return out;
}

// 게임 1분 동안의 적 손실(엔진의 부대별 lost 증가분, 와해 가산 포함) 중 그 분에 내가 관측하던 부대의 것만 센다(C4).
// 그 분에 와해된 부대도 그 분의 관측에 든다(접촉에서는 빠진다).
export function recordLosses(fog: FogState, before: Truth, after: Truth, side: Side) {
  for (const u of after.units) {
    if (u.side === side) continue;
    const drop = u.lost - (before.units.find((x) => x.id === u.id)?.lost ?? u.lost);
    if (drop > 0 && after.observed[side].has(u.id)) fog.seenLoss += drop;
  }
}

export function ownUnit(u: SimUnit, attackContact: ContactId | undefined): OwnUnit {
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
    manual: u.manual,
    emplaced: u.emplaced,
    patrol: u.patrol && { to: { ...u.patrol.to }, returnsAt: u.patrol.returnsAt },
  };
}

export function deployUnits(roster: SimUnit[], side: Side, placed: Map<UnitId, Hex>): DeployUnit[] {
  return roster
    .filter((u) => u.side === side)
    .map((u) => ({ ...ownUnit(u, undefined), hex: placed.get(u.id) ?? null }));
}

const LOSS_UNIT = 800;
const objectivePoints = (t: Truth, side: Side, points: Record<string, number>) =>
  t.objectives.filter((o) => o.owner === side).reduce((n, o) => n + (points[o.id] ?? 0), 0);
// 끝난 전투의 정확한 점수(결과·리플레이).
export const score = (t: Truth, side: Side, points: Record<string, number>): ScoreParts => ({
  objectives: objectivePoints(t, side, points),
  enemyLosses: Math.floor(t.lost[other(side)] / LOSS_UNIT),
});

export function sideView(fog: FogState, t: Truth, side: Side, links: AttackLinks, points: Record<string, number>): SideView {
  return {
    gameTime: t.time,
    myUnits: t.units.filter((u) => u.side === side).map((u) => ownUnit(u, links.get(u.id))),
    mapWidth: t.width,
    visibleHexes: [...t.visible[side]].sort((a, b) => a - b),
    contacts: [...fog.ledger.values()].sort(byPlace),
    ghosts: [...fog.ghosts].sort(byPlace),
    asOf: fog.asOf,
    // 전투 중 점수(host 결정 Q-2): 목표 지점은 공개. 내 몫의 적 손실은 내가 본 것만 갱신 경계에.
    // 상대 몫의 적 손실은 상대가 무엇을 봤는지 알 수 없으므로 내 실제 손실(내 부대로 이미 아는 값)로 준다.
    score: {
      mine: { objectives: objectivePoints(t, side, points), enemyLosses: Math.floor(fog.enemyLoss / LOSS_UNIT) },
      enemy: { objectives: objectivePoints(t, other(side), points), enemyLosses: Math.floor(t.lost[side] / LOSS_UNIT) },
    },
    objectives: t.objectives.map((x) => ({ ...x })),
    weather: { ...t.env.weather },
    night: t.env.night,
    sunsetAt: t.env.sunsetAt,
  };
}

// 서버만 보는 전체: 양측 부대, 실제 점수와 손실.
export function allView(t: Truth, points: Record<string, number>): AllView {
  const losses = (s: Side) => ({
    strengthLost: Math.round(t.lost[s]),
    unitsDestroyed: t.units.filter((u) => u.side === s && u.status === "destroyed").length,
  });
  return {
    units: t.units,
    score: { attacker: score(t, "attacker", points), defender: score(t, "defender", points) },
    losses: { attacker: losses("attacker"), defender: losses("defender") },
  };
}

const BOARD: Partial<Record<MatchKind, "pvp" | "ai_league" | "vs_builtin">> = { ranked: "pvp", league: "ai_league", solo: "vs_builtin" };

// 끝난 전투의 결과. 끝난 뒤에는 양측이 공개되므로 손실을 양쪽 다 준다.
export function matchResult(all: AllView, side: Side, reason: EndReason, kind: MatchKind, resigned: Side | null): MatchResult {
  const mine = all.score[side], enemy = all.score[other(side)];
  const diff = mine.objectives + mine.enemyLosses - enemy.objectives - enemy.enemyLosses;
  const verdict: Verdict = resigned
    ? resigned === side ? "loss" : "win"
    : diff >= 7 ? "decisive_win" : diff >= 2 ? "win" : diff > -2 ? "draw" : diff > -7 ? "loss" : "decisive_loss";
  const board = BOARD[kind];
  return {
    verdict,
    endReason: reason,
    score: { mine, enemy },
    losses: { mine: all.losses[side], enemy: all.losses[other(side)] },
    standing: board
      ? { board, pointsGained: verdict.endsWith("win") ? 3 : verdict === "draw" ? 1 : 0, rankBefore: null, rankAfter: null, counted: true }
      : null,
  };
}
