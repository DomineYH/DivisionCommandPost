import type { BattleMap, Branch, Command, CommandAck, CommandId, ContactId, GameMinute, Hex, OwnUnit } from "@/api";
import { neighbors } from "@/components/map/hex";

export type OrderKind = Command["type"];
export type Target = { hex: Hex; contactId?: ContactId };

// 병과별로 낼 수 있는 명령. 엔진 규칙(src/engine/orders.ts)과 같다. 최종 판정은 서버가 한다.
const ALLOWED: Partial<Record<OrderKind, readonly Branch[]>> = {
  attack: ["inf", "arm", "rec", "eng", "at"],
  fire: ["art", "mor"],
  patrol: ["inf", "rec"],
};

// 고른 부대 중 이 명령을 받을 수 있는 부대
export const ableFor = (units: OwnUnit[], kind: OrderKind) =>
  units.filter((u) => u.status !== "destroyed" && (ALLOWED[kind]?.includes(u.branch) ?? true));

// 목표 칸부터 가까운 칸 순서로 n칸. 목표가 아닌 칸은 바다·강을 건너뛴다. 그 밖에 못 가는 칸은 서버가 거부한다.
export function spread(map: BattleMap, to: Hex, n: number): Hex[] {
  const key = (h: Hex) => h.r * map.width + h.q;
  const seen = new Set([key(to)]), queue = [to], out: Hex[] = [];
  while (queue.length && out.length < n) {
    const h = queue.shift()!;
    if (h === to || (map.terrain[key(h)] !== "sea" && map.terrain[key(h)] !== "river")) out.push(h);
    for (const nb of neighbors(h, map.width, map.height))
      if (!seen.has(key(nb))) {
        seen.add(key(nb));
        queue.push(nb);
      }
  }
  return out;
}

// 부대마다 명령 하나. 여러 부대의 이동은 목표 주변 칸에 나눠 서고, 사격 요청은 모든 포가 한 칸에 집중한다.
export function commandsFor(kind: OrderKind, units: OwnUnit[], target: Target | null, map: BattleMap, newId: () => string): Command[] {
  const spots = kind === "move" && target ? spread(map, target.hex, units.length) : [];
  return units.map((u, i): Command => {
    const base = { id: newId() as CommandId, unitId: u.id };
    if (kind === "stop" || !target) return { ...base, type: "stop" };
    if (kind === "attack") return { ...base, type: "attack", target: target.contactId! };
    if (kind === "fire") return { ...base, type: "fire", at: target.hex };
    return { ...base, type: kind, to: spots[i] ?? target.hex };
  });
}

// 보낸 명령은 응답(acks)을 받을 때까지 남는다. 응답을 못 받으면 같은 id로 다시 보내고, 서버는 같은 id를 한 번만 반영한다.
export function settle(outbox: Command[], acks: CommandAck[]) {
  const done = new Set<string>(acks.map((a) => a.id));
  return { left: outbox.filter((c) => !done.has(c.id)), rejected: acks.filter((a) => !a.accepted) };
}

// 게임 시각은 06:00부터 지난 분이다.
export function gameClock(m: GameMinute) {
  const t = 360 + m, pad = (n: number) => String(n).padStart(2, "0");
  return { day: Math.floor(t / 1440) + 1, hhmm: `${pad(Math.floor((t % 1440) / 60))}:${pad(t % 60)}` };
}

// 게임 1분은 현실 1초 ÷ 배속이다. 남은 현실 시간(분, 올림)
export const realMinutesLeft = (remainingMin: number, speed: number) => Math.ceil(remainingMin / speed / 60);
