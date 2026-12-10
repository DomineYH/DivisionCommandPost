import type { AiLog, AiUsage, Command, CommandId, Hex, ReplayOrder, Side, UnitId } from "@/api/types";
import { engineMap, mapOf, typeOf } from "@/api/fake/data";
import { battleView, type BattleView } from "@/api/fake/fog";
import type { Ctx, Match, Queued } from "@/api/fake/model";
import { dist } from "@/engine";

// 지휘 방식(계획 6장): 내장 AI는 엔진 안에서 돈다. 외부 AI 진영은 구간 경계마다 가짜 외부 AI를 부르고,
// 실패·상한이면 그 구간만 엔진의 내장 AI가 대신한다(builtin_fallback). 지휘 방식 변경은 EngineSim의 입력 기록에 남는다.
export type AiState = { log: AiLog["entries"]; calls: number; tokens: number; fallbacks: number; totalMs: number; fallback: boolean };
export const newAi = (): AiState => ({ log: [], calls: 0, tokens: 0, fallbacks: 0, totalMs: 0, fallback: false });

// 엔진 내장 AI의 사유 코드 → 기록 문장
const REASONS: Record<string, string> = {
  evade_artillery: "포격을 피해 물러난다",
  advance_artillery: "사거리를 잡으려 포병을 앞으로 옮긴다",
  fire_on_ghost: "마지막으로 본 적 위치에 사격한다",
  evade_hq: "본부를 적에게서 떨어뜨린다",
  evade_recon: "수색대를 적에게서 떼어 놓는다",
  advance_recon: "수색대를 앞으로 내보낸다",
  patrol: "정찰을 보낸다",
  break_off: "불리한 교전을 끊고 물러난다",
  withdraw: "전력이 약해져 물러난다",
  return_to_post: "맡은 자리로 돌아간다",
  follow_infantry: "보병을 따라 전진한다",
  attack_armor: "적 기갑을 공격한다",
  attack_adjacent: "붙어 있는 적을 공격한다",
  retake_objective: "빼앗긴 목표를 되찾으러 간다",
  go_to_objective: "목표 지점으로 전진한다",
};

export const usageOf = (m: Match, side: Side): AiUsage | null => {
  const s = m.sides[side];
  return s.setup.mode === "external" ? { calls: s.ai.calls, tokens: s.ai.tokens, fallbacks: s.ai.fallbacks } : null;
};

export function aiLog(m: Match, side: Side): AiLog {
  const a = m.sides[side].ai;
  return {
    entries: a.log.map((e) => ({ ...e, hex: e.hex && { ...e.hex } })),
    summary: { calls: a.calls, avgResponseMs: a.calls ? Math.round(a.totalMs / a.calls) : null, fallbacks: a.fallbacks, tokens: a.tokens },
  };
}

// 리플레이의 표시용 명령(Replay.commands). 재생은 EngineSim의 입력 기록으로 한다.
export function showCommand(m: Match, side: Side, unitId: UnitId, issuer: "human" | "builtin_ai" | "external_ai", command: ReplayOrder) {
  const at = m.sim!.time;
  m.replay.push({ at, order: m.replay.filter((x) => x.at === at).length, side, unitId, issuer, command });
}

// 한 걸음 뒤: 엔진 내장 AI가 낸 명령을 진영 기록과 리플레이 표시 명령에 옮긴다.
export function collectAi(m: Match) {
  for (const o of m.sim!.takeAiOrders()) {
    const s = m.sides[o.side];
    const commander = s.setup.mode === "external" && s.ai.fallback ? "builtin_fallback" : "builtin";
    s.ai.log.push({ at: o.at, commander, unitId: o.unitId, command: o.command, hex: o.hex, reason: REASONS[o.reason] ?? o.reason });
    const c: ReplayOrder | null =
      o.command === "attack" ? (o.target ? { type: "attack", target: o.target } : null)
        : o.command === "stop" ? { type: "stop" }
          : o.command === "fire" ? { type: "fire", at: o.hex! } : { type: o.command, to: o.hex! };
    if (c) showCommand(m, o.side, o.unitId, "builtin_ai", c);
  }
}

// 가짜 외부 AI: 망도 키도 쓰지 않는 결정적 함수. 입력은 그 진영의 BattleView와 공개 지도뿐이다(Truth를 받지 않는다, AI-6).
// 네 번째 호출마다 실패한다(H9): 대체 구간이 화면과 테스트에 드러나게.
export type ExternalReply =
  | { ok: false; ms: number }
  | { ok: true; ms: number; tokens: number; orders: { unitId: UnitId; command: Command; reason: string }[] };
export function fakeExternalAi(view: BattleView, side: Side, mapId: Match["mapId"], call: number): ExternalReply {
  if (call % 4 === 0) return { ok: false, ms: 30_000 };
  const map = mapOf(mapId)!, em = engineMap(mapId), at = (h: Hex) => h.r * em.cols + h.q;
  const targets = map.objectives.filter((o) => view.objectives.find((x) => x.id === o.id)?.owner !== side);
  const orders: { unitId: UnitId; command: Command; reason: string }[] = [];
  for (const u of view.myUnits) {
    if (u.manual || u.status === "destroyed") continue;
    const id = `ext-${call}-${orders.length}` as CommandId;
    const range = typeOf(u.typeId)?.stats.range.value ?? 0;
    if (range > 0) {
      const c = view.contacts.find((x) => x.level === "identified" && dist(em, at(u.hex), at(x.hex)) <= range);
      if (c && !(u.order.type === "fire" && at(u.order.at) === at(c.hex)))
        orders.push({ unitId: u.id, command: { id, unitId: u.id, type: "fire", at: { ...c.hex } }, reason: "가짜 외부 AI: 사거리 안의 식별된 적에 사격" });
    } else if (u.branch === "inf" || u.branch === "arm" || u.branch === "rec") {
      const goal = [...targets].sort((a, b) => dist(em, at(u.hex), at(a.hex)) - dist(em, at(u.hex), at(b.hex)))[0];
      if (goal && at(goal.hex) !== at(u.hex) && !(u.order.type === "move" && at(u.order.to) === at(goal.hex)))
        orders.push({ unitId: u.id, command: { id, unitId: u.id, type: "move", to: { ...goal.hex } }, reason: "가짜 외부 AI: 가장 가까운 상대 소유 목표로 전진" });
    }
  }
  return { ok: true, ms: 800 + 40 * orders.length, tokens: 900 + 60 * orders.length, orders };
}

// 게임 분 m.sim.time의 걸음 앞(현실 시각 now). 외부 AI 진영의 구간 경계면 대체를 풀고 가짜 외부 AI를 부른다.
// 응답의 명령은 send로 넘긴다: applyAt이 now면 battle.ts가 이 걸음 앞에 바로 넣고, 아니면 큐에 싣는다.
export function commandTick(ctx: Ctx, m: Match, now: number, send: (q: Queued) => void) {
  const sim = m.sim!;
  for (const side of ["attacker", "defender"] as const) {
    const s = m.sides[side], setup = s.setup;
    if (setup.mode !== "external" || sim.time % setup.intervalMin !== 0) continue;
    if (s.ai.fallback) {
      s.ai.fallback = false;
      sim.setCommander(side, "external");
    }
    const capped = s.ai.calls >= setup.callCap || s.ai.tokens >= setup.tokenCap; // AA-4
    const view = battleView(s.fog, sim.truth(), side, { now, delaySec: ctx.delaySec, points: m.points, attackContacts: s.attackContacts });
    const reply = capped ? null : fakeExternalAi(view, side, m.mapId, s.ai.calls + 1);
    if (reply) {
      s.ai.calls += 1;
      s.ai.totalMs += reply.ms;
    }
    if (!reply || !reply.ok) {
      s.ai.fallbacks += 1;
      s.ai.fallback = true;
      sim.setCommander(side, "builtin");
      continue;
    }
    s.ai.tokens += reply.tokens;
    // 실시간 대전은 응답이 도착한 때, 구간 동기(연습전·리그전)는 구간 경계에 바로 반영한다
    const applyAt = m.kind === "practice" || m.kind === "league" ? now : now + reply.ms;
    for (const o of reply.orders) {
      s.ai.log.push({ at: sim.time, commander: "external", unitId: o.unitId, command: o.command.type, hex: "to" in o.command ? o.command.to : "at" in o.command ? o.command.at : null, reason: o.reason });
      send({ side, applyAt, seq: ++m.seq, kind: "command", command: o.command, by: "external" });
    }
  }
}
