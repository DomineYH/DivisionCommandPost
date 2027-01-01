import type { BattleSync, DeploySync, EventCursor, Hex, MatchKind, SyncResponse, UnitId, VoidReason } from "@/api";

// 제출 전 내가 놓은 자리. 확정은 서버가 한다
export type Placed = Partial<Record<UnitId, Hex>>;
export type PlaceError = "out_of_zone" | "occupied";
export type Notice = "external" | "auto" | "submitted" | null;

const AI_ONLY: MatchKind[] = ["league", "practice"]; // 외부 AI 전용 경기(#31)
const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;

export const serverPlaced = (s: DeploySync): Placed => Object.fromEntries(s.myUnits.flatMap((u) => (u.hex ? [[u.id, u.hex]] : [])));

// 부대 하나를 칸에 놓거나 옮긴다. 구역은 sync가 준 칸만 쓴다
export function place(placed: Placed, zone: Hex[], unitId: UnitId, hex: Hex): Placed | PlaceError {
  if (!zone.some((z) => same(z, hex))) return "out_of_zone";
  if (Object.entries(placed).some(([id, h]) => id !== unitId && h && same(h, hex))) return "occupied";
  return { ...placed, [unitId]: hex };
}

export function remove(placed: Placed, unitId: UnitId): Placed {
  const rest = { ...placed };
  delete rest[unitId];
  return rest;
}

// 안내는 서버 상태만 보고 고른다: 외부 AI 전용 경기의 내 차례, 내가 냄, 내가 내지 않고 차례가 넘어갔는데 다 놓임(시간 초과·외부 AI)
export function notice(s: DeploySync, submitted: boolean): Notice {
  if (s.turn === s.mySide) return AI_ONLY.includes(s.kind) ? "external" : null;
  if (submitted) return "submitted";
  return s.myUnits.every((u) => u.hex !== null) ? "auto" : null;
}

// 지도 렌더러에 줄 입력. 놓은 내 부대만 그리고, 배치 구역 밖은 안개로 덮어 구역을 보인다. 상대 자료는 없다
export function mapInput(s: DeploySync, placed: Placed, mapWidth: number): BattleSync {
  const { matchId, kind, mySide, mapId, rev, opponent, acks } = s;
  return {
    matchId, kind, mySide, mapId, rev, opponent, acks,
    phase: "battle",
    gameTime: 0,
    remainingMin: 0,
    pace: { speed: 1, paused: true, fixed: true },
    weather: { kind: "clear", tempC: 20 },
    night: false,
    sunsetAt: 0,
    myUnits: s.myUnits.flatMap((u) => (placed[u.id] ? [{ ...u, hex: placed[u.id]! }] : [])),
    mapWidth,
    visibleHexes: s.zone.map((h) => h.r * mapWidth + h.q),
    contacts: [],
    ghosts: [],
    enemy: { asOf: 0, ageMs: 0, refreshMs: 0 },
    events: [],
    cursor: "0" as EventCursor,
    score: { mine: { objectives: 0, enemyLosses: 0, bonus: 0 }, enemy: { objectives: 0, enemyLosses: 0, bonus: 0 } },
    objectives: [],
    command: { setup: { mode: "manual" }, usage: null },
    pending: [],
  };
}

// 무효로 끝난 경기의 까닭. 무효가 아니면 null
export const voidReason = (s: SyncResponse): VoidReason | null => (s.phase === "ended" ? s.result.voidReason : null);

export const clock = (ms: number) => {
  const sec = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

// 놓는 중인 자리를 서버 초안으로 보낸다. 한 번에 하나씩 보내 순서를 지키고, 보내는 동안 바뀐 자리는 마지막 것만 이어 보낸다.
// 거부되면 서버가 마지막으로 받은 자리를 함께 알린다. 이어 보낼 것이 있으면 그 결과로 판단한다
export function draftSaver(saved: Placed, send: (placed: Placed) => Promise<void>, refused: (e: unknown, saved: Placed) => void) {
  let next: Placed | null = null, running: Promise<void> | null = null;
  const run = async () => {
    while (next) {
      const draft: Placed = next;
      next = null;
      try {
        await send(draft);
        saved = draft;
      } catch (e) {
        if (!next) refused(e, saved);
      }
    }
    running = null;
  };
  return {
    save(placed: Placed) {
      next = placed;
      running ??= run();
    },
    // 밀린 초안이 다 끝날 때까지. 확정은 이 뒤에 보내 늦은 초안과 순서가 바뀌지 않게 한다
    async settled() {
      await running;
    },
  };
}

// 확정 표시는 요청을 보내기 전에 하고, 서버가 거절하면 지운다(응답보다 알림이 먼저 와도 "내가 냄"을 잃지 않게)
export async function confirmWith(send: () => Promise<void>, mark: (on: boolean) => void) {
  mark(true);
  try {
    await send();
  } catch (e) {
    mark(false);
    throw e;
  }
}

// 보낸 뒤 지금 단계를 다시 읽는다. 실패해도 읽는다: 답만 잃었으면 서버는 이미 다음 단계다 (ADR 0002 결정 4.3)
export async function sendThenRead<T>(send: () => Promise<void>, read: () => Promise<T>): Promise<{ error: unknown; now: T | null }> {
  let error: unknown = null;
  try {
    await send();
  } catch (e) {
    error = e;
  }
  try {
    return { error, now: await read() };
  } catch (e) {
    return { error: error ?? e, now: null };
  }
}

// 남은 시간 0에서 n번째 다시 읽기까지 기다릴 시간: 처음은 바로, 그 뒤 서버가 차례를 넘길 때까지 2초마다
export const expiryPollDelay = (n: number) => (n === 0 ? 0 : 2000);
